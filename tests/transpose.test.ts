import { describe, expect, it } from 'vitest';
import { TICKS_PER_QUARTER as TPQ } from '../src/model/durations';
import { setKey } from '../src/model/edit';
import { exampleScore } from '../src/model/example';
import { wholeRange } from '../src/model/range';
import { keyAt, newScore, validate } from '../src/model/score';
import {
  INTERVALS,
  shiftPitch,
  tonicOf,
  transposeChordSymbol,
  transposeKey,
  transposePitch,
  transposeScore,
  type Interval,
} from '../src/model/transpose';
import type { Pitch, Step } from '../src/model/types';

const p = (step: Step, octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const iv = (name: string): Interval => INTERVALS.find((i) => i.name === name) as Interval;

describe('transposing pitches', () => {
  it('spells by interval, not by sound', () => {
    expect(transposePitch(p('F', 4, 1), iv('Minor second'), true)).toEqual(p('G'));
    expect(transposePitch(p('F', 4, 1), iv('Major second'), true)).toEqual(p('G', 4, 1));
    expect(transposePitch(p('E'), iv('Minor second'), true)).toEqual(p('F'));
    expect(transposePitch(p('C'), iv('Augmented fourth'), true)).toEqual(p('F', 4, 1));
    expect(transposePitch(p('C'), iv('Diminished fifth'), true)).toEqual(p('G', 4, -1));
    expect(transposePitch(p('C'), iv('Minor third'), false)).toEqual(p('A', 3));
    expect(transposePitch(p('B'), iv('Octave'), true)).toEqual(p('B', 5));
    expect(transposePitch(p('E', 4, -1), iv('Perfect fifth'), true)).toEqual(p('B', 4, -1));
  });

  it('respells past a double sharp or flat', () => {
    // B double sharp up an augmented fourth would be E triple sharp.
    const q = transposePitch(p('B', 4, 2), iv('Augmented fourth'), true, 0);
    expect(Math.abs(q.alter)).toBeLessThanOrEqual(2);
    expect(shiftPitch(p('C', 4, 1), 1, 0)).toEqual(p('D', 4, -1));
  });

  it('finds the new key, preferring the simpler of two enharmonic keys', () => {
    expect(tonicOf(0)).toEqual(p('C'));
    expect(tonicOf(-2)).toEqual(p('B', 4, -1));
    expect(tonicOf(6)).toEqual(p('F', 4, 1));
    expect(transposeKey(0, iv('Major second'), true)).toEqual({ key: 2, respell: 0 });
    expect(transposeKey(2, iv('Major second'), false)).toEqual({ key: 0, respell: 0 });
    expect(transposeKey(-3, iv('Perfect fifth'), true)).toEqual({ key: -2, respell: 0 });
    // B major up a major second is C# major (7 sharps): D flat major (5 flats) is simpler.
    expect(transposeKey(5, iv('Major second'), true)).toEqual({ key: -5, respell: 1 });
    expect(transposeKey(0, iv('Augmented fourth'), true)).toEqual({ key: 6, respell: 0 });
  });

  it('moves chord symbols', () => {
    expect(transposeChordSymbol('Am7', iv('Major second'), true)).toBe('Bm7');
    expect(transposeChordSymbol('Bb/D', iv('Minor third'), true)).toBe('Db/F');
    expect(transposeChordSymbol('F#m7b5', iv('Minor second'), true)).toBe('Gm7b5');
    expect(transposeChordSymbol('N.C.', iv('Minor second'), true)).toBe('N.C.');
  });
});

describe('transposing a score', () => {
  it('C major up a major second: D major, with D major spellings', () => {
    let score = newScore({ bars: 1 });
    const pitches = [p('C'), p('E'), p('F'), p('B')];
    score.parts[0].measures[0].events = pitches.map((x, i) => ({ id: `n${i}`, base: 'q', dots: 0, pitches: [x] }));
    score = transposeScore(score, null, iv('Major second'), true) as typeof score;
    expect(score.bars[0].key).toBe(2);
    expect(score.parts[0].measures[0].events.map((e) => e.pitches[0])).toEqual([p('D'), p('F', 4, 1), p('G'), p('C', 5, 1)]);
    expect(validate(score)).toEqual([]);
  });

  it('changes every key signature of the whole score, and respells into an enharmonic key', () => {
    let score = exampleScore(); // D major
    score = setKey(score, 4, -1)!.score; // F major from bar 5
    const up = transposeScore(score, wholeRange(score), iv('Perfect fourth'), true);
    expect(up && keyAt(up, 0)).toBe(1); // G major
    expect(up && keyAt(up, 4)).toBe(-2); // B flat major
    const first = up?.parts[0].measures[0].events[0].pitches[0];
    expect(first).toEqual(p('B', 5)); // F#5 up a fourth
    // B major up a major second: D flat major, notes spelled with flats.
    let b = newScore({ bars: 1, key: 5 });
    b.parts[0].measures[0].events = [{ id: 'x', base: 'w', dots: 0, pitches: [p('D', 4, 1)] }];
    b = transposeScore(b, null, iv('Major second'), true) as typeof b;
    expect(b.bars[0].key).toBe(-5);
    expect(b.parts[0].measures[0].events[0].pitches[0]).toEqual(p('F'));
  });

  it('leaves key signatures alone for part of the score', () => {
    const score = exampleScore();
    const r = { fromBar: 1, fromTick: 0, toBar: 1, toTick: 4 * TPQ, partIds: [score.parts[0].id] };
    const out = transposeScore(score, r, iv('Major second'), false);
    expect(out?.bars[0].key).toBe(2);
    expect(out?.parts[0].measures[1].events[0].pitches[0]).toEqual(p('G', 5));
    expect(out?.parts[0].measures[0].events[0].pitches[0]).toEqual(p('F', 5, 1));
    expect(out?.parts[1].measures[1]).toEqual(score.parts[1].measures[1]);
  });

  it('refuses to go off the end of the usable octaves', () => {
    const score = newScore({ bars: 1 });
    score.parts[0].measures[0].events = [{ id: 'x', base: 'w', dots: 0, pitches: [p('C', 8)] }];
    expect(transposeScore(score, null, iv('Octave'), true)).toBeNull();
  });
});
