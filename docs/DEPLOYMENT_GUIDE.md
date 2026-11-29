# Arcella: deploying the auth service

**Status:** built and tested, but **not deployed**. The live site still uses Node's own sign-in (`AUTH_SERVICE_URL` empty). This page is the cutover plan. Every step can be undone by emptying `AUTH_SERVICE_URL`.

## 1. Host the service

The service needs a Java 21 host that runs a jar or a Docker image, on a free plan. Options:

- Render's free web service (Docker), which sleeps when idle like the API. The first sign-in after a sleep then takes about 30–60 seconds.
- Koyeb's or Fly.io's free allowances.

It can share the API's MongoDB Atlas cluster and database.

- **Build:** `mvn -B package -DskipTests` produces `target/arcella-auth.jar`. Run it with `java -jar arcella-auth.jar`.
- **Health check path:** `/actuator/health/readiness`.
- **Environment:** the variables in [ENVIRONMENT_SETUP.md](ENVIRONMENT_SETUP.md), with `SPRING_PROFILES_ACTIVE=prod`. Production refuses to start without a 32+ character `INTERNAL_AUTH_SECRET` and a `JWT_PRIVATE_KEY`.
- **Network:** only Node needs to reach the service. Use HTTPS, or the host's private network if it has one. Its `/internal` routes reject anything unsigned.

A Dockerfile, if the host needs one:

```dockerfile
FROM maven:3.9.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src src
RUN mvn -B package -DskipTests
FROM eclipse-temurin:21-jre
COPY --from=build /app/target/arcella-auth.jar /app.jar
USER 1000
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "/app.jar"]
```

## 2. Put the website and API on one site (cookies): required before merging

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
