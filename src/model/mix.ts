/**
 * Playback mix and feel, saved with the score (all optional, so older files load as they were):
 *
 * - the mixer: a fader (dB), pan and reverb send for each instrument, plus a master fader and the
 *   amount of room reverb. An instrument is keyed by its first part id (a piano's two staves share
 *   one channel strip), as layouts are. Mute stays on the parts (Part.muted); solo is a practice setting.
 * - swing: straight, light, swing (2:1) or hard, on 8ths or 16ths. Tempo text such as "Swing" or
 *   "Straight 8ths" changes it from that moment on.
 * - feel: "natural" playback adds small seeded timing and loudness differences and shapes phrases;
 *   "exact" plays the notes as written.
 *
 * Pure: the mapping from these settings to gains, pans, MIDI controller values and timings lives here
 * so playback, audio export and MIDI export all agree, and tests can check it.
 */
import { TICKS_PER_QUARTER, barTicks } from './durations';
import { midi } from './pitch';
import { capacityAt, timeAt } from './score';
import { tempoTextsIn } from './tempo';
import type { NoteEvent, Part, Score, TimeSig } from './types';

export type SwingStyle = 'straight' | 'light' | 'swing' | 'hard';
export type SwingUnit = '8' | '16';
export type PlayFeel = 'natural' | 'exact';

export interface ChannelMix {
  /** Fader in dB: MIN_DB (silent) to MAX_DB. Default 0. */
  volume?: number;
  /** -1 (left) to 1 (right). Default 0. */
  pan?: number;
  /** Reverb send, 0 to 1. Default DEFAULT_SEND. */
  reverb?: number;
}

export interface ScoreMix {
  /** Channel strips keyed by an instrument's first part id. */
  channels?: Record<string, ChannelMix>;
  /** Master fader in dB. Default 0. */
  master?: number;
  /** Room reverb amount, 0 to 1. Default DEFAULT_ROOM. */
  reverb?: number;
  /** Playback swing at the start of the score (tempo text can change it). Default straight. */
  swing?: SwingStyle;
  /** Which notes swing: 8ths (default) or 16ths. */
  swingUnit?: SwingUnit;
  /** Natural (default) or exact playback. */
  feel?: PlayFeel;
}

export const MIN_DB = -40;
export const MAX_DB = 6;
export const DEFAULT_SEND = 0.5;
export const DEFAULT_ROOM = 0.5;
/** The level of the dry signal; a channel's wet level is send × room × this (0.22 by default, as before the mixer). */
export const DRY_LEVEL = 0.88;

export interface ChannelSettings {
  volume: number;
  pan: number;
  reverb: number;
}

const clamp = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** The key of the channel strip a part plays through: the first part of its instrument. */
export function channelKey(parts: Part[], partId: string): string {
  const i = parts.findIndex((p) => p.id === partId);
  if (i < 0) return partId;
  const part = parts[i];
  if (!part.group) return part.id;
  let j = i;
  while (j > 0 && parts[j - 1].group === part.group) j--;
  return parts[j].id;
}

/** A channel's settings with defaults filled in and values kept in range. */
export function channelSettings(score: Score, key: string): ChannelSettings {
  const c = score.mix?.channels?.[key] ?? {};
  return { volume: clamp(c.volume, MIN_DB, MAX_DB, 0), pan: clamp(c.pan, -1, 1, 0), reverb: clamp(c.reverb, 0, 1, DEFAULT_SEND) };
}

export function masterDb(score: Score): number {
  return clamp(score.mix?.master, MIN_DB, MAX_DB, 0);
}

export function roomAmount(score: Score): number {
  return clamp(score.mix?.reverb, 0, 1, DEFAULT_ROOM);
}

export function swingStyle(score: Score): SwingStyle {
  const s = score.mix?.swing;
  return s === 'light' || s === 'swing' || s === 'hard' ? s : 'straight';
}

export function swingUnit(score: Score): SwingUnit {
  return score.mix?.swingUnit === '16' ? '16' : '8';
}

export function playFeel(score: Score): PlayFeel {
  return score.mix?.feel === 'exact' ? 'exact' : 'natural';
}

/** Gain for a fader level; the bottom of the fader is silent. */
export function dbToGain(db: number): number {
  if (!Number.isFinite(db) || db <= MIN_DB) return 0;
  return 10 ** (Math.min(MAX_DB, db) / 20);
}

/** Equal-power pan: left and right gains for a mono source (what a StereoPannerNode does). */
export function panGains(pan: number): { left: number; right: number } {
  const p = clamp(pan, -1, 1, 0);
  const angle = ((p + 1) * Math.PI) / 4;
  return { left: Math.cos(angle), right: Math.sin(angle) };
}

/** Wet level of a channel's reverb send. */
export function wetLevel(send: number, room: number): number {
  return clamp(send, 0, 1, DEFAULT_SEND) * clamp(room, 0, 1, DEFAULT_ROOM) * DRY_LEVEL;
}

/** MIDI controller 7 (volume) for a fader level: 0 dB is 100, the General MIDI default; volume follows 40·log10(cc/127). */
export function midiVolume(db: number): number {
  if (!Number.isFinite(db) || db <= MIN_DB) return 0;
  return Math.max(0, Math.min(127, Math.round(100 * 10 ** (db / 40))));
}

/** MIDI controller 10 (pan): 0 hard left, 64 centre, 127 hard right. */
export function midiPan(pan: number): number {
  const p = clamp(pan, -1, 1, 0);
  return Math.max(0, Math.min(127, Math.round(p < 0 ? 64 + p * 64 : 64 + p * 63)));
}

/** MIDI controller 91 (reverb depth): the default send and room give 40, the General MIDI default. */
export function midiReverb(send: number, room: number): number {
  return Math.max(0, Math.min(127, Math.round(160 * clamp(send, 0, 1, DEFAULT_SEND) * clamp(room, 0, 1, DEFAULT_ROOM))));
}

// --- Edits (pure; the mixer is a setting, not an undo step) ------------------------------------

export function withChannel(score: Score, key: string, patch: ChannelMix): Score {
  const channels = { ...(score.mix?.channels ?? {}) };
  channels[key] = { ...(channels[key] ?? {}), ...patch };
  return { ...score, mix: { ...(score.mix ?? {}), channels } };
}

export function withMix(score: Score, patch: Omit<ScoreMix, 'channels'>): Score {
  return { ...score, mix: { ...(score.mix ?? {}), ...patch } };
}

// --- Swing -------------------------------------------------------------------------------------

export const SWING_STYLES: { id: SwingStyle; label: string }[] = [
  { id: 'straight', label: 'Straight' },
  { id: 'light', label: 'Light swing' },
  { id: 'swing', label: 'Swing' },
  { id: 'hard', label: 'Hard swing' },
];

/** Where the off-beat falls in a swung pair, as a fraction of the pair: 1:1, 3:2, 2:1, 3:1. */
export function swingRatio(style: SwingStyle): number {
  return style === 'light' ? 0.6 : style === 'swing' ? 2 / 3 : style === 'hard' ? 0.75 : 0.5;
}

/** Swing in force from some moment: a style and the notes it swings. */
export interface Swing {
  style: SwingStyle;
  unit: SwingUnit;
}

/** What a tempo text says about swing ("Swing", "Swung 8ths", "Hard swing", "Straight"), or null. */
export function swingEffect(text: string): Swing | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const unit: SwingUnit = /\b16(th)?s?\b|sixteenth|semiquaver/.test(t) ? '16' : '8';
  if (/\bstraight\b/.test(t)) return { style: 'straight', unit };
  if (/\b(hard|heavy|hard-?swung)\b.*\b(swing|swung|shuffle)\b/.test(t)) return { style: 'hard', unit };
  if (/\b(light|lightly|gentle|soft)\b.*\b(swing|swung)\b/.test(t)) return { style: 'light', unit };
  if (/\b(swing|swung|shuffle)\b/.test(t)) return { style: 'swing', unit };
  return null;
}

/** Swing does not apply in compound time (6/8, 9/8, 12/8), which already counts in threes. */
export function swingable(time: TimeSig): boolean {
  return !(time.beatType >= 8 && time.beats % 3 === 0 && time.beats > 3);
}

/**
 * Swing a tick within a bar: each pair of 8ths (or 16ths) is stretched so its second half starts
 * at the swing ratio, and points in between move in proportion. Beats stay put. `phase` is how far
 * the bar's tick 0 is from a beat (a pickup bar shorter than a beat's multiple).
 */
export function swingTick(tick: number, swing: Swing, phase = 0): number {
  const r = swingRatio(swing.style);
  if (r === 0.5) return tick;
  const pair = swing.unit === '16' ? TICKS_PER_QUARTER / 2 : TICKS_PER_QUARTER;
  const pos = tick + phase;
  const start = Math.floor(pos / pair) * pair;
  const f = (pos - start) / pair;
  const g = f <= 0.5 ? f * 2 * r : r + (f - 0.5) * 2 * (1 - r);
  return start + g * pair - phase;
}

/** How far a bar's tick 0 is from the beat grid: a pickup bar starts part of the way through a full bar. */
export function swingPhase(time: TimeSig, capacity: number): number {
  return Math.max(0, barTicks(time) - capacity);
}

/**
 * Swing through the score as written (no repeats), for the MIDI file: a function from a bar and a
 * tick in it to the swung tick. Tuplet notes (`straight`) keep their written timing.
 */
export function writtenSwing(score: Score): (m: number, tick: number, straight?: boolean) => number {
  const marks: { m: number; tick: number; swing: Swing }[] = [];
  score.bars.forEach((_, m) => {
    for (const mark of tempoTextsIn(score, m)) {
      const effect = swingEffect(mark.text);
      if (effect) marks.push({ m, tick: mark.tick, swing: effect });
    }
  });
  if (swingStyle(score) === 'straight' && marks.every((x) => x.swing.style === 'straight')) return (_m, tick) => tick;
  return (m, tick, straight = false) => {
    if (straight) return tick;
    const time = timeAt(score, m);
    if (!swingable(time)) return tick;
    let current: Swing = { style: swingStyle(score), unit: swingUnit(score) };
    for (const mark of marks) {
      if (mark.m > m || (mark.m === m && mark.tick > tick)) break;
      current = mark.swing;
    }
    const cap = capacityAt(score, m);
    return Math.max(0, Math.min(cap, swingTick(tick, current, swingPhase(time, cap))));
  };
}

// --- Natural feel ------------------------------------------------------------------------------

/** Largest timing nudge of a natural-feel note, in seconds. */
export const TIMING_SPREAD = 0.008;
/** Largest loudness change of a natural-feel note, as a fraction. */
export const VELOCITY_SPREAD = 0.05;
/** Phrase shaping: the lowest note of a phrase is this much quieter, the highest this much louder. */
export const PHRASE_SPREAD = 0.05;

/** A 32-bit hash of some text (FNV-1a). */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A small seeded random number generator (mulberry32): the same seed gives the same numbers. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The seed of a note: its part, event, which time through the bar (repeats) and a tag (grace notes, tremolo strokes). */
export function noteSeed(partId: string, eventId: string, visit: number, tag = ''): number {
  return hashSeed(`${partId}|${eventId}|${visit}|${tag}`);
}

/**
 * The natural-feel nudge of a note: a timing offset in seconds (shared by a chord, so it stays
 * together) and a loudness factor (each note of a chord its own). Same seed, same nudge.
 */
export function humanise(seed: number, note: number): { dt: number; gain: number } {
  const time = seededRandom(seed);
  // Triangular: small nudges are likelier than big ones.
  const dt = (time() + time() - 1) * TIMING_SPREAD;
  const loud = seededRandom(seed ^ Math.imul(note + 1, 0x9e3779b1));
  const gain = 1 + (loud() + loud() - 1) * VELOCITY_SPREAD;
  return { dt, gain };
}

/**
 * Phrase shaping: a factor per event of a voice (in playing order), slightly louder toward the top
 * of each phrase. A phrase runs between rests, slur ends and fermatas; rests and short phrases
 * (fewer than three notes, or all on one pitch) get 1.
 */
export function phraseShape(events: NoteEvent[]): number[] {
  const out = events.map(() => 1);
  let start = 0;
  const close = (end: number) => {
    const idx: number[] = [];
    for (let i = start; i < end; i++) if (events[i].pitches.length) idx.push(i);
    start = end;
    if (idx.length < 3) return;
    const tops = idx.map((i) => Math.max(...events[i].pitches.map(midi)));
    const lo = Math.min(...tops);
    const hi = Math.max(...tops);
    if (hi - lo < 2) return;
    idx.forEach((i, k) => (out[i] = 1 - PHRASE_SPREAD + (2 * PHRASE_SPREAD * (tops[k] - lo)) / (hi - lo)));
  };
  events.forEach((ev, i) => {
    if (!ev.pitches.length) close(i + 1);
    else if (ev.slurEnd || ev.artics?.includes('fermata')) close(i + 1);
    // A slur starting mid-run begins a new phrase.
    else if (ev.slurStart && i > start) close(i);
  });
  close(events.length);
  return out;
}
