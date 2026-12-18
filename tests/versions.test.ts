import { describe, expect, it } from 'vitest';
import { addComment, allComments, findComment, initials, removeComment, updateComment } from '../src/model/comments';
import * as edit from '../src/model/edit';
import { exampleScore } from '../src/model/example';
import { newScore } from '../src/model/score';
import { barAtOffset, keyName, timelineBars, timelineOffsets } from '../src/model/timeline';
import type { NoteEvent, Score, ScoreComment } from '../src/model/types';
import {
  alignBars,
  changedBarKeys,
  changeLabel,
  cleanVersions,
  describeKinds,
  diffScores,
  groupByStaff,
  matchSequences,
  measureKinds,
  mergeVersions,
  nextVersionName,
  type ScoreVersion,
} from '../src/model/versions';
import { Library, makeBackup, memoryBackend, parseBackup } from '../src/state/library';
import { parseNative } from '../src/io/files';
import { toMusicXml } from '../src/io/musicxmlExport';

const C5 = { step: 'C' as const, alter: 0, octave: 5 };
const E5 = { step: 'E' as const, alter: 0, octave: 5 };

function copy(score: Score): Score {
  return JSON.parse(JSON.stringify(score)) as Score;
}

/** A copy with one event of a bar changed. */
function withEvent(score: Score, part: number, bar: number, idx: number, change: (e: NoteEvent) => NoteEvent): Score {
  const s = copy(score);
  const events = s.parts[part].measures[bar].events;
  events[idx] = change(events[idx]);
  return s;
}

const duo = () => newScore({ instruments: ['violin', 'cello'], bars: 6 });
const comment = (partId: string, text = 'Check this', extra: Partial<ScoreComment> = {}): ScoreComment => ({ id: `c-${text}`, partId, text, author: 'PS', at: 1000, ...extra });

// --- Lining up -----------------------------------------------------------------------------------

describe('matchSequences and alignBars', () => {
  it('matches equal sequences one to one', () => {
    expect(matchSequences(['a', 'b', 'c'], ['a', 'b', 'c'])).toEqual([
      [0, 0],
      [1, 1],
      [2, 2],
    ]);
  });

  it('finds the longest common run around an insertion and a deletion', () => {
    expect(matchSequences(['a', 'b', 'c', 'd'], ['a', 'x', 'b', 'd'])).toEqual([
      [0, 0],
      [1, 2],
      [3, 3],
    ]);
  });

  it('pairs changed bars in order and leaves the rest added or removed', () => {
    expect(alignBars(['a', 'b', 'c'], ['a', 'B', 'c'])).toEqual({
      pairs: [
        [0, 0],
        [1, 1],
        [2, 2],
      ],
      added: [],
      removed: [],
    });
    expect(alignBars(['a', 'b', 'c'], ['a', 'x', 'y', 'b', 'c'])).toEqual({
      pairs: [
        [0, 0],
        [1, 3],
        [2, 4],
      ],
      added: [1, 2],
      removed: [],
    });
    expect(alignBars(['a', 'b', 'c', 'd'], ['a', 'd'])).toMatchObject({ added: [], removed: [1, 2] });
    expect(alignBars([], ['a'])).toEqual({ pairs: [], added: [0], removed: [] });
    expect(alignBars(['a'], [])).toEqual({ pairs: [], added: [], removed: [0] });
  });

  it('pairs bars in place when the count is the same and that reads as fewer changes', () => {
    expect(alignBars(['k', 'e', 'e', 'e'], ['k', 'x', 'e', 'y'])).toEqual({
      pairs: [
        [0, 0],
        [1, 1],
        [2, 2],
        [3, 3],
      ],
      added: [],
      removed: [],
    });
    // One bar added and one removed elsewhere: lining up wins over pairing in place.
    expect(alignBars(['a', 'b', 'c', 'd'], ['a', 'n', 'b', 'c'])).toMatchObject({ added: [1], removed: [3] });
  });

  it('handles bars added at the start and at the end', () => {
    expect(alignBars(['a', 'b'], ['x', 'a', 'b', 'y'])).toMatchObject({ added: [0, 3], removed: [] });
  });
});

// --- What changed in a bar ------------------------------------------------------------------------

describe('measureKinds', () => {
  const score = duo();
  const m = score.parts[0].measures[1];

  it('finds nothing in an identical bar, whatever the ids', () => {
    const other = JSON.parse(JSON.stringify(m).replace(/"id":"[^"]*"/g, '"id":"other"'));
    expect(measureKinds(m, other)).toEqual([]);
  });

  it('tells pitches, rhythm, marks and text apart', () => {
    const note = (e: Partial<NoteEvent>) => ({ ...m, events: [{ id: 'n', base: 'q' as const, dots: 0 as const, pitches: [C5], ...e }] });
    expect(measureKinds(note({}), note({ pitches: [E5] }))).toEqual(['pitches']);
    expect(measureKinds(note({}), note({ base: 'h' }))).toEqual(['rhythm']);
    expect(measureKinds(note({}), note({ dots: 1 }))).toEqual(['rhythm']);
    expect(measureKinds(note({}), note({ pitches: [] }))).toEqual(['pitches', 'rhythm']);
    expect(measureKinds(note({}), note({ dynamic: 'f' }))).toEqual(['marks']);
    expect(measureKinds(note({}), note({ artics: ['staccato'] }))).toEqual(['marks']);
    expect(measureKinds(note({}), note({ tie: true }))).toEqual(['marks']);
    expect(measureKinds(note({}), note({ lyric: { text: 'la' } }))).toEqual(['text']);
    expect(measureKinds(note({}), note({ chordSymbol: 'Am7' }))).toEqual(['text']);
    expect(measureKinds(note({}), note({ tuplet: { id: 't', actual: 3, normal: 2 } }))).toEqual(['rhythm']);
    expect(measureKinds(note({}), note({ pitches: [E5], dynamic: 'p', exprText: 'dolce' }))).toEqual(['pitches', 'marks', 'text']);
  });

  it('counts a clef change as marks and staff text as text', () => {
    expect(measureKinds(m, { ...m, clef: 'bass' })).toEqual(['marks']);
    expect(measureKinds(m, m, [], [{ text: 'solo', tick: 0, partId: 'x', place: 'above', style: 'plain' }])).toEqual(['text']);
  });

  it('sees a second voice', () => {
    const v2 = { ...m, voice2: [{ id: 'v', base: 'w' as const, dots: 0 as const, pitches: [C5] }] };
    expect(measureKinds(m, v2)).toContain('pitches');
  });
});

// --- Comparing scores -----------------------------------------------------------------------------

describe('diffScores', () => {
  it('finds no changes between a score and its copy', () => {
    const s = exampleScore();
    const d = diffScores(s, copy(s));
    expect(d.changes).toEqual([]);
    expect(d.notes).toEqual([]);
    expect(d.added + d.removed).toBe(0);
  });

  it('lists a changed pitch on its staff and bar only', () => {
    const before = duo();
    const after = withEvent(before, 1, 3, 0, (e) => ({ ...e, measureRest: undefined, pitches: [C5] }));
    const d = diffScores(before, after);
    expect(d.changes).toEqual([{ bar: 3, oldBar: 3, partId: after.parts[1].id, kinds: ['pitches', 'rhythm'] }]);
  });

  it('lists changes per instrument, sorted by bar', () => {
    const before = duo();
    let after = withEvent(before, 0, 4, 0, (e) => ({ ...e, dynamic: 'ff' }));
    after = withEvent(after, 1, 1, 0, (e) => ({ ...e, exprText: 'dolce' }));
    const d = diffScores(before, after);
    expect(d.changes.map((c) => [c.bar, c.partId, c.kinds])).toEqual([
      [1, after.parts[1].id, ['text']],
      [4, after.parts[0].id, ['marks']],
    ]);
    const groups = groupByStaff(d);
    expect([...groups.keys()]).toEqual([after.parts[1].id, after.parts[0].id]);
  });

  it('does not mark later bars as changed when a bar is inserted', () => {
    let before = duo();
    before = withEvent(before, 0, 2, 0, (e) => ({ ...e, measureRest: undefined, pitches: [C5] }));
    before = withEvent(before, 0, 4, 0, (e) => ({ ...e, measureRest: undefined, pitches: [E5] }));
    before = withEvent(before, 1, 1, 0, (e) => ({ ...e, measureRest: undefined, pitches: [E5] }));
    const after = edit.insertBar(before, 2).score;
    const d = diffScores(before, after);
    expect(d.added).toBe(1);
    expect(d.removed).toBe(0);
    expect(d.changes).toEqual([{ bar: 2, oldBar: null, partId: null, kinds: ['added'] }]);
  });

  it('shows removed bars where they were', () => {
    let before = duo();
    before = withEvent(before, 0, 2, 0, (e) => ({ ...e, measureRest: undefined, pitches: [C5] }));
    const after = edit.deleteBar(before, 2)!.score;
    const d = diffScores(before, after);
    expect(d.removed).toBe(1);
    expect(d.changes).toEqual([{ bar: 2, oldBar: 2, partId: null, kinds: ['removed'] }]);
    expect(changeLabel(d.changes[0], before, after)).toBe('Was bar 3');
    // A tint key is only made for bars that are still there.
    expect(changedBarKeys(d).size).toBe(0);
  });

  it('a bar removed at the end points past the last bar', () => {
    const before = duo();
    const after = edit.deleteBar(withEvent(before, 0, 5, 0, (e) => ({ ...e, dynamic: 'p' })), 5)!.score;
    const d = diffScores(before, after);
    expect(d.changes).toEqual([{ bar: 5, oldBar: 5, partId: null, kinds: ['removed'] }]);
  });

  it('reports key, time and structure changes for the whole bar', () => {
    const before = duo();
    let after = edit.setKey(before, 2, 2)!.score;
    after = copy(after);
    after.bars[4].repeatEnd = true;
    after.bars[5].rehearsal = '';
    const d = diffScores(before, after);
    const bar = d.changes.filter((c) => c.partId === null);
    expect(bar.map((c) => [c.bar, c.kinds])).toEqual([
      [2, ['key']],
      [4, ['structure']],
      [5, ['text']],
    ]);
    const time = diffScores(before, edit.setTime(before, 3, { beats: 3, beatType: 4 })!.score);
    expect(time.changes.find((c) => c.partId === null)).toMatchObject({ bar: 3, kinds: ['time'] });
  });

  it('ignores comments and layout breaks', () => {
    const before = duo();
    const after = addComment(before, 1, comment(before.parts[0].id))!;
    after.bars[2] = { ...after.bars[2], breakAfter: 'system' };
    expect(diffScores(before, after).changes).toEqual([]);
  });

  it('notes instruments added, removed and renamed, and title and tempo', () => {
    const before = duo();
    let after = edit.addInstrument(before, 'flute').score;
    after = edit.removePart(after, before.parts[1].id)!.score;
    after = edit.renamePart(after, before.parts[0].id, 'Solo violin')!.score;
    after = { ...after, title: 'New', tempo: 120 };
    const d = diffScores(before, after);
    expect(d.notes).toEqual(expect.arrayContaining(['Tempo: 96 is now 120.', 'Violin renamed Solo violin.']));
    expect(d.notes.some((n) => /Flute added/.test(n))).toBe(true);
    expect(d.notes.some((n) => /Cello removed/.test(n))).toBe(true);
    expect(d.notes.some((n) => /^Title/.test(n))).toBe(true);
    // Bars are compared on the staves both scores have, so the new flute alone changes nothing.
    expect(d.changes).toEqual([]);
  });

  it('handles the example score after several edits', () => {
    const before = exampleScore();
    let after = withEvent(before, 0, 0, 0, (e) => ({ ...e, pitches: e.pitches.length ? [E5] : e.pitches }));
    after = edit.insertBar(after, 2).score;
    const d = diffScores(before, after);
    expect(d.added).toBe(1);
    expect(d.changes[0]).toMatchObject({ bar: 0, partId: before.parts[0].id });
    expect(d.changes.some((c) => c.kinds.includes('added') && c.bar === 2)).toBe(true);
  });

  it('describes kinds in plain words', () => {
    expect(describeKinds(['pitches'])).toBe('Pitches');
    expect(describeKinds(['pitches', 'rhythm', 'text'])).toBe('Pitches, rhythm and text');
    expect(describeKinds(['added'])).toBe('Bar added');
    expect(describeKinds(['structure'])).toBe('Repeats and barlines');
  });

  it('labels changes with printed bar numbers (pickup bar is 0)', () => {
    const s = newScore({ bars: 3, pickup: 10080 });
    expect(changeLabel({ bar: 2, oldBar: 2, partId: null, kinds: ['key'] }, s, s)).toBe('Bar 2');
  });
});

// --- Versions: names, cleaning, merging ------------------------------------------------------------

describe('version helpers', () => {
  const v = (id: string, at: number, name = id): ScoreVersion => ({ id, name, at, score: newScore() });

  it('suggests the next free name', () => {
    expect(nextVersionName([])).toBe('Version 1');
    expect(nextVersionName([{ name: 'Version 1' }, { name: 'Draft' }])).toBe('Version 3');
    expect(nextVersionName([{ name: 'Version 2' }])).toBe('Version 3');
  });

  it('merges two lists, each version once, oldest first', () => {
    const merged = mergeVersions([v('a', 3), v('b', 1)], [v('b', 1, 'other'), v('c', 2)]);
    expect(merged.map((x) => x.id)).toEqual(['b', 'c', 'a']);
    expect(merged.find((x) => x.id === 'b')!.name).toBe('b');
  });

  it('drops malformed and damaged versions', () => {
    const good = v('a', 1);
    const bad = { ...v('b', 2), score: { version: 1 } as unknown as Score };
    const out = cleanVersions([good, null, { id: 3 }, bad], (s) => void parseNative(JSON.stringify(s)));
    expect(out.map((x) => x.id)).toEqual(['a']);
    expect(cleanVersions('nope')).toEqual([]);
  });
});

// --- Versions in the library ------------------------------------------------------------------------

describe('versions in the library', () => {
  function setup() {
    let t = 1_000_000;
    const lib = new Library(memoryBackend(), () => t);
    return { lib, tick: () => (t += 1000) };
  }

  it('keeps versions on the record, and through saves and renames', async () => {
    const { lib, tick } = setup();
    const score = newScore({ title: 'Song' });
    const rec = await lib.create(score);
    tick();
    await lib.addVersion(rec.id, { id: 'v1', name: 'First', at: 5, score });
    expect((await lib.versions(rec.id)).map((v) => v.name)).toEqual(['First']);
    tick();
    await lib.save(rec.id, { ...score, tempo: 100 });
    lib.adopt((await lib.get(rec.id))!);
    await lib.saveChecked(rec.id, { ...score, tempo: 110 });
    await lib.rename(rec.id, 'Renamed');
    expect((await lib.versions(rec.id)).map((v) => v.name)).toEqual(['First']);
  });

  it('adding a version leaves the edit time alone (other tabs need not reload)', async () => {
    const { lib, tick } = setup();
    const rec = await lib.create(newScore());
    tick();
    await lib.addVersion(rec.id, { id: 'v1', name: 'A', at: 5, score: rec.score });
    expect((await lib.get(rec.id))!.updatedAt).toBe(rec.updatedAt);
    // The open score can still be saved by this tab without a conflict.
    const res = await lib.saveChecked(rec.id, { ...rec.score, tempo: 70 });
    expect('record' in res).toBe(true);
  });

  it('makes the record when the score has none yet', async () => {
    const { lib } = setup();
    const score = newScore();
    await lib.addVersion('fresh', { id: 'v1', name: 'A', at: 5, score }, score);
    expect((await lib.get('fresh'))!.versions).toHaveLength(1);
  });

  it('removes, renames and puts back versions', async () => {
    const { lib } = setup();
    const rec = await lib.create(newScore());
    await lib.addVersion(rec.id, { id: 'v1', name: 'A', at: 5, score: rec.score });
    await lib.addVersion(rec.id, { id: 'v2', name: 'B', at: 6, score: rec.score });
    await lib.renameVersion(rec.id, 'v2', 'Bee');
    const gone = await lib.removeVersion(rec.id, 'v1');
    expect(gone?.name).toBe('A');
    expect((await lib.versions(rec.id)).map((v) => v.name)).toEqual(['Bee']);
    await lib.removeVersion(rec.id, 'v2');
    expect((await lib.get(rec.id))!.versions).toBeUndefined();
    await lib.addVersion(rec.id, gone!);
    expect((await lib.versions(rec.id)).map((v) => v.id)).toEqual(['v1']);
  });

  it('does not copy versions into a duplicate', async () => {
    const { lib } = setup();
    const rec = await lib.create(newScore({ title: 'X' }));
    await lib.addVersion(rec.id, { id: 'v1', name: 'A', at: 5, score: rec.score });
    const dup = await lib.duplicate(rec.id);
    expect(dup!.versions).toBeUndefined();
  });

  it('announces version changes to other tabs with the same edit time', async () => {
    const { lib } = setup();
    const sent: { type: string; updatedAt: number }[] = [];
    lib.attach({ postMessage: (m) => sent.push(m as { type: string; updatedAt: number }), onmessage: null });
    const rec = await lib.create(newScore());
    await lib.addVersion(rec.id, { id: 'v1', name: 'A', at: 5, score: rec.score });
    expect(sent[sent.length - 1]).toMatchObject({ type: 'saved', updatedAt: rec.updatedAt });
  });

  it('versions travel in a backup file and come back', async () => {
    const { lib } = setup();
    const rec = await lib.create(newScore({ title: 'Kept' }));
    await lib.addVersion(rec.id, { id: 'v1', name: 'A', at: 5, score: rec.score });
    const file = JSON.stringify(await lib.backup());
    const { backup, damaged } = parseBackup(file, (s) => void parseNative(JSON.stringify(s)));
    expect(damaged).toBe(0);
    expect(backup.scores[0].versions?.map((v) => v.name)).toEqual(['A']);

    const other = new Library(memoryBackend());
    await other.restoreBackup(backup);
    expect((await other.versions(rec.id)).map((v) => v.id)).toEqual(['v1']);
  });

  it('a damaged version in a backup is left out, the score is kept', () => {
    const score = newScore();
    const file = JSON.stringify(
      makeBackup([{ id: 'r', title: '', composer: '', createdAt: 1, updatedAt: 2, score, versions: [{ id: 'bad', name: 'x', at: 1, score: { nope: 1 } as unknown as Score }] }]),
    );
    const { backup, damaged } = parseBackup(file, (s) => void parseNative(JSON.stringify(s)));
    expect(damaged).toBe(0);
    expect(backup.scores[0].versions).toBeUndefined();
  });

  it('restoring a backup merges versions from both sides', async () => {
    const { lib, tick } = setup();
    const rec = await lib.create(newScore({ title: 'Both' }));
    await lib.addVersion(rec.id, { id: 'here', name: 'Here', at: 5, score: rec.score });
    const backup = makeBackup([{ ...rec, versions: [{ id: 'there', name: 'There', at: 6, score: rec.score }] }]);
    // Same edit time: the score is skipped, but its versions are added.
    let report = await lib.restoreBackup(backup);
    expect(report.skipped).toEqual([rec.id]);
    expect((await lib.versions(rec.id)).map((v) => v.id)).toEqual(['here', 'there']);
    // A newer copy replaces the score and still keeps the versions kept here.
    tick();
    const newer = makeBackup([{ ...rec, updatedAt: rec.updatedAt + 10, score: { ...rec.score, tempo: 60 }, versions: [{ id: 'later', name: 'Later', at: 7, score: rec.score }] }]);
    report = await lib.restoreBackup(newer);
    expect(report.replaced).toEqual([rec.id]);
    expect((await lib.versions(rec.id)).map((v) => v.id)).toEqual(['here', 'there', 'later']);
    expect((await lib.get(rec.id))!.score.tempo).toBe(60);
  });
});

// --- Comments ------------------------------------------------------------------------------------------

describe('comments', () => {
  it('are added to a bar, edited, resolved and removed', () => {
    const s = duo();
    const id = s.parts[1].id;
    const a = addComment(s, 2, comment(id, 'Too loud'))!;
    expect(s.bars[2].comments).toBeUndefined();
    expect(allComments(a)).toEqual([{ bar: 2, comment: comment(id, 'Too loud') }]);
    const b = updateComment(a, 'c-Too loud', { text: 'Softer', resolved: true })!;
    expect(findComment(b, 'c-Too loud')!.comment).toMatchObject({ text: 'Softer', resolved: true });
    const c = updateComment(b, 'c-Too loud', { resolved: false })!;
    expect(findComment(c, 'c-Too loud')!.comment.resolved).toBeUndefined();
    const d = removeComment(c, 'c-Too loud')!;
    expect(d.bars[2].comments).toBeUndefined();
    expect(removeComment(d, 'c-Too loud')).toBeNull();
  });

  it('refuse a bar or staff that is not there', () => {
    const s = duo();
    expect(addComment(s, 99, comment(s.parts[0].id))).toBeNull();
    expect(addComment(s, 0, comment('nobody'))).toBeNull();
  });

  it('list in score order: bar, then staff', () => {
    let s = duo();
    s = addComment(s, 3, comment(s.parts[1].id, 'b'))!;
    s = addComment(s, 3, comment(s.parts[0].id, 'a'))!;
    s = addComment(s, 1, comment(s.parts[1].id, 'first'))!;
    expect(allComments(s).map((c) => c.comment.text)).toEqual(['first', 'a', 'b']);
  });

  it('move with their bar when a bar is added before it', () => {
    const base = duo();
    const s = addComment(base, 3, comment(base.parts[0].id))!;
    const moved = edit.insertBar(s, 1).score;
    expect(findComment(moved, 'c-Check this')!.bar).toBe(4);
  });

  it('are kept in the native file and left out of MusicXML', () => {
    const base = duo();
    const s = addComment(base, 0, comment(base.parts[0].id, 'Hidden note'))!;
    const back = parseNative(JSON.stringify(s));
    expect(findComment(back, 'c-Hidden note')!.comment.text).toBe('Hidden note');
    expect(toMusicXml(s)).not.toContain('Hidden note');
  });

  it('make initials from a name', () => {
    expect(initials('Pat Smith')).toBe('PS');
    expect(initials('  pat ')).toBe('P');
    expect(initials('Anna-Maria van Dijk')).toBe('AMV');
    expect(initials('')).toBe('');
  });
});

// --- Timeline -------------------------------------------------------------------------------------------

describe('timeline', () => {
  it('lists each bar with its length and what happens there', () => {
    let s = newScore({ bars: 6, key: -3 });
    s = edit.setTime(s, 2, { beats: 3, beatType: 4 })!.score;
    s = edit.setKey(s, 4, 1)!.score;
    s = copy(s);
    s.bars[1].rehearsal = '';
    s.bars[3].repeatStart = true;
    s.bars[4].repeatEnd = true;
    s.bars[4].ending = { numbers: [1] };
    s.bars[5].markers = ['fine'];
    s = addComment(s, 5, comment(s.parts[0].id))!;
    const bars = timelineBars(s);
    expect(bars.map((b) => b.ticks)).toEqual([40320, 40320, 30240, 30240, 30240, 30240]);
    expect(bars[0]).toMatchObject({ number: 1, key: 'E♭ major', time: '4/4' });
    expect(bars[1].rehearsal).toBe('A');
    expect(bars[2].time).toBe('3/4');
    expect(bars[3].repeatStart).toBe(true);
    expect(bars[4]).toMatchObject({ key: 'G major', repeatEnd: true, ending: '1.' });
    expect(bars[5]).toMatchObject({ markers: ['Fine'], comments: 1, openComments: 1 });
    expect(bars[5].key).toBeUndefined();
  });

  it('shows tempo text and pickup bars', () => {
    let s = newScore({ bars: 3, pickup: 10080 });
    s = withEvent(s, 0, 1, 0, (e) => ({ ...e, tempoText: 'Allegro' }));
    const bars = timelineBars(s);
    expect(bars[0]).toMatchObject({ number: 0, ticks: 10080 });
    expect(bars[1].tempo).toEqual(['Allegro']);
  });

  it('lays bars out by length, with a minimum width, and finds the bar at a point', () => {
    const { starts, widths, total } = timelineOffsets([{ ticks: 40320 }, { ticks: 10080 }, { ticks: 30240 }], 10, 15);
    expect(widths).toEqual([40, 15, 30]);
    expect(starts).toEqual([0, 40, 55]);
    expect(total).toBe(85);
    expect(barAtOffset(starts, -5)).toBe(0);
    expect(barAtOffset(starts, 39)).toBe(0);
    expect(barAtOffset(starts, 40)).toBe(1);
    expect(barAtOffset(starts, 70)).toBe(2);
    expect(barAtOffset(starts, 500)).toBe(2);
  });

  it('names keys', () => {
    expect(keyName(0)).toBe('C major');
    expect(keyName(-7)).toBe('C♭ major');
    expect(keyName(6)).toBe('F♯ major');
  });
});
