# Google sign-in: setup

Google sign-in needs the auth service (`AUTH_SERVICE_URL` set on the Node backend) and an OAuth client that only the Arcella owner can create. Nothing here costs money.

## 1. Create the OAuth client

1. Open [Google Cloud Console](https://console.cloud.google.com/) and sign in with the account that will own Arcella's Google project.
2. Create a project (top bar → project picker → **New project**, for example "Arcella"), or select an existing one.
3. **APIs & Services → OAuth consent screen**:
   - User type: **External**.
   - App name "Arcella", a support email, and the developer contact email.
   - Add the links to `https://arcella-seven.vercel.app/privacy` and `/terms`.
   - Scopes: only `openid`, `email` and `profile`, which need no Google review.
   - While the app is in **Testing**, only the test users you add can sign in. Choose **Publish app** when ready.
4. **Authorized domains:** add `vercel.app` won't work, because you can't verify it. Use your own domain if you have one; otherwise the app works without a listed domain while in Testing.
5. **APIs & Services → Credentials → Create credentials → OAuth client ID**.
6. Application type: **Web application**, name "Arcella web".
7. **Authorized JavaScript origins:** not needed, because the browser never calls Google's APIs directly. Leave empty.
8. **Authorized redirect URIs:** the Node backend's callback, as the browser sees it:
   - local: `http://localhost:5000/api/auth/google/callback`;
   - production: `https://arcella-seven.vercel.app/api/auth/google/callback` (served through the Vercel rewrite).
9. Create, then copy the **Client ID** and **Client secret**.

## 2. Configure the services

On the **auth service** (`backend-springboot/.env` locally, or the host's environment). The secret goes here only:

```
GOOGLE_CLIENT_ID=<client id>
GOOGLE_CLIENT_SECRET=<client secret>
GOOGLE_REDIRECT_URI=https://arcella-seven.vercel.app/api/auth/google/callback
```

On the **Node backend**:

```
GOOGLE_SIGN_IN=true
```

Never put the client secret in the website or in `frontend/.env`: the website needs nothing for Google.

## 3. Restart and test

1. Restart the auth service, then the Node backend.
2. Open `/register`, tick the terms, and choose **Continue with Google**. You should come back signed in.
3. Log out, then choose **Continue with Google** on `/login`.
4. In Settings → Security you'll see "You can sign in with Google". A member with a password can disconnect it there.

If something goes wrong, the login page explains it (`?google=…`). The causes are listed in [TROUBLESHOOTING.md](TROUBLESHOOTING.md).

## Testing without Google

The browser tests use `e2e/fake-google.mjs`, a stand-in that makes the same checks Google's answers go through (signed ID token, PKCE, client secret). Never point a real deployment at it; see [TESTING_GUIDE.md](TESTING_GUIDE.md).
