import { devices, expect, test } from '@playwright/test';

// An iPad held sideways: the keypad is docked in the side panel, under the touch top bar.
const { defaultBrowserType: _browser, ...ipad } = devices['iPad Pro 11 landscape'];
test.use(ipad);
// Chromium only: the finger drag uses DevTools touch events, and Firefox can't emulate a mobile device.
// eslint-disable-next-line no-empty-pattern -- Playwright needs the fixtures argument to reach testInfo
test.beforeEach(({}, info) => test.skip(info.project.name !== 'chromium', 'Runs once, in desktop Chromium'));

test('docks the keypad in a touch-sized side panel on a landscape iPad', async ({ page }) => {
  await page.goto('./');
  const panel = page.getByRole('complementary', { name: 'Tools' });
  await expect(panel.getByRole('button', { name: 'Quarter note' })).toBeVisible();
  await expect(page.locator('.dock')).toHaveCount(0);
  await expect(page.getByRole('menubar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'File menu' })).toBeVisible();

  // The tab at its edge hides it and brings it back. (Before the drag below: Chromium drops the click
  // of a tap that comes straight after a synthetic touch drag.)
  const hide = page.getByRole('button', { name: 'Hide the keypad panel' });
  expect((await hide.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await hide.tap();
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the keypad panel' }).tap();
  await expect(panel.getByRole('button', { name: 'Quarter note' })).toBeVisible();

  // The resize strip is a touch target, and a finger drag widens the panel.
  const handle = page.getByRole('separator', { name: 'Keypad panel width' });
  const box = (await handle.boundingBox())!;
  expect(box.width).toBeGreaterThanOrEqual(44);
  const width = (await panel.boundingBox())!.width;
  const cdp = await page.context().newCDPSession(page);
  const x = box.x + box.width / 2;
  const y = box.y + 100;
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', px: number) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y }] });
  await touch('touchStart', x);
  await touch('touchMove', x - 30);
  await touch('touchMove', x - 60);
  await touch('touchEnd', x - 60);
  await expect.poll(async () => (await panel.boundingBox())!.width).toBeGreaterThan(width + 40);
});

test('shows Properties under the keypad at touch size on a landscape iPad, and changes the selection with taps', async ({ page }) => {
  await page.goto('./');
  await page.getByRole('button', { name: 'File menu' }).tap();
  await page.getByRole('menuitem', { name: 'Open the example score' }).tap();
  const heads = page.locator('.engraving .vf-notehead');
  await expect.poll(() => heads.count()).toBeGreaterThan(20);
  const note = (await heads.nth(2).boundingBox())!;
  await page.touchscreen.tap(note.x + note.width / 2, note.y + note.height / 2);
  const panel = page.getByRole('complementary', { name: 'Tools' });
  const props = panel.getByRole('region', { name: 'Properties' });
  await expect(props.getByRole('heading', { name: 'Note', exact: true })).toBeVisible();

  // Every control is a 44 px touch target (a checkbox counts with its label).
  const small = await props.evaluate((el) =>
    [...el.querySelectorAll<HTMLElement>('button, select, input:not([type=checkbox]), label.props-check')]
      .map((c) => ({ c, box: c.getBoundingClientRect() }))
      .filter(({ box }) => box.width > 0 && (box.height < 44 || box.width < 44))
      .map(({ c, box }) => `${c.tagName} ${c.className} "${c.getAttribute('aria-label') ?? c.textContent}" ${Math.round(box.width)}x${Math.round(box.height)}`),
  );
  expect(small).toEqual([]);

  // A tap on a checkbox changes the note, and the score redraws.
  const guide = page.locator('#keypad-guide');
  await expect(guide).toContainText('quarter note');
  await props.getByLabel('Dotted').tap();
  await expect(guide).toContainText('dotted quarter note');

  // A field far down the panel comes into view when it is tapped, and the score stays where it was.
  const desk = page.locator('.desk');
  const scrolled = await desk.evaluate((el) => el.scrollTop);
  const tempo = props.getByLabel('Tempo');
  await tempo.tap();
  await expect(tempo).toBeFocused();
  await expect(tempo).toBeInViewport({ ratio: 1 });
  expect(await desk.evaluate((el) => el.scrollTop)).toBe(scrolled);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);

  // The File drawer hides Properties and shows it again; the close button hides it too.
  await page.getByRole('button', { name: 'File menu' }).tap();
  await page.getByRole('menuitem', { name: 'Hide Properties' }).tap();
  await expect(props).toHaveCount(0);
  await page.getByRole('button', { name: 'File menu' }).tap();
  await page.getByRole('menuitem', { name: 'Show Properties' }).tap();
  await props.getByRole('button', { name: 'Hide Properties' }).tap();
  await expect(props).toHaveCount(0);

  // With a keyboard attached, the command search offers it too.
  await page.keyboard.press('Control+/');
  const search = page.getByRole('combobox', { name: 'Search commands' });
  await search.fill('properties');
  await expect(page.getByRole('option', { name: /^Properties/ })).toHaveAttribute('aria-selected', 'true');
  await search.press('Enter');
  await expect(props).toBeVisible();
});
