import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// Find and replace in the built app (`npm run build`, then `npm run e2e`), on desktop and on a phone.

let errors: string[] = [];
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized/;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !BROWSER_NOISE.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(told(e)));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
});

test.afterEach(() => expect(errors).toEqual([]));

/** Run a menu item: from the menu bar on desktop, from the File drawer (and one of its groups) on a phone. */
async function menu(page: Page, item: string, from: string, group?: string) {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: from, exact: true }).click();
  else {
    await drawer.click();
    if (group) await page.getByRole('menuitem', { name: group }).click();
  }
  await page.getByRole('menuitem', { name: item }).click();
}

test('finds a lyric in the example score, replaces every match, and undoes it in one step', async ({ page }) => {
  await menu(page, 'Open the example score', 'File');
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeGreaterThan(20);
  const words = (text: string) => page.locator('.engraving').getByText(text, { exact: true });
  await expect(words('dein')).toHaveCount(2);
  await expect(words('Dei')).toHaveCount(1);

  await menu(page, 'Find and replace…', 'Edit', 'Edit and arrange');
  const panel = page.getByRole('complementary', { name: 'Find and replace' });
  const find = panel.getByRole('textbox', { name: 'Find' });
  await expect(find).toBeFocused();
  await find.fill('dein');
  await expect(panel.getByRole('status')).toContainText('3 matches First: Lyric · bar 7 · Soprano');

  // Enter goes to the next match and Shift + Enter back; the score's cursor follows.
  await find.press('Enter');
  await expect(panel.getByRole('status')).toContainText('1 of 3');
  await expect(panel.getByRole('status')).toContainText('Lyric · bar 7 · Soprano');
  await find.press('Enter');
  await expect(panel.getByRole('status')).toContainText('2 of 3');
  await expect(panel.locator('mark')).toHaveText('Dein');
  await expect(page.locator('.item-hit.is-selected')).toHaveCount(1);
  await find.press('Shift+Enter');
  await expect(panel.getByRole('status')).toContainText('1 of 3');
  await panel.getByRole('button', { name: 'Next match' }).click();
  await expect(panel.getByRole('status')).toContainText('2 of 3');

  // Whole word leaves "Deine" out; without it, all three are replaced at once.
  await panel.getByText('Whole word').click();
  await expect(panel.getByRole('status')).toContainText('2 matches');
  await panel.getByText('Whole word').click();
  await panel.getByRole('textbox', { name: 'Replace with' }).fill('mein');
  await panel.getByRole('button', { name: 'Replace all' }).click();
  await expect(page.locator('.notice')).toContainText('Replaced 3.');
  await expect(panel.getByRole('status')).toContainText('No matches');
  await expect(words('mein')).toHaveCount(2);
  await expect(words('mei')).toHaveCount(1);
  await expect(words('dein')).toHaveCount(0);

  // One undo step brings every word back; the panel finds them again.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(words('dein')).toHaveCount(2);
  await expect(words('Dei')).toHaveCount(1);
  await expect(words('mein')).toHaveCount(0);
  await expect(panel.getByRole('status')).toContainText('3 matches');
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toBeDisabled();

  // Esc closes the panel.
  await find.press('Escape');
  await expect(panel).toBeHidden();
});

test('Ctrl + H opens find and replace, and a chord symbol is found by typing # for its sharp (desktop)', async ({ page, isMobile }) => {
  test.skip(isMobile, 'keyboard shortcuts: not how a phone is used');
  await menu(page, 'Open the example score', 'File');
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeGreaterThan(20);
  await page.locator('.sheet-inner').focus();
  await page.keyboard.press('Control+h');
  const panel = page.getByRole('complementary', { name: 'Find and replace' });
  const find = panel.getByRole('textbox', { name: 'Find' });
  await expect(find).toBeFocused();
  await find.fill('C#');
  await find.press('Enter');
  await expect(panel.getByRole('status')).toContainText('1 of 1');
  await expect(panel.getByRole('status')).toContainText('Chord symbol · bar 11 · Soprano');
  // A replacement that would not be a chord symbol is left alone.
  await panel.getByRole('textbox', { name: 'Replace with' }).fill('H');
  await panel.getByRole('button', { name: 'Replace all' }).click();
  await expect(page.locator('.notice')).toContainText('Nothing replaced');
  await panel.getByRole('textbox', { name: 'Replace with' }).fill('E');
  await panel.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('1 of 1');
  await panel.getByRole('button', { name: 'Replace', exact: true }).click();
  await expect(panel.getByRole('status')).toContainText('No matches');
  await find.fill('A/E');
  await expect(panel.getByRole('status')).toContainText('1 match');
});
