import { expect, test } from '@playwright/test';
import { _codeAt } from '../../backend/src/services/totp.js';
import { adminMember, api, newMember, prepare } from './helpers.js';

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
  const { secret } = await api('POST', '/auth/2fa/setup', { token: agent.token });
  await api('POST', '/auth/2fa/enable', { token: agent.token, body: { code: _codeAt(secret, Math.floor(Date.now() / 30_000)) } });
  await page.reload();
  await expect(page.getByText('Support · the company workspace')).toBeVisible();
  const support = page.getByRole('listitem').filter({ hasText: 'Customer Support and Success' });
  await expect(support).toContainText(/on the team/);
  await expect(page.getByRole('listitem').filter({ hasText: 'Executive Office' })).toBeVisible();
});
