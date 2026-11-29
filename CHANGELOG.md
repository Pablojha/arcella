# Changelog

## November 2026: Money in HQ

- **HQ → Money** (finance staff and the owner): how much income came in, from where and from whom, for this or last financial year (April to March), the last 12 months, or all time.
  - A chart of money in and out per month, with paid expenses from Workflows beside the income. It has a table view and readable tooltips.
  - Income by source (partnerships, sponsorships, job listings, advertising, events and more) and the top payers.
  - Record income as it arrives. A mistake is voided with a reason rather than deleted, so the record stays complete, and both steps are in the audit log.
- The Finance department's page now shows income received in the last 30 days.

## November 2026: the auth service

- **Sessions in HttpOnly cookies** with CSRF protection, instead of `localStorage` (released 29 November). Real-time connections use short tickets.
- **The auth service** (`backend-springboot/`, Spring Boot 4) runs sign-in, inside the API's own server as a native binary that listens only on `127.0.0.1`. It needs no other host and costs nothing extra. Sessions from before the switch keep working, so nobody is signed out. It brings:
  - 10-minute sessions with rotating refresh tokens, "Sign out everywhere", and a stricter password policy (10+ characters, common and breached passwords refused);
  - an audit trail of every account event.
  - Node signs every call to it, and it reads the same accounts, so passwords and two-factor carry over.
- **Continue with Google** (with the auth service): sign up, sign in, or connect Google to an existing account from Settings → Security. Members who joined with Google can set a password later.
- Log in with your **username** as well as your email.
- Fixes found while testing: "Resend code" no longer reveals whether an account exists, and a too-weak new password no longer uses up a reset code.
- Security: the auth service runs on Spring Boot 4.1.3; the 3.4 line had known critical vulnerabilities ([docs/SECURITY_AUDIT.md](docs/SECURITY_AUDIT.md)).

## November 2026: more for members (released 29 November 2026)

- **Connections only:** limit a post, or your whole profile, to your connections.
- **Top** on Home ranks the last week's posts by likes, comments and reposts, newer ones first, and says how.
- **Recommendations:** connections write them, and they show on your profile once you approve.
- **Achievements and interests** on profiles.
- **Collections:** sort saved posts into named groups from a post's ⋯ menu.
- **Announcements** from the Arcella team appear on Home until you close them.
- Fix: notification settings always show your saved choices, even right after the app opens with an older copy of your profile.

## November 2026: business operations and department figures (released 29 November 2026)

- **New case** in HQ Workflows: partnership leads through a pipeline from first contact to signed, feature requests, campaigns, onboarding and offboarding checklists, releases, risks, contracts and expenses, each with its own checked details.
- Releases and expenses need someone other than whoever opened them to approve.
- **Department figures** on each department's page, such as first response time, time to decide a report, activation, the partnership pipeline, offer rate, time to recover and expenses, each with how it's counted.

## November 2026: approvals, incidents and engineering (released 29 November 2026)

- **Approvals:** making someone an admin or super admin, granting the most powerful HQ permissions and pausing sign-ups need a second person who holds that power. Requests expire after a week, and nobody approves their own.
- **Incidents:** open, classify, assign, contain, recover, resolve and review, with a commander, an owner and a timeline of everything that happened. Serious ones alert the leadership.
- **Engineering:** live server and database health, background events, and recent deploys and checks from GitHub. Error tracking says plainly that it isn't connected.
- **Switches:** pause new sign-ups or new communities without a release.

## November 2026: HQ workflows and appeals (released 29 November 2026)

- **Workflows** in HQ: reports, support requests, college document verifications and new firms each open a case in the right department. Cases have an assignee, priority, due time, internal notes and a history that's only ever added to. They follow on their own as the work is done in the existing queues.
- Overdue cases are escalated to urgent, and the department's heads are told.
- **Appeals:** when something you posted is removed after a report, you're told why and can appeal once. Someone other than the moderator who removed it decides, and you're told the outcome.

## November 2026: Arcella HQ core (released 29 November 2026)

- **Command centre** (for admins and people granted it): members, daily and monthly active members, retention, content, reports, documents and support requests waiting, open roles, applications, verified colleges and firms. Every figure says how it's counted, over what window and from where, and figures without a real source say so.
- **People:** invite members of Arcella to the team by their account's email, then set their title, departments, level, manager and HQ permissions. Offboarding ends their access and signs them out everywhere. Each step is in the audit log.
- **Departments:** each one's team and objectives, kept by its heads.

## November 2026: communities (released 29 November 2026)

- **Communities** (More → Communities): topic groups anyone can read and members post in, each with a description and rules. Find them under Discover by topic or name, or in search.
- Posts in a community show "in <community>" and reach its members' My network feeds.
- The **owner** picks moderators. **Moderators** keep the rules up to date, remove posts and comments, and remove members, who can still read but can't rejoin, post, comment or like there. Only moderators see the insights: members, posts, and posts and posters this week.
- Communities can be reported to Arcella's team. If an owner deletes their account, a moderator takes over.

## November 2026: Arcella HQ foundation (released 29 November 2026)

- **Arcella HQ** at `/hq`, the company's own workspace, linked from More for staff. Members who aren't on the team get "not found".
- **Employee records** linked to each team member's one account, with their title, departments and level. Existing staff get one on first use, with exactly the access they have today.
- **Two-factor sign-in is required for HQ.** Permissions granted in HQ count only while it's on, and end at once when someone is offboarded.
- **Daily activity** is counted, once per member per day, so the coming dashboard can show real daily and monthly active members.
- The audit log is kept for three years instead of one.
- Plan and audit: `docs/ARCELLA_*.md`.

## November 2026: code cleanup

- One `toast.run(action, successMessage)` replaces 31 hand-written try/catch/toast blocks and local `run` helpers across the app.
- One private-file helper (`backend/src/utils/files.js`) serves resumes and verification documents, replacing three copies of the headers and file-type maps.
- Firm access ("runs this firm": owner or chosen admin) is defined once in `utils/access.js`, next to the college equivalents, instead of five ways in three controllers.
- The browser tests share one accessibility scan and one upload helper.
- About 60 fewer lines, no change in behaviour: 34 API tests and the full browser suite pass.

## November 2026: AI assistant (off until a key is set)

- **Writing help:** "Improve with AI" in the post composer; "Suggest a headline" and "Draft/Improve with AI" for the About section in Edit profile. Facts, #hashtags and @mentions are kept, and nothing is invented.
- **Resume feedback** on your saved PDF resume: a summary, strengths and improvements.
- **How well do I match?** on job pages: a fit score, what you already have, what to build or show, and advice.
- Runs on Claude Opus 5.5 through the official Anthropic SDK on the API server, with structured outputs for the analyses and Anthropic's default server-side fallback if the model declines. Needs `ANTHROPIC_API_KEY` on Render; until then every AI button stays hidden and the routes answer 503. 20 requests per member per hour.
- Tests: an API test against a local stand-in for the Claude API (model, key, fallback, PDF document block, structured output, refusal) and browser tests for both the switched-off and switched-on app.

## November 2026: help and support

- **Help** (More → Help and support): a Help center answering common questions from how Arcella works, **Contact support** by topic, and **My requests** with the team's replies and follow-ups.
- **Report a problem** (in the app's footer) opens the form with the page you were on, sent along with your browser to help find the problem.
- **Admin → Support** for the support role and above: open, answered and closed requests, reply and close. Members are notified of replies, and every reply or closing is in the audit log. Support requests are included in data exports and deleted with the account.

## November 2026: firm admins, firm posts and insights

- **Firm admins:** the owner picks admins from the firm's team list (Team tab). Admins post roles, see applicants and post as the firm; leaving the team ends the role.
- **Posts as the firm** (firm page → Posts) appear under the firm's name with "Posted by…", and reach the firm's followers in their My network feed.
- **Insights** for the owner and admins: followers, open roles, applications, shortlisted, interviews and offers.
- Notifications for firm admin roles and for job or firm pages removed by moderators now have their own wording.

## November 2026: richer profiles

- **Languages and certifications** (name, issuer, year, link) on profiles.
- **Contact details with privacy:** members choose who sees their email and an optional phone number (only me, connections or everyone); `GET /api/users/:id` returns only what the viewer may see as `contactInfo`.
- **Profile views:** each viewer counts once a day; your profile shows how many people viewed it in 30 days and who (kept 90 days, only visible to you).
- **Saved resume:** keep one private resume on your profile and apply to jobs with it in one tap.

## November 2026: message requests, unsend and chat search

- **Message requests:** anyone who isn't blocked can send one first message to a member they aren't connected with (Message on any profile). It waits under **Messages → Message requests** until the member replies, and the sender can't send more meanwhile. Connections, verified batchmates and existing chats work as before.
- **Unsend** your own messages from the long-press menu; they disappear for both people at once, with any photo, video or voice note.
- **Search a chat** from its menu.

## November 2026: hashtags, mentions, following and notification choices

- **#hashtags** in posts link to a feed of every post with that tag (`/tags/:tag`). **@username** in posts and comments notifies that member and links to their profile; only real members become links, and email addresses are never read as mentions.
- **Edit a post's words** from its menu. Hashtags and mentions update, only newly mentioned members are told, and the post shows "edited".
- **Follow** members without connecting: their posts join your My network feed and they're told. Profiles show followers. Blocking ends follows both ways.
- **Notification choices** (Settings → Notifications): switch off likes, comments, mentions, network, posts, jobs or mentoring notices. Security alerts and verification results always arrive.

## November 2026: photos that always show

- Photos in formats the browser can open but the API doesn't store (AVIF, BMP, HEIC in Safari) are converted to JPEG before upload. iPhone HEIC photos are accepted with Cloudinary and delivered as JPEG.
- Media lost before Cloudinary was set up (Render's free plan wipes its disk on every restart) no longer shows as broken: profile photos fall back to initials, and other photos and videos show an "unavailable" placeholder. In production the API refuses to start without Cloudinary, so this can't happen again.
- The Create a post shortcuts wrap on wider screens instead of cutting off Job.

## November 2026: staff roles and the admin dashboard

- **Roles:** support (read users and reports), moderator (resolve reports, suspend accounts, take down jobs), admin (verify, ban, colleges, firm badges, audit log) and super admin (hands out roles). Every admin route checks its permission on the server, and the dashboard shows only the tabs a role can use. Existing site admins became super admins (`ADMIN_EMAIL` addresses) or admins at start-up.
- **Suspend, ban and restore** from Admin → Users, with a reason the member sees at sign-in. Suspending signs the account out everywhere. Staff can't act on themselves or on staff of their own rank or above.
- **Audit log** (Admin → Audit log) of every staff action, kept for a year.
- **Job and firm moderation:** search every job and firm, remove one with a reason (the owner is told), and give firms a verified badge that shows on their page and card.
- **Overview:** members active this week, joined this week and month, suspended accounts, applications, firms and connections, plus a chart of weekly sign-ups for the last 12 weeks (with a table for screen readers).
- Tests: a new API test for every permission boundary (28 in all) and a browser journey (promote, the moderator's tabs, suspend, the member's sign-in message, audit log, axe check) on desktop and phone.

## November 2026: account security

- **Where you're signed in** (Settings → Security): every device with when it was last active, sign out any one of them, or all except this one. Logging out now ends the session on the server too, and a signed-out device's live connection closes at once. Sessions from before this change keep working until the member signs out other devices or changes their password.
- **Two-factor sign-in** with any authenticator app (TOTP): set up with a key or an otpauth link, confirmed with a code, plus 8 single-use recovery codes. Codes can't be reused, and the setup secret is never sent to the app again. A password reset doesn't switch it off, because it proves the inbox, not the phone.
- **Lockout:** 5 failed sign-ins on an account within 15 minutes lock it for 15 minutes, on top of the per-IP limit.
- **Recent sign-ins** list successful and failed attempts (kept 90 days). Signing in on a new device sends a notification, and an email once a mail provider is set.
- Data export now includes signed-in devices and sign-in history; deleting an account removes both.
- Tests: 3 new API tests (27 in all), including RFC 6238 vectors checked during development, and a browser journey (devices, two-factor setup, sign-in with a recovery code, server-side logout) on desktop and phone.

## November 2026: job applications and hiring

- **Apply in Arcella.** Roles without an external link take applications in the app: a resume (PDF or Word, up to 3 MB) and an optional note. Applicants follow each one under **Jobs → Applied**, see interview times on the role, get a notification at every stage, and can withdraw.
- **Hiring pipeline.** The poster, the firm's owner and its admins see **Applicants** for each role: stage tabs with counts, the note, the resume, a Message button, and stage changes (shortlisted, interview with date and details, offered, not selected). **Jobs → Hiring** lists their roles with applicant counts. Roles can be edited, closed and reopened.
- **Resumes are private.** They are stored in the database, not at a public URL, and only the applicant and the people hiring can download them. They are deleted with the role or the account and appear in data exports without the file.
- **Saved jobs** (**Jobs → Saved**), and filters for workplace (on-site, hybrid, remote) and experience. Existing roles get their workplace from the old remote flag at start-up.
- **Security fix:** "I work here" on a firm page is self-declared, but it let anyone post roles in the firm's name. Only the firm's owner and the admins it names can now post its roles or see their applicants.
- **Accessibility fixes:** the job, event and question pages had two `h1` headings. The phone header's notification button now includes its unread count in its name (WCAG 2.5.3).
- Tests: a new API test for the whole pipeline (24 in all) and a browser journey (post, filter, save, apply, download the resume, schedule an interview, notification) with axe checks, on desktop and phone.

## November 2026: several colleges and group chats like direct messages

- **Several colleges per member.** Profiles have an **Education** section: each college with the member's role, degree level (undergraduate, postgraduate or advanced research), degree and years. Each one can be verified (college email or document) and opens that college's private group, so members belong to every group they verified. The **College** page switches between them, and members choose which college is their main one.
- Group access, members lists (grouped by batch, with each member's degree), Important-post audiences, college-only events (the host picks the college), stories for college mates, batchmate messaging and group admin roles now work per verified college. Leaving a college also ends any admin role in its group.
- Existing members keep their verified college: the API copies it into their memberships at start-up, without changing anything else.
- **Group chats work like direct messages:** photos, videos, voice notes, GIFs, emoji reactions, typing dots and live updates over Socket.IO, in the same bubbles and composer as direct messages, with sender names and group roles. On phones a group chat opens full screen. Reports and deletes are in the long-press menu.
- Live group updates only announce new messages; each chat then fetches them through the API, so blocks still apply. Typing is not sent to people blocked either way.
- Deleting a group message or an account now also deletes the photos, videos and voice notes in it, and report previews show attachments.
- Tests: 3 new API tests (23 in all) and a new browser test file for education, the college switcher and live group chat on desktop and phone.

## November 2026: legal and compliance

- **Terms of Use** now cover disclaimers, limitation of liability (cap to be set by the operator), indemnity, intellectual property and licences, moderation, a Grievance Officer under India's IT Rules 2021 (acknowledge in 24 hours, resolve in 15 days), and how the terms end or change.
- **Privacy Policy** now covers rights under India's DPDP Act 2023, GDPR (EU and UK) and CCPA/CPRA (California), legal bases, data location, breaches and how to use each right.
- New **Community Guidelines** (`/guidelines`, the moderation policy), **Copyright Policy** (`/copyright`, notice and counter-notice) and **Accessibility Statement** (`/accessibility`, WCAG 2.2 AA status and known gaps). All are in the footer, Settings and the sitemap.
- **Settings → Your data** downloads a JSON copy of the member's account, content, messages, connections and settings (`GET /api/users/me/export`). It never includes password hashes or push keys, and shows other people's likes and follows as counts.
- "Copyright or IP" is a new report reason.
- [docs/COMPLIANCE.md](docs/COMPLIANCE.md) lists what is in place and the owner's to-dos for each area: data protection, liability, IP, payments (PCI DSS), user content, accessibility, contracts, and business structure and tax.

## November 2026: production hardening

Starting point: tag `v1.0-pre-hardening`. Findings and reasoning: [docs/AUDIT.md](docs/AUDIT.md).

### Security
- Admin rights need an email proven with a one-time code. Production has no email provider yet, so it was granting admin to whoever registered an admin address first. While codes are off, an existing account can't be re-registered over.
- Passwords are hashed with Argon2id; older bcrypt hashes upgrade at the next sign-in without signing anyone out.
- zod 4 (fixes GHSA-mrhx-c7xc-m3w5). Patch updates for express-rate-limit, mongoose and the Vite React plugin. The API audit is clean.
- JWT algorithm pinned to HS256.
- The website sends a Content-Security-Policy, HSTS, nosniff, Referrer-Policy, Permissions-Policy and COOP, and refuses framing. The dark-mode script moved out of `index.html` so no inline script is needed.
- Links from member content render only if they are http(s), mailto or tel.
- A root `.gitignore` keeps every `.env` variant out of git.

### Legal and privacy
- New Terms of Use, Cookie Policy and Refund Policy pages; the Privacy Policy now covers chats, notifications, browser storage, third-party services and retention. Business details still to be confirmed show as marked placeholders (`frontend/src/config/site.js`).
- Consent to the Terms and Privacy Policy at sign-up, recorded as `termsAcceptedAt`.
- A cookie notice and **Cookie settings**: essential storage only by default; preferences such as dark mode are remembered across visits only with consent.
- Policy links in a shared footer on the landing page, the policy pages, the More page and the home sidebar, and in Settings.

### Accessibility (WCAG 2.2 AA)
- Every page now passes axe-core in light and dark mode. Fixes: avatar colours darkened so initials meet 4.5:1, decorative initials hidden from screen readers, named photo buttons, larger touch targets, underlined links in text, `aria-pressed` on choice buttons, keyboard-reachable photo uploads, and labels that match what is on screen.
- Animations follow the system "reduce motion" setting.

### Fixes
- Logging out (or deleting your account) now always lands on the home page; it could land on the login page instead. Logging out is instant, and the device's notification cleanup runs in the background.

### SEO and performance
- Per-page descriptions and canonical URLs, a 1200×630 social preview image, structured data, `robots.txt` and `sitemap.xml`; the 404 and password-reset pages are kept out of search.
- The branded splash plays only when Arcella opens as an installed app, so web pages show content at once. The landing page is in the main bundle, libraries are in long-lived chunks, and hashed assets are cached as immutable.

### Testing and tooling
- A Playwright suite in `e2e/`: public pages and SEO tags, cookie notice, sign-up/login/logout/password reset, access control, 10 screen widths, WCAG checks and internal links.
- GitHub Actions CI: API tests and audit, website build and audit, then the Playwright suite.
- `vite preview` serves the production security headers; `AUTH_RATE_LIMIT` makes the sign-in limit adjustable for local testing.
- New docs: SECURITY.md, docs/API.md, docs/AUDIT.md, TODO.md, and an updated README.

## Earlier (October–November 2026)
- Instagram-style messaging: photos, videos, voice notes, GIFs, reactions, pinned and hidden chats, and Web Push notifications with in-app banners.
- Instagram-style feed and reels, a comments sheet with replies and likes, Important posts, college groups with admins and a group chat, Cloudinary uploads, and deployment to Vercel, Render and MongoDB Atlas.
