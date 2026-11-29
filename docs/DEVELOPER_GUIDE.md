# Arcella: developer guide for authentication

## Where things live

| Concern | Node API (`backend/src`) | Auth service (`backend-springboot/src/main/java/com/arcella/auth`) |
|---|---|---|
| Mode switch | `routes/auth.routes.js` (`ctrl = env.authServiceUrl ? remote : local`) | n/a |
| Sign-in steps | `controllers/auth.controller.js` (Node mode), `controllers/authRemote.controller.js` (service mode) | `service/LoginService`, `AccountService`, `TwoFactorService`, `oauth/GoogleService` |
| Sessions and cookies | `services/session.js`, `middleware/auth.js` | `service/SessionService`, `security/Tokens` |
| Calling the service | `services/authService.js` | `security/InternalRequestFilter` checks the signature |
| CSRF | `middleware/csrf.js` | n/a (no browser traffic) |
| Passwords | `models/User.js` (Node mode) | `security/Passwords` |
| Permissions | `config/permissions.js`, `can()` in `middleware/auth.js` | n/a (Node authorizes; the service authenticates) |
| Audit | `services/audit.js` (`auditlogs`) | `audit/AuditService` (`authevents`) |

In the browser, `frontend/src/lib/api.js` sends cookies and the CSRF header, and refreshes once on a 401. `context/AuthContext.jsx` holds the signed-in member, and `lib/realtime.js` fetches a socket ticket.

## Rules for changes

- **No tokens in JavaScript.** Never put a token in `localStorage`, `sessionStorage` or a readable cookie. Use the existing cookies.
- **Authorize on the server.** Check every protected action with `auth` and `can(...)` or an ownership check. Hiding a button is not access control.
- **The service owns credentials.** In service mode, Node never reads or writes `password`, `twoFactor` or `googleId`; it calls the service instead. Profile data stays with Node.
- **Use the request's member id.** Calls to `/internal/auth/users/{id}` take `req.user._id`, never an id from the request body or URL.
- **Show safe messages.** Error messages members see must not reveal whether an account exists. Unknown accounts and wrong passwords answer the same way.
- **Add migrations.** Index or data changes go into `config/Migrations.java` as a new numbered entry. Never change an applied one, keep changes additive, and document the rollback in [DATABASE_SCHEMA.md](DATABASE_SCHEMA.md).
- **Add a test with every change.** Add a Spring test for service behaviour, an API test for routes, and a browser test for anything a member does.

## Adding an internal endpoint

1. Add a request record in `dto/Requests.java`, with validation annotations.
2. Add a method in `controller/AuthController.java` under `/internal/auth`. The filter already requires a signature.
3. Add the call in Node's `authRemote.controller.js`, through `authService.post(path, body, req)` (or `get` / `delete`).
4. Add a test in `AuthFlowTest` or a new class extending `AuthTestBase`. That base class signs requests the same way Node does.

## Useful commands

```bash
cd backend-springboot && mvn -B test           # service tests
cd backend && npm test                         # API tests
cd e2e && npx playwright test                  # browser tests (see TESTING_GUIDE.md)
```
