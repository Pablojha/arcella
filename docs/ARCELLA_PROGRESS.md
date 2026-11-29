# Arcella HQ: progress

The plan is in [ARCELLA_HQ_IMPLEMENTATION_PLAN.md](ARCELLA_HQ_IMPLEMENTATION_PLAN.md). Work happens on the `hq` branch; `main` deploys to production, so a phase is merged only when it's finished, tested and approved.

Order (decided 29 November 2026): Phase 1, then communities (Phase 8), then Phases 2–7, then 9. Free services only. Changes go in the existing [CHANGELOG.md](../CHANGELOG.md) rather than a second changelog.

- [x] **Phase 0: audit.** Seven documents in `docs/`; baseline: 34 API tests and the website build pass.
- [x] **Phase 1: foundation**
  - [x] `Employee`, linked to the one `User` account. Existing staff get one on first use, with today's access.
  - [x] HQ requires an active employee record, and everything but `/me` requires two-factor sign-in (security finding S1).
  - [x] Permissions granted in HQ add to the role's, but only while two-factor sign-in is on (`can()` checks both).
  - [x] `DailyActive`: each member counted once a day, kept 400 days, for honest DAU, MAU and retention.
  - [x] Audit log kept 3 years instead of 1, existing entries kept (S4).
  - [x] `/hq` page: the two-factor prompt, then the ten departments with heads and team size. Hidden from members, who get "not found". Link in More for staff.
  - [x] Tests: an API test (gate, two-factor, grants, offboarding, activity, retention) and a browser test (desktop and phone).
- [x] **Phase 8a: communities** (moved up)
  - [x] Create a community with a topic, description and up to 10 rules; join and leave; Discover and Joined lists with topic filters and search.
  - [x] Members post into it; its posts reach members' My network feeds and show "in <community>".
  - [x] The owner picks moderators. Moderators edit the description and rules, remove posts and comments, remove members (who can still read but not rejoin, post, comment or like) and let them back. They see insights.
  - [x] Communities can be reported to Arcella's staff and found in search. Deleting one removes its posts. An owner who deletes their account hands over to a moderator.
  - [x] Tests: an API test covering each rule, and a browser test (create, join, post, remove a member) with an accessibility scan.
- [x] **Phase 8b: the other public gaps**
  - [x] Connections-only posts (not repostable, mentions only reach connections) and connections-only profiles (strangers see the name card).
  - [x] A "Top" feed ranked by a formula shown to members: likes, comments ×2 and reposts ×3 over the post's age.
  - [x] Recommendations from connections, shown once approved; achievements and interests on profiles.
  - [x] Private collections of saved posts.
  - [x] Announcements from HQ (`announcements:send`): a banner on Home and a notification for every member, until they end.
  - [x] Account deletion and data export cover the new records.
  - [x] Tests: an API test of every rule and a browser test of the member journeys.
- [x] **Phase 2: HQ core**
  - [x] Command centre: 17 figures in five groups. Each shows its window, source and formula; retention and DAU/MAU wait for enough history, and availability says no monitor is connected. Never invented.
  - [x] People: the directory (active, invited, offboarded). Invite an existing account by email; they accept or decline in HQ. Change title, departments with level, manager and permissions. You can only grant what you hold, never on your own record, and never site roles. Offboard with a reason, which ends access and staff role and signs out every device. Recent actions are shown to the person and to managers.
  - [x] Departments: team with levels, and objectives that heads (or `departments:manage`) edit.
  - [x] Tests: an API test (figures, invitation, grants, objectives, activity, offboarding, audit) and two browser tests (staff gate; founder journey with an accessibility scan).
- [x] **Phase 3: workflow engine**
  - [x] One `Case` model for every kind of work, with types in `config/cases.js`. Each type has a department, statuses, allowed moves and the permission needed to work it. Five types so far: support, moderation, appeal, college verification and firm verification.
  - [x] Assignment (only to colleagues whose permissions cover the case, who are notified), priority, due time from the type, internal notes, append-only history and the outcome.
  - [x] Escalation: every 10 minutes, overdue cases become urgent once and the department's heads are told.
  - [x] Events (`DomainEvent`): a unique key per event, so a retried request is a no-op; failures are retried up to 5 times and never fail the member's request.
  - [x] Workflows tab: filters by kind, mine, overdue and finished, and a case sheet with the link to the tool where the work is done.
- [x] **Phase 4: platform → HQ**
  - [x] Reports (one case per reported item, counting repeat reports), support requests (new → waiting when answered → in progress when the member replies → closed), document verifications (resubmissions follow) and new firms open and move cases on their own. A decision is made once, in the tool that owns it.
  - [x] Removal notices tell the author why, with an appeal link. Appeals are decided by someone other than the moderator, and the member is told the outcome.
  - [x] Backfill of work that was waiting before HQ.
  - [x] Tests: an API test of the whole flow (including idempotency, escalation and backfill) and a browser test (case → move → note → remove in the queue → appeal).
- [x] **Phase 5: governance and engineering**
  - [x] Two-person approvals: making someone an admin or super admin, granting sensitive HQ permissions (`users:ban`, `audit:read`, `employees:manage`, `departments:manage`, `flags:manage`) and the sign-up switch. Checks run again when approved; requests expire after a week; the requester never decides. While nobody else holds the power (a company of one), the change applies at once and is recorded as approved by its only holder.
  - [x] Incidents: SEV-1…4, eight categories, the seven-stage lifecycle (forward only; review needs a root cause), commander and owner, and a timeline of every change, update, action and communication. No delete. SEV-1 and SEV-2 alert the heads of the Executive Office and Engineering.
  - [x] Switches that really act: pause sign-ups (needs approval) and pause new communities.
  - [x] Engineering: API uptime and memory, database ping, event backlog, deploys and checks from GitHub's public API (cached 5 min), and "not connected" for error tracking.
  - [x] Tests: an API test (sole and two-person approvals, expiry, switches, incident rules, engineering) and a browser test (approve a promotion, run an incident, engineering page with an accessibility scan).
- [x] **Phase 6: business operations**
  - [x] Nine more case types on the same engine, opened by hand in HQ: partnership leads (Lead → Contacted → Qualified → Meeting → Proposal → Negotiation → Signed / Lost), feature requests, campaigns, onboarding and offboarding, releases, risks, contracts and expenses.
  - [x] Each type declares its form once; the API checks it (by field label) and HQ draws it. Details can be edited later, with the change in the history.
  - [x] Releases and expenses are approved by someone other than whoever opened them (expenses also need `finance:approve`). Finance shows only what people record: nothing is invented.
- [x] **Phase 7: analytics**
  - [x] Department figures on each department's page, each with its formula, window and source: first response and time to close (Support), time to decide a report and appeals overturned (Trust), members contributing (Community), activation (Growth), qualified pipeline and partnerships signed (Partnerships), applications reaching an offer (Careers), time to recover and change failure rate (Engineering), backlog and releases (Product), expenses paid and awaiting and high-impact risks (Finance).
  - [x] Shown to the department and to `analytics:read`; money figures only to Finance and `finance:manage`. No figure measures one person's output.
  - [x] Tests: an API test (field checks, pipeline moves, independent approval, department figures and who sees them) and the browser founder journey (expense refused to its opener, approved by the other founder, paid, counted in Finance).
- [x] **Phase 9: quality and release**
  - [x] Security review: sign-in emails removed from the HQ directory. A security test covers sessions, injection, escalation, records and bursts.
  - [x] Accessibility: WCAG 2.2 AA scans on the command centre, engineering, communities and the existing pages, on desktop and phone.
  - [x] Performance: indexes behind every new list; HQ lazy-loaded (10.6 kB gzip); scaling steps in [ARCELLA_SCALING.md](ARCELLA_SCALING.md).
  - [x] Release: [ARCELLA_RELEASE_CHECKLIST.md](ARCELLA_RELEASE_CHECKLIST.md) (free backup, deploy checks, rollback) and [ARCELLA_PRODUCTION_READINESS.md](ARCELLA_PRODUCTION_READINESS.md).
  - [ ] **Merge `hq` into `main` (deploys): waiting for the owner's approval.**

## Phase 1 report

| | |
|---|---|
| Objective | Company identity and access, before anyone else joins |
| Files created | `backend/src/config/hq.js`, `models/Employee.js`, `models/DailyActive.js`, `services/staff.js`, `controllers/hq.controller.js`, `routes/hq.routes.js`; `frontend/src/pages/HQ.jsx`; `e2e/tests/hq.spec.js` |
| Files modified | `middleware/auth.js` (`can` checks HQ grants, new `staff`, activity counting), `models/AuditLog.js`, `server.js`, `routes/index.js`, `App.jsx`, `pages/More.jsx`, `test/api.test.js`, docs |
| Database | New collections `employees` and `dailyactives`; the audit log TTL index is rebuilt with 3 years. Nothing removed or rewritten. |
| API | `GET /api/hq/v1/me`, `GET /api/hq/v1/departments` |
| Security | Two-factor sign-in required for HQ; HQ grants void without it; offboarded employees lose HQ grants at once |
| Tests | 35 API tests and 64 browser tests pass (4 skipped by design) |
