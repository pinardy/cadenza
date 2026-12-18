import { describe, expect, it } from 'vitest';
import { DEFAULT_QUANTISE, pairEvents, recordTake, takeStaves, type TakeEvent } from '../src/io/recording';
import { qwertyNote } from '../src/state/recordKeys';
import { DEFAULT_RECORD, loadRecording } from '../src/state/recorder';
import { midi } from '../src/model/pitch';
import { newScore, validate } from '../src/model/score';
import type { Measure, NoteEvent, Score } from '../src/model/types';
import { voicesOf } from '../src/model/voices';

/** A note played from `start` for `len` seconds. */
const play = (start: number, len: number, note: number, vel = 80): TakeEvent[] => [
  { time: start, note, on: true, vel },
  { time: start + len, note, on: false },
];

/** Pitches and written values of a bar's voice-1 events, as "C4:q", "r:8", "3[C4:8]" for a triplet member. */
function bar(m: Measure, voice = 1): string[] {
  const events = voicesOf(m).find((v) => v.voice === voice)?.events ?? [];
  return events.map((e: NoteEvent) => {
    const what = e.pitches.length ? e.pitches.map((p) => `${p.step}${p.alter === 1 ? '#' : p.alter === -1 ? 'b' : ''}${p.octave}`).join('+') : 'r';
    const v = e.measureRest ? 'bar' : `${e.base}${e.dots ? '.' : ''}`;
    return e.tuplet ? `3[${what}:${v}]` : `${what}:${v}`;
  });
}

/** A violin score at 120 (a beat is half a second) in 4/4. */
const violin = (opts: Parameters<typeof newScore>[0] = {}): Score => newScore({ tempo: 120, bars: 4, ...opts });

describe('the recorder', () => {
  it('quantises as io/recording.ts does by default, and fetches it on demand', async () => {
    expect({ grid: DEFAULT_RECORD.grid, triplets: DEFAULT_RECORD.triplets }).toEqual(DEFAULT_QUANTISE);
    expect((await loadRecording()).recordTake).toBe(recordTake);
  });
});

describe('pairing note-ons and note-offs', () => {
  it('pairs each key with its release, in time order', () => {
    const notes = pairEvents([...play(0.5, 0.4, 62), ...play(0, 0.4, 60)]);
    expect(notes.map((n) => [n.note, n.start, n.end])).toEqual([
      [60, 0, 0.4],
      [62, 0.5, 0.9],
    ]);
  });

  it('ends a note pressed again, and ends held keys when the take stops', () => {
    const notes = pairEvents([{ time: 0, note: 60, on: true }, { time: 1, note: 60, on: true }, { time: 1.5, note: 64, on: true }], 2);
    expect(notes.map((n) => [n.note, n.start, n.end])).toEqual([
      [60, 0, 1],
      [60, 1, 2],
      [64, 1.5, 2],
    ]);
  });

  it('keeps a note played a moment early in the count-in, and drops earlier ones', () => {
    const notes = pairEvents([...play(-0.1, 0.5, 60), ...play(-1, 0.5, 62)]);
    expect(notes.map((n) => [n.note, n.start])).toEqual([[60, 0]]);
  });
});

describe('recording a take into a staff', () => {
  it('writes quarter notes played a little unevenly as quarter notes', () => {
    const score = violin();
    const partId = score.parts[0].id;
    const events = [...play(0.02, 0.45, 60), ...play(0.49, 0.47, 62), ...play(1.03, 0.44, 64), ...play(1.48, 0.5, 65)];
    const take = recordTake(score, events, { partId, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 2 });
    expect(validate(take.score)).toEqual([]);
    expect(bar(take.score.parts[0].measures[0])).toEqual(['C4:q', 'D4:q', 'E4:q', 'F4:q']);
    expect(take.firstBar).toBe(0);
    expect(take.lastBar).toBe(0);
    expect(take.notes).toBe(4);
    // Bars after the take are untouched.
    expect(take.score.parts[0].measures[1]).toEqual(score.parts[0].measures[1]);
  });

  it('starts at the selected bar and adds bars when the take runs past the end', () => {
    const score = violin();
    const partId = score.parts[0].id;
    // From bar 4 (the last), two bars of whole notes.
    const take = recordTake(score, [...play(0, 1.95, 67), ...play(2, 1.95, 69)], { partId, fromBar: 3, quantise: DEFAULT_QUANTISE, until: 4 });
    expect(take.score.bars.length).toBe(5);
    expect(bar(take.score.parts[0].measures[3])).toEqual(['G4:w']);
    expect(bar(take.score.parts[0].measures[4])).toEqual(['A4:w']);
    expect(take.score.parts[0].measures[0]).toEqual(score.parts[0].measures[0]);
    expect(validate(take.score)).toEqual([]);
  });

  it('ties a note held over the bar line', () => {
    const score = violin();
    const take = recordTake(score, play(1, 2, 60), { partId: score.parts[0].id, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 4 });
    const [a, b] = take.score.parts[0].measures;
    expect(bar(a)).toEqual(['r:h', 'C4:h']);
    expect(a.events[1].tie).toBe(true);
    expect(bar(b)).toEqual(['C4:h', 'r:h']);
  });

  it('rounds to eighths on the eighth grid', () => {
    const score = violin();
    const partId = score.parts[0].id;
    // Four 16ths then a dotted-eighth-ish figure: on the eighth grid they come out as eighths.
    const events = [...play(0, 0.24, 60), ...play(0.25, 0.24, 62), ...play(0.5, 0.24, 64), ...play(0.76, 0.22, 65)];
    const sixteen = recordTake(score, events, { partId, fromBar: 0, quantise: { grid: 16, triplets: false }, until: 2 });
    expect(bar(sixteen.score.parts[0].measures[0]).slice(0, 4)).toEqual(['C4:8', 'D4:8', 'E4:8', 'F4:8']);
    const late = [...play(0, 0.08, 60), ...play(0.1, 0.1, 62)];
    const s16 = recordTake(score, late, { partId, fromBar: 0, quantise: { grid: 16, triplets: false }, until: 2 });
    expect(bar(s16.score.parts[0].measures[0]).slice(0, 2)).toEqual(['C4:16', 'D4:16']);
    const s8 = recordTake(score, late, { partId, fromBar: 0, quantise: { grid: 8, triplets: false }, until: 2 });
    // Both land on the beat on an eighth grid: a chord.
    expect(bar(s8.score.parts[0].measures[0])[0]).toBe('C4+D4:8');
    expect(validate(s8.score)).toEqual([]);
  });

  it('finds triplets when they are on, and rounds them away when they are off', () => {
    const score = violin();
    const partId = score.parts[0].id;
    const third = 0.5 / 3;
    const events = [...play(0, third * 0.9, 60), ...play(third, third * 0.9, 62), ...play(2 * third, third * 0.9, 64), ...play(0.5, 0.45, 65)];
    const on = recordTake(score, events, { partId, fromBar: 0, quantise: { grid: 16, triplets: true }, until: 2 });
    expect(bar(on.score.parts[0].measures[0]).slice(0, 4)).toEqual(['3[C4:8]', '3[D4:8]', '3[E4:8]', 'F4:q']);
    const off = recordTake(score, events, { partId, fromBar: 0, quantise: { grid: 16, triplets: false }, until: 2 });
    expect(off.score.parts[0].measures[0].events.some((e) => e.tuplet)).toBe(false);
    expect(validate(on.score)).toEqual([]);
    expect(validate(off.score)).toEqual([]);
  });

  it('follows tempo changes in the score', () => {
    // Bar 2 slows to 60: a beat lasts a second there.
    const score = violin();
    score.parts[0].measures[1].events[0].tempoText = '♩ = 60';
    const partId = score.parts[0].id;
    // Bar 1 lasts 2 s; then quarters at 1 s each.
    const events = [...play(2, 0.9, 60), ...play(3, 0.9, 62), ...play(4, 1.9, 64)];
    const take = recordTake(score, events, { partId, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 6 });
    expect(bar(take.score.parts[0].measures[0])).toEqual(['r:bar']);
    expect(bar(take.score.parts[0].measures[1])).toEqual(['C4:q', 'D4:q', 'E4:h']);
    // The tempo text written over is kept.
    expect(take.score.parts[0].measures[1].events[0].tempoText).toBe('♩ = 60');
  });

  it('writes overlapping lines in two voices', () => {
    const score = violin();
    const events = [...play(0, 1.95, 60), ...play(0, 0.45, 67), ...play(0.5, 0.45, 69), ...play(1, 0.45, 71), ...play(1.5, 0.45, 72)];
    const take = recordTake(score, events, { partId: score.parts[0].id, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 2 });
    const m = take.score.parts[0].measures[0];
    expect(bar(m)).toEqual(['G4:q', 'A4:q', 'B4:q', 'C5:q']);
    expect(bar(m, 2)).toEqual(['C4:w']);
    expect(validate(take.score)).toEqual([]);
  });

  it('splits a piano take between the hands', () => {
    const score = newScore({ tempo: 120, bars: 2, instruments: ['piano'] });
    const [upper, lower] = score.parts;
    expect(takeStaves(score, lower.id, true)).toEqual([upper.id, lower.id]);
    expect(takeStaves(score, lower.id, false)).toEqual([lower.id]);
    const events = [...play(0, 1.9, 48), ...play(0, 0.45, 72), ...play(0.5, 0.45, 74), ...play(1, 0.9, 76)];
    const take = recordTake(score, events, { partId: lower.id, fromBar: 0, quantise: DEFAULT_QUANTISE, split: true, until: 2 });
    expect(bar(take.score.parts[0].measures[0])).toEqual(['C5:q', 'D5:q', 'E5:h']);
    expect(bar(take.score.parts[1].measures[0])).toEqual(['C3:w']);
    expect(take.partIds).toEqual([upper.id, lower.id]);
    expect(validate(take.score)).toEqual([]);
  });

  it('spells in the key and moves keys for a transposing part shown at written pitch', () => {
    const score = violin({ key: -3 });
    const take = recordTake(score, play(0, 1.9, 63), { partId: score.parts[0].id, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 2 });
    expect(bar(take.score.parts[0].measures[0])).toEqual(['Eb4:w']);
    // A B♭ clarinet: the written D sounds C, so the score keeps C.
    const clar = newScore({ tempo: 120, bars: 2, instruments: ['clarinet'] });
    const t2 = recordTake(clar, play(0, 1.9, 62), { partId: clar.parts[0].id, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 2, transpose: -2 });
    expect(midi(t2.score.parts[0].measures[0].events[0].pitches[0])).toBe(60);
  });

  it('works in a pickup bar and in 6/8', () => {
    const score = newScore({ tempo: 120, bars: 3, pickup: 10080 });
    // The pickup is one beat (half a second), then bar 1.
    const take = recordTake(score, [...play(0, 0.45, 67), ...play(0.5, 1.9, 72)], { partId: score.parts[0].id, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 2.5 });
    expect(bar(take.score.parts[0].measures[0])).toEqual(['G4:q']);
    expect(bar(take.score.parts[0].measures[1])).toEqual(['C5:w']);
    const compound = newScore({ tempo: 120, bars: 2, time: { beats: 6, beatType: 8 } });
    // An eighth is a quarter of a second at ♩ = 120.
    const t2 = recordTake(compound, [...play(0, 0.7, 60), ...play(0.75, 0.7, 62)], { partId: compound.parts[0].id, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 1.5 });
    expect(bar(t2.score.parts[0].measures[0])).toEqual(['C4:q.', 'D4:q.']);
  });

  it('writes nothing when nothing was played, and rests through bars played over in silence', () => {
    const score = violin();
    const none = recordTake(score, [], { partId: score.parts[0].id, fromBar: 0, quantise: DEFAULT_QUANTISE });
    expect(none.notes).toBe(0);
    expect(none.score).toBe(score);
    const late = recordTake(score, play(4.5, 0.45, 60), { partId: score.parts[0].id, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 5 });
    expect(late.lastBar).toBe(2);
    expect(bar(late.score.parts[0].measures[2])).toEqual(['r:q', 'C4:q', 'r:h']);
  });
});

describe('the computer keyboard as a piano', () => {
  it('maps the middle row to white keys and the row above to black keys, from the octave given', () => {
    expect(qwertyNote('a', 60)).toBe(60);
    expect(qwertyNote('w', 60)).toBe(61);
    expect(qwertyNote('s', 60)).toBe(62);
    expect(qwertyNote('k', 60)).toBe(72);
    expect(qwertyNote('j', 48)).toBe(59);
    expect(qwertyNote('q', 60)).toBeNull();
    expect(qwertyNote('A', 60)).toBe(60);
  });
});

describe('tidying the ends of notes', () => {
  it('holds notes let go a little early, and keeps the rests of detached playing', () => {
    const score = violin();
    const partId = score.parts[0].id;
    // Quarters held for 85% of a beat: quarters. Eighths held for half their length: eighths and rests.
    const held = [...play(0, 0.425, 60), ...play(0.5, 0.425, 62), ...play(1, 0.125, 64), ...play(1.25, 0.125, 65), ...play(1.5, 0.125, 67)];
    const take = recordTake(score, held, { partId, fromBar: 0, quantise: { grid: 16, triplets: false }, until: 2 });
    expect(bar(take.score.parts[0].measures[0])).toEqual(['C4:q', 'D4:q', 'E4:16', 'r:16', 'F4:16', 'r:16', 'G4:16', 'r:16', 'r:8']);
  });
});

describe('recording with the staves and drums on main', () => {
  it('writes drum keys (General MIDI) where the drum map puts them', async () => {
    const { DRUM_KITS, pitchForGm } = await import('../src/model/percussion');
    const score = newScore({ tempo: 120, bars: 2, instruments: ['drum-kit'] });
    // Bass drum (36) and snare (38) in turn.
    const take = recordTake(score, [...play(0, 0.45, 36), ...play(0.5, 0.45, 38), ...play(1, 0.45, 36), ...play(1.5, 0.45, 38)], { partId: score.parts[0].id, fromBar: 0, quantise: DEFAULT_QUANTISE, until: 2 });
    const events = take.score.parts[0].measures[0].events;
    expect(events.map((e) => e.pitches[0])).toEqual([36, 38, 36, 38].map((n) => pitchForGm(DRUM_KITS['drum-kit'], n)));
    expect(validate(take.score)).toEqual([]);
  });

  it('never counts an ossia staff as a piano hand', () => {
    const score = newScore({ tempo: 120, bars: 2, instruments: ['piano'] });
    const [upper, lower] = score.parts;
    const ossia = { ...upper, id: 'oss', ossiaOf: upper.id };
    const withOssia = { ...score, parts: [ossia, upper, lower] };
    expect(takeStaves(withOssia, lower.id, true)).toEqual([upper.id, lower.id]);
    expect(takeStaves(withOssia, 'oss', true)).toEqual(['oss']);
  });
});
