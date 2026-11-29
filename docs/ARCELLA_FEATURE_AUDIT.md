# Arcella: feature audit

Each feature is classified against the brief as **Tested** (implemented and covered by API and/or Playwright tests), **Incomplete**, **Partial**, **UI only**, **Backend only**, **Missing**, **Broken** or **Security concern**. Baseline at `21754fe`: all 34 API tests pass and the website builds. Playwright passed 62 tests with 4 skipped on the same code at `08e71eb`, in CI and locally.

No feature was found **Broken**, and none is **UI only**. No button in the app is a placeholder.

## Public platform

| Area | Feature | Status | Notes |
|---|---|---|---|
| Identity | Register, sign-up code, login, logout, reset, Argon2id | Tested | In production, the codes need the Gmail SMTP password on Render (still unset). |
| | 2FA (TOTP + recovery), devices, sign out others or all, login history, lockout | Tested | |
| | Google sign-in | Missing | Needs a Google OAuth client from the owner. |
| | College verification (email code or document review) | Tested | |
| | Professional identity verification (firms) | Partial | Staff can verify firms; there's no request flow for a member to ask. |
| Profiles | Photo, cover, headline, bio, skills, software, experience, education (several colleges), portfolio projects, certifications, languages, contact visibility, resume, profile views | Tested | |
| | Achievements, professional interests | Tested | Added after the audit. |
| | Public profile visibility (who can see the profile) | Tested | Every member, or connections only (others see the name card). |
| Feed | Text, photos (HEIC converted), video, reposts and quotes, comments with replies, likes, saves, edit, hashtags, mentions, reports | Tested | |
| | Questions and discussions; resource sharing | Tested | As separate Q&A and Resources sections, not post types. |
| | Visibility controls per post | Tested | Everyone, connections only, or a college group. |
| | Ranking | Tested | "Top": likes, comments ×2 and reposts ×3 over age, with the formula shown to members; "For you" and "My network" stay newest first. |
| | Reactions beyond like | Missing | Not built: likes cover it, and more reaction types add little for this audience. |
| Communities | Topic communities with rules, moderators, join and leave, community posts, member removal, insights, reports, search | Tested | Built after the audit (`/communities`, `/c/:slug`). Colleges stay the verified groups. |
| Networking | Connections, follow, suggestions, search, alumni by college, firm pages, block | Tested | |
| | Recommendations | Tested | Written by connections, shown once the recipient approves. |
| Visual | Stories, reels, project galleries with critiques, saved posts | Tested | |
| | Named save collections | Tested | Private collections of saved posts. |
| Careers | Jobs and internships, apply in the app with a resume, my applications, applicant pipeline, saved jobs, editing, filters, staff removal | Tested | |
| | Job verification and fraud reports | Partial | Jobs can be reported (`job` report type) and removed; there's no "verified employer" check before posting. |
| | Opportunity analytics | Partial | Application counts per job only. |
| Events and learning | Events (site visit, webinar, workshop, jury, competition) with RSVP, mentorship, resources | Tested | |
| | Announcements from the team | Tested | Sent from HQ: a banner on Home and a notification for every member. |
| Notifications | In-app, push, real time; preference groups; per-type toggles | Tested | |
| | Moderation-decision and system-announcement notifications | Tested | Authors are told of removals and can appeal; announcements reach everyone. |
| Messaging | 1:1 and college group chat, media, voice, GIFs, requests, delete, search | Tested | GIFs need `GIPHY_API_KEY`. |
| Help | Help center, support tickets with replies, report a problem | Tested | |
| AI | Writing help, resume feedback, job match | Incomplete | Built and tested against a stub; off until `ANTHROPIC_API_KEY` is set. |
| Premium | Plans and payments | Missing | Blocked on the owner (provider, business details). |

## Operations (today's `/admin`, the seed of HQ)

| Feature | Status | Notes |
|---|---|---|
| Roles (5) with inherited permissions, server-side `can()` | Tested | |
| Users: search, view, suspend, ban, restore, verify, role change (super admin only) | Tested | |
| Reports queue: remove or dismiss | Tested | No assignment, appeals or notice to the author. |
| Jobs and firms moderation, firm verified badge | Tested | |
| Support queue: answer, close | Tested | Statuses are open, answered and closed only; no assignment, priority, internal notes or SLA. |
| Audit log of staff actions | Tested | Deleted after one year (TTL). |
| Stats: totals and sign-ups per day | Tested | No DAU or MAU: `lastActiveAt` keeps only the latest time, with no history. |
| Employees, departments, workflows, approvals, incidents, CRM, finance, feature flags, monitoring | Tested | Built in HQ phases 1–7 (see [ARCELLA_PROGRESS.md](ARCELLA_PROGRESS.md)). Monitoring shows only what can be measured. |

## Security concerns found

None is critical; details and fixes are in [ARCELLA_SECURITY_AUDIT.md](ARCELLA_SECURITY_AUDIT.md).

1. Staff can use the admin panel without 2FA.
2. Session tokens last 30 days and are kept in `localStorage`.
3. The audit log deletes itself after a year.
4. There are no backups (Atlas M0).
5. The saved Render API token has expired, so deploys can't be verified from tooling.
