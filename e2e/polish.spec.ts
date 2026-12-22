import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// Small things that make the app easier to use, in the built app (`npm run build`, then `npm run e2e`):
// Play along's Start button and first choice, the first-note hint on a phone, What's new, and Score
// setup on the narrowest phones.

let errors: string[] = [];
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized|\/sounds\/[^ ]*\.mp3 due to access control checks/;

test.beforeEach(({ page }) => {
  errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !BROWSER_NOISE.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => {
    if (!BROWSER_NOISE.test(e.message)) errors.push(told(e));
  });
});

test.afterEach(() => expect(errors).toEqual([]));

async function start(page: Page) {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
}

test('Play along starts on the on-screen keys, with Start in view', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'open the example score' }).click();
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeGreaterThan(20);
  await page.getByRole('button', { name: /^Practice/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Practice' });
  await sheet.locator('summary', { hasText: 'Play along' }).click();
  await expect(sheet.getByRole('radio', { name: 'On-screen keys' })).toBeChecked();
  // Without scrolling: the button stays at the bottom of the sheet.
  await expect(sheet.getByRole('button', { name: 'Start' })).toBeInViewport({ ratio: 1 });
  await sheet.getByRole('button', { name: 'Start' }).click();
  await expect(page.getByRole('region', { name: 'Play along' })).toContainText('Play F♯5');
});

test('phone: the first-note hint points at the Piano key, and Record says tap', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the phone layout');
  await start(page);
  await expect(page.getByText('below for piano keys, then tap a key to write your first note')).toBeVisible();
  const piano = page.getByRole('region', { name: 'Keypad' }).getByRole('button', { name: 'Piano keys' });
  await expect(piano).toHaveCSS('outline-style', 'solid');
  await piano.click();
  await expect(page.getByText('Tap a piano key to write your first note.')).toBeVisible();
  await expect(piano).toHaveCSS('outline-style', 'none');

  // Nothing selected: Record asks for a bar, in the words of a touch screen.
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Record from the selected bar' }).click();
  await expect(page.locator('.notice')).toContainText('Select a bar to record into first: tap a note or rest on the staff.');
});

test("What's new lists recent features and opens them", async ({ page }) => {
  await start(page);
  // A first visit is told nothing.
  await expect(page.locator('.notice')).toHaveCount(0);
  const bar = page.getByRole('menubar');
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'Help', exact: true }).click();
  else await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: 'What’s new…' }).click();
  const news = page.getByRole('dialog', { name: 'What’s new' });
  await expect(news.getByRole('heading', { name: 'Play along' })).toBeVisible();
  await news.getByRole('button', { name: 'Open Title page' }).click();
  await expect(news).toBeHidden();
  await expect(page.getByRole('dialog', { name: 'Title page' })).toBeVisible();
});

test('someone who used the app before is told about new features once', async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) localStorage.setItem('cadenza:prefs:v1', '{}');
    sessionStorage.setItem('seeded', '1');
  });
  await start(page);
  const notice = page.locator('.notice');
  await expect(notice).toContainText('Cadenza has new features since your last visit.');
  await notice.getByRole('button', { name: 'See what’s new' }).click();
  await expect(page.getByRole('dialog', { name: 'What’s new' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  await expect(page.getByText('to write your first note')).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('Score setup fits a 320-pixel phone without scrolling sideways', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the phone layout');
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page);
  await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: 'Score setup…' }).click();
  const setup = page.getByRole('dialog', { name: 'Score setup' });
  await expect(setup).toBeVisible();
  const closed = setup.locator('details:not([open]) > summary');
  while (await closed.count()) await closed.first().click();
  expect(await setup.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
});

test('menu commands have a picture in front of their name', async ({ page }) => {
  await start(page);
  const bar = page.getByRole('menubar');
  if (await bar.isVisible()) {
    await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
    const items = page.locator('.menubar-menu .menubar-item');
    await expect(items.first()).toBeVisible();
    // Every command in the File menu has one, and the name is still read out alone.
    expect(await items.count()).toBe(await page.locator('.menubar-menu .menubar-item .menubar-icon > *').count());
    await expect(page.getByRole('menuitem', { name: 'New score…', exact: true })).toBeVisible();
  } else {
    await page.getByRole('button', { name: 'File menu' }).click();
    const save = page.getByRole('menuitem', { name: 'Export…', exact: true });
    await expect(save.locator('.menu-item-icon svg')).toBeVisible();
  }
});

test('a greyed-out command says why, and a removal offers Undo', async ({ page }) => {
  await start(page);
  await page.getByRole('button', { name: 'open the example score' }).click();
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeGreaterThan(20);
  const bar = page.getByRole('menubar');
  test.skip(!(await bar.isVisible()), 'the menu bar and status bar are on the desktop layout');
  // Nothing has been done yet: Undo is greyed out, and the status bar says why while it has the focus.
  await bar.getByRole('menuitem', { name: 'Edit', exact: true }).click();
  const undo = page.locator(".menubar-menu [data-action='undo']");
  await undo.focus();
  await expect(page.locator('.status-hint')).toHaveText('Nothing to undo.');
  // A click says it too, for a hand that has no hover.
  await undo.click({ force: true });
  await expect(page.getByRole('status').filter({ hasText: 'Nothing to undo.' })).toBeVisible();

  const heads = await page.locator('.engraving .vf-notehead').count();
  await page.locator(".menubar-menu [data-action='edit.deleteBar']").click();
  const notice = page.getByRole('status').filter({ hasText: 'Bar 1 deleted.' });
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeLessThan(heads);
  await notice.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBe(heads);
  await expect(notice).toBeHidden();
});

test('command search shows the menus’ pictures', async ({ page }) => {
  await start(page);
  test.skip(!(await page.getByRole('menubar').isVisible()), 'command search is on the desktop layout');
  await page.keyboard.press('Control+/');
  await page.locator('.palette-input').fill('export');
  await expect(page.getByRole('option', { name: /^Export…/ }).locator('.palette-icon svg')).toBeVisible();
});

test('Score setup can be searched, and its sections and buttons have pictures', async ({ page }) => {
  await start(page);
  if (await page.getByRole('menubar').isVisible()) await page.getByRole('button', { name: 'Score setup' }).click();
  else {
    await page.getByRole('button', { name: 'File menu' }).click();
    await page.getByRole('menuitem', { name: 'Score setup…' }).click();
  }
  const setup = page.getByRole('dialog', { name: 'Score setup' });
  await expect(setup.locator('.setup-summary-icon svg').first()).toBeVisible();
  await expect(setup.getByRole('button', { name: 'Add instrument' }).locator('svg')).toBeVisible();

  const search = setup.getByRole('searchbox', { name: 'Search setup' });
  await search.fill('capo');
  await expect(setup.locator('.setup-section:not([hidden]) > summary h3')).toHaveText(['Guitar and chord charts']);
  await search.fill('qqzz');
  await expect(setup.getByText('No setting matches “qqzz”.')).toBeVisible();
  await search.fill('');
  await expect(setup.locator('.setup-section:not([hidden]) > summary h3').first()).toHaveText('Instruments');
});
