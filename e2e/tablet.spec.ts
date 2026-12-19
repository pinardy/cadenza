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
