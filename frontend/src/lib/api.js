import axios from 'axios';

// Empty means the website's own address: in production the API is served at the site's /api (vercel.json), so the
// session cookies belong to the site itself.
export const API_URL = (import.meta.env.VITE_API_URL ?? 'http://localhost:5000').replace(/\/+$/, '');
// The real-time connection can't go through that rewrite, so it may have its own address.
export const SOCKET_URL = import.meta.env.VITE_SOCKET_URL || API_URL || window.location.origin;

// Open the connection to the API while the app is still starting.
if (API_URL) document.head.append(Object.assign(document.createElement('link'), { rel: 'preconnect', href: API_URL, crossOrigin: 'anonymous' }));

const SLOW_MS = 6000;
let lastSlowNotice = 0;
const UNSAFE = new Set(['post', 'put', 'patch', 'delete']);
// Steps that answer for themselves; a 401 from them is a wrong password or code, not an expired session.
const NO_REFRESH = /\/auth\/(refresh|login|register|verify-email|resend-code|forgot|reset|2fa\/login|logout)$/;

/** Free hosting sleeps when idle; tell the user (at most once a minute) when a request is slow. */
function flagSlow() {
  if (Date.now() - lastSlowNotice < 60_000) return;
  lastSlowNotice = Date.now();
  window.dispatchEvent(new Event('api:slow'));
}

function friendlyMessage(error) {
  if (!error.response) {
    return error.code === 'ECONNABORTED'
      ? 'The server is taking too long, it may be waking up. Please try again.'
      : "Can't reach the server. It may be waking up (free hosting sleeps when idle), so try again in a few seconds.";
  }
  const { status, data } = error.response;
  if ([502, 503, 504].includes(status) && !data?.message) return 'The server is waking up. Please try again in a moment.';
  return data?.message || 'Something went wrong. Please try again.';
}

/**
 * The API client. The session lives in HttpOnly cookies the browser sends by itself; no token is ever visible to
 * JavaScript. Requests that change something carry the CSRF header, copied from the readable CSRF cookie, or, in the
 * Android app, where the API's cookies can't be read, from the token GET /auth/csrf returns.
 */
const api = axios.create({ baseURL: `${API_URL}/api`, timeout: 70_000, withCredentials: true });

let csrfToken = null;
const readCsrf = () => {
  const cookie = document.cookie.split('; ').find((entry) => entry.startsWith('arcella_csrf='))?.slice('arcella_csrf='.length);
  return cookie ? decodeURIComponent(cookie) : csrfToken;
};
/** The API's current CSRF token (it also sets the cookie when there was none); null when it can't be reached. */
const fetchCsrf = () =>
  axios
    .get(`${API_URL}/api/auth/csrf`, { withCredentials: true })
    .then(({ data }) => (csrfToken = data?.token ?? null))
    .catch(() => null);

api.interceptors.request.use(async (config) => {
  if (UNSAFE.has(config.method)) {
    // A fresh browser gets its CSRF cookie from one read first. A retry after a stale token sends the API's own answer.
    if (config.csrfRetried) config.headers['X-CSRF-Token'] = csrfToken ?? '';
    else {
      if (!readCsrf()) await fetchCsrf();
      config.headers['X-CSRF-Token'] = readCsrf() ?? '';
    }
  }
  config.slowTimer = setTimeout(flagSlow, SLOW_MS);
  return config;
});

// One refresh at a time, however many requests found the session expired together.
let refreshing = null;
const refreshSession = () => {
  refreshing ??= api.post('/auth/refresh').finally(() => {
    refreshing = null;
  });
  return refreshing;
};
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

api.interceptors.response.use(
  (response) => {
    clearTimeout(response.config.slowTimer);
    return response.data;
  },
  async (error) => {
    const { config } = error;
    clearTimeout(config?.slowTimer);
    // A stale CSRF token (the API's cookie changed under the page): fetch the current one and try once more.
    if (error.response?.status === 403 && error.response.data?.code === 'csrf' && config && !config.csrfRetried) {
      if (await fetchCsrf()) return api({ ...config, csrfRetried: true });
    }
    // An expired access token is renewed with the refresh cookie once, and the request tried again.
    if (error.response?.status === 401 && config && !config.retried && !NO_REFRESH.test(config.url)) {
      try {
        await refreshSession();
        return api({ ...config, retried: true });
      } catch (failure) {
        // Another tab was refreshing at the same moment; its new cookies are shared, so just try again.
        if (failure.status === 409) return wait(1000).then(() => api({ ...config, retried: true }));
        // Only the API saying the session is over signs the member out. A refresh that didn't get through (no
        // network yet, the server waking up, sign-in busy for a moment) keeps them signed in; the request fails with
        // that reason, and the next one tries the refresh again.
        if (failure.status !== 401) return Promise.reject(failure);
        window.dispatchEvent(new Event('auth:expired'));
      }
    }
    const friendly = new Error(friendlyMessage(error));
    friendly.status = error.response?.status;
    return Promise.reject(friendly);
  },
);

/** Builds multipart data: files are appended one by one, string lists are comma-joined. */
export function toFormData(fields) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined || value === null) continue;
    if (!Array.isArray(value)) form.append(key, value);
    else if (value.every((item) => item instanceof Blob)) value.forEach((file) => form.append(key, file));
    else form.append(key, value.join(','));
  }
  return form;
}

export default api;
