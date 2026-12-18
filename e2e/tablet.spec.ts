import { devices, expect, test } from '@playwright/test';

// An iPad held sideways: the keypad is docked in the side panel, under the touch top bar.
const { defaultBrowserType: _browser, ...ipad } = devices['iPad Pro 11 landscape'];
test.use(ipad);

test('docks the keypad in a touch-sized side panel on a landscape iPad', async ({ page }) => {
  await page.goto('./');
  const panel = page.getByRole('complementary', { name: 'Tools' });
  await expect(panel.getByRole('button', { name: 'Quarter note' })).toBeVisible();
  await expect(page.locator('.dock')).toHaveCount(0);
  await expect(page.getByRole('menubar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'File menu' })).toBeVisible();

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

  // The tab at its edge hides it and brings it back.
  const hide = page.getByRole('button', { name: 'Hide the keypad panel' });
  expect((await hide.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await hide.tap();
  await expect(panel).toHaveCount(0);
  await page.getByRole('button', { name: 'Show the keypad panel' }).tap();
  await expect(panel.getByRole('button', { name: 'Quarter note' })).toBeVisible();
});
