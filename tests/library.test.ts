import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exampleScore } from '../src/model/example';
import { newScore } from '../src/model/score';
import type { Score } from '../src/model/types';
import {
  copyTitle,
  CURRENT_KEY,
  editedAgo,
  instrumentSummary,
  Library,
  memoryBackend,
  orderRecords,
  searchRecords,
  sortRecords,
  startLibrary,
  type KeyValue,
  type LibraryBackend,
  type ScoreRecord,
} from '../src/state/library';

function memoryStorage(seed: Record<string, string> = {}): KeyValue & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

/** A clock the test moves by hand. */
function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, tick: (ms = 1000) => (t += ms) };
}

const titled = (title: string, instruments = ['violin']): Score => newScore({ title, instruments });

describe('start-up and migration', () => {
  it('moves the old single autosaved score into the library on first run', async () => {
    const lib = new Library(memoryBackend());
    const old = titled('Old sonata');
    const kv = memoryStorage({ 'cadenza:score:v1': JSON.stringify(old) });
    const opening = await startLibrary(lib, kv, old, () => newScore());
    expect(opening.stored).toBe(true);
    expect(opening.score).toBe(old);
    expect(kv.data[CURRENT_KEY]).toBe(opening.id);
    const all = await lib.list();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: opening.id, title: 'Old sonata' });
    expect(all[0].score).toEqual(old);
    // The second start finds the same record and does not migrate again.
    const again = await startLibrary(lib, kv, old, () => newScore());
    expect(again.id).toBe(opening.id);
    expect(await lib.list()).toHaveLength(1);
  });

  it('opens the last open score, taking the newer localStorage copy when the record lags', async () => {
    const lib = new Library(memoryBackend());
    const a = await lib.create(titled('A'));
    await lib.create(titled('B'));
    const newer = { ...a.score, title: 'A, edited' };
    const kv = memoryStorage({ [CURRENT_KEY]: a.id });
    const opening = await startLibrary(lib, kv, newer, () => newScore());
    expect(opening.id).toBe(a.id);
    expect(opening.score.title).toBe('A, edited');
    expect((await lib.get(a.id))?.title).toBe('A, edited');
  });

  it('opens the most recent score when nothing is remembered, and a fresh unsaved score when the library is empty', async () => {
    const c = clock();
    const lib = new Library(memoryBackend(), c.now);
    await lib.create(titled('Older'));
    c.tick();
    const recent = await lib.create(titled('Recent'));
    const opening = await startLibrary(lib, memoryStorage(), null, () => newScore());
    expect(opening.id).toBe(recent.id);

    const empty = new Library(memoryBackend());
    const fresh = await startLibrary(empty, memoryStorage(), null, () => titled('Fresh'));
    expect(fresh.stored).toBe(false);
    expect(fresh.score.title).toBe('Fresh');
    expect(await empty.list()).toHaveLength(0);
  });
});

describe('library records', () => {
  let c: ReturnType<typeof clock>;
  let lib: Library;
  beforeEach(() => {
    c = clock();
    lib = new Library(memoryBackend(), c.now);
  });

  it('creates, renames, duplicates, deletes and restores', async () => {
    const a = await lib.create(titled('Prelude'));
    expect(a.createdAt).toBe(a.updatedAt);
    c.tick();
    const renamed = await lib.rename(a.id, 'Prelude in C');
    expect(renamed).toMatchObject({ id: a.id, title: 'Prelude in C', createdAt: a.createdAt });
    expect(renamed!.updatedAt).toBeGreaterThan(a.updatedAt);
    expect(renamed!.score.title).toBe('Prelude in C');

    c.tick();
    const copy = await lib.duplicate(a.id);
    expect(copy!.id).not.toBe(a.id);
    expect(copy!.title).toBe('Prelude in C (copy)');
    expect(copy!.score.parts).toEqual(renamed!.score.parts);
    expect(await lib.list()).toHaveLength(2);

    const gone = await lib.remove(a.id);
    expect(gone?.title).toBe('Prelude in C');
    expect((await lib.list()).map((r) => r.id)).toEqual([copy!.id]);
    await lib.restore(gone!);
    const back = await lib.get(a.id);
    expect(back).toEqual(gone);
  });

  it('names copies of untitled scores', () => {
    expect(copyTitle('')).toBe('Untitled score (copy)');
  });

  it('saves into the right record and keeps the creation time', async () => {
    const a = await lib.create(titled('A'));
    const b = await lib.create(titled('B'));
    c.tick(5000);
    await lib.save(b.id, { ...b.score, composer: 'Clara' });
    expect((await lib.get(b.id))?.composer).toBe('Clara');
    expect((await lib.get(b.id))?.createdAt).toBe(b.createdAt);
    expect((await lib.get(a.id))?.composer).toBe('');
    // Saving under a new id creates the record (a fresh score's first edit).
    await lib.save('fresh', titled('New'));
    expect((await lib.get('fresh'))?.title).toBe('New');
  });

  it('runs operations in order, so a pending save lands before a delete', async () => {
    const a = await lib.create(titled('A'));
    void lib.save(a.id, { ...a.score, title: 'A, last edit' });
    const gone = await lib.remove(a.id);
    expect(gone?.title).toBe('A, last edit');
    expect(await lib.get(a.id)).toBeUndefined();
  });
});

describe('sorting, search and labels', () => {
  const rec = (title: string, updatedAt: number, score: Score = titled(title)): ScoreRecord => ({
    id: title,
    title,
    composer: score.composer,
    createdAt: 0,
    updatedAt,
    score,
  });

  it('sorts by last edited, newest first', () => {
    const sorted = sortRecords([rec('a', 1), rec('b', 3), rec('c', 2)]);
    expect(sorted.map((r) => r.title)).toEqual(['b', 'c', 'a']);
  });

  it('orders by title or composer, unnamed ones last', () => {
    const r = (title: string, composer: string, updatedAt: number): ScoreRecord => ({ ...rec(title, updatedAt), composer });
    const list = [r('beta', 'Mozart', 1), r('', 'Bach', 4), r('Alpha', '', 2), r('gamma', 'bach', 3)];
    expect(orderRecords(list, 'title').map((x) => x.title)).toEqual(['Alpha', 'beta', 'gamma', '']);
    expect(orderRecords(list, 'composer').map((x) => x.title)).toEqual(['gamma', '', 'beta', 'Alpha']);
    expect(orderRecords(list, 'recent').map((x) => x.title)).toEqual(['', 'gamma', 'Alpha', 'beta']);
  });

  it('lists in last-edited order from the library', async () => {
    const c = clock();
    const backend: LibraryBackend = memoryBackend();
    const lib = new Library(backend, c.now);
    const first = await lib.create(titled('First'));
    c.tick();
    await lib.create(titled('Second'));
    c.tick();
    await lib.save(first.id, first.score);
    expect((await lib.list()).map((r) => r.title)).toEqual(['First', 'Second']);
  });

  it('searches titles, composers and instruments, every word', () => {
    const ode = rec('Ode to Joy', 1, exampleScore());
    const records = [ode, rec('Cello suite', 2, titled('Cello suite', ['cello'])), rec('Piano piece', 3, titled('Piano piece', ['piano']))];
    expect(searchRecords(records, 'beethoven').map((r) => r.title)).toEqual(['Ode to Joy']);
    expect(searchRecords(records, 'CELLO').map((r) => r.title)).toEqual(['Ode to Joy', 'Cello suite']);
    expect(searchRecords(records, 'cello suite').map((r) => r.title)).toEqual(['Cello suite']);
    expect(searchRecords(records, '  ')).toHaveLength(3);
  });

  it('summarises instruments, counting a piano once', () => {
    expect(instrumentSummary(titled('x', ['piano']))).toBe('Piano');
    expect(instrumentSummary(titled('x', ['violin', 'piano']))).toBe('Violin and Piano');
    expect(instrumentSummary(titled('x', ['violin', 'viola', 'cello', 'piano', 'flute']))).toBe('Violin, Viola and 3 more');
  });

  it('says when a score was last edited', () => {
    const now = new Date(2026, 11, 18, 12, 0).getTime();
    expect(editedAgo(now - 20_000, now)).toBe('Edited just now');
    expect(editedAgo(now - 60_000, now)).toBe('Edited 1 minute ago');
    expect(editedAgo(now - 5 * 60_000, now)).toBe('Edited 5 minutes ago');
    expect(editedAgo(now - 3 * 3600_000, now)).toBe('Edited 3 hours ago');
    expect(editedAgo(now - 30 * 3600_000, now)).toBe('Edited yesterday');
    expect(editedAgo(now - 3 * 86400_000, now)).toBe('Edited 3 days ago');
    expect(editedAgo(new Date(2026, 11, 4, 9).getTime(), now)).toBe('Edited 4 Dec 2026');
  });
});

describe('the editor and the library', () => {
  it('migrates, autosaves the open score into its record, and starts a fresh history per score', async () => {
    // The single score autosaved by earlier versions, found at start-up.
    localStorage.setItem('cadenza:score:v1', JSON.stringify(titled('Legacy')));
    const { store } = await import('../src/state/store');
    const scores = await import('../src/state/scores');
    const backend = memoryBackend();
    await scores.startScores(async () => backend);
    // Read through the editor's library, so reads wait for its pending writes.
    const lib = { get: async (id: string) => (await scores.listScores()).find((r) => r.id === id), list: () => scores.listScores() };
    const s0 = store.get();
    expect(s0.library).toBe('on');
    expect(s0.score.title).toBe('Legacy');
    const firstId = s0.scoreId!;
    expect((await lib.get(firstId))?.title).toBe('Legacy');
    expect(localStorage.getItem(CURRENT_KEY)).toBe(firstId);

    // A new score is added and opened; the first one stays in the library.
    expect(scores.openInLibrary(titled('Second'))).toBe(true);
    const secondId = store.get().scoreId!;
    expect(secondId).not.toBe(firstId);
    expect(store.get().score.title).toBe('Second');
    expect(store.get().past).toEqual([]);

    // An edit is still waiting for the debounced autosave when the user switches back:
    // it lands in the second score's record, not the first's.
    store.set({ score: { ...store.get().score, composer: 'Fanny' }, past: [{ score: store.get().score, selection: null }] });
    await scores.openScoreById(firstId);
    expect(store.get().scoreId).toBe(firstId);
    expect(store.get().score.title).toBe('Legacy');
    expect(store.get().past).toEqual([]);
    expect((await lib.get(secondId))?.composer).toBe('Fanny');
    expect((await lib.get(firstId))?.composer).toBe('');

    // Editing the first score now writes to its own record only.
    store.set({ score: { ...store.get().score, title: 'Legacy, edited' } });
    store.saveNow();
    expect((await lib.get(firstId))?.title).toBe('Legacy, edited');
    expect((await lib.get(secondId))?.title).toBe('Second');
    // The localStorage copy follows when the page is hidden or closed (tests/autosave.test.ts), not at every save.
    window.dispatchEvent(new Event('pagehide'));
    expect(JSON.parse(localStorage.getItem('cadenza:score:v1')!).title).toBe('Legacy, edited');

    // Deleting the open score opens the most recent other one; undo brings it back and reopens it.
    const removed = await scores.deleteScore(firstId);
    expect(removed?.wasOpen).toBe(true);
    expect(store.get().scoreId).toBe(secondId);
    await scores.restoreScore(removed!);
    expect(store.get().scoreId).toBe(firstId);
    expect((await lib.list()).map((r) => r.title).sort()).toEqual(['Legacy, edited', 'Second']);
  });

  describe('opening while someone is already typing', () => {
    /** The page as it opens on `saved` (or nothing), with `during` done before the library is ready. */
    async function open(saved: Score | null, records: ScoreRecord[], during: (store: typeof import('../src/state/store').store) => void) {
      vi.resetModules();
      localStorage.clear();
      sessionStorage.clear();
      if (saved) localStorage.setItem('cadenza:score:v1', JSON.stringify(saved));
      if (records.length) {
        localStorage.setItem(CURRENT_KEY, records[0].id);
        // The page's own copy is no newer than the record.
        localStorage.setItem('cadenza:library:savedAt', '1');
      }
      const { store } = await import('../src/state/store');
      const scores = await import('../src/state/scores');
      await scores.startScores(async () => {
        during(store);
        return memoryBackend(records);
      });
      const list = async () => (await scores.listScores()).map((r) => `${r.id === store.get().scoreId ? '> ' : ''}${r.title}/${r.composer}`).sort();
      return { store, list };
    }
    const type = (store: typeof import('../src/state/store').store) => {
      const { score, selection } = store.get();
      store.set({ score: { ...score, composer: 'typed' }, past: [{ score, selection }] });
    };
    const record = (score: Score): ScoreRecord => ({ id: 'a', title: score.title, composer: score.composer, createdAt: 1, updatedAt: 1, score }) as ScoreRecord;

    it('keeps what was typed in a new score, and can undo it', async () => {
      const { store, list } = await open(null, [], type);
      expect(store.get().score.composer).toBe('typed');
      expect(store.get().past).toHaveLength(1);
      expect(await list()).toEqual([expect.stringMatching(/^> .*\/typed$/)]);
    });

    it('saves it in the score it was typed in', async () => {
      const saved = titled('Mine');
      const { store, list } = await open(saved, [record(saved)], type);
      expect(store.get().scoreId).toBe('a');
      expect(await list()).toEqual(['> Mine/typed']);
    });

    it('never writes over a stored score it was not typed in', async () => {
      const newer = titled('Newer in another tab');
      expect(await (await open(titled('Mine'), [record(newer)], type)).list()).toEqual(['> Mine/typed', 'Newer in another tab/']);
      const saved = titled('Mine');
      expect(await (await open(saved, [record(saved)], (store) => store.set({ score: titled('Imported') }))).list()).toEqual(['> Imported/', 'Mine/']);
    });
  });
});
