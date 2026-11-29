import { expect, test } from '@playwright/test';
import { newMember, prepare, violations } from './helpers.js';

test('a member starts a community with rules; others join and post; a moderator removes someone', async ({ page, browser, baseURL, isMobile }) => {
  test.setTimeout(150_000);
  const run = Date.now().toString(36);
  const name = `Concrete Club ${run}`;
  const [owner, fan] = await Promise.all([newMember(`Olive Owner ${run}`), newMember(`Finn Fan ${run}`)]);

  // The owner creates it from Communities, with a rule.
  await prepare(page, owner);
  await page.goto('/communities');
  await page.getByRole('button', { name: 'Create' }).click();
  const form = page.getByRole('dialog', { name: 'Create a community' });
  await form.getByLabel('Name').fill(name);
  await form.getByLabel('Topic').selectOption('History and theory');
  await form.getByLabel('About').fill('Béton brut, honestly.');
  await form.getByRole('button', { name: 'Add a rule' }).click();
  await form.getByLabel('Rule 1', { exact: true }).fill('Credit the architect');
  await form.getByRole('button', { name: 'Create community' }).click();
  await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
  await page.getByRole('tab', { name: 'About' }).click();
  await expect(page.getByText('Credit the architect')).toBeVisible();
  await expect(page.getByText(/Insights/)).toBeVisible();
  expect(await violations(page)).toEqual([]);

  // Another member finds it, joins and posts.
  const context = await browser.newContext({ baseURL, viewport: page.viewportSize(), isMobile });
  const fanPage = await context.newPage();
  await prepare(fanPage, fan);
  await fanPage.goto('/communities');
  await fanPage.getByPlaceholder('Search communities').fill(run);
  await fanPage.getByRole('link', { name: new RegExp(name) }).click();
  await fanPage.getByRole('button', { name: 'Join' }).click();
  await expect(fanPage.getByText(`You joined ${name}`)).toBeVisible();
  await fanPage.getByRole('button', { name: `Post in ${name}` }).click();
  const composer = fanPage.getByRole('dialog', { name: 'Create a post' });
  await composer.getByRole('textbox').fill(`Barbican at dusk ${run}`);
  await composer.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(fanPage.locator('main article').filter({ hasText: `Barbican at dusk ${run}` })).toContainText(`in ${name}`);

  // The owner removes the member, who can still read but no longer join or post.
  await page.getByRole('tab', { name: /Members/ }).click();
  page.once('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: `Options for Finn Fan ${run}` }).click();
  await page.getByRole('menuitem', { name: 'Remove from community' }).click();
  await expect(page.getByText(`Finn Fan ${run} was removed`)).toBeVisible();
  await fanPage.reload();
  await expect(fanPage.getByText('Moderators removed you from this community')).toBeVisible();
  await expect(fanPage.getByRole('button', { name: `Post in ${name}` })).toHaveCount(0);
  await expect(fanPage.getByText(`Barbican at dusk ${run}`)).toBeVisible();
  await context.close();
});
