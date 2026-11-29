import { expect, test } from '@playwright/test';
import { API, newMember, prepare } from './helpers.js';

// Google sign-in needs the auth service and the fake Google (fake-google.mjs); see docs/TESTING_GUIDE.md.
test.skip(!process.env.E2E_GOOGLE, 'Runs with the auth service and fake Google (E2E_GOOGLE=1)');

const chooseAccount = async (page, email) => {
  await expect(page.getByRole('heading', { name: 'Choose an account' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Continue' }).click();
};

test('joins with Google after accepting the terms, signs in again with Google, and renews an expired session', async ({ page }) => {
  const email = `gita.${Date.now().toString(36)}@gmail.test`;
  await prepare(page, null);

  // Without an account, Google sign-in sends the member to sign up, where the terms come first.
  await page.goto('/login');
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await chooseAccount(page, email);
  await expect(page).toHaveURL(/\/register\?google=no_account/);
  await expect(page.getByRole('alert')).toContainText('Agree to the terms');
  await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeDisabled();
  await page.getByRole('checkbox', { name: /I agree to the Terms of Use/ }).check();
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await chooseAccount(page, email);
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
  const me = await page.evaluate((api) => fetch(`${api}/auth/me`, { credentials: 'include' }).then((res) => res.json()), API);
  expect([me.user.email, me.user.googleConnected, me.user.hasPassword]).toEqual([email, true, false]);

  // The access token is short-lived; with it gone, the refresh cookie quietly signs the member back in.
  const context = page.context();
  const kept = (await context.cookies()).filter((cookie) => cookie.name !== 'arcella_at');
  await context.clearCookies();
  await context.addCookies(kept);
  await page.goto('/settings?section=security');
  await expect(page.getByText('You can sign in with Google.')).toBeVisible();
  expect((await context.cookies()).some((cookie) => cookie.name === 'arcella_at')).toBe(true);

  // Signing out ends the session for good; Google signs the member straight back in.
  await page.goto('/more');
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.getByRole('link', { name: 'Log in' }).first()).toBeVisible();
  await page.goto('/login');
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await chooseAccount(page, email);
  await expect(page.getByRole('link', { name: 'Home' }).first()).toBeVisible();
});

test('never takes over a password account by email, and comes back cleanly from a cancelled sign-in', async ({ page }) => {
  const member = await newMember('Pat Password');
  await prepare(page, null);
  await page.goto('/login');
  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await chooseAccount(page, member.email);
  await expect(page.getByRole('alert')).toContainText('Log in with your password, then connect Google');

  await page.getByRole('link', { name: 'Continue with Google' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('alert')).toContainText('Google sign-in was cancelled.');
});
