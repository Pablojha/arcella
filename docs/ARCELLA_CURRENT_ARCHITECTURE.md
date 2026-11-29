# Arcella: current architecture

Audit of commit `21754fe` (29 November 2026). The status of each feature is in [ARCELLA_FEATURE_AUDIT.md](ARCELLA_FEATURE_AUDIT.md).

## Shape

One modular monolith in one repository, with no separate services:

```
frontend/  React 19 + Vite 7 + Tailwind 4 PWA (React Router 7, framer-motion, axios)  → Vercel (arcella-seven.vercel.app)
backend/   Express 5 + Mongoose 8 + Socket.IO 4 + zod 4 (Node ≥ 20.12)               → Render free plan, Singapore (arcella-api-pablojha)
e2e/       Playwright suite (17 specs) run against a local API and the built site
           MongoDB Atlas M0 (one database) · Cloudinary (media) · Web Push (VAPID) · SMTP/Resend (mail) · Claude API (optional)
```

Pushing to `main` runs CI in GitHub Actions (API tests, website build, Playwright), and Vercel and Render then deploy automatically. There is no staging environment.

## Backend layout (`backend/src`)

| Folder | Role |
|---|---|
| `routes/` | One router per domain (24), mounted under `/api` in `routes/index.js`. Each route declares its zod schema with `validate()`, its rate limiter and its permission (`can()`). |
| `controllers/` | Request handlers, one file per domain. Thin: they load, check access, change and respond. |
| `services/` | Shared logic: `notify` (in-app, push and socket), `realtime` (Socket.IO rooms per user and device), `security` (lockout, sessions), `audit`, `storage` (Cloudinary or disk), `mail`, `ai`, `blocks`, `membership`, `account` (export and delete). |
| `models/` | 31 Mongoose models; see [ARCELLA_DATABASE_MAP.md](ARCELLA_DATABASE_MAP.md). |
| `middleware/` | `auth` (JWT HS256 with a device `sid`, suspension and device checks, `can(permission)`), `validate`, `rateLimit` (auth, OTP, write, export and AI limiters), `upload` (multer, type and size limits), `error`. |
| `config/` | `env.js` (refuses to start in production without `JWT_SECRET` or media storage), `permissions.js` (roles and grants), `constants.js`. |
| `utils/` | `access` (college and firm membership checks), `query` (cursor pagination), `files` (private file responses), `errors`, `text`, `shape`. |

The request path is helmet → CORS allow-list → compression → JSON (1 MB) → route → `auth` → `can()` → `validate()` → limiter → controller → `errorHandler` (messages masked in production).

## Frontend layout (`frontend/src`)

- `pages/`: 44 route pages (public: landing, explore, legal; signed in: feed, network, jobs, firms, events, Q&A, resources, messages, admin, settings…).
- `components/`: grouped by domain, plus `ui/`, a shared kit of 33 components (Button, Sheet, Tabs, Field, EmptyState, Skeleton, Avatar, PageHeader…).
- `context/`: auth, toast (`toast.run` for every action that can fail) and socket. `hooks/` holds `useApi` and `usePaged`. `lib/`: api client, permissions mirror, media helpers.
- Design tokens are CSS variables in `index.css` (paper, card, ink, muted, line, brand, accent, alert) with light and dark values, exposed to Tailwind via `@theme`.

## Identity and access

- There is one `User` per person. Sign-in uses email and password (Argon2id) with an optional TOTP second factor and recovery codes. Each device has its own session (`Device`), and sign-ins are recorded with a lockout (`LoginEvent`).
- Site role: `user < support < moderator < admin < super_admin`, each role inheriting the grants below it (`config/permissions.js`). `super_admin` comes from `ADMIN_EMAIL`, once the address is proven by code.
- Scoped roles outside the site role: college admin and co-admin, college moderators, firm owner and admins, job poster, mentor.
- The token is a Bearer token in `localStorage`; the website and API are on different sites, so there are no cookies and CSRF does not apply (see `SECURITY.md`).

## Real time

Socket.IO authenticates with the same JWT and joins rooms `user:<id>` and `device:<sid>`. It carries messages, typing, presence, notifications and forced sign-out. Rooms live in one process, so a second API instance would need the Socket.IO Redis adapter.

## What is not there

There's no internal company system (HQ), event bus or outbox, background job runner, staging environment, error tracking, uptime monitoring, deployment history store or automated backups (Atlas M0 has none).
