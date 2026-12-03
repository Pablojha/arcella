import { expect, test } from '@playwright/test';
import { SCREENS, dialogsOffScreen, overflowReport, prepare, screenContext, settled } from './helpers.js';
import { seedWorld } from './world.js';

// Colours are the only difference in dark mode, so it is checked on one phone and one laptop.
const DARK = new Set([390, 1280]);

/**
 * Every page, filled with awkward content (long names, unbroken words, bare links, photos), at every common screen
 * size: nothing may run past the edge of the screen (overflowReport in helpers.js explains the checks). Phones are
 * emulated as phones: touch and the browser's mobile viewport, where an over-wide page zooms out instead of scrolling.
 */
test.describe('every page fits every screen', () => {
  test.skip(({ isMobile }) => isMobile, 'screen sizes are set explicitly');
  test.describe.configure({ timeout: 10 * 60_000 });

  let world;
  test.beforeAll(async () => {
    world = await seedWorld();
  });

  for (const screen of SCREENS) {
    for (const theme of DARK.has(screen.width) ? ['light', 'dark'] : ['light']) {
      test(`${screen.width}×${screen.height}${theme === 'dark' ? ' dark' : ''}`, async ({ browser }, testInfo) => {
        const context = await browser.newContext({ ...screenContext(screen, theme), baseURL: testInfo.project.use.baseURL });
        const problems = [];
        const visits = [
          [null, world.publicPages],
          [world.me, world.memberPages],
          [world.friend, world.ownerPages],
        ];
        for (const [member, paths] of visits) {
          const page = await context.newPage();
          await prepare(page, member);
          for (const path of paths) {
            await page.goto(path);
            await settled(page);
            for (const problem of await page.evaluate(overflowReport)) problems.push(`${path}: ${problem}`);
          }
          await page.close();
        }
        await context.close();
        expect(problems).toEqual([]);
      });
    }
  }
});

/** Sheets and menus opened on the smallest and the most common phone: they fit the screen and nothing in them overflows. */
test.describe('sheets and menus fit phones', () => {
  test.skip(({ isMobile }) => isMobile, 'screen sizes are set explicitly');
  test.describe.configure({ timeout: 5 * 60_000 });

  let world;
  test.beforeAll(async () => {
    world = await seedWorld();
  });

  for (const screen of SCREENS.filter(({ width }) => width === 320 || width === 390)) {
    test(`${screen.width}×${screen.height}`, async ({ browser }, testInfo) => {
      const context = await browser.newContext({ ...screenContext(screen), baseURL: testInfo.project.use.baseURL });
      const page = await context.newPage();
      await prepare(page, world.me);
      const problems = [];
      const check = async (what) => {
        await page.waitForTimeout(500);
        for (const problem of [...(await page.evaluate(overflowReport)), ...(await page.evaluate(dialogsOffScreen))]) problems.push(`${what}: ${problem}`);
        await page.keyboard.press('Escape');
        await page.waitForTimeout(300);
      };

      const opens = [
        ['/', 'new post', () => page.getByRole('button', { name: 'Create a post' }).click()],
        // A post's own page opens with its comments showing.
        [world.paths.post, 'comments', () => page.getByRole('dialog').waitFor()],
        [
          world.paths.post,
          'post menu',
          async () => {
            await page.keyboard.press('Escape');
            await page.getByRole('dialog').waitFor({ state: 'detached' });
            await page.getByRole('button', { name: 'Post options' }).first().click();
          },
        ],
        [world.paths.job, 'apply', () => page.getByRole('button', { name: 'Apply' }).first().click()],
        [world.paths.project, 'project menu', () => page.getByRole('button', { name: 'Project options' }).click()],
        [world.paths.profile, 'edit profile', () => page.getByRole('button', { name: 'Edit profile' }).click()],
      ];
      for (const [path, what, open] of opens) {
        await page.goto(path);
        await settled(page);
        await open();
        await check(what);
      }

      // The chat box and its send button stay on screen, above the bottom edge.
      await page.goto(world.paths.chat);
      await settled(page);
      const composer = page.getByRole('textbox').last();
      await composer.click();
      const box = await composer.boundingBox();
      expect(box.y + box.height, 'chat box above the bottom of the screen').toBeLessThanOrEqual(screen.height);

      await context.close();
      expect(problems).toEqual([]);
    });
  }
});
