# Arcella: security audit of the authentication work

A defensive review of the Spring Boot auth service, the Node integration and the React changes, against OWASP ASVS (V2 authentication, V3 sessions, V4 access control, V5 validation, V7 logging, V13 API) and the OWASP Top 10. Only the local test environment was tested; no production system was probed. Results reflect the code on branch `auth-service`, 29 November 2026.

## Findings

| # | Severity | Finding | Fix | Retest |
|---|---|---|---|---|
| A1 | High | Session tokens were in `localStorage`, readable by any injected script (ASVS 3.2.3) | HttpOnly cookies; the app never sees a token | API test "keeps sessions in HttpOnly cookies…"; browser suite in both modes |
| A2 | High | No CSRF protection would exist once cookies were used | Double-submit CSRF cookie and header on every change; SameSite cookies | API test: missing or wrong header gives 403, matching header passes |
| A3 | Critical | Dependencies: Spring Boot 3.4.1 shipped Spring Framework and Security versions with known CRITICAL and HIGH CVEs (including CVE-2026-22732, CVE-2026-47884, CVE-2025-41249) | Upgraded to Spring Boot 4.1.3 (Framework 7.0.11, Security 7.1.3) and Bouncy Castle 1.87 | Trivy: 0 findings at any severity in the jar; `npm audit`: 0 in the API and website |
| A4 | Critical (caught before commit) | New accounts would have been marked verified when email codes were off, which would let anyone register an `ADMIN_EMAIL` address and become super admin | Accounts always start unverified; admin needs a proven inbox | Spring test "refusesSuspendedAccountsGrantsListedAdmins…" |
| A5 | Medium | "Resend code" revealed whether an account existed (it answered "wait" only for real accounts) | Same answer for every address | Spring test compares both answers |
| A6 | Medium | A weak new password used up the reset code, forcing a new request | The password is checked before the code is used | Spring test "resetsAPasswordOnce…" |
| A7 | Medium | Spring Security's Argon2 encoder rejects the hashes Node stored (parameters written `m,p,t`), which would have locked every member out at cutover | Own PHC parser over Bouncy Castle, any parameter order | Spring test against hashes made by Node's own code |
| A8 | Low | Health was DOWN without a mail server, which a host would treat as a dead service | Mail excluded from health; the database still counts | Spring test checks `UP` and that no component details leak |
| A9 | Low | A Google sign-in for an email owned by a verified account could link silently | Linking only by Google's `sub`; email collisions are refused | Spring and browser tests ("never takes over a password account by email") |

## Checks that passed

- **Broken authentication:** wrong-password and unknown-account answers are identical and cost the same. Lockout after 5 failures; codes have limited tries and work once; two-factor codes can't be replayed.
- **Sessions:** reused refresh tokens end the session. Tokens signed with another key, for another audience or expired are refused. A signed-out device's still-valid token is refused. A two-factor ticket and a socket ticket can't act as a session.
- **Access control and IDOR:** member ids sent to the service come from the verified session, never from the browser. One member can't end another's device (404). Admin routes refuse non-staff, in the app and the API.
- **Injection:** zod and Bean Validation on every input. Mongo queries are built from typed values, never from raw objects, and `{ "$ne": null }` in a login is refused (API test). There's no SQL.
- **XSS:** no HTML is built from input in the service. The website keeps its strict CSP, and React escapes output.
- **Open redirects:** Google's `next` must be a path inside Arcella (tested with `//evil.example` and `https://…`). Every callback outcome lands on an Arcella page.
- **OAuth:** state is single-use and expires after 10 minutes; nonce, audience, issuer, expiry, signature and PKCE are all checked (8 Spring tests against a fake Google).
- **Secrets:** no real secret in the repository. `.env` files and PEM keys are ignored. The client secret and signing key stay server-side, and production refuses to start without them.
- **Errors:** internal errors become generic messages in both services. The service's own "Not allowed" (a signature problem) becomes "try again" for members and an error in Node's log.
- **CORS:** an explicit allow-list with credentials; the service allows no browser origin at all.

## Accepted risks and limits

| Item | Why accepted | Mitigation |
|---|---|---|
| The two-factor ticket is returned in the JSON body (5 minutes) | It proves a password, not a session, and is kept in memory only | Separate audience; the code step is rate limited and counts towards the lockout |
| Rate limits are in memory, per Node instance | One instance today | A shared store when scaling out ([ARCELLA_SCALING.md](ARCELLA_SCALING.md)) |
| Large uploads through the Vercel rewrite are untested | Can only be checked on Vercel itself | A cutover check in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) |
| The breach check fails open | So an outage of that service never blocks sign-up | The common-password list and length rule still apply |
| The service's certificate is its own, not from a public authority (no domain is needed) | A free domain and certificate would add another account and renewals | The API trusts only that exact certificate (`AUTH_SERVICE_CA`, tested: another server is refused), and the host firewall admits only Render's ranges. Local tests use plain HTTP. |
| Requests sent straight to Render, bypassing Vercel, can forge `X-Forwarded-For` and so dodge the per-IP sign-in limit (the API trusts two proxy hops) | Vercel can't add a secret header to forwarded requests on the free plan, and trusting one hop would put every member behind Vercel's few addresses | The per-account lockout (5 in 15 minutes) and the per-account write and code limits don't depend on the address |
| The binary is downloaded from a GitHub release at install time | A native build needs more memory than Render's free build has; GitHub builds it for free | Built only by the repository's own workflow, from source named by its hash, and tested before publishing. The SHA-256 is checked before it runs. Anyone who could replace it could already change the code, so it is no new trust. |
| Each API restart changes the token-signing key | Keeping it would mean storing a private key; Render's free plan has no secret file store the API can write | Access tokens last 10 minutes and are renewed silently from refresh tokens kept in the database, so members stay signed in |
