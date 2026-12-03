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

const results = [];
async function check(name, run) {
  try {
    await run();
    results.push(`✓ ${name}`);
  } catch (error) {
    results.push(`✗ ${name}: ${error.message.split('\n')[0]}`);
  }
  console.log(results.at(-1));
}
const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};

const [device] = await android.devices();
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

await device.shell(`pm clear ${APP}`);
let page = await launch();

await check('the app runs its bundled pages natively, not the website', async () => {
  const where = await page.evaluate(() => ({ native: window.Capacitor?.isNativePlatform?.(), platform: window.Capacitor?.getPlatform?.(), origin: location.origin }));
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
  await page.getByRole('button', { name: 'Create a post' }).click();
  await page.getByRole('dialog', { name: 'Create a post' }).waitFor();
  await shot('3-sheet');
  await device.shell('input keyevent KEYCODE_BACK');
  await page.getByRole('dialog', { name: 'Create a post' }).waitFor({ state: 'detached', timeout: 10_000 });
  expect((await page.evaluate(() => location.pathname)) === '/', 'left the page instead of closing the sheet');
});

await check('the back button goes back a page', async () => {
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'More' }).click();
  await page.waitForURL('**/more');
  await device.shell('input keyevent KEYCODE_BACK');
  await page.waitForURL((url) => url.pathname === '/', { timeout: 10_000 });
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

await check('dark mode follows the phone', async () => {
  await device.shell('cmd uimode night yes');
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'), null, { timeout: 15_000 });
  await shot('5-home-dark');
  await device.shell('cmd uimode night no');
});

fs.writeFileSync(new URL('results.txt', OUT), `${results.join('\n')}\n`);
await device.close();
const failed = results.filter((line) => line.startsWith('✗'));
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
