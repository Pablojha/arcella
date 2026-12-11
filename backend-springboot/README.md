# Arcella auth service

A Spring Boot 4 service (Java 25) that owns Arcella's sign-in when the Node API's `AUTH_SERVICE_URL` is set. It handles:

- registration, email verification, login by email or username, forgot and reset password;
- sessions with rotating refresh tokens, devices, sign out everywhere;
- two-factor sign-in, account lockout;
- Google sign-in (OpenID Connect with PKCE);
- an audit trail.

The browser never talks to it. Node calls it over signed internal requests and keeps the session cookies:

```
Browser ──cookies──▶ Node API (/api/auth/*) ──HMAC-signed──▶ auth service (/internal/auth/*) ──▶ MongoDB (shared)
                                                                      └──▶ Google (server to server)
```

## Run

```bash
cp .env.example .env              # placeholders: set MONGODB_URI and INTERNAL_AUTH_SECRET
mvn spring-boot:run               # http://localhost:8081, health at /actuator/health
```

Without a local JDK, run it in Docker:

```bash
docker run --rm -it -p 8081:8081 -v arcella-m2:/root/.m2 -v "$PWD":/app -w /app --env-file .env \
  -e MONGODB_URI=mongodb://host.docker.internal:27017/arcella maven:3.9.16-eclipse-temurin-25 mvn spring-boot:run
```

Then start the Node API with `AUTH_SERVICE_URL=http://localhost:8081` and the same `INTERNAL_AUTH_SECRET`.

## Test

```bash
mvn -B test     # MongoDB at TEST_MONGODB_URI (default mongodb://host.docker.internal:27017/arcella_auth_test)
```

The tests start the real service. Google is replaced by a local fake that signs real tokens.

## Layout

| Package | Holds |
|---|---|
| `config` | Security rules, settings, request ids, migrations, production start-up checks |
| `security` | The signed-request filter, password hashing (Argon2id, legacy bcrypt), tokens (RS256), TOTP |
| `service` | Accounts, login, sessions, codes, two-factor, mail |
| `oauth` | Google sign-in |
| `controller` | The `/internal/auth` endpoints |
| `entity`, `dto`, `exception`, `audit`, `util` | Records, requests, errors, the audit trail |

## Docs

- [Architecture](../docs/ARCHITECTURE.md) and [Authentication flow](../docs/AUTHENTICATION_FLOW.md)
- [API](../docs/API_DOCUMENTATION.md) and [Database schema](../docs/DATABASE_SCHEMA.md)
- [Security design](../docs/SECURITY_DESIGN.md) and [Security audit](../docs/SECURITY_AUDIT.md)
- [Environment](../docs/ENVIRONMENT_SETUP.md), [Google OAuth](../docs/GOOGLE_OAUTH_SETUP.md), [Testing](../docs/TESTING_GUIDE.md), [Deployment](../docs/DEPLOYMENT_GUIDE.md), [Troubleshooting](../docs/TROUBLESHOOTING.md) and [Developer guide](../docs/DEVELOPER_GUIDE.md)
