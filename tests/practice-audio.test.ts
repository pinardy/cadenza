import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import {
  DEFAULT_PRACTICE,
  barSpans,
  beatsOf,
  clampSpeed,
  countInClicks,
  loopRange,
  metronomeClicks,
  practicePlan,
  scaleTimeline,
  sliceTimeline,
  soloScore,
} from '../src/audio/practice';
import { karplusStrong } from '../src/audio/synth';
import { encodeWav } from '../src/audio/wav';
import { newScore } from '../src/model/score';
import type { NoteEvent, Pitch, Score, TimeSig } from '../src/model/types';

const C4: Pitch = { step: 'C', alter: 0, octave: 4 };
let n = 0;
const q = (pitch: Pitch | null = C4): NoteEvent => ({ id: `e${n++}`, base: 'q', dots: 0, pitches: pitch ? [pitch] : [] });

/** A score whose every bar is four quarter notes (or a whole-bar rest for other times). */
function quarters(bars: number, tempo = 60, time?: TimeSig, instruments?: string[]): Score {
  const score = newScore({ bars, tempo, time, instruments });
  if (!time || (time.beats === 4 && time.beatType === 4)) {
    for (const part of score.parts) for (const m of part.measures) m.events = [q(), q(), q(), q()];
  }
  return score;
}

const times = (xs: { time: number }[]) => xs.map((x) => Math.round(x.time * 1000) / 1000);

describe('speed', () => {
  it('scales note times, lengths, positions and the total', () => {
    const score = quarters(2);
    score.parts[0].measures[0].events[0].gliss = 'straight';
    const base = buildTimeline(score);
    const half = scaleTimeline(base, 0.5);
    expect(half.total).toBeCloseTo(base.total * 2);
    expect(times(half.notes)).toEqual(times(base.notes).map((t) => t * 2));
    expect(half.notes[0].dur).toBeCloseTo(base.notes[0].dur * 2);
    expect(half.notes[0].glide).toEqual({ to: 60, start: 0 });
    expect(times(half.positions)).toEqual(times(base.positions).map((t) => t * 2));
    const fast = scaleTimeline(base, 1.5);
    expect(fast.total).toBeCloseTo(8 / 1.5);
    // The score itself is untouched.
    expect(score.tempo).toBe(60);
  });

  it('clamps to 50%–150%', () => {
    expect(clampSpeed(0.2)).toBe(0.5);
    expect(clampSpeed(3)).toBe(1.5);
    expect(clampSpeed(0.754)).toBe(0.75);
    expect(clampSpeed(Number.NaN)).toBe(1);
  });
});

describe('loop', () => {
  it('orders and clamps a bar range', () => {
    const score = quarters(4);
    expect(loopRange(score, 2, 1)).toEqual({ from: 1, to: 2 });
    expect(loopRange(score, -3, 99)).toEqual({ from: 0, to: 3 });
  });

  it('keeps only the looped bars, cutting notes that run past the end', () => {
    const score = quarters(4);
    // A note tied over the loop end.
    score.parts[0].measures[2].events[3].tie = true;
    const t = buildTimeline(score, 1);
    const cut = sliceTimeline(score, t, 1, 2);
    expect(cut.total).toBeCloseTo(8);
    expect(cut.notes).toHaveLength(8);
    const last = cut.notes[cut.notes.length - 1];
    expect(last.time + last.dur).toBeCloseTo(8);
    expect(new Set(cut.positions.map((p) => p.measureIdx))).toEqual(new Set([1, 2]));
  });

  it('plans a loop from its first bar, whatever bar is selected', () => {
    const score = quarters(4);
    const plan = practicePlan(score, 3, { ...DEFAULT_PRACTICE, loop: true, loopFrom: 1, loopTo: 1, speed: 0.5 });
    expect(plan.loop).toBe(true);
    expect(plan.positions[0].measureIdx).toBe(1);
    expect(plan.total).toBeCloseTo(8);
    expect(plan.notes).toHaveLength(4);
  });

  it('splits a timeline into bars in playing order', () => {
    const score = quarters(3);
    const spans = barSpans(score, buildTimeline(score));
    expect(spans.map((s) => [s.measureIdx, s.start, s.end])).toEqual([
      [0, 0, 4],
      [1, 4, 8],
      [2, 8, 12],
    ]);
  });
});

describe('metronome', () => {
  it('counts beats: simple time by the written beat, compound by dotted beats', () => {
    expect(beatsOf({ beats: 4, beatType: 4 })).toEqual({ ticks: 10080, count: 4 });
    expect(beatsOf({ beats: 3, beatType: 4 })).toEqual({ ticks: 10080, count: 3 });
    expect(beatsOf({ beats: 6, beatType: 8 })).toEqual({ ticks: 15120, count: 2 });
    expect(beatsOf({ beats: 12, beatType: 8 })).toEqual({ ticks: 15120, count: 4 });
    expect(beatsOf({ beats: 3, beatType: 8 })).toEqual({ ticks: 5040, count: 3 });
    expect(beatsOf({ beats: 2, beatType: 2 })).toEqual({ ticks: 20160, count: 2 });
  });

  it('clicks every quarter in 4/4, accenting the downbeat', () => {
    const score = quarters(2);
    const clicks = metronomeClicks(score, buildTimeline(score));
    expect(times(clicks)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(clicks.map((c) => c.accent)).toEqual([true, false, false, false, true, false, false, false]);
  });

  it('clicks three beats in 3/4', () => {
    const score = quarters(2, 120, { beats: 3, beatType: 4 });
    const clicks = metronomeClicks(score, buildTimeline(score));
    expect(times(clicks)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
    expect(clicks.filter((c) => c.accent)).toHaveLength(2);
  });

  it('clicks dotted quarters in 6/8', () => {
    const score = quarters(2, 60, { beats: 6, beatType: 8 });
    const clicks = metronomeClicks(score, buildTimeline(score));
    // A 6/8 bar at quarter = 60 lasts 3 seconds: two beats of 1.5.
    expect(times(clicks)).toEqual([0, 1.5, 3, 4.5]);
    expect(clicks.map((c) => c.accent)).toEqual([true, false, true, false]);
  });

  it('follows the speed', () => {
    const score = quarters(1);
    const plan = practicePlan(score, 0, { ...DEFAULT_PRACTICE, metronome: true, speed: 0.5 });
    expect(times(plan.clicks)).toEqual([0, 2, 4, 6]);
    expect(practicePlan(score, 0, DEFAULT_PRACTICE).clicks).toEqual([]);
  });
});

describe('count-in', () => {
  it('adds one bar of clicks before the music, at the playing speed', () => {
    const score = quarters(2, 120);
    const plan = practicePlan(score, 0, { ...DEFAULT_PRACTICE, countIn: 1 });
    expect(plan.preroll).toBeCloseTo(2);
    expect(times(plan.countIn)).toEqual([0, 0.5, 1, 1.5]);
    expect(plan.countIn[0].accent).toBe(true);
    // The music itself still starts at 0; the player waits out the preroll.
    expect(Math.abs(plan.notes[0].time)).toBeLessThan(0.01); // natural feel may nudge it a few ms
    const slow = countInClicks(score, 0, 0.5);
    expect(slow.length).toBeCloseTo(4);
    expect(practicePlan(score, 0, DEFAULT_PRACTICE).preroll).toBe(0);
  });

  it('counts in 6/8 in dotted quarters', () => {
    const score = quarters(1, 60, { beats: 6, beatType: 8 });
    const { clicks, length } = countInClicks(score, 0, 1);
    expect(times(clicks)).toEqual([0, 1.5]);
    expect(length).toBeCloseTo(3);
  });
});

describe('solo', () => {
  it('mutes everything not soloed, keeping both piano staves together', () => {
    const score = quarters(1, 60, undefined, ['violin', 'piano']);
    const [violin, rh, lh] = score.parts;
    const solo = soloScore(score, [rh.id]);
    expect(solo.parts.map((p) => !!p.muted)).toEqual([true, false, false]);
    expect(soloScore(score, [])).toBe(score);
    expect(soloScore(score, ['gone'])).toBe(score);
    const plan = practicePlan(score, 0, { ...DEFAULT_PRACTICE, solo: [violin.id] });
    expect(plan.notes).toHaveLength(4);
    expect(lh.muted).toBeUndefined();
  });
});

describe('WAV encoding', () => {
  const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.slice(at, at + len));

  it('writes a 16-bit PCM header', () => {
    const left = new Float32Array([0, 0.5, -0.5, 1]);
    const right = new Float32Array([1, -1, 0.25, 0]);
    const wav = encodeWav([left, right], 44100);
    const v = new DataView(wav.buffer);
    expect(ascii(wav, 0, 4)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(wav.length - 8);
    expect(ascii(wav, 8, 8)).toBe('WAVEfmt ');
    expect(v.getUint32(16, true)).toBe(16);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(44100);
    expect(v.getUint32(28, true)).toBe(44100 * 4);
    expect(v.getUint16(32, true)).toBe(4);
    expect(v.getUint16(34, true)).toBe(16);
    expect(ascii(wav, 36, 4)).toBe('data');
    expect(v.getUint32(40, true)).toBe(16);
    expect(wav.length).toBe(44 + 16);
  });

  it('interleaves channels and clips to 16 bits', () => {
    const wav = encodeWav([new Float32Array([0, 0.5, -1, 2]), new Float32Array([1, -0.5, -2, Number.NaN])], 8000);
    const v = new DataView(wav.buffer);
    const samples = Array.from({ length: 8 }, (_, i) => v.getInt16(44 + i * 2, true));
    expect(samples).toEqual([0, 32767, 16384, -16384, -32768, -32768, 32767, 0]);
  });

  it('handles mono and empty audio', () => {
    const mono = encodeWav([new Float32Array([0.25])], 22050);
    expect(new DataView(mono.buffer).getUint16(22, true)).toBe(1);
    expect(new DataView(mono.buffer).getInt16(44, true)).toBe(8192);
    expect(encodeWav([], 44100).length).toBe(44);
  });
});

describe('plucked string', () => {
  it('rings at the asked pitch and dies away', () => {
    const sr = 44100;
    const { data, pitch } = karplusStrong(220, sr, 1);
    expect(data.length).toBe(sr);
    expect(Math.abs(1200 * Math.log2(pitch / 220))).toBeLessThan(10);
    const rms = (a: number, b: number) => Math.sqrt(data.slice(a, b).reduce((s, x) => s + x * x, 0) / (b - a));
    expect(rms(sr * 0.8, sr)).toBeLessThan(rms(0, sr * 0.1) * 0.6);
    expect(Math.max(...data.map(Math.abs))).toBeCloseTo(1, 5);
  });
});
