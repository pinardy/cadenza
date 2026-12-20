import { expect, test, type Page } from '@playwright/test';

// The Theme setting (Score setup → View) overrides the system's light or dark, and is kept.

const desk = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--desk').trim());

async function chooseTheme(page: Page, theme: string) {
  // Phones have Score setup in the File menu; wider screens have a button for it.
  const button = page.getByRole('button', { name: 'Score setup' });
  if (await button.isVisible()) await button.click();
  else {
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: 'Score setup…' }).click();
  }
  const field = page.getByRole('combobox', { name: 'Theme' });
  const section = page.getByRole('heading', { name: 'View', level: 3 });
  await expect(section).toBeVisible();
  // The View section starts closed.
  if (!(await field.isVisible())) await section.click();
  await field.selectOption({ label: theme });
  await page.keyboard.press('Escape');
}

test('the Theme setting forces dark on a light system and light on a dark one, and is kept', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  expect(await desk(page)).toBe('#d6dae2');

  await chooseTheme(page, 'Dark');
  expect(await desk(page)).toBe('#0e1628');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  expect(await desk(page)).toBe('#0e1628');

  await page.emulateMedia({ colorScheme: 'dark' });
  await chooseTheme(page, 'Light');
  expect(await desk(page)).toBe('#d6dae2');
  // System follows the system again, including when it changes.
  await chooseTheme(page, 'System');
  expect(await desk(page)).toBe('#0e1628');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect.poll(() => desk(page)).toBe('#d6dae2');
});
