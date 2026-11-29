# Arcella: authentication API

Two layers make up the authentication API:

- **The public API.** The browser calls Node at `/api/auth/*`. Its routes, access rules and rate limits are listed in [API.md](API.md). The routes are the same in both sign-in modes; only who checks the password changes.
- **The internal API** of the Spring Boot auth service, at `/internal/auth/*`. Only Node can call it. This page documents it.

## Calling the internal API

Every request must carry a signature from Node (`backend/src/services/authService.js`):

```
X-Arcella-Timestamp: <unix seconds>
X-Arcella-Signature: hex( HMAC-SHA256( INTERNAL_AUTH_SECRET, "<timestamp>\n<METHOD>\n<path with query>\n<hex sha256 of body>" ) )
```

- A missing, old (more than 60 seconds) or wrong signature gets `401 {"message":"Not allowed"}`.
- Anything outside `/internal/**` and `/actuator/health/**` is refused.
- The service refuses every call if it has no secret of at least 32 characters.
- `client` objects (`{ ip, agent }`) are what Node saw of the member's browser. They are used for the device list, sign-in history and audit, never for decisions.

### Errors

Errors are `{"message": "...", "code"?: "..."}`. The message is safe to show to members. Node passes it through, and maps a `code` to the website's behaviour:

| Status | `code` | When |
|---|---|---|
| 400 | (none) | Validation or a wrong code. The message says what to fix (password rules, expired code, attempts left). |
| 400 | `oauth_failed`, `oauth_state`, `oauth_invalid_token`, `email_unverified` | The Google steps |
| 401 | (none) | Wrong email, username or password. The same message is given for unknown accounts. |
| 401 | `session_expired` | The refresh token has ended or was reused |
| 403 | `account_blocked` | The account is suspended or banned |
| 404 | `no_account` | Google sign-in for a Google account with no Arcella account (intent `login`) |
| 409 | `email_taken`, `google_in_use` | The Google account can't be linked |
| 409 | `refresh_in_progress` | Two refreshes raced. The browser retries once. |
| 429 | `locked` | 5 failed sign-ins in 15 minutes |
| 503 | `google_unavailable` (or none) | Google or email isn't configured |

Unexpected errors give `500 {"message":"Something went wrong"}`, with details only in the service log, under the request's id.

### Sign-in results

The sign-in steps answer one of the following:

- `{ "session": Session }`;
- `{ "verify": true, "email": "...", "devCode"?: "123456" }` when the email needs its code. `devCode` appears only in development without a mail server;
- `{ "twoFactor": true, "ticket": "..." }` when the authenticator step comes next.

`Session` has these fields:

| Field | Meaning |
|---|---|
| `accessToken`, `accessExpiresAt` | RS256 JWT, 10 minutes, claims `sub` (member id) and `sid` (device id) |
| `refreshToken`, `refreshExpiresAt` | Opaque, 30 days, single use |
| `sid`, `userId` | Device id and member id |
| `newDevice` | Node uses it to send the new-device notice |
| `signedOut` | Device ids ended by this step, so Node can close their sockets |

## Endpoints

| Method | Path | Body | Answer |
|---|---|---|---|
| GET | `/internal/auth/keys` | none | JWKS of the token-signing public key |
| POST | `/register` | `{ name, email, password, type, username?, acceptTerms, client }` | sign-in result (`verify` until the email code is entered) |
| POST | `/verify-email` | `{ email, code, client }` | sign-in result |
| POST | `/resend-code` | `{ email }` | `{ ok: true, devCode? }`, the same for unknown addresses |
| POST | `/login` | `{ identifier, password, client }` (email or username) | sign-in result |
| POST | `/2fa/login` | `{ ticket, code, client }` (app code or recovery code) | sign-in result |
| POST | `/refresh` | `{ refreshToken, client }` | `{ session }` with a new refresh token |
| POST | `/logout` | `{ refreshToken?, sid? }` | `{ signedOut: [deviceIds] }` |
| POST | `/forgot` | `{ email }` | `{ ok: true, devCode? }`, the same for unknown addresses |
| POST | `/reset` | `{ email, code, password, client }` | sign-in result. Ends every other session. |
| POST | `/users/{id}/password` | `{ sid, current?, password, client }` | `{ session }` for this device; others are ended |
| POST | `/users/{id}/confirm-password` | `{ password }` | `{ ok: true }` (used before deleting an account) |
| GET | `/users/{id}/sessions` | none | the member's devices |
| DELETE | `/users/{id}/sessions/{deviceId}` | none | `{ signedOut }`, or 404 for another member's device |
| POST | `/users/{id}/sessions/end-others` | `{ sid? }` | `{ signedOut }`; without `sid`, every device |
| GET | `/users/{id}/history` | none | the last 20 sign-in attempts |
| POST | `/users/{id}/2fa/setup` | none | `{ secret, url }` |
| POST | `/users/{id}/2fa/enable` | `{ code }` | `{ recoveryCodes }` (8, shown once) |
| POST | `/users/{id}/2fa/disable` | `{ password, code }` | `{ ok: true }` |
| POST | `/google/start` | `{ intent: login\|signup\|link, userId?, acceptTerms, next? }` | `{ url }`, Google's consent page |
| POST | `/google/callback` | `{ state, code, client }` | `{ result, linked, next }`: `result` is a sign-in result, or null with `linked: true` after a link |
| DELETE | `/users/{id}/google` | none | `{ ok: true }` (refused without a password on the account) |

All paths except `keys` are under `/internal/auth`. Wherever `{id}` appears, it comes from Node's verified session, never from the browser.

## Health

`GET /actuator/health`, `/actuator/health/liveness` and `/actuator/health/readiness` need no signature. They answer only `{"status":"UP"}` or `DOWN`. Readiness counts the database.
