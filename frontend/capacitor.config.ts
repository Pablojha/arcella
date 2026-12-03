import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Arcella for Android and iOS: the website's own production build (dist/, from `npm run build:app`) inside a native
 * shell. Pages load from the phone, not from the website; only the API is reached over the network, by HTTPS.
 *
 * Development with live reload: run `npm run dev -- --host`, then
 *   CAP_SERVER_URL=http://<this computer's LAN address>:5173 npx cap run android
 * (never set CAP_SERVER_URL for a release build: the app would load whatever that address serves).
 */
const devServer = process.env.CAP_SERVER_URL;
const PAPER = '#f7f5f0';

const config: CapacitorConfig = {
  // Permanent once published to Google Play or the App Store: the reverse of arcella.in, the domain Arcella owns.
  appId: 'in.arcella.app',
  appName: 'Arcella',
  webDir: 'dist',
  // Console output reaches the device log only in debug builds.
  loggingBehavior: 'debug',
  backgroundColor: PAPER,
  server: {
    // The app's own origin is https://localhost (Android) and capacitor://localhost (iOS); the API allows both.
    androidScheme: 'https',
    // No other site may load inside the app's web view; links to them open in the browser (components/NativeApp.jsx).
    allowNavigation: [],
    ...(devServer ? { url: devServer, cleartext: devServer.startsWith('http://') } : {}),
  },
  android: {
    backgroundColor: PAPER,
    // Never load http:// content into the https:// app.
    allowMixedContent: false,
  },
  ios: {
    backgroundColor: PAPER,
    // The page handles the notch and home indicator itself with env(safe-area-inset-*) (viewport-fit=cover).
    contentInset: 'never',
  },
  plugins: {
    // Requests to the API go through the phone's own HTTP stack with its own cookie store: the session is an HttpOnly
    // cookie of the API's site, which a web view at https://localhost would treat as a blocked third-party cookie.
    CapacitorHttp: { enabled: true },
    CapacitorCookies: { enabled: true },
    // Edge-to-edge drawing with the real safe-area insets passed to CSS; status bar text follows the app's theme.
    SystemBars: { insetsHandling: 'css', style: 'DEFAULT' },
    SplashScreen: {
      // Hidden by the app as soon as its own loading screen is up; this is only the fallback.
      launchShowDuration: 3000,
      launchAutoHide: true,
      backgroundColor: PAPER,
      showSpinner: false,
      androidScaleType: 'CENTER_CROP',
    },
    // iOS: shrink the web view above the keyboard, as Android does, so fields and send buttons stay visible.
    Keyboard: { resize: 'native' },
    PushNotifications: { presentationOptions: ['badge', 'sound', 'alert'] },
  },
};

export default config;
