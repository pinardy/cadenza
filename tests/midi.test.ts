import { describe, expect, it } from 'vitest';
import { CHORD_WINDOW_MS, GM_PROGRAMS, PPQ, fromMidi, groupNoteOns, parseSmf, partNotes, toMidi, velocityFor, vlq, dynamicForVelocity } from '../src/io/midi';
import { addInstrument, enterNote, setDynamic, setTime, setKey, toggleArticulation, toggleTie, toggleTuplet, type EditResult } from '../src/model/edit';
import { exampleScore } from '../src/model/example';
import { midi } from '../src/model/pitch';
import { firstSelection, newScore, validate } from '../src/model/score';
import type { DurationBase, Dots, Pitch, Score, Selection, Step } from '../src/model/types';

function p(name: string): Pitch {
  const m = /^([A-G])(#|b)?(\d)$/.exec(name) as RegExpExecArray;
  return { step: m[1] as Step, alter: m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0, octave: Number(m[3]) };
}

/** Write notes into a part from its first bar: [pitches ('' for a rest), base, dots]. */
function write(score: Score, partIdx: number, notes: [string, DurationBase, Dots?][]): Score {
  let sel = firstSelection(score, partIdx) as Selection;
  for (const [names, base, dots = 0] of notes) {
    const pitches = names ? names.split(' ').map(p) : [];
    const res = enterNote(score, sel, pitches, { base, dots }) as EditResult;
    score = res.score;
    sel = res.selection as Selection;
  }
  return score;
}

function trim(score: Score, bars: number): Score {
  score.bars.length = bars;
  for (const part of score.parts) part.measures.length = bars;
  return score;
}

/** Read big-endian numbers out of the file. */
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) >>> 0) + (b[at + 1] << 16) + (b[at + 2] << 8) + b[at + 3];
const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const ascii = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

/** Track chunks: [start of data, length]. */
function chunks(bytes: Uint8Array): { id: string; at: number; len: number }[] {
  const out = [];
  let pos = 0;
  while (pos < bytes.length) {
    const len = u32(bytes, pos + 4);
    out.push({ id: ascii(bytes, pos), at: pos + 8, len });
    pos += 8 + len;
  }
  return out;
}

describe('MIDI file writer', () => {
  it('writes variable-length quantities', () => {
    expect(vlq(0)).toEqual([0x00]);
    expect(vlq(0x40)).toEqual([0x40]);
    expect(vlq(0x7f)).toEqual([0x7f]);
    expect(vlq(0x80)).toEqual([0x81, 0x00]);
    expect(vlq(480)).toEqual([0x83, 0x60]);
    expect(vlq(0x2000)).toEqual([0xc0, 0x00]);
    expect(vlq(0x3fff)).toEqual([0xff, 0x7f]);
    expect(vlq(0x4000)).toEqual([0x81, 0x80, 0x00]);
    expect(vlq(0x0fffffff)).toEqual([0xff, 0xff, 0xff, 0x7f]);
  });

  it('writes a type 1 header and track chunks whose lengths add up', () => {
    let score = trim(write(newScore({ bars: 1, tempo: 120, title: 'Scale' }), 0, [['C4', 'q'], ['D4', 'q'], ['E4', 'h']]), 1);
    score = addInstrument(score, 'cello').score;
    const bytes = toMidi(score);
    expect(ascii(bytes, 0)).toBe('MThd');
    expect(u32(bytes, 4)).toBe(6);
    expect(u16(bytes, 8)).toBe(1); // type 1
    expect(u16(bytes, 10)).toBe(3); // conductor + violin + cello
    expect(u16(bytes, 12)).toBe(PPQ);
    const list = chunks(bytes.subarray(14));
    expect(list.map((c) => c.id)).toEqual(['MTrk', 'MTrk', 'MTrk']);
    expect(14 + list.reduce((sum, c) => sum + 8 + c.len, 0)).toBe(bytes.length);
    // Every track ends with End of Track.
    let pos = 14;
    for (const c of list) {
      pos += 8 + c.len;
      expect([...bytes.subarray(pos - 3, pos)]).toEqual([0xff, 0x2f, 0x00]);
    }
  });

  it('writes exact delta times, tempo, time and key for a small score', () => {
    const score = trim(write(newScore({ bars: 1, tempo: 120, key: 2, time: { beats: 3, beatType: 4 } }), 0, [['D4', 'q'], ['F#4', '8'], ['', '8'], ['A4', 'q']]), 1);
    const smf = parseSmf(toMidi(score));
    const conductor = smf.tracks[0];
    const metas = conductor.filter((e) => e.kind === 'meta');
    const tempo = metas.find((e) => e.kind === 'meta' && e.type === 0x51);
    expect(tempo && tempo.kind === 'meta' && [...tempo.data]).toEqual([0x07, 0xa1, 0x20]); // 500000 µs = 120 bpm
    const time = metas.find((e) => e.kind === 'meta' && e.type === 0x58);
    expect(time && time.kind === 'meta' && [...time.data]).toEqual([3, 2, 24, 8]);
    const key = metas.find((e) => e.kind === 'meta' && e.type === 0x59);
    expect(key && key.kind === 'meta' && [...key.data]).toEqual([2, 0]);

    const track = smf.tracks[1];
    expect(track.find((e) => e.kind === 'program')).toMatchObject({ program: GM_PROGRAMS.violin, ch: 0 });
    const notes = track.filter((e) => e.kind === 'on' || e.kind === 'off').map((e) => e.kind === 'on' || e.kind === 'off' ? [e.kind, e.tick, e.note] : []);
    expect(notes).toEqual([
      ['on', 0, 62],
      ['off', 480, 62],
      ['on', 480, 66],
      ['off', 720, 66],
      ['on', 960, 69],
      ['off', 1440, 69],
    ]);
    // Raw bytes of the first note: delta 0 after the program change, note on channel 1, velocity 80.
    const bytes = toMidi(score);
    const second = chunks(bytes.subarray(14))[1];
    const data = bytes.subarray(14 + second.at, 14 + second.at + second.len);
    const noteOn = data.indexOf(0x90);
    expect([...data.subarray(noteOn - 1, noteOn + 3)]).toEqual([0x00, 0x90, 62, 80]);
    // Then a quarter (480 = 0x83 0x60) later, a note-off with no running status.
    expect([...data.subarray(noteOn + 3, noteOn + 8)]).toEqual([0x83, 0x60, 0x80, 62, 64]);
  });

  it('writes time and key changes where they happen', () => {
    let score = newScore({ bars: 3 });
    score = (setTime(score, 1, { beats: 6, beatType: 8 }) as EditResult).score;
    score = (setKey(score, 2, -3) as EditResult).score;
    const smf = parseSmf(toMidi(score));
    const metas = smf.tracks[0].flatMap((e) => (e.kind === 'meta' && (e.type === 0x58 || e.type === 0x59) ? [[e.type, e.tick, ...e.data]] : []));
    expect(metas).toEqual([
      [0x58, 0, 4, 2, 24, 8],
      [0x59, 0, 0, 0],
      [0x58, 1920, 6, 3, 36, 8],
      [0x59, 1920 + 1440, 0xfd, 0],
    ]);
  });

  it('merges ties, shortens staccato and turns dynamics into velocity', () => {
    let score = trim(write(newScore({ bars: 2 }), 0, [['C5', 'w'], ['C5', 'q'], ['G5', 'q'], ['C6', 'h']]), 2);
    const at = (m: number, i: number): Selection => ({ partId: score.parts[0].id, eventId: score.parts[0].measures[m].events[i].id });
    score = (toggleTie(score, at(0, 0)) as EditResult).score;
    score = (setDynamic(score, at(1, 1), 'ff') as EditResult).score;
    score = (toggleArticulation(score, at(1, 2), 'staccato') as EditResult).score;
    const notes = partNotes(score, score.parts[0]);
    expect(notes[0]).toMatchObject({ start: 0, len: 10080 * 5, note: 72, velocity: 80 });
    expect(notes[1]).toMatchObject({ note: 79, velocity: 120 });
    expect(notes[2].note).toBe(84);
    expect(notes[2].len).toBeCloseTo(10080 * 2 * 0.45);
  });

  it('maps loudness to velocity', () => {
    expect(velocityFor(1)).toBe(80);
    expect(velocityFor(0.4)).toBe(32);
    expect(velocityFor(1.5)).toBe(120);
    expect(velocityFor(5)).toBe(127);
    expect(velocityFor(0)).toBe(1);
    expect(dynamicForVelocity(80)).toBe('mf');
    expect(dynamicForVelocity(127)).toBe('ff');
    expect(dynamicForVelocity(10)).toBe('pp');
  });

  it('gives each instrument a channel and program, skipping the drum channel', () => {
    let score = newScore({ bars: 1, instruments: ['violin', 'viola', 'cello', 'double-bass', 'piano', 'flute', 'oboe', 'bassoon', 'trumpet', 'trombone'] });
    score = write(score, 9, [['C4', 'w']]);
    const smf = parseSmf(toMidi(score));
    expect(smf.tracks.length).toBe(11); // piano's two staves share one track
    const programs = smf.tracks.slice(1).map((t) => t.find((e) => e.kind === 'program'));
    expect(programs.map((e) => e && e.kind === 'program' && e.program)).toEqual([40, 41, 42, 43, 0, 73, 68, 70, 56, 57]);
    expect(programs.map((e) => e && e.kind === 'program' && e.ch)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 10]);
  });
});

describe('MIDI file import', () => {
  /** Pitches and written rhythm of every bar, ignoring ids. */
  const shape = (score: Score) =>
    score.parts.map((part) => part.measures.map((m) => m.events.map((e) => [e.pitches.map(midi).join('+') || 'r', e.base, e.dots, !!e.tie, e.tuplet ? `${e.tuplet.actual}:${e.tuplet.normal}` : ''])));

  it('round-trips a small score', () => {
    let score = newScore({ bars: 3, tempo: 100, key: -1, title: 'Round trip', instruments: ['flute', 'cello'] });
    score = write(score, 0, [['F5', 'q'], ['A5', '8'], ['C6', '8'], ['', 'q'], ['Bb5', '8', 1], ['G5', '16'], ['F5 A5', 'h'], ['C6', 'h'], ['F5', 'w']]);
    score = write(score, 1, [['F2', 'h'], ['C3', 'h'], ['Bb2', 'w'], ['F2', 'w']]);
    score = trim(score, 3);
    expect(validate(score)).toEqual([]);
    const back = fromMidi(toMidi(score));
    expect(validate(back.score)).toEqual([]);
    expect(back.warnings).toEqual([]);
    expect(back.score.title).toBe('Round trip');
    expect(back.score.tempo).toBe(100);
    expect(back.score.bars).toEqual([{ time: { beats: 4, beatType: 4 }, key: -1 }, {}, {}]);
    expect(back.score.parts.map((p) => [p.name, p.instrument, p.clef])).toEqual([
      ['Flute', 'flute', 'treble'],
      ['Cello', 'cello', 'bass'],
    ]);
    expect(shape(back.score)).toEqual(shape(score));
    // Spelled by the key: B flat, not A sharp.
    expect(back.score.parts[0].measures[0].events[4].pitches[0]).toEqual({ step: 'B', alter: -1, octave: 5 });
  });

  it('round-trips the example score', () => {
    const score = exampleScore();
    const back = fromMidi(toMidi(score));
    expect(validate(back.score)).toEqual([]);
    // MIDI keeps time and key signatures, not barlines or rehearsal marks.
    const signatures = (s: typeof score) => s.bars.map((b) => ({ time: b.time, key: b.key }));
    expect(signatures(back.score)).toEqual(signatures(score));
    expect(shape(back.score)).toEqual(shape(score));
  });

  it('round-trips ties over the bar line and triplets', () => {
    let score = newScore({ bars: 2 });
    score = write(score, 0, [['G4', 'h'], ['A4', 'h'], ['A4', 'q']]);
    const part = score.parts[0];
    score = (toggleTie(score, { partId: part.id, eventId: score.parts[0].measures[0].events[1].id }) as EditResult).score;
    // A triplet on beat 3 of bar 2.
    const bar2 = score.parts[0].measures[1];
    let sel: Selection = { partId: part.id, eventId: bar2.events[1].id };
    let res = toggleTuplet(score, sel, { base: '8', dots: 0 }, 3) as EditResult;
    score = res.score;
    sel = res.selection as Selection;
    for (const n of ['B4', 'C5', 'D5']) {
      res = enterNote(score, sel, [p(n)], { base: '8', dots: 0 }) as EditResult;
      score = res.score;
      sel = res.selection as Selection;
    }
    score = trim(score, 2);
    expect(validate(score)).toEqual([]);
    const back = fromMidi(toMidi(score));
    expect(validate(back.score)).toEqual([]);
    expect(shape(back.score)).toEqual(shape(score));
  });

  it('reads dynamics back from velocity, bar by bar', () => {
    let score = trim(write(newScore({ bars: 3 }), 0, [['C5', 'w'], ['D5', 'w'], ['E5', 'w']]), 3);
    const at = (m: number): Selection => ({ partId: score.parts[0].id, eventId: score.parts[0].measures[m].events[0].id });
    score = (setDynamic(score, at(0), 'p') as EditResult).score;
    score = (setDynamic(score, at(2), 'ff') as EditResult).score;
    const back = fromMidi(toMidi(score));
    expect(back.score.parts[0].measures.map((m) => m.events[0].dynamic)).toEqual(['p', undefined, 'ff']);
  });

  it('splits a wide piano part at middle C onto two staves', () => {
    let score = newScore({ bars: 1, instruments: ['piano'] });
    score = write(score, 0, [['C5 E5', 'h'], ['G4', 'h']]);
    score = write(score, 1, [['C3', 'w']]);
    const back = fromMidi(toMidi(trim(score, 1)));
    expect(back.score.parts.map((p) => [p.instrument, p.clef, !!p.group])).toEqual([
      ['piano', 'treble', true],
      ['piano', 'bass', true],
    ]);
    expect(back.score.parts[0].group).toBe(back.score.parts[1].group);
    expect(shape(back.score)).toEqual(shape(score));
  });

  it('rounds loose playing to the grid and says so', () => {
    // A hand-made type 0 file: PPQ 96, notes slightly off the beat, one drum hit.
    const ev = (delta: number[], ...bytes: number[]) => [...delta, ...bytes];
    const body = [
      ...ev([0], 0x90, 60, 96),
      ...ev([90], 0x80, 60, 0), // a quarter, ends a little early
      ...ev([9], 0x90, 62, 90), // starts a little late
      ...ev([96], 0x80, 62, 0),
      ...ev([0], 0x99, 36, 100),
      ...ev([0], 0x89, 36, 0),
      ...ev([0], 0xff, 0x2f, 0),
    ];
    const bytes = new Uint8Array([
      ...[0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96],
      ...[0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, body.length],
      ...body,
    ]);
    const { score, warnings } = fromMidi(bytes);
    expect(validate(score)).toEqual([]);
    expect(score.tempo).toBe(120);
    // Percussion: the drum hit on channel 10 goes on a drum kit staff of its own.
    expect(score.parts.length).toBe(2);
    expect(score.parts[0].instrument).toBe('piano');
    expect(score.parts[1].instrument).toBe('drum-kit');
    const events = score.parts[0].measures[0].events;
    expect(events.slice(0, 2).map((e) => [e.pitches.map(midi)[0], e.base])).toEqual([
      [60, 'q'],
      [62, 'q'],
    ]);
    expect(events[0].dynamic).toBe('f');
    expect(warnings.join(' ')).toMatch(/16th/);
    expect(warnings.join(' ')).toMatch(/1 drum notes/);
  });

  it('rejects files that are not MIDI', () => {
    expect(() => fromMidi(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(/not a MIDI file/);
  });
});

describe('MIDI keyboard chords', () => {
  it('groups keys pressed within the window into one chord', () => {
    const groups = groupNoteOns([
      { note: 60, time: 0 },
      { note: 64, time: 12 },
      { note: 67, time: 35 },
      { note: 72, time: 300 },
      { note: 74, time: 300 + CHORD_WINDOW_MS + 1 },
      { note: 76, time: 900 },
      { note: 76, time: 910 },
    ]);
    expect(groups).toEqual([[60, 64, 67], [72], [74], [76]]);
  });

  it('measures the window from the first key of the chord, not the last', () => {
    expect(groupNoteOns([0, 30, 60, 90].map((time, i) => ({ note: 60 + i, time })))).toEqual([
      [60, 61],
      [62, 63],
    ]);
  });
});
