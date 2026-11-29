# Arcella: security audit

This audit reviews the code at `21754fe`. The earlier audit ([AUDIT.md](AUDIT.md), with its fixes in `TODO.md`) closed every critical and high finding from November. This one covers what stands between the current app and an internal company system with employees.

## Controls already in place

- **Passwords and second factor:** passwords are hashed with Argon2id, and old bcrypt hashes are upgraded at the next sign-in. TOTP two-factor sign-in (RFC 6238) has hashed recovery codes and replay protection.
- **Lockout and sessions:**
  - Repeated failed sign-ins lock the account temporarily.
  - Each device has its own session, which can be revoked one at a time or all together.
  - Suspended and banned accounts are refused on every request and socket connection.
- **Tokens:** JWTs are pinned to HS256. The server refuses to start in production without `JWT_SECRET`.
- **Access checks:**
  - `can(permission)` is checked on the server for every staff route. The UI only hides links the API also refuses.
  - Role changes require `roles:manage` (super admin only), and no one can change their own role.
  - Every staff action is written to the audit log.
- **Input and requests:**
  - zod validates every route, and unknown fields are stripped, so there's no mass assignment or operator injection.
  - Rate limiters cap sign-in, codes, writes, exports and AI use.
  - Requests are limited to 1 MB of JSON.
- **Headers and CORS:**
  - The API uses helmet and a CORS allow-list.
  - The website sends a CSP, `frame-ancestors`, Referrer-Policy and Permissions-Policy (`vercel.json`).
- **Uploads:**
  - Uploads are limited by type and size and get random names; SVG and HTML are refused.
  - Private files (resumes, verification documents) are stored as Buffers, sent with `no-store` and `nosniff`, and never selected by default.
- **Secrets:** none are in the repository; a history scan found none. Only `.env.example` files are tracked.

## Findings

| # | Severity | Finding | Fix (in the plan) |
|---|---|---|---|
| S1 ✅ (HQ) | High (for HQ) | **Staff can work without 2FA.** A stolen staff password gives access to the admin panel. | HQ and `/admin` require TOTP for any role above `user`. Staff without it are sent to set it up. |
| S2 ✅ | High (for HQ) | **No two-person rule.** One super admin can grant super admin, and nothing marks a decision as high-risk. | `Approval` with requester ≠ approver for granting `admin`/`super_admin`, finance approvals, security exceptions and flag changes marked sensitive. |
| S3 ✅ | Medium | **Offboarding has no single step.** Removing a staff member means a role change plus a manual device sign-out. | Offboarding sets `role: 'user'`, ends HQ access, signs out every device (`signOutDevices`) and audits it, in one action. |
| S4 ✅ | Medium | **The audit log expires after one year**, which is shorter than incident and enforcement records should last. | TTL to 3 years. Incident timelines and case histories are append-only, with no delete route. |
| S5 | Medium | **30-day Bearer tokens in `localStorage`.** This is by design (the site and API are on different domains), with a strict CSP as the mitigation. | Keep as is for members. Staff get a 12-hour HQ step-up: TOTP rechecked when entering HQ after 12 hours. |
| S6 | Medium | **No backups** (Atlas M0). | A documented `mongodump` routine to the owner's computer (free), run before each release and weekly once HQ holds business records. The owner chose free services only, so there's no paid Atlas tier. |
| S7 | Low | **Staff message access.** Staff can see only a reported message, not conversations, and no route reads private chats. | Keep this. Any future investigation access goes through an approved `Case` of type `investigation`, scoped to one conversation, audited and time-limited. |
| S8 | Low | **No error tracking or alerting.** Production errors go only to Render's logs. | Out-of-the-box Render logs for now; the engineering page shows "not connected" rather than inventing numbers. |
| S9 | Ops | **The saved Render API token has expired.** | The owner signs in again by device code; never paste the token. |
| S10 ✅ | Ops | **Rewritten git history isn't pushed.** The local `main` has the cleaned history without Claude co-author lines, and GitHub still has the old one. | The owner runs `git push --force-with-lease=main:08e71eb origin main`. |

## Verified by tests

The API suite's security test covers:

- Forged, unsigned and malformed tokens.
- Operator injection in sign-in and HQ forms, and unknown fields in case details.
- A support employee trying to flip switches, change roles, grant themselves permissions or open admin-only pages.
- Other members' collections.
- Sign-in emails kept out of the HQ directory.
- Finance figures hidden outside Finance.
- Burst limits.

Elsewhere in the suite:

- Two-factor sign-in is required for HQ.
- Grants are limited to what the granter holds.
- Nobody decides their own approval or appeal.
- Cases are invisible outside their department and permissions.
- Incidents only move forward and can't be deleted.

## Rules HQ follows

- Every HQ route checks `auth`, then `staff` (an active `Employee` record and 2FA), then `can(permission)`, then a resource scope (a case's type and department).
- Each employee gets an explicit permission list on top of their site role. Granters can give only permissions they hold, never on their own record, and sensitive ones need a second person.
- No master password, bypass or hidden account. The only bootstrap remains `ADMIN_EMAIL`, proven by code.
