import { expect, test, type Page } from '@playwright/test';

// TEMPORARY (not for merging): how often does a note typed just before a reload go missing in WebKit?
// The same test, many times, on WebKit only; errors on the page are not checked here, only the note.

const readyToType = (page: Page) => expect(page.locator('.status-bar')).toContainText(/Bar \d/);
const notes = (page: Page) =>
  page.locator('.engraving .vf-notehead').evaluateAll((heads) => heads.map((h) => Math.round(h.getBoundingClientRect().y)).join(' '));

for (let run = 1; run <= 20; run++) {
  for (const library of ['with the library', 'without IndexedDB']) {
    test(`a note typed just before a reload is kept, ${library} (run ${run})`, async ({ page, browserName }) => {
      test.skip(browserName !== 'webkit', 'measuring WebKit only');
      test.info().annotations.push({ type: 'check', description: library });
      if (library === 'without IndexedDB') await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { configurable: true, get: () => undefined }));
      await page.goto('./');
      await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
      await readyToType(page);
      const before = await notes(page);
      await page.keyboard.press('c');
      await expect.poll(() => notes(page)).not.toBe(before);
      const typed = await notes(page);
      await page.reload();
      await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
      await expect.poll(() => notes(page), { timeout: 4000 }).toBe(typed);
    });
  }
}
