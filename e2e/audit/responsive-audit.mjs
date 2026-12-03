/**
 * Responsive audit: every app address at every common screen size, in light and dark, against a local test API.
 *
 *   E2E_CHANNEL=msedge E2E_BASE_URL=http://localhost:4174 E2E_API_URL=http://localhost:5100/api \
 *   AUDIT_OUT=<folder outside OneDrive> node audit/responsive-audit.mjs
 *
 * Writes report.json (every problem found, by page and size) and full-page screenshots to AUDIT_OUT, and exits 1 when
 * anything runs off the screen. AUDIT_WIDTHS=320,390 limits the sizes; AUDIT_SHOTS=0 skips screenshots;
 * AUDIT_ONLY=/jobs limits the pages to those whose address contains that text.
 */
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { SCREENS, adminMember, overflowReport, prepare, screenContext, settled } from '../tests/helpers.js';
import { seedWorld } from '../tests/world.js';

const BASE = process.env.E2E_BASE_URL || 'http://localhost:4173';
const OUT = process.env.AUDIT_OUT || path.resolve('audit-output');
const SHOTS = process.env.AUDIT_SHOTS !== '0';
const ONLY = process.env.AUDIT_ONLY;
const SHOT_WIDTHS = new Set([320, 390, 768, 1440]);
const DARK_WIDTHS = new Set([390, 1280]);

const widths = process.env.AUDIT_WIDTHS?.split(',').map(Number);
const screens = SCREENS.filter((screen) => !widths || widths.includes(screen.width));
const slug = (address) => address.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '-').replace(/-+$/, '') || 'home';

async function audit(browser, screen, theme, visits) {
  const context = await browser.newContext(screenContext(screen, theme));
  const results = [];
  for (const { member, pages } of visits) {
    const page = await context.newPage();
    await prepare(page, member);
    for (const address of pages) {
      if (ONLY && !address.includes(ONLY)) continue;
      try {
        await page.goto(BASE + address, { waitUntil: 'networkidle', timeout: 45_000 });
      } catch {
        // A page that keeps a connection open (real-time) never goes idle; what loaded is measured anyway.
      }
      await settled(page);
      const problems = await page.evaluate(overflowReport);
      results.push({ address, width: screen.width, theme, problems });
      if (SHOTS && (theme === 'dark' ? screen.width === 390 : SHOT_WIDTHS.has(screen.width))) {
        await page.screenshot({ path: path.join(OUT, `${screen.width}-${theme}`, `${slug(address)}.png`), fullPage: true }).catch(() => {});
      }
    }
    await page.close();
  }
  await context.close();
  return results;
}

const world = await seedWorld();
const admin = await adminMember();
const visits = [
  { member: null, pages: world.publicPages },
  { member: world.me, pages: world.memberPages },
  { member: world.friend, pages: world.ownerPages },
  { member: admin, pages: ['/admin', '/hq'] },
];

fs.mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ channel: process.env.E2E_CHANNEL || undefined });
const jobs = [];
for (const screen of screens) {
  jobs.push(['light', screen]);
  if (DARK_WIDTHS.has(screen.width)) jobs.push(['dark', screen]);
}
// A few sizes at once keeps the run short without overloading the local API.
const results = [];
const queue = [...jobs];
await Promise.all(
  Array.from({ length: 3 }, async () => {
    while (queue.length) {
      const [theme, screen] = queue.shift();
      results.push(...(await audit(browser, screen, theme, visits)));
      console.log(`done ${screen.width}px ${theme}`);
    }
  }),
);
await browser.close();

const failing = results.filter((result) => result.problems.length);
fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify({ checked: results.length, failing }, null, 2));
const byAddress = Map.groupBy(failing, (result) => result.address);
for (const [address, list] of byAddress) {
  console.log(`\n${address}: ${list.map((result) => `${result.width}${result.theme === 'dark' ? 'd' : ''}`).join(' ')}`);
  for (const problem of [...new Set(list.flatMap((result) => result.problems))].slice(0, 6)) console.log(`  ${problem}`);
}
console.log(`\n${results.length} page views checked, ${failing.length} with problems. Report: ${path.join(OUT, 'report.json')}`);
process.exit(failing.length ? 1 : 0);
