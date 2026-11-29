# Arcella: migration plan

The principle: **additive only.** No collection is dropped, no field removed or renamed, and no member, post, community or media record is rewritten or deleted.

## Changes

| Step | Change | How | Reversible |
|---|---|---|---|
| 1 | New collections (`DailyActive`, `Department`, `Employee`, `Case`, `Approval`, `Incident`, `FeatureFlag`, `DomainEvent`, `Community`, `Recommendation`, `Collection`, `Announcement`) and optional fields (`Post.community`, `Post.audience`, `User.achievements`, `User.interests`, `User.profileVisibility`, `Report.author`) | Created by Mongoose on first write; indexes built by `syncIndexes` at start, like today | Yes: unused collections can be dropped |
| 2 | The ten departments | Defined in code (`config/hq.js`), so no seeding is needed | Yes |
| 3–4 | Employee records for the founder and existing staff | Created the first time each one uses a staff route: super admins as head of the Executive Office, the other roles in their own department, with no extra permissions, so nobody gains or loses access | Yes |
| 5 | Optional `Report.author` | Set when content is removed from now on; absent on older reports | Yes |
| 6 | Work already waiting | At each start, `backfillCases()` opens a case for every open report, open support request, pending document verification and unverified firm that has none. Running it again opens nothing | Yes: the cases can be deleted, and the originals are untouched |
| 7 | `AuditLog` TTL from 1 to 3 years | `AuditLog.syncIndexes()` at start rebuilds the changed index; `collMod` needs more than the `readWrite` role. Entries are kept | Yes |
| 8 | 2FA required for staff | Enforced on HQ now, and on `/admin` once its screens move into HQ (Phase 4). Staff without 2FA keep their member account and are asked to set it up | Yes |

## Order and safety

1. Everything is built and tested against the local and e2e databases first. The API tests drop and recreate their own test database. **Nothing touches production in this step.**
2. Before the first HQ release, a `mongodump` of production is taken and kept on the owner's computer (runbook in [ARCELLA_RELEASE_CHECKLIST.md](ARCELLA_RELEASE_CHECKLIST.md)).
3. Steps 3–7 run at API start or on first use and are idempotent, so a restart or a rollback to the previous build is safe: the old build ignores the new collections and the optional fields.
4. Production release only with the owner's approval. A push to `main` deploys, so HQ work stays on a branch until then.

## Rollback

Redeploy the previous commit on Render and Vercel. Data written by the new version stays in new collections or optional fields, which the old version ignores. Nothing needs restoring unless step 6 or 7 has to be undone, and both can be undone with a single command each.
