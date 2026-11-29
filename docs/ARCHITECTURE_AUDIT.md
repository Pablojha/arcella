# Arcella: architecture audit for the Spring Boot authentication brief

Written 29 November 2026 against `main` at `b9f1e0a` (live in production). Arcella's general architecture is in [ARCELLA_CURRENT_ARCHITECTURE.md](ARCELLA_CURRENT_ARCHITECTURE.md). This document covers sign-in, identity and sessions, and what the brief's target architecture would change.

## 1. What exists and works today (tested, in production)

| Area | Implementation |
|---|---|
| Stack | React 19 + Vite on Vercel (`arcella-seven.vercel.app`). Express 5 + Mongoose 8 on Render free (`arcella-api-pablojha.onrender.com`). **MongoDB Atlas M0**, not a SQL database. |
| Registration | Email, password and name, with an email code before the account becomes usable. Terms consent is recorded. Duplicate emails are refused. Usernames are generated. |
| Passwords | Argon2id (PHC strings). Old bcrypt hashes are upgraded at the next sign-in. Changing the password signs out the other devices. |
| Login | Email and password. Per-IP limit. Progressive lockout recorded in `LoginEvent`. New-device alert. Optional **TOTP two-factor** with hashed recovery codes and replay protection. |
| Recovery | Reset by an emailed one-time code, the same response whether or not the address exists, and all devices signed out afterwards. |
| Sessions | One `Device` record per signed-in device; a 30-day HS256 JWT carries its `sid`. Revocation is immediate: each request checks that the device exists. Members can sign out one device, the others, or all. |
| Authorization | Site roles (`user < support < moderator < admin < super_admin`) with permissions checked by `can()` on the server. HQ grants require 2FA. Two-person approval for high-risk grants. Audit log (3 years). |
| Tests | 42 API tests (including a security test) and 74 Playwright tests on desktop and phone with WCAG scans. CI on `main` and pull requests. |

## 2. Gaps against the brief

| Brief item | State |
|---|---|
| Google OAuth 2.0 | **Missing.** Needs a Google Cloud OAuth client, which only the owner can create. |
| HttpOnly cookies, nothing in `localStorage` | **Not met.** The token sits in `localStorage` because the website (`vercel.app`) and the API (`onrender.com`) are on different sites, where browsers block cookies. This is documented in `docs/AUDIT.md` and mitigated by a strict CSP. |
| CSRF protection | Not needed today (Bearer tokens); **needed once cookies are used.** |
| Short-lived access token with refresh rotation and reuse detection | **Missing.** One 30-day token per device, revocable at any time. |
| Login by username | Missing (email only). |
| Compromised-password check | Missing. |
| Request IDs and structured logs | Missing (plain `console` output on Render). |
| Spring Boot service | Doesn't exist. |
| Email delivery in production | Built, but **switched off**: the Gmail SMTP app password isn't set on Render, so codes aren't sent in production. |

## 3. Conflicts between the brief and this project

These need decisions before production changes.

1. **The database is MongoDB, not SQL.** The brief's JPA entities, Flyway migrations and foreign keys assume a relational database. Reusing the existing database (which the brief prefers) means **Spring Data MongoDB** with versioned, idempotent startup migrations (Flyway doesn't support MongoDB). Moving identities to PostgreSQL would split every member's data across two databases, so it isn't recommended.
2. **Cookies need one site.** HttpOnly cookies only work if the browser sees the website and the API on the same site. Without a custom domain (which costs money), the free option is a **Vercel rewrite** of `/api/*` to Render, so the API appears under `arcella-seven.vercel.app`. Two side effects:
   - **WebSockets** can't pass through a Vercel rewrite. The real-time connection would keep going directly to Render, authenticated by a 60-second single-use ticket held only in memory, never stored.
   - **Large uploads** (40 MB videos) through the rewrite need checking against Vercel's request limits. Uploads may need the same short-lived ticket, sent directly to Render.
3. **Hosting the Spring Boot service is a cost decision.** Render's free plan gives 750 instance-hours a month shared across all of the owner's free services, and the Arcella API and AI-Truth-Guard already use most of them.
   - **A third always-needed service would exceed them.** Render would then suspend the free services for the rest of the month.
   - **Each refresh calls the service**, so it would be awake whenever anyone is signed in.
   - **Free plans sleep**, so the first sign-in after a quiet period would wait about a minute while Java starts.
4. **Moving live sign-in is a migration, not an addition.** The brief rules out duplicating password checks in Node, so cutting over means Node stops checking passwords and Spring Boot takes over for every existing member. The good news is that existing Argon2id and bcrypt hashes are standard formats Spring Security can verify, so **nobody would have to reset their password**.
5. **The 2FA, device, lockout and history features** already in Node would have to move to Spring Boot too, or be dropped. The brief's feature list doesn't mention 2FA; dropping it would weaken HQ, which requires it.

## 4. Proposed architecture (if approved)

```
Browser ──(same site via Vercel rewrite)──▶ Node.js (BFF) ──internal, HMAC-signed──▶ Spring Boot auth service
  │  cookies: access (JWT, 10 min, HttpOnly)              │  verifies the access JWT locally            │  owns: credentials, Google OAuth,
  │           refresh (opaque, rotating, HttpOnly)        │  with Spring's public key; no call per      │  sessions and refresh families, email
  │           csrf (readable, double-submit)              │  request; device/status check as today      │  tokens, lockout, 2FA, login audit
  └─ WebSocket direct to Render with a 60 s in-memory ticket                                              ▼
                                                                                         MongoDB (same database, same `users`)
```

- **One identity:** the existing `users` collection. Spring Boot reads and writes credential fields; Node keeps everything else.
- **Tokens:** access tokens are EdDSA or RS256 JWTs signed by Spring Boot and checked in Node with its public key. Refresh tokens are random, stored only as hashes, rotated on every use, and a reused one revokes its whole family. Sessions remain the existing `Device` records, so "sign out a device" keeps working instantly.
- **Spring Boot isn't reachable from the internet** for anything but the Google OAuth callback. Node calls it with a shared-secret HMAC header over HTTPS.
- **Rollout:** a feature switch in Node (`AUTH_SERVICE_URL`). Until it's set, today's sign-in keeps working unchanged, so the service can be built, tested and deployed before any member is moved.

## 5. Risks

| Risk | Mitigation |
|---|---|
| The auth service is down or asleep, so nobody can sign in | Node times out at 5 s with a clear message; existing sessions keep working until their access token expires |
| A Mongo document is written by two services | Spring Boot owns only credential and session fields, and each service writes with field-level `$set`, never whole documents |
| Cookies are lost through the rewrite | Checked in an end-to-end test against a production build before cutover |
| Free hours run out | Decided before deployment (section 3.3) |
