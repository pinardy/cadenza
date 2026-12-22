import { expect, test } from '@playwright/test';
import { told } from './trace';

// More instruments: a new score with an organ (two manuals and a pedal staff) and a harp.

test('creates a score with an organ and a harp, showing all their staves', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(told(e)));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
  else await drawer.click();
  await page.getByRole('menuitem', { name: 'New score…' }).click();
  const dialog = page.getByRole('dialog');
  // Instruments fold by family: opening one shows its chips.
  await expect(dialog.getByRole('group', { name: 'Guitars' })).toHaveCount(0);
  await dialog.getByRole('button', { name: /^Guitars/ }).click();
  await expect(dialog.getByRole('group', { name: 'Guitars' })).toBeVisible();
  const chip = (name: string) => dialog.locator('label.chip').filter({ hasText: new RegExp(`^${name}$`) });
  const search = dialog.getByRole('searchbox', { name: 'Search instruments' });
  // Violin is chosen to start with: swap it for an organ and a harp, found by searching.
  await dialog.getByRole('button', { name: 'Remove Violin' }).click();
  await search.fill('organ');
  await chip('Organ').click();
  await expect(chip('Organ')).toHaveClass(/is-on/);
  await search.fill('harp');
  await expect(chip('Harpsichord')).toBeVisible();
  await chip('Harp').click();
  await expect(dialog.getByRole('button', { name: 'Remove Organ' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Remove Harp' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Remove Violin' })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Create score' }).click();
  await expect(dialog).toBeHidden();
  // Each system starts with a clef on every staff: three for the organ, two for the harp.
  await expect.poll(() => page.locator('.engraving .vf-clef').count()).toBeGreaterThanOrEqual(5);
  const first = await page.locator('.engraving').first().textContent();
  expect(first).toContain('Organ');
  expect(first).toContain('Harp');
  expect(errors).toEqual([]);
});
