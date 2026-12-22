import { expect, test, type Page } from '@playwright/test';
import { told, traceRejections, withTrace } from './trace';

// Share a score by link (src/io/shareLink.ts): the link carries the score in its fragment, so it
// opens in a browser that has never seen it. Runs on the built app, on desktop and on a phone.

let errors: string[] = [];
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized/;

function watchErrors(page: Page) {
  page.on('console', (m) => {
    if (m.type() === 'error' && !BROWSER_NOISE.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(told(e)));
}

const ready = (page: Page) => expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();

test.beforeEach(async ({ page }) => {
  errors = [];
  watchErrors(page);
  await traceRejections(page);
  // The clipboard: keep what is copied where the test can read it (browsers differ in what they let a test read).
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: (text: string) => ((window as unknown as { copied?: string }).copied = text, Promise.resolve()) },
    });
  });
  await page.goto('./');
  await ready(page);
});

test.afterEach(() => expect(withTrace(errors)).toEqual([]));

/** A menu item: in the menu bar on desktop, in the File drawer on a phone. */
async function menu(page: Page, item: string) {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
  else await drawer.click();
  await page.getByRole('menuitem', { name: item }).click();
}

const noteheads = (page: Page) => page.locator('.engraving .vf-notehead').count();
const drawsNotes = (page: Page) => expect.poll(() => noteheads(page)).toBeGreaterThan(20);

/** The number of noteheads once the score has finished drawing: a phone draws it system by system. */
async function settledNoteheads(page: Page): Promise<number> {
  let last = -1;
  await expect
    .poll(async () => {
      const now = await noteheads(page);
      const same = now === last && now > 20;
      last = now;
      return same;
    }, { intervals: [250] })
    .toBe(true);
  return last;
}

/** Copy the link of the open score, from File → Copy link…. */
async function copyLink(page: Page): Promise<string> {
  await menu(page, 'Copy link…');
  const dialog = page.getByRole('dialog', { name: 'Share' });
  await expect(dialog.getByText(/The link is [\d,]+ characters long\./)).toBeVisible();
  const shown = await dialog.getByRole('textbox', { name: 'Link to the score' }).inputValue();
  await dialog.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('status')).toContainText('Link copied');
  const copied = await page.evaluate(() => (window as unknown as { copied?: string }).copied);
  expect(copied).toBe(shown);
  return shown;
}

test('a copied link opens the score in a browser that has never seen it', async ({ page, browser }, testInfo) => {
  await menu(page, 'Open the example score');
  const drawn = await settledNoteheads(page);
  const link = await copyLink(page);
  expect(link).toMatch(/^http:\/\/localhost:\d+\/#score=1\.[A-Za-z0-9_-]+$/);
  expect(link.length).toBeLessThan(8000);

  // Another browser: no library, no storage.
  const { viewport, userAgent, deviceScaleFactor, isMobile, hasTouch } = testInfo.project.use;
  const context = await browser.newContext({ viewport, userAgent, deviceScaleFactor, isMobile, hasTouch });
  try {
    const other = await context.newPage();
    watchErrors(other);
    await traceRejections(other);
    await other.goto(link);
    await ready(other);
    await expect(other.getByRole('status')).toContainText('Opened “Ode to Joy” from a link');
    await expect.poll(() => noteheads(other)).toBe(drawn);
    // The score is off the address, so a reload opens the library's copy rather than another one.
    expect(new URL(other.url()).hash).toBe('');
    await other.reload();
    await ready(other);
    await expect.poll(() => noteheads(other)).toBe(drawn);
    await expect(other.getByText('from a link')).toHaveCount(0);
    await menu(other, 'Scores…');
    await expect(other.getByRole('dialog').getByText('Ode to Joy')).toHaveCount(1);
  } finally {
    await context.close();
  }
});

test('a link followed while the app is open opens beside the open score; a damaged one says so', async ({ page }) => {
  await menu(page, 'Open the example score');
  await drawsNotes(page);
  const link = await copyLink(page);
  const hash = new URL(link).hash;

  // Cut short, as an app might leave it.
  await page.evaluate((h) => (location.hash = h), hash.slice(0, hash.length - 40));
  await expect(page.getByRole('alert')).toContainText('damaged or was cut short');
  expect(new URL(page.url()).hash).toBe('');
  await drawsNotes(page);

  await page.evaluate((h) => (location.hash = h), hash);
  await expect(page.getByRole('status')).toContainText('from a link');
  expect(new URL(page.url()).hash).toBe('');
  await drawsNotes(page);
  // Both are in the library: the one that was open, and the copy from the link.
  await menu(page, 'Scores…');
  await expect(page.getByRole('dialog').getByText('Ode to Joy')).toHaveCount(2);
});

test('where the browser has a share sheet, Share link hands it the link', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: (d: ShareData) => ((window as unknown as { sharedUrl?: string }).sharedUrl = d.url, Promise.resolve()),
    });
  });
  await page.reload();
  await ready(page);
  await menu(page, 'Copy link…');
  const dialog = page.getByRole('dialog', { name: 'Share' });
  const shown = await dialog.getByRole('textbox', { name: 'Link to the score' }).inputValue();
  await dialog.getByRole('button', { name: 'Share link' }).click();
  await expect(dialog).toBeHidden();
  expect(await page.evaluate(() => (window as unknown as { sharedUrl?: string }).sharedUrl)).toBe(shown);
});
