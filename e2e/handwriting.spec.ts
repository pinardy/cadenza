import { expect, test, type Page } from '@playwright/test';

// Write notes (pencil palette): strokes drawn on a staff become notes.

/** Draw a line through `pts` with the mouse, as one stroke. */
async function stroke(page: Page, pts: [number, number][]) {
  await page.mouse.move(...pts[0]);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(...p, { steps: 3 });
  await page.mouse.up();
}

test('Write notes: a filled head and a stem drawn on an empty bar becomes a quarter note', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the pencil toggle is in the wider top bar; drawing with a mouse');
  await page.goto('./');
  await page.getByRole('button', { name: 'Pencil marks' }).click();
  await page.getByRole('button', { name: /^Write notes/ }).click();

  // Measure the staff once the score has settled: a font that loads late draws the score again, and
  // strokes aimed at the old place would miss the staff (seen in WebKit).
  await page.evaluate(() => document.fonts.ready);
  const stave = page.locator('.engraving .vf-stave').nth(1);
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await stave.boundingBox());
      const settled = now === last;
      last = now;
      return settled;
    })
    .toBe(true);
  const staff = (await stave.boundingBox())!;
  const sp = staff.height / 4;
  // A head scribbled on the middle line, a little into the bar, then a stem up from its right side.
  const x = staff.x + staff.width * 0.25;
  const y = staff.y + 2 * sp;
  const head: [number, number][] = Array.from({ length: 9 }, (_, i) => [x + (i % 2 ? 0.6 : -0.6) * sp, y - 0.45 * sp + (0.9 * sp * i) / 8]);
  const heads = page.locator('.engraving .vf-notehead');
  const before = await heads.count();
  await stroke(page, head);
  await stroke(page, [[x + 0.6 * sp, y], [x + 0.6 * sp, y - 3.5 * sp]]);

  await expect
    .poll(() => heads.count())
    .toBeGreaterThan(before)
    .catch(async (e: Error) => {
      // Say what the app made of the strokes, for a failure on CI.
      const notices = await page.locator('.notice').allTextContents();
      const ink = await page.locator('.pencil-layer path').count();
      throw new Error(`${e.message}\nnotices: ${JSON.stringify(notices)}; ink paths: ${ink}; staff ${JSON.stringify(staff)}`);
    });
  await expect(page.locator('.notice')).toHaveCount(0);
  // One undo step takes it away again.
  await page.keyboard.press('Control+z');
  await expect.poll(() => heads.count()).toBe(before);
});
