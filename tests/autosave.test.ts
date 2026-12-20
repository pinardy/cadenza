import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newScore } from '../src/model/score';
import type { Score } from '../src/model/types';
import { CURRENT_KEY, LEGACY_KEY, memoryBackend, memorySetlists, TAB_KEY, type LibraryBackend, type ScoreRecord } from '../src/state/library';

// Autosave: the library record (IndexedDB) a moment after every edit; the synchronous quick copy
// (localStorage, and the tab's own in sessionStorage) only when the page is hidden or closed, when
// another score is opened, and whenever the library cannot be written.

const SAVED_AT_KEY = 'cadenza:library:savedAt';

interface Page {
  store: (typeof import('../src/state/store'))['store'];
  scores: typeof import('../src/state/scores');
  /** Its page listeners, to take away when it closes. */
  heard: [EventTarget, string, EventListenerOrEventListenerObject][];
  SAVE_DELAY: number;
  SAVE_MAX_WAIT: number;
  SAVE_IDLE_TIMEOUT: number;
}

/** The "disk": it stays across page loads, like jsdom's localStorage and sessionStorage. */
let backend: LibraryBackend & { puts: number; fail: boolean; lose: boolean };
let hidden = false;
let pages: Page[] = [];

/** A library backend that counts its writes, and can be made to fail them or to lose them (a page ended mid-write). */
function disk(seed: ScoreRecord[] = []): typeof backend {
  const inner = memoryBackend(seed);
  const b: typeof backend = {
    ...inner,
    puts: 0,
    fail: false,
    lose: false,
    put: async (record) => {
      if (b.fail) throw new Error('The disk is full.');
      if (b.lose) return new Promise<void>(() => undefined);
      b.puts++;
      await inner.put(record);
    },
  };
  return b;
}

/** A page load: fresh modules, started on the same storage. Its page listeners are kept, to take away when it closes. */
async function load(start: 'library' | 'no library' = 'library'): Promise<Page> {
  vi.resetModules();
  const heard: [EventTarget, string, EventListenerOrEventListenerObject][] = [];
  const spies = [window, document].map((target) => {
    const add = target.addEventListener.bind(target);
    return vi.spyOn(target, 'addEventListener').mockImplementation((type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (type === 'pagehide' || type === 'visibilitychange') heard.push([target, type, listener]);
      add(type, listener, options);
    });
  });
  const { store, SAVE_DELAY, SAVE_MAX_WAIT, SAVE_IDLE_TIMEOUT } = await import('../src/state/store');
  const scores = await import('../src/state/scores');
  await scores.startScores(
    start === 'library' ? async () => backend : async () => Promise.reject(new Error('IndexedDB is not available.')),
    () => null,
    async () => memorySetlists(),
    async () => null,
  );
  spies.forEach((s) => s.mockRestore());
  const page: Page = { store, scores, heard, SAVE_DELAY, SAVE_MAX_WAIT, SAVE_IDLE_TIMEOUT };
  pages.push(page);
  // The save that follows start-up (the library gives the score its id).
  await wait(SAVE_DELAY);
  return page;
}

/** Let the library's queued reads and writes finish. */
async function settle() {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** Time passes (timers fire), and the writes they start finish. */
async function wait(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
}

const edit = (page: Page, composer: string) => page.store.set({ score: { ...page.store.get().score, composer } });

/** The page is hidden (a tab switch, the phone's home screen): visibilitychange, and nothing after it. */
function hide() {
  hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
}

function show() {
  hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
}

/** The page goes away with no warning at all (a crash, the system ending it): its listeners never run. */
function kill(page: Page) {
  for (const [target, type, listener] of page.heard) target.removeEventListener(type, listener);
  page.heard.length = 0;
  pages = pages.filter((p) => p !== page);
}

/** The page is closed or reloaded: pagehide, then it is gone. */
function close(page: Page) {
  window.dispatchEvent(new Event('pagehide'));
  kill(page);
}

const quickCopy = () => JSON.parse(localStorage.getItem(LEGACY_KEY) ?? 'null') as Score | null;
const tabCopy = () => JSON.parse(sessionStorage.getItem(TAB_KEY) ?? 'null') as { id: string; at: number; score: Score } | null;
const record = async (page: Page) => (await backend.get(page.store.get().scoreId!))!;

/** Writes of a whole score to localStorage or sessionStorage since `spy` was made. */
const scoreWrites = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([key]) => key === LEGACY_KEY || key === TAB_KEY).length;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 20, 12, 0));
  localStorage.clear();
  sessionStorage.clear();
  backend = disk();
  hidden = false;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
});

afterEach(() => {
  for (const page of [...pages]) kill(page);
  Reflect.deleteProperty(document, 'visibilityState');
  Reflect.deleteProperty(window, 'requestIdleCallback');
  Reflect.deleteProperty(window, 'cancelIdleCallback');
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('autosave with the library working', () => {
  it('writes an edit into its record after the pause, and not into localStorage', async () => {
    const page = await load();
    edit(page, 'first');
    await wait(page.SAVE_DELAY); // the record exists from the first edit on
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const puts = backend.puts;
    edit(page, 'Clara');
    await wait(page.SAVE_DELAY - 1);
    expect(backend.puts).toBe(puts);
    await wait(1);
    expect(backend.puts).toBe(puts + 1);
    expect((await record(page)).composer).toBe('Clara');
    // Edits in quick succession are one save, after the last of them.
    for (const c of ['a', 'b', 'c']) {
      edit(page, c);
      await wait(100);
    }
    expect(backend.puts).toBe(puts + 1);
    await wait(page.SAVE_DELAY);
    expect(backend.puts).toBe(puts + 2);
    expect((await record(page)).composer).toBe('c');
    // No whole score went to localStorage or sessionStorage on the way.
    expect(scoreWrites(setItem)).toBe(0);
    expect(quickCopy()?.composer).not.toBe('c');
  });

  it('saves during typing that never pauses, at the latest SAVE_MAX_WAIT after the first unsaved edit', async () => {
    const page = await load();
    const puts = backend.puts;
    const step = 250;
    let t = 0;
    for (; t < page.SAVE_MAX_WAIT - step; t += step) {
      edit(page, `at ${t}`);
      await wait(step);
    }
    // Nearly five seconds of edits less than SAVE_DELAY apart: nothing saved yet...
    expect(backend.puts).toBe(puts);
    for (; t <= page.SAVE_MAX_WAIT; t += step) {
      edit(page, `at ${t}`);
      await wait(step);
    }
    // ...and then it is, though the typing goes on.
    expect(backend.puts).toBe(puts + 1);
    expect((await record(page)).composer).toMatch(/^at 4\d\d\d$/);
    // The wait starts again with the next edit.
    edit(page, 'later');
    await wait(page.SAVE_DELAY);
    expect((await record(page)).composer).toBe('later');
  });

  it('waits for an idle moment after the pause, but not for long', async () => {
    const idle: (() => void)[] = [];
    const timeouts: number[] = [];
    Object.assign(window, {
      requestIdleCallback: (run: () => void, options?: { timeout: number }) => {
        idle.push(run);
        timeouts.push(options?.timeout ?? 0);
        // The browser runs it at the timeout if it was never idle.
        setTimeout(() => idle.includes(run) && (idle.splice(idle.indexOf(run), 1), run()), options?.timeout);
        return idle.length;
      },
      cancelIdleCallback: () => void idle.splice(0),
    });
    const page = await load();
    await wait(page.SAVE_IDLE_TIMEOUT);
    const puts = backend.puts;
    edit(page, 'idle');
    await wait(page.SAVE_DELAY);
    expect(idle).toHaveLength(1);
    expect(timeouts.at(-1)).toBe(page.SAVE_IDLE_TIMEOUT);
    expect(backend.puts).toBe(puts);
    // An edit before the idle moment: the save waits for the next pause instead.
    edit(page, 'more');
    expect(idle).toHaveLength(0);
    await wait(page.SAVE_DELAY);
    expect(backend.puts).toBe(puts);
    idle.splice(0).forEach((run) => run());
    await settle();
    expect(backend.puts).toBe(puts + 1);
    expect((await record(page)).composer).toBe('more');
    // A browser that is never idle: saved at the timeout.
    edit(page, 'busy');
    await wait(page.SAVE_DELAY + page.SAVE_IDLE_TIMEOUT);
    expect((await record(page)).composer).toBe('busy');
    // Hidden pages are not given idle time: no waiting for it there.
    hidden = true;
    edit(page, 'hidden');
    await wait(page.SAVE_DELAY);
    expect((await record(page)).composer).toBe('hidden');
  });

  it('writes the quick copy when the page is hidden, even for an edit made a moment before', async () => {
    const page = await load();
    const id = page.store.get().scoreId!;
    edit(page, 'saved');
    await wait(page.SAVE_DELAY);
    edit(page, 'just typed');
    await wait(50);
    expect(quickCopy()?.composer).not.toBe('just typed');
    hide();
    // Synchronously: before the handler returns.
    expect(quickCopy()?.composer).toBe('just typed');
    expect(tabCopy()).toMatchObject({ id, score: { composer: 'just typed' } });
    expect(localStorage.getItem(CURRENT_KEY)).toBe(id);
    expect(Number(localStorage.getItem(SAVED_AT_KEY))).toBe(Date.now());
    // The record is written too, without waiting for the pause.
    await settle();
    expect((await record(page)).composer).toBe('just typed');
    // Hidden again with nothing new: nothing is written again.
    show();
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const puts = backend.puts;
    hide();
    window.dispatchEvent(new Event('pagehide'));
    await settle();
    expect(scoreWrites(setItem)).toBe(0);
    expect(backend.puts).toBe(puts);
  });

  it('writes the quick copy when the page is closed (pagehide)', async () => {
    const page = await load();
    edit(page, 'closing');
    close(page);
    expect(quickCopy()?.composer).toBe('closing');
    expect(tabCopy()?.score.composer).toBe('closing');
  });

  it('writes the quick copy again on hiding when another tab has written its own over it', async () => {
    const page = await load();
    const id = page.store.get().scoreId!;
    edit(page, 'mine');
    hide();
    show();
    // Another tab, showing another score, was hidden meanwhile.
    localStorage.setItem(LEGACY_KEY, JSON.stringify(newScore({ title: 'Other tab' })));
    localStorage.setItem(CURRENT_KEY, 'other');
    localStorage.setItem(SAVED_AT_KEY, String(Date.now() + 5));
    hide();
    expect(quickCopy()?.composer).toBe('mine');
    expect(localStorage.getItem(CURRENT_KEY)).toBe(id);
  });

  it('writes the quick copy when another score is opened, so a reload opens that one', async () => {
    const page = await load();
    edit(page, 'first score');
    await wait(page.SAVE_DELAY);
    expect(page.scores.openInLibrary(newScore({ title: 'Second' }))).toBe(true);
    const second = page.store.get().scoreId!;
    await wait(page.SAVE_DELAY);
    expect(localStorage.getItem(CURRENT_KEY)).toBe(second);
    expect(tabCopy()).toMatchObject({ id: second, score: { title: 'Second' } });
    expect(quickCopy()?.title).toBe('Second');
    // Edits to it are then saved to its record only.
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    edit(page, 'Fanny');
    await wait(page.SAVE_DELAY);
    expect((await record(page)).composer).toBe('Fanny');
    expect(scoreWrites(setItem)).toBe(0);
  });

  it('still tells the folder sync about every save', async () => {
    const page = await load();
    let heard = 0;
    page.scores.openLibrary()!.onLocalChange(() => heard++);
    edit(page, 'one');
    await wait(page.SAVE_DELAY);
    expect(heard).toBe(1);
    edit(page, 'two');
    hide();
    await settle();
    expect(heard).toBe(2);
  });

  it('a full localStorage does not stop the record being saved, nor is it tried at every edit', async () => {
    const page = await load();
    const real = Storage.prototype.setItem;
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key: string, value: string) {
      if (key === LEGACY_KEY) throw new DOMException('Full.', 'QuotaExceededError');
      real.call(this, key, value);
    });
    edit(page, 'big');
    expect(() => hide()).not.toThrow();
    await settle();
    expect((await record(page)).composer).toBe('big');
    show();
    setItem.mockClear();
    for (const c of ['x', 'y', 'z']) {
      edit(page, c);
      await wait(page.SAVE_DELAY);
    }
    expect((await record(page)).composer).toBe('z');
    expect(scoreWrites(setItem)).toBe(0);
    expect(page.store.get().notice).toBeNull();
  });
});

describe('autosave when the library cannot be written', () => {
  it('with no library, writes localStorage at every save, as before', async () => {
    const page = await load('no library');
    expect(page.store.get().library).toBe('off');
    edit(page, 'one');
    expect(quickCopy()?.composer).not.toBe('one');
    await wait(page.SAVE_DELAY);
    expect(quickCopy()?.composer).toBe('one');
    edit(page, 'two');
    await wait(page.SAVE_DELAY);
    expect(quickCopy()?.composer).toBe('two');
    // Typing without a pause is saved within SAVE_MAX_WAIT here too.
    for (let t = 0; t <= page.SAVE_MAX_WAIT; t += 250) {
      edit(page, `at ${t}`);
      await wait(250);
    }
    expect(quickCopy()?.composer).toMatch(/^at 4\d\d\d$/);
    // And a last edit is kept when the page closes at once.
    edit(page, 'last');
    close(page);
    expect(quickCopy()?.composer).toBe('last');
    const again = await load('no library');
    expect(again.store.get().score.composer).toBe('last');
  });

  it('a visit without the library, after visits with it, still reopens what it saved', async () => {
    const page = await load();
    edit(page, 'with the library');
    close(page);
    await settle();
    // IndexedDB does not open this time: the tab's own copy (sessionStorage) is from the visit before.
    const without = await load('no library');
    expect(without.store.get().score.composer).toBe('with the library');
    edit(without, 'without it');
    close(without);
    const again = await load('no library');
    expect(again.store.get().score.composer).toBe('without it');
  });

  it('when a library write fails, writes localStorage at once and at every save until it works again', async () => {
    const page = await load();
    edit(page, 'saved');
    await wait(page.SAVE_DELAY);
    backend.fail = true;
    edit(page, 'not in the library');
    await wait(page.SAVE_DELAY);
    expect((await record(page)).composer).toBe('saved');
    expect(page.store.get().notice?.kind).toBe('error');
    expect(quickCopy()?.composer).toBe('not in the library');
    edit(page, 'nor this');
    // From now on in the save itself, not only once the library write has failed again.
    vi.advanceTimersByTime(page.SAVE_DELAY);
    expect(quickCopy()?.composer).toBe('nor this');
    await settle();
    // A page ended now, with no warning, still has the last edit: the quick copy is newer than the record.
    kill(page);
    backend.fail = false;
    const again = await load();
    expect(again.store.get().score.composer).toBe('nor this');
    expect((await record(again)).composer).toBe('nor this');
    // The library works again: back to saving records only.
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    edit(again, 'fine');
    await wait(again.SAVE_DELAY);
    edit(again, 'fine again');
    await wait(again.SAVE_DELAY);
    expect((await record(again)).composer).toBe('fine again');
    expect(scoreWrites(setItem)).toBe(0);
  });
});

describe('start-up after autosave', () => {
  it('a reload restores the last edit, made a moment before it', async () => {
    const page = await load();
    edit(page, 'before the reload');
    await wait(100);
    close(page);
    await settle();
    const again = await load();
    expect(again.store.get().score.composer).toBe('before the reload');
  });

  it('a page ended with no warning restores every edit older than the pause, from the record', async () => {
    const page = await load();
    edit(page, 'hidden once');
    hide();
    show();
    await wait(1000);
    // Later work reaches the record only: the quick copy stays as it was when the page was hidden.
    edit(page, 'later work');
    await wait(page.SAVE_DELAY);
    expect(quickCopy()?.composer).toBe('hidden once');
    kill(page);
    const again = await load();
    // The older quick copy does not replace the newer record...
    expect(again.store.get().score.composer).toBe('later work');
    await wait(again.SAVE_DELAY);
    // ...nor is it written into it afterwards.
    expect((await record(again)).composer).toBe('later work');
  });

  it('takes the quick copy when the record write did not finish before the page went away', async () => {
    const page = await load();
    edit(page, 'in the record');
    await wait(page.SAVE_DELAY);
    await wait(1000);
    // The page closes and the browser never completes the write it started.
    backend.lose = true;
    edit(page, 'only in the quick copy');
    close(page);
    await settle();
    backend.lose = false;
    expect((await backend.all())[0].composer).toBe('in the record');
    const again = await load();
    expect(again.store.get().score.composer).toBe('only in the quick copy');
    expect((await record(again)).composer).toBe('only in the quick copy');
  });

  it("a second tab's later save is not replaced by the first tab's older quick copy", async () => {
    const first = await load();
    const id = first.store.get().scoreId!;
    edit(first, 'first tab');
    close(first);
    await settle();
    await wait(1000);
    // Another tab (its own sessionStorage) edits the same score and is ended with no warning.
    const session = sessionStorage.getItem(TAB_KEY);
    sessionStorage.clear();
    const second = await load();
    expect(second.store.get().scoreId).toBe(id);
    edit(second, 'second tab');
    await wait(second.SAVE_DELAY);
    kill(second);
    // The first tab comes back (its sessionStorage restored) with its older copy.
    sessionStorage.setItem(TAB_KEY, session!);
    const back = await load();
    expect(back.store.get().score.composer).toBe('second tab');
  });
});
