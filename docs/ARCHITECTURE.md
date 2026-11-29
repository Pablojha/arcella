# Arcella: architecture

Arcella is a React website, a Node.js API and, for sign-in, a Spring Boot authentication service. All three share one MongoDB database. The audit that led to this design is in [ARCHITECTURE_AUDIT.md](ARCHITECTURE_AUDIT.md); the rest of the platform (HQ and its modules) is in [ARCELLA_CURRENT_ARCHITECTURE.md](ARCELLA_CURRENT_ARCHITECTURE.md).

```
                         Browser (React, Vite)
                 │ cookies: arcella_at (HttpOnly), arcella_rt (HttpOnly, /api/auth),
                 │          arcella_csrf (readable) + X-CSRF-Token header
                 ▼
     Website origin /api ── Vercel rewrite ──▶ Node.js API (Express), the Backend-for-Frontend
                                                 │  checks CSRF on every change
                                                 │  checks access tokens locally (RS256, service's public key)
                                                 │  owns profiles, posts, HQ, notifications, push
                 WebSocket (60-second ticket) ──▶│
                                                 │  HMAC-signed calls, 5-second timeout
                                                 ▼
                                    Spring Boot auth service (internal only)
                                       credentials (Argon2id), sessions and refresh tokens,
                                       email codes, lockout, two-factor, Google OpenID Connect
                                                 │
                                                 ▼
                               MongoDB (one database, one `users` collection)
```

## Who owns what

| Concern | Owner | Why |
|---|---|---|
| Passwords, codes, sessions, refresh tokens, two-factor, Google sign-in, lockout, sign-in history | **Spring Boot** (`backend-springboot/`) | The brief: one service owns identity and credential policy |
| The browser's single entry point, cookies, CSRF, roles and permissions, all business data | **Node.js** (`backend/`) | Existing APIs stay as they are; roles are read fresh from the database on every request |
| Screens, form checks, the refresh-and-retry of expired sessions | **React** (`frontend/`) | Never trusted for authorization: every check runs on the server |

There is one identity: the `users` collection. Spring Boot writes only credential fields (`password`, `passwordSet`, `emailVerified`, `twoFactor`, `googleId`, `passwordChangedAt`, `signedOutAt`, and `role` for `ADMIN_EMAIL` addresses), always with field-level updates. Node owns every other field. Sessions are the existing `devices` records, so "sign out this device" is instant in both modes.

## Two modes, one codebase

| | Node's own sign-in (`AUTH_SERVICE_URL` empty) | Auth service (`AUTH_SERVICE_URL` set) |
|---|---|---|
| Who checks passwords | Node (the original code) | Spring Boot only |
| Session cookie | One HS256 token per device, 30 days | RS256 access token (10 minutes) plus a rotating refresh token (30 days) |
| Google sign-in | Not available | Available with `GOOGLE_SIGN_IN=true` and a Google client |
| Status | **Live in production today** | Built and tested; production waits for a host (see [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md)) |

Both modes use the same cookies, CSRF protection, screens and tests. Switching is a configuration change, with no data migration: the service reads the existing Argon2id and bcrypt hashes, devices and two-factor secrets.

## Request path

Browser → Vercel (`/api/*` rewrite) → Render's proxy → Node:

1. Helmet headers, then the CORS allow-list with credentials.
2. A request ID and a JSON log line.
3. The CSRF check.
4. The route:
   - `auth` reads the `arcella_at` cookie and verifies the token.
   - It refuses suspended or banned accounts, sessions older than a password change, and signed-out devices.
5. `can(permission)`, then `validate(zod)`, then the controller.
6. For sign-in steps, the controller makes a signed call to the auth service.

Each step is described in [AUTHENTICATION_FLOW.md](AUTHENTICATION_FLOW.md).
