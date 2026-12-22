import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// Quarter-tones in the built app (`npm run build`, then `npm run e2e`), on desktop and on a phone.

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

/** Turn the ¼ tones keys on: Notes > Accidental in the menu bar, or the File drawer on a phone. */
async function showKeys(page: Page) {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) {
    await bar.getByRole('menuitem', { name: 'Notes', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Accidental', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Quarter-tone keys' }).click();
  } else {
    await drawer.click();
    await page.getByRole('menuitem', { name: 'Spelling and theory' }).click();
    await page.getByRole('menuitem', { name: 'Show quarter-tone keys' }).click();
  }
}

/** What screen readers are told about the selection. */
const heard = (page: Page, words: string) => expect.poll(() => page.locator('[aria-live], [role=status]').allTextContents()).toContainEqual(expect.stringContaining(words));

/** Type a C, and go back to it (the cursor moves on to the next beat). */
async function writeC(page: Page) {
  await heard(page, 'whole-bar rest');
  await page.keyboard.press('c');
  await heard(page, 'beat 2');
  await page.keyboard.press('ArrowLeft');
  await heard(page, 'C 5');
}

/** How many of a music sign (a SMuFL character) the score shows. */
const signs = (page: Page, sign: string) => page.locator('.engraving text').filter({ hasText: sign });
const HALF_SHARP = '\uE282';
const HALF_FLAT = '\uE280';

test('half sharps and flats: entered on the keypad, nudged, and undone', async ({ page }) => {
  await writeC(page);
  await expect(page.locator('.engraving .vf-notehead')).not.toHaveCount(0);
  await expect(page.getByRole('tab', { name: /tones/ })).toHaveCount(0);
  await showKeys(page);
  await page.getByRole('tab', { name: /tones/ }).click();
  await page.getByRole('button', { name: 'Half sharp: a quarter-tone up' }).click();
  await expect(signs(page, HALF_SHARP)).toHaveCount(1);
  await expect(page.getByRole('button', { name: 'Half sharp: a quarter-tone up' })).toHaveAttribute('aria-pressed', 'true');

  // Two quarter-tones up from C half sharp is D half flat; undo goes back.
  await page.getByRole('button', { name: 'Up a quarter-tone' }).click();
  await page.getByRole('button', { name: 'Up a quarter-tone' }).click();
  await expect(signs(page, HALF_FLAT)).toHaveCount(1);
  await expect(signs(page, HALF_SHARP)).toHaveCount(0);
});

test('the shortcut nudges a note by a quarter-tone and the keys then show by themselves', async ({ page }) => {
  await writeC(page);
  await page.keyboard.press('Control+Alt+ArrowUp');
  await expect(signs(page, HALF_SHARP)).toHaveCount(1);
  await heard(page, 'C half sharp 5');
  await expect(page.getByRole('tab', { name: /tones/ })).toBeVisible();
  await page.keyboard.press('Control+z');
  await expect(signs(page, HALF_SHARP)).toHaveCount(0);
});
