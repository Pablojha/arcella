# Arcella: troubleshooting sign-in

Logs carry a request id: Node's JSON lines show `requestId`, and the service prints `requestId=` and receives the same id. Search for the id in both logs to follow one request.

| Symptom | Likely cause | Fix |
|---|---|---|
| The API won't start: "INTERNAL_AUTH_SECRET (32+ characters) must be set with AUTH_SERVICE_URL" | `AUTH_SERVICE_URL` is set without a secret | Set the same 32+ character secret on both, or empty the URL |
| The service won't start in production | `prod` profile without `INTERNAL_AUTH_SECRET` or `JWT_PRIVATE_KEY` | Set both ([ENVIRONMENT_SETUP.md](ENVIRONMENT_SETUP.md)) |
| Members see "Sign-in is unavailable for a moment" | Node can't reach the service, it timed out (5 s), or the signature was refused | Check the service's health. Node logs a JSON line with `category: "auth_service"`: `timeout` or `unreachable` means the service is down, while `status: 401` means the secrets differ or a clock is off by more than 60 seconds. |
| Every change fails with 403 "This page is out of date. Please reload it and try again." | CSRF header missing | Calls must go through `lib/api.js`, which sends `X-CSRF-Token`. Clear the site's cookies once. |
| Signed in, but signed out on the next page | Cookies didn't stick: the website and API are on different sites | Serve the API through the site's own `/api` ([DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md) step 2). Locally, use `localhost` for both, not `127.0.0.1` for one. |
| Signed out every 10 minutes | The refresh isn't working | `/api/auth/options` should say `refresh: true`. The `arcella_rt` cookie must exist with path `/api/auth`. |
| Everyone was signed out after a service restart | Development makes a new signing key at each start | Set `JWT_PRIVATE_KEY` |
| "Too many failed sign-ins" | The account lockout (5 in 15 minutes) | Wait, or reset the password |
| 429 on every sign-in step | The per-IP limit, or `TRUST_PROXY` too low, so everyone shares the proxy's address | Set `TRUST_PROXY` to the number of proxies (2 behind Vercel and Render) |
| Codes never arrive | No SMTP set (development shows them on screen instead) | Set `MAIL_*` on the service |
| Google: `redirect_uri_mismatch` | The URI in Google Cloud differs from `GOOGLE_REDIRECT_URI` | They must match exactly, scheme and path included |
| Google: "This Google sign-in expired" | More than 10 minutes on Google's page, the back button, or a second tab | Start again; each attempt works once |
| Google: "An Arcella account already uses this email" | The email belongs to a password account | Log in with the password, then Settings → Security → Connect Google |
| Spring tests can't reach MongoDB | Outside Docker, `host.docker.internal` doesn't resolve | Set `TEST_MONGODB_URI=mongodb://127.0.0.1:27017/arcella_auth_test` |
| Health shows DOWN | MongoDB unreachable | Check `MONGODB_URI` and Atlas's network access list |
