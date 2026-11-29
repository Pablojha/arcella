# Arcella HQ and platform: implementation plan

This plan comes from the Phase 0 audit ([architecture](ARCELLA_CURRENT_ARCHITECTURE.md), [features](ARCELLA_FEATURE_AUDIT.md), [database](ARCELLA_DATABASE_MAP.md), [security](ARCELLA_SECURITY_AUDIT.md), [API](ARCELLA_API_ARCHITECTURE.md), [migration](ARCELLA_MIGRATION_PLAN.md)). **It needs the owner's approval before any phase starts.**

## The one architectural decision: one workflow engine, not forty modules

The brief lists about 40 operational modules across ten departments. Building each as its own model, API and screen would mean tens of thousands of lines that one person can't maintain.

Most of them are the same thing: an item of work with a type, a department, a status, an owner, a due date, notes and a history. Examples are support tickets, moderation cases, appeals, verifications, CRM leads, feature requests, onboarding, release approvals, campaigns, risks and contracts.

So HQ is built from:

1. **`Case`, one generic workflow model.** A config file declares each case type: department, statuses, allowed transitions with the permission each needs, and extra fields as a zod schema. Each new department module is a config entry plus, where needed, one small view. Server-side transition checks are written once and tested once.
2. **Real records stay canonical.** Users, posts, reports, firms, colleges, jobs and tickets stay where they are; a case only links to them. Actions such as suspending a user, removing a post or verifying a firm call the existing services, so the rules aren't written twice.
3. **Purpose-built models** only where the brief needs a different shape:
   - `Employee` and `Department`, for people and structure.
   - `Approval`, for the two-person rule.
   - `Incident`, for severity and an append-only timeline.
   - `FeatureFlag`.
   - `DailyActive`, for honest DAU and MAU.

## Phases

Each phase ends with API tests, a Playwright journey, a clean build, and an update to `docs/ARCELLA_PROGRESS.md` (checklist), `ARCELLA_CHANGELOG.md` and `ARCELLA_KNOWN_ISSUES.md`. Each phase is one or a few commits on the `hq` branch.

| Phase | Delivers | Size |
|---|---|---|
| **1. Foundation** | `DailyActive` tracking. `Employee` and `Department` with seed and migration of current staff. `staff` middleware (active employee and 2FA). Scoped `can()`. Extended permission map. Audit TTL to 3 years. HQ shell at `/hq` with permission-aware navigation, reusing the `ui/` kit (no new design system, just a few table and stat components). | M |
| **2. HQ core** | Command centre (each metric with its source, window and formula, or "unavailable"). Employee directory, invite, edit, offboard (signs out devices). Departments: head, members, responsibilities, objectives. Founder sees everything; heads see their department. | M |
| **3. Workflow engine** | `Case` with a per-type config, transitions, assignment, priority, due dates, internal notes, append-only history, escalation after due date. Event outbox (`DomainEvent`) with idempotency and retry. Case types: `support` (New → Assigned → In progress → Waiting for user → Resolved → Closed, with SLA), `moderation`, `appeal` (reviewed by someone other than the original decider), `verification`, `firm_verification`. | L |
| **4. Platform → HQ** | Reports, tickets, verifications, new firms and lockouts open cases automatically. Removal notices to authors with an appeal link. Backfill of open reports and tickets. Today's `/admin` panels move under HQ (same APIs). | M |
| **5. Governance and engineering** | `Approval` (requester ≠ approver) for admin+ role grants, finance approvals, sensitive flags. `Incident` (SEV-1…4, lifecycle, timeline, post-incident review). `FeatureFlag`. Engineering page: health check, deploys from the GitHub API (real), and "not connected" for error tracking. | M |
| **6. Business operations** | Case types and views: `lead` (CRM pipeline Lead → … → Signed/Lost, contacts, follow-ups), `feature_request` (roadmap and backlog), `campaign`, `onboarding`/`offboarding` checklists, `release`, `risk`, `contract`, `expense` (finance foundation, empty until real records are entered; no invented revenue). | M |
| **7. Analytics** | Platform analytics from `DailyActive` and real collections; department KPIs with documented formulas (first response and resolution time from case history, report resolution time, pipeline counts). | M |
| **8. Public platform gaps** | Topic **communities** (new `Community`: rules, moderators, join and leave, community posts via `Post.community`, community reports; reuses college-group code paths). Connections-only post visibility. Named save collections. Recommendations. Announcements. Relevance ranking as a documented, explainable score (recency, connection, engagement), with chronological kept as an option. | L |
| **9. Quality and release** | Security tests (IDOR, cross-department, escalation, invalid session), accessibility of HQ, performance (indexes, bundle), `docs/ARCELLA_RELEASE_CHECKLIST.md` with the backup and rollback runbook, production-readiness report. **Release only on approval.** | M |

Phase 8 can move earlier if the public platform matters more than HQ. Communities are the biggest gap members would notice.

## Deliberately not built

- **Microservices, Redis, queues or a second database.** One process on Render's free plan doesn't need them. The scaling path (Socket.IO Redis adapter, a paid Atlas tier, a background worker) is documented in Phase 9.
- **Invented numbers.** Monitoring, revenue and satisfaction show "not connected" or "no data yet" until a real source exists.
- **Payments.** These stay blocked on the owner, as before.
- **Staff reading private messages.** No route does this outside an approved, scoped and audited investigation case.

## Needs the owner's decision before or during the work

1. Approve this plan and its order, especially whether Phase 8 (communities) comes before HQ.
2. Where the work is delivered. A push to `main` deploys to production, so I propose a `hq` branch, merged only when you approve a release.
3. ~~Paid infrastructure~~. The owner decided on free services only (29 November 2026). Backups are a manual `mongodump` to the owner's computer, and testing before a release is the local e2e setup plus CI. There's no staging server.
4. The force-push of the cleaned git history (security finding S10).
