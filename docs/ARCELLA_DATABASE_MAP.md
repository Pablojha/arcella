# Arcella: database map

MongoDB (Atlas M0, one database), accessed only through Mongoose models in `backend/src/models`. All ids are ObjectIds; `→` marks a reference.

## Existing collections (canonical; HQ must reuse these, never copy them)

| Model | Holds | Key references and indexes |
|---|---|---|
| **User** | The single identity: profile, `memberships[]` (colleges, verified flag, role), `role` (site role), `status`/`suspendedUntil`, `twoFactor`, `blocked[]`, `notificationsOff`, `lastActiveAt` | indexes on `role`, `status`, `memberships.college` |
| Device | One signed-in session per device (`sid` in the JWT) | → User |
| LoginEvent | Sign-in attempts (success or failure, IP, agent), used for lockout and history | → User |
| Otp | One-time codes (sign-up, reset, college email) | |
| Connection, Follow, ProfileView | Social graph and profile views | → User ×2 |
| Post, Comment, Story | Feed content (`Post.college` for group posts, `Post.firm` for firm posts, `tags`, `mentions`) | → User, College, Firm |
| Project, Critique | Portfolio projects and reviews | → User |
| Question, Answer | Q&A with votes | → User |
| Resource, Event, Session | Learning resources; events with RSVP; mentorship sessions (mentor settings live on `User.mentor`) | → User |
| College | Colleges with `domains`, `admin`, `coAdmin` | |
| Verification | College verification requests (email or document stored as a Buffer, not selected by default) | → User, College, reviewer |
| Firm | Company pages: `owner`, `admins[]`, team, followers, `verified` | → User |
| Community | Topic communities: `owner`, `moderators[]`, `members[]`, `banned[]` (not selected by default), `topic`, `rules[]`; `Post.community` links its posts | → User; index on `members` |
| Job, Application, Resume | Listings, applications with a status pipeline and a private resume Buffer | → Firm, User |
| Message, GroupMessage, ChatState | 1:1 and college chats; per-user pin, hide and read state | → User, College |
| Notification, PushSubscription | In-app notifications, Web Push endpoints | → User |
| Report | Reports of any content type (`type`, `target`), status open, removed or dismissed | → User (reporter, resolvedBy) |
| SupportTicket | Member requests with replies; status open, answered or closed | → User |
| AuditLog | Staff actions (`actor`, `action`, `target`, `details`, `ip`); TTL one year | → User |

## Gaps that block HQ

1. **No activity history.** DAU, MAU and retention can't be computed from `User.lastActiveAt`, which is overwritten on every visit.
2. **No company structure.** Nothing records employees, departments or reporting lines.
3. **Reports and tickets have no owner.** There's no assignee, priority or SLA, and no appeal attached to a decision.

## New collections for HQ (✅ = built; each references the canonical models)

| Model | Purpose | Notes |
|---|---|---|
| `DailyActive` ✅ | `{ user, day }`, unique; written at most once a day per member by the `auth` middleware | DAU, MAU, retention and activation. Kept 400 days (TTL). |
| `Department` ✅ | `key` (unique), `objectives[]` (title, metric, target, due, done), `updatedBy` | Names and responsibilities live in `config/hq.js`; heads are employees with level `head`. |
| `Employee` ✅ | `user → User` (unique), `title`, `departments[]` with a level each (head, lead, member, intern), `manager → Employee`, `permissions[]`, `status` (invited, active, offboarded), dates | Linked to the canonical User; private HR fields are never added to User. |
| `Case` ✅ | The workflow engine (14 types: 5 fed by the platform, 9 opened by hand): `type`, `department`, `title`, `status`, `priority`, `owner`, `assignee`, `due`, `subject` (type and id of any canonical record), `fields` (validated per type), `notes[]` (internal), `history[]` (append-only), `resolution` | One collection serves support, moderation, appeals, verification, CRM, feature requests, onboarding and the rest; see the plan. |
| `Approval` ✅ | `action`, `payload`, `requestedBy`, `decidedBy` (must differ), `status`, `reason`, `expiresAt` | Two-person rule for high-risk actions. |
| `Incident` ✅ | `code` (INC-n), `severity`, `category`, `services[]`, `commander`, `owner`, `status` (lifecycle), `timeline[]` (append-only), `rootCause`, `actions[]` | Never deleted; edits are added to the timeline. |
| `Recommendation` ✅ | `author`, `recipient`, `relationship`, `text`, `status` (pending, shown, hidden); one per author and recipient | Shown on profiles once approved. |
| `Collection` ✅ | `user`, `name`, `posts[]` | Private groups of saved posts. |
| `Announcement` ✅ | `title`, `body`, `link`, `until`, `author` | The Home banner; each send also notifies every member. |
| `Income` ✅ | `amount` (paise, a whole number), `source` (`config/finance.js`), `payer`, `receivedOn` (India date), `method`, `reference`, `note`, `recordedBy`, `voided { at, by, reason }` | HQ → Money. Never edited or deleted: a mistake is voided with a reason and recorded again, both audited. Paid expenses come from `Case` (type `expense`, status `paid`). |
| `FeatureFlag` ✅ | `key`, `enabled`, `audience` (staff, percentage), `updatedBy` | |
| `DomainEvent` ✅ | Outbox: `type`, `subject`, `key` (unique, for idempotency), `status`, `attempts`, `error` | Feeds HQ queues from platform actions. |

Existing models gain only optional fields:

- `Report`: `author` (who posted removed content, so they can be told and appeal). Cases point at their subject, so `Report` and `SupportTicket` need no link back.
- `AuditLog`: the TTL is lengthened to 3 years (see the security audit).

No field is removed or renamed, and no existing document needs rewriting. See [ARCELLA_MIGRATION_PLAN.md](ARCELLA_MIGRATION_PLAN.md).
