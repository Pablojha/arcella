import { expect, test } from '@playwright/test';
import { _codeAt } from '../../backend/src/services/totp.js';
import { adminMember, api, newMember, prepare, violations } from './helpers.js';

const twoFactor = async (member) => {
  const { secret } = await api('POST', '/auth/2fa/setup', { token: member.token });
  await api('POST', '/auth/2fa/enable', { token: member.token, body: { code: _codeAt(secret, Math.floor(Date.now() / 30_000)) } });
};

test('Arcella HQ is for the team only, and asks staff to turn on two-factor sign-in first', async ({ page }) => {
  const run = Date.now().toString(36);
  const [admin, agent, member] = await Promise.all([adminMember(), newMember(`Sita Support ${run}`), newMember(`Mo Member ${run}`)]);
  await api('PATCH', `/admin/users/${agent.user._id}/role`, { token: admin.token, body: { role: 'support' } });

  // Members don't learn HQ exists.
  await prepare(page, member);
  await page.goto('/hq');
  await expect(page.getByRole('heading', { name: "This sheet isn't in the set" })).toBeVisible();

  // Staff are let in only once two-factor sign-in is on.
  await prepare(page, agent);
  await page.goto('/more');
  await page.getByRole('link', { name: /Arcella HQ/ }).click();
  await expect(page.getByRole('heading', { name: 'Turn on two-factor sign-in first' })).toBeVisible();
  await twoFactor(agent);
  await page.reload();
  await expect(page.getByText('Support · the company workspace')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Command centre' })).toHaveCount(0);
  await page.getByRole('tab', { name: 'Departments' }).click();
  await expect(page.getByRole('button', { name: /Customer Support and Success/ })).toContainText(/on the team/);
});

test('the founder reads real figures, invites a colleague who accepts, sets objectives and offboards', async ({ page, browser, baseURL, isMobile }) => {
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const [admin, founder, recruit] = await Promise.all([adminMember(), newMember(`Fay Founder ${run}`), newMember(`Raj Recruit ${run}`)]);
  await api('PATCH', `/admin/users/${founder.user._id}/role`, { token: admin.token, body: { role: 'super_admin' } });
  await twoFactor(founder);

  // The command centre shows live figures with how each is counted, and says when one has no source.
  await prepare(page, founder);
  await page.goto('/hq');
  await expect(page.getByRole('tab', { name: 'Command centre', selected: true })).toBeVisible();
  const members = page.getByRole('listitem').filter({ hasText: 'Registered members' });
  await expect(members).toContainText(/\d/);
  await members.getByText("How it's counted").click();
  await expect(members).toContainText('Source: users');
  await expect(page.getByRole('listitem').filter({ hasText: 'Availability' })).toContainText('No uptime monitor is connected yet');
  expect(await violations(page)).toEqual([]);

  // An invitation by account email, accepted by the colleague in HQ.
  await page.getByRole('tab', { name: 'People' }).click();
  await page.getByRole('main').getByRole('button', { name: 'Invite', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Invite to the team' });
  await form.getByLabel("Their Arcella account's email").fill(recruit.email);
  await form.getByLabel('Job title').fill('Trust analyst');
  await form.getByLabel('Department').selectOption({ label: 'Trust, Safety and Integrity' });
  await form.getByRole('button', { name: 'Send invitation' }).click();
  await expect(page.getByText(`Invitation sent to ${recruit.email}`)).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`Raj Recruit ${run}`) })).toBeVisible();

  const context = await browser.newContext({ baseURL, viewport: page.viewportSize(), isMobile });
  const recruitPage = await context.newPage();
  await prepare(recruitPage, recruit);
  await recruitPage.goto('/hq');
  await expect(recruitPage.getByText('As Trust analyst, in Trust, Safety and Integrity.')).toBeVisible();
  await recruitPage.getByRole('button', { name: 'Accept' }).click();
  await expect(recruitPage.getByRole('heading', { name: 'Turn on two-factor sign-in first' })).toBeVisible();
  await context.close();

  // Department objectives.
  await page.getByRole('tab', { name: 'Departments' }).click();
  await page.getByRole('button', { name: /Trust, Safety and Integrity/ }).click();
  await expect(page.getByText(`Raj Recruit ${run}`)).toBeVisible();
  await page.getByRole('button', { name: 'Edit' }).click();
  await page.getByRole('button', { name: 'Add an objective' }).click();
  await page.getByLabel(/^Objective \d+$/).last().fill(`Answer reports within a day ${run}`);
  await page.getByLabel(/^Objective \d+ target$/).last().fill('< 24 h');
  await page.getByRole('button', { name: 'Save objectives' }).click();
  await expect(page.getByText(`Answer reports within a day ${run}`)).toBeVisible();

  // Offboarding asks why, then ends their access.
  await page.getByRole('tab', { name: 'People' }).click();
  await page.getByRole('button', { name: new RegExp(`Raj Recruit ${run}`) }).click();
  page.once('dialog', (dialog) => dialog.accept('Test finished'));
  await page.getByRole('dialog', { name: 'Employee' }).getByRole('button', { name: 'Offboard' }).click();
  await expect(page.getByText(`Raj Recruit ${run} was offboarded`)).toBeVisible();
  await expect((await api('GET', '/hq/v1/me', { token: recruit.token }).catch((error) => error)).status).toBe(401);
});

test('a report becomes a case the team works in HQ; removing it in the queue finishes it and the author appeals', async ({ page, browser, baseURL, isMobile }) => {
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const [admin, lead, author, reporter] = await Promise.all([adminMember(), newMember(`Tara Trust ${run}`), newMember(`Ash Author ${run}`), newMember(`Rob Reporter ${run}`)]);
  await api('PATCH', `/admin/users/${lead.user._id}/role`, { token: admin.token, body: { role: 'admin' } });
  await twoFactor(lead);
  const post = await api('POST', '/posts', { token: author.token, body: { text: `Free followers here ${run}` } });
  await api('POST', '/reports', { token: reporter.token, body: { type: 'post', target: post._id, reason: 'spam' } });

  // The case waits in Workflows; the lead takes it, starts investigating and leaves a note.
  const open = await api('GET', '/hq/v1/cases?type=moderation&limit=50', { token: lead.token });
  const found = open.items.find((item) => item.subject.id === post._id);
  await prepare(page, lead);
  await page.goto(`/hq?tab=cases&case=${found._id}`);
  const sheet = page.getByRole('dialog', { name: 'Case' });
  await sheet.getByLabel('Assigned to').selectOption({ label: `Tara Trust ${run} · Administrator` });
  await expect(page.getByText('Assigned', { exact: true })).toBeVisible();
  await sheet.getByLabel('Note for the move (optional)').fill('Checking the account');
  await sheet.getByRole('button', { name: 'Move to investigating' }).click();
  await expect(sheet).toContainText('investigating · normal priority');
  await sheet.getByLabel('Add a note').fill(`Same text on other accounts ${run}`);
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(sheet).toContainText(`Same text on other accounts ${run}`);

  // The decision is made where it always was, in the report queue, and the case follows.
  await sheet.getByRole('link', { name: 'Decide in the report queue' }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.locator('article').filter({ hasText: `Free followers here ${run}` }).getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('article').filter({ hasText: `Free followers here ${run}` })).toHaveCount(0);
  const { items } = await api('GET', '/hq/v1/cases?type=moderation&done=true&limit=50', { token: lead.token });
  expect(items.find((item) => item.subject.id === post._id).status).toBe('actioned');

  // The author is told and appeals from the notice.
  const context = await browser.newContext({ baseURL, viewport: page.viewportSize(), isMobile });
  const authorPage = await context.newPage();
  await prepare(authorPage, author);
  await authorPage.goto('/notifications');
  await authorPage.getByText(/removed something you posted/).click();
  await authorPage.getByLabel('Why should it be looked at again?').fill('It was a joke between friends, not spam.');
  await authorPage.getByRole('button', { name: 'Send appeal' }).click();
  await expect(authorPage.getByText("Appeal sent. Someone who didn't make the decision will review it.")).toBeVisible();
  await context.close();
});
