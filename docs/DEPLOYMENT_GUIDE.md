# Arcella: deploying the auth service

**Status (29 November 2026):**

- **Live:** cookie sessions, step 2 below.
- **Not deployed yet:** the Spring Boot service. The live site uses Node's own sign-in (`AUTH_SERVICE_URL` empty).

Every step can be undone by emptying `AUTH_SERVICE_URL`.

## 1. Host the service: Oracle Cloud Always Free

Render's free hours are already used by the API and other services, and a sleeping Java service would wake too slowly for sign-in. The service therefore runs on an Oracle Cloud **Always Free** VM, which is always on and has no charge. The database stays where it is (MongoDB Atlas).

1. **Account (owner):** sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/).
   - Choose **Singapore** as the home region; it's near Atlas and Render. Always Free resources exist only in the home region.
   - Oracle checks a card but doesn't charge for Always Free resources. Never upgrade the account to "Pay As You Go".
2. **VM:** create one Ubuntu 24.04 instance in the Always Free shapes.
   - Preferred: `VM.Standard.A1.Flex` with 1 OCPU and 6 GB.
   - Or `VM.Standard.E2.1.Micro`.
   - Give it a public IP and your SSH key.
   - Allow TCP 8443 in the subnet's security list from Render's outbound ranges (`74.220.52.0/24`, `74.220.60.0/24`) only.
3. **Database access:** add the VM's public IP to the Atlas network access list.
4. **Install:** copy `deploy/oracle/setup-auth-service.sh` to the VM and run it as root, with `INTERNAL_AUTH_SECRET` (new, 32+ random characters) and `MONGODB_URI` (the API's) in the environment:
   ```bash
   sudo INTERNAL_AUTH_SECRET=... MONGODB_URI=... ADMIN_EMAIL=... bash setup-auth-service.sh <public-ip>
   ```
   The script:
   - builds the service;
   - makes the signing key and a 10-year certificate for the VM's address on the VM itself;
   - starts it over HTTPS on 8443 (read-only, not as root, restarted on failure and at boot);
   - lets only Render's ranges through the host firewall;
   - prints the certificate at the end.

   Run it again to update the service to the latest `main`; keys and earlier settings are kept.
5. **API (Render):** set these three variables, then redeploy:
   - `AUTH_SERVICE_URL=https://<public-ip>:8443`;
   - `INTERNAL_AUTH_SECRET` (the same value);
   - `AUTH_SERVICE_CA`: the printed certificate, with its newlines written as `\n`.

   The API then trusts only that certificate for calls to the service. Any other server at that address is refused (`untrusted` in the log).

The whole path was rehearsed locally on 29 November 2026: the production profile, HTTPS with the service's own certificate, a read-only container as a non-root user with 700 MB, and the API trusting only that certificate. Sign-up, refresh, devices, logout and login all worked.

**Other hosts:** `mvn -B package -DskipTests` builds `target/arcella-auth.jar`, run with `java -jar`.
- The health check is `/actuator/health/readiness`.
- `SPRING_PROFILES_ACTIVE=prod` refuses to start without a 32+ character `INTERNAL_AUTH_SECRET` and a `JWT_PRIVATE_KEY`.
- HTTPS comes either from the host, or from `SERVER_SSL_ENABLED=true` with `SERVER_SSL_CERTIFICATE` and `SERVER_SSL_CERTIFICATE_PRIVATE_KEY` (PEM files).

## 2. Put the website and API on one site (cookies): done 29 November 2026

Session cookies only reach the API if the browser sees it as the same site. `frontend/vercel.json` already forwards `/api/*` and `/uploads/*` to Render.

**This step is required, even in Node mode.** This branch moves sessions from `localStorage` to cookies in both sign-in modes. `vercel.app` and `onrender.com` are different sites, so with today's `VITE_API_URL` pointing at Render, browsers won't send the cookies and nobody could stay signed in. Change the Vercel variables in the same release that merges the branch.

1. In Vercel, set `VITE_API_URL=/` (the site's own `/api`; an empty value works too) and `VITE_SOCKET_URL=https://arcella-api-pablojha.onrender.com`, then redeploy.
2. The API trusts two proxies in production (Vercel, then Render's), so the sign-in limits and device list see members' real addresses. Set `TRUST_PROXY=1` on Render only if the site goes back to calling Render directly.
3. Check:
   - sign in and out;
   - a page refresh keeps the session;
   - chat connects;
   - a photo and a 30 MB video upload through the rewrite. Vercel's limit for a forwarded body may be lower; if the video fails, switch uploads to direct Cloudinary uploads before cutover.

**The Android app** (Capacitor, not built yet) loads from `https://localhost` and calls Render directly, so it's cross-site too. Before building it:

- enable Capacitor's native HTTP and cookies (`plugins: { CapacitorHttp: { enabled: true }, CapacitorCookies: { enabled: true } }` in `capacitor.config.json`);
- test sign-in, refresh and the CSRF header on a device.

This hasn't been tested yet ([APP.md](../APP.md)).

## 3. Switch sign-in to the service

1. Start the service and wait for its health check to pass. Its first start creates indexes (`authmigrations` records it).
2. In Render (the API), set `AUTH_SERVICE_URL` to the service's address and `INTERNAL_AUTH_SECRET` to the same value as the service's, then redeploy.
3. Members' existing 30-day cookies stop working at the switch, so everyone signs in once more. Passwords, two-factor settings and devices carry over, because the service reads the same records.
4. Check:
   - a password sign-in, with two-factor if it's on;
   - the session survives 10 minutes (that's the refresh);
   - "Sign out everywhere";
   - a password reset email arrives.

## 4. Google sign-in

1. Create the OAuth client ([GOOGLE_OAUTH_SETUP.md](GOOGLE_OAUTH_SETUP.md)). The redirect URI is `https://arcella-seven.vercel.app/api/auth/google/callback`.
2. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URI` on the service.
3. Set `GOOGLE_SIGN_IN=true` on the API.
4. Check: sign up with Google, sign in with Google, connect it from Settings, then disconnect it.

## Rollback

| Undo | How |
|---|---|
| Google sign-in | `GOOGLE_SIGN_IN=false` on the API |
| The auth service | Empty `AUTH_SERVICE_URL` on the API and redeploy. Node's own sign-in takes over at once. Members sign in again, and Google-only members use "Forgot password". |
| One site | Restore `VITE_API_URL` in Vercel and redeploy |
| The code | Git tag `v1.1-before-hq` marks the version before Arcella HQ |

Database changes are additive, so nothing needs undoing ([DATABASE_SCHEMA.md](DATABASE_SCHEMA.md)).
