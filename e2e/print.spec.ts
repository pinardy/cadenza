import { expect, test } from '@playwright/test';

// File > Print in the built app. Paper is narrower than a desktop window: the app must not change
// its layout for it, which would throw the print copy away and print a blank sheet.
test('prints the score, not a blank sheet, and keeps the layout of the screen', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can print to a file.');
  await page.goto('/');
  // The File menu on a desktop, the drawer on a phone.
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
  else await drawer.click();
  await page.getByRole('menuitem', { name: 'Open the example score' }).click();
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeGreaterThan(20);
  const keypad = page.locator('.side-panel, .dock').first();
  const before = await keypad.getAttribute('class');
  const pdf = await page.pdf({ preferCSSPageSize: true });
  // A blank sheet is under 1 kB; a page of music brings its fonts and hundreds of shapes.
  expect(pdf.length).toBeGreaterThan(20_000);
  expect(await keypad.getAttribute('class')).toBe(before);
});
