import { expect, test, type Download, type Page } from '@playwright/test';

// Smoke tests of the built app in a real browser (`npm run build`, then `npm run e2e`).

let errors: string[] = [];

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  // Catch file choosers from the start: turned on at the first waitForEvent, it can miss that chooser.
  page.on('filechooser', () => undefined);
  // Files are picked with <input type=file>, which Playwright can fill (it cannot fill the File System Access picker).
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showOpenFilePicker'));
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
});

test.afterEach(() => expect(errors).toEqual([]));

async function menu(page: Page, item: string) {
  await page.getByRole('button', { name: 'File menu' }).click();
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

test('opens PDF and MusicXML (Ctrl+O) files', async ({ page }) => {
  // PDF import loads pdf.js and its worker on demand.
  await openFile(page, () => menu(page, 'Open file…'), 'tests/fixtures/ms-piano.pdf', 'Opened');
  await openFile(page, () => page.keyboard.press('Control+o'), 'tests/fixtures/piano.musicxml', 'Opened piano.musicxml');
});

test('works offline after one visit', async ({ page, context }) => {
  // The service worker takes over once it has cached the app.
  await page.waitForFunction(async () => !!(await navigator.serviceWorker.ready) && !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  // What loads on demand must be cached too: pdf.js and its .mjs worker.
  await openFile(page, () => menu(page, 'Open file…'), 'tests/fixtures/ms-piano.pdf', 'Opened');
});

/** The first four bytes of a download, as text. */
async function firstBytes(download: Download): Promise<string> {
  for await (const chunk of await download.createReadStream()) return new TextDecoder().decode((chunk as Uint8Array).subarray(0, 4));
  return '';
}
