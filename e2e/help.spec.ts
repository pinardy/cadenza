import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// The Help dialog in the built app (`npm run build`, then `npm run e2e`): three tabs, six topics,
// a search over topics and shortcuts, and the tour from its Start tab.

let errors: string[] = [];
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized|\/sounds\/[^ ]*\.mp3 due to access control checks/;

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
});

test.afterEach(() => expect(errors).toEqual([]));

async function openHelp(page: Page) {
  const bar = page.getByRole('menubar');
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'Help', exact: true }).click();
  else await page.getByRole('button', { name: 'File menu' }).click();
  await page.getByRole('menuitem', { name: 'Help and shortcuts' }).click();
  const help = page.getByRole('dialog', { name: 'Help' });
  await expect(help).toBeVisible();
  return help;
}

test('Help has three tabs, six topics and the shortcuts', async ({ page }) => {
  const help = await openHelp(page);
  await expect(help.getByRole('tab', { name: 'Start' })).toHaveAttribute('aria-selected', 'true');
  await expect(help.getByRole('heading', { name: 'Write your first notes' })).toBeVisible();

  await help.getByRole('tab', { name: 'How to' }).click();
  await expect(help.locator('.help-fold-summary')).toHaveText([
    'Writing and editing',
    'Text, lyrics and chords',
    'Marks and lines',
    'Playback and practice',
    'MIDI, microphone and recording',
    'Files, versions and sharing',
  ]);
  await help.locator('summary', { hasText: 'Marks and lines' }).click();
  await expect(help.getByRole('heading', { name: 'Sustain pedal' })).toBeVisible();

  await help.getByRole('tab', { name: 'Shortcuts' }).click();
  await help.locator('summary', { hasText: 'Playback' }).click();
  await expect(help.getByText('Play or pause').first()).toBeVisible();
  // Nothing is wider than the dialog.
  expect(await help.evaluate((d) => d.scrollWidth - d.clientWidth)).toBeLessThanOrEqual(0);
});

test('searching Help finds topics and shortcuts, and a tab clears the search', async ({ page }) => {
  const help = await openHelp(page);
  const search = help.getByRole('searchbox', { name: 'Search Help' });
  await search.fill('pedal');
  const results = help.getByRole('region', { name: 'Search results' });
  await expect(results.getByRole('heading', { name: 'Sustain pedal' })).toBeVisible();
  await expect(results.getByRole('heading', { name: 'Shortcuts' })).toBeVisible();
  await expect(results.getByRole('heading', { name: 'Theory tools' })).toHaveCount(0);

  await search.fill('qqzz');
  await expect(results).toContainText('Nothing in Help matches “qqzz”.');

  await help.getByRole('tab', { name: 'How to' }).click();
  await expect(search).toHaveValue('');
  await expect(help.locator('.help-fold-summary')).toHaveCount(6);
});

test('the tour starts from Help', async ({ page }) => {
  const help = await openHelp(page);
  await help.getByRole('button', { name: 'Take the tour' }).click();
  await expect(help).toBeHidden();
  await expect(page.getByRole('region', { name: 'Tour' })).toContainText('Step 1 of 6');
});
