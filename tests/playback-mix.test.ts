import { describe, expect, it } from 'vitest';
import { DETACHED, applyFeel, buildTimeline } from '../src/audio/player';
import { DEFAULT_PRACTICE, metronomeClicks, practicePlan } from '../src/audio/practice';
import { parseSmf, partNotes, toMidi } from '../src/io/midi';
import {
  MIN_DB,
  PHRASE_SPREAD,
  TIMING_SPREAD,
  VELOCITY_SPREAD,
  channelKey,
  channelSettings,
  dbToGain,
  humanise,
  midiPan,
  midiReverb,
  midiVolume,
  noteSeed,
  panGains,
  phraseShape,
  swingEffect,
  swingRatio,
  swingTick,
  wetLevel,
  withChannel,
  withMix,
} from '../src/model/mix';
import { newScore } from '../src/model/score';
import type { NoteEvent, Pitch, Score, Step, TimeSig } from '../src/model/types';

const TPQ = 10080;
let n = 0;
const pitch = (step: Step, octave = 4): Pitch => ({ step, alter: 0, octave });
const ev = (base: NoteEvent['base'], p: Pitch | null = pitch('C')): NoteEvent => ({ id: `m${n++}`, base, dots: 0, pitches: p ? [p] : [] });
const eighths = (): NoteEvent[] => Array.from({ length: 8 }, () => ev('8'));

/** One part, every bar eight 8th notes, at 60 bpm (a quarter is one second). */
function swung(bars = 2, mix: Score['mix'] = { swing: 'swing', feel: 'exact' }, time?: TimeSig): Score {
  const score = newScore({ bars, tempo: 60, time });
  score.mix = mix;
  for (const m of score.parts[0].measures) m.events = time ? m.events : eighths();
  return score;
}
const starts = (score: Score) => buildTimeline(score).notes.map((x) => Math.round(x.time * 1000) / 1000);

describe('swing', () => {
  it('maps a pair of 8ths to the swing ratio and leaves beats alone', () => {
    const sw = { style: 'swing' as const, unit: '8' as const };
    expect(swingRatio('straight')).toBe(0.5);
    expect(swingRatio('light')).toBeCloseTo(0.6);
    expect(swingRatio('swing')).toBeCloseTo(2 / 3);
    expect(swingRatio('hard')).toBe(0.75);
    expect(swingTick(0, sw)).toBe(0);
    expect(swingTick(TPQ / 2, sw)).toBeCloseTo((TPQ * 2) / 3);
    expect(swingTick(TPQ, sw)).toBe(TPQ);
    expect(swingTick(TPQ * 1.5, sw)).toBeCloseTo(TPQ * (1 + 2 / 3));
    // 16ths swing in pairs of 16ths.
    expect(swingTick(TPQ / 4, { style: 'hard', unit: '16' })).toBeCloseTo(TPQ * 0.375);
    expect(swingTick(TPQ / 2, { style: 'hard', unit: '16' })).toBe(TPQ / 2);
    // Straight changes nothing.
    expect(swingTick(1234, { style: 'straight', unit: '8' })).toBe(1234);
  });

  it('plays off-beat 8ths late, with a 2:1 triplet feel', () => {
    expect(starts(swung(1))).toEqual([0, 0.667, 1, 1.667, 2, 2.667, 3, 3.667]);
    const t = buildTimeline(swung(1));
    // The on-beat 8th lasts two thirds of the beat, the off-beat one third (each detached a little: a violin).
    expect(t.notes[0].dur).toBeCloseTo((2 / 3) * DETACHED);
    expect(t.notes[1].dur).toBeCloseTo((1 / 3) * DETACHED);
    expect(t.total).toBeCloseTo(4);
    expect(starts(swung(1, { swing: 'hard', feel: 'exact' })).slice(0, 2)).toEqual([0, 0.75]);
    expect(starts(swung(1, { feel: 'exact' })).slice(0, 2)).toEqual([0, 0.5]);
  });

  it('keeps triplets and compound time straight', () => {
    const score = swung(1);
    const trip = { id: 't1', actual: 3, normal: 2 };
    score.parts[0].measures[0].events = [...[0, 1, 2].map(() => ({ ...ev('8'), tuplet: trip })), ev('q'), ev('h')];
    expect(starts(score).slice(0, 4)).toEqual([0, 0.333, 0.667, 1]);
    const six = newScore({ bars: 1, tempo: 60, time: { beats: 6, beatType: 8 } });
    six.mix = { swing: 'hard', feel: 'exact' };
    six.parts[0].measures[0].events = Array.from({ length: 6 }, () => ev('8'));
    expect(starts(six)).toEqual([0, 0.5, 1, 1.5, 2, 2.5]);
  });

  it('follows tempo text such as "Swing" and "Straight 8ths"', () => {
    expect(swingEffect('Swing')).toEqual({ style: 'swing', unit: '8' });
    expect(swingEffect('Swung 8ths')).toEqual({ style: 'swing', unit: '8' });
    expect(swingEffect('Medium swing ♩ = 120')).toEqual({ style: 'swing', unit: '8' });
    expect(swingEffect('Hard swing')).toEqual({ style: 'hard', unit: '8' });
    expect(swingEffect('Light swing')).toEqual({ style: 'light', unit: '8' });
    expect(swingEffect('Swung 16ths')).toEqual({ style: 'swing', unit: '16' });
    expect(swingEffect('Straight 8ths')).toEqual({ style: 'straight', unit: '8' });
    expect(swingEffect('Allegro')).toBeNull();
    const score = swung(2, { feel: 'exact' });
    score.parts[0].measures[1].events[0].tempoText = 'Swing';
    const t = starts(score);
    expect(t.slice(0, 2)).toEqual([0, 0.5]);
    expect(t.slice(8, 10)).toEqual([4, 4.667]);
  });

  it('keeps the metronome on the beat', () => {
    const score = swung(2);
    // Off-beats only from beat 2: the clicks must not be pulled towards them.
    score.parts[0].measures[0].events = [ev('q'), ev('8', null), ...Array.from({ length: 5 }, () => ev('8')), ev('8', null)];
    const clicks = metronomeClicks(score, buildTimeline(score));
    expect(clicks.map((c) => Math.round(c.time * 1000) / 1000)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    const plan = practicePlan(score, 0, { ...DEFAULT_PRACTICE, metronome: true, countIn: 1, speed: 0.5 });
    expect(plan.clicks.map((c) => Math.round(c.time * 1000) / 1000)).toEqual([0, 2, 4, 6, 8, 10, 12, 14]);
    expect(plan.countIn.map((c) => c.time)).toEqual([0, 2, 4, 6]);
  });

  it('bakes swing into the MIDI file', () => {
    const score = swung(1);
    const notes = partNotes(score, score.parts[0]);
    expect(notes[1].start).toBeCloseTo((TPQ * 2) / 3);
    expect(notes[0].len).toBeCloseTo((TPQ * 2) / 3);
    const smf = parseSmf(toMidi(score));
    const ons = smf.tracks[1].flatMap((e) => (e.kind === 'on' ? [e.tick] : []));
    expect(ons.slice(0, 3)).toEqual([0, 320, 480]);
  });
});

describe('natural feel', () => {
  it('nudges each note by the same seeded amount every time', () => {
    const seed = noteSeed('p1', 'e1', 0);
    expect(humanise(seed, 60)).toEqual(humanise(seed, 60));
    expect(noteSeed('p1', 'e1', 1)).not.toBe(seed);
    const many = Array.from({ length: 300 }, (_, i) => humanise(noteSeed('p', `e${i}`, 0), 60));
    for (const h of many) {
      expect(Math.abs(h.dt)).toBeLessThanOrEqual(TIMING_SPREAD);
      expect(Math.abs(h.gain - 1)).toBeLessThanOrEqual(VELOCITY_SPREAD);
    }
    // Not all the same.
    expect(new Set(many.map((h) => h.dt.toFixed(6))).size).toBeGreaterThan(200);
  });

  it('plays and exports the same nudges, and moves chords together', () => {
    const score = swung(2, {});
    score.parts[0].measures[0].events[0].pitches = [pitch('C'), pitch('E'), pitch('G')];
    const a = applyFeel(buildTimeline(score), 'natural');
    const b = applyFeel(buildTimeline(score), 'natural');
    expect(a.notes).toEqual(b.notes);
    const exact = buildTimeline(score);
    expect(applyFeel(exact, 'exact')).toBe(exact);
    const chord = a.notes.filter((x) => x.time < 0.3);
    expect(new Set(chord.map((x) => x.time)).size).toBe(1);
    // Small: within a few milliseconds of the grid.
    const grid = buildTimeline(score).notes;
    const byKey = (x: { midi: number; seed?: number }) => `${x.midi}:${x.seed}`;
    const gridTime = new Map(grid.map((x) => [byKey(x), x.time]));
    for (const x of a.notes) expect(Math.abs(x.time - (gridTime.get(byKey(x)) as number))).toBeLessThanOrEqual(TIMING_SPREAD + 1e-9);
    // A repeat gets fresh nudges.
    expect(noteSeed('p', 'e', 0)).not.toBe(noteSeed('p', 'e', 1));
  });

  it('is louder toward the top of a phrase', () => {
    const line = [pitch('C'), pitch('E'), pitch('G'), pitch('C', 5), pitch('G')].map((p) => ev('q', p));
    const shape = phraseShape([...line, ev('q', null), ev('q'), ev('q')]);
    expect(shape[0]).toBeCloseTo(1 - PHRASE_SPREAD);
    expect(shape[3]).toBeCloseTo(1 + PHRASE_SPREAD);
    expect(shape[1]).toBeGreaterThan(shape[0]);
    expect(shape[4]).toBeLessThan(shape[3]);
    // The rest and the short phrase after it are left alone.
    expect(shape.slice(5)).toEqual([1, 1, 1]);
  });

  it('leaves the metronome and positions alone', () => {
    const score = swung(1, {});
    const plan = practicePlan(score, 0, { ...DEFAULT_PRACTICE, metronome: true });
    expect(plan.clicks.map((c) => c.time)).toEqual([0, 1, 2, 3]);
    expect(plan.positions.map((p) => Math.round(p.time * 1000) / 1000)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]);
    // Notes are nudged (natural is the default) but stay within the spread.
    plan.notes.forEach((x, i) => expect(Math.abs(x.time - i * 0.5)).toBeLessThanOrEqual(TIMING_SPREAD + 1e-9));
  });
});

describe('mixer', () => {
  it('maps faders to gain, with the bottom silent', () => {
    expect(dbToGain(0)).toBe(1);
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3);
    expect(dbToGain(6)).toBeCloseTo(1.995, 3);
    expect(dbToGain(MIN_DB)).toBe(0);
    expect(dbToGain(20)).toBeCloseTo(1.995, 3);
  });

  it('pans with equal power', () => {
    const c = panGains(0);
    expect(c.left).toBeCloseTo(Math.SQRT1_2);
    expect(c.right).toBeCloseTo(Math.SQRT1_2);
    expect(panGains(-1).left).toBeCloseTo(1);
    expect(panGains(-1).right).toBeCloseTo(0);
    expect(panGains(1).right).toBeCloseTo(1);
    for (const p of [-0.7, -0.2, 0.3, 0.9]) {
      const g = panGains(p);
      expect(g.left ** 2 + g.right ** 2).toBeCloseTo(1);
    }
  });

  it('maps to MIDI controllers 7, 10 and 91', () => {
    expect(midiVolume(0)).toBe(100);
    expect(midiVolume(MIN_DB)).toBe(0);
    expect(midiVolume(6)).toBe(127);
    expect(midiVolume(-12)).toBe(50);
    expect(midiPan(0)).toBe(64);
    expect(midiPan(-1)).toBe(0);
    expect(midiPan(1)).toBe(127);
    expect(midiReverb(0.5, 0.5)).toBe(40);
    expect(midiReverb(0, 1)).toBe(0);
    expect(midiReverb(1, 1)).toBe(127);
    // The default reverb is the level playback had before the mixer.
    expect(wetLevel(0.5, 0.5)).toBeCloseTo(0.22);
  });

  it('keys a piano by its first staff and fills in defaults', () => {
    const score = newScore({ bars: 1, instruments: ['violin', 'piano'] });
    const [violin, rh, lh] = score.parts;
    expect(channelKey(score.parts, lh.id)).toBe(rh.id);
    expect(channelKey(score.parts, violin.id)).toBe(violin.id);
    expect(channelSettings(score, rh.id)).toEqual({ volume: 0, pan: 0, reverb: 0.5 });
    const mixed = withMix(withChannel(score, rh.id, { volume: -6, pan: 2 }), { master: -3 });
    expect(channelSettings(mixed, rh.id)).toEqual({ volume: -6, pan: 1, reverb: 0.5 });
    expect(mixed.mix?.master).toBe(-3);
    expect(score.mix).toBeUndefined();
    for (const part of mixed.parts) part.measures[0].events = [ev('w')];
    const t = buildTimeline(mixed);
    expect(new Set(t.notes.map((x) => x.channel))).toEqual(new Set([violin.id, rh.id]));
  });

  it('writes the mix into the MIDI file', () => {
    const score = newScore({ bars: 1, instruments: ['violin', 'cello'] });
    const cello = score.parts[1];
    const mixed = withMix(withChannel(score, cello.id, { volume: -12, pan: -1, reverb: 0 }), { master: 0 });
    const smf = parseSmf(toMidi(mixed));
    const ccs = (track: number) => smf.tracks[track].flatMap((e) => (e.kind === 'cc' ? [[e.controller, e.value]] : []));
    expect(ccs(1)).toEqual([
      [7, 100],
      [10, 64],
      [91, 40],
    ]);
    expect(ccs(2)).toEqual([
      [7, 50],
      [10, 0],
      [91, 0],
    ]);
  });
});
