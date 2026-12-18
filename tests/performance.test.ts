import { describe, expect, it } from 'vitest';
import { exampleScore } from '../src/model/example';
import {
  advanceScroll,
  barStartTimes,
  clampPos,
  clampScrollSpeed,
  fitScale,
  followPage,
  halfSplit,
  lastPos,
  pageLabel,
  pageOfBar,
  pagesPerView,
  scrollAt,
  scrollKeys,
  scrollRate,
  START,
  timeAtBar,
  timeAtScroll,
  turnPage,
  visiblePages,
  type PerfPos,
  type TurnOptions,
} from '../src/model/performance';
import { newScore } from '../src/model/score';
import {
  addEntry,
  cleanSetlist,
  makeSetlist,
  moveEntry,
  removeEntry,
  renameSetlist,
  setEntryView,
  setlistPosition,
  sortSetlists,
  stepEntry,
  type Setlist,
} from '../src/model/setlists';
import { Library, makeBackup, memoryBackend, memorySetlists, parseBackup, type ChannelLike, type LibraryChange } from '../src/state/library';
import type { Score } from '../src/model/types';

const ONE: TurnOptions = { perView: 1, halfTurns: false };
const HALF: TurnOptions = { perView: 1, halfTurns: true };
const TWO: TurnOptions = { perView: 2, halfTurns: false };

/** Every position from the start, turning forward until nothing is left. */
function walk(total: number, opts: TurnOptions): PerfPos[] {
  const out: PerfPos[] = [START];
  for (let next = turnPage(START, 1, total, opts); next; next = turnPage(next, 1, total, opts)) out.push(next);
  return out;
}

describe('page turns', () => {
  it('turns one page at a time and stops at either end', () => {
    expect(walk(3, ONE)).toEqual([
      { page: 0, half: false },
      { page: 1, half: false },
      { page: 2, half: false },
    ]);
    expect(turnPage({ page: 2, half: false }, 1, 3, ONE)).toBeNull();
    expect(turnPage(START, -1, 3, ONE)).toBeNull();
    expect(turnPage({ page: 2, half: false }, -1, 3, ONE)).toEqual({ page: 1, half: false });
    expect(turnPage(START, 1, 0, ONE)).toBeNull();
  });

  it('turns two pages at a time side by side', () => {
    expect(walk(5, TWO).map((p) => p.page)).toEqual([0, 2, 4]);
    expect(visiblePages({ page: 4, half: false }, 5, 2)).toEqual([4]);
    expect(visiblePages({ page: 2, half: false }, 5, 2)).toEqual([2, 3]);
    expect(turnPage({ page: 1, half: false }, -1, 5, TWO)).toEqual({ page: 0, half: false });
    expect(turnPage(START, -1, 5, TWO)).toBeNull();
    expect(lastPos(5, TWO)).toEqual({ page: 3, half: false });
    expect(lastPos(5, ONE)).toEqual({ page: 4, half: false });
  });

  it('labels what is on screen', () => {
    expect(pageLabel({ page: 2, half: false }, 8, 1)).toBe('Page 3 of 8');
    expect(pageLabel({ page: 2, half: false }, 8, 2)).toBe('Pages 3–4 of 8');
    expect(pageLabel({ page: 2, half: true }, 8, 1)).toBe('Pages 3–4 of 8');
    expect(pageLabel(START, 0, 1)).toBe('No pages');
  });

  it('keeps a position inside the score when the page count or layout changes', () => {
    expect(clampPos({ page: 9, half: true }, 3, HALF)).toEqual({ page: 2, half: false });
    expect(clampPos({ page: 1, half: true }, 3, ONE)).toEqual({ page: 1, half: false });
    expect(clampPos({ page: Infinity, half: false }, 4, ONE)).toEqual({ page: 3, half: false });
    expect(clampPos({ page: -2, half: false }, 4, ONE)).toEqual(START);
  });
});

describe('half-page turns', () => {
  it('step through each page in halves: whole page, then its bottom over the next top', () => {
    expect(walk(3, HALF)).toEqual([
      { page: 0, half: false },
      { page: 0, half: true },
      { page: 1, half: false },
      { page: 1, half: true },
      { page: 2, half: false },
    ]);
    // The last page has no next page to show beneath it.
    expect(turnPage({ page: 2, half: false }, 1, 3, HALF)).toBeNull();
    expect(visiblePages({ page: 1, half: true }, 3, 1)).toEqual([1, 2]);
  });

  it('go back the same way', () => {
    expect(turnPage({ page: 1, half: false }, -1, 3, HALF)).toEqual({ page: 0, half: true });
    expect(turnPage({ page: 0, half: true }, -1, 3, HALF)).toEqual({ page: 0, half: false });
    expect(turnPage(START, -1, 3, HALF)).toBeNull();
  });

  it('are whole turns with two pages on screen', () => {
    expect(turnPage(START, 1, 4, { perView: 2, halfTurns: true })).toEqual({ page: 2, half: false });
  });

  it('cut each page between the systems nearest its middle', () => {
    const systems = [
      { top: 0.1, bottom: 0.3 },
      { top: 0.35, bottom: 0.45 },
      { top: 0.55, bottom: 0.7 },
      { top: 0.75, bottom: 0.9 },
    ];
    expect(halfSplit(systems)).toBeCloseTo(0.5);
    expect(halfSplit([{ top: 0.1, bottom: 0.9 }])).toBe(0.5);
    expect(halfSplit([])).toBe(0.5);
    // Never so near an edge that one half is a sliver.
    expect(halfSplit([{ top: 0, bottom: 0.05 }, { top: 0.1, bottom: 0.95 }])).toBe(0.2);
  });
});

describe('pages on the screen', () => {
  const A4 = { w: 210, h: 297 };
  it('fit the screen', () => {
    expect(fitScale(420, 297, A4.w, A4.h, 1)).toBe(1);
    expect(fitScale(420, 297, A4.w, A4.h, 2)).toBe(1);
    expect(fitScale(210, 1000, A4.w, A4.h, 1)).toBe(1);
  });

  it('show two pages on a landscape tablet or desktop and one on an upright phone', () => {
    expect(pagesPerView(1360, 860, A4.w, A4.h)).toBe(2);
    expect(pagesPerView(1024, 768, A4.w, A4.h)).toBe(2);
    expect(pagesPerView(390, 800, A4.w, A4.h)).toBe(1);
    expect(pagesPerView(768, 1024, A4.w, A4.h)).toBe(1);
    expect(pagesPerView(1360, 860, A4.w, A4.h, 'one')).toBe(1);
    expect(pagesPerView(390, 800, A4.w, A4.h, 'two')).toBe(2);
    // A one-page score shows one page whatever the setting.
    expect(pagesPerView(1360, 860, A4.w, A4.h, 'two', 1)).toBe(1);
  });
});

describe('following playback', () => {
  const systems = [
    { page: 0, firstMeasure: 0, lastMeasure: 3 },
    { page: 0, firstMeasure: 4, lastMeasure: 7 },
    { page: 1, firstMeasure: 8, lastMeasure: 11 },
    { page: 2, firstMeasure: 12, lastMeasure: 15 },
  ];
  it('finds the page a bar is on', () => {
    expect(pageOfBar(systems, 5)).toBe(0);
    expect(pageOfBar(systems, 12)).toBe(2);
    expect(pageOfBar(systems, 99)).toBeNull();
  });

  it('turns only when the bar is off screen', () => {
    expect(followPage(START, 0, 3, ONE)).toBe(START);
    expect(followPage(START, 2, 3, ONE)).toEqual({ page: 2, half: false });
    const spread = { page: 0, half: false };
    expect(followPage(spread, 1, 4, TWO)).toBe(spread);
    expect(followPage(spread, 3, 4, TWO)).toEqual({ page: 2, half: false });
  });

  it('uses half turns when they are on', () => {
    expect(followPage(START, 0, 3, HALF, true)).toEqual({ page: 0, half: true });
    expect(followPage({ page: 0, half: true }, 1, 3, HALF, false)).toEqual({ page: 1, half: false });
    // The last page has nothing under it.
    expect(followPage({ page: 2, half: false }, 2, 3, HALF, true)).toEqual({ page: 2, half: false });
  });
});

describe('auto-scroll', () => {
  const score = (): Score => newScore({ title: 'Scroll', instruments: ['violin'], bars: 8 });

  it('times bars from the tempo', () => {
    const s = { ...score(), tempo: 120 };
    const times = barStartTimes(s);
    expect(times).toHaveLength(s.bars.length + 1);
    // 4/4 at 120: two seconds a bar.
    expect(times[1]).toBeCloseTo(2);
    expect(times[8]).toBeCloseTo(16);
    expect(timeAtBar(times, s, 2, 0)).toBeCloseTo(4);
    expect(timeAtBar(times, s, 2, s.bars[2] ? 2 * 10080 : 0)).toBeCloseTo(5);
    // Twice as fast: half the time.
    expect(barStartTimes({ ...s, tempo: 240 })[8]).toBeCloseTo(8);
  });

  it('reaches each system as its first bar starts', () => {
    const systems = [
      { top: 0, bottom: 100, firstMeasure: 0 },
      { top: 120, bottom: 220, firstMeasure: 4 },
    ];
    const times = [0, 2, 4, 6, 8, 10, 12, 14, 16];
    const keys = scrollKeys(systems, times, 20);
    expect(keys).toEqual([
      { t: 0, y: 0 },
      { t: 8, y: 100 },
      { t: 16, y: 200 },
    ]);
    expect(scrollAt(keys, 4)).toBeCloseTo(50);
    expect(scrollAt(keys, 8)).toBeCloseTo(100);
    expect(scrollAt(keys, 99)).toBe(200);
    expect(timeAtScroll(keys, 150)).toBeCloseTo(12);
    expect(timeAtScroll(keys, scrollAt(keys, 5.5))).toBeCloseTo(5.5);
    expect(scrollRate(keys, 4, 1)).toBeCloseTo(12.5);
    expect(scrollRate(keys, 4, 2)).toBeCloseTo(25);
    expect(scrollRate(keys, 20, 1)).toBe(0);
  });

  it('goes at the chosen speed, pauses, and stops at the end', () => {
    expect(advanceScroll(10, 0.5, 1, false)).toBeCloseTo(10.5);
    expect(advanceScroll(10, 0.5, 2, false)).toBeCloseTo(11);
    expect(advanceScroll(10, 0.5, 0.5, false)).toBeCloseTo(10.25);
    expect(advanceScroll(10, 0.5, 1, true)).toBe(10);
    expect(advanceScroll(10, 5, 1, false, 12)).toBe(12);
    expect(clampScrollSpeed(9)).toBe(3);
    expect(clampScrollSpeed(0)).toBe(0.25);
    expect(clampScrollSpeed(1.07)).toBe(1.05);
    expect(clampScrollSpeed(Number.NaN)).toBe(1);
  });

  it('works on the example score', () => {
    const s = exampleScore();
    const times = barStartTimes(s);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1]);
  });
});

describe('setlists', () => {
  let n = 0;
  const id = () => `e${++n}`;
  const list = (): Setlist => makeSetlist('s1', '  Sunday  ', 100, ['a', 'b', 'c'], id);

  it('keep scores in order, and reorder, add and remove them', () => {
    const l = list();
    expect(l.name).toBe('Sunday');
    expect(l.entries.map((e) => e.scoreId)).toEqual(['a', 'b', 'c']);
    const [ea, , ec] = l.entries;
    const moved = moveEntry(l, ec.id, 0, 200);
    expect(moved.entries.map((e) => e.scoreId)).toEqual(['c', 'a', 'b']);
    expect(moved.updatedAt).toBe(200);
    expect(moveEntry(moved, ea.id, 99, 300).entries.map((e) => e.scoreId)).toEqual(['c', 'b', 'a']);
    expect(moveEntry(l, 'nope', 0, 300)).toBe(l);
    const added = addEntry(l, { id: 'x', scoreId: 'a' }, 400, 1);
    expect(added.entries.map((e) => e.scoreId)).toEqual(['a', 'a', 'b', 'c']);
    expect(removeEntry(added, ea.id, 500).entries.map((e) => e.id)).toEqual(['x', l.entries[1].id, ec.id]);
    expect(renameSetlist(l, '  ', 50)).toMatchObject({ name: 'Setlist', updatedAt: 101 });
    const parted = setEntryView(l, ea.id, 'p2', 600);
    expect(parted.entries[0]).toEqual({ id: ea.id, scoreId: 'a', view: 'p2' });
    expect(setEntryView(parted, ea.id, 'all', 700).entries[0]).toEqual({ id: ea.id, scoreId: 'a' });
  });

  it('step over scores that are no longer in the library', () => {
    const l = list();
    const has = (s: string) => s !== 'b';
    expect(stepEntry(l, 0, 1, has)).toBe(2);
    expect(stepEntry(l, 2, 1, has)).toBeNull();
    expect(stepEntry(l, 2, -1, has)).toBe(0);
    expect(stepEntry(l, -1, 1, has)).toBe(0);
    expect(setlistPosition(l, 1)).toBe('2 of 3 · Sunday');
  });

  it('sort by name and read damaged files carefully', () => {
    const a = makeSetlist('1', 'Zebra', 1);
    const b = makeSetlist('2', 'Alpha', 2);
    expect(sortSetlists([a, b]).map((l) => l.name)).toEqual(['Alpha', 'Zebra']);
    expect(cleanSetlist(null)).toBeNull();
    expect(cleanSetlist({ name: 'No id' })).toBeNull();
    expect(cleanSetlist({ id: 'x', entries: [{ id: 'e', scoreId: 'a', view: 'all' }, { id: 'f' }, 7], updatedAt: 5 })).toEqual({
      id: 'x',
      name: 'Setlist',
      entries: [{ id: 'e', scoreId: 'a' }],
      createdAt: 5,
      updatedAt: 5,
    });
  });
});

describe('setlists in the library', () => {
  const score = (title: string): Score => newScore({ title, instruments: ['violin'] });

  it('are kept, removed, and announced to other tabs', async () => {
    const heard: unknown[] = [];
    const channel: ChannelLike = { postMessage: (m) => heard.push(m), onmessage: null };
    const lib = new Library(memoryBackend(), () => 1000, memorySetlists()).attach(channel);
    await lib.saveSetlist(makeSetlist('s1', 'Gig', 1, ['a']));
    await lib.saveSetlist(makeSetlist('s2', 'Audition', 2));
    expect((await lib.setlists()).map((l) => l.name)).toEqual(['Audition', 'Gig']);
    expect(heard).toContainEqual(expect.objectContaining({ type: 'setlists', id: 's1' }));
    expect((await lib.removeSetlist('s2'))?.name).toBe('Audition');
    expect(await lib.removeSetlist('s2')).toBeUndefined();
    expect((await lib.setlists()).map((l) => l.id)).toEqual(['s1']);

    // Another tab hears the change.
    const other = new Library(memoryBackend());
    const changes: LibraryChange[] = [];
    const otherChannel: ChannelLike = { postMessage: () => undefined, onmessage: null };
    other.attach(otherChannel).onRemoteChange((c) => changes.push(c));
    otherChannel.onmessage?.({ data: heard[0] });
    expect(changes).toEqual([expect.objectContaining({ type: 'setlists', id: 's1' })]);
  });

  it('travel in the backup file and come back on restore (newer copy wins)', async () => {
    const lib = new Library(memoryBackend(), () => 5000, memorySetlists());
    const a = await lib.create(score('One'));
    const b = await lib.create(score('Two'));
    const gig = makeSetlist('gig', 'Gig', 10, [b.id, a.id], () => Math.random().toString(36));
    await lib.saveSetlist(gig);
    const file = JSON.stringify(await lib.backup());

    const { backup, damaged } = parseBackup(file, () => undefined);
    expect(damaged).toBe(0);
    expect(backup.setlists).toEqual([gig]);

    // A fresh device: scores and the setlist arrive, in order.
    const fresh = new Library(memoryBackend(), () => 6000, memorySetlists());
    const report = await fresh.restoreBackup(backup);
    expect(report.added.length).toBe(2);
    expect(report.setlists).toBe(1);
    const [restored] = await fresh.setlists();
    expect(restored.entries.map((e) => e.scoreId)).toEqual([b.id, a.id]);

    // The same backup again changes nothing; a newer copy of the setlist replaces the older one.
    expect((await fresh.restoreBackup(backup)).setlists).toBe(0);
    const newer = renameSetlist(gig, 'Gig (late)', 99);
    expect((await fresh.restoreBackup({ ...backup, scores: [], setlists: [newer] })).setlists).toBe(1);
    expect((await fresh.setlists())[0].name).toBe('Gig (late)');
    const older = { ...gig, name: 'Old', updatedAt: 1 };
    await fresh.restoreBackup({ ...backup, scores: [], setlists: [older] });
    expect((await fresh.setlists())[0].name).toBe('Gig (late)');
  });

  it('leave old backups alone: no setlists field when there are none, and old files still load', () => {
    const plain = makeBackup([], 1);
    expect('setlists' in plain).toBe(false);
    const { backup } = parseBackup(JSON.stringify({ format: 'cadenza-library', version: 1, exportedAt: 1, scores: [] }), () => undefined);
    expect(backup.setlists).toBeUndefined();
    const { backup: mixed } = parseBackup(JSON.stringify({ format: 'cadenza-library', version: 1, exportedAt: 1, scores: [], setlists: [{ id: 'ok', name: 'Ok', entries: [] }, { broken: true }] }), () => undefined);
    expect(mixed.setlists?.map((l) => l.id)).toEqual(['ok']);
  });
});
