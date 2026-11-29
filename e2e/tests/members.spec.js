import { expect, test } from '@playwright/test';
import { adminMember, api, dropTwoFactor, newMember, prepare, twoFactor } from './helpers.js';

const cleanup = [];
test.afterEach(async () => {
  while (cleanup.length) await cleanup.pop()();
});

test('connections-only posts and profiles, a Top feed, collections, recommendations and the team’s announcements', async ({ page, browser, baseURL, isMobile }) => {
  test.setTimeout(180_000);
  const run = Date.now().toString(36);
  const [admin, ana, ben, cat] = await Promise.all([adminMember(), newMember(`Ana Aalto ${run}`), newMember(`Ben Bose ${run}`), newMember(`Cat Stranger ${run}`)]);
  await api('POST', `/connections/${ben.user._id}`, { token: ana.token });
  await api('POST', `/connections/${ana.user._id}/accept`, { token: ben.token });

  // Ana posts for her connections only.
  await prepare(page, ana);
  await page.goto('/');
  await (isMobile ? page.getByRole('button', { name: 'Create a post' }) : page.getByText('Share a sketch, a site visit, a jury moment…')).click();
  const composer = page.getByRole('dialog', { name: 'Create a post' });
  await composer.getByLabel('Who can see this').selectOption('connections');
  await expect(composer).toContainText('Only your connections will see this');
  await composer.getByRole('textbox').fill(`Crit notes for friends ${run}`);
  await composer.getByRole('button', { name: 'Post', exact: true }).click();
  await expect(page.locator('main article').filter({ hasText: `Crit notes for friends ${run}` })).toContainText('Connections only');
  const { items: anas } = await api('GET', `/posts?author=${ana.user._id}`, { token: cat.token });
  expect(anas).toHaveLength(0);

  // The Top tab says how it ranks.
  await page.getByRole('tab', { name: 'Top' }).click();
  await expect(page.getByText(/ranked by likes, comments/)).toBeVisible();

  // Ben keeps Ana's post in a collection, and finds it under Saved.
  const context = await browser.newContext({ baseURL, viewport: page.viewportSize(), isMobile });
  const benPage = await context.newPage();
  await prepare(benPage, ben);
  await benPage.goto(`/u/${ana.user.username}?tab=activity`);
  const post = benPage.locator('main article').filter({ hasText: `Crit notes for friends ${run}` });
  await post.getByRole('button', { name: 'Post options' }).click();
  await benPage.getByRole('menuitem', { name: 'Add to a collection' }).click();
  const sheet = benPage.getByRole('dialog', { name: 'Add to a collection' });
  await sheet.getByLabel('New collection').fill(`Crits ${run}`);
  await sheet.getByRole('button', { name: 'Create' }).click();
  // The box follows the saved state, so it ticks once the server confirms.
  await sheet.getByLabel(`Crits ${run}`).click();
  await expect(sheet.getByLabel(`Crits ${run}`)).toBeChecked();
  await expect(benPage.getByText(`Saved to Crits ${run}`)).toBeVisible();
  await benPage.keyboard.press('Escape');
  await benPage.goto('/saved');
  await benPage.getByRole('button', { name: `Crits ${run}` }).click();
  await expect(benPage.locator('main article')).toContainText(`Crit notes for friends ${run}`);

  // Ben recommends Ana; it shows once she approves.
  await benPage.goto(`/u/${ana.user.username}?tab=recommendations`);
  await benPage.getByLabel('How you know them').fill('Studio partner');
  await benPage.getByLabel('Your recommendation').fill('Ana runs the sharpest crits in our year, always kind and exact.');
  await benPage.getByRole('button', { name: 'Send for approval' }).click();
  await expect(benPage.getByText('Sent to Ana to approve')).toBeVisible();
  await context.close();
  await page.goto(`/u/${ana.user.username}?tab=recommendations`);
  await expect(page.getByText('Waiting for you')).toBeVisible();
  await page.getByRole('button', { name: 'Show on my profile' }).click();
  await expect(page.getByText('Shown on your profile')).toBeVisible();
  expect((await api('GET', `/users/${ana.user._id}/recommendations`, { token: cat.token })).items).toHaveLength(1);

  // Ana limits her profile to connections; strangers see only her name card.
  await api('PATCH', '/users/me', { token: ana.token, body: { profileVisibility: 'connections', bio: `Housing architect ${run}` } });
  await prepare(page, cat);
  await page.goto(`/u/${ana.user.username}`);
  await expect(page.getByText(/Only Ana's connections see their full profile/)).toBeVisible();
  await expect(page.getByText(`Housing architect ${run}`)).toHaveCount(0);

  // An announcement from the team shows on Home until the member closes it.
  const founder = await newMember(`Ann Announcer ${run}`);
  await api('PATCH', `/admin/users/${founder.user._id}/role`, { token: admin.token, body: { role: 'super_admin' } });
  const codes = await twoFactor(founder);
  cleanup.push(() => dropTwoFactor(founder, codes));
  const news = await api('POST', '/hq/v1/announcements', { token: founder.token, body: { title: `Communities are open ${run}`, link: '/communities', until: new Date(Date.now() + 86_400_000).toISOString() } });
  cleanup.push(() => api('POST', `/hq/v1/announcements/${news._id}/end`, { token: founder.token }));
  await page.goto('/');
  const banner = page.getByRole('complementary', { name: 'Announcement from the Arcella team' });
  await expect(banner).toContainText(`Communities are open ${run}`);
  await banner.getByRole('button', { name: 'Close the announcement' }).click();
  await expect(banner).toHaveCount(0);
});
