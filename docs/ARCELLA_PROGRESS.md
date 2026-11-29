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
- [ ] **Phase 8: communities** (moved up)
- [ ] Phase 2: HQ core (command centre, employees, departments)
- [ ] Phase 3: workflow engine
- [ ] Phase 4: platform → HQ
- [ ] Phase 5: governance and engineering
- [ ] Phase 6: business operations
- [ ] Phase 7: analytics
- [ ] Phase 9: quality and release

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
