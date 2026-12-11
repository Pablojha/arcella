# Arcella: environment setup

Each part of Arcella reads its settings from the environment. The `.env.example` beside each part lists every variable with placeholders. Copy it to `.env`, which git ignores, and never commit real values.

| Part | Example file | Secret? |
|---|---|---|
| Node API | `backend/.env.example` | Yes |
| Auth service | `backend-springboot/.env.example` | Yes |
| Website | `frontend/.env.example` | **No:** everything here is built into the public site |

## Sign-in modes

| Mode | Set | Who checks passwords |
|---|---|---|
| Auth service inside the API (production default) | Nothing: `NODE_ENV=production` turns it on, and the API passes the service its settings. `AUTH_SERVICE_EMBEDDED=true` turns it on elsewhere, `false` turns it off. | The Spring Boot service, with 10-minute sessions, refresh tokens and Google sign-in |
| Auth service on its own server | `AUTH_SERVICE_URL` and `INTERNAL_AUTH_SECRET` in the API; the same secret, `MONGODB_URI` and `JWT_PRIVATE_KEY` in the service | The Spring Boot service |
| Node's own sign-in (development default, and the fallback) | Neither of the above | Node, with HS256 cookie sessions for 30 days |

## Auth service variables

| Variable | Needed | Notes |
|---|---|---|
| `SPRING_PROFILES_ACTIVE` | yes | `dev` locally, `prod` when hosted. `prod` refuses to start without the secret and the key. |
| `SERVER_PORT` | no | Default `8081` |
| `MONGODB_URI` | yes | The **same database** as the Node API |
| `INTERNAL_AUTH_SECRET` | yes | At least 32 random characters, identical in the API |
| `JWT_PRIVATE_KEY` | prod | RSA PKCS#8 PEM. Development makes a temporary key each start, which signs everyone out on restart. |
| `JWT_ISSUER`, `JWT_AUDIENCE` | no | Defaults `arcella-auth` and `arcella-api`; they must match the API's |
| `JWT_ACCESS_MINUTES`, `REFRESH_DAYS` | no | Defaults 10 and 30 |
| `ADMIN_EMAIL` | no | Comma-separated; the same list as the API's |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM` | prod | SMTP for codes. Brevo's free plan works (smtp-relay.brevo.com:587). |
| `PWNED_PASSWORD_CHECK` | no | Default `true` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | for Google | See [GOOGLE_OAUTH_SETUP.md](GOOGLE_OAUTH_SETUP.md) |

## API variables added for the auth service

| Variable | Notes |
|---|---|
| `AUTH_SERVICE_EMBEDDED` | Runs the auth service inside the API (`backend/src/services/embeddedAuth.js`). Default `true` in production, `false` elsewhere. |
| `AUTH_SERVICE_BINARY` | The service's executable for that mode. Default `backend/bin/arcella-auth`, which `npm install` downloads in production; a `.jar` runs with `java`. |
| `AUTH_SERVICE_PORT`, `AUTH_SERVICE_HEAP` | Where it listens on `127.0.0.1` (default `8081`) and its memory cap (default `160m`) |
| `AUTH_SERVICE_FETCH_WAIT_MIN` | How long `npm install` waits for CI to publish the binary (default 25 minutes) |
| `AUTH_SERVICE_URL` | A service on its own server, for example `https://<server>:8443`. Overrides the mode above. |
| `AUTH_SERVICE_CA` | The service's own certificate (PEM, newlines may be written as `\n`) when no public authority signed it, as on the Oracle VM. Only that certificate is then trusted. |
| `INTERNAL_AUTH_SECRET` | The API won't start with a URL but no secret of 32+ characters |
| `GOOGLE_SIGN_IN` | `true` shows "Continue with Google" |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | With the service inside the API, set these on the API and it passes them on. The redirect URI defaults to the site's `/api/auth/google/callback`. |
| `TRUST_PROXY` | Proxy hops in front of the API. Default `2` in production (Vercel's `/api`, then Render), `1` otherwise. Rate limits and the device list rely on it. |
| `LOG_REQUESTS` | `1` logs one JSON line per request outside production |

## Website variables

| Variable | Notes |
|---|---|
| `VITE_API_URL` | Locally `http://localhost:5000`. In production with cookies, set it to **`/`** (or empty) so calls go to the site's own `/api`, which Vercel forwards to Render. |
| `VITE_SOCKET_URL` | When `VITE_API_URL` is `/`: the API's own address for real-time connections (Vercel can't forward WebSockets) |

## Generating secrets

```bash
# Shared secret (paste the same value into both services)
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"

# Token-signing key: keep the file out of the repository (*.pem is ignored)
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out auth-private.pem
```

`JWT_PRIVATE_KEY` takes the PEM's contents; most hosts accept a multi-line value, or write the newlines as `\n`. To change the key, deploy the new key and restart. Sessions then renew through the refresh token, so members stay signed in.

## Local setup

1. **MongoDB:** `docker run -d --name arcella-mongo -p 27017:27017 mongo:7`.
2. **Auth service:** in `backend-springboot/`, run `mvn spring-boot:run`. Without Java, use Docker:
   ```bash
   docker run --rm -it -p 8081:8081 -v arcella-m2:/root/.m2 -v "$PWD":/app -w /app \
     -e MONGODB_URI=mongodb://host.docker.internal:27017/arcella -e INTERNAL_AUTH_SECRET=... \
     maven:3.9.16-eclipse-temurin-25 mvn spring-boot:run
   ```
3. **API:** in `backend/`, run `npm run dev`, with `AUTH_SERVICE_URL=http://localhost:8081` and the same secret in `.env`.
4. **Website:** in `frontend/`, run `npm run dev`, with `VITE_API_URL=http://localhost:5000`.

Without the auth service, skip step 2 and leave `AUTH_SERVICE_URL` empty.
