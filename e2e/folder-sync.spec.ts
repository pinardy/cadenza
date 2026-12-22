import { expect, test, type Page } from '@playwright/test';
import { told } from './trace';

// The score library kept in a folder (Chrome and Edge). Playwright cannot drive the folder picker,
// so it is replaced with one that answers with a real folder of the browser's own private file
// system (OPFS): the same kind of handle, read and written the same way. Only keeping the handle
// in IndexedDB is stood in for (see the start of each test).

const FOLDER = 'Music scores';

let errors: string[] = [];
const BROWSER_NOISE = /^Viewport argument key "interactive-widget" not recognized/;
/** Only Chromium can write to folders (createWritable on the main thread), so only it can stand in for Chrome and Edge. */
const CHROMIUM_ONLY = 'Folders can be written to only in Chromium browsers';

test.beforeEach(({ page }) => {
  errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && !BROWSER_NOISE.test(m.text())) errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(told(e)));
});

test.afterEach(() => expect(errors).toEqual([]));

async function start(page: Page) {
  await page.goto('./');
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
}

async function menu(page: Page, item: string) {
  const bar = page.getByRole('menubar');
  const drawer = page.getByRole('button', { name: 'File menu' });
  await expect(bar.or(drawer)).toBeVisible();
  if (await bar.isVisible()) await bar.getByRole('menuitem', { name: 'File', exact: true }).click();
  else await drawer.click();
  await page.getByRole('menuitem', { name: item }).click();
}

/** The Scores sheet's footer. */
async function footer(page: Page) {
  await menu(page, 'Scores…');
  const foot = page.getByRole('dialog', { name: 'Scores' }).getByRole('contentinfo', { name: 'Storage and backup' });
  await expect(foot).toBeVisible();
  return foot;
}

/** The files in the folder, by name. */
const folderFiles = (page: Page) =>
  page.evaluate(async (name) => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    const out: Record<string, string> = {};
    for await (const [file, handle] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemFileHandle]> }).entries()) out[file] = await (await handle.getFile()).text();
    return out;
  }, FOLDER);

const putFile = (page: Page, file: string, text: string) =>
  page.evaluate(
    async ([name, file, text]) => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
      const out = await (await dir.getFileHandle(file, { create: true })).createWritable();
      await out.write(text);
      await out.close();
    },
    [FOLDER, file, text],
  );

test('keeps the library in a folder: writes each score, brings new files in, stays linked after a reload', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  await page.addInitScript((name) => {
    const folder = navigator.storage.getDirectory().then((root) => root.getDirectoryHandle(name, { create: true }));
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = () => folder;
    // The app keeps the folder's handle in IndexedDB. A handle of the private file system put there ends
    // the page in headless Chromium on CI (a handle of a folder on disk does not), so a marker is kept
    // in its place and the handle is given back when the marker is read.
    let handle: FileSystemDirectoryHandle | undefined;
    void folder.then((h) => (handle = h));
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      return put.call(this, value instanceof FileSystemDirectoryHandle ? { testFolder: true } : value, key);
    };
    const result = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result')!.get!;
    Object.defineProperty(IDBRequest.prototype, 'result', {
      configurable: true,
      get(this: IDBRequest) {
        const value: unknown = result.call(this);
        return value && (value as { testFolder?: boolean }).testFolder ? handle : value;
      },
    });
  }, FOLDER);
  await start(page);
  await menu(page, 'Open the example score');
  await expect.poll(() => page.locator('.engraving .vf-notehead').count()).toBeGreaterThan(20);

  // --- Link the folder: the score in the library becomes a file ---
  let foot = await footer(page);
  await expect(foot).toContainText('Kept in this browser only');
  await foot.getByRole('button', { name: 'Keep scores in a folder…' }).click();
  await expect(foot.getByRole('status')).toContainText('Wrote 1 score to the folder.');
  await expect(foot).toContainText(`Kept in this browser and in the folder “${FOLDER}”`);
  let files = await folderFiles(page);
  expect(Object.keys(files)).toEqual(['Ode to Joy.cadenza.json']);
  const written = JSON.parse(files['Ode to Joy.cadenza.json']) as { title: string; library: { id: string; rev: number } };
  expect(written.title).toBe('Ode to Joy');
  expect(written.library.id).toBeTruthy();

  // --- A score file and a stray file arrive in the folder (another device, or dragged in) ---
  const { library: _stamp, ...score } = written;
  await putFile(page, 'From the laptop.cadenza.json', JSON.stringify({ ...score, title: 'From the laptop' }));
  await putFile(page, 'Shopping.json', '{"milk":2}');
  await foot.getByRole('button', { name: 'Sync now' }).click();
  await expect(foot.getByRole('status')).toContainText('Brought in 1 score from the folder. Skipped 1 file that could not be read as a score.');
  const list = page.getByRole('list', { name: 'Your scores' });
  await expect(list.getByRole('button', { name: 'Open From the laptop' })).toBeVisible();
  await foot.getByRole('button', { name: 'Sync now' }).click();
  await expect(foot.getByRole('status')).toContainText('Skipped 1 file');
  await expect(list.getByRole('listitem')).toHaveCount(2);

  // --- A change made in the folder to the open score shows in the editor ---
  await putFile(page, 'Ode to Joy.cadenza.json', JSON.stringify({ ...written, title: 'Ode to Joy (revised)' }));
  await foot.getByRole('button', { name: 'Sync now' }).click();
  await expect(foot.getByRole('status')).toContainText('Updated 1 score from the folder.');
  await expect(list.getByRole('button', { name: 'Ode to Joy (revised) (open now)' })).toBeVisible();

  // --- A rename here moves the file (after the pause that follows a save) ---
  await list.getByRole('button', { name: 'More for From the laptop' }).click();
  await list.getByRole('button', { name: 'Rename', exact: true }).click();
  await list.getByRole('textbox', { name: 'Title' }).fill('Sonata: draft');
  await list.getByRole('textbox', { name: 'Title' }).press('Enter');
  await expect.poll(async () => Object.keys(await folderFiles(page)).sort(), { timeout: 10_000 }).toEqual(['Ode to Joy.cadenza.json', 'Shopping.json', 'Sonata draft.cadenza.json']);

  // --- After a reload the folder is still in use, with nothing to click ---
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  foot = await footer(page);
  await expect(foot).toContainText(`Kept in this browser and in the folder “${FOLDER}”`);
  await expect(foot.getByRole('button', { name: 'Reconnect folder' })).toHaveCount(0);

  // --- Stop: the files and the scores both stay ---
  await foot.getByRole('button', { name: 'Stop using the folder' }).click();
  await expect(foot.getByRole('status')).toContainText('Stopped using the folder');
  await expect(foot.getByRole('button', { name: 'Keep scores in a folder…' })).toBeVisible();
  files = await folderFiles(page);
  expect(Object.keys(files)).toHaveLength(3);
  await expect(page.getByRole('list', { name: 'Your scores' }).getByRole('listitem')).toHaveCount(2);
});

test('after a reload that needs permission again, asks only once Reconnect folder is clicked', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', CHROMIUM_ONLY);
  await page.addInitScript((name) => {
    const folder = navigator.storage.getDirectory().then((root) => root.getDirectoryHandle(name, { create: true }));
    (window as unknown as { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker = () => folder;
    // The app keeps the folder's handle in IndexedDB. A handle of the private file system put there ends
    // the page in headless Chromium on CI (a handle of a folder on disk does not), so a marker is kept
    // in its place and the handle is given back when the marker is read.
    let handle: FileSystemDirectoryHandle | undefined;
    void folder.then((h) => (handle = h));
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      return put.call(this, value instanceof FileSystemDirectoryHandle ? { testFolder: true } : value, key);
    };
    const result = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result')!.get!;
    Object.defineProperty(IDBRequest.prototype, 'result', {
      configurable: true,
      get(this: IDBRequest) {
        const value: unknown = result.call(this);
        return value && (value as { testFolder?: boolean }).testFolder ? handle : value;
      },
    });
    // As Chrome does for a folder on disk after a restart: 'prompt' until asked from a click.
    if (sessionStorage.getItem('test:ask')) {
      const proto = FileSystemDirectoryHandle.prototype as unknown as { queryPermission(): Promise<string>; requestPermission(): Promise<string> };
      let state = 'prompt';
      proto.queryPermission = async () => state;
      proto.requestPermission = async () => {
        sessionStorage.setItem('test:asked', '1');
        return (state = 'granted');
      };
    }
  }, FOLDER);
  await start(page);
  await menu(page, 'Open the example score');
  let foot = await footer(page);
  await foot.getByRole('button', { name: 'Keep scores in a folder…' }).click();
  await expect(foot.getByRole('status')).toContainText('Wrote 1 score to the folder.');

  await putFile(page, 'Waiting.cadenza.json', (await folderFiles(page))['Ode to Joy.cadenza.json'].replace('"title":"Ode to Joy"', '"title":"Waiting"'));
  await page.evaluate(() => sessionStorage.setItem('test:ask', '1'));
  await page.reload();
  await expect(page.getByRole('button', { name: 'Play from the selected bar' })).toBeVisible();
  foot = await footer(page);
  const reconnect = foot.getByRole('button', { name: 'Reconnect folder' });
  await expect(reconnect).toBeVisible();
  await expect(foot.getByRole('button', { name: 'Sync now' })).toHaveCount(0);
  // Nothing was asked, and nothing read, on the way in.
  expect(await page.evaluate(() => sessionStorage.getItem('test:asked'))).toBeNull();
  await expect(page.getByRole('list', { name: 'Your scores' }).getByRole('listitem')).toHaveCount(1);

  await reconnect.click();
  await expect(foot.getByRole('status')).toContainText('Brought in 1 score from the folder.');
  await expect(reconnect).toHaveCount(0);
  await expect(foot.getByRole('button', { name: 'Sync now' })).toBeVisible();
});

test('says nothing about folders where the browser cannot write to them', async ({ page }) => {
  await page.addInitScript(() => Reflect.deleteProperty(window, 'showDirectoryPicker'));
  await start(page);
  await menu(page, 'Open the example score');
  const foot = await footer(page);
  await expect(foot.getByRole('button', { name: 'Restore from backup' })).toBeVisible();
  await expect(foot).not.toContainText(/folder/i);
});
