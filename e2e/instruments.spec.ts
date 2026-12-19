import { expect, test } from '@playwright/test';

// More instruments: a new score with an organ (two manuals and a pedal staff) and a harp.

test('creates a score with an organ and a harp, showing all their staves', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
  else await drawer.click();
  await page.getByRole('menuitem', { name: 'New score…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('group', { name: 'Guitars' })).toBeVisible();
  const chip = (name: string) => dialog.locator('label.chip').filter({ hasText: new RegExp(`^${name}$`) });
  // Violin is chosen to start with: swap it for an organ and a harp.
  await chip('Violin').click();
  await chip('Organ').click();
  await chip('Harp').click();
  await expect(chip('Organ')).toHaveClass(/is-on/);
  await expect(chip('Violin')).not.toHaveClass(/is-on/);
  await dialog.getByRole('button', { name: 'Create score' }).click();
  await expect(dialog).toBeHidden();
  // Each system starts with a clef on every staff: three for the organ, two for the harp.
  await expect.poll(() => page.locator('.engraving .vf-clef').count()).toBeGreaterThanOrEqual(5);
  const first = await page.locator('.engraving').first().textContent();
  expect(first).toContain('Organ');
  expect(first).toContain('Harp');
  expect(errors).toEqual([]);
});
