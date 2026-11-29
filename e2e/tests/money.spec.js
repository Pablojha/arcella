import { expect, test } from '@playwright/test';
import { adminMember, api, dropTwoFactor, newMember, prepare, twoFactor, violations } from './helpers.js';

// Super admins with two-factor sign-in could approve other tests' requests, so the test turns theirs off at the end.
const cleanup = [];
test.afterEach(async () => {
  while (cleanup.length) await cleanup.pop()();
});

/** The headline income figure in rupees, or 0 while nothing is recorded (the test database keeps earlier runs). */
async function headline(page) {
  const figure = page.getByTestId('income-total');
  if (!(await figure.isVisible().catch(() => false))) return 0;
  return Number((await figure.innerText()).replace(/[^\d.]/g, ''));
}

test('finance staff record income in HQ → Money and see it by month, source and payer; corrections are voided, not erased', async ({ page }) => {
  test.setTimeout(120_000);
  const run = Date.now().toString(36);
  const [admin, owner, agent] = await Promise.all([adminMember(), newMember(`Oona Owner ${run}`), newMember(`Sam Support ${run}`)]);
  await api('PATCH', `/admin/users/${owner.user._id}/role`, { token: admin.token, body: { role: 'super_admin' } });
  await api('PATCH', `/admin/users/${agent.user._id}/role`, { token: admin.token, body: { role: 'support' } });
  const codes = await twoFactor(owner);
  cleanup.push(() => dropTwoFactor(owner, codes));
  await twoFactor(agent);

  // Staff without finance rights see no Money tab, and the API refuses them too.
  await prepare(page, agent);
  await page.goto('/hq');
  await expect(page.getByText('Support · the company workspace')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Money' })).toHaveCount(0);
  await expect(api('GET', '/hq/v1/finance', { token: agent.token })).rejects.toMatchObject({ status: 403 });

  await prepare(page, owner);
  await page.goto('/hq?tab=money');
  await expect(page.getByRole('tab', { name: 'Money', selected: true })).toBeVisible();
  await page.getByRole('tab', { name: 'All time' }).click();
  await expect(page.getByRole('heading', { name: 'Income entries' })).toBeVisible();
  const before = await headline(page);

  // Record a sponsorship, with paise.
  const payer = `Studio ${run}`;
  const recordButton = page.getByRole('button', { name: 'Record income' }).first();
  if (await recordButton.isVisible()) await recordButton.click();
  const form = page.getByRole('form', { name: 'Record income' });
  await form.getByLabel('Amount (₹)').fill('12500.50');
  await form.getByLabel('Where it came from').selectOption({ label: 'Sponsorships' });
  await form.getByLabel('Paid by').fill(payer);
  await form.getByLabel('Paid with').selectOption({ label: 'UPI' });
  await form.getByLabel('Invoice or transaction ID (optional)').fill(`INV-${run}`);
  await form.getByRole('button', { name: 'Record income' }).click();
  await expect(page.getByText('₹12,500.50 recorded')).toBeVisible();

  // The total, the chart, its table view, the sources and the entry all show it.
  await expect.poll(() => headline(page)).toBeCloseTo(before + 12500.5, 2);
  await expect(page.getByRole('group', { name: /Income and expenses paid by/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Where the income came from' })).toBeVisible();
  await expect(page.locator('section', { has: page.getByRole('heading', { name: 'Where the income came from' }) })).toContainText('Sponsorships');
  const payers = page.locator('section', { has: page.getByRole('heading', { name: 'Who paid the most' }) });
  const entries = page.locator('section', { has: page.getByRole('heading', { name: 'Income entries' }) });
  const entry = entries.getByRole('listitem').filter({ hasText: payer });
  await expect(entry).toContainText('Sponsorships · UPI');
  await expect(entry).toContainText('₹12,500.50');
  await page.getByRole('button', { name: 'Show as table' }).click();
  const month = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', month: 'short', year: 'numeric' }).format(new Date());
  await expect(page.getByRole('row', { name: new RegExp(month) }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Show as chart' }).click();
  expect(await violations(page)).toEqual([]);

  // A mistake is voided with a reason: it stays listed, marked, and leaves the total.
  await entry.getByRole('button', { name: 'Void' }).click();
  await entry.getByLabel('Why is this entry wrong?').fill('Recorded against the wrong sponsor');
  await entry.getByRole('button', { name: 'Void entry' }).click();
  await expect(page.getByText('Entry voided')).toBeVisible();
  await expect(entry).toContainText('Recorded against the wrong sponsor');
  await expect.poll(() => headline(page)).toBeCloseTo(before, 2);
  await expect(payers).not.toContainText(payer);
});
