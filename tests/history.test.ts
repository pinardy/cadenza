import { beforeEach, describe, expect, it, vi } from 'vitest';
import { enterNote } from '../src/model/edit';
import { exampleScore } from '../src/model/example';
import { firstSelection, newScore } from '../src/model/score';
import type { Pitch, Score, Selection } from '../src/model/types';
import { decodeHistory, encodeHistory, fitHistory, memoryHistories, type History, type StoredHistory } from '../src/state/history';
import { memoryBackend, memorySetlists, type LibraryBackend } from '../src/state/library';
import type { Snapshot } from '../src/state/store';

const Q = { base: 'q', dots: 0 } as const;
const pitch = (step: Pitch['step']): Pitch => ({ step, alter: 0, octave: 4 });

/** A history as the editor builds it: each step enters one note, sharing every untouched measure. */
function typed(score: Score, steps: Pitch['step'][]): History {
  const past: Snapshot[] = [];
  let present: Snapshot = { score, selection: firstSelection(score) };
  for (const step of steps) {
    const res = enterNote(present.score, present.selection!, [pitch(step)], Q);
    expect(res).not.toBeNull();
    past.push(present);
    present = { score: res!.score, selection: res!.selection };
  }
  return { present, past, future: [] };
}

/** As IndexedDB would hand it back: a structured clone, no shared objects. */
const roundTrip = (h: StoredHistory): StoredHistory => JSON.parse(JSON.stringify(h)) as StoredHistory;

describe('storing the undo history', () => {
  it('round-trips every snapshot and selection, storing each distinct measure once', () => {
    const start = exampleScore();
    const h = typed(start, ['C', 'D', 'E', 'F', 'G']);
    // Two undone steps wait to be redone.
    const history: History = { present: h.past[3], past: h.past.slice(0, 3), future: [h.past[4], h.present] };
    const stored = roundTrip(encodeHistory('id1', history));
    const back = decodeHistory(stored)!;
    expect(back).not.toBeNull();
    expect(back.present).toEqual(history.present);
    expect(back.past).toEqual(history.past);
    expect(back.future).toEqual(history.future);
    expect(back.past[1].selection).toEqual(history.past[1].selection);
    // Sharing comes back: a measure no step touched is one object in every snapshot.
    const last = start.parts.length - 1;
    expect(back.past[0].score.parts[last].measures[3]).toBe(back.future[1].score.parts[last].measures[3]);
    // Far smaller than writing every snapshot out.
    const naive = JSON.stringify([history.present, ...history.past, ...history.future]).length;
    expect(JSON.stringify(stored).length).toBeLessThan(naive / 3);
  });

  it('leaves out the steps farthest from the present when the history is too big', () => {
    const h = typed(newScore({ instruments: ['violin'], bars: 4 }), ['C', 'D', 'E', 'F', 'G', 'A', 'B', 'C']);
    const full = encodeHistory('x', h);
    const size = (s: StoredHistory) => s.chunks.reduce((n, c) => n + c.length, 0);
    const capped = encodeHistory('x', h, Math.floor(size(full) * 0.7));
    expect(capped.past.length).toBeGreaterThan(0);
    expect(capped.past.length).toBeLessThan(h.past.length);
    const back = decodeHistory(roundTrip(capped))!;
    // The newest steps are the ones kept.
    expect(back.past).toEqual(h.past.slice(-capped.past.length));
    expect(back.present).toEqual(h.present);
  });

  it('drops a damaged history', () => {
    const stored = roundTrip(encodeHistory('x', typed(newScore({ instruments: ['violin'] }), ['C', 'D'])));
    expect(decodeHistory(null)).toBeNull();
    expect(decodeHistory({ ...stored, format: 2 })).toBeNull();
    expect(decodeHistory({ ...stored, past: [{ ...stored.past[0], s: 999 }] })).toBeNull();
    expect(decodeHistory({ ...stored, chunks: stored.chunks.map((c, i) => (i === stored.present.s ? '{oops' : c)) })).toBeNull();
    // A score that does not pass the score file check: a part with one bar too few.
    const bad = roundTrip(stored);
    bad.past[0].p[0][1].pop();
    expect(decodeHistory(bad)).toBeNull();
    expect(decodeHistory({ ...stored, present: { ...stored.present, sel: { partId: 3 } } })).toBeNull();
  });

  it('fits only the score it was saved with (a rename becomes one more step)', () => {
    const h = typed(newScore({ instruments: ['violin'] }), ['C', 'D']);
    const sel: Selection | null = h.present.selection;
    const copy = JSON.parse(JSON.stringify(h.present.score)) as Score;
    expect(fitHistory(h, copy, sel)?.past).toHaveLength(2);
    const renamed = fitHistory(h, { ...copy, title: 'Renamed' }, sel)!;
    expect(renamed.past).toHaveLength(3);
    expect(renamed.past[2].score).toBe(h.present.score);
    expect(fitHistory(h, { ...copy, composer: 'Someone else' }, sel)).toBeNull();
  });
});

describe('the undo history across a reload', () => {
  // The same "disk" across reloads: library records, histories, and local/session storage (jsdom keeps them).
  let backend: LibraryBackend;
  let histories: ReturnType<typeof memoryHistories>;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    backend = memoryBackend();
    histories = memoryHistories();
  });

  /** A page load: fresh modules, started on the same storage. */
  async function load() {
    vi.resetModules();
    const { store } = await import('../src/state/store');
    const scores = await import('../src/state/scores');
    const commands = await import('../src/state/commands');
    await scores.startScores(async () => backend, () => null, async () => memorySetlists(), async () => histories);
    await settle(scores);
    return { store, scores, commands };
  }

  /** Let the library and the history writes finish. */
  async function settle(scores: typeof import('../src/state/scores')) {
    await scores.listScores();
    await new Promise((r) => setTimeout(r, 0));
  }

  /** What leaving the page does: save the score and its history now. */
  async function leave(page: Awaited<ReturnType<typeof load>>) {
    page.store.saveNow();
    page.scores.flushHistory();
    await settle(page.scores);
  }

  const notes = (score: Score) => score.parts[0].measures[0].events.filter((e) => e.pitches.length).map((e) => e.pitches[0].step).join('');

  it('keeps undo and redo per score, after a reload', async () => {
    let page = await load();
    const firstId = page.store.get().scoreId!;
    for (const step of ['C', 'D', 'E'] as const) page.commands.enterLetter(step);
    page.commands.undo();
    expect(notes(page.store.get().score)).toBe('CD');
    await leave(page);
    expect(histories.map.has(firstId)).toBe(true);

    page = await load();
    let s = page.store.get();
    expect(s.scoreId).toBe(firstId);
    expect(notes(s.score)).toBe('CD');
    expect(s.past).toHaveLength(2);
    expect(s.future).toHaveLength(1);
    page.commands.redo();
    expect(notes(page.store.get().score)).toBe('CDE');
    page.commands.undo();
    page.commands.undo();
    expect(notes(page.store.get().score)).toBe('C');
    // The selection of a snapshot comes back as an event of that score.
    expect(page.store.get().selection?.eventId).toBeTruthy();

    // A second score has a history of its own.
    page.scores.openInLibrary(newScore({ title: 'Second', instruments: ['flute'] }));
    const secondId = page.store.get().scoreId!;
    expect(page.store.get().past).toEqual([]);
    page.commands.enterLetter('G');
    await leave(page);

    page = await load();
    expect(page.store.get().scoreId).toBe(secondId);
    expect(page.store.get().past).toHaveLength(1);
    await page.scores.openScoreById(firstId);
    await settle(page.scores);
    s = page.store.get();
    expect(notes(s.score)).toBe('C');
    expect(s.past).toHaveLength(1);
    expect(s.future).toHaveLength(2);
    await page.scores.openScoreById(secondId);
    await settle(page.scores);
    expect(page.store.get().past).toHaveLength(1);
    page.commands.undo();
    expect(notes(page.store.get().score)).toBe('');
  });

  it('drops a history that no longer fits the stored score, or is damaged', async () => {
    let page = await load();
    const id = page.store.get().scoreId!;
    page.commands.enterLetter('C');
    page.commands.enterLetter('D');
    await leave(page);

    // Another tab saved a different version of the score (its history not written yet).
    const record = (await backend.get(id))!;
    await backend.put({ ...record, updatedAt: record.updatedAt + 10, score: { ...record.score, composer: 'Other tab' } });
    sessionStorage.clear();
    localStorage.removeItem('cadenza:score:v1');
    page = await load();
    expect(page.store.get().score.composer).toBe('Other tab');
    expect(page.store.get().past).toEqual([]);

    // A damaged record is ignored too, and replaced at the next edit.
    histories.map.set(id, { ...histories.map.get(id)!, chunks: ['not json'] });
    page = await load();
    expect(page.store.get().past).toEqual([]);
    page.commands.enterLetter('E');
    await leave(page);
    page = await load();
    expect(page.store.get().past).toHaveLength(1);
  });

  it('removes the history with a deleted score, and puts it back when the delete is undone; copies start fresh', async () => {
    let page = await load();
    const id = page.store.get().scoreId!;
    page.commands.enterLetter('C');
    await leave(page);
    const copy = await page.scores.duplicateScore(id);
    await settle(page.scores);
    expect(histories.map.has(copy!.id)).toBe(false);

    const removed = await page.scores.deleteScore(id);
    await settle(page.scores);
    expect(histories.map.has(id)).toBe(false);
    await page.scores.restoreScore(removed!);
    await settle(page.scores);
    expect(page.store.get().scoreId).toBe(id);
    expect(page.store.get().past).toHaveLength(1);

    // Renamed from the Scores sheet while another score is open: the rename is one more step.
    await page.scores.openScoreById(copy!.id);
    await page.scores.renameScore(id, 'Renamed');
    await page.scores.openScoreById(id);
    await settle(page.scores);
    page = await load();
    expect(page.store.get().score.title).toBe('Renamed');
    expect(page.store.get().past).toHaveLength(2);
    page.commands.undo();
    expect(page.store.get().score.title).not.toBe('Renamed');
    expect(notes(page.store.get().score)).toBe('C');
  });

  it('does nothing without IndexedDB', async () => {
    vi.resetModules();
    const { store } = await import('../src/state/store');
    const scores = await import('../src/state/scores');
    const commands = await import('../src/state/commands');
    await scores.startScores(async () => backend, () => null, async () => memorySetlists(), async () => null);
    commands.enterLetter('C');
    scores.flushHistory();
    expect(store.get().past).toHaveLength(1);
    expect(histories.map.size).toBe(0);
  });
});
