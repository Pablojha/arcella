import { SITE } from '../config/site';

/**
 * Where the website meets the phone. In the Android and iOS apps (Capacitor) these use the platform's own share sheet,
 * file saving, haptics and back button; on the website they fall back to the browser, so callers never check where
 * they run. Plugins load on demand, so the website never downloads them.
 */

/** True inside the Android or iOS app. The native shell defines window.Capacitor before the page loads. */
export const isNative = Boolean(window.Capacitor?.isNativePlatform?.());
/** 'android', 'ios' or 'web'. */
export const platform = window.Capacitor?.getPlatform?.() ?? 'web';

/** Fired when the app comes to the front or goes to the background (NativeApp hears it from the phone). */
export const APP_VISIBILITY = 'app:visibility';
let appInFront = true;

/**
 * Whether the member can see Arcella now. In the apps that is whether the app is in front, which the phone reports
 * reliably, unlike a paused web view's page visibility; on the website, the page's visibility.
 */
export const onScreen = () => (isNative ? appInFront : document.visibilityState === 'visible');

export function setAppInFront(inFront) {
  appInFront = inFront;
  window.dispatchEvent(new Event(APP_VISIBILITY));
}

/** The public address of an Arcella page, even inside the app (whose own address is https://localhost). */
export const publicUrl = (path) => `${SITE.url}${path.startsWith('/') ? path : `/${path}`}`;

/** Hosts whose links open inside the app instead of in a browser. */
const OWN_HOSTS = new Set([new URL(SITE.url).host, 'www.arcella.in', 'arcella.in', 'arcella-seven.vercel.app']);

/**
 * The in-app address for a link to Arcella's website, an arcella:// link, or null for anything else.
 * `https://www.arcella.in/u/ana?tab=portfolio` and `arcella://u/ana?tab=portfolio` both give `/u/ana?tab=portfolio`.
 */
export function appPath(href) {
  // By hand: older Android web views don't split arcella://u/ana into a host and a path. Every leading slash goes, so
  // the result can't become a //other-site address.
  if (/^arcella:/i.test(href)) return `/${href.replace(/^arcella:\/*/i, '')}`.replace(/\/+(?=$|[?#])/, '') || '/';
  let url;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol === 'https:' && OWN_HOSTS.has(url.host)) return url.pathname + url.search + url.hash;
  return null;
}

/** Opens the system share sheet, or copies the link where there is none. Returns 'shared', 'copied' or 'cancelled'. */
export async function share({ title = 'Arcella', text, url }) {
  try {
    if (isNative) {
      const { Share } = await import('@capacitor/share');
      await Share.share({ title, text, url, dialogTitle: title });
      return 'shared';
    }
    if (navigator.share) {
      await navigator.share({ title, text, url });
      return 'shared';
    }
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'cancelled';
  }
}

/** A light tap felt in the hand, for likes, sends and pulls. Phones only; the website does nothing. */
export function tap(strength = 'light') {
  if (!isNative) return;
  import('@capacitor/haptics')
    .then(({ Haptics, ImpactStyle }) => Haptics.impact({ style: strength === 'medium' ? ImpactStyle.Medium : ImpactStyle.Light }))
    .catch(() => {});
}

const toBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

/**
 * Saves a file under `name`. Browsers download it. The apps write it to the app's cache and open the share sheet,
 * where the member saves it to Files or Drive, opens it in another app or sends it on: WebViews ignore downloads.
 */
export async function saveFile(blob, name) {
  if (!isNative) {
    const href = URL.createObjectURL(blob);
    Object.assign(document.createElement('a'), { href, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(href), 2000);
    return;
  }
  const [{ Filesystem, Directory }, { Share }] = await Promise.all([import('@capacitor/filesystem'), import('@capacitor/share')]);
  const path = name.replace(/[\\/:*?"<>|]+/g, '-').slice(-120) || 'arcella-file';
  const { uri } = await Filesystem.writeFile({ path, data: await toBase64(blob), directory: Directory.Cache });
  try {
    await Share.share({ title: name, files: [uri], dialogTitle: name });
  } catch {
    // Share sheet dismissed: the file stays in the cache until the system clears it.
  }
}

/**
 * Photos from the phone's camera (`source` 'camera') or gallery ('gallery'), as File objects ready to upload; empty
 * when the member cancels or refuses access. Apps only.
 */
export async function pickPhotos(source, { multiple = false, limit = 0 } = {}) {
  const { Camera, MediaTypeSelection } = await import('@capacitor/camera');
  try {
    const results =
      source === 'camera'
        ? [await Camera.takePhoto({ quality: 85, correctOrientation: true })]
        : (await Camera.chooseFromGallery({ mediaType: MediaTypeSelection.Photo, allowMultipleSelection: multiple, limit, quality: 85 })).results;
    return await Promise.all(
      results
        .filter((result) => result.webPath)
        .map(async (result, index) => {
          const blob = await (await fetch(result.webPath)).blob();
          const type = blob.type || 'image/jpeg';
          return new File([blob], `photo-${Date.now()}-${index}.${type.split('/')[1] || 'jpg'}`, { type });
        }),
    );
  } catch {
    return [];
  }
}

/** Opens a page outside Arcella: in an in-app browser tab in the apps, in a new tab on the website. */
export async function openExternal(url) {
  if (!isNative) {
    window.open(url, '_blank', 'noopener,noreferrer');
    return;
  }
  const { Browser } = await import('@capacitor/browser');
  await Browser.open({ url });
}

// What the Android back button closes first: open sheets, menus and viewers, newest last.
const backHandlers = [];

/**
 * While registered, the Android back button calls `handler` (the newest one only) instead of leaving the page, the
 * way it closes a dialog in any Android app. Returns the function that unregisters it.
 */
export function onBack(handler) {
  backHandlers.push(handler);
  return () => {
    const index = backHandlers.lastIndexOf(handler);
    if (index >= 0) backHandlers.splice(index, 1);
  };
}

/** Runs the newest back handler; false when none is registered (so the button should go back a page). */
export function runBackHandler() {
  const handler = backHandlers.at(-1);
  if (!handler) return false;
  handler();
  return true;
}
