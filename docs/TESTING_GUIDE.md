# Arcella: testing guide

Every suite runs against throwaway local databases and test accounts. None of them touches the live site, real members, or real Google or email accounts.

| Suite | Where | Needs |
|---|---|---|
| Auth service (Spring Boot) | `backend-springboot/src/test` | Java 25 and Maven (or Docker), and MongoDB |
| API (Node) | `backend/test` | Node 20+ (it starts its own in-memory MongoDB) |
| Browser (Playwright) | `e2e/tests` | A running API and a website build |

CI (`.github/workflows/ci.yml`) runs all three on every push and pull request. The browser suite runs twice:
- with Node's own sign-in;
- with the auth service inside the API, as in production, including Google sign-in against a stand-in.

`.github/workflows/auth-service-binary.yml` builds and tests the service's native binary whenever its source changes.

## Auth service

```bash
cd backend-springboot
mvn -B test                      # uses mongodb://host.docker.internal:27017/arcella_auth_test by default
TEST_MONGODB_URI=mongodb://127.0.0.1:27017/arcella_auth_test mvn -B test
```

Without a local JDK, use Docker. The `arcella-m2` volume keeps downloads between runs:

```bash
docker run --rm -v arcella-m2:/root/.m2 -v "$PWD":/app -w /app maven:3.9.16-eclipse-temurin-25 mvn -B test
```

The service's tests cover:

| Area | Test |
|---|---|
| Argon2 and bcrypt hashes made by Node's code, rehashing, TOTP vectors | `CryptoTest` |
| Signatures: missing, stale, wrong and tampered requests; public paths; health leaking nothing | `InternalSecurityTest` |
| Registration, verification, login, enumeration, lockout, reset, refresh rotation and reuse, sessions, two-factor, password change, admin grants, suspended accounts | `AuthFlowTest` |
| Google: PKCE, state reuse and expiry, nonce, audience, issuer, unverified email, linking, takeover refusal, redirect safety | `GoogleOAuthTest`, against a local fake Google |

## API

```bash
cd backend && npm test
```

This covers both sign-in modes:
- `test/auth-service.test.js` checks the signed client, token checks, sessions kept across the switch and error mapping, against a stub service.
- `test/auth-service-tls.test.js` checks that only the pinned certificate is trusted.
- `test/embedded-auth.test.js` checks the fallback to Node's own sign-in when no binary is there. With `AUTH_SERVICE_BINARY` set to the native binary (or a `.jar`), it starts the real service inside the API and signs a member up, in and out.
- The other API tests use Node's own sign-in, cookies and CSRF.

## Native binary

```bash
cd backend-springboot
mvn -B -Pnative,linux-static -DskipTests native:compile    # GraalVM 25 with musl; about 8 GB of memory
```

CI builds it on GitHub's runners in about 4 minutes; a local Docker with 8 GB ran out of memory. To try a binary locally, download one from the `auth-service-builds` release and run the embedded test inside Linux with `AUTH_SERVICE_BINARY` pointing at it.

## Browser tests

1. Start the API outside production with a test database. It returns codes in responses instead of emailing them:
   ```bash
   cd backend
   PORT=5100 MONGODB_URI=mongodb://127.0.0.1:27017/arcella_e2e CLIENT_URL=http://localhost:4174 \
     ADMIN_EMAIL=admin@e2e.arcella AUTH_RATE_LIMIT=1000 node src/server.js
   ```
2. Build and serve the website:
   ```bash
   cd frontend
   VITE_API_URL=http://localhost:5100 npx vite build --outDir dist-e2e
   npx vite preview --outDir dist-e2e --port 4174 --strictPort
   ```
3. Run the suite:
   ```bash
   cd e2e
   E2E_BASE_URL=http://localhost:4174 E2E_API_URL=http://localhost:5100/api npx playwright test
   ```
   Add `E2E_CHANNEL=msedge` (or `chrome`) to use an installed browser.

### With the auth service and Google

1. Start a local fake Google: `node e2e/fake-google.mjs`. It listens on port 5300 and signs test ID tokens for made-up test users.
2. Start the auth service against the same test database, pointing Google at the fake:
   ```
   MONGODB_URI=mongodb://127.0.0.1:27017/arcella_e2e
   INTERNAL_AUTH_SECRET=<32+ random characters>
   ADMIN_EMAIL=admin@e2e.arcella
   GOOGLE_CLIENT_ID=e2e-client.apps.googleusercontent.com  GOOGLE_CLIENT_SECRET=e2e-client-secret
   GOOGLE_REDIRECT_URI=http://localhost:5100/api/auth/google/callback
   GOOGLE_AUTHORIZATION_URI=http://localhost:5300/authorize
   GOOGLE_TOKEN_URI=http://localhost:5300/token
   GOOGLE_JWKS_URI=http://localhost:5300/jwks
   ```
3. Start the API with `AUTH_SERVICE_URL=http://localhost:8081`, the same secret and `GOOGLE_SIGN_IN=true`.
4. Run the suite with `E2E_GOOGLE=1`. `tests/google.spec.js` runs only then.

The fake provider accepts only the test client and exists only for tests. It is never used by the services themselves.

## Notes

- The browser suite reuses its database between runs. Tests make fresh members (with a timestamp) so they don't depend on earlier runs.
- The suite sets `AUTH_RATE_LIMIT=1000` only for the local test API. Production keeps 30.
