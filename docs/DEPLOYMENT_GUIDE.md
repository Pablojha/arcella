# Arcella: deploying the auth service

**Production setup:** the Spring Boot auth service runs **inside the API's Render service** as a second process, listening only on `127.0.0.1` (`backend/src/services/embeddedAuth.js`).
- It costs nothing extra: no other host, no extra Render hours, no card.
- It has no public address, so it needs no certificate, firewall rule or database allow-list change.

| Step | Status |
|---|---|
| 1. Cookie sessions on one site | Live since 29 November 2026 |
| 2. The service inside the API | See [The service inside the API](#2-the-service-inside-the-api) |
| 3. Google sign-in | Needs the owner's Google OAuth client |

## 1. Put the website and API on one site (cookies): done

Session cookies only reach the API if the browser sees it as the same site. `frontend/vercel.json` forwards `/api/*` and `/uploads/*` to Render.
- **Vercel:** `VITE_API_URL=/` and `VITE_SOCKET_URL=https://arcella-api-pablojha.onrender.com`. Real-time connections can't go through the rewrite.
- **Proxies:** the API trusts two (Vercel, then Render's), so sign-in limits and the device list see members' real addresses. Set `TRUST_PROXY=1` on Render only if the site goes back to calling Render directly.
- **Checked live:** sign-up, staying signed in after a reload, chat, changes with the CSRF token, log out and in. Uploads up to 30 MB pass through the rewrite.

**The Android and iOS apps** (Capacitor) call the API by its HTTPS address with native HTTP and cookies (`frontend/capacitor.config.ts`) and read the CSRF token from `GET /api/auth/csrf`. CI builds both and checks the Android app on an emulator ([APP.md](../APP.md)).

## 2. The service inside the API

### How it works

1. **Build (GitHub Actions, free):** `.github/workflows/auth-service-binary.yml` runs whenever the service's source changes.
   - It compiles a static Linux binary with GraalVM 25 (`mvn -Pnative,linux-static native:compile`).
   - It starts the binary inside the real API and signs a member up, in and out (`backend/test/embedded-auth.test.js`).
   - It then publishes the binary to the `auth-service-builds` release as `arcella-auth-<version>-linux-x64`, with its SHA-256.
   - `<version>` is a hash of the service's source (`backend/scripts/auth-service-version.mjs`), so the same source always means the same binary.
2. **Install (Render's `npm install`):** `backend/scripts/fetch-auth-service.mjs` downloads the binary for the source being deployed into `backend/bin/` and checks its SHA-256.
   - If CI is still building that version, it waits up to 25 minutes.
   - If the binary never appears, the install fails, so Render keeps the running version.
3. **Start (`npm start`):** the API starts the binary before it takes requests, with only the settings the service needs, not the API's own secrets:
   - the same database, `ADMIN_EMAIL`, mail settings (`SMTP_*`, or `RESEND_API_KEY` through Resend's SMTP) and Google settings;
   - a fresh shared secret and token-signing key, kept only in memory.

   If the service stops, the API restarts it. If it can't start at all, the API keeps Node's own sign-in and logs why.

### Switching it on

Production runs the service by default (`AUTH_SERVICE_EMBEDDED` defaults to `true` when `NODE_ENV=production`). Merging to `main` is the switch:
- **Members stay signed in.** Sessions Node issued before the switch, tied to a device, keep working until they expire. New sign-ins get the service's 10-minute sessions with refresh tokens.
- **Accounts carry over.** Passwords, two-factor settings and devices are the same records.
- **Each API restart changes the token-signing key.** Members' 10-minute access tokens are then renewed at once from their refresh tokens, which are stored in the database.

After a deploy, check:
- `GET /api/auth/options` answers `{"google":false,"refresh":true}`: the service is running;
- the Render log shows `Sign-in: auth service at http://127.0.0.1:8081`;
- a sign-up, sign-in, reload and sign-out work.

### Measured on Render-sized hardware

Measured locally on 29 November 2026, with Docker limited to Render's free size (0.1 CPU, 512 MB):

| | JVM (`java -jar`) | Native binary (production) |
|---|---|---|
| Start | 92 s (122 s until ready) | 3.1 s; 5.7 s until ready beside the API |
| Login (Argon2id) | 1.4–2.4 s | 0.7–1.2 s |
| Refresh | 0.9 s | 0.09 s |
| Memory | 205 MB | 71 MB |

- **Database address:** the native binary also connects through a `mongodb+srv://` address. This was tested against a local DNS server with an SRV record.

## 3. Google sign-in

1. Create the OAuth client ([GOOGLE_OAUTH_SETUP.md](GOOGLE_OAUTH_SETUP.md)). The redirect URI is `https://arcella-seven.vercel.app/api/auth/google/callback`.
2. On Render (the API), set:
   - `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, which the API passes on to the service;
   - `GOOGLE_SIGN_IN=true`.
3. Check: sign up with Google, sign in with Google, connect it from Settings, then disconnect it.

## Rollback

| Undo | How |
|---|---|
| Google sign-in | `GOOGLE_SIGN_IN=false` on the API |
| The auth service | `AUTH_SERVICE_EMBEDDED=false` on the API (Render → Environment), or revert the commit. Node's own sign-in takes over. Members whose session came from the service sign in again; Google-only members use "Forgot password". |
| One site | Restore `VITE_API_URL` in Vercel and redeploy |
| The code | Git tag `v1.1-before-hq` marks the version before Arcella HQ |

Database changes are additive, so nothing needs undoing ([DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)).

## Alternative: the service on its own server

The service can also run on its own server, with the API calling it over HTTPS. Set `AUTH_SERVICE_URL`, `INTERNAL_AUTH_SECRET` and, for a certificate of its own, `AUTH_SERVICE_CA`. `deploy/oracle/setup-auth-service.sh` sets this up on an Oracle Cloud Always Free VM:
- HTTPS on 8443 with the server's own certificate, which the API pins;
- a firewall open only to Render's addresses;
- restarts on failure and at boot.

This was rehearsed locally but isn't used.

- **Build:** `mvn -B package -DskipTests` builds `target/arcella-auth.jar`, run with `java -jar`.
- **Health check:** `/actuator/health/readiness`.
- **Production:** `SPRING_PROFILES_ACTIVE=prod` refuses to start without a 32+ character `INTERNAL_AUTH_SECRET` and a `JWT_PRIVATE_KEY`.
- **HTTPS:** either from the host, or from `SERVER_SSL_ENABLED=true` with `SERVER_SSL_CERTIFICATE` and `SERVER_SSL_CERTIFICATE_PRIVATE_KEY` (PEM files).
