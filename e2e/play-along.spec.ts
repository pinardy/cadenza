import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// Play-along practice in the built app (`npm run build`, then `npm run e2e`), on desktop and on a
// phone, played on a made-up MIDI keyboard. The matching itself is tested in tests/play-along.test.ts.

let errors: string[] = [];
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized/;

interface FakeMidi {
  /** Strike a key and let it go. */
  play(note: number): void;
  /** Unplugged before the page asks. */
  none: boolean;
}
declare global {
  interface Window {
    __midi: FakeMidi;
  }
}

test.beforeEach(async ({ page }) => {
  errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !BROWSER_NOISE.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(told(e)));
  await page.addInitScript(() => {
    type Message = { data: Uint8Array; timeStamp: number };
    const input = { name: 'Test keys', state: 'connected', onmidimessage: null as ((e: Message) => void) | null };
    window.__midi = {
      none: false,
      play(note) {
        input.onmidimessage?.({ data: new Uint8Array([0x90, note, 90]), timeStamp: performance.now() });
        input.onmidimessage?.({ data: new Uint8Array([0x80, note, 0]), timeStamp: performance.now() });
      },
    };
    const inputs = { forEach: (cb: (i: typeof input) => void) => (window.__midi.none ? undefined : cb(input)) };
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: () => Promise.resolve({ inputs, onstatechange: null }) });
  });
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  // Ode to Joy: the soprano starts F♯5 F♯5 G5 A5 | A5 G5 F♯5 E5.
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
  else await drawer.click();
  await page.getByRole('menuitem', { name: 'Open the example score' }).click();
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeGreaterThan(20);
});

test.afterEach(() => expect(errors).toEqual([]));

/** Practice, with its Play along section open and bars 1 and 2 as the loop. */
async function openPlayAlong(page: Page) {
  await page.getByRole('button', { name: /^Practice/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Practice' });
  await sheet.locator('summary', { hasText: 'Loop' }).click();
  await sheet.getByRole('spinbutton', { name: 'Last bar of the loop' }).fill('2');
  await sheet.locator('summary', { hasText: 'Play along' }).click();
  await expect(sheet.getByRole('radio', { name: 'Loop, bars 1–2' })).toBeChecked();
  // Nothing is plugged in as far as the app knows yet, so it starts on the on-screen keys.
  await expect(sheet.getByRole('radio', { name: 'On-screen keys' })).toBeChecked();
  await sheet.getByRole('radio', { name: 'MIDI keyboard' }).click();
  return sheet;
}

const strike = (page: Page, note: number) => page.evaluate((n) => window.__midi.play(n), note);
const [E5, FS5, G5, A5] = [76, 78, 79, 81];

test('waits for each note, marks what went wrong, and practises the weak bar again', async ({ page }) => {
  const sheet = await openPlayAlong(page);
  await sheet.getByRole('radio', { name: 'Wait for me' }).click();
  await sheet.getByRole('button', { name: 'Start' }).click();
  await expect(sheet).toBeHidden();

  const along = page.getByRole('region', { name: 'Play along' });
  await expect(along).toContainText('Play F♯5');
  await expect(along.getByRole('button', { name: 'Stop' })).toBeFocused();
  // Any other note leaves the cursor where it is.
  await strike(page, G5);
  await expect(along).toContainText('That was G5');
  await expect(along).toContainText('Play F♯5');
  await strike(page, FS5);
  await expect(along).toContainText('1 of 8');
  // The same note again needs playing again.
  await strike(page, FS5);
  await expect(along).toContainText('Play G5');
  await strike(page, G5);
  await strike(page, A5);
  await expect(along).toContainText('Bar 2');
  await along.getByRole('button', { name: 'Skip' }).click();
  await along.getByRole('button', { name: 'Skip' }).click();
  await strike(page, FS5);
  await strike(page, E5);

  const summary = page.getByRole('region', { name: 'How it went' });
  await expect(summary.getByRole('heading')).toHaveText('5 of 8 notes right first time');
  await expect(summary).toContainText('Bars 1–2 to look at.');
  // One mark per note, each kind its own shape.
  await expect(page.locator('.along-marks [data-mark]')).toHaveCount(8);
  await expect(page.locator('.along-marks [data-mark="wrong"]')).toHaveCount(1);
  await expect(page.locator('.along-marks [data-mark="missed"]')).toHaveCount(2);

  // The weak bars become the loop, and are played again at once.
  await summary.getByRole('button', { name: 'Practise bars 1–2' }).click();
  await expect(along).toContainText('Play F♯5');
  for (const n of [FS5, FS5, G5, A5, A5, G5, FS5, E5]) await strike(page, n);
  await expect(summary.getByRole('heading')).toHaveText('8 of 8 notes right first time');
  await expect(page.locator('.along-marks [data-mark="right"]')).toHaveCount(8);

  // Nothing was written in the score: there is nothing to undo.
  await expect(page.getByRole('button', { name: 'Undo' }).first()).toBeDisabled();
  await summary.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('.along-marks')).toHaveCount(0);
  await expect(summary).toBeHidden();
});

test('counts in, plays on, and judges the notes in time', async ({ page }) => {
  const sheet = await openPlayAlong(page);
  await sheet.getByRole('radio', { name: 'In time' }).click();
  await sheet.getByRole('button', { name: 'Start' }).click();

  // Play each note as the cursor reaches it, but a wrong third note and no sixth.
  await page.evaluate((tune) => {
    const at = () => document.querySelector<HTMLElement>('.playline')?.style.left;
    let last = at();
    let next = 0;
    const step = () => {
      const counting = document.querySelector('.along-count');
      if (!counting && document.querySelector('.along-bar') && (next === 0 || at() !== last)) {
        last = at();
        const note = tune[next++];
        if (note) window.__midi.play(note);
      }
      if (next < tune.length) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }, [FS5, FS5, 63, A5, A5, 0, FS5, E5]);

  const along = page.getByRole('region', { name: 'Play along' });
  await expect(along.getByLabel('Count-in')).toBeVisible();
  const summary = page.getByRole('region', { name: 'How it went' });
  await expect(summary).toBeVisible({ timeout: 20_000 });
  await expect(summary.getByRole('heading')).toHaveText('6 of 8 notes right');
  await expect(page.locator('.along-marks [data-mark="wrong"]')).toHaveCount(1);
  await expect(page.locator('.along-marks [data-mark="missed"]')).toHaveCount(1);
  await expect(page.locator('.along-marks [data-mark]')).toHaveCount(8);

  // The marks belong to what was played: a change to the notes clears them, and the summary.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Undo' }).first()).toBeEnabled();
  await expect(page.locator('.along-marks')).toHaveCount(0);
  await expect(summary).toBeHidden();
});

test('says plainly when there is no MIDI keyboard or the microphone is refused', async ({ page }) => {
  await page.evaluate(() => {
    window.__midi.none = true;
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: () => Promise.reject(new DOMException('no', 'NotAllowedError')) } });
  });
  const sheet = await openPlayAlong(page);
  await sheet.getByRole('radio', { name: 'MIDI keyboard' }).click();
  await sheet.getByRole('button', { name: 'Start' }).click();
  await expect(sheet.getByRole('alert')).toContainText('No MIDI keyboard was found.');
  await sheet.getByRole('radio', { name: 'Microphone' }).click();
  await expect(sheet.getByRole('alert')).toBeHidden();
  await sheet.getByRole('button', { name: 'Start' }).click();
  await expect(sheet.getByRole('alert')).toContainText('Microphone access was not allowed.');

  // The on-screen piano always works.
  await sheet.getByRole('radio', { name: 'On-screen keys' }).click();
  await sheet.getByRole('radio', { name: 'Wait for me' }).click();
  await sheet.getByRole('button', { name: 'Start' }).click();
  const along = page.getByRole('region', { name: 'Play along' });
  await expect(along).toContainText('Play F♯5');
  await page.getByRole('button', { name: 'F♯5', exact: true }).click();
  await expect(along).toContainText('1 of 8');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'How it went' })).toContainText('stopped at bar 1');
  await page.keyboard.press('Escape');
  await expect(page.locator('.along-bar')).toHaveCount(0);
});
