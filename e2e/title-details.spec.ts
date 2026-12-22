import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// The title page (subtitle, lyricist, arranger, dedication, copyright) in the built app, on desktop and on a phone.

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

/** Open the Title page dialog: from the Layout menu on desktop, from the File drawer on a phone. */
async function openTitlePage(page: Page) {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'Layout', exact: true }).click();
  else await drawer.click();
  await page.getByRole('menuitem', { name: 'Title page…' }).click();
  return page.getByRole('dialog', { name: 'Title page' });
}

const field = (page: Page, name: string) => page.locator('.desk').getByRole('textbox', { name, exact: true });

test('fills in the title page in one go, shows it on the score, and undoes it in one step', async ({ page }) => {
  // An empty score is not cluttered with places for them.
  await expect(field(page, 'Title')).toBeVisible();
  await expect(field(page, 'Subtitle')).toHaveCount(0);

  const dialog = await openTitlePage(page);
  await dialog.getByLabel('Title', { exact: true }).fill('Evening');
  await dialog.getByLabel('Subtitle').fill('for two flutes');
  await dialog.getByLabel('Arranger').fill('arr. Clara Jones');
  await dialog.getByLabel('Lyricist').fill('Words by Emily Dickinson');
  await dialog.getByLabel('Dedication').fill('for my teacher');
  // The © sign: from the button, which goes on to typing whose it is.
  await dialog.getByRole('button', { name: /^Add © \d{4}$/ }).click();
  const copyright = dialog.getByLabel('Copyright');
  await expect(copyright).toBeFocused();
  await expect(copyright).toHaveValue(/^© \d{4} $/);
  await page.keyboard.type('Clara Jones');
  await expect(dialog.getByRole('button', { name: /^Add ©/ })).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toHaveCount(0);

  await expect(field(page, 'Subtitle')).toHaveValue('for two flutes');
  await expect(field(page, 'Arranger')).toHaveValue('arr. Clara Jones');
  await expect(field(page, 'Lyricist')).toHaveValue('Words by Emily Dickinson');
  await expect(field(page, 'Dedication')).toHaveValue('for my teacher');
  await expect(field(page, 'Copyright')).toHaveValue(/^© \d{4} Clara Jones$/);

  // One Undo takes back all that a visit to the dialog changed.
  await openTitlePage(page).then((d) => d.getByLabel('Subtitle').fill('for one flute'));
  await page.getByRole('dialog', { name: 'Title page' }).getByRole('button', { name: 'Save' }).click();
  await expect(field(page, 'Subtitle')).toHaveValue('for one flute');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(field(page, 'Subtitle')).toHaveValue('for two flutes');
});

test('types them in place: (c) makes ©, and an emptied line goes once it is left', async ({ page }) => {
  const dialog = await openTitlePage(page);
  await dialog.getByLabel('Subtitle').fill('for two flutes');
  await dialog.getByLabel('Copyright').fill('2026 Clara Jones');
  await dialog.getByRole('button', { name: 'Save' }).click();

  const copyright = field(page, 'Copyright');
  await copyright.click();
  await copyright.press('Home');
  await page.keyboard.type('(c) ');
  await expect(copyright).toHaveValue('© 2026 Clara Jones');

  const subtitle = field(page, 'Subtitle');
  await subtitle.fill('');
  await expect(subtitle).toBeFocused();
  await page.keyboard.type('for three');
  await expect(subtitle).toHaveValue('for three');
  await subtitle.fill('');
  await subtitle.blur();
  await expect(subtitle).toHaveCount(0);
});
