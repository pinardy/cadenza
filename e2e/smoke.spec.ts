import { expect, test, type Download, type Page } from '@playwright/test';
import { told, traceRejections, withTrace } from './trace';

// Smoke tests of the built app in a real browser (`npm run build`, then `npm run e2e`).
// They run on desktop (Chromium; in CI also Firefox and WebKit) and on a phone (`isMobile`: iPhone 13 in
// Chromium), where menus are in the File drawer and there is no hardware keyboard or menu bar.

const KEYBOARD_ONLY = 'keyboard shortcuts and a mouse wheel: not how a phone is used';

let errors: string[] = [];
/**
 * Browser notices that aren't the app's errors: WebKit doesn't know the viewport's interactive-widget (a Chrome hint),
 * and reports a download of an instrument's sounds cut short by a reload as failing "access control checks"
 * (on the console, or as a page error).
 */
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized|\/sounds\/[\w-]+\/\d+\.mp3 due to access control checks/;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !BROWSER_NOISE.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => {
    if (!BROWSER_NOISE.test(e.message)) errors.push(told(e));
  });
  await traceRejections(page);
  // Catch file choosers from the start: turned on at the first waitForEvent, it can miss that chooser.
  page.on('filechooser', () => undefined);
  // Files are picked with <input type=file>, which Playwright can fill (it cannot fill the File System Access picker).
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showOpenFilePicker'));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
});

test.afterEach(() => expect(withTrace(errors)).toEqual([]));

/** Open a menu: on desktop (1280 × 720 with a mouse) the menu bar's, else (phone) the File drawer. */
async function openMenu(page: Page, name = 'File') {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  // Wait for whichever this layout has: right after a reload the app may not have rendered yet.
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name, exact: true }).click();
  else await drawer.click();
}

async function menu(page: Page, item: string, from = 'File') {
  await openMenu(page, from);
  await page.getByRole('menuitem', { name: item }).click();
}

/** A blank score shows a few rests; a piece shows many more noteheads. */
const drawsNotes = (page: Page) => expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeGreaterThan(20);

async function openFile(page: Page, open: () => Promise<void>, path: string, notice: string) {
  const chooser = page.waitForEvent('filechooser');
  await open();
  await (await chooser).setFiles(path);
  await expect(page.getByRole('status')).toContainText(notice, { timeout: 20_000 });
  await drawsNotes(page);
}

test('opens the example score, plays and pauses with Space, exports a PDF', async ({ page }) => {
  await menu(page, 'Open the example score');
  await drawsNotes(page);

  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();

  const download = page.waitForEvent('download');
  await menu(page, 'Export PDF');
  expect(await firstBytes(await download)).toBe('%PDF');
});

test('Export: what to export, then a format that it can make', async ({ page }) => {
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  await menu(page, 'Export…');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  const what = dialog.getByRole('group', { name: 'What to export' });
  const format = dialog.getByRole('group', { name: 'Format' });
  await expect(what.getByRole('radio', { name: 'Full score' })).toBeChecked();
  for (const name of ['PDF', 'MusicXML', 'MIDI', 'Audio', 'Images', 'Cadenza file']) await expect(format.getByRole('radio', { name: new RegExp(`^${name}`) })).toBeVisible();
  // Every part: a PDF, or a zip of files; the rest are of the full score.
  await what.getByText('All parts', { exact: true }).click();
  await expect(format.getByRole('radio')).toHaveCount(2);
  await expect(format.getByRole('radio', { name: /^PDF/ })).toBeChecked();
  await expect(format.getByRole('radio', { name: /^Zip of files/ })).toBeVisible();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  expect(await firstBytes(await download)).toBe('%PDF');
});

test('zooms with Ctrl + = / - / 0 and Ctrl + scroll wheel', async ({ page, isMobile, browserName }) => {
  test.skip(isMobile, KEYBOARD_ONLY);
  test.skip(browserName !== 'chromium', 'Ctrl + wheel may zoom the page itself in Firefox and WebKit');
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  // Desktop: zoom shows in the status bar (the toolbar leaves it out).
  const value = page.locator('.status-zoom-value');
  await page.keyboard.press('Control+Equal');
  await expect(value).toHaveText('110%');
  await page.keyboard.press('Control+Minus');
  await page.keyboard.press('Control+Minus');
  await expect(value).toHaveText('90%');
  await page.keyboard.press('Control+0');
  await expect(value).toHaveText('100%');
  // The page itself must not zoom: only the score does.
  const box = (await page.locator('.engraving').first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -300);
  await page.keyboard.up('Control');
  await expect(value).not.toHaveText('100%');
  expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(1);
  await drawsNotes(page);
});

test('zoomed in, the view stays put: Ctrl + = keeps the middle of the screen, and a pencil stroke does not scroll back to the selection', async ({ page, isMobile }) => {
  test.skip(isMobile, KEYBOARD_ONLY);
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  const desk = page.locator('.desk');
  /** The point of the score at the middle of the screen, in score units (the page's own viewBox). */
  const middle = () =>
    desk.evaluate((d) => {
      const s = d.querySelector('svg.page') as SVGSVGElement;
      const r = d.getBoundingClientRect();
      const p = s.getBoundingClientRect();
      return (r.top + r.height / 2 - p.top) / (p.width / s.viewBox.baseVal.width);
    });
  await page.keyboard.press('Control+Equal');
  await page.keyboard.press('Control+Equal');
  await expect(page.locator('.status-zoom-value')).toHaveText('120%');
  await desk.evaluate((d) => d.scrollTo(0, 500));
  const before = await middle();
  await page.keyboard.press('Control+Equal');
  await expect(page.locator('.status-zoom-value')).toHaveText('130%');
  expect(Math.abs((await middle()) - before)).toBeLessThan(10);

  await page.getByRole('button', { name: 'Pencil marks' }).first().click();
  const top = await desk.evaluate((d) => d.scrollTop);
  const box = (await desk.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 10, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('.pencil-layer [data-mark]')).toHaveCount(1);
  expect(await desk.evaluate((d) => d.scrollTop)).toBe(top);
});

test('runs a command from the command search (Ctrl + /)', async ({ page, isMobile }) => {
  test.skip(isMobile, KEYBOARD_ONLY);
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  await page.keyboard.press('Control+/');
  const search = page.getByRole('combobox', { name: 'Search commands' });
  await expect(search).toBeFocused();
  await search.fill('zoom in');
  await expect(page.getByRole('option', { name: /^Zoom in/ })).toHaveAttribute('aria-selected', 'true');
  await search.press('Enter');
  await expect(search).toBeHidden();
  await expect(page.locator('.status-zoom-value')).toHaveText('110%');
});

test('goes to a bar number or rehearsal mark with Ctrl + Alt + G', async ({ page, isMobile }) => {
  test.skip(isMobile, KEYBOARD_ONLY);
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  await page.keyboard.press('Control+Alt+KeyG');
  const field = page.getByRole('textbox', { name: 'Bar number or rehearsal mark' });
  await expect(field).toBeFocused();
  await field.fill('99');
  await field.press('Enter');
  await expect(page.getByRole('alert')).toContainText('There is no bar 99');
  await field.fill('b');
  await field.press('Enter');
  await expect(field).toBeHidden();
  await expect(page.locator('.sheet-inner')).toBeFocused();
  await expect(page.locator('#keypad-guide')).toContainText('Bar 13');
  await page.keyboard.press('Control+Alt+KeyG');
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(field).toBeHidden();
});

test('changes the time signature of the selected bar in Properties (desktop), and undoes it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the Properties panel is desktop only');
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  const heads = page.locator('.engraving .vf-notehead');
  const before = await heads.count();
  const note = (await page.locator('.engraving .vf-notehead').nth(2).boundingBox())!;
  await page.mouse.click(note.x + note.width / 2, note.y + note.height / 2);
  const props = page.getByRole('region', { name: 'Properties' });
  await expect(props.getByRole('heading', { name: 'Note' })).toBeVisible();
  await props.getByLabel('Time signature').selectOption('3/4');
  // In 3/4 from bar 1, the last beat of each 4/4 bar no longer fits: the score redraws with fewer notes.
  await expect.poll(() => heads.count()).toBeLessThan(before);
  await page.keyboard.press('Control+z');
  await expect.poll(() => heads.count()).toBe(before);
  await expect(props.getByLabel('Time signature')).toHaveValue('4/4');
});

test('sets the time signature from the menu bar in a small dialog (desktop), and undoes it', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the menu bar is desktop only');
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  const heads = page.locator('.engraving .vf-notehead');
  const before = await heads.count();
  await menu(page, 'Time signature…', 'Notations');
  const dialog = page.getByRole('dialog', { name: 'Time signature' });
  await expect(dialog).toContainText('From bar 1');
  await expect(dialog.getByLabel('Time signature')).toBeFocused();
  await dialog.getByLabel('Time signature').selectOption('3/4');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => heads.count()).toBeLessThan(before);
  await page.keyboard.press('Control+z');
  await expect.poll(() => heads.count()).toBe(before);
});

test('opens a menu with its access letter after F10, and Insert bars… adds several bars as one undo step (desktop)', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the menu bar is desktop only');
  const bar = page.getByRole('menubar');
  const status = page.locator('.status-bar');
  await expect(status).toContainText('Bar 1 ·');
  await page.keyboard.press('F10');
  await expect(bar.getByRole('menuitem', { name: 'File', exact: true })).toBeFocused();
  await expect(bar.locator('.menubar-access')).toHaveCount(10);
  await page.keyboard.press('o');
  await expect(page.getByRole('menu', { name: 'Notations' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Notations' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(bar.locator('.menubar-access')).toHaveCount(0);

  await menu(page, 'Insert bars…', 'Edit');
  const dialog = page.getByRole('dialog', { name: 'Insert bars' });
  await expect(dialog.getByLabel('Number of bars')).toBeFocused();
  await dialog.getByLabel('Number of bars').fill('3');
  await expect(dialog).toContainText('3 empty bars before bar 1');
  await dialog.getByRole('button', { name: 'OK' }).click();
  await expect(dialog).toBeHidden();
  // The selected note is now three bars further on.
  await expect(status).toContainText('Bar 4 ·');
  await page.keyboard.press('Control+z');
  await expect(status).toContainText('Bar 1 ·');
});

test('a submenu opened by pointing at its name stays open when the name is then clicked; clicks alone open and close it (desktop)', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a phone has no menu bar');
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Notes', exact: true }).click();
  const name = page.getByRole('menuitem', { name: 'Accidental', exact: true });
  await name.hover();
  await expect(name).toHaveAttribute('aria-expanded', 'true');
  await page.mouse.down();
  await page.mouse.up();
  await expect(name).toHaveAttribute('aria-expanded', 'true');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Quarter-tone keys' })).toBeVisible();
  await page.mouse.down();
  await page.mouse.up();
  await expect(name).toHaveAttribute('aria-expanded', 'false');
});

test('right-click on a note shows its menu, and an item runs (desktop); Shift + F10 and Esc', async ({ page, isMobile }) => {
  test.skip(isMobile, 'a right-click needs a mouse');
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  const note = (await page.locator('.engraving .vf-notehead').nth(2).boundingBox())!;
  await page.mouse.click(note.x + note.width / 2, note.y + note.height / 2, { button: 'right' });
  const ctx = page.getByRole('menu', { name: /^(Note|Chord)$/ });
  await expect(ctx.getByRole('menuitem', { name: /^Tie/ })).toBeVisible();
  await expect(ctx.getByRole('menuitem', { name: 'Properties' })).toBeVisible();
  await ctx.getByRole('menuitem', { name: /^Delete/ }).click();
  await expect(ctx).toBeHidden();
  // The note became a rest.
  await expect(page.locator('#keypad-guide')).toContainText('rest');
  // The keyboard opens it for the selection; Esc closes it and goes back to the score.
  await page.keyboard.press('Shift+F10');
  await expect(page.getByRole('menu', { name: 'Rest' }).getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'Rest' })).toBeHidden();
  await expect(page.locator('.sheet-inner')).toBeFocused();
});

test('re-inputs pitches over the example score by keyboard, keeping the rhythm (desktop)', async ({ page, isMobile }) => {
  test.skip(isMobile, KEYBOARD_ONLY);
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  const status = page.locator('.status-bar');
  const heads = page.locator('.engraving .vf-notehead');
  const before = await heads.count();
  await expect(status).toContainText('Bar 1, beat 1 · F♯5 quarter note');
  await page.keyboard.press('Control+Shift+KeyI');
  await expect(status).toContainText('Re-input pitches');
  await expect(page.locator('#keypad-guide')).toContainText('Re-input pitches');
  // Each letter replaces a note's pitch and moves on: A (nearest F♯5) then B.
  await page.keyboard.press('a');
  await page.keyboard.press('b');
  await expect(status).toContainText('Bar 1, beat 3 · G5 quarter note');
  await page.keyboard.press('Escape');
  await expect(status).not.toContainText('Re-input pitches');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toContainText('Bar 1, beat 2 · B5 quarter note');
  await page.keyboard.press('ArrowLeft');
  await expect(status).toContainText('Bar 1, beat 1 · A5 quarter note');
  // Same rhythm: as many notes as before. Each pitch is its own undo step.
  expect(await heads.count()).toBe(before);
  await page.keyboard.press('Control+z');
  await expect(status).toContainText('Bar 1, beat 2 · F♯5 quarter note');
});

test('opens PDF and MusicXML (Ctrl+O) files', async ({ page }) => {
  // PDF import loads pdf.js and its worker on demand.
  await openFile(page, () => menu(page, 'Open file…'), 'tests/fixtures/ms-piano.pdf', 'Opened');
  await openFile(page, () => page.keyboard.press('Control+o'), 'tests/fixtures/piano.musicxml', 'Opened piano.musicxml');
});

test('works offline after one visit', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', "Playwright's service worker and offline support is surest in Chromium");
  // The service worker takes over once it has cached the app.
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready) && !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  // The music fonts are font files, and PDF export fetches its own: all cached.
  expect(await page.evaluate(() => document.fonts.check('30px Bravura') && document.fonts.check('bold 12px Academico'))).toBe(true);
  const download = page.waitForEvent('download');
  await menu(page, 'Export PDF');
  expect(await firstBytes(await download)).toBe('%PDF');
  // What loads on demand must be cached too: pdf.js and its .mjs worker, and the MusicXML worker.
  await openFile(page, () => menu(page, 'Open file…'), 'tests/fixtures/ms-piano.pdf', 'Opened');
  await openFile(page, () => menu(page, 'Open file…'), 'tests/fixtures/piano.musicxml', 'Opened piano.musicxml');
});

test('desktop: the keypad is docked beside the score page, under a status bar', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the desktop layout');
  const keypad = (await page.getByRole('region', { name: 'Keypad' }).boundingBox())!;
  const paper = (await page.locator('.paper').boundingBox())!;
  expect(keypad.x).toBeGreaterThanOrEqual(paper.x + paper.width);
  await expect(page.locator('.status-bar')).toContainText('Bar 1');
  await page.getByRole('button', { name: 'Hide the keypad panel' }).click();
  await expect(page.getByRole('region', { name: 'Keypad' })).toBeHidden();
  await page.getByRole('button', { name: 'Show the keypad panel' }).click();
  await expect(page.getByRole('region', { name: 'Keypad' })).toBeVisible();
});

test('desktop: the split between the keypad and Properties drags, folds and is remembered', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the desktop layout');
  const split = page.getByRole('separator', { name: 'Keypad height' });
  const props = page.getByRole('region', { name: 'Properties' });
  const before = Number(await split.getAttribute('aria-valuenow'));
  const box = (await split.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2, box.y - 120, { steps: 4 });
  await page.mouse.up();
  const dragged = Number(await split.getAttribute('aria-valuenow'));
  expect(dragged).toBeLessThan(before - 100);
  // The keys: an arrow moves the split (and not the score's selection).
  await split.focus();
  await page.keyboard.press('ArrowDown');
  await expect(split).toHaveAttribute('aria-valuenow', String(dragged + 16));
  // Folded, Properties has the panel; both choices survive a reload.
  const propsTop = (await props.boundingBox())!.y;
  await page.getByRole('button', { name: 'Fold the keypad' }).click();
  await expect(page.getByRole('region', { name: 'Keypad' })).toBeHidden();
  expect((await props.boundingBox())!.y).toBeLessThan(propsTop - 100);
  await page.reload();
  await expect(page.getByRole('region', { name: 'Keypad' })).toBeHidden();
  await page.getByRole('button', { name: 'Keypad', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Keypad' })).toBeVisible();
  await expect(split).toHaveAttribute('aria-valuenow', String(dragged + 16));
});

test('phone: Export stays in view, and the first-run hint shows above the keypad', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the phone layout');
  const keypad = (await page.getByRole('region', { name: 'Keypad' }).boundingBox())!;
  const example = (await page.getByRole('button', { name: 'open the example score' }).boundingBox())!;
  expect(example.y + example.height).toBeLessThanOrEqual(keypad.y);
  await menu(page, 'Export…');
  await expect(page.getByRole('dialog', { name: 'Export' }).getByRole('button', { name: 'Export', exact: true })).toBeInViewport({ ratio: 1 });
});

test('Score setup: a long list of instruments opens the actions of one at a time', async ({ page, isMobile }) => {
  await menu(page, 'New score…');
  await page.getByText('Wind quintet').click();
  await page.getByRole('button', { name: 'Create score' }).click();
  if (isMobile) await menu(page, 'Score setup…');
  else await page.getByRole('button', { name: 'Setup' }).click();
  const setup = page.getByRole('dialog', { name: 'Score setup' });
  await expect(setup.getByRole('button', { name: 'Mute Oboe' })).toHaveCount(0);
  await setup.getByRole('button', { name: 'Actions for Oboe' }).click();
  await setup.getByRole('button', { name: 'Mute Oboe' }).click();
  // Moved up, it keeps its actions open; folded, its button says it is muted.
  await setup.getByRole('button', { name: 'Move Oboe up' }).click();
  await expect(setup.getByRole('textbox', { name: 'Instrument name' }).first()).toHaveValue('Oboe');
  await setup.getByRole('button', { name: 'Actions for Oboe (muted)' }).click();
  await expect(setup.getByRole('button', { name: 'Mute Oboe' })).toHaveCount(0);
});

test('desktop status bar: zooms with the slider, goes to a page and switches the view', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the status bar is desktop only');
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  const bar = page.locator('.status-bar');

  await bar.getByRole('slider', { name: 'Zoom' }).fill('150');
  const value = bar.getByRole('button', { name: /zoom: back to 100%/ });
  await expect(value).toHaveText('150%');
  await value.click();
  await expect(value).toHaveText('100%');

  // A page break after the first bar makes two pages. Go to page 2: the item follows the page in view.
  await menu(page, 'Page break', 'Layout');
  await bar.getByRole('button', { name: 'Page 1 of 2' }).click();
  const field = bar.getByRole('spinbutton', { name: 'Go to page' });
  await expect(field).toBeFocused();
  await field.fill('2');
  await field.press('Enter');
  await expect(bar.getByRole('button', { name: 'Page 2 of 2' })).toBeVisible();
  await expect(page.locator('svg.page').last()).toBeInViewport();

  // The view menu, by keyboard and by mouse: continuous view has no pages, a part names itself.
  const view = bar.getByRole('button', { name: /^View: Full score/ });
  await view.press('ArrowDown');
  await expect(bar.getByRole('menuitemradio', { name: 'Page view' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(bar.getByRole('button', { name: /^Page \d+ of/ })).toBeHidden();
  await expect(view).toBeFocused();
  await view.click();
  await bar.getByRole('menuitemradio', { name: / part$/ }).first().click();
  await expect(bar.getByRole('button', { name: /^View: (?!Full score).+, continuous view$/ })).toBeVisible();
});

test('phone: the keypad is docked at the bottom, writes a note from the piano keys, and the File drawer opens', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the phone layout');
  const keypad = page.getByRole('region', { name: 'Keypad' });
  const box = (await keypad.boundingBox())!;
  const screen = page.viewportSize()!;
  expect(box.y + box.height).toBeGreaterThanOrEqual(screen.height - 2);
  expect(box.width).toBeGreaterThanOrEqual(screen.width - 2);
  await expect(page.getByRole('menubar')).toBeHidden();

  const heads = page.locator('.engraving .vf-notehead');
  const before = await heads.count();
  await keypad.getByRole('button', { name: 'Piano keys' }).click();
  await page.getByRole('button', { name: 'C5', exact: true }).click();
  await expect.poll(() => heads.count()).toBeGreaterThan(before);
  await expect(page.getByText('to write your first note')).toBeHidden();

  await page.getByRole('button', { name: 'File menu' }).click();
  await expect(page.getByRole('menu', { name: 'File' }).getByRole('menuitem', { name: 'Export PDF' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu', { name: 'File' })).toBeHidden();
});

test('has no serious accessibility problems (axe) on the start page, light and dark, with the File menu open and in voice 2', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.getByText('to write your first note')).toBeVisible();
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' });
  expect(await axeProblems(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await axeProblems(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: 'light' });
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  await openMenu(page);
  expect(await axeProblems(page)).toEqual([]);
  // Voice colours: the voice key in voice 2's colour, light and dark.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^V1, voice 1:/ }).click();
  await expect(page.getByRole('button', { name: /^V2, voice 2:/ })).toBeVisible();
  expect(await axeProblems(page)).toEqual([]);
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await axeProblems(page)).toEqual([]);
});

/** Serious or critical axe findings on the page as it is (axe is already loaded). */
async function axeProblems(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const { axe } = window as unknown as { axe: typeof import('axe-core') };
    return (await axe.run()).violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.nodes[0].target}`);
  });
}

/** The first four bytes of a download, as text. */
async function firstBytes(download: Download): Promise<string> {
  for await (const chunk of await download.createReadStream()) return new TextDecoder().decode((chunk as Uint8Array).subarray(0, 4));
  return '';
}

test('a picture dropped on the window is not opened: the notice says how to turn a scan into a score', async ({ page }) => {
  // Another notice (such as "ready to work offline") can replace this one: drop again until it shows whole.
  await expect(async () => {
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'scan.png', { type: 'image/png' }));
      window.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    });
    await expect(page.getByRole('alert')).toContainText(
      /scan\.png: a picture cannot be opened as a score\..*Audiveris is free/s,
      { timeout: 1500 },
    );
  }).toPass();
});

test('Share… hands a PDF to the share sheet, and downloads a MIDI file the browser cannot share', async ({ page }) => {
  // A browser that shares PDFs only (as Chrome turns down MIDI); Playwright's browsers share no files.
  await page.addInitScript(() => {
    const shared: string[] = [];
    Object.assign(window, { shared });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d: ShareData) => !!d.files?.every((f) => f.type === 'application/pdf') });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (d: ShareData) => {
        shared.push(...(d.files ?? []).map((f) => f.name));
        return Promise.resolve();
      },
    });
  });
  await page.reload();
  await menu(page, 'Open the example score');
  await drawsNotes(page);

  await menu(page, 'Share…');
  const dialog = page.getByRole('dialog', { name: 'Share' });
  // Enabled once the PDF is made.
  await dialog.getByRole('button', { name: 'Share', exact: true }).click({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { shared: string[] }).shared)).toEqual(['Ode to Joy.pdf']);

  await menu(page, 'Share…');
  await dialog.getByText('MIDI', { exact: true }).click();
  const download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Download' }).click();
  // WebKit turns spaces in a download's name into underscores.
  expect((await download).suggestedFilename()).toMatch(/^Ode[ _]to[ _]Joy\.mid$/);
  await expect(page.getByRole('status')).toContainText('cannot share MIDI files');
});

/** A downloaded PDF as text: jsPDF writes the page objects and font names uncompressed. */
async function pdfText(download: Download): Promise<string> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of await download.createReadStream()) chunks.push(chunk as Uint8Array);
  const decoder = new TextDecoder('latin1');
  return chunks.map((c) => decoder.decode(c, { stream: true })).join('');
}

/** The size in points of every page of a PDF. */
const pdfPageSizes = (pdf: string) => [...pdf.matchAll(/\/Type \/Page\b(?!s)[^>]*?\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Math.round(Number(m[1])), Math.round(Number(m[2]))]);

test('exports a PDF as a booklet and two-up: two pages on each landscape sheet', async ({ page, isMobile }) => {
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  // Five pages: a page break after each of bars 1 to 4. (A phone has no Layout menu: its one page.)
  const pages = isMobile ? 1 : 5;
  if (!isMobile) {
    await menu(page, 'Page break', 'Layout');
    for (const bar of ['2', '3', '4']) {
      await menu(page, 'Go to bar…', 'Edit');
      const go = page.getByRole('dialog', { name: 'Go to bar' });
      await go.getByRole('textbox').fill(bar);
      await go.getByRole('button', { name: 'Go', exact: true }).click();
      await expect(go).toBeHidden();
      await menu(page, 'Page break', 'Layout');
    }
    await expect(page.locator('svg.page')).toHaveCount(5);
  }

  await menu(page, 'Export…');
  let dialog = page.getByRole('dialog', { name: 'Export' });
  let layout = dialog.getByRole('group', { name: 'Page layout' });
  await expect(layout.getByRole('radio', { name: 'One page per sheet' })).toBeChecked();
  await expect(dialog.getByRole('group', { name: 'Sheet size' })).toHaveCount(0);
  // A booklet goes on the score's own paper unless another is chosen.
  await layout.getByText('Booklet', { exact: true }).click();
  await expect(dialog.getByRole('group', { name: 'Sheet size' }).getByRole('radio', { name: 'Fit to the same paper size (A4)' })).toBeChecked();
  await expect(dialog.getByText('Print double-sided, flip on the short edge, then fold.')).toBeVisible();
  let download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  let pdf = await pdfText(await download);
  expect(pdf.startsWith('%PDF')).toBe(true);
  // Five pages pad to eight: two sheets, four sides of A4 turned on its side (842 × 595 pt). One page: one sheet.
  expect(pdfPageSizes(pdf)).toEqual(Array(Math.ceil(pages / 4) * 2).fill([842, 595]));
  expect(pdf).toContain('/BaseFont /CadenzaPDFMusic');

  // The choice is kept; two pages side by side stay full size, on A3 (1191 × 842 pt).
  await menu(page, 'Export…');
  dialog = page.getByRole('dialog', { name: 'Export' });
  layout = dialog.getByRole('group', { name: 'Page layout' });
  await expect(layout.getByRole('radio', { name: 'Booklet' })).toBeChecked();
  await layout.getByText('2-up', { exact: true }).click();
  await expect(dialog.getByRole('group', { name: 'Sheet size' }).getByRole('radio', { name: 'Twice the page (A3)' })).toBeChecked();
  download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  pdf = await pdfText(await download);
  expect(pdfPageSizes(pdf)).toEqual(Array(Math.ceil(pages / 2)).fill([1191, 842]));

  // One page per sheet is as before: upright A4 pages.
  await menu(page, 'Export…');
  dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('group', { name: 'Page layout' }).getByText('One page per sheet', { exact: true }).click();
  download = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  expect(pdfPageSizes(await pdfText(await download))).toEqual(Array(pages).fill([595, 842]));
});

/** The score has a selection and takes notes: wait for it before typing (WebKit can be a moment later than the Play button). */
const readyToType = (page: Page) => expect(page.locator('.status-bar')).toContainText(/Bar \d/);

test('writes 64th notes: the key left of 1 on a keyboard, the 32nd key pressed twice on the keypad', async ({ page, isMobile }) => {
  const heads = page.locator('.engraving .vf-notehead');
  const before = await heads.count();
  if (isMobile) {
    const pad = page.getByRole('region', { name: 'Keypad' });
    const key = pad.getByRole('button', { name: /^(32nd|64th) note/ });
    await key.click();
    await expect(key).toHaveAccessibleName(/^32nd note: press again for a 64th note/);
    await key.click();
    await expect(key).toHaveAccessibleName(/^64th note/);
    await expect(key).toHaveAttribute('aria-pressed', 'true');
    await pad.getByRole('button', { name: 'Piano keys' }).click();
    for (const note of ['C5', 'D5', 'E5', 'F5']) await page.getByRole('button', { name: note, exact: true }).click();
  } else {
    await readyToType(page);
    await page.keyboard.press('Backquote');
    for (const letter of 'cdef') await page.keyboard.press(letter);
  }
  // Four 64ths under one beam (four beams deep), and the rest of the beat filled with rests from a 16th up.
  await expect(page.locator('.engraving .vf-beam')).toHaveCount(1);
  await expect.poll(() => heads.count()).toBeGreaterThanOrEqual(before + 4);
  if (!isMobile) {
    await page.keyboard.press('ArrowLeft');
    await expect(page.locator('.status-bar')).toContainText('64th note');
    // A 64th takes no dot: the dot would be a 128th.
    await page.keyboard.press('.');
    await expect(page.getByRole('status')).toContainText('A 64th note cannot be dotted');
    // 1 is still the 32nd note.
    await page.keyboard.press('1');
    await expect(page.locator('.status-bar')).toContainText('32nd note');
  }
});

test('autosave: a note typed just before a reload is still there, with the score library and without it', async ({ page, isMobile }) => {
  test.skip(isMobile, KEYBOARD_ONLY);
  /** The notes on the page, by where their heads are. */
  const notes = () => page.locator('.engraving .vf-notehead').evaluateAll((heads) => heads.map((h) => Math.round(h.getBoundingClientRect().y)).join(' '));
  const typeAndReload = async (key: string) => {
    await readyToType(page);
    const before = await notes();
    await page.keyboard.press(key);
    await expect.poll(notes).not.toBe(before);
    const typed = await notes();
    // Sooner than the autosave's pause: leaving the page saves.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
    await expect.poll(notes).toBe(typed);
  };
  await typeAndReload('c');
  // No IndexedDB (some private windows): the score is kept in localStorage alone.
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { configurable: true, get: () => undefined }));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  await typeAndReload('g');
});
