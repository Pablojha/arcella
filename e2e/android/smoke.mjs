/**
 * The Android app on a real Android system (an emulator in CI, or a phone with USB debugging): installs the debug APK,
 * attaches to the app's own web view over adb, and checks what only the native app can get wrong.
 *
 *   node android/smoke.mjs <path to app-debug.apk>
 *
 * Needs: adb on PATH with one device attached, and a debug build of the app pointed at a test API that returns
 * one-time codes (E2E_API_URL as this computer sees it; the app was built with VITE_API_URL as the phone sees it,
 * e.g. http://10.0.2.2:5000 from the emulator). Screenshots of the real screens go to android/output.
 */
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { _android as android } from '@playwright/test';
import { PASSWORD, newMember, overflowReport } from '../tests/helpers.js';

const APP = 'in.arcella.app';
const APK = process.argv[2];
const OUT = new URL('./output/', import.meta.url);
fs.mkdirSync(OUT, { recursive: true });

let device;
const results = [];

/** The phone's recent log: all of it into output/logcat.txt, and the app's own lines (web view console, crashes) returned. */
async function phoneLog() {
  if (!device) return '';
  const log = (await device.shell('logcat -d -t 1500').catch(() => Buffer.from(''))).toString();
  fs.writeFileSync(new URL('logcat.txt', OUT), log);
  // The system's event log says why the app's screen paused, finished or moved back (e.g. wm_finish_activity …, reason).
  const events = (await device.shell('logcat -d -b events -t 400').catch(() => Buffer.from(''))).toString();
  fs.writeFileSync(new URL('events.txt', OUT), events);
  const app = (text, pattern, count) => text.split('\n').filter((line) => pattern.test(line)).slice(-count).join('\n');
  return `${app(log, /Capacitor|chromium|Console|AndroidRuntime|FATAL|in\.arcella\.app/, 10)}\n--- app events ---\n${app(events, /in\.arcella\.app/, 10)}`;
}

/** On GitHub, a failure is also an annotation on the run, which anyone can read without signing in or downloading. */
function annotate(title, message) {
  if (!process.env.GITHUB_ACTIONS) return;
  const text = message.replace(/%/g, '%25').replace(/\r/g, '').replace(/\n/g, '%0A');
  console.log(`::error title=${title.replace(/[,:\n]/g, ' ')}::${text}`);
}

async function check(name, run) {
  try {
    await run();
    results.push(`✓ ${name}`);
  } catch (error) {
    results.push(`✗ ${name}: ${error.message.split('\n')[0]}`);
    annotate(`Android: ${name}`, `${error.message.split('\n').slice(0, 8).join('\n')}\n--- phone log ---\n${await phoneLog()}`);
  }
  console.log(results.at(-1));
}
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

process.on('uncaughtException', async (error) => {
  console.error(error);
  annotate('Android smoke test stopped', `${error.stack ?? error.message}\n--- phone log ---\n${await phoneLog()}`);
  process.exit(1);
});

[device] = await android.devices();
if (!device) throw new Error('No Android device or emulator attached (adb devices)');
console.log(`Device: ${device.model()} (serial ${device.serial()})`);
if (APK) await device.installApk(fs.readFileSync(APK));

/** Starts the app (or brings it back) and returns its page once the web view is up. */
async function launch(data) {
  await device.shell(data ? `am start -W -a android.intent.action.VIEW -d "${data}" ${APP}` : `am start -W -n ${APP}/.MainActivity`);
  const webview = await device.webView({ pkg: APP }, { timeout: 90_000 });
  const page = await webview.page();
  await page.waitForLoadState('domcontentloaded');
  await page.locator('[data-loading-screen]').waitFor({ state: 'detached', timeout: 60_000 }).catch(() => {});
  return page;
}
const shot = (name) => device.screenshot({ path: fileURLToPath(new URL(`${name}.png`, OUT)) });
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** What is in front on the phone: the focused window, whether the on-screen keyboard is up, and whether the page shows. */
async function phoneState() {
  // The last mCurrentFocus line: `dumpsys window` starts with a snapshot from the last "isn't responding" event, whose
  // old focus line comes first; the live one comes later.
  const focus = (await device.shell('dumpsys window 2>/dev/null | grep mCurrentFocus | tail -n 1').catch(() => Buffer.from(''))).toString().trim().replace(/^mCurrentFocus=/, '').replace(/^null$/, '');
  const keyboard = /mInputShown=true/.test((await device.shell('dumpsys input_method | grep mInputShown').catch(() => Buffer.from(''))).toString());
  const visibility = await page.evaluate(() => document.visibilityState).catch((error) => `unknown (${error.message.split('\n')[0]})`);
  return { focus, keyboard, visibility, inApp: focus.includes(APP) };
}
const describe = (state) => `in front: ${state.focus || 'no window'}; keyboard ${state.keyboard ? 'up' : 'down'}; page ${state.visibility}`;

/**
 * Presses the phone's back button for the app. The press goes to whichever window has focus, so it waits until that is
 * the app: for a moment no window may have focus, and CI emulators sometimes put up a system pop-up ("System UI isn't
 * responding"), which is closed. The on-screen keyboard would also take the press, as on any phone, so it is hidden.
 */
async function pressBack() {
  let state = await phoneState();
  if (!state.inApp) {
    const before = state.focus;
    for (let waited = 0; !state.inApp && waited < 8000; waited += 500) {
      if (state.focus) await device.shell('am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS').catch(() => {});
      await pause(500);
      state = await phoneState();
    }
    results.push(`ℹ before pressing back, ${before ? `a system window was in front (${before}) and was closed` : 'no window had focus for a moment; waited for the app'}${state.inApp ? '' : `, but the app still wasn't in front (${describe(state)})`}`);
  }
  if (state.keyboard) {
    results.push('ℹ the keyboard was up; hid it before pressing back');
    await page.evaluate(() => document.activeElement?.blur?.());
    await pause(500);
  }
  await device.shell('input keyevent KEYCODE_BACK');
}

/** Back to the app in front with nothing open over the page, so one failed check doesn't fail the ones after it. */
async function settle() {
  let state = await phoneState();
  for (let waited = 0; !state.inApp && waited < 5000; waited += 500) {
    await pause(500);
    state = await phoneState();
  }
  if (!state.inApp || state.visibility !== 'visible') {
    results.push(`ℹ the app wasn't in front before this check (${describe(state)}); opened it again`);
    page = await launch();
  }
  const dialog = page.getByRole('dialog').first();
  if (!(await dialog.count())) return;
  await dialog.getByRole('button', { name: 'Close' }).dispatchEvent('click').catch(() => {});
  await dialog.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
}

await device.shell(`pm clear ${APP}`);
let page = await launch();

await check('the app runs its bundled pages natively, not the website', async () => {
  const where = await page.evaluate(() => ({ native: window.Capacitor?.isNativePlatform?.(), platform: window.Capacitor?.getPlatform?.(), origin: location.origin, browser: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] }));
  results.push(`ℹ web view ${where.browser}`);
  expect(where.native === true && where.platform === 'android', JSON.stringify(where));
  expect(where.origin === 'https://localhost', `origin ${where.origin}`);
});

await check('the welcome page fits the phone screen', async () => {
  await page.getByRole('link', { name: /join|log in/i }).first().waitFor({ timeout: 30_000 });
  await shot('1-welcome');
  const problems = await page.evaluate(overflowReport);
  expect(!problems.length, problems.join('; '));
});

const member = await newMember('Android Tester');
await check('signing in goes through the phone’s own HTTP and cookie store', async () => {
  await page.getByRole('link', { name: 'Log in' }).first().click();
  await page.getByLabel('Email or username').fill(member.email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Log in' }).click();
  await page.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 60_000 });
  // The session is an HttpOnly cookie in the native store: the page itself can't read it.
  expect(!(await page.evaluate(() => document.cookie)).includes('arcella_at'), 'session cookie visible to the page');
  expect(!(await page.evaluate(() => JSON.stringify(localStorage))).match(/arcella_(at|rt)=|eyJ/), 'token in localStorage');
  await shot('2-home');
});

await check('home fits the phone screen, with the tab bar inside the safe area', async () => {
  const problems = await page.evaluate(overflowReport);
  expect(!problems.length, problems.join('; '));
  const tabs = await page.getByRole('navigation', { name: 'Main' }).boundingBox();
  const height = await page.evaluate(() => window.innerHeight);
  expect(tabs && tabs.y + tabs.height <= height + 1, `tab bar ends at ${tabs?.y + tabs?.height} of ${height}`);
});

await check('the back button closes a sheet before leaving the page', async () => {
  // Clicked by event: Playwright's own click hangs on this floating button in the emulator's web view while scrolling
  // it into view, and this check is about the back button.
  await page.getByRole('button', { name: 'Create a post' }).dispatchEvent('click');
  const sheet = page.getByRole('dialog', { name: 'Create a post' });
  await sheet.waitFor();
  await shot('3-sheet');
  await pressBack();
  if (!(await sheet.waitFor({ state: 'detached', timeout: 10_000 }).then(() => true, () => false))) {
    await shot('3-sheet-still-open');
    throw new Error(`the sheet was still open 10 s after back (${describe(await phoneState())})`);
  }
  expect((await page.evaluate(() => location.pathname)) === '/', 'left the page instead of closing the sheet');
});

await check('the back button goes back a page', async () => {
  await settle();
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.waitForURL('**/more');
  await pressBack();
  await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 }).catch(async (error) => {
    throw new Error(`${error.message.split('\n')[0]} (${describe(await phoneState())})`);
  });
});

await check('arcella:// links open the page inside the app', async () => {
  page = await launch('arcella://settings');
  await page.waitForURL('**/settings', { timeout: 20_000 });
  await shot('4-settings-from-link');
});

await check('the session survives closing and reopening the app', async () => {
  // Home first, so the cookie store is written to disk as it is when a member leaves the app.
  await device.shell('input keyevent KEYCODE_HOME');
  await new Promise((resolve) => setTimeout(resolve, 4000));
  await device.shell(`am force-stop ${APP}`);
  page = await launch();
  await page.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 60_000 });
});

await check('a link that starts the app opens its page once, and the app moves on from there', async () => {
  await device.shell(`am force-stop ${APP}`);
  page = await launch('arcella://jobs');
  await page.waitForURL('**/jobs', { timeout: 30_000 });
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.waitForURL('**/more');
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const where = await page.evaluate(() => location.pathname);
  expect(where === '/more', `went to ${where} instead of staying on /more`);
});

await check('dark mode follows the phone', async () => {
  await device.shell('cmd uimode night yes');
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'), null, { timeout: 15_000 });
  await shot('5-home-dark');
  await device.shell('cmd uimode night no');
});

/** The test API's recent sign-in requests (method, path, status) and sign-in service warnings, from its log (E2E_API_LOG). */
function apiSignInLog() {
  const file = process.env.E2E_API_LOG;
  if (!file || !fs.existsSync(file)) return '(no API log)';
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => /"path":"[^"]*\/(auth|refresh|csrf|me|login|logout)\b|"status":4\d\d|\[auth\].*(WARN|ERROR)/.test(line))
    .slice(-12)
    .map((line) => {
      try {
        const entry = JSON.parse(line);
        return `${entry.method} ${entry.path} → ${entry.status}`;
      } catch {
        return line.slice(0, 200);
      }
    })
    .join('\n');
}

// As in production, where the sign-in token lasts 10 minutes: a member who comes back later must stay signed in, the
// app renewing the session with the refresh cookie (CI shortens the token to E2E_ACCESS_MINUTES to see this).
const ACCESS_MINUTES = Number(process.env.E2E_ACCESS_MINUTES) || 0;
if (ACCESS_MINUTES) {
  await check('the session survives reopening the app after the sign-in token ran out', async () => {
    await device.shell('input keyevent KEYCODE_HOME');
    await pause(2000);
    await device.shell(`am force-stop ${APP}`);
    await pause(ACCESS_MINUTES * 60_000 + 20_000);
    page = await launch();
    const signedIn = await page.getByRole('navigation', { name: 'Main' }).waitFor({ timeout: 60_000 }).then(() => true, () => false);
    if (!signedIn) {
      await shot('6-signed-out-after-reopening');
      const where = await page.evaluate(() => location.pathname).catch(() => '?');
      const screen = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200);
      throw new Error(`asked to sign in again (on ${where}; the screen says: ${screen})\n--- the API's sign-in requests ---\n${apiSignInLog()}`);
    }
    results.push(`ℹ sign-in requests on reopening: ${apiSignInLog().split('\n').slice(-3).join(' · ')}`);
  });
}

fs.writeFileSync(new URL('results.txt', OUT), `${results.join('\n')}\n`);
await device.close();
const failed = results.filter((line) => line.startsWith('✗'));
const passed = results.filter((line) => line.startsWith('✓'));
const score = `${passed.length}/${passed.length + failed.length}`;
console.log(`\n${score} checks passed`);
if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Android app checks (${score} passed)::${results.map((line) => line.replace(/%/g, '%25').replace(/\r?\n/g, ' ')).join('%0A')}`);
process.exit(failed.length ? 1 : 0);
