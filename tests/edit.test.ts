import { describe, expect, it } from 'vitest';
import { stepSelection } from '../src/model/cursor';
import { TICKS_PER_QUARTER as TPQ, durTicks, fillRests, splitNote } from '../src/model/durations';
import {
  addInstrument,
  deleteBar,
  deleteEvent,
  enterNote,
  enterNoteAt,
  enterRest,
  insertBar,
  removePart,
  setAccidental,
  setKey,
  setTime,
  setValue,
  toggleChordPitch,
  toggleTie,
  transpose,
} from '../src/model/edit';
import { nearestStep, spellMidi, midi } from '../src/model/pitch';
import { firstSelection, locate, newScore, timeAt, validate } from '../src/model/score';
import type { Pitch, Score, Selection } from '../src/model/types';

const C4: Pitch = { step: 'C', alter: 0, octave: 4 };
const E4: Pitch = { step: 'E', alter: 0, octave: 4 };
const G4: Pitch = { step: 'G', alter: 0, octave: 4 };
const Q = { base: 'q', dots: 0 } as const;

function shape(score: Score, part = 0, bar = 0): string {
  return score.parts[part].measures[bar].events
    .map((e) => (e.measureRest ? 'R' : `${e.base}${'.'.repeat(e.dots)}${e.pitches.length ? '' : 'r'}${e.tie ? '~' : ''}`))
    .join(' ');
}

function must<T>(v: T | null): T {
  expect(v).not.toBeNull();
  return v as T;
}

describe('durations', () => {
  it('splits awkward lengths into tied values', () => {
    expect(splitNote(TPQ)).toEqual([{ base: 'q', dots: 0 }]);
    expect(splitNote(TPQ * 1.5)).toEqual([{ base: 'q', dots: 1 }]);
    expect(splitNote(TPQ * 1.25).map((v) => durTicks(v.base, v.dots))).toEqual([TPQ, TPQ / 4]);
  });
  it('fills gaps with rests that sit on the beat', () => {
    const t44 = { beats: 4, beatType: 4 };
    expect(fillRests(TPQ / 2, TPQ * 3.5, t44).map((v) => v.base)).toEqual(['8', 'q', 'h']);
    expect(fillRests(0, TPQ * 1.5, { beats: 6, beatType: 8 })).toEqual([{ base: 'q', dots: 1 }]);
  });
});

describe('note entry', () => {
  it('replaces a bar rest with a note and pads the bar', () => {
    const s0 = newScore();
    const r = must(enterNote(s0, firstSelection(s0) as Selection, [C4], Q));
    expect(shape(r.score)).toBe('q qr hr');
    expect(validate(r.score)).toEqual([]);
    expect(locate(r.score, r.selection)?.tick).toBe(TPQ);
    expect(shape(s0)).toBe('R'); // original untouched
  });

  it('enters a run of notes and moves into the next bar', () => {
    let s = newScore({ bars: 1 });
    let sel = firstSelection(s) as Selection;
    for (let i = 0; i < 5; i++) {
      const r = must(enterNote(s, sel, [C4], Q));
      s = r.score;
      sel = r.selection as Selection;
    }
    expect(shape(s, 0, 0)).toBe('q q q q');
    expect(shape(s, 0, 1)).toBe('q qr hr');
    expect(s.bars.length).toBe(2);
    expect(validate(s)).toEqual([]);
  });

  it('ties a note across the barline when it does not fit', () => {
    const s0 = newScore({ bars: 2 });
    const r = must(enterNoteAt(s0, s0.parts[0].id, 0, TPQ * 3, [C4], { base: 'h', dots: 0 }));
    expect(shape(r.score, 0, 0)).toBe('hr qr q~');
    expect(shape(r.score, 0, 1)).toBe('q qr hr');
    expect(validate(r.score)).toEqual([]);
  });

  it('keeps the head of a note that a new note cuts into', () => {
    const s0 = newScore({ bars: 1 });
    const a = must(enterNote(s0, firstSelection(s0) as Selection, [C4], { base: 'h', dots: 0 }));
    const b = must(enterNoteAt(a.score, a.score.parts[0].id, 0, TPQ, [E4], Q));
    expect(shape(b.score)).toBe('q q hr');
    expect(b.score.parts[0].measures[0].events[0].pitches[0].step).toBe('C');
    expect(b.score.parts[0].measures[0].events[1].pitches[0].step).toBe('E');
  });

  it('writes explicit rests and deleting the last note restores the bar rest', () => {
    const s0 = newScore({ bars: 1 });
    const a = must(enterRest(s0, firstSelection(s0) as Selection, Q));
    expect(shape(a.score)).toBe('qr qr hr');
    const b = must(enterNote(a.score, a.selection as Selection, [G4], Q));
    expect(shape(b.score)).toBe('qr q hr');
    const noteSel = { partId: b.score.parts[0].id, eventId: b.score.parts[0].measures[0].events[1].id };
    const c = must(deleteEvent(b.score, noteSel));
    expect(shape(c.score)).toBe('R');
  });

  it('builds and trims chords', () => {
    const s0 = newScore({ bars: 1 });
    const sel = firstSelection(s0) as Selection;
    const a = must(toggleChordPitch(s0, sel, C4, Q));
    const b = must(toggleChordPitch(a.score, a.selection as Selection, G4, Q));
    const c = must(toggleChordPitch(b.score, b.selection as Selection, E4, Q));
    const ev = () => c.score.parts[0].measures[0].events[0];
    expect(ev().pitches.map((p) => p.step).join('')).toBe('CEG');
    const d = must(toggleChordPitch(c.score, c.selection as Selection, E4, Q));
    expect(d.score.parts[0].measures[0].events[0].pitches.map((p) => p.step).join('')).toBe('CG');
  });

  it('changes duration, pitch, accidental and ties', () => {
    const s0 = newScore({ bars: 1, key: 1 });
    const a = must(enterNote(s0, firstSelection(s0) as Selection, [C4], Q));
    const sel = { partId: a.score.parts[0].id, eventId: a.score.parts[0].measures[0].events[0].id };
    const b = must(setValue(a.score, sel, { base: 'h', dots: 1 }));
    expect(shape(b.score)).toBe('h. qr');
    const c = must(transpose(b.score, b.selection as Selection, 3));
    const p = c.score.parts[0].measures[0].events[0].pitches[0];
    expect(p).toEqual({ step: 'F', alter: 1, octave: 4 }); // G major gives F sharp
    const d = must(setAccidental(c.score, c.selection as Selection, 0));
    expect(d.score.parts[0].measures[0].events[0].pitches[0].alter).toBe(0);
    const e = must(toggleTie(d.score, d.selection as Selection));
    expect(shape(e.score, 0, 0)).toBe('h.~ q~');
    expect(shape(e.score, 0, 1)).toBe('h hr');
    expect(validate(e.score)).toEqual([]);
  });

  it('steps the cursor through events and stops at the ends', () => {
    const s0 = newScore({ bars: 2 });
    const first = firstSelection(s0) as Selection;
    expect(stepSelection(s0, first, -1)).toBeNull();
    const second = must(stepSelection(s0, first, 1));
    expect(locate(s0, second)?.measureIdx).toBe(1);
    expect(stepSelection(s0, second, 1)).toBeNull();
  });
});

describe('bars and signatures', () => {
  it('refits bars when the time signature changes', () => {
    let s = newScore({ bars: 2 });
    let sel = firstSelection(s) as Selection;
    for (let i = 0; i < 4; i++) {
      const r = must(enterNote(s, sel, [C4], Q));
      s = r.score;
      sel = r.selection as Selection;
    }
    const r = must(setTime(s, 0, { beats: 3, beatType: 4 }));
    expect(shape(r.score, 0, 0)).toBe('q q q');
    expect(validate(r.score)).toEqual([]);
    const back = must(setTime(r.score, 1, { beats: 4, beatType: 4 }));
    expect(timeAt(back.score, 0).beats).toBe(3);
    expect(timeAt(back.score, 1).beats).toBe(4);
    expect(validate(back.score)).toEqual([]);
  });

  it('inserts and deletes bars, carrying signatures along', () => {
    const s0 = newScore({ bars: 3, key: 2 });
    const a = insertBar(s0, 0);
    expect(a.score.bars.length).toBe(4);
    expect(a.score.bars[0].key).toBe(2);
    expect(a.score.bars[1].key).toBeUndefined();
    const keyed = must(setKey(a.score, 2, -1));
    const b = must(deleteBar(keyed.score, 2));
    expect(b.score.bars.length).toBe(3);
    expect(b.score.bars[2].key).toBe(-1); // the bar that slides in keeps its key
    const c = must(deleteBar(keyed.score, 0));
    expect(c.score.bars[0].key).toBe(2);
    expect(c.score.bars[0].time).toEqual({ beats: 4, beatType: 4 });
    expect(validate(c.score)).toEqual([]);
  });
});

describe('parts', () => {
  it('adds a piano as two braced staves and removes them together', () => {
    const s0 = newScore();
    const a = addInstrument(s0, 'piano');
    expect(a.score.parts.map((p) => p.clef)).toEqual(['treble', 'treble', 'bass']);
    expect(a.score.parts[1].group).toBe(a.score.parts[2].group);
    const b = must(removePart(a.score, a.score.parts[2].id));
    expect(b.score.parts.length).toBe(1);
    expect(removePart(b.score, b.score.parts[0].id)).toBeNull();
  });

  it('numbers repeated instruments', () => {
    const a = addInstrument(newScore(), 'violin');
    expect(a.score.parts.map((p) => p.name)).toEqual(['Violin 1', 'Violin 2']);
  });
});

describe('pitch helpers', () => {
  it('picks the nearest octave for a letter', () => {
    expect(nearestStep('B', C4, 0)).toEqual({ step: 'B', alter: 0, octave: 3 });
    expect(nearestStep('F', C4, 1)).toEqual({ step: 'F', alter: 1, octave: 4 });
  });
  it('spells piano keys by key signature', () => {
    expect(spellMidi(61, 2)).toEqual({ step: 'C', alter: 1, octave: 4 });
    expect(spellMidi(61, -4)).toEqual({ step: 'D', alter: -1, octave: 4 });
    expect(midi(spellMidi(58, 0))).toBe(58);
    expect(spellMidi(59, -7)).toEqual({ step: 'C', alter: -1, octave: 4 });
  });
});
