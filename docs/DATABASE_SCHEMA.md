# Arcella: database schema for authentication

Arcella uses **MongoDB** (Atlas). The brief's SQL-shaped tables map onto the existing collections as below; every other collection is listed in [ARCELLA_DATABASE_MAP.md](ARCELLA_DATABASE_MAP.md). There is one identity, `users`, shared by Node and the auth service.

| Brief's table | Arcella collection | Notes |
|---|---|---|
| users, user_credentials | `users` | Credential fields live on the user: `password` (Argon2id or legacy bcrypt), `passwordSet`, `emailVerified`, `googleId`, `twoFactor { enabled, secret, pending, lastStep, recovery[] }`, `passwordChangedAt`, `signedOutAt`. Unique: `email`, `username`, and `googleId` (partial, strings only). |
| roles, user_roles, permissions, role_permissions | `users.role` + `backend/src/config/permissions.js`; HQ grants in `employees.permissions` | Roles are a fixed ordered list, so permissions live in code, not tables, and can't drift. |
| oauth_accounts | `users.googleId` | One Google account per member, unique. |
| email_verification_tokens, password_reset_tokens | `otps` | `{ email, purpose: signup\|reset\|college, codeHash, attempts, sentAt, expiresAt }`; one per email and purpose; TTL on `expiresAt`. |
| sessions | `devices` | `{ user, agent, ip, lastSeenAt, createdAt }`; the id is the token's `sid`; TTL 30 days after last use. |
| refresh_tokens | `refreshtokens` (new) | `{ tokenHash (unique), user, device (indexed), expiresAt (TTL), usedAt, createdAt }` |
| login_attempts | `loginevents` | `{ user, ok, reason: password\|two_factor\|locked, agent, ip, createdAt }`; TTL 90 days. |
| audit_logs | `authevents` (new) and `auditlogs` | `authevents { user, event, ip, agent, details, createdAt }`, TTL 1 year; `auditlogs` for staff actions, 3 years. |
| (OAuth in progress) | `oauthstates` (new) | `{ stateHash (unique), verifier, nonce, intent, userId, acceptTerms, next, createdAt }`, TTL 10 minutes. |

"Foreign keys" are ObjectId references (`user`, `device`), with deletes cascaded in code. Deleting an account removes the member's devices, sign-in events, refresh tokens and auth events (`backend/src/services/account.js`). Ending a device removes its refresh tokens (`SessionService.end`).

## Migrations

The auth service runs versioned migrations at start (`config/Migrations.java`), records them in `authmigrations`, and never drops or rewrites data. MongoDB has no Flyway support; this runner plays that role.

| Id | What it does | Rollback (only if the service is retired) |
|---|---|---|
| `001-auth-indexes` | Indexes on `refreshtokens`, `oauthstates`, `authevents`, and the partial unique `users.googleId` | `db.refreshtokens.drop(); db.oauthstates.drop(); db.authevents.drop(); db.users.dropIndex("googleId_1"); db.authmigrations.deleteOne({ _id: "001-auth-indexes" })` |

Fields the service adds to `users` (`passwordSet`, `googleId`) are optional. The Node backend reads them when present and works without them, so switching back to Node's own sign-in needs no rollback. Google-only members would need a password reset in that case, because their stored hash is of a random value.

Node's own start-up steps (roles, memberships, audit retention, HQ backfill) are described in [ARCELLA_MIGRATION_PLAN.md](ARCELLA_MIGRATION_PLAN.md).
