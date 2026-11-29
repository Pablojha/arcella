# Arcella: migration plan

The principle: **additive only.** No collection is dropped, no field removed or renamed, and no member, post, community or media record is rewritten or deleted.

## Changes

| Step | Change | How | Reversible |
|---|---|---|---|
| 1 | New collections (`DailyActive`, `Department`, `Employee`, `Case`, `Approval`, `Incident`, `FeatureFlag`, `DomainEvent`) | Created by Mongoose on first write; indexes built by `syncIndexes` at start, like today | Yes: unused collections can be dropped |
| 2 | Seed the ten departments | Idempotent upsert by `key` at start (like `migrateRoles` today) | Yes |
| 3 | Founder employee record | Created at start for verified `ADMIN_EMAIL` super admins, if missing | Yes |
| 4 | Existing staff (support, moderator, admin) | Get an `Employee` record in the department matching their role, with permissions equal to what they have today, so nobody loses or gains access | Yes |
| 5 | Optional fields on `Report`, `SupportTicket` (`case`, `priority`) | Absent on old documents; the code treats absent as "no case yet" | Yes |
| 6 | Open reports and tickets | A one-time, idempotent backfill opens a `Case` for each **open** one; closed ones stay as they are | Yes: the cases can be deleted, and the originals are untouched |
| 7 | `AuditLog` TTL from 1 to 3 years | Changing a TTL index needs `collMod`, done in a startup step | Yes |
| 8 | 2FA required for staff | Enforced on HQ and `/admin` routes. Staff without 2FA keep their member account and are asked to set it up | Yes: a config switch |

## Order and safety

1. Everything is built and tested against the local and e2e databases first. The API tests drop and recreate their own test database. **Nothing touches production in this step.**
2. Before the first HQ release, a `mongodump` of production is taken and kept off Atlas (runbook in `docs/ARCELLA_RELEASE_CHECKLIST.md`, written in Phase 9).
3. Steps 2–7 run at API start and are idempotent, so a restart or a rollback to the previous build is safe: the old build ignores the new collections and the optional fields.
4. Production release only with the owner's approval. A push to `main` deploys, so HQ work stays on a branch until then.

## Rollback

Redeploy the previous commit on Render and Vercel. Data written by the new version stays in new collections or optional fields, which the old version ignores. Nothing needs restoring unless step 6 or 7 has to be undone, and both can be undone with a single command each.
