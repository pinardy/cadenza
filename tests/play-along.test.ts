import { describe, expect, it } from 'vitest';
import {
  MIC_ALLOWANCE,
  TimedJudge,
  WaitFollower,
  duesOf,
  eventKey,
  eventMarks,
  spotList,
  summarise,
  unitsOf,
  type Due,
  type HearOptions,
} from '../src/audio/playAlong';
import { NoteTracker, analyse, frameOf, midiToFreq } from '../src/audio/pitchDetect';
import { DEFAULT_PRACTICE, practicePlan, type PracticeSettings } from '../src/audio/practice';
import { newScore } from '../src/model/score';
import { spellMidi } from '../src/model/pitch';
import type { NoteEvent, Pitch, Score } from '../src/model/types';

// --- Scores and streams ---------------------------------------------------------------------------

let n = 0;
/** A quarter note (or another value), chord or rest from MIDI numbers. */
const ev = (keys: number | number[] | null, more: Partial<NoteEvent> = {}): NoteEvent => ({
  id: `n${n++}`,
  base: 'q',
  dots: 0,
  pitches: (keys === null ? [] : [keys].flat()).map((k) => spellMidi(k, 0)),
  ...more,
});

/** One staff in 4/4 at 60 (a quarter is a second), a bar per list. */
function piece(bars: NoteEvent[][], instruments = ['violin']): Score {
  const score = newScore({ bars: bars.length, tempo: 60, instruments });
  score.mix = { feel: 'exact' };
  bars.forEach((events, i) => (score.parts[0].measures[i].events = events));
  return score;
}

const EXACT: PracticeSettings = { ...DEFAULT_PRACTICE };
const dues = (score: Score, parts = [0], settings: Partial<PracticeSettings> = {}, from = 0) =>
  duesOf(score, parts.map((p) => score.parts[p].id), practicePlan(score, from, { ...EXACT, ...settings }));
const keys = (list: Due[]) => list.map((d) => d.notes.map((x) => x.midi).sort((a, b) => a - b).join('+'));
const times = (list: Due[]) => list.map((d) => Math.round(d.time * 1000) / 1000);

const KEYS: HearOptions = { oneLine: false, anyOctave: false };
const MIC: HearOptions = { oneLine: true, anyOctave: true };

/** Judge a stream of [note, seconds]; the marks as one letter each: r e l w m, and - for not yet. */
function judged(list: Due[], played: [number, number][], opts: HearOptions = KEYS, now = Infinity): string {
  const j = new TimedJudge(list, opts);
  for (const [note, time] of played) j.hit(note, time);
  return letters(j.marks(now));
}
const letters = (marks: ReturnType<TimedJudge['marks']>) => marks.map((m) => (m ? (m.timing ?? m.status)[0] : '-')).join('');

const scale = () => piece([[ev(60), ev(62), ev(64), ev(65)], [ev(67), ev(69), ev(71), ev(72)]]);

// --- What is due ------------------------------------------------------------------------------------

describe('what is due', () => {
  it('lists the notes with their times, at the practice speed, and leaves rests out', () => {
    const d = dues(piece([[ev(60), ev(null), ev([64, 67]), ev(null)]]), [0], { speed: 0.5 });
    expect(keys(d)).toEqual(['60', '64+67']);
    expect(times(d)).toEqual([0, 4]);
    expect(d[1].tick).toBeGreaterThan(d[0].tick);
  });

  it('counts tied notes once, over the barline too, and holds them to the end of the tie', () => {
    const d = dues(piece([[ev(60), ev(62), ev(64), ev(65, { tie: true })], [ev(65, { tie: true }), ev(65), ev(65), ev(null)]]));
    expect(keys(d)).toEqual(['60', '62', '64', '65', '65']);
    expect(times(d)).toEqual([0, 1, 2, 3, 6]);
    expect(d[3].end).toBeCloseTo(6);
  });

  it('asks only for the new notes of a chord partly tied in', () => {
    const d = dues(piece([[ev([60, 64], { tie: true }), ev([60, 65]), ev(null), ev(null)]]));
    expect(keys(d)).toEqual(['60+64', '65']);
  });

  it('follows repeats, and a jump back, in playing order', () => {
    const score = piece([[ev(60), ev(null), ev(null), ev(null)], [ev(62), ev(null), ev(null), ev(null)], [ev(64), ev(null), ev(null), ev(null)]]);
    score.bars[1] = { ...score.bars[1], repeatEnd: true };
    score.bars[2] = { ...score.bars[2], markers: ['dc'] };
    const d = dues(score);
    expect(keys(d)).toEqual(['60', '62', '60', '62', '64', '60', '62', '64']);
    expect(d.map((x) => x.measureIdx)).toEqual([0, 1, 0, 1, 2, 0, 1, 2]);
    expect(times(d)).toEqual([0, 4, 8, 12, 16, 20, 24, 28]);
  });

  it('strikes a tied note again when a repeat breaks the tie', () => {
    const score = piece([[ev(60, { tie: true }), ev(60), ev(null), ev(60, { tie: true })]]);
    score.bars[0] = { ...score.bars[0], repeatEnd: true };
    expect(times(dues(score))).toEqual([0, 3, 4, 7]);
  });

  it('keeps to the loop, once through', () => {
    const d = dues(scale(), [0], { loop: true, once: true, loopFrom: 1, loopTo: 1 });
    expect(keys(d)).toEqual(['67', '69', '71', '72']);
    expect(times(d)).toEqual([0, 1, 2, 3]);
    expect(practicePlan(scale(), 0, { ...EXACT, loop: true, once: true, loopFrom: 1, loopTo: 1 }).loop).toBe(false);
  });

  it('puts both staves of a piano together, or takes one', () => {
    const score = piece([[ev(72), ev(74), ev(null), ev(null)]], ['piano']);
    score.parts[1].measures[0].events = [ev(48), ev(null), ev(50), ev(null)];
    expect(keys(dues(score, [0, 1]))).toEqual(['48+72', '74', '50']);
    expect(keys(dues(score, [1]))).toEqual(['48', '50']);
  });

  it('listens at sounding pitch for a transposing instrument, and to the drum map for drums', () => {
    // The score keeps sounding pitch: a B flat clarinet's written D is stored, and due, as C.
    expect(keys(dues(piece([[ev(60), ev(null), ev(null), ev(null)]], ['clarinet'])))).toEqual(['60']);
    const kit = piece([[ev(60), ev(null), ev(null), ev(null)]], ['drum-kit']);
    // The snare is written on the third space, C5.
    kit.parts[0].measures[0].events[0].pitches = [{ step: 'C', alter: 0, octave: 5 }];
    expect(keys(dues(kit))).toEqual(['38']);
  });

  it('leaves out cue notes and slash bars', () => {
    const score = piece([[ev(60, { cue: true }), ev(62), ev(null), ev(null)], [ev(64), ev(65), ev(67), ev(69)]]);
    score.parts[0].measures[1].slash = 'beat';
    expect(keys(dues(score))).toEqual(['62']);
  });

  it('never asks for grace notes, trills or the second note of a tremolo, but lets them through', () => {
    const score = piece([[ev(60, { graces: [{ id: 'g', base: '8', pitches: [spellMidi(59, 0)], slash: true }] }), ev(64, { artics: ['trill'] }), ev(67, { gliss: 'straight' }), ev(72)]]);
    const d = dues(score);
    expect(keys(d)).toEqual(['60', '64', '67', '72']);
    expect(d[0].free.has(59)).toBe(true);
    expect(d[1].free.has(66)).toBe(true);
    expect([68, 69, 70, 71].every((k) => d[2].free.has(k))).toBe(true);
  });
});

// --- Wait for me --------------------------------------------------------------------------------------

describe('wait for me', () => {
  const follow = (list: Due[], opts: HearOptions = KEYS) => new WaitFollower(list, opts);

  it('moves on only for the right note, and remembers a wrong one', () => {
    const f = follow(dues(scale()));
    expect(f.hit(60, 0)).toBe('next');
    expect(f.hit(61, 1)).toBe('wrong');
    expect(f.index).toBe(1);
    expect(f.hit(62, 2)).toBe('next');
    f.skip();
    for (const k of [65, 67, 69, 71]) f.hit(k, 3);
    expect(f.hit(72, 9)).toBe('done');
    expect(f.done).toBe(true);
    expect(f.marks.map((m) => m!.status[0]).join('')).toBe('rwmrrrrr');
    expect(f.marks[1]!.heard).toBe(61);
    expect(f.hit(60, 10)).toBe('done');
  });

  it('wants every note of a chord from a keyboard, in any order, together or rolled', () => {
    const list = dues(piece([[ev([60, 64, 67]), ev(72), ev(null), ev(null)]]));
    const f = follow(list);
    expect(f.hit(67, 0)).toBe('part');
    expect(f.hit(60, 0.1)).toBe('part');
    expect(f.waitingFor().map((u) => u.accept[0])).toEqual([64]);
    expect(f.hit(64, 0.2)).toBe('next');
    // Struck long ago and let go: no longer part of the chord. Held: still is.
    const g = follow(list);
    g.hit(60, 0);
    g.release(60);
    g.hit(64, 0);
    expect(g.hit(67, 5)).toBe('part');
    expect(g.hit(60, 5.1)).toBe('next');
  });

  it('takes one note of a chord from a microphone, in any octave', () => {
    const list = dues(piece([[ev([60, 64, 67]), ev(72), ev(null), ev(null)]]));
    expect(follow(list, MIC).hit(67, 0)).toBe('next');
    expect(follow(list, MIC).hit(48, 0)).toBe('next');
    expect(follow(list, MIC).hit(65, 0)).toBe('wrong');
    expect(follow(list, { oneLine: true, anyOctave: false }).hit(48, 0)).toBe('wrong');
  });

  it('needs a repeated note to be played again, and hears one note only once', () => {
    const f = follow(dues(piece([[ev(60), ev(60), ev(60), ev(60)]])), MIC);
    expect(f.hit(60, 0)).toBe('next');
    // The detector lost and found the same note: not a new one.
    expect(f.hit(60, 0.08)).toBe('free');
    expect(f.index).toBe(1);
    expect(f.hit(60, 0.5)).toBe('next');
    // Quick repeats from a keyboard are all real.
    const k = follow(dues(piece([[ev(60), ev(60), ev(60), ev(60)]])));
    k.hit(60, 0);
    k.hit(60, 0.08);
    expect(k.index).toBe(2);
  });

  it('does not count a scoop into the note, a grace note or the end of a trill as wrong', () => {
    const f = follow(dues(scale()), MIC);
    f.hit(59, 0);
    expect(f.hit(60, 0.1)).toBe('next');
    expect(f.marks[0]).toEqual({ status: 'right' });
    const g = follow(dues(piece([[ev(60, { artics: ['trill'] }), ev(67), ev(null), ev(null)]])));
    g.hit(60, 0);
    expect(g.hit(62, 0.1)).toBe('free');
    expect(g.hit(60, 0.2)).toBe('free');
    g.hit(67, 1);
    expect(g.marks.map((m) => m!.status)).toEqual(['right', 'right']);
  });

  it('gives a chord note played a touch early to the next chord', () => {
    const f = follow(dues(piece([[ev([60, 64]), ev([62, 65]), ev(null), ev(null)]])));
    f.hit(60, 0);
    f.hit(65, 0.05);
    expect(f.hit(64, 0.1)).toBe('next');
    expect(f.hit(62, 0.15)).toBe('done');
    expect(f.marks.every((m) => m!.status === 'right')).toBe(true);
  });
});

// --- In time ----------------------------------------------------------------------------------------

describe('in time', () => {
  it('marks right, early, late, wrong and missed notes', () => {
    // On the beat; 0.2 early; 0.2 late; E flat for F; nothing; then right again.
    expect(judged(dues(scale()), [[60, 0.02], [62, 0.8], [64, 2.2], [63, 3], [69, 5], [71, 6.05], [72, 6.95]])).toBe('relwmrrr');
  });

  it('judges only what is due by now', () => {
    expect(judged(dues(scale()), [[60, 0]], KEYS, 1.6)).toBe('rm------');
    expect(judged(dues(scale()), [[60, 0]], KEYS, 0.1)).toBe('r-------');
  });

  it('keeps its place after a dropped note and an extra one', () => {
    expect(judged(dues(scale()), [[60, 0], [64, 2], [65, 3], [66, 3.5], [67, 4], [69, 5], [71, 6], [72, 7]])).toBe('rmrrrrrr');
  });

  it('needs an onset for every repeated note', () => {
    const list = dues(piece([[ev(60), ev(60), ev(60), ev(60)]]));
    expect(judged(list, [[60, 0]])).toBe('rmmm');
    expect(judged(list, [[60, 0], [60, 1.05], [60, 3]])).toBe('rrmr');
  });

  it('keeps fast repeated notes in step when each is a little late', () => {
    const list = dues(piece([[ev(60, { base: '8' }), ev(60, { base: '8' }), ev(60, { base: '8' }), ev(60, { base: '8' }), ev(60), ev(null)]]));
    expect(judged(list, [0.15, 0.65, 1.15, 1.65, 2.15].map((t) => [60, t] as [number, number]))).toBe('lllll');
  });

  it('counts each chord note from a keyboard, and the chord once from a microphone', () => {
    const list = dues(piece([[ev([60, 64, 67]), ev([60, 65]), ev(null), ev(null)]]));
    expect(judged(list, [[60, 0], [67, 0.03], [60, 1], [65, 1]])).toBe('rmrrr');
    expect(judged(list, [[67, 0], [60, 1]], MIC)).toBe('rr');
  });

  it('forgives the wrong octave only when asked', () => {
    const list = dues(scale());
    expect(judged(list, [[72, 0], [50, 1]], { oneLine: false, anyOctave: true }).slice(0, 2)).toBe('rr');
    expect(judged(list, [[72, 0], [50, 1]]).slice(0, 2)).toBe('ww');
  });

  it('is not thrown by grace notes, ornaments and tremolos', () => {
    const crushed = [{ id: 'g', base: '8' as const, pitches: [spellMidi(62, 0)], slash: true }];
    const leaning = [{ id: 'h', base: '8' as const, pitches: [spellMidi(65, 0)] }];
    const list = dues(piece([[ev(60, { graces: crushed }), ev(64, { graces: leaning }), ev(67, { artics: ['mordent'] }), ev(69, { tremolo: 2 })]]));
    const played: [number, number][] = [[62, 0], [60, 0.1], [65, 1], [64, 1.5], [67, 2], [65, 2.07], [67, 2.14], [69, 3], [69, 3.25], [69, 3.5]];
    expect(judged(list, played)).toBe('rrrr');
    // Played without them, all is well too.
    expect(judged(list, [[60, 0], [64, 1], [67, 2], [69, 3]])).toBe('rrrr');
  });

  it('takes a steady delay off microphone notes, but not off a keyboard, nor uneven playing', () => {
    const list = dues(scale());
    const late = [60, 62, 64, 65, 67, 69, 71, 72].map((k, i) => [k, i + 0.18] as [number, number]);
    expect(judged(list, late, MIC)).toBe('rrrrrrrr');
    expect(judged(list, late)).toBe('llllllll');
    const uneven = late.map(([k, t], i) => [k, i % 4 === 3 ? t + 0.2 : t] as [number, number]);
    expect(judged(list, uneven, MIC)).toBe('rrrlrrrl');
    // Playing ahead of the beat is never put down to the device.
    expect(judged(list, late.map(([k, t]) => [k, t - 0.36] as [number, number]), MIC)).toBe('eeeeeeee');
  });

  it('gives the same marks however the notes and the clock arrive', () => {
    const list = dues(scale());
    const played: [number, number][] = [[60, 0.02], [61, 1], [62, 1.2], [64, 2], [67, 3.9], [69, 5.1], [72, 7]];
    const j = new TimedJudge(list, KEYS);
    let p = 0;
    for (let now = 0; now < 9; now += 0.1) {
      while (p < played.length && played[p][1] <= now) j.hit(...played[p++]);
      j.marks(now);
    }
    expect(letters(j.marks(Infinity))).toBe(judged(list, played));
  });

  it('keeps up with a long part', () => {
    const list = dues(piece(Array.from({ length: 300 }, () => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ev(60 + (i % 3), { base: '8' })))));
    const j = new TimedJudge(list, MIC);
    const start = performance.now();
    for (const d of list) {
      j.hit(d.notes[0].midi, d.time + 0.02);
      if (d.tick === 0) j.marks(d.time);
    }
    expect(j.marks(Infinity).every((m) => m!.status === 'right' && !m!.timing)).toBe(true);
    expect(performance.now() - start).toBeLessThan(8000);
  });
});

// --- Marks and the summary ------------------------------------------------------------------------------

describe('quarter-tones', () => {
  // A written pitch may lie between two keys; keys and the microphone give whole ones.
  const between = (key: number) => {
    const p = spellMidi(key, 0);
    return ev(null, { pitches: [{ ...p, alter: p.alter + 0.5 } as Pitch] });
  };
  const list = () => dues(piece([[ev(60), between(62), ev(64), between(71)]]));

  it('takes the key on either side, and no other', () => {
    expect(keys(list())).toEqual(['60', '62.5', '64', '71.5']);
    for (const [low, high] of [[62, 71], [63, 72]]) expect(judged(list(), [[60, 0], [low, 1], [64, 2], [high, 3]])).toBe('rrrr');
    expect(judged(list(), [[60, 0], [61, 1], [64, 2], [73, 3]])).toBe('rwrw');
    const f = new WaitFollower(list(), KEYS);
    expect([60, 61, 63, 64, 71].map((k, i) => f.hit(k, i))).toEqual(['next', 'wrong', 'next', 'next', 'done']);
  });

  it('works in any octave and from the microphone too', () => {
    const any = { oneLine: false, anyOctave: true };
    expect(judged(list(), [[48, 0], [75, 1], [52, 2], [60, 3]], any)).toBe('rrrr');
    expect(judged(list(), [[60, 0], [63, 1], [64, 2], [72, 3]], MIC)).toBe('rrrr');
    // Every semitone raised a quarter-tone: the lanes all meet.
    const all = dues(piece([0, 4, 8].map((o) => [0, 1, 2, 3].map((k) => between(60 + o + k)))));
    expect(judged(all, all.map((d, i): [number, number] => [60 + i, d.time]), any)).toBe('r'.repeat(12));
  });

  it('gives each note of a chord its own key', () => {
    const p = between(60).pitches;
    const chord = () => dues(piece([[ev(null, { pitches: [...p, spellMidi(60, 0)] }), ev(null), ev(null), ev(null)]]));
    const f = new WaitFollower(chord(), KEYS);
    expect([f.hit(60, 0), f.hit(61, 0.1)]).toEqual(['part', 'done']);
  });
});

describe('marks and summary', () => {
  it('marks a repeated bar with the last time through while playing, and the worst after', () => {
    const score = piece([[ev(60), ev(62), ev(null), ev(null)]]);
    score.bars[0] = { ...score.bars[0], repeatEnd: true };
    const list = dues(score);
    const units = unitsOf(list, KEYS);
    const j = new TimedJudge(list, KEYS);
    for (const [k, t] of [[60, 0], [62, 4 + 1], [60, 4]] as [number, number][]) j.hit(k, t);
    const [a, b] = score.parts[0].measures[0].events.map((e) => eventKey(score.parts[0].id, e.id));
    const marks = j.marks(Infinity);
    expect(eventMarks(units, marks, true).get(b)).toBe('right');
    expect(eventMarks(units, marks, false).get(b)).toBe('missed');
    expect(eventMarks(units, marks, false).get(a)).toBe('right');
  });

  it('shows the worst of a chord', () => {
    const list = dues(piece([[ev([60, 64]), ev(null), ev(null), ev(null)]]));
    const j = new TimedJudge(list, KEYS);
    j.hit(60, 0);
    expect([...eventMarks(unitsOf(list, KEYS), j.marks(Infinity), true).values()]).toEqual(['missed']);
  });

  it('counts the notes and picks out a few bars', () => {
    const bars = Array.from({ length: 8 }, () => [ev(60), ev(62), ev(64), ev(65)]);
    const list = dues(piece(bars));
    const j = new TimedJudge(list, KEYS);
    for (const d of list) {
      const bar = d.measureIdx;
      // Bars 3 and 4 lose two notes each, bar 7 one, bar 8 has one note late.
      if ((bar === 2 || bar === 3) && d.time % 4 < 2) continue;
      if (bar === 6 && d.time % 4 === 0) continue;
      j.hit(d.notes[0].midi, d.time + (bar === 7 && d.time % 4 === 0 ? 0.2 : 0));
    }
    const s = summarise(list, unitsOf(list, KEYS), j.marks(Infinity));
    expect([s.right, s.total, s.missed, s.wrong, s.late]).toEqual([27, 32, 5, 0, 1]);
    expect(s.bars.map((b) => b.measureIdx)).toEqual([2, 3, 6, 7]);
    expect(s.weak).toEqual([{ from: 2, to: 3 }, { from: 6, to: 6 }]);
    expect(spotList(s.weak, (m) => m + 1)).toBe('3–4 and 7');
    expect(spotList([{ from: 0, to: 0 }], (m) => m + 1)).toBe('1');
  });
});

// --- The microphone path: made-up sound through the real detector -------------------------------------------

const SR = 48000;
interface Tone {
  midi: number;
  at: number;
  dur: number;
}

/** Bowed or blown tones: ten harmonics, a 15 ms attack and a 30 ms release, over a little noise. */
function sound(tones: Tone[], length: number, wrap = (t: number) => t): Float32Array {
  const out = new Float32Array(Math.round(length * SR));
  let seed = 7;
  for (let i = 0; i < out.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    out[i] = (seed / 2 ** 32 - 0.5) * 0.002;
  }
  for (const t of tones) {
    const f = midiToFreq(t.midi);
    const from = Math.round(wrap(t.at) * SR);
    const count = Math.round(t.dur * SR);
    for (let i = 0; i < count && from + i < out.length; i++) {
      const s = i / SR;
      let v = 0;
      for (let h = 1; h <= 10 && h * f < SR / 2; h++) v += Math.sin(2 * Math.PI * f * h * s) / h;
      out[from + i] += 0.12 * v * Math.min(1, s / 0.015, (t.dur - s) / 0.03);
    }
  }
  return out;
}

/** The notes the microphone session would report for a sound: 2048-sample windows every 1024 samples, as micInput.ts. */
function hear(samples: Float32Array): [number, number][] {
  const tracker = new NoteTracker();
  const out: [number, number][] = [];
  for (let end = 2048; end <= samples.length; end += 1024) {
    const frame = frameOf(samples.subarray(end - 2048, end), SR, (end - 1024) / SR);
    for (const e of tracker.push(frame)) if (e.on) out.push([e.note, e.time]);
  }
  return out;
}

describe('through the pitch detector', () => {
  /** Play each due note from the top of its chord, `dur` of the way to the next. */
  const perform = (list: Due[], share = 0.85): Tone[] =>
    list.map((d, i) => ({ midi: Math.max(...d.notes.map((x) => x.midi)), at: d.time, dur: Math.min(d.end, list[i + 1]?.time ?? Infinity) * share + d.time * (1 - share) - d.time }));

  it('hears a tune played well as right, repeated notes and all', () => {
    const list = dues(piece([[ev(60), ev(60), ev(64), ev(65, { tie: true })], [ev(65), ev(67, { base: '8' }), ev(67, { base: '8' }), ev(69), ev(72)]]), [0], { speed: 1.5 });
    const heard = hear(sound(perform(list), 7));
    const j = new TimedJudge(list, { ...MIC, latency: MIC_ALLOWANCE });
    for (const h of heard) j.hit(...h);
    expect(letters(j.marks(Infinity))).toBe('rrrrrrrr');
    const f = new WaitFollower(list, MIC);
    for (const h of heard) f.hit(...h);
    expect(f.done).toBe(true);
    expect(f.marks.every((m) => m!.status === 'right')).toBe(true);
  });

  it('hears a wrong note, a missing one and a late one', () => {
    const list = dues(scale());
    const tones = perform(list);
    tones[2].midi = 63;
    tones[6].at += 0.25;
    tones[6].dur -= 0.25;
    const j = new TimedJudge(list, { ...MIC, latency: MIC_ALLOWANCE });
    for (const h of hear(sound(tones.filter((_, i) => i !== 4), 9))) j.hit(...h);
    expect(letters(j.marks(Infinity))).toBe('rrwrmrlr');
  });

  it('reacts within a few hundredths of a second, which the allowance covers', () => {
    // Performance: low, middle and high, each at six points of the 1024-sample grid.
    for (const midi of [45, 60, 84]) {
      const at = Array.from({ length: 6 }, (_, i) => 0.3 + i * 0.507);
      const heard = hear(sound(at.map((t) => ({ midi, at: t, dur: 0.4 })), 7));
      expect(heard.map((h) => h[0])).toEqual(at.map(() => midi));
      const off = heard.map((h, i) => h[1] - at[i]);
      expect(Math.min(...off)).toBeGreaterThan(-0.04);
      expect(Math.max(...off)).toBeLessThan(0.05);
    }
  });

  it('does not take the metronome click for a note', () => {
    // The Click sound: a triangle wave dying away in 50 ms (clickSounds.ts), as loud as the speakers may be.
    const out = new Float32Array(4 * SR);
    for (let b = 0; b < 8; b++) {
      const f = b % 4 ? 1320 : 1760;
      for (let i = 0; i < 0.07 * SR; i++) {
        const s = i / SR;
        const env = s < 0.002 ? s / 0.002 : Math.pow(0.0001 / 0.4, (s - 0.002) / 0.048);
        out[Math.round(b * 0.5 * SR) + i] += (b % 4 ? 0.3 : 0.5) * env * (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * f * s));
      }
    }
    expect(hear(out)).toEqual([]);
    expect(analyse(out, SR).length).toBeGreaterThan(0);
  });
});
