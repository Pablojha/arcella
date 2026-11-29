import AxeBuilder from '@axe-core/playwright';

export const API = (process.env.E2E_API_URL || 'http://localhost:5000/api').replace(/\/+$/, '');
export const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL || 'admin@e2e.arcella';
// Passes the auth service's password policy too (10+ characters, not a common password).
export const PASSWORD = 'Drafting-Table-42';
const API_ORIGIN = new URL(API).origin;
const CSRF = 'e2e-csrf-token-0123456789abcdefghijklm';

export const PUBLIC_PAGES = ['/', '/explore', '/login', '/register', '/reset', '/privacy', '/terms', '/cookies', '/refunds', '/guidelines', '/copyright', '/accessibility'];
export const MEMBER_PAGES = ['/', '/network', '/college', '/jobs', '/events', '/qa', '/resources', '/messages', '/notifications', '/more', '/settings', '/saved', '/jobs/new', '/jobs?tab=applied', '/help', '/communities'];

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** The headers a browser sends: the CSRF cookie and header, and the session cookie for `token`. */
const headersFor = (token) => ({ Cookie: [`arcella_csrf=${CSRF}`, token].filter(Boolean).join('; '), 'X-CSRF-Token': CSRF });

/**
 * Calls the API like the app. A response that signs someone in comes back with `token`: their session cookies, which
 * `api` and `prepare` send on later.
 */
export async function api(method, path, { token, body } = {}) {
  const res = await fetch(API + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headersFor(token) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(`${method} ${path}: ${res.status} ${data.message}`), { status: res.status });
  const session = res.headers.getSetCookie().map((cookie) => cookie.split(';')[0]).filter((cookie) => /^arcella_(at|rt)=./.test(cookie));
  if (session.length) data.token = session.join('; ');
  return data;
}

/** A new member with a confirmed email (the test API hands back the one-time code). */
export async function newMember(name = 'Test Member', email = `member.${unique()}@e2e.arcella`) {
  const step = await api('POST', '/auth/register', { body: { name, email, password: PASSWORD, type: 'student', acceptTerms: true } });
  const session = step.verify ? await api('POST', '/auth/verify-email', { body: { email, code: step.devCode } }) : step;
  return { ...session, email };
}

/** Verifies `member` at the college found by `query` with an address on its email domain; `member.user` is updated. */
export async function verifyAt(member, query, details) {
  const { items } = await api('GET', `/colleges?q=${encodeURIComponent(query)}`, { token: member.token });
  const college = items[0];
  const email = `${member.email.split('@')[0]}@${college.domains[0]}`;
  const sent = await api('POST', '/verification/email/send', { token: member.token, body: { college: college._id, ...details, email } });
  member.user = (await api('POST', '/verification/email/confirm', { token: member.token, body: { code: sent.devCode } })).user;
  return college;
}

/** Turns on two-factor sign-in for `member` (codes made from the secret, as an app would). Returns their recovery codes. */
export async function twoFactor(member) {
  const { _codeAt } = await import('../../backend/src/services/totp.js');
  const { secret } = await api('POST', '/auth/2fa/setup', { token: member.token });
  return (await api('POST', '/auth/2fa/enable', { token: member.token, body: { code: _codeAt(secret, Math.floor(Date.now() / 30_000)) } })).recoveryCodes;
}

/** Turns it off again with a recovery code, so a test's super admins can't approve another test's requests. */
export const dropTwoFactor = (member, codes) => api('POST', '/auth/2fa/disable', { token: member.token, body: { password: PASSWORD, code: codes.at(-1) } });

/**
 * The site admin from the API's ADMIN_EMAIL list: created on the first run, signed in on later ones. A database from
 * before the stronger test password gets the new one through the reset-code flow (the test API shows codes).
 */
export async function adminMember() {
  try {
    return await newMember('Site Admin', ADMIN_EMAIL);
  } catch (error) {
    if (error.status !== 409) throw error;
  }
  try {
    return { ...(await api('POST', '/auth/login', { body: { identifier: ADMIN_EMAIL, password: PASSWORD } })), email: ADMIN_EMAIL };
  } catch {
    const { devCode } = await api('POST', '/auth/forgot', { body: { email: ADMIN_EMAIL } });
    return { ...(await api('POST', '/auth/reset', { body: { email: ADMIN_EMAIL, code: devCode, password: PASSWORD } })), email: ADMIN_EMAIL };
  }
}

/** Opens pages signed in as `member` (or signed out with null), with the cookie notice answered unless `decided` is false. */
export async function prepare(page, member, { decided = true } = {}) {
  // The session is an HttpOnly cookie for the API's host, as a real sign-in leaves it; signed out means none.
  const context = page.context();
  await context.clearCookies();
  if (member?.token) await context.addCookies(member.token.split('; ').map((pair) => ({ name: pair.slice(0, pair.indexOf('=')), value: pair.slice(pair.indexOf('=') + 1), url: API_ORIGIN })));
  await page.addInitScript(
    ([user, chosen]) => {
      sessionStorage.setItem('arcella_splash_seen', '1');
      localStorage.setItem('arcella_install_dismissed', '1');
      if (chosen) localStorage.setItem('arcella_storage_choice', JSON.stringify({ preferences: true }));
      if (user) localStorage.setItem('arcella_user', JSON.stringify(user));
      else localStorage.removeItem('arcella_user');
    },
    [member?.user ?? null, decided],
  );
}

/** Elements that stick out past the right or left edge of the screen (ignoring scrollers, clipped and fixed parts). */
export function sideways() {
  const width = document.documentElement.clientWidth;
  const clipped = (element) => {
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      const { overflowX } = getComputedStyle(parent);
      if (overflowX !== 'visible') return true;
    }
    return false;
  };
  return [...document.body.querySelectorAll('*')]
    .filter((element) => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && (box.right > width + 1 || box.left < -1) && getComputedStyle(element).position !== 'fixed' && !clipped(element);
    })
    .slice(0, 5)
    .map((element) => `${element.tagName.toLowerCase()}.${String(element.className).split(' ').slice(0, 3).join('.')}`);
}

/** WCAG 2.2 AA, as automated by axe-core. */
export const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** The page's axe-core violations, one line each ("rule: first element"); empty when it passes. */
export const violations = async (page) =>
  (await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((violation) => `${violation.id}: ${violation.nodes[0]?.target.join(' ')}`);

/** POSTs `fields` (strings and files) as multipart, as the app does, and returns the JSON answer. */
export async function upload(member, path, fields) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  const res = await fetch(API + path, { method: 'POST', headers: headersFor(member.token), body: form });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  return res.json();
}
