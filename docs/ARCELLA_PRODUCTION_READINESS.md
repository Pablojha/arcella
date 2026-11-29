# Arcella HQ: production-readiness report

This covers the `hq` branch, ready to merge into `main`. A merge deploys it: Render runs the API and Vercel the website. **The merge and deploy need the owner's approval**, and the release checklist must be followed ([ARCELLA_RELEASE_CHECKLIST.md](ARCELLA_RELEASE_CHECKLIST.md)).

## What ships

Phases 1–8 of [the plan](ARCELLA_HQ_IMPLEMENTATION_PLAN.md):

- **HQ:** two-factor sign-in for the team, employees and departments, the command centre, workflows for 14 kinds of work, appeals, two-person approvals, incidents, the engineering page and switches, business cases, department figures and announcements.
- **Members:** communities, connections-only posts and profiles, a Top feed, recommendations, collections, achievements and interests.

Details are in [ARCELLA_PROGRESS.md](ARCELLA_PROGRESS.md) and [CHANGELOG.md](../CHANGELOG.md).

## Tests

| Suite | Result |
|---|---|
| API (`npm test`, real MongoDB) | 42 of 42 pass, including the security test (forged and unsigned tokens, operator injection, unknown fields, privilege escalation, other people's records, burst limits) |
| Browser (Playwright, desktop and phone, WCAG 2.2 AA scans) | 74 passed, 0 failed, 4 skipped by design, on the final build (29 November 2026) |
| Website build | Clean; HQ is a separate 10.6 kB (gzip) bundle that only the team downloads |
| CI | Runs on `main` and on pull requests; open a pull request from `hq` to run it before merging |

## Data changes on deploy (all automatic and additive)

These run at start, are safe to repeat, and remove or rewrite nothing ([ARCELLA_MIGRATION_PLAN.md](ARCELLA_MIGRATION_PLAN.md)):

1. **The audit log's expiry index** is rebuilt from 1 year to 3 years, and existing entries are kept.
2. **Existing work gets cases:** every open report, open support request, pending document verification and unverified firm gets a case.
3. **New collections** start empty: employees, departments, daily activity, cases, events, approvals, incidents, switches, communities, recommendations, collections and announcements.

## What the owner should know before approving

- **Two-factor sign-in** is required to use HQ. Turn it on in Settings → Security first.
- **One super admin** means approvals are recorded as approved by their only holder. Add a second trusted super admin to get real two-person approval.
- **Making someone an admin or super admin** now goes through Approvals.
- **Activity is counted from deploy day.** Retention and DAU/MAU show "needs N days" until there's enough history.
- **Nothing is invented.** Availability and error tracking show "not connected", and finance shows only what's recorded.
- **New configuration (optional):** `GITHUB_REPO` sets the repository whose deploys the engineering page shows. It defaults to `Pablojha/arcella`; set it empty to turn the page's GitHub section off. No new secrets are needed.
- **Still waiting on the owner** (unchanged): the SMTP app password, the business details for the legal pages, and the AI key (optional).

## Risks and how they're handled

| Risk | Handling |
|---|---|
| A start-up step fails in production | Each one is idempotent and logs to Render. The API keeps serving, because a failed backfill only means fewer cases. Roll back by redeploying the previous commit. |
| Staff without two-factor lose HQ access | That's intended. `/admin` keeps working for them until two-factor is required there too (known issue). |
| The free plan's single process | Covered in [ARCELLA_SCALING.md](ARCELLA_SCALING.md). |
| Rollback | Redeploy the previous commit on Render and Vercel. The old build ignores the new collections and fields. |
