import { describe, expect, it } from 'vitest';
import {
  articulateFiltered,
  copiesAsLine,
  copyFiltered,
  deleteFiltered,
  filterHits,
  filterLabel,
  filterVoices,
  matchingPitches,
  transposeFiltered,
  type FilterSpec,
} from '../src/model/filters';
import { clipScore, wholeRange, type Range } from '../src/model/range';
import { newScore, validate } from '../src/model/score';
import type { NoteEvent, Pitch, Score } from '../src/model/types';

const p = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const ev = (id: string, pitches: Pitch[], more: Partial<NoteEvent> = {}): NoteEvent => ({ id, base: 'q', dots: 0, pitches, ...more });

/** Bar 1: chord C-E-G (p, staccato), D (cresc. and slur start), E (end of both, lyric), a rest with G7. Voice 2: low C, rest. Bar 2: empty. */
function sample(): Score {
  const score = newScore({ instruments: ['violin'], bars: 2 });
  const m = score.parts[0].measures[0];
  m.events = [
    ev('c1', [p('C'), p('E'), p('G')], { dynamic: 'p', artics: ['staccato', 'accent'] }),
    ev('n2', [p('D')], { hairpinStart: 'cresc', slurStart: true, graces: [{ id: 'g1', base: '8', pitches: [p('F')] }] }),
    ev('n3', [p('E')], { hairpinEnd: true, slurEnd: true, lyric: { text: 'la' }, exprText: 'dolce' }),
    ev('r4', [], { chordSymbol: 'G7' }),
  ];
  m.voice2 = [ev('v2a', [p('C', 3)], { base: 'h' }), ev('v2r', [], { base: 'h' })];
  score.bars[0].texts = [{ id: 't1', text: 'Slowly', tick: 0, place: 'system', style: 'bold' }];
  return score;
}

const all = (s: Score): Range => wholeRange(s);
const spec = (...categories: FilterSpec['categories']): FilterSpec => ({ categories });
const ids = (s: Score, f: FilterSpec) => new Set(filterHits(s, all(s), f).map((h) => h.id));

describe('picking things out', () => {
  it('dynamics, hairpins, slurs, lyrics, chord symbols and grace notes', () => {
    const s = sample();
    const count = (f: FilterSpec) => filterLabel(filterHits(s, all(s), f));
    expect(count(spec('dynamics'))).toBe('1 dynamic');
    expect(count(spec('hairpins'))).toBe('1 hairpin');
    expect(count(spec('slurs'))).toBe('1 slur');
    expect(count(spec('lyrics'))).toBe('1 lyric');
    expect(count(spec('chords'))).toBe('1 chord symbol');
    expect(count(spec('graces'))).toBe('1 grace note');
    expect(count(spec('articulations'))).toBe('2 articulations');
    expect(count({ categories: ['articulations'], articulation: 'accent' })).toBe('1 articulation');
    // Expression text on a note and the system text over the bar.
    expect(count(spec('text'))).toBe('2 texts');
    expect(count(spec('dynamics', 'lyrics'))).toBe('2 items');
  });

  it('notes by voice, top and bottom of chords, pitch range and notehead', () => {
    const s = sample();
    expect([...ids(s, spec('voice2'))]).toEqual(['v2a']);
    expect(filterLabel(filterHits(s, all(s), spec('voice1')))).toBe('5 notes');
    const chord = s.parts[0].measures[0].events[0];
    expect(matchingPitches(chord, spec('top'))).toEqual([2]);
    expect(matchingPitches(chord, spec('bottom'))).toEqual([0]);
    expect(matchingPitches(chord, spec('top', 'bottom'))).toEqual([0, 2]);
    expect(matchingPitches(chord, { categories: ['pitch'], low: 63, high: 70 })).toEqual([1, 2]);
    // A single note is its own top note.
    expect([...ids(s, spec('voice1', 'top'))]).toEqual(['c1', 'n2', 'n3']);
    s.parts[0].measures[0].events[1].pitches[0].head = 'x';
    expect([...ids(s, { categories: ['notehead'], head: 'x' })]).toEqual(['n2']);
    expect(filterVoices(spec('dynamics'))).toEqual([1, 2, 3, 4]);
  });

  it('rests, and only inside the passage', () => {
    const s = sample();
    expect(filterLabel(filterHits(s, all(s), spec('rests')))).toBe('3 rests');
    const firstHalf: Range = { fromBar: 0, fromTick: 0, toBar: 0, toTick: 10080 * 2, partIds: [s.parts[0].id] };
    expect(filterHits(s, firstHalf, spec('voice1')).map((h) => h.id)).toEqual(['c1', 'n2']);
  });
});

describe('acting on the filtered selection', () => {
  it('deleting dynamics takes only the dynamics', () => {
    const s = sample();
    const out = deleteFiltered(s, spec('dynamics'), ids(s, spec('dynamics')))!;
    const c1 = out.parts[0].measures[0].events[0];
    expect(c1.dynamic).toBeUndefined();
    expect(c1.pitches).toHaveLength(3);
    expect(c1.artics).toEqual(['staccato', 'accent']);
    expect(validate(out)).toEqual([]);
    expect(deleteFiltered(out, spec('dynamics'), ids(out, spec('dynamics')))).toBeNull();
  });

  it('deleting a hairpin or slur removes both ends', () => {
    const s = sample();
    const out = deleteFiltered(s, spec('hairpins', 'slurs'), ids(s, spec('hairpins', 'slurs')))!;
    const [, n2, n3] = out.parts[0].measures[0].events;
    expect(n2.hairpinStart).toBeUndefined();
    expect(n2.slurStart).toBeUndefined();
    expect(n3.hairpinEnd).toBeUndefined();
    expect(n3.slurEnd).toBeUndefined();
  });

  it('deleting one kind of articulation, lyrics, chord symbols, text and grace notes', () => {
    const s = sample();
    const accent: FilterSpec = { categories: ['articulations'], articulation: 'accent' };
    expect(deleteFiltered(s, accent, ids(s, accent))!.parts[0].measures[0].events[0].artics).toEqual(['staccato']);
    const marks = spec('lyrics', 'chords', 'text', 'graces');
    const out = deleteFiltered(s, marks, ids(s, marks))!;
    const [, n2, n3, r4] = out.parts[0].measures[0].events;
    expect(n3.lyric).toBeUndefined();
    expect(n3.exprText).toBeUndefined();
    expect(r4.chordSymbol).toBeUndefined();
    expect(n2.graces).toBeUndefined();
    expect(out.bars[0].texts).toBeUndefined();
  });

  it('deleting top notes leaves the rest of the chord; single notes become rests', () => {
    const s = sample();
    const top = spec('voice1', 'top');
    const out = deleteFiltered(s, top, ids(s, top))!;
    const [c1, n2, n3] = out.parts[0].measures[0].events;
    expect(c1.pitches).toEqual([p('C'), p('E')]);
    expect(c1.dynamic).toBe('p');
    expect(n2.pitches).toEqual([]);
    expect(n2.slurStart).toBeUndefined();
    expect(n3.pitches).toEqual([]);
    expect(validate(out)).toEqual([]);
    // Voice 2 is untouched.
    expect(out.parts[0].measures[0].voice2?.[0].pitches).toEqual([p('C', 3)]);
  });

  it('deleting the notes of voice 2 removes the voice from the bar', () => {
    const s = sample();
    const out = deleteFiltered(s, spec('voice2'), ids(s, spec('voice2')))!;
    expect(out.parts[0].measures[0].voice2).toBeUndefined();
    expect(validate(out)).toEqual([]);
  });

  it('deleting rests clears voice 2 rests but keeps voice 1 bars full', () => {
    const s = sample();
    s.parts[0].measures[1].voice2 = [ev('x1', [], { base: 'w' })];
    const out = deleteFiltered(s, spec('rests'), ids(s, spec('rests')))!;
    expect(out.parts[0].measures[1].voice2).toBeUndefined();
    expect(out.parts[0].measures[0].events[3].pitches).toEqual([]);
    expect(validate(out)).toEqual([]);
  });

  it('transposes only the filtered notes of a chord', () => {
    const s = sample();
    const top = spec('top');
    const up = transposeFiltered(s, top, ids(s, top), 1)!;
    const [c1, n2] = up.parts[0].measures[0].events;
    expect(c1.pitches).toEqual([p('C'), p('E'), p('A')]);
    expect(n2.pitches).toEqual([p('E')]);
    expect(transposeFiltered(s, spec('dynamics'), ids(s, spec('dynamics')), 1)).toBeNull();
    const octave = transposeFiltered(s, spec('voice2'), ids(s, spec('voice2')), -7)!;
    expect(octave.parts[0].measures[0].voice2?.[0].pitches).toEqual([p('C', 2)]);
  });

  it('puts an articulation on the filtered notes, and takes it off when all have it', () => {
    const s = sample();
    const f = spec('voice1');
    const on = articulateFiltered(s, f, ids(s, f), 'tenuto')!;
    expect(on.parts[0].measures[0].events.filter((e) => e.artics?.includes('tenuto')).map((e) => e.id)).toEqual(['c1', 'n2', 'n3']);
    const off = articulateFiltered(on, f, ids(on, f), 'tenuto')!;
    expect(off.parts[0].measures[0].events.some((e) => e.artics?.includes('tenuto'))).toBe(false);
  });

  it('copies the top notes as one line', () => {
    const s = sample();
    const top = spec('top');
    expect(copiesAsLine(top)).toBe(true);
    expect(copiesAsLine(spec('top', 'bottom'))).toBe(false);
    expect(copiesAsLine(spec('voice2'))).toBe(true);
    expect(copiesAsLine(spec('dynamics'))).toBe(false);
    const clip = copyFiltered(s, top, ids(s, top), all(s))!;
    const line = clipScore(clip);
    const bar = line.parts[0].measures[0];
    expect(bar.events.map((e) => e.pitches.map((x) => x.step).join(''))).toEqual(['G', 'D', 'E', '']);
    expect(bar.voice2).toBeUndefined();
    expect(validate(line)).toEqual([]);
  });

  it('copies voice 2 as a line in voice 1', () => {
    const s = sample();
    const f = spec('voice2');
    const line = clipScore(copyFiltered(s, f, ids(s, f), all(s))!);
    expect(line.parts[0].measures[0].events[0].pitches).toEqual([p('C', 3)]);
  });
});

describe('filter commands', () => {
  it('keep the filtered selection beside the score, act on it, and drop it on other edits', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const score = sample();
    store.set({ score, selection: null, past: [], future: [], range: null, rangeEnds: null, filtered: null, view: 'all' });

    commands.openFilter();
    expect(store.get().filterDialog).toBe(true);
    expect(commands.runFilter(spec('dynamics'))).toBe(true);
    expect(store.get().filterDialog).toBe(false);
    expect(store.get().filtered).toMatchObject({ ids: ['c1'], label: '1 dynamic' });
    expect(JSON.stringify(store.get().score)).not.toContain('filtered');

    commands.deleteSelected();
    expect(store.get().score.parts[0].measures[0].events[0].dynamic).toBeUndefined();
    expect(store.get().filtered).toBeNull();
    commands.undo();
    expect(store.get().score.parts[0].measures[0].events[0].dynamic).toBe('p');

    // ↑ moves the filtered notes and keeps them filtered.
    commands.runFilter(spec('top'));
    commands.nudge(1);
    expect(store.get().score.parts[0].measures[0].events[0].pitches.map((x) => x.step)).toEqual(['C', 'E', 'A']);
    expect(store.get().filtered?.ids).toEqual(['c1', 'n2', 'n3', 'v2a']);
    // Copy takes the line.
    expect(commands.copySelection()).toBe(true);
    expect(store.get().clipboard).toBeTruthy();
    // Nothing found: the selection stays as it was.
    commands.clearFilter();
    expect(commands.runFilter({ categories: ['notehead'], head: 'diamond' })).toBe(false);
    expect(store.get().filtered).toBeNull();
    // Any other edit or a click drops it.
    commands.runFilter(spec('voice1'));
    commands.select(null);
    expect(store.get().filtered).toBeNull();
  });
});
