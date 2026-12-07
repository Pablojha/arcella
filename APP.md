# Arcella for Android and iOS

The apps are the website's own React build, bundled inside a native shell with [Capacitor](https://capacitorjs.com) 8. Pages load from the phone, not from the website; only the API is reached over the network, by HTTPS. Everything a member can do on the website works in the app, and the app adds what a phone does better: the system share sheet, the camera, saving files, the back button, links that open the app, haptics and the phone's own network status.

| | |
| --- | --- |
| App id (Android `applicationId`, iOS bundle id) | `in.arcella.app`, permanent once published |
| Name | Arcella |
| Android | minimum Android 7 (API 24), targets Android 16 (API 36) |
| iOS | minimum iOS 15 |
| Native projects | `frontend/android`, `frontend/ios` (committed; `cap sync` keeps custom settings) |
| Configuration | `frontend/capacitor.config.ts` |
| Native code in the web app | `frontend/src/lib/native.js` (helpers) and `frontend/src/components/NativeApp.jsx` (lifecycle) |

## How it fits together

- **Build.** `npm run build:app` is the normal production build (`vite build --mode app`) with one difference: the API address defaults to `https://arcella-api-pablojha.onrender.com`, because the app runs at `https://localhost` (iOS: `capacitor://localhost`), where the website's `/api` rewrite doesn't exist. `cap sync` copies `dist/` into both native projects.
- **Sign-in.** Sessions stay HttpOnly cookies. Capacitor's native HTTP sends the API calls through the phone's own HTTP stack and cookie store, so the session cookie works across sites and is never readable by the page or stored in `localStorage`. The CSRF token comes from `GET /api/auth/csrf`. Real-time uses a 60-second socket ticket, as on the website.
- **Google sign-in** is hidden in the apps. Google refuses sign-in inside an app's web view, and a session started in the browser would stay in the browser. Members who joined with Google set a password on the website (Settings → Security) and log in with their email. A native Google flow needs an API hand-off; see [Not done yet](#not-done-yet).
- **Links.** Links to `arcella.in` and `arcella://…` links open the page inside the app. Links to other sites open in an in-app browser tab (Custom Tabs on Android, Safari View on iOS).

## Native features

| Feature | How |
| --- | --- |
| Launch screen | Arcella icon on paper (dark: on charcoal); hands over to the page's own loading animation at once |
| Status and navigation bars | Edge to edge; the page uses the real safe-area insets (`env(safe-area-inset-*)`); bar icons follow the light or dark theme |
| Keyboard | The view shrinks above the keyboard on both platforms; the tab bar steps aside while typing; text fields are 16 px on phones, so iOS never zooms |
| Back button (Android) | Closes the open sheet, menu, photo viewer or story first, then goes back a page; on the first page it puts the app in the background |
| Photos | Every photo picker offers **Take a photo** or **Choose from gallery** (Android's photo picker and the iPhone's library); no storage permission needed |
| Videos, PDFs, documents | The system file picker |
| Voice notes | Microphone permission asked the first time a member records |
| Share | The system share sheet, with links to `https://www.arcella.in/...` |
| Saving files (resumes, data export, resources) | Written to the app's cache, then the share sheet: Save to Files, Drive, another app |
| Network status | The phone's own network status drives the "You're offline" banner |
| Coming back to the app | Unread counts refresh and the real-time connection reconnects at once |
| Haptics | A light tap when liking a post |
| Dark mode | Follows the phone, also when it changes while the app is open (Android tells the page from `MainActivity`), or the member's choice in Settings |
| Deep links | `arcella://u/<username>` and other `arcella://<path>` links; `https://www.arcella.in/...` App Links / Universal Links once set up below |
| Message notifications (Android) | Through Firebase Cloud Messaging, once set up (see **Push notifications** below): one notification per chat, tapping opens the chat, none while the app is on screen (an in-app banner instead), Android 13+ asks first |

Permissions: Android asks for the microphone (voice notes) and, on Android 13 and later, for notifications when the member turns them on. There's no camera permission (the camera app takes the photo) and no storage permission (the photo picker needs none). iOS shows the camera, photo library and microphone reasons from `Info.plist` the first time each is used.

## Commands

All from `frontend/`:

| Command | What it does |
| --- | --- |
| `npm run dev` | The website with live reload (unchanged) |
| `npm run build` | The website for Vercel (unchanged) |
| `npm run build:app` | The app's pages (`dist/`) |
| `npm run cap:sync` | `build:app`, then copy into both native projects and update plugins |
| `npm run assets` | Regenerate icons and launch screens from `frontend/assets/` |
| `npm run android` | Build, sync and open Android Studio |
| `npm run android:apk` | Build a debug APK from the command line |
| `npm run android:release` | Build the release bundle (AAB) and APK, signed when a key is set up |
| `npm run android:dev` | Live reload on a phone or emulator (run `npm run dev -- --host` first) |
| `npm run ios` | Build, sync and open Xcode (macOS) |
| `npm run ios:prepare` | Build and sync the iOS project without opening Xcode |
| `npm run ios:dev` | Live reload on an iPhone or simulator (macOS) |

Run `npm run cap:sync` (or one of the commands above) after every change to the website code, so the apps get it.

## Android

### What you need

- [Android Studio](https://developer.android.com/studio) (includes the Android SDK and JDK 21), or JDK 21 plus the Android command-line tools.
- Node.js 22 and `npm install` in `frontend/`.

### Get the APK without installing anything

GitHub builds it on every push that changes the app (workflow **Mobile apps**). Open the run under **Actions**, then **Artifacts → arcella-android**. The download contains `app-debug.apk` and `app-release.aab`, plus `app-release.apk` once the repository has the signing secrets (see the release bundle below).

**Hand out `app-release.apk`.** Every build of it is signed with the same key and has a higher version code, so a new one installs over the old one as an update: people stay signed in and keep everything on the phone. The debug APK gets a new key on every run, so it installs over an earlier one only after an uninstall, which signs the person out. Moving from a debug APK to the release APK also needs one uninstall, the last one.

### Build it yourself

```bash
cd frontend
npm run android:apk
# → android/app/build/outputs/apk/debug/app-debug.apk
```

Or run `npm run android` and press **Run** in Android Studio, with a phone or emulator selected.

### Install the APK on a phone

1. On the phone, allow installs from your browser or file manager, or turn on **Developer options → USB debugging**.
2. Either copy the APK (`app-release.apk`, or `app-debug.apk` for testing) to the phone and open it, or connect it by USB and run `adb install -r app-release.apk`.

The debug app talks to the live API, so you can sign in with a real account. Its web view can be inspected from Chrome on a computer at `chrome://inspect`.

### Release bundle (AAB) for Google Play

1. **Create an upload key, once.** Keep the file and passwords backed up outside the repository; every future update must be signed with the same key. (Arcella's was made on 2026-12-08 with OpenSSL as a PKCS12 file, alias `arcella-upload`, certificate SHA-256 `47:C9:1A:4F:CC:F4:9F:50:02:FB:BD:88:42:9B:CA:1C:C3:FB:16:97:BD:87:5E:77:A5:F7:4B:E8:4D:F9:31:B7`. It stays outside the repository.)

   ```bash
   keytool -genkeypair -v -keystore arcella-upload.jks -alias arcella-upload -keyalg RSA -keysize 2048 -validity 10000
   ```

   On Google Play, choose to use this same key as the app signing key when you enrol in Play App Signing: then people who installed the APK can update from Play without uninstalling.

2. **Tell Gradle where it is.** Either copy `android/keystore.properties.example` to `android/keystore.properties` (git-ignored) and fill it in, or, to sign on GitHub, add these repository secrets: `ARCELLA_KEYSTORE_BASE64` (`base64 -w0 arcella-upload.jks`), `ARCELLA_KEYSTORE_PASSWORD`, `ARCELLA_KEY_ALIAS` and `ARCELLA_KEY_PASSWORD`.
3. **Build:** `npm run android:release`, giving `android/app/build/outputs/bundle/release/app-release.aab`. On GitHub, the **Mobile apps** run builds it signed and sets the version code to the run number.
4. **Versions:** each upload needs a higher version code. Locally: `node scripts/gradle.mjs bundleRelease -PversionCode=2 -PversionName=1.0.1`.

Without a key the release bundle is built unsigned; that checks the release build, but Play won't accept it.

### Publish on Google Play

1. **Developer account:** sign up at [play.google.com/console](https://play.google.com/console). There's a one-time registration fee and identity verification.
2. **Create the app:** name "Arcella", type *App*, *Free*.
3. **Store listing:**
   - Short and full description
   - App icon 512 × 512: `frontend/assets/play-store-icon-512.png`
   - Feature graphic 1024 × 500
   - Phone screenshots (the emulator screenshots from the **Mobile apps** run are a start)
4. **App content:**
   - **Privacy policy:** `https://www.arcella.in/privacy`. Set `VITE_CONTACT_EMAIL` first.
   - **Data safety:** name, email, photos and videos, voice notes, files and documents (verification documents are deleted after review), messages and other content members post. All encrypted in transit.
   - **Account deletion:** in the app at **More → Settings → Delete account**, and on the web at `https://www.arcella.in/settings`.
   - **User-generated content:** in-app reporting, blocking and the moderation queue (Admin → Reports), as Google requires for social apps.
   - **Content rating, target audience and ads:** many members are college students aged 17 and up; there are no ads.
5. **Testing:** new personal developer accounts must run a closed test with at least 12 testers for 14 days before production access. Check the current rule in Play Console.
6. **Release:** upload `app-release.aab`, enrol in Play App Signing, add release notes and send it for review.

### App Links (arcella.in links open the app)

The app already asks Android to open `https://www.arcella.in/...` and `https://arcella.in/...` links. Android does it only after the site proves the app is Arcella's:

1. In Play Console → **Test and release → App integrity → App signing**, copy the **SHA-256 certificate fingerprint** of the app signing key (and of your upload key, for builds you install yourself).
2. Publish `frontend/public/.well-known/assetlinks.json` on the website:

   ```json
   [{
     "relation": ["delegate_permission/common.handle_all_urls"],
     "target": { "namespace": "android_app", "package_name": "in.arcella.app",
                 "sha256_cert_fingerprints": ["AA:BB:…"] }
   }]
   ```

3. Check it with `adb shell pm get-app-links in.arcella.app` after installing.

Until then, those links open in the browser as before. `arcella://` links always open the app.

### Push notifications (Android)

The app gets message notifications through Firebase Cloud Messaging, which is free (the Spark plan is enough). It
stays off until both of these are done; until then, Settings says notifications aren't available in this version.

**Current setup.** The Firebase project is `arcella-in`, and its Android app's `google-services.json` is committed,
so every app build has notifications on. The API's key belongs to a service account, `arcella-push@arcella-in.iam.gserviceaccount.com`,
whose only role is Firebase Cloud Messaging API Admin: it can send notifications and nothing else. Its key was made
on 4 December 2026 and kept outside the repository. What's left is step 2's last part (put the key on Render as
FCM_SERVICE_ACCOUNT) once this code is on `main`.

1. In the [Firebase console](https://console.firebase.google.com), create a project and add an Android app with the
   package name `in.arcella.app`. Download its `google-services.json`.
   - For your own builds, put it at `frontend/android/app/google-services.json`.
   - For the APKs and bundles GitHub builds, add a repository secret **GOOGLE_SERVICES_JSON** holding the file's
     contents (Settings → Secrets and variables → Actions).

   `npm run build:app` switches notifications on in the app only when that file is there, because asking Firebase
   for a token without it would crash the app.
2. In the same project, go to **Project settings → Service accounts → Generate new private key**. On Render, set
   **FCM_SERVICE_ACCOUNT** to the downloaded JSON, either on one line or base64-encoded. This key can send
   notifications to every app install, so keep it out of the repository.
3. Build the app again and install it. Members turn notifications on from the prompt in Messages, or in
   **Settings → Notifications**. Android 13 and later ask for permission first.

How it works:

- The app registers its Firebase token with `POST /api/push/apps`.
- The API sends a message's alert there through the Firebase HTTP v1 API, signing in with the service account key
  (`backend/src/services/fcm.js`).
- Each chat gets one notification, replaced by newer ones, in an Android channel called **Messages**. Notifications
  are private on the lock screen.
- There's no push while the app is in front; an in-app banner appears instead.
- Turning notifications off, or logging out, removes the token. Uninstalled apps are forgotten the next time Firebase
  reports them.

## iOS

### What you need

- A Mac with Xcode 16 or newer (from the App Store). iOS builds can't be made on Windows or Linux.
- Node.js 22 and `npm install` in `frontend/`. No CocoaPods: the project uses Swift Package Manager.
- To run on an iPhone: a free Apple ID is enough. To publish: the Apple Developer Program (paid, yearly).

GitHub's **Mobile apps** run builds the iOS app for the simulator on every change, launches it on an iPhone simulator and keeps screenshots (**Artifacts → ios-simulator-screens**). That proves the project compiles; it doesn't sign it.

### Build and run

```bash
cd frontend
npm run ios          # builds, syncs and opens Xcode
```

In Xcode, select the **App** target → **Signing & Capabilities**, choose your team and keep the bundle id `in.arcella.app`. Pick a simulator or a connected iPhone and press **Run**.

### Publish on the App Store

1. In [App Store Connect](https://appstoreconnect.apple.com), create the app with bundle id `in.arcella.app`.
2. In Xcode, set the version (`MARKETING_VERSION`, now 1.0.0) and build number, then **Product → Archive → Distribute App → App Store Connect**.
3. Fill in the privacy details (the same data as Google's data safety form), the privacy policy URL and the account-deletion path. Apple requires in-app account deletion: More → Settings → Delete account.
4. Submit for review.

### Universal Links (arcella.in links open the app)

These need the paid Apple Developer Program, because free personal teams can't use Associated Domains:

1. In Xcode → **Signing & Capabilities**, add **Associated Domains** with `applinks:www.arcella.in` and `applinks:arcella.in`.
2. Publish `frontend/public/.well-known/apple-app-site-association` (no file extension, served as JSON):

   ```json
   { "applinks": { "details": [{ "appIDs": ["<TEAM_ID>.in.arcella.app"], "components": [{ "/": "/*" }] }] } }
   ```

`arcella://` links work without this.

## Testing

| What | Where | How to run |
| --- | --- | --- |
| Every page fits every screen (12 sizes, 320–1920 px, light and dark) and sheets fit phones | `e2e/tests/responsive.spec.js` | CI on every push (**CI → End-to-end (every page on every screen)**, with full-page screenshots under **Artifacts → screens**), or `npx playwright test responsive.spec.js --project desktop` |
| Responsive audit with screenshots for review | `e2e/audit/responsive-audit.mjs` | `AUDIT_OUT=<folder> node audit/responsive-audit.mjs` against a test API (see the file) |
| Android app on an emulator: starts, fits, signs in natively, keeps the session, back button, links, dark mode | `e2e/android/smoke.mjs` | CI (**Mobile apps → Android app on an emulator**), or `node android/smoke.mjs app-debug.apk` with a phone on adb |
| iOS compile and launch | `.github/workflows/mobile.yml` | CI (macOS) |

## Not done yet

- **Android notifications are built but not switched on.** They need the Firebase steps under **Push notifications**. The server side is tested against a stand-in for Firebase; real delivery to a phone has not been tried yet.
- **Notifications in the iOS app** need an APNs key, which only the paid Apple Developer Program gives, so they aren't built. The iOS app shows new messages while it is open.
- **Google sign-in inside the apps** needs the API to hand the session back to the app after Google: open Google in the system browser, return to `arcella://auth?code=…` with a one-time code, and exchange the code for the session cookie through native HTTP.
- **Upload progress in the apps.** Uploads work, but the app's native HTTP doesn't report progress, so the bar stays hidden and the button's spinner shows the upload is running.
- **App Links and Universal Links** need the steps above (signing fingerprints, the Apple team id).
- **A Content-Security-Policy inside the apps.** The website gets its policy from Vercel's headers; the apps load their pages from the phone, where those headers don't apply. A `<meta>` policy in the app build is a good next step, tried first on older Android web views, because Capacitor adds its own script to every page.
- **Capacitor 9** (released 30 November 2026) needs Node 24; the project and CI use Node 22, so the apps stay on Capacitor 8 until both move.
- **Build-tool advisories.** `npm audit` still reports `tar` advisories in `@capacitor/cli`:
  - Those advisories are fixed only in `tar` 8, and Capacitor 8 and 9 both require `tar` 7, so `tar` sits at the newest 7.x (7.5.24).
  - `@capacitor/cli` is a development tool that only unpacks Capacitor's own templates and never ships in the website or the apps.
  - `cross-spawn` is patched (7.1.2).
  - The website's and the API's shipped dependencies audit clean.
  - The API tests' `socket.io-client` is pinned to the patched `ws` through `overrides` in `backend/package.json`. Drop that once `engine.io-client` allows `ws` 8.23.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| The app opens but data never loads | Render's free API sleeps when idle; the first request can take up to a minute. Check `https://arcella-api-pablojha.onrender.com/api/health` |
| Old screens after a change | Run `npm run cap:sync` (or `npm run android` / `npm run ios`) again |
| Live reload can't connect | Phone and computer on the same Wi-Fi; `npm run dev -- --host` running; allow port 5173 through the firewall |
| `SDK location not found` | Open the project once in Android Studio, or create `android/local.properties` with `sdk.dir=<path to the Android SDK>` |
| Gradle needs a different Java | Use JDK 21 (Android Studio's bundled JDK works) |
