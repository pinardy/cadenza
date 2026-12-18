import { describe, expect, it } from 'vitest';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { TICKS_PER_QUARTER as TPQ } from '../src/model/durations';
import { enterNote, setTime, setVoice, toggleTuplet, type EditResult } from '../src/model/edit';
import { exampleScore } from '../src/model/example';
import { addGrace } from '../src/model/grace';
import {
  clearPassage,
  clipOfScore,
  clipScore,
  copyRange,
  noteRange,
  normalizeRange,
  pasteClip,
  rangeArticulation,
  rangeContains,
  rangeDynamic,
  rangeEnds,
  rangeEvents,
  rangeFrom,
  rangeLabel,
  rangeSemitones,
  rangeSpan,
  rangeSteps,
  repeatRange,
  wholeRange,
  type Range,
} from '../src/model/range';
import { firstSelection, locate, newScore, pruneVoices, validate } from '../src/model/score';
import { normalizeSpans } from '../src/model/spans';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const p = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const Q = { base: 'q', dots: 0 } as const;
const H = { base: 'h', dots: 0 } as const;
const E8 = { base: '8', dots: 0 } as const;

function shape(events: NoteEvent[] | undefined): string {
  if (!events) return '-';
  return events
    .map((e) => (e.measureRest ? 'R' : `${e.base}${e.dots ? '.' : ''}${e.pitches.length ? e.pitches.map((x) => x.step).join('') : 'r'}${e.tie ? '~' : ''}${e.tuplet ? '³' : ''}`))
    .join(' ');
}

function ok<T>(r: T | null | undefined): T {
  expect(r).toBeTruthy();
  return r as T;
}

/** Write notes from the start of a part, one after another. */
function write(score: Score, partIdx: number, notes: [Pitch, typeof Q | typeof H | typeof E8][], sel = firstSelection(score, partIdx) as Selection): { score: Score; sel: Selection } {
  for (const [pitch, value] of notes) {
    const r = ok(enterNote(score, sel, [pitch], value)) as EditResult;
    score = r.score;
    sel = r.selection as Selection;
  }
  return { score, sel };
}

const sel = (score: Score, partIdx: number, bar: number, i: number, voice: 1 | 2 = 1): Selection => {
  const part = score.parts[partIdx];
  const lane = voice === 2 ? part.measures[bar].voice2 ?? [] : part.measures[bar].events;
  return { partId: part.id, eventId: lane[i].id };
};

const bar = (score: Score, m: number, partIdx = 0) => score.parts[partIdx].measures[m];

/** C D E F | G A B C, in 4/4. */
function scale(bars = 4): Score {
  const score = write(newScore({ bars }), 0, [
    [p('C'), Q],
    [p('D'), Q],
    [p('E'), Q],
    [p('F'), Q],
    [p('G'), Q],
    [p('A'), Q],
    [p('B'), Q],
    [p('C', 5), Q],
  ]).score;
  // Typing the last note moved the cursor into a new bar: trim back.
  score.bars.length = bars;
  for (const part of score.parts) part.measures.length = bars;
  return score;
}

describe('range model', () => {
  it('normalises: order of ends, staves in score order, inside the score', () => {
    const score = newScore({ instruments: ['violin', 'cello'], bars: 4 });
    const [a, b] = score.parts.map((x) => x.id);
    const r = ok(normalizeRange(score, { fromBar: 3, fromTick: 2 * TPQ, toBar: 1, toTick: TPQ, partIds: [b, a, 'gone'] }));
    expect(r).toEqual({ fromBar: 1, fromTick: TPQ, toBar: 3, toTick: 2 * TPQ, partIds: [a, b] });
    // An end on a barline belongs to the bar before it; past the end is clipped.
    expect(normalizeRange(score, { fromBar: 0, fromTick: 0, toBar: 2, toTick: 0, partIds: [a] })).toMatchObject({ toBar: 1, toTick: 4 * TPQ });
    expect(normalizeRange(score, { fromBar: 2, fromTick: 0, toBar: 9, toTick: 0, partIds: [a] })).toMatchObject({ toBar: 3, toTick: 4 * TPQ });
    expect(normalizeRange(score, { fromBar: 1, fromTick: 0, toBar: 1, toTick: 0, partIds: [a] })).toBeNull();
    expect(normalizeRange(score, { fromBar: 0, fromTick: 0, toBar: 1, toTick: 0, partIds: ['gone'] })).toBeNull();
  });

  it('contains events that start inside it, on its staves', () => {
    const r: Range = { fromBar: 1, fromTick: TPQ, toBar: 2, toTick: 2 * TPQ, partIds: ['a'] };
    expect(rangeContains(r, 'a', 1, TPQ)).toBe(true);
    expect(rangeContains(r, 'a', 1, 0)).toBe(false);
    expect(rangeContains(r, 'a', 2, TPQ)).toBe(true);
    expect(rangeContains(r, 'a', 2, 2 * TPQ)).toBe(false);
    expect(rangeContains(r, 'b', 1, TPQ)).toBe(false);
    expect(rangeContains({ ...r, voice: 1 }, 'a', 1, TPQ, 2)).toBe(false);
    expect(rangeLabel(r)).toBe('Bars 2–3');
    expect(rangeLabel({ ...r, toBar: 1 })).toBe('Bar 2');
  });

  it('runs from one note to another in either order, across staves, and widens to whole tuplets', () => {
    let score = exampleScore();
    const a = sel(score, 0, 1, 1);
    const b = sel(score, 1, 2, 0);
    const r = ok(rangeFrom(score, b, a));
    expect(r).toMatchObject({ fromBar: 1, fromTick: TPQ, toBar: 2, toTick: 2 * TPQ, partIds: score.parts.map((x) => x.id) });
    expect(rangeEvents(score, r).length).toBe(3 + 2 + 1 + 1);
    // Only the staves on screen.
    expect(rangeFrom(score, a, b, [score.parts[0].id])).toBeNull();
    expect(ok(rangeFrom(score, a, sel(score, 0, 2, 0), [score.parts[0].id])).partIds).toEqual([score.parts[0].id]);
    // A tuplet note stands for its group.
    score = newScore({ bars: 1 });
    score = ok(toggleTuplet(score, firstSelection(score) as Selection, E8, 3)).score;
    const mid = sel(score, 0, 0, 1);
    expect(rangeFrom(score, mid, mid)).toMatchObject({ fromTick: 0, toTick: TPQ });
    const ends = ok(rangeEnds(score, wholeRange(score)));
    expect(ends.anchor.eventId).toBe(score.parts[0].measures[0].events[0].id);
  });
});

describe('copy and paste', () => {
  it('pastes over what is there, keeping every bar full, and ties notes across barlines', () => {
    const score = scale();
    // Copy E F G (beats 3-4 of bar 1 and beat 1 of bar 2) ...
    const r = ok(rangeFrom(score, sel(score, 0, 0, 2), sel(score, 0, 1, 0)));
    const clip = copyRange(score, r);
    expect(clip.length).toBe(3 * TPQ);
    // ... and paste on beat 2 of bar 3: E F G with the G tied into... nothing, it fits.
    const res = ok(pasteClip(score, clip, [score.parts[0].id], { bar: 2, tick: TPQ }));
    expect(validate(res.score)).toEqual([]);
    expect(shape(bar(res.score, 2).events)).toBe('qr qE qF qG');
    expect(res.range).toMatchObject({ fromBar: 2, fromTick: TPQ, toBar: 2, toTick: 4 * TPQ });
    // On beat 3 the G crosses the barline and is tied over it.
    const res2 = ok(pasteClip(score, clip, [score.parts[0].id], { bar: 2, tick: 2 * TPQ }));
    expect(shape(bar(res2.score, 2).events)).toBe('hr qE qF');
    expect(shape(bar(res2.score, 3).events)).toBe('qG qr hr');
    // Overwriting part of the original keeps the rest of it.
    const res3 = ok(pasteClip(score, clip, [score.parts[0].id], { bar: 0, tick: 0 }));
    expect(shape(bar(res3.score, 0).events)).toBe('qE qF qG qF');
    expect(validate(res3.score)).toEqual([]);
  });

  it('adds bars at the end when the paste runs past it', () => {
    const score = scale(2);
    const clip = copyRange(score, wholeRange(score));
    const res = ok(pasteClip(score, clip, [score.parts[0].id], { bar: 1, tick: 2 * TPQ }));
    expect(res.score.bars.length).toBe(4);
    expect(validate(res.score)).toEqual([]);
    expect(shape(bar(res.score, 1).events)).toBe('qG qA qC qD');
    expect(shape(bar(res.score, 3).events)).toBe('qB qC hr');
  });

  it('keeps tuplets, voice 2, grace notes, lyrics, chord symbols and marks', () => {
    let score = newScore({ bars: 4 });
    // Bar 1: a triplet of eighths with a grace note, then a slurred, accented quarter with a lyric.
    let s = firstSelection(score) as Selection;
    score = ok(toggleTuplet(score, s, E8, 3)).score;
    s = sel(score, 0, 0, 0);
    ({ score, sel: s } = write(score, 0, [[p('C', 5), E8], [p('D', 5), E8], [p('E', 5), E8], [p('F', 5), Q]], s));
    const first = score.parts[0].measures[0].events[0];
    score = ok(addGrace(score, { partId: score.parts[0].id, eventId: first.id }, true)).score;
    const ev = (m: number, i: number) => score.parts[0].measures[m].events[i];
    Object.assign(ev(0, 3), { lyric: { text: 'la' }, artics: ['accent'], dynamic: 'mf', slurStart: true });
    Object.assign(ev(0, 4), { chordSymbol: 'G7' });
    // Voice 2 under it.
    const v2 = ok(setVoice(score, sel(score, 0, 0, 0), 2));
    score = v2.score;
    ({ score } = write(score, 0, [[p('A', 3), H]], v2.selection as Selection));
    expect(validate(score)).toEqual([]);

    const r = wholeRange(score);
    const clip = copyRange(score, { ...r, toBar: 0, toTick: 4 * TPQ });
    const res = ok(pasteClip(score, clip, [score.parts[0].id], { bar: 2, tick: 0 }));
    expect(validate(res.score)).toEqual([]);
    const m2 = bar(res.score, 2);
    expect(shape(m2.events)).toBe(shape(bar(score, 0).events));
    expect(shape(m2.voice2)).toBe('hA hr');
    expect(m2.events[0].tuplet?.id).not.toBe(bar(score, 0).events[0].tuplet?.id);
    expect(m2.events[0].graces?.map((g) => [g.pitches, g.slash])).toEqual([[[p('C', 5)], true]]);
    expect(m2.events[3]).toMatchObject({ lyric: { text: 'la' }, artics: ['accent'], dynamic: 'mf', slurStart: true });
    expect(m2.events[4]).toMatchObject({ chordSymbol: 'G7', pitches: [] });
    // Pasting at a beat where the triplet would cross the barline leaves it out, still full.
    const res2 = ok(pasteClip(score, clip, [score.parts[0].id], { bar: 2, tick: 3 * TPQ + TPQ / 2 }));
    expect(validate(res2.score)).toEqual([]);
  });

  it('pastes several staves onto the same number of staves from the cursor down', () => {
    const score = exampleScore();
    const both = score.parts.map((x) => x.id);
    const clip = copyRange(score, { fromBar: 0, fromTick: 0, toBar: 0, toTick: 4 * TPQ, partIds: both });
    const res = ok(pasteClip(score, clip, both, { bar: 5, tick: 0 }));
    expect(shape(bar(res.score, 5, 0).events)).toBe(shape(bar(score, 0, 0).events));
    expect(shape(bar(res.score, 5, 1).events)).toBe(shape(bar(score, 0, 1).events));
    expect(validate(res.score)).toEqual([]);
    // Only one staff below the cursor: the second staff of the clip is dropped.
    const res2 = ok(pasteClip(score, clip, [both[1]], { bar: 5, tick: 0 }));
    expect(shape(bar(res2.score, 5, 1).events)).toBe(shape(bar(score, 0, 0).events));
  });

  it('pastes into a bar of another length', () => {
    let score = scale(4);
    score = ok(setTime(score, 2, { beats: 3, beatType: 4 })).score;
    const clip = copyRange(score, { fromBar: 0, fromTick: 0, toBar: 0, toTick: 4 * TPQ, partIds: [score.parts[0].id] });
    const res = ok(pasteClip(score, clip, [score.parts[0].id], { bar: 2, tick: 0 }));
    expect(validate(res.score)).toEqual([]);
    expect(shape(bar(res.score, 2).events)).toBe('qC qD qE');
    expect(shape(bar(res.score, 3).events)).toBe('qF qr qr');
  });

  it('cuts: copy, then the range becomes rests (and an emptied bar a whole-bar rest)', () => {
    const score = scale();
    const r = ok(rangeFrom(score, sel(score, 0, 0, 1), sel(score, 0, 0, 2)));
    const clip = copyRange(score, r);
    const cut = ok(clearPassage(score, r));
    expect(shape(bar(cut.score, 0).events)).toBe('qC qr qr qF');
    expect(clip.staves[0].lanes[0].notes.map((n) => n.pitches[0].step)).toEqual(['D', 'E']);
    const all = ok(clearPassage(score, { ...wholeRange(score) }));
    expect(all.score.parts[0].measures.every((m) => shape(m.events) === 'R')).toBe(true);
    expect(validate(all.score)).toEqual([]);
  });

  it('clears voice 2 inside a passage, and leaves voice 1 alone for a voice 2 note range', () => {
    let score = scale();
    const v = ok(setVoice(score, sel(score, 0, 0, 0), 2));
    ({ score } = write(v.score, 0, [[p('A', 3), H]], v.selection as Selection));
    const one = ok(noteRange(score, sel(score, 0, 0, 0, 2)));
    expect(one.voice).toBe(2);
    const cleared = ok(clearPassage(score, one));
    expect(shape(bar(cleared.score, 0).events)).toBe('qC qD qE qF');
    expect(pruneVoices(cleared.score).parts[0].measures[0].voice2).toBeUndefined();
  });

  it('goes through MusicXML for the system clipboard', () => {
    const score = exampleScore();
    const clip = copyRange(score, { fromBar: 1, fromTick: 0, toBar: 2, toTick: 4 * TPQ, partIds: score.parts.map((x) => x.id) });
    const xml = toMusicXml(clipScore(clip));
    const back = clipOfScore(fromMusicXml(xml).score);
    expect(back.staves.length).toBe(2);
    const steps = (c: typeof clip) => c.staves[0].lanes[0].notes.map((n) => `${n.at}:${n.pitches.map((x) => x.step).join('')}`);
    expect(steps(back)).toEqual(steps(clip));
  });
});

describe('repeat', () => {
  it('repeats a note straight after itself and selects the copy', () => {
    const score = write(newScore({ bars: 2 }), 0, [[p('G'), Q]]).score;
    const r = ok(noteRange(score, sel(score, 0, 0, 0)));
    const res = ok(repeatRange(score, r));
    expect(shape(bar(res.score, 0).events)).toBe('qG qG hr');
    expect(res.range).toMatchObject({ fromBar: 0, fromTick: TPQ, toTick: 2 * TPQ, voice: 1 });
    const again = ok(repeatRange(res.score, res.range));
    expect(shape(bar(again.score, 0).events)).toBe('qG qG qG qr');
  });

  it('repeats a passage after itself, adding bars when needed', () => {
    const score = scale(2);
    const r = wholeRange(score);
    const res = ok(repeatRange(score, r));
    expect(res.score.bars.length).toBe(4);
    expect(shape(bar(res.score, 2).events)).toBe('qC qD qE qF');
    expect(res.range).toMatchObject({ fromBar: 2, toBar: 3 });
    expect(validate(res.score)).toEqual([]);
  });
});

describe('edits over a range', () => {
  it('moves every note by steps, octaves (keeping accidentals) and semitones', () => {
    let score = scale(2);
    score.parts[0].measures[0].events[3].pitches = [p('F', 4, 1)];
    const r = wholeRange(score);
    const up = ok(rangeSteps(score, r, 1));
    expect(up.parts[0].measures[0].events.map((e) => e.pitches[0].step).join('')).toBe('DEFG');
    const oct = ok(rangeSteps(score, r, 7));
    expect(oct.parts[0].measures[0].events[3].pitches[0]).toEqual(p('F', 5, 1));
    const semi = ok(rangeSemitones(score, r, 1));
    expect(semi.parts[0].measures[0].events.map((e) => e.pitches[0])).toEqual([p('C', 4, 1), p('D', 4, 1), p('F'), p('G')]);
    // Spelled for the key: E up a semitone in D major is F; G is G sharp; F sharp down is F.
    const d = newScore({ bars: 1, key: 2 });
    d.parts[0].measures[0].events = [p('E'), p('G'), p('F', 4, 1)].map((x, i) => ({ id: `e${i}`, base: 'q', dots: 0, pitches: [x] }));
    d.parts[0].measures[0].events.push({ id: 'r', base: 'q', dots: 0, pitches: [] });
    expect(ok(rangeSemitones(d, wholeRange(d), 1)).parts[0].measures[0].events.slice(0, 3).map((e) => e.pitches[0])).toEqual([p('F'), p('G', 4, 1), p('G')]);
    expect(ok(rangeSemitones(d, wholeRange(d), -1)).parts[0].measures[0].events[2].pitches[0]).toEqual(p('F'));
    score = up;
    // Out of range: refused.
    expect(rangeSteps(score, r, 7 * 6)).toBeNull();
  });

  it('puts articulations on every note and a dynamic on the first note of each staff', () => {
    const score = exampleScore();
    const r: Range = { fromBar: 0, fromTick: 0, toBar: 1, toTick: 4 * TPQ, partIds: score.parts.map((x) => x.id) };
    const st = ok(rangeArticulation(score, r, 'staccato'));
    const notes = rangeEvents(st, r).filter((e) => e.event.pitches.length);
    expect(notes.every((n) => n.event.artics?.includes('staccato'))).toBe(true);
    expect(rangeEvents(ok(rangeArticulation(st, r, 'staccato')), r).some((n) => n.event.artics)).toBe(false);
    const dyn = ok(rangeDynamic(score, r, 'mf'));
    const withDyn = rangeEvents(dyn, r).filter((e) => e.event.dynamic);
    expect(withDyn.map((e) => [e.partIdx, e.measureIdx, e.tick])).toEqual([
      [0, 0, 0],
      [1, 0, 0],
    ]);
  });

  it('slurs a passage from its first note to its last', () => {
    const score = scale();
    const r = ok(rangeFrom(score, sel(score, 0, 0, 1), sel(score, 0, 1, 1)));
    const slurred = normalizeSpans(ok(rangeSpan(score, r, 'slur')));
    const ev = (m: number, i: number) => slurred.parts[0].measures[m].events[i];
    expect(ev(0, 1).slurStart).toBe(true);
    expect(ev(1, 1).slurEnd).toBe(true);
    const off = ok(rangeSpan(slurred, r, 'slur'));
    expect(rangeEvents(off, r).some((e) => e.event.slurStart || e.event.slurEnd)).toBe(false);
  });

  it('keeps the cursor findable after a paste', () => {
    const score = scale();
    const res = ok(pasteClip(score, copyRange(score, wholeRange(score)), [score.parts[0].id], { bar: 1, tick: 0 }));
    const ends = ok(rangeEnds(res.score, res.range));
    expect(locate(res.score, ends.anchor)).toMatchObject({ measureIdx: 1, tick: 0 });
  });
});
