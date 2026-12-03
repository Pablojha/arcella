import { useSyncExternalStore } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { WifiOff } from 'lucide-react';
import { isNative } from '../lib/native';

// In the apps the phone's own network status is the reliable one; a web view's navigator.onLine can lag behind it.
let nativeOnline = true;

const subscribe = (onChange) => {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  let handle = null;
  let gone = false;
  if (isNative) {
    import('@capacitor/network').then(async ({ Network }) => {
      const update = ({ connected }) => {
        nativeOnline = connected;
        onChange();
      };
      update(await Network.getStatus());
      handle = await Network.addListener('networkStatusChange', update);
      if (gone) handle.remove();
    });
  }
  return () => {
    gone = true;
    handle?.remove();
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
};

const isOnline = () => (isNative ? nativeOnline : navigator.onLine);

export default function OfflineBanner() {
  const online = useSyncExternalStore(subscribe, isOnline);
  return (
    <AnimatePresence>
      {!online && (
        <motion.div
          role="status"
          initial={{ y: -48, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -48, opacity: 0 }}
          className="pointer-events-none fixed inset-x-0 top-0 z-[95] flex justify-center px-4 pt-[max(0.5rem,env(safe-area-inset-top))]"
        >
          <span className="flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-xs font-medium text-paper shadow-lg">
            <WifiOff size={14} /> You're offline. New content will load when you reconnect.
          </span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
