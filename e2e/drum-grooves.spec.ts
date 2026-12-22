import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// Drum groove…: fill bars of a drum kit staff with a groove, from the menu on desktop and phone.

async function openGrooves(page: Page) {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'Notes', exact: true }).click();
  else {
    await drawer.click();
    // The group stays open from one visit to the next.
    const group = page.getByRole('menuitem', { name: 'Edit and arrange' });
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.click();
  }
  await page.getByRole('menuitem', { name: 'Drum groove…' }).click();
  return page.getByRole('dialog', { name: 'Drum groove' });
}

const heads = (page: Page) => page.locator('.engraving .vf-notehead').count();
const chip = (page: Page, name: string) => page.getByRole('dialog').locator('label.chip').filter({ hasText: name });

test('adds a drum kit, previews a groove, fills the score with it and undoes it in one step', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(told(e)));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  const dialog = await openGrooves(page);
  await dialog.getByRole('button', { name: 'Add a drum kit' }).click();

  const groove = dialog.getByRole('combobox', { name: 'Groove', exact: true });
  await expect(groove).toBeVisible();
  // Only grooves for the bar's time signature, 4/4, are offered.
  await expect(groove.locator('option', { hasText: 'Jazz waltz' })).toHaveCount(0);
  await groove.selectOption('Shuffle');
  await expect(dialog.getByText('so the groove is written in triplets')).toBeVisible();
  // The percussion clef: the build trims VexFlow's glyph table, and once cut this clef out of it.
  await expect(page.locator('.engraving .vf-clef', { hasText: '\uE069' }).first()).toBeAttached();
  await expect(dialog.getByRole('img', { name: /^Shuffle, standard/ }).locator('.vf-notehead').first()).toBeVisible();
  // Hearing it loops until stopped.
  await dialog.getByRole('button', { name: 'Hear it' }).click();
  await dialog.getByRole('button', { name: 'Stop' }).click();
  await expect(dialog.getByRole('button', { name: 'Hear it' })).toBeVisible();

  const before = await heads(page);
  await dialog.getByRole('button', { name: /^Fill \d+ bars$/ }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => heads(page)).toBeGreaterThan(before + 40);
  await page.getByRole('button', { name: 'Undo', exact: true }).first().click();
  await expect.poll(() => heads(page)).toBe(before);
  expect(errors).toEqual([]);
});

test('asks before writing over bars that have notes', async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  let dialog = await openGrooves(page);
  await dialog.getByRole('button', { name: 'Add a drum kit' }).click();
  await dialog.getByRole('button', { name: /^Fill \d+ bars$/ }).click();
  await expect(dialog).toBeHidden();

  dialog = await openGrooves(page);
  await expect(dialog.getByText(/have notes already$/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'No empty bars' })).toBeDisabled();
  await chip(page, 'Replace them').click();
  await expect(dialog.getByRole('button', { name: /^Fill \d+ bars$/ })).toBeEnabled();
});
