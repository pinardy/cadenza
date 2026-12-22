import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// Harmonise: suggest chords for the example's melody, swap one, and write chords or four-part harmony.

async function openHarmonise(page: Page) {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) {
    await bar.getByRole('menuitem', { name: 'Edit', exact: true }).click();
    // By keyboard: a click would close the submenu again if the pointer's hover had already opened it.
    await page.getByRole('menuitem', { name: 'Arrange' }).press('ArrowRight');
  } else {
    await drawer.click();
    await page.getByRole('menuitem', { name: 'Edit and arrange' }).click();
  }
  await page.getByRole('menuitem', { name: 'Harmonise…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Harmonise' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await page.getByText('open the example score').click();
  await expect(page.locator('.engraving').first()).toContainText('Soprano');
});

test('suggests chords, swaps one and writes them over the melody', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(told(e)));
  const dialog = await openHarmonise(page);
  const first = dialog.getByRole('button', { name: 'Bar 1, beat 1: D', exact: true });
  await first.click();
  await expect(first).toHaveAttribute('aria-expanded', 'true');
  const choices = dialog.getByRole('group', { name: 'Chords for bar 1, beat 1' });
  await expect(choices.getByRole('button', { name: 'D', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await choices.getByRole('button', { name: 'Bm', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Bar 1, beat 1: Bm', exact: true })).toBeVisible();
  // The buttons at the foot stay in view however long the list is.
  await expect(dialog.getByRole('button', { name: 'Listen', exact: true })).toBeInViewport();
  await expect(dialog.getByText(/chord symbols already on this staff here will be replaced/)).toBeAttached();
  await dialog.getByRole('button', { name: 'Replace chords' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Chord symbols written.')).toBeVisible();
  await expect(page.locator('.engraving').first()).toContainText('Bm');
  expect(errors).toEqual([]);
});

test('writes alto, tenor and bass on new staves, and undo takes them away', async ({ page }) => {
  const dialog = await openHarmonise(page);
  await dialog.locator('label.chip').filter({ hasText: 'Four-part harmony' }).click();
  await dialog.getByRole('button', { name: 'Write the parts' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText('Alto, tenor and bass written.')).toBeVisible();
  const score = page.locator('.engraving').first();
  for (const name of ['Alto', 'Tenor', 'Bass']) await expect(score).toContainText(name);
  await page.getByRole('button', { name: /^Undo/ }).first().click();
  await expect(score).not.toContainText('Tenor');
});
