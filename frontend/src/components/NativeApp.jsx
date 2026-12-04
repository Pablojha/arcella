import { useEffect, useRef, useState } from 'react';
import { Camera, Images } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTheme } from '../context/ThemeContext';
import { appPath, isNative, openExternal, pickPhotos, platform, runBackHandler, setAppInFront } from '../lib/native';
import { onNotificationTap } from '../lib/push';
import Sheet from './ui/Sheet';

/**
 * The Android and iOS apps' link to the phone, rendered once inside the router; on the website it renders nothing.
 *
 * - Back button (Android): closes the open sheet, menu or viewer first, then goes back a page, and from the first
 *   page puts the app in the background like any Android app.
 * - Links: arcella.in links and arcella:// links (from other apps, notifications and verified App Links) open the
 *   page inside the app; links to other sites open in an in-app browser tab instead of replacing the app.
 * - Status bar text follows the app's light or dark theme; the launch screen hands over to the page's own loader.
 * - Coming back to the app (resume) tells the pages, so live data catches up after the phone slept; whether the app
 *   is in front decides between an in-app banner and a notification for new messages.
 * - Tapping a notification (Android app built with Firebase) opens its chat.
 */
export default function NativeApp() {
  const navigate = useNavigate();
  // The phone's listeners are set up once: navigate changes with every page, and setting them up again would leave
  // moments without a back button handler, and open the link that started the app again (the launch URL stays).
  const navigateRef = useRef(navigate);
  const { dark } = useTheme();
  // The photo picker (file input) waiting for the member to choose the camera or the gallery.
  const [photoInput, setPhotoInput] = useState(null);

  useEffect(() => {
    navigateRef.current = navigate;
  });

  useEffect(() => {
    if (!isNative) return undefined;
    let cancelled = false;
    const handles = [];
    const keep = (handle) => (cancelled ? handle.remove() : handles.push(handle));
    const go = (path, options) => !cancelled && navigateRef.current(path, options);
    // A cold start from a link can report it twice (launch URL and appUrlOpen); open it once.
    let lastLink = null;
    const openLink = (url, replace = false) => {
      const path = appPath(url);
      if (!path || url === lastLink) return;
      lastLink = url;
      go(path, { replace });
    };

    import('@capacitor/app').then(async ({ App }) => {
      keep(
        await App.addListener('backButton', ({ canGoBack }) => {
          if (runBackHandler()) return;
          if (canGoBack) window.history.back();
          else App.minimizeApp();
        }),
      );
      keep(await App.addListener('appUrlOpen', ({ url }) => openLink(url)));
      keep(await App.addListener('resume', () => window.dispatchEvent(new Event('app:resume'))));
      keep(await App.addListener('appStateChange', ({ isActive }) => setAppInFront(isActive)));
      const launch = await App.getLaunchUrl();
      if (launch?.url) openLink(launch.url, true);
    });

    // A tapped notification opens its chat, also when the tap started the app (the plugin keeps that tap for us).
    onNotificationTap((path) => go(path)).then((handle) => handle && keep(handle), () => {});

    if (platform === 'ios') {
      import('@capacitor/keyboard').then(async ({ Keyboard }) => {
        keep(await Keyboard.addListener('keyboardWillShow', () => document.documentElement.setAttribute('data-native-keyboard', '')));
        keep(await Keyboard.addListener('keyboardWillHide', () => document.documentElement.removeAttribute('data-native-keyboard')));
      });
    }

    // Photo pickers (file inputs that take only images) offer the camera as well as the gallery; Android's own file
    // picker has no camera. The chosen photos go back into the same input, so every picker works unchanged.
    const onFileClick = (event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
      const types = input.accept.split(',').map((type) => type.trim()).filter(Boolean);
      if (!types.length || !types.every((type) => type.startsWith('image/'))) return;
      event.preventDefault();
      setPhotoInput(input);
    };
    document.addEventListener('click', onFileClick, true);

    // Links to other sites open in an in-app browser tab; links to Arcella's own website stay in the app.
    const onClick = (event) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) return;
      const link = event.target.closest?.('a[href]');
      if (!link || link.hasAttribute('download')) return;
      const href = link.href;
      if (!/^https?:/.test(href) || new URL(href).origin === window.location.origin) return;
      event.preventDefault();
      const path = appPath(href);
      if (path) go(path);
      else openExternal(href);
    };
    document.addEventListener('click', onClick);

    return () => {
      cancelled = true;
      handles.forEach((handle) => handle.remove());
      document.removeEventListener('click', onClick);
      document.removeEventListener('click', onFileClick, true);
    };
  }, []);

  useEffect(() => {
    if (!isNative) return;
    import('@capacitor/core').then(({ SystemBars, SystemBarsStyle }) => SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {}));
  }, [dark]);

  // The page's own loading screen (same paper and logo, with progress) takes over at once: a sleeping free-tier API can
  // take a minute to answer, and a frozen launch image would look like a hang.
  useEffect(() => {
    if (!isNative) return;
    import('@capacitor/splash-screen').then(({ SplashScreen }) => SplashScreen.hide({ fadeOutDuration: 200 })).catch(() => {});
  }, []);

  const deliver = async (source) => {
    const input = photoInput;
    setPhotoInput(null);
    const files = await pickPhotos(source, { multiple: input.multiple });
    if (!files.length || !input.isConnected) return;
    const transfer = new DataTransfer();
    files.forEach((file) => transfer.items.add(file));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  if (!isNative) return null;
  const option = 'flex h-14 w-full items-center gap-3 rounded-2xl border border-line px-4 text-left font-medium transition active:bg-ink/5';
  return (
    <Sheet open={Boolean(photoInput)} onClose={() => setPhotoInput(null)} title="Add a photo">
      <div className="grid gap-2">
        <button type="button" className={option} onClick={() => deliver('camera')}>
          <Camera size={20} className="text-brand" /> Take a photo
        </button>
        <button type="button" className={option} onClick={() => deliver('gallery')}>
          <Images size={20} className="text-brand" /> Choose from gallery
        </button>
      </div>
    </Sheet>
  );
}
