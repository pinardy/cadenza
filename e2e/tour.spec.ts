import { expect, test } from '@playwright/test';
import { told } from './trace';

// The guided tour in the built app (`npm run build`, then `npm run e2e`), on desktop and on a phone:
// each step is done by doing it, and the tour moves on by itself.

let errors: string[] = [];
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized|\/sounds\/[^ ]*\.mp3 due to access control checks/;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !BROWSER_NOISE.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => {
    if (!BROWSER_NOISE.test(e.message)) errors.push(told(e));
  });
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
});

test.afterEach(() => expect(errors).toEqual([]));

test('walks through writing a note, a length, a mark, playback and export', async ({ page, isMobile }) => {
  const tour = page.getByRole('region', { name: 'Tour' });
  const ringed = page.locator('.tour-target');
  await page.getByRole('button', { name: 'Take the tour' }).click();

  await expect(tour).toContainText('Step 1 of 6');
  await expect(tour.getByRole('heading', { name: 'Write a note' })).toBeVisible();
  if (isMobile) {
    const piano = page.getByRole('region', { name: 'Keypad' }).getByRole('button', { name: 'Piano keys' });
    await expect(piano).toHaveClass(/tour-target/);
    await piano.click();
    await page.getByRole('button', { name: 'C5', exact: true }).click();
  } else {
    await expect(ringed).toHaveCount(0);
    await page.keyboard.press('c');
  }
  await expect(tour).toContainText('Done.');

  await expect(tour.getByRole('heading', { name: 'Choose a length' })).toBeVisible();
  const keypad = page.getByRole('region', { name: 'Keypad' });
  await expect(keypad.getByRole('button', { name: /^Half note/ })).toHaveClass(/tour-target/);
  await keypad.getByRole('button', { name: /^Half note/ }).click();

  await expect(tour.getByRole('heading', { name: 'Add a mark' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Marks' })).toHaveClass(/tour-target/);
  await page.getByRole('tab', { name: 'Marks' }).click();
  await page.locator('#keypad-panel .key:not(:disabled)').first().click();

  await expect(tour.getByRole('heading', { name: 'Hear it' })).toBeVisible();
  const play = page.getByRole('button', { name: 'Play from the selected bar' });
  await expect(play).toHaveClass(/tour-target/);
  await play.click();

  await expect(tour.getByRole('heading', { name: 'Take it with you' })).toBeVisible();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const bar = page.getByRole('menubar');
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
  else await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: 'Export…' }).click();
  await expect(page.getByRole('dialog', { name: 'Export' })).toBeVisible();

  await expect(tour.getByRole('heading', { name: 'That’s the core' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ringed).toHaveCount(0);
  await tour.getByRole('button', { name: 'Finish' }).click();
  await expect(tour).toBeHidden();
});

test('a step can be skipped, the tour ended, and started again from the menu', async ({ page }) => {
  const tour = page.getByRole('region', { name: 'Tour' });
  await page.getByRole('button', { name: 'Take the tour' }).click();
  await tour.getByRole('button', { name: 'Skip this step' }).click();
  await expect(tour).toContainText('Step 2 of 6');
  await tour.getByRole('button', { name: 'End tour' }).click();
  await expect(tour).toBeHidden();
  await expect(page.locator('.tour-target')).toHaveCount(0);

  const bar = page.getByRole('menubar');
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'Help', exact: true }).click();
  else await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: 'Take the tour' }).click();
  await expect(tour).toContainText('Step 1 of 6');
});
