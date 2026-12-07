import { StrictMode } from 'react';
import { MotionConfig } from 'framer-motion';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '@fontsource-variable/inter';
import '@fontsource-variable/space-grotesk';
import './index.css';
import App from './App';
import { AuthProvider } from './context/AuthContext';
import { BadgeProvider } from './context/BadgeContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { showMissingMedia } from './lib/media';

showMissingMedia();

// After an update, a tab opened before it can ask for a piece of the old version that no longer exists (opening a page
// or panel it hadn't loaded yet). Load the new version instead of showing an error: the session and everything saved
// stay as they were. At most once a minute, so a piece that is really missing shows the error page rather than a loop.
window.addEventListener('vite:preloadError', (event) => {
  const KEY = 'arcella_update_reload';
  try {
    if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) < 60_000) return;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    return;
  }
  event.preventDefault();
  window.location.reload();
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <BadgeProvider>
              {/* Honour the system "reduce motion" setting: movement is skipped, fades stay. */}
              <MotionConfig reducedMotion="user">
                <App />
              </MotionConfig>
            </BadgeProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </BrowserRouter>
  </StrictMode>,
);

if (import.meta.env.PROD && 'serviceWorker' in navigator && !window.Capacitor) navigator.serviceWorker.register('/sw.js');
