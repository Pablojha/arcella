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

/**
 * The screens every page must fit: phones from the smallest in use (320 px) to the largest (430 px), emulated as phones
 * (touch, mobile viewport); a tablet in both orientations; laptops; a full-HD monitor. Heights are typical for each.
 */
export const SCREENS = [
  { width: 320, height: 568, phone: true },
  { width: 360, height: 740, phone: true },
  { width: 375, height: 667, phone: true },
  { width: 390, height: 844, phone: true },
  { width: 393, height: 852, phone: true },
  { width: 412, height: 915, phone: true },
  { width: 430, height: 932, phone: true },
  { width: 768, height: 1024, phone: true },
  { width: 1024, height: 768 },
  { width: 1280, height: 800 },
  { width: 1440, height: 900 },
  { width: 1920, height: 1080 },
];

/** Browser-context options that make `screen` look like that device. */
export const screenContext = (screen, colorScheme = 'light') => ({
  viewport: { width: screen.width, height: screen.height },
  deviceScaleFactor: screen.phone ? 2 : 1,
  isMobile: Boolean(screen.phone),
  hasTouch: Boolean(screen.phone),
  colorScheme,
  reducedMotion: 'reduce',
});

/** Dialogs (sheets) that don't fit inside the screen, top to bottom and side to side. Runs inside the page. */
export function dialogsOffScreen() {
  const { innerWidth: width, innerHeight: height } = window;
  return [...document.querySelectorAll('[role="dialog"], [role="menu"]')]
    .map((element) => ({ element, box: element.getBoundingClientRect() }))
    .filter(({ box }) => box.width > 0 && (box.left < -1 || box.right > width + 1 || box.top < -1 || box.bottom > height + 1))
    .map(({ element, box }) => `${element.getAttribute('role')} "${element.getAttribute('aria-label') ?? ''}" at ${Math.round(box.left)},${Math.round(box.top)}…${Math.round(box.right)},${Math.round(box.bottom)} on ${width}×${height}`);
}

/** Waits until a page has finished arriving: the loading screen gone, no skeletons, and its entrance animation over. */
export async function settled(page) {
  await page.locator('[data-loading-screen]').waitFor({ state: 'detached', timeout: 20_000 }).catch(() => {});
  await page.locator('.skeleton').first().waitFor({ state: 'detached', timeout: 15_000 }).catch(() => {});
  await page.waitForTimeout(450);
}

/**
 * Everything that runs past the left or right edge of the screen, as short descriptions; empty when the page fits.
 *
 * - The page itself: `document.documentElement.scrollWidth > clientWidth`, measured with the body's `overflow-x: clip`
 *   safety net lifted, so the net can't hide a real problem.
 * - Elements whose box crosses an edge with nothing to contain them. A scroller (a swipeable row) or a deliberate crop
 *   between the element and the page contains it; the page's own <html>/<body> don't count.
 * - Layers on top (fixed: sheets, menus, toasts, bars) that are on screen but stick out of it. Layers parked fully
 *   off screen (a closed drawer) are fine.
 *
 * Runs inside the page (page.evaluate), so it uses nothing from this module.
 */
export function overflowReport() {
  const root = document.documentElement;
  const lift = Object.assign(document.createElement('style'), { textContent: 'html, body { overflow-x: visible !important; }' });
  document.head.append(lift);
  try {
    const width = root.clientWidth;
    const found = [];
    const name = (element) => {
      const classes = String(element.getAttribute('class') ?? '').trim().split(/\s+/).slice(0, 4).join('.');
      const text = (element.getAttribute('aria-label') || element.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 40);
      return `${element.tagName.toLowerCase()}${classes ? `.${classes}` : ''}${text ? ` "${text}"` : ''}`;
    };
    const hidden = (style) => style.visibility === 'hidden' || style.display === 'contents' || Number(style.opacity) === 0;
    const layered = (element) => {
      for (let node = element; node && node !== document.body; node = node.parentElement) {
        if (getComputedStyle(node).position === 'fixed') return node;
      }
      return null;
    };
    const contained = (element, stop) => {
      for (let parent = element.parentElement; parent && parent !== stop && parent !== document.body; parent = parent.parentElement) {
        if (getComputedStyle(parent).overflowX !== 'visible') return true;
      }
      return false;
    };

    if (root.scrollWidth > width + 1) found.push(`page is ${root.scrollWidth}px wide on a ${width}px screen`);

    // Rows built to swipe sideways say so in their classes; any other box that scrolls sideways is a layout leak
    // (CSS turns overflow-x: visible into auto as soon as overflow-y scrolls, so a too-wide child goes unseen there).
    const SIDEWAYS_ROW = /\b(overflow-x-(auto|scroll)|overflow-auto|overflow-scroll|snap-x)\b/;
    for (const element of document.body.querySelectorAll('*')) {
      const style = getComputedStyle(element);
      if (hidden(style) || !/auto|scroll/.test(style.overflowX) || SIDEWAYS_ROW.test(element.getAttribute('class') ?? '')) continue;
      if (element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 0) {
        found.push(`${name(element)} scrolls sideways (${element.scrollWidth}px of content in ${element.clientWidth}px)`);
      }
    }

    for (const element of document.body.querySelectorAll('*')) {
      const style = getComputedStyle(element);
      if (hidden(style)) continue;
      const box = element.getBoundingClientRect();
      if (box.width < 1 || box.height < 1) continue;
      const out = box.right > width + 1 || box.left < -1;
      if (!out) continue;
      const layer = layered(element);
      if (layer) {
        // A layer parked fully off screen (closed drawer, toast waiting off to the side) is out of view, not cut off.
        const layerBox = layer.getBoundingClientRect();
        const parked = layerBox.left >= width - 1 || layerBox.right <= 1;
        if (!parked && !contained(element, null)) found.push(`${name(element)} → ${Math.round(box.left)}…${Math.round(box.right)}px (layer)`);
      } else if (!contained(element, null)) {
        found.push(`${name(element)} → ${Math.round(box.left)}…${Math.round(box.right)}px`);
      }
      if (found.length >= 8) break;
    }
    return found;
  } finally {
    lift.remove();
  }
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
