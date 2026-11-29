# Arcella: API architecture

## Conventions in use (kept for HQ)

- Base path `/api`; one router per domain. JSON in and out; errors are `{ message }` with the right status (400 validation, 401 sign in, 403 forbidden, 404 not found, 409 conflict, 429 limited).
- Lists use cursor pagination via `utils/query.js` `paginate()`: `?cursor=&limit=` → `{ items, next }`.
- Every route declares its zod schema `validate(schema, 'body' | 'query')`, its limiter, and on staff routes `can('<resource>:<action>')`.
- Permission names use `resource:action` (`users:suspend`, `reports:resolve`). The brief's names map one to one: `members.suspend` becomes `users:suspend`, `reports.resolve` becomes `reports:resolve`. Keeping the existing style avoids renaming permissions that are already tested.
- Staff actions call `audit(req, action, target, details)`.

## Existing surface

The full list is in [API.md](API.md). The current staff routes are `/api/admin/*` (stats, users, colleges, reports, jobs, firms, audit) and `/api/support/queue|:id/answer`.

## Proposed HQ surface: `/api/hq/v1`

HQ routes go through `auth → staff → can(permission) → scope`. `staff` requires an active `Employee` and 2FA. Rate limits use `writeLimiter`.

| Method and path | Permission | Purpose |
|---|---|---|
| `GET /overview` | `analytics:read` | Command centre: each metric with `{ value, window, source, formula }`, or `{ unavailable: reason }` |
| `GET /analytics/platform?from&to` | `analytics:read` | DAU, MAU, DAU/MAU, activation, retention, content, jobs, applications |
| `GET /employees` · `GET /employees/:id` | `employees:read` | Directory; private fields only for HR, the person's manager and the founder |
| `POST /employees/invite` | `employees:manage` | Invites an existing member by email; they accept in HQ |
| `PATCH /employees/:id` | `employees:manage` | Title, departments, manager, permissions (granting `admin`+ needs an approval) |
| `POST /employees/:id/offboard` | `employees:manage` | Revokes access and devices in one step |
| `GET /departments` · `GET/PATCH /departments/:key` | `departments:read` / `departments:manage` | Overview, head, members, objectives |
| `GET /cases?type&department&status&assignee` · `POST /cases` | `cases:read` / `cases:create` (scoped to department) | The workflow engine |
| `GET /cases/:id` · `PATCH /cases/:id` | same, plus scope | Edit fields, assign, set the due date |
| `POST /cases/:id/transition` | per-type transition permission | `{ to, note }`, checked against the type's transition table |
| `POST /cases/:id/notes` | `cases:read` and scope | Internal note (never shown to members) |
| `GET /approvals` · `POST /approvals/:id/decision` | `approvals:decide` | Approve or reject; the approver must not be the requester |
| `GET /incidents` · `POST /incidents` · `PATCH /incidents/:id` · `POST /incidents/:id/timeline` | `incidents:read` / `incidents:manage` | Lifecycle and append-only timeline |
| `GET /flags` · `PUT /flags/:key` | `flags:read` / `flags:manage` | Feature flags (sensitive ones need an approval) |
| `GET /audit` | `audit:read` | Moved from `/api/admin/audit`; the old path is kept as an alias |

The existing `/api/admin/*` routes stay and are reused by the HQ screens. Nothing is duplicated.

## Platform → HQ events

When a platform action creates work for the team, its controller calls `emit(type, subject, key)` (`services/events.js`, new). This writes a `DomainEvent` with a unique `key`, so a retried request can't create a second event. A handler runs right away, and anything that fails is retried every minute up to five times. Each handler opens or updates a `Case`, and handlers never emit further events, so there are no loops.

| Event | Case created or updated |
|---|---|
| `report.created` | `moderation` case in Trust and Safety, linked to the Report |
| `support.created` / `support.followup` | `support` case in Customer Support |
| `verification.requested` (document) | `verification` case in Community Operations |
| `firm.created` | `firm_verification` case in Partnerships |
| `job.reported` | `moderation` case in Careers |
| `auth.locked` (repeated failures) | `investigation` case in Trust and Safety |
| `content.removed` | Notifies the author, with an appeal link that opens an `appeal` case |
