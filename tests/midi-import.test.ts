import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { fromMidi, parseSmf, toMidi, vlq } from '../src/io/midi';
import { detectPickup, planTempo, splitHands, trimLegato, type ReadNote } from '../src/io/midiImport';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { enterNote, type EditResult } from '../src/model/edit';
import { cyclePedal, nextPedal, pedalOverRange, pedalSpans, sustainNotes } from '../src/model/pedal';
import { midi } from '../src/model/pitch';
import { firstSelection, newScore, validate } from '../src/model/score';
import { voicesOf } from '../src/model/voices';
import type { DurationBase, Measure, NoteEvent, Pitch, Score, Selection, Step } from '../src/model/types';

const Q = 10080;
const PPQ = 480;

// --- Hand-made MIDI files -----------------------------------------------------------------------

interface Ev {
  t: number;
  b: number[];
}

const on = (t: number, n: number, v = 80, ch = 0): Ev => ({ t, b: [0x90 | ch, n, v] });
const off = (t: number, n: number, ch = 0): Ev => ({ t, b: [0x80 | ch, n, 0] });
/** A note: start and length in file ticks (480 a quarter). */
const note = (t: number, len: number, n: number, v = 80): Ev[] => [on(t, n, v), off(t + len, n)];
const tempo = (t: number, bpm: number): Ev => {
  const us = Math.round(60_000_000 / bpm);
  return { t, b: [0xff, 0x51, 3, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff] };
};
const timeSig = (t: number, n: number, d: number): Ev => ({ t, b: [0xff, 0x58, 4, n, Math.log2(d), 24, 8] });
const cc = (t: number, c: number, v: number): Ev => ({ t, b: [0xb0, c, v] });
const program = (p: number): Ev => ({ t: 0, b: [0xc0, p] });

/** A type 1 file: a conductor track and one track per list. Note-offs go before note-ons at a tick. */
function smf(conductor: Ev[], ...tracks: Ev[][]): Uint8Array {
  const chunk = (events: Ev[]) => {
    const rank = (e: Ev) => ((e.b[0] & 0xf0) === 0x80 ? 0 : 1);
    const sorted = events.map((e, i) => ({ e, i })).sort((a, b) => a.e.t - b.e.t || rank(a.e) - rank(b.e) || a.i - b.i);
    const body: number[] = [];
    let last = 0;
    for (const { e } of sorted) {
      body.push(...vlq(e.t - last), ...e.b);
      last = e.t;
    }
    body.push(0, 0xff, 0x2f, 0);
    return [0x4d, 0x54, 0x72, 0x6b, (body.length >>> 24) & 0xff, (body.length >>> 16) & 0xff, (body.length >>> 8) & 0xff, body.length & 0xff, ...body];
  };
  const all = [conductor, ...tracks];
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 1, 0, all.length, PPQ >> 8, PPQ & 0xff, ...all.flatMap(chunk)]);
}

/** Pitches (MIDI numbers joined by +, or r) and written values of a voice of a bar. */
const shape = (events: NoteEvent[] | undefined) =>
  (events ?? []).map((e) => `${e.pitches.map(midi).join('+') || 'r'}:${e.base}${e.dots ? '.' : ''}${e.tuplet ? `/${e.tuplet.actual}` : ''}${e.tie ? '~' : ''}`);

const voice = (m: Measure, v: 1 | 2 | 3 | 4) => voicesOf(m).find((x) => x.voice === v)?.events;

function p(name: string): Pitch {
  const m = /^([A-G])(#|b)?(\d)$/.exec(name) as RegExpExecArray;
  return { step: m[1] as Step, alter: m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0, octave: Number(m[3]) };
}

function write(score: Score, partIdx: number, notes: [string, DurationBase][]): Score {
  let sel = firstSelection(score, partIdx) as Selection;
  for (const [names, base] of notes) {
    const res = enterNote(score, sel, names ? names.split(' ').map(p) : [], { base, dots: 0 }) as EditResult;
    score = res.score;
    sel = res.selection as Selection;
  }
  return score;
}

const at = (score: Score, partIdx: number, m: number, i: number): Selection => ({ partId: score.parts[partIdx].id, eventId: score.parts[partIdx].measures[m].events[i].id });

// --- 1. Voices ----------------------------------------------------------------------------------

describe('MIDI import: voices', () => {
  const fourFour = [timeSig(0, 4, 4), tempo(0, 120)];

  it('keeps notes that start and end together as one chord in voice 1', () => {
    const { score, warnings } = fromMidi(smf(fourFour, [...note(0, 960, 60), ...note(0, 960, 64), ...note(0, 960, 67), ...note(960, 960, 72)]));
    expect(validate(score)).toEqual([]);
    const m = score.parts[0].measures[0];
    expect(shape(m.events)).toEqual(['60+64+67:h', '72:h']);
    expect(voicesOf(m)).toHaveLength(1);
    expect(warnings.join(' ')).not.toMatch(/voices 2/);
  });

  it('keeps a loosely played chord together', () => {
    // A chord whose notes are let go up to a 32nd apart, then a quarter.
    const chord = [...note(0, 1440, 60), ...note(5, 1470, 64), ...note(0, 1500, 67)];
    const { score } = fromMidi(smf(fourFour, [...chord, ...note(1440, 480, 72)]));
    const m = score.parts[0].measures[0];
    expect(voicesOf(m)).toHaveLength(1);
    expect(shape(m.events)).toEqual(['60+64+67:h.', '72:q']);
  });

  it('puts an independent held line in voice 2, the higher line in voice 1', () => {
    // Quarters E5 D5 C5 D5 over a whole-note C4 that starts with them.
    const melody = [76, 74, 72, 74].flatMap((n, i) => note(i * 480, 480, n));
    const { score, warnings } = fromMidi(smf(fourFour, [...melody, ...note(0, 1920, 60)]));
    expect(validate(score)).toEqual([]);
    const m = score.parts[0].measures[0];
    expect(shape(voice(m, 1))).toEqual(['76:q', '74:q', '72:q', '74:q']);
    expect(shape(voice(m, 2))).toEqual(['60:w']);
    expect(warnings.join(' ')).toMatch(/1 overlapping note went into voices 2 to 4/);
  });

  it('puts a lower line that starts first in voice 2 too (voices go by pitch)', () => {
    // A half note G4 from beat 1, and a higher line that comes in on beat 2 while it holds.
    const { score } = fromMidi(smf(fourFour, [...note(0, 960, 67), ...note(480, 480, 76), ...note(960, 480, 77), ...note(1440, 480, 79)]));
    const m = score.parts[0].measures[0];
    expect(shape(voice(m, 1))).toEqual(['r:q', '76:q', '77:q', '79:q']);
    expect(shape(voice(m, 2))).toEqual(['67:h', 'r:h']);
  });

  it('trims small legato overlaps instead of making voices', () => {
    // Each quarter is held a 64th (30 of 480 ticks) into the next.
    const melody = [60, 62, 64, 65].flatMap((n, i) => note(i * 480, 480 + (i < 3 ? 30 : 0), n));
    const { score, warnings } = fromMidi(smf(fourFour, melody));
    const m = score.parts[0].measures[0];
    expect(voicesOf(m)).toHaveLength(1);
    expect(shape(m.events)).toEqual(['60:q', '62:q', '64:q', '65:q']);
    expect(warnings.join(' ')).toMatch(/3 legato overlaps trimmed/);
  });

  it('trims overlaps up to a tenth of a long note', () => {
    const notes: ReadNote[] = [
      { start: 0, end: 4 * Q + Q / 5, note: 60, vel: 80 }, // a whole note held a fifth of a beat over (5%)
      { start: 4 * Q, end: 8 * Q, note: 62, vel: 80 },
      { start: 8 * Q, end: 9 * Q + Q / 2, note: 64, vel: 80 }, // half a beat into the next: a real overlap
      { start: 9 * Q, end: 10 * Q, note: 65, vel: 80 },
    ];
    expect(trimLegato(notes)).toBe(1);
    expect(notes[0].end).toBe(4 * Q);
    expect(notes[2].end).toBe(9 * Q + Q / 2);
  });

  it('keeps extra voices only in the bars that need them', () => {
    // Bar 1: two lines at once. Bar 2: one line.
    const bar1 = [...note(0, 480, 72), ...note(480, 480, 74), ...note(960, 960, 76), ...note(0, 1920, 64)];
    const bar2 = [0, 1, 2, 3].flatMap((i) => note(1920 + i * 480, 480, 72 - i));
    const { score } = fromMidi(smf(fourFour, [...bar1, ...bar2]));
    const [m1, m2] = score.parts[0].measures;
    expect(voicesOf(m1).map((v) => v.voice)).toEqual([1, 2]);
    expect(voicesOf(m2).map((v) => v.voice)).toEqual([1]);
    expect(shape(m2.events)).toEqual(['72:q', '71:q', '70:q', '69:q']);
  });

  it('opens up to four voices, and cuts a fifth line', () => {
    // Five notes that each start a quarter later and all last to the end of the bar.
    const stack = [60, 64, 67, 72, 76].flatMap((n, i) => note(i * 240, 1920 - i * 240, n));
    const { score, warnings } = fromMidi(smf(fourFour, stack));
    expect(validate(score)).toEqual([]);
    expect(voicesOf(score.parts[0].measures[0])).toHaveLength(4);
    expect(warnings.join(' ')).toMatch(/more than four lines overlap/);
  });
});

// --- 2. Tempo -----------------------------------------------------------------------------------

describe('MIDI import: tempo changes', () => {
  it('keeps a clear change as a metronome mark and leaves out small ones', () => {
    const plan = planTempo([
      { tick: 0, bpm: 120 },
      { tick: 4 * Q, bpm: 121.5 }, // 1.25%: left out
      { tick: 8 * Q, bpm: 90 },
      { tick: 12 * Q, bpm: 92 }, // 2.2% from 90: left out
      { tick: 16 * Q, bpm: 96 }, // 6.7%: kept
    ]);
    expect(plan.start).toBe(120);
    expect(plan.marks).toEqual([
      { tick: 8 * Q, text: '♩ = 90' },
      { tick: 16 * Q, text: '♩ = 96' },
    ]);
    expect(plan.smoothed).toBe(2);
  });

  it('writes rit. for a steady slowing curve, ending on its tempo', () => {
    const curve = Array.from({ length: 9 }, (_, i) => ({ tick: 8 * Q + (i * Q) / 2, bpm: 120 - i * 4 }));
    const plan = planTempo([{ tick: 0, bpm: 120 }, ...curve]);
    expect(plan.marks).toEqual([
      { tick: 8 * Q, text: 'rit.' },
      { tick: 12 * Q, text: '♩ = 88' },
    ]);
    expect(plan.ramps).toBe(1);
  });

  it('writes poco accel. for a gentle speeding up', () => {
    const curve = Array.from({ length: 5 }, (_, i) => ({ tick: (i + 1) * Q, bpm: 100 + (i + 1) * 2 }));
    expect(planTempo([{ tick: 0, bpm: 100 }, ...curve]).marks).toEqual([
      { tick: Q, text: 'poco accel.' },
      { tick: 5 * Q, text: '♩ = 110' },
    ]);
  });

  it('folds rubato (a curve both ways) into its median tempo', () => {
    const wobble = [108, 103, 109, 104, 110, 105].map((bpm, i) => ({ tick: 4 * Q + i * (Q / 2), bpm }));
    const plan = planTempo([{ tick: 0, bpm: 100 }, ...wobble]);
    expect(plan.marks).toEqual([{ tick: 4 * Q, text: '♩ = 108' }]);
    expect(plan.ramps).toBe(0);
  });

  it('treats a sudden jump inside a run of close events as a new tempo', () => {
    // A rit. in eighths, straight into "a tempo" an eighth later.
    const rit = Array.from({ length: 6 }, (_, i) => ({ tick: 4 * Q + (i * Q) / 2, bpm: 100 - (i + 1) * 4 }));
    const plan = planTempo([{ tick: 0, bpm: 100 }, ...rit, { tick: 7 * Q, bpm: 100 }]);
    expect(plan.marks).toEqual([
      { tick: 4 * Q, text: 'rit.' },
      { tick: 6.5 * Q, text: '♩ = 76' },
      { tick: 7 * Q, text: '♩ = 100' },
    ]);
  });

  it('puts the marks on the top staff and playback follows them', () => {
    const conductor = [timeSig(0, 4, 4), tempo(0, 120), tempo(1920, 60)];
    const melody = Array.from({ length: 8 }, (_, i) => note(i * 480, 480, 72));
    const { score, warnings } = fromMidi(smf(conductor, melody.flat()));
    expect(score.tempo).toBe(120);
    expect(score.parts[0].measures[1].events[0].tempoText).toBe('♩ = 60');
    expect(warnings.join(' ')).toMatch(/Tempo changes written as 1 metronome mark\b/);
    // Four beats at 120, four at 60: six seconds.
    expect(buildTimeline(score).total).toBeCloseTo(6, 5);
  });

  it('reads a performance file with a ritardando into a short tempo text', () => {
    const conductor = [timeSig(0, 4, 4), tempo(0, 100)];
    // A rit. over bar 2 in 8th-note steps.
    for (let i = 1; i <= 8; i++) conductor.push(tempo(1920 + i * 240, 100 - i * 4));
    const melody = Array.from({ length: 12 }, (_, i) => note(i * 480, 480, 72 + (i % 3)));
    const { score } = fromMidi(smf(conductor, melody.flat()));
    const texts = score.parts[0].measures.flatMap((m) => m.events.map((e) => e.tempoText).filter(Boolean));
    expect(texts).toEqual(['rit.', '♩ = 68']);
  });
});

// --- 3. Pickups ---------------------------------------------------------------------------------

describe('MIDI import: pickup bars', () => {
  const time = { beats: 4, beatType: 4 };
  const given = { timeGiven: true, oneTime: true };

  it('finds a pickup saved with rests before it', () => {
    expect(detectPickup([{ start: 3 * Q, end: 4 * Q }, { start: 4 * Q, end: 8 * Q }], time, given)).toEqual({ shift: 3 * Q, pickup: Q });
  });

  it('needs a time signature, a beat, and at most half a bar', () => {
    const notes = [{ start: 3 * Q, end: 4 * Q }, { start: 4 * Q, end: 8 * Q }];
    expect(detectPickup(notes, time, { timeGiven: false, oneTime: true })).toBeNull();
    // On beat 2: three beats of pickup is more than half a bar.
    expect(detectPickup([{ start: Q, end: 4 * Q }], time, given)).toBeNull();
    // Off the beat.
    expect(detectPickup([{ start: 3.5 * Q, end: 4 * Q }], time, given)).toBeNull();
  });

  it('finds a pickup saved from its first note when that ties fewer notes over bar lines', () => {
    // A quarter, then half notes: with bar lines at 4, 8, 12 beats, every other half note crosses one.
    const notes = [{ start: 0, end: Q }, ...Array.from({ length: 8 }, (_, i) => ({ start: Q + i * 2 * Q, end: Q + (i + 1) * 2 * Q }))];
    expect(detectPickup(notes, time, given)).toEqual({ shift: 0, pickup: Q });
    // Steady quarters cross no bar line either way: no pickup.
    const quarters = Array.from({ length: 12 }, (_, i) => ({ start: i * Q, end: (i + 1) * Q }));
    expect(detectPickup(quarters, time, given)).toBeNull();
  });

  it('writes the pickup bar and says so', () => {
    const melody = [...note(1440, 480, 67), ...note(1920, 1920, 72)];
    const { score, warnings } = fromMidi(smf([timeSig(0, 4, 4), tempo(0, 90)], melody));
    expect(validate(score)).toEqual([]);
    expect(score.bars[0].pickup).toBe(Q);
    expect(shape(score.parts[0].measures[0].events)).toEqual(['67:q']);
    expect(shape(score.parts[0].measures[1].events)).toEqual(['72:w']);
    expect(warnings.join(' ')).toMatch(/pickup bar of 1 beat\./);
  });

  it('round-trips a pickup through a MIDI file', () => {
    let score = newScore({ bars: 3, pickup: 2 * Q, instruments: ['flute'] });
    score = write(score, 0, [['G5', 'q'], ['A5', 'q'], ['B5', 'w'], ['C6', 'w']]);
    score.bars.length = 3;
    score.parts[0].measures.length = 3;
    expect(validate(score)).toEqual([]);
    const back = fromMidi(toMidi(score));
    expect(back.score.bars[0].pickup).toBe(2 * Q);
    expect(back.score.parts[0].measures.map((m) => shape(m.events))).toEqual(score.parts[0].measures.map((m) => shape(m.events)));
  });
});

// --- 4. Pedalling -------------------------------------------------------------------------------

describe('pedalling', () => {
  /** A piano score: C major arpeggio in the left hand, with notes for the right hand. */
  function piano(): Score {
    let score = newScore({ bars: 2, instruments: ['piano'] });
    score = write(score, 0, [['E5', 'h'], ['G5', 'h'], ['C6', 'w']]);
    score = write(score, 1, [['C3', 'q'], ['G3', 'q'], ['E3', 'q'], ['G3', 'q'], ['C3', 'w']]);
    score.bars.length = 2;
    for (const part of score.parts) part.measures.length = 2;
    return score;
  }

  it('cycles a note through Ped., *, change and none', () => {
    expect([undefined, 'down', 'up', 'change'].map((x) => nextPedal(x as never))).toEqual(['down', 'up', 'change', undefined]);
    let score = piano();
    for (const want of ['down', 'up', 'change', undefined]) {
      score = (cyclePedal(score, at(score, 1, 0, 0)) as EditResult).score;
      expect(score.parts[1].measures[0].events[0].pedal).toBe(want);
    }
  });

  it('pedals over a passage and takes it off again', () => {
    let score = piano();
    score = pedalOverRange(score, 1, 0, 0, 0, 2 * Q) as Score;
    expect(score.parts[1].measures[0].events.map((e) => e.pedal)).toEqual(['down', undefined, 'up', undefined]);
    score = pedalOverRange(score, 1, 0, 0, 0, 2 * Q) as Score;
    expect(score.parts[1].measures[0].events.map((e) => e.pedal)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('holds notes until the pedal comes up when playing', () => {
    const score = piano();
    score.tempo = 60;
    score.parts[1].measures[0].events[0].pedal = 'down';
    score.parts[1].measures[1].events[0].pedal = 'change';
    const notes = buildTimeline(score).notes;
    const c3 = notes.find((n) => n.midi === 48 && n.time === 0);
    const g3 = notes.filter((n) => n.midi === 55);
    // C3 rings to the change at the start of bar 2 (4 s); the first G3 only until the second G3 is played.
    expect(c3?.dur).toBeCloseTo(4, 5);
    expect(g3[0].dur).toBeCloseTo(2, 5);
    expect(g3[1].time + g3[1].dur).toBeCloseTo(4, 5);
    // The right hand shares the pedal: E5 rings on too.
    expect(notes.find((n) => n.midi === 76)?.dur).toBeCloseTo(4, 5);
    // A note let go just as the pedal changes is not caught by the new press.
    expect(notes.find((n) => n.midi === 79)?.dur).toBeCloseTo(2, 5);
  });

  it('works out pedal spans and sustain on their own', () => {
    expect(pedalSpans([{ at: 0, mark: 'down' }, { at: 2, mark: 'change' }, { at: 3, mark: 'up' }, { at: 5, mark: 'down' }], 8)).toEqual([
      [0, 2],
      [2, 3],
      [5, 8],
    ]);
    const notes = [
      { time: 0, dur: 0.5, midi: 60 },
      { time: 1, dur: 0.5, midi: 60 },
      { time: 0, dur: 4, midi: 48 },
    ];
    sustainNotes(notes, [[0, 3]]);
    expect(notes.map((n) => n.dur)).toEqual([1, 2, 4]);
  });

  it('writes the sustain pedal into a MIDI file and reads it back on the left hand', () => {
    const score = piano();
    score.parts[1].measures[0].events[0].pedal = 'down';
    score.parts[1].measures[0].events[2].pedal = 'change';
    score.parts[1].measures[1].events[0].pedal = 'up';
    const bytes = toMidi(score);
    const ccs = parseSmf(bytes).tracks[1].filter((e) => e.kind === 'cc');
    expect(ccs.map((e) => e.kind === 'cc' && [e.tick, e.controller, e.value])).toEqual([
      [0, 64, 127],
      [960, 64, 0],
      [960, 64, 127],
      [1920, 64, 0],
    ]);
    const back = fromMidi(bytes);
    expect(back.score.parts[1].measures[0].events.map((e) => e.pedal)).toEqual(['down', undefined, 'change', undefined]);
    expect(back.score.parts[1].measures[1].events[0].pedal).toBe('up');
    expect(back.score.parts[0].measures.flatMap((m) => m.events).some((e) => e.pedal)).toBe(false);
    expect(back.warnings.join(' ')).toMatch(/3 pedal marks added under the left hand/);
    expect(back.warnings.join(' ')).not.toMatch(/controller/);
  });

  it('snaps a pedal pressed just after the note onto that note', () => {
    const left = [...note(0, 960, 48), ...note(960, 960, 43)];
    const right = [...note(0, 1920, 72)];
    const pedal = [cc(20, 64, 127), cc(950, 64, 0), cc(980, 64, 100), cc(1900, 64, 0)];
    const { score } = fromMidi(smf([timeSig(0, 4, 4)], [program(0), ...left, ...right, ...pedal]));
    expect(score.parts).toHaveLength(2);
    expect(score.parts[1].measures[0].events.map((e) => e.pedal)).toEqual(['down', 'change']);
  });

  it('round-trips pedal marks through MusicXML', () => {
    const score = piano();
    score.parts[1].measures[0].events[0].pedal = 'down';
    score.parts[1].measures[0].events[2].pedal = 'change';
    score.parts[1].measures[1].events[0].pedal = 'up';
    const xml = toMusicXml(score);
    expect(xml).toContain('<pedal type="start" line="no" sign="yes"/>');
    expect(xml).toContain('<pedal type="change" line="no" sign="yes"/>');
    expect(xml).toContain('<pedal type="stop" line="no" sign="yes"/>');
    const back = fromMusicXml(xml).score;
    expect(back.parts[1].measures[0].events.map((e) => e.pedal)).toEqual(['down', undefined, 'change', undefined]);
    expect(back.parts[1].measures[1].events[0].pedal).toBe('up');
  });
});

// --- 5. Triplets --------------------------------------------------------------------------------

describe('MIDI import: triplets', () => {
  const conductor = [timeSig(0, 4, 4), tempo(0, 100)];

  it('finds triplet quarters over a half note', () => {
    const notes = [0, 320, 640].flatMap((t, i) => note(t, 320, 72 + i * 2));
    const { score } = fromMidi(smf(conductor, [...notes, ...note(960, 960, 79)]));
    expect(validate(score)).toEqual([]);
    expect(shape(score.parts[0].measures[0].events)).toEqual(['72:q/3', '74:q/3', '76:q/3', '79:h']);
  });

  it('finds triplet eighths within a beat', () => {
    const notes = [0, 160, 320].flatMap((t, i) => note(t, 160, 72 + i));
    const { score } = fromMidi(smf(conductor, [...notes, ...note(480, 480, 76), ...note(960, 960, 77)]));
    expect(shape(score.parts[0].measures[0].events)).toEqual(['72:8/3', '73:8/3', '74:8/3', '76:q', '77:h']);
  });

  it('finds triplet 16ths within an eighth', () => {
    const notes = [0, 80, 160].flatMap((t, i) => note(t, 80, 72 + i));
    const { score } = fromMidi(smf(conductor, [...notes, ...note(240, 240, 76), ...note(480, 480, 77), ...note(960, 960, 79)]));
    expect(shape(score.parts[0].measures[0].events)).toEqual(['72:16/3', '73:16/3', '74:16/3', '76:8', '77:q', '79:h']);
  });

  it('keeps short notes on triplet points as triplet eighths, not quarters', () => {
    // Staccato notes on beats 1, 1 and 2/3, 2 and 1/3: too short to be triplet quarters.
    const notes = [0, 320, 640].flatMap((t, i) => note(t, 120, 72 + i));
    const { score } = fromMidi(smf(conductor, notes));
    expect(shape(score.parts[0].measures[0].events)).toEqual(['72:8/3', 'r:8/3', '73:8/3', 'r:8/3', '74:8/3', 'r:8/3', 'r:h']);
  });

  it('leaves plain 16ths alone, even played a little loosely', () => {
    const notes = [0, 125, 235, 362].flatMap((t, i) => note(t, 110, 72 + i));
    const { score } = fromMidi(smf(conductor, [...notes, ...note(480, 1440, 60 + 12)]));
    expect(shape(score.parts[0].measures[0].events).slice(0, 4)).toEqual(['72:16', '73:16', '74:16', '75:16']);
  });

  it('writes triplets in the voice they belong to', () => {
    const triplets = [0, 160, 320].flatMap((t, i) => note(t, 160, 76 + i));
    const held = note(0, 960, 60);
    const { score } = fromMidi(smf(conductor, [...triplets, ...held, ...note(480, 480, 79), ...note(960, 960, 81)]));
    const m = score.parts[0].measures[0];
    expect(shape(voice(m, 1))).toEqual(['76:8/3', '77:8/3', '78:8/3', '79:q', '81:h']);
    expect(shape(voice(m, 2))).toEqual(['60:h', 'r:h']);
  });
});

// --- 6. Piano hands -----------------------------------------------------------------------------

describe('MIDI import: piano hands', () => {
  const n = (start: number, len: number, pitch: number): ReadNote => ({ start: start * Q, end: (start + len) * Q, note: pitch, vel: 80 });
  const notes = (r: { upper: ReadNote[]; lower: ReadNote[] }) => ({ upper: r.upper.map((x) => x.note), lower: r.lower.map((x) => x.note) });

  it('keeps a melody that dips below middle C in the right hand', () => {
    const melody = [64, 62, 60, 59, 57, 59, 60].map((p, i) => n(i, 1, p));
    const bass = [n(0, 4, 36), n(4, 4, 43)];
    expect(notes(splitHands([...melody, ...bass]))).toEqual({ upper: [64, 62, 60, 59, 57, 59, 60], lower: [36, 43] });
  });

  it('keeps a left-hand chord that reaches above middle C in the left hand', () => {
    const chords = [0, 1, 2, 3].flatMap((t) => [n(t, 1, 48), n(t, 1, 55), n(t, 1, 64)]);
    const melody = [84, 83, 81, 79].map((p, i) => n(i, 1, p));
    const r = notes(splitHands([...chords, ...melody]));
    expect(r.upper).toEqual([84, 83, 81, 79]);
    expect(r.lower.filter((x) => x === 64)).toHaveLength(4);
  });

  it('splits a wide chord where the hands can reach', () => {
    expect(notes(splitHands([n(0, 1, 36), n(0, 1, 48), n(0, 1, 76), n(0, 1, 79), n(0, 1, 84)]))).toEqual({ upper: [76, 79, 84], lower: [36, 48] });
  });

  it('falls back to middle C when nothing else decides', () => {
    expect(notes(splitHands([n(0, 1, 59), n(0, 1, 60)]))).toEqual({ upper: [60], lower: [59] });
  });

  it('writes the hands on two braced staves and says it used hand position', () => {
    const melody = [64, 62, 60, 59, 57, 59, 60, 62].flatMap((pitch, i) => note(i * 480, 480, pitch));
    const bass = [...note(0, 1920, 36), ...note(1920, 1920, 43)];
    const { score, warnings } = fromMidi(smf([timeSig(0, 4, 4)], [...melody, ...bass]));
    expect(validate(score)).toEqual([]);
    expect(score.parts.map((x) => x.clef)).toEqual(['treble', 'bass']);
    expect(shape(score.parts[0].measures[0].events)).toEqual(['64:q', '62:q', '60:q', '59:q']);
    expect(warnings.join(' ')).toMatch(/by hand position/);
  });
});
