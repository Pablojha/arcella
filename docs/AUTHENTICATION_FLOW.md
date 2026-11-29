# Arcella: authentication flows

These are the flows with the auth service running (`AUTH_SERVICE_URL` set). Node's own sign-in follows the same screens and cookies, with one long-lived session cookie and no refresh step. Node routes are under `/api/auth`; service routes are under `/internal/auth` (see [API_DOCUMENTATION.md](API_DOCUMENTATION.md)).

## CSRF, before anything else

The first read (the app calls `GET /api/auth/csrf` if it has no cookie) sets `arcella_csrf`, a random value that JavaScript can read. Every `POST`, `PUT`, `PATCH` and `DELETE` must send it back in `X-CSRF-Token`, otherwise the answer is 403. Another site can make a browser send Arcella's cookies, but it can't read them, so it can't produce the header.

## Sign-up and email verification

1. `POST /api/auth/register` with `{ name, email, username?, password, type, acceptTerms }`. Node refuses if sign-ups are paused, then forwards the request with the browser's IP and user agent.
2. The service checks the password policy:
   - 10–100 characters;
   - not a common password;
   - not containing the member's name or email name;
   - not in a known breach (Have I Been Pwned's range API, which receives only 5 characters of the SHA-1 hash).
3. The service then:
   - refuses a verified email or a taken username;
   - stores an Argon2id hash with `emailVerified: false`;
   - emails a 6-digit code: from a CSPRNG, stored as a SHA-256 hash, valid 10 minutes, 5 tries.
4. The app shows the code step. `POST /api/auth/verify-email { email, code }` checks the code, marks the email verified, gives `ADMIN_EMAIL` addresses super admin, and starts a session.

**Starting a session:**
- The service creates a `devices` record, a `loginevents` success, an RS256 access token (`sub`, `sid`, 10 minutes) and a refresh token (256 random bits, stored as a SHA-256 hash).
- Node sets `arcella_at`: HttpOnly, SameSite Lax, Secure in production.
- Node sets `arcella_rt`: HttpOnly, SameSite Strict, `Path=/api/auth`.
- Node answers `{ user }`, with no token in the body.

## Sign-in

1. `POST /api/auth/login { identifier, password }`, where `identifier` is an email or a username.
2. The service checks the lockout: 5 failures in 15 minutes, counted since the last success, refuse sign-in for a while. The lock lifts by itself, and a reset always works.
3. It checks the password in constant time. An unknown account costs the same time and gets the same answer as a wrong password.
4. Old bcrypt hashes and older parameters are re-hashed with today's Argon2id settings.
5. The account's state decides what happens next:
   - suspended or banned: 403 with the reason;
   - unverified: the code step;
   - two-factor on: `{ twoFactor: true, ticket }`, where the ticket is a 5-minute RS256 token for another audience, never usable as a session;
   - otherwise: a session.
6. A browser not seen in the last 200 sign-ins is flagged `newDevice`, and Node sends the "new sign-in" notification and email.

## Two-factor step

`POST /api/auth/2fa/login { ticket, code }` accepts:
- **An authenticator code:** TOTP (SHA-1, 30 seconds, one step of drift). The step is stored, so the code works once.
- **A recovery code:** stored as a SHA-256 hash and removed when used.

Failures count towards the lockout.

## Every request after that

Node reads `arcella_at` and checks the signature with the service's public key (`GET /internal/auth/keys`, cached and fetched again for a new key ID), the issuer, the audience and expiry. Then it checks the database:
- the account exists and isn't blocked;
- the token was issued after the last password change;
- the device still exists.

So signing out a device works within the access token's lifetime as well. Roles and permissions come from the database, never from the token or the browser.

## Refresh

When a request gets 401, the app calls `POST /api/auth/refresh` (the browser sends `arcella_rt`) and retries once. Only one refresh runs at a time per tab.

The service rotates the token: the old one is marked used and a new pair is issued. Two outcomes are special:
- **Reuse after the 10-second grace window:** the token was copied, so the device's session ends (the device and every refresh token issued to it), and the event is audited as `refresh_token_reused`.
- **Reuse within the window:** another tab refreshing at the same moment; the answer is 409 and the app simply retries.

If the refresh fails, Node clears the cookies and the app signs out.

## Sign-out

- `POST /api/auth/logout` ends this device's session, by its refresh token, and clears the cookies.
- `POST /api/auth/logout-all` ends every session, this one included.
- Settings → Security lists devices, signs out one or all others, and shows the last 20 sign-ins.

## Forgotten password

1. `POST /api/auth/forgot { email }` always answers `{ ok: true }`, whether or not the account exists (no enumeration). A code goes out only for real accounts, at most every 30 seconds.
2. `POST /api/auth/reset { email, code, password }` checks the new password first, so a weak choice doesn't use up the code.
3. Then it uses the code (once), stores the new hash, marks the email verified, sets `passwordChangedAt` (so every earlier access token stops working), and ends every session. Node also removes push subscriptions.
4. With two-factor on, the next step is the two-factor ticket; otherwise a new session starts.

## Password change

`PATCH /api/auth/password { current, password }` checks the current password (members who joined with Google and have no password leave it empty), applies the policy, signs out every other device, and gives this device fresh cookies.

## Google sign-in (OpenID Connect, Authorization Code with PKCE)

1. The app links to `GET /api/auth/google?intent=login|signup|link&terms=1&next=/path`. `signup` needs the terms accepted on the form; `link` needs a signed-in member.
2. Node asks the service to start. The service stores, hashed and usable once for 10 minutes:
   - a random `state`;
   - a `nonce`;
   - a PKCE verifier, sending only its S256 challenge.

   Node redirects the browser to Google.
3. Google sends the browser back to `GET /api/auth/google/callback?code&state`. If the member cancelled, Google sends `error=access_denied` instead, and they land on `/login?google=cancelled`.
4. The service:
   - consumes the state;
   - exchanges the code with the client secret and PKCE verifier (both stay in the service);
   - checks the ID token: signature against Google's published keys, issuer, audience, `azp`, expiry, nonce, and `email_verified: true`.
5. Accounts are matched by Google's `sub`, **never silently by email**:
   - a known `sub` signs in;
   - `link` attaches the `sub` to the signed-in account, unless another account has it;
   - an email that belongs to a verified Arcella account is refused, and the member signs in with their password and connects Google from Settings;
   - an unverified account, where nobody proved the inbox, is claimed and its unproven password retired;
   - otherwise a new verified account is created, but only for `signup` with the terms accepted.
6. Node sets the cookies and redirects to `next`, which must be a path inside Arcella. Every failure lands on an Arcella page with its reason (`?google=no_account`, `email_taken`, …).

## The real-time connection

The WebSocket goes straight to the API's host, which can't receive the site's cookies. So the app first fetches `GET /api/auth/socket-ticket`: a 60-second token for that purpose only, kept in memory and never stored. It opens the socket with that ticket.
