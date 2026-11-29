# Arcella: security design for authentication

This covers sign-in, sessions and the service boundary. Platform-wide controls (validation, uploads, headers, HQ permissions) are in [ARCELLA_SECURITY_AUDIT.md](ARCELLA_SECURITY_AUDIT.md) and [../SECURITY.md](../SECURITY.md). Findings from this work and their retests are in [SECURITY_AUDIT.md](SECURITY_AUDIT.md).

## Trust boundaries

| Boundary | Control |
|---|---|
| Browser → Node | HttpOnly session cookies (no token is ever readable by JavaScript). CSRF double submit on every change. SameSite cookies. CORS allow-list with credentials. Rate limits per IP (sign-in steps) and per account (writes). |
| Node → auth service | Every request is signed with HMAC-SHA256 over the time, method, path with query, and body hash, under a 32+ character shared secret. Signatures older than 60 seconds are refused, and a changed body breaks the signature. Calls time out after 5 seconds. Service errors become a generic message for members. |
| Auth service → the internet | In production the service runs inside the API's server and listens on `127.0.0.1` only, so it has no public address at all (`backend/src/services/embeddedAuth.js`). It receives only the settings it needs, never the API's own secrets. Its shared secret and signing key are made fresh at each start and kept in memory. Run on its own server, only health probes are public, and they show just `UP` or `DOWN`. Google sign-in runs server to server; the browser only ever talks to Node. |
| The binary itself | Built by GitHub Actions from the repository's source and tested inside the API before it is published. The API downloads the build named by its own source's hash and checks its SHA-256 before running it. A missing or mismatched binary fails the install, so the running version stays. |
| Auth service → Google | Fixed HTTPS endpoints from configuration (no member-supplied URLs, so no SSRF). The client secret and PKCE verifier never leave the service. |

## Credentials

- **Hashing:** Argon2id with 19 MiB, 2 passes and 1 lane (OWASP's baseline) and a random 16-byte salt, in standard PHC strings.
  - Old bcrypt hashes, and older Argon2 settings, are re-hashed after the next successful sign-in.
  - The hashes Node stored are read as they are; the service's parser accepts their parameter order.
- **Policy for new passwords:**
  - 10–100 characters;
  - not a common password (a bundled list);
  - not containing the member's name or email name;
  - not in a known breach. Have I Been Pwned's k-anonymity range API receives only the first 5 characters of the SHA-1 hash. The check is skipped if that service is unreachable, so an outage never blocks sign-up.
- **Never logged:** passwords, codes, tokens, secrets, or request bodies and headers. Logs carry the event category, the member id and the request id.

## Sessions

- **Access token:** RS256, 10 minutes, audience `arcella-api`, claims limited to the member id and device. Roles aren't in the token; Node reads them from the database on each request.
- **Sealed in the browser:** Node seals the access token before setting the cookie, and seals the two-factor and real-time tickets before sending them (AES-256-GCM, key derived from `JWT_SECRET`; `services/sealed.js`). The browser therefore holds opaque values that show no ids. A changed value is refused. Plain tokens from before sealing still open, so nobody was signed out by it.
- **Instant revocation:** each request also checks that the device record exists and the token is newer than the last password change.
- **Sessions from before the switch:** Node's own device-bound sessions (signed with the API's secret) stay valid until they expire, so turning the service on signs nobody out. Sessions without a device, and tickets, never pass as sessions.
- **Refresh token:**
  - 256 random bits, stored as a SHA-256 hash;
  - in an HttpOnly, SameSite Strict cookie sent only to `/api/auth`;
  - rotated on every use. Reuse after a 10-second grace window ends the device's session and is audited as `refresh_token_reused`.
- **Limits:**
  - at most 20 devices per member, with the least recently used ending first;
  - sign out one device, all others, or everywhere;
  - suspensions and bans sign out every device.
- **Two-factor ticket:** a 5-minute RS256 token for a separate audience, so it can never act as a session.
- **Socket ticket:** a 60-second HS256 token for the WebSocket handshake only, held in memory.

## Brute force and enumeration

- Per-IP limits on every sign-in step (Node), plus a per-account lockout: 5 failures in 15 minutes, counted since the last success.
  - The lock lifts by itself, so attackers can't lock members out for good, and a password reset always works.
  - Lockouts are audited.
- Codes are 6 digits from a CSPRNG, hashed, valid 10 minutes, with 5 tries and one use. A conditional delete stops two submissions of the same code from both succeeding.
- Unknown accounts and wrong passwords get the same answer and the same hashing cost.
- "Resend code" and "forgot password" answer identically whether or not the account exists.

## Google sign-in

OpenID Connect Authorization Code flow with:
- PKCE (S256);
- a random, single-use `state` that expires after 10 minutes and is stored only as a hash;
- a `nonce`.

The ID token is verified for signature (Google's published keys), issuer, audience, `azp`, expiry, nonce, and `email_verified`.

Accounts are linked only by Google's `sub`. An existing verified account is never taken over by email: the member connects Google from Settings after signing in. Redirects go only to paths inside Arcella. Disconnecting Google requires a password, so nobody is locked out.

## Authorization (RBAC)

The roles are `user`, `support`, `moderator`, `admin` and `super_admin`. Arcella has no separate GUEST role: a guest is simply a request without a session.

- Each role has a permission list (`backend/src/config/permissions.js`), enforced on the server by `can(permission)`. Arcella HQ adds per-employee permissions, which require two-factor sign-in, and two-person approval for the most powerful grants.
- The browser's idea of the member's role only decides which buttons to show.
- `ADMIN_EMAIL` addresses become super admins only after their owner proves the inbox with a code.

## Audit

- **`authevents`** (the auth service, kept one year): registrations, verifications, sign-outs, session revocations, password changes and resets, two-factor changes, Google sign-ins, links and unlinks, lockouts, and refresh-token reuse.
- **`loginevents`** (kept 90 days, shown to members): every sign-in attempt.
- **`auditlogs`** (Node, kept three years): staff actions, including role changes.
