import { unzipSync } from 'fflate';
import { told } from './trace';
import { expect, test, type Download, type Page } from '@playwright/test';

// Audio export, one file per instrument and practice tracks (src/audio/stems.ts): really rendered, so
// this checks that the stems line up and add up to the mix. Runs on the built app, on desktop and a phone.

test.setTimeout(180_000);

let errors: string[] = [];
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized|\/sounds\/[\w-]+\/\d+\.mp3 due to access control checks/;

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !BROWSER_NOISE.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => {
    if (!BROWSER_NOISE.test(e.message)) errors.push(told(e));
  });
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  await menu(page, 'Open the example score');
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeGreaterThan(20);
});

test.afterEach(() => expect(errors).toEqual([]));

async function menu(page: Page, item: string) {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
  else await drawer.click();
  await page.getByRole('menuitem', { name: item }).click();
}

/** Open Export on Audio and choose what to make. */
async function audioExport(page: Page, make: string) {
  await menu(page, 'Export…');
  const dialog = page.getByRole('dialog', { name: 'Export' });
  await dialog.getByRole('group', { name: 'Format' }).getByText('Audio', { exact: true }).click();
  await dialog.getByRole('group', { name: 'What to make' }).getByText(make, { exact: true }).click();
  return dialog;
}

async function save(page: Page, start: () => Promise<void>): Promise<{ name: string; bytes: Uint8Array }> {
  const event = page.waitForEvent('download', { timeout: 170_000 });
  await start();
  const file: Download = await event;
  const chunks: Uint8Array[] = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk as Uint8Array);
  const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  chunks.reduce((at, c) => (bytes.set(c, at), at + c.length), 0);
  // Playwright's WebKit gives the name with underscores for spaces.
  return { name: file.suggestedFilename(), bytes };
}

/** The 16-bit samples of a WAV file. */
const samples = (wav: Uint8Array) => new Int16Array(wav.slice(44).buffer);

test('one file per instrument: the same length, and together the same as the mix', async ({ page }) => {
  let dialog = await audioExport(page, 'Whole mix');
  const mix = samples((await save(page, () => dialog.getByRole('button', { name: 'Export', exact: true }).click())).bytes);

  dialog = await audioExport(page, 'One file per instrument');
  await dialog.getByText('Click track', { exact: true }).click();
  // A recording in real time for every instrument would take far too long.
  await expect(dialog.getByRole('radio', { name: 'WebM (Opus)' })).toBeDisabled();
  const zip = await save(page, () => dialog.getByRole('button', { name: 'Export', exact: true }).click());
  await expect(page.getByRole('status')).toContainText('in a zip file');
  expect(zip.name).toMatch(/[ _]-[ _]Stems\.zip$/);

  const files = Object.entries(unzipSync(zip.bytes));
  expect(files.length).toBeGreaterThan(1);
  files.forEach(([name], i) => expect(name).toMatch(new RegExp(` - ${String(i + 1).padStart(2, '0')} .+\\.wav$`)));
  expect(files.at(-1)![0]).toMatch(/ Click\.wav$/);

  const sum = new Float64Array(mix.length);
  for (const [name, bytes] of files) {
    const stem = samples(bytes);
    expect(stem.length, name).toBe(mix.length);
    expect(stem.some((v) => Math.abs(v) > 300), `${name} is heard`).toBe(true);
    if (!name.endsWith('Click.wav')) stem.forEach((v, i) => (sum[i] += v));
  }
  let off = 0;
  let all = 0;
  mix.forEach((v, i) => {
    off += (sum[i] - v) ** 2;
    all += v ** 2;
  });
  // About -75 dB in Chromium, -80 in Firefox and WebKit. The compressor alone would leave about -29 dB.
  expect(10 * Math.log10(off / all)).toBeLessThan(-50);
});

test('a practice track without one part, counted in; and cancelling leaves nothing behind', async ({ page }) => {
  let dialog = await audioExport(page, 'Practice track');
  const part = dialog.getByLabel('Part to practise');
  const name = await part.locator('option').first().innerText();
  await part.selectOption({ label: name });
  await dialog.getByText('Count-in bar', { exact: true }).click();
  const track = await save(page, () => dialog.getByRole('button', { name: 'Export', exact: true }).click());
  expect(track.name).toMatch(/[ _]-[ _]without[ _].+\.wav$/);
  // The count-in is heard at once; the music comes a bar later.
  const pcm = samples(track.bytes);
  expect(pcm.subarray(0, 44100 / 2).some((v) => Math.abs(v) > 1000)).toBe(true);

  // The choices are remembered, and Cancel stops it part of the way.
  let saved = 0;
  page.on('download', () => saved++);
  dialog = await audioExport(page, 'One file per instrument');
  await dialog.getByText('MP3', { exact: true }).click();
  await dialog.getByRole('button', { name: 'Export', exact: true }).click();
  await expect(page.getByRole('status')).toContainText(/file for each instrument… \d+% \(/);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('status')).toContainText('Audio export cancelled.');
  await expect.poll(() => page.workers().filter((w) => /mp3/i.test(w.url())).length).toBe(0);
  expect(saved).toBe(0);
});
