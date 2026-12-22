import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// Bar repeat signs (%): made from the menu on a computer and from Score setup on a phone, drawn in place
// of the bar's rest, following the bar they repeat, and written out as notes.

// No @types/node here (see playwright.config.ts).
declare const Buffer: { from(text: string): never };

/** One bar of four quarter notes, then three empty bars. */
const TUNE = `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
${['A', 'B', 'C', 'D'].map((s) => `<note><pitch><step>${s}</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>`).join('')}</measure>
${[2, 3, 4].map((n) => `<measure number="${n}"><note><rest measure="yes"/><duration>4</duration></note></measure>`).join('')}
</part></score-partwise>`;

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('pageerror', (e) => errors.push(told(e)));
  page.on('filechooser', () => undefined);
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showOpenFilePicker'));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  if (await page.getByRole('menubar').isVisible()) await page.getByRole('menubar').getByRole('menuitem', { name: 'File', exact: true }).click();
  else await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: /^Open…|^Open file/ }).first().click();
  await (await chooser).setFiles({ name: 'tune.musicxml', mimeType: 'application/xml', buffer: Buffer.from(TUNE) });
  await expect(noteheads(page)).toHaveCount(4);
});

test.afterEach(() => expect(errors).toEqual([]));

const noteheads = (page: Page) => page.locator('.engraving .vf-notehead').filter({ hasText: '\uE0A4' });
const rests = (page: Page) => page.locator('.engraving .vf-notehead').filter({ hasText: '\uE4E3' });
const signs = (page: Page) => page.locator('.engraving .vf-bar-repeat');

/** Click or tap in the middle of something drawn in the score (the page itself takes the pointer). */
async function pick(page: Page, what: ReturnType<Page['locator']>) {
  await what.scrollIntoViewIfNeeded();
  const box = (await what.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  if (test.info().project.name === 'phone') await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

test('repeats the bar before from the menu, follows it, and is written out', async ({ page }) => {
  test.skip(test.info().project.name === 'phone', 'the menu bar and shortcuts: a phone has Score setup, below');
  const status = page.locator('.status-bar');
  await pick(page, rests(page).first());
  const choose = async (name: string) => {
    await page.getByRole('menubar').getByRole('menuitem', { name: 'Notes', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Bar repeats' }).click();
    await page.getByRole('menuitem', { name }).click();
  };
  await choose('One-bar repeat (%)');
  await expect(signs(page)).toHaveCount(1);
  await expect(status).toContainText('Bar 2 · Repeat of bar 1 · Violin');

  // The shortcut, on the next bar; then a note typed into bar 1 changes nothing but bar 1 on the page.
  await page.keyboard.press('Control+ArrowRight');
  await page.keyboard.press('Alt+5');
  await expect(signs(page)).toHaveCount(2);
  await pick(page, noteheads(page).first());
  await page.keyboard.press('g');
  await expect(signs(page)).toHaveCount(2);
  await expect(noteheads(page)).toHaveCount(4);

  await pick(page, signs(page).last());
  await expect(status).toContainText('Bar 3 · Repeat of bar 1 · Violin');
  await choose('Write out the repeats');
  await expect(signs(page)).toHaveCount(1);
  await expect(noteheads(page)).toHaveCount(8);

  // A note typed into a sign takes its place.
  await pick(page, signs(page).first());
  await page.keyboard.press('c');
  await expect(signs(page)).toHaveCount(0);
  await expect(noteheads(page)).toHaveCount(9);
});

test('is set in the bar settings', async ({ page }) => {
  await pick(page, rests(page).first());
  if (test.info().project.name === 'phone') {
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: 'Score setup…' }).click();
    await page.getByRole('heading', { name: 'Key and time' }).click();
  }
  const field = page.getByRole('combobox', { name: /^Repeat sign/ });
  await field.selectOption({ label: 'One bar (%)' });
  await expect(signs(page)).toHaveCount(1);
  await expect(page.getByText('Repeat of bar 1.').first()).toBeVisible();
  await field.selectOption({ label: 'None' });
  await expect(signs(page)).toHaveCount(0);
  await field.selectOption({ label: 'One bar (%)' });
  await page.getByRole('button', { name: 'Write out the notes' }).click();
  await expect(noteheads(page)).toHaveCount(8);
});
