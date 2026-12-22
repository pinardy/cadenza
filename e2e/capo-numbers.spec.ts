import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// Capo and number charts in the built app: the settings in Score setup, what the score then shows, and
// typing a chord as a number. On a phone the setup opens from the File drawer.

const TUNE = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0"><work><work-title>Harbour Road</work-title></work>
<part-list><score-part id="P1"><part-name>Soprano</part-name></score-part></part-list><part id="P1">${[
  ['B', -1, '', 'major'],
  ['E', -1, '', 'major'],
  ['F', 0, '7', 'dominant'],
  ['G', 0, 'm', 'minor'],
]
  .map(
    ([step, alter, text, kind], m) => `<measure number="${m + 1}">${
      m ? '' : '<attributes><divisions>1</divisions><key><fifths>-2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>'
    }<harmony><root><root-step>${step}</root-step>${alter ? `<root-alter>${alter}</root-alter>` : ''}</root><kind text="${text}">${kind}</kind></harmony>
<note><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note></measure>`,
  )
  .join('')}</part></score-partwise>`;

// No @types/node here (see playwright.config.ts).
declare const Buffer: { from(text: string): never };

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(told(e)));
  page.on('filechooser', () => undefined);
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showOpenFilePicker'));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await fileMenu(page);
  await page.getByRole('menuitem', { name: /^Open(…| file…)/ }).click();
  await (await chooser).setFiles({ name: 'harbour-road.musicxml', mimeType: 'application/vnd.recordare.musicxml+xml', buffer: Buffer.from(TUNE) });
  await expect(page.getByRole('status').filter({ hasText: 'harbour-road.musicxml' })).toBeVisible({ timeout: 20_000 });
});

test.afterEach(() => expect(errors).toEqual([]));

async function fileMenu(page: Page) {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
  else await drawer.click();
}

/** Score setup, at Guitar and chord charts: View → Chord symbols → Capo… on a computer, by hand on a phone. */
async function openChordSettings(page: Page) {
  const bar = page.getByRole('menubar');
  if (await bar.isVisible()) {
    await bar.getByRole('menuitem', { name: 'View', exact: true }).click();
    // By key: hovering already opens a submenu, and a click right after would close it.
    await page.getByRole('menuitem', { name: 'Chord symbols' }).press('ArrowRight');
    await page.getByRole('menuitem', { name: 'Capo…' }).click();
  } else {
    await fileMenu(page);
    await page.getByRole('menuitem', { name: 'Score setup…' }).click();
    await page.getByText('Guitar and chord charts').click();
  }
  await expect(page.getByLabel('Show chords as')).toBeVisible();
}

const words = (page: Page) => page.locator('.engraving svg text').allTextContents().then((all) => all.join(' '));

test('suggests a capo and shows the shapes, with the sounding chord too when asked', async ({ page }) => {
  await openChordSettings(page);
  await expect(page.getByText('Easiest with capo 3: G, C, D7 and Em.')).toBeVisible();
  await page.getByRole('button', { name: 'Use capo 3' }).click();
  await expect(page.getByRole('combobox', { name: 'Capo', exact: true })).toHaveValue('3');
  await expect.poll(() => words(page)).toContain('Capo 3');
  await expect.poll(() => words(page)).toMatch(/Capo 3.*G.*C.*D.*Em|G.*C.*D.*Em.*Capo 3/);
  await page.getByLabel('With the capo, print').selectOption('both');
  await expect.poll(() => words(page)).toMatch(/\(G|\( G|\( *G/);
  await page.keyboard.press('Escape');
  // Undo takes the settings away one by one.
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(() => words(page)).not.toContain('Capo');
});

test('shows chords as numbers, and takes a number typed for a chord', async ({ page, isMobile }) => {
  await openChordSettings(page);
  await page.getByLabel('Show chords as').selectOption('numbers');
  await page.keyboard.press('Escape');
  await expect.poll(() => words(page)).toMatch(/\b1\b.*\b4\b.*\b5\b.*\b6m\b/);
  if (isMobile) {
    await page.getByRole('tab', { name: 'Text' }).click();
    await page.getByRole('button', { name: /^Chords:/ }).click();
  } else {
    await page.locator('.sheet-inner').focus();
    await page.keyboard.press('Control+k');
  }
  const box = page.getByLabel('Chord symbol', { exact: true }).and(page.locator('input'));
  await expect(box).toHaveValue('Bb');
  await expect(page.getByText('Real chord. Shows as 1')).toBeVisible();
  await box.fill('2m7');
  await expect(page.getByText('Number for Cm7')).toBeVisible();
  await box.press('Enter');
  await expect.poll(() => words(page)).toMatch(/\b2m\b/);
});
