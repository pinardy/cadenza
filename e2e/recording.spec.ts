import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// Live recording and the microphone in the built app (`npm run build`, then `npm run e2e`): the real
// audio clock, and real sound (made by the page) going in as the microphone. What is written for what
// is played is tested in tests/recorder.test.ts, tests/recording.test.ts and tests/mic-input.test.ts.

let errors: string[] = [];
/** Browser notices that aren't the app's errors (see smoke.spec.ts). */
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized|\/sounds\/[\w-]+\/\d+\.mp3 due to access control checks/;

declare global {
  interface Window {
    /** Sound a note into the made-up microphone (0 for silence). */
    __sing: (hz: number) => void;
  }
}

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !BROWSER_NOISE.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => {
    if (!BROWSER_NOISE.test(e.message)) errors.push(told(e));
  });
  // A microphone that hears what the page sings: an oscillator through a real MediaStream.
  await page.addInitScript(() => {
    const getUserMedia = async () => {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const level = ctx.createGain();
      level.gain.value = 0;
      const out = ctx.createMediaStreamDestination();
      osc.connect(level).connect(out);
      osc.start();
      await ctx.resume();
      window.__sing = (hz) => {
        if (hz) osc.frequency.setValueAtTime(hz, ctx.currentTime);
        level.gain.setTargetAtTime(hz ? 0.3 : 0, ctx.currentTime, 0.005);
      };
      return out.stream;
    };
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  });
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
});

test.afterEach(() => expect(errors).toEqual([]));

const status = (page: Page) => page.getByRole('status');
const notice = (page: Page, text: string | RegExp) => expect(status(page).filter({ hasText: text })).toBeVisible();
/** The noteheads (and rests) on the page. */
const heads = (page: Page) => page.locator('.engraving .vf-notehead').count();

test('records what is played along with the click, as one step to undo', async ({ page, isMobile }) => {
  if (isMobile) await page.getByRole('region', { name: 'Keypad' }).getByRole('button', { name: 'Piano keys' }).click();
  else await expect(page.locator('.status-bar')).toContainText(/Bar \d/);
  const before = await heads(page);
  await page.getByRole('button', { name: 'Record from the selected bar' }).click();
  const bar = page.locator('.recording-bar');
  await expect(bar).toContainText('Count-in…');
  // The click's first downbeat, by the audio clock.
  await expect(bar).toContainText('Recording bar 1');
  for (const [key, name] of [['a', 'C5'], ['d', 'E5'], ['g', 'G5']]) {
    if (isMobile) await page.getByRole('button', { name, exact: true }).click({ delay: 350 });
    else await page.keyboard.press(key, { delay: 350 });
  }
  if (isMobile) await bar.getByRole('button', { name: 'Stop' }).click();
  else await page.keyboard.press('Space');
  await expect(bar).toBeHidden();
  await notice(page, /^Recorded 3 notes into bars? 1/);
  expect(await heads(page)).toBeGreaterThan(before);
  await page.getByRole('button', { name: /^Undo/ }).click();
  await expect.poll(() => heads(page)).toBe(before);
});

test('writes the notes sung into the microphone, and lets go of it', async ({ page, isMobile }) => {
  let sheet = page.getByRole('dialog', { name: 'Microphone' });
  if (isMobile) {
    await page.getByRole('button', { name: /^Practice/ }).click();
    sheet = page.getByRole('dialog', { name: 'Practice' });
    await sheet.locator('summary', { hasText: 'Microphone' }).click();
  } else {
    await page.getByRole('menubar').getByRole('menuitem', { name: 'Play', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Microphone…' }).click();
  }
  await sheet.locator('.mic-section').getByRole('button', { name: 'Start' }).click();
  await notice(page, /^Listening/);
  const before = await heads(page);
  const listening = page.locator('.mic-bar');
  const sung = [[523.25, 'C5'], [659.26, 'E5']] as const;
  for (const [i, [hz, name]] of sung.entries()) {
    await page.evaluate((f) => window.__sing(f), hz);
    await expect(listening.locator('.mic-note')).toHaveText(name);
    // Held until the app has taken it as a note: a sound under 60 ms is not one.
    await expect(listening.locator('.mic-written')).toHaveText(`${i + 1} written`);
    await page.evaluate(() => window.__sing(0));
    // The note has ended once the tuner shows nothing.
    await expect(listening.locator('.mic-note')).toHaveText('–');
  }
  await expect.poll(() => heads(page)).toBeGreaterThan(before);
  await listening.getByRole('button', { name: 'Stop' }).click();
  // Not `notice()`: a wrong count is shown in the failure.
  await expect(page.locator('.notice')).toContainText('Wrote 2 notes from the microphone.');
  await expect(listening).toBeHidden();
});
