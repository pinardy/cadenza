/**
 * Chord playback: the score's chord symbols played as an accompaniment. Saved with the score as
 * `Score.chordPlay` (optional; a score without it, or with the style "off", plays as before).
 *
 * - Styles: block chords (one per symbol), piano comping, guitar strumming, bass and chords
 *   (root and fifth with approach notes, chords on the off-beats) and jazz (drop-2 piano or guitar
 *   shells over a walking bass). Patterns follow the time signature (simple, 3/4, compound 6/8,
 *   9/8, 12/8) and pickups; swing is applied afterwards by the player, as for written notes.
 * - Voicings move as little as they can from the chord before (common tones stay, the rest take
 *   the nearest step) and stay in a sensible register.
 * - A chord lasts until the next symbol or the end; N.C. silences it. Slash bars play like any
 *   other bar here.
 *
 * Pure: it turns a score and an order of bars into timed notes (bar index in that order + tick).
 * The player times them in seconds; the MIDI writer in file ticks. The sound goes through its own
 * mixer strip, CHORDS_CHANNEL, whose fader, pan and reverb live in `Score.mix.channels`.
 */
import { harmonyOf, isNoChord, type Harmony } from './chords';
import { TICKS_PER_QUARTER, barTicks, eventTicks } from './durations';
import { chordShape } from './guitar';
import { capacityAt, timeAt } from './score';
import type { Score, TimeSig } from './types';
import { voicesOf } from './voices';

export type ChordStyle = 'off' | 'block' | 'piano' | 'guitar' | 'bass' | 'jazz';
export type ChordInstrument = 'piano' | 'guitar' | 'both';

export interface ChordPlay {
  /** Default off. */
  style?: ChordStyle;
  /** What plays the chords. Default piano. */
  instrument?: ChordInstrument;
  /** A bass under block chords, piano comping and guitar strumming (bass and jazz styles always have one). */
  bass?: boolean;
  /** Muted from the mixer or the practice panel (the style is kept). */
  muted?: boolean;
}

/** The mixer strip the chords play through; its settings are kept with the other strips in Score.mix. */
export const CHORDS_CHANNEL = 'chords';

export const CHORD_STYLES: { id: ChordStyle; label: string; note: string }[] = [
  { id: 'off', label: 'Off', note: 'Chord symbols are silent.' },
  { id: 'block', label: 'Block chords', note: 'One chord on each symbol, held until the next.' },
  { id: 'piano', label: 'Piano comping', note: 'A rhythm for the time signature: pop, a slower ballad, or swing when the score swings.' },
  { id: 'guitar', label: 'Guitar strum', note: 'Down and up strokes in 8ths, each string a moment after the last.' },
  { id: 'bass', label: 'Bass and chords', note: 'Root and fifth in the bass, walking to the next root, with chords on the off-beats.' },
  { id: 'jazz', label: 'Jazz', note: 'A walking bass under drop-2 piano voicings or guitar shells, swung.' },
];

export const CHORD_INSTRUMENTS: { id: ChordInstrument; label: string }[] = [
  { id: 'piano', label: 'Piano' },
  { id: 'guitar', label: 'Guitar' },
  { id: 'both', label: 'Both' },
];

export interface ChordPlaySettings {
  style: ChordStyle;
  instrument: ChordInstrument;
  bass: boolean;
  muted: boolean;
}

const STYLE_IDS = new Set(CHORD_STYLES.map((s) => s.id));

export function chordPlaySettings(score: Pick<Score, 'chordPlay'>): ChordPlaySettings {
  const c = score.chordPlay ?? {};
  const style = c.style && STYLE_IDS.has(c.style) ? c.style : 'off';
  const instrument = c.instrument === 'guitar' || c.instrument === 'both' ? c.instrument : 'piano';
  return { style, instrument, bass: style === 'bass' || style === 'jazz' || !!c.bass, muted: !!c.muted };
}

/** Whether chord symbols sound at all. */
export function chordPlayOn(score: Pick<Score, 'chordPlay'>): boolean {
  const s = chordPlaySettings(score);
  return s.style !== 'off' && !s.muted;
}

export function withChordPlay(score: Score, patch: ChordPlay): Score {
  return { ...score, chordPlay: { ...(score.chordPlay ?? {}), ...patch } };
}

/** The sampled instruments chord playback uses: piano, guitar and a plucked double bass. */
export const BASS_INSTRUMENT = 'double-bass';

export function chordPlayInstruments(score: Pick<Score, 'chordPlay'>): string[] {
  if (!chordPlayOn(score)) return [];
  const s = chordPlaySettings(score);
  const out: string[] = [];
  if (s.instrument !== 'guitar') out.push('piano');
  if (s.instrument !== 'piano') out.push('guitar');
  if (s.bass) out.push(BASS_INSTRUMENT);
  return out;
}

// --- Chord symbols in the score -----------------------------------------------------------------

export interface ChordMark {
  tick: number;
  text: string;
  /** Null for N.C. */
  harmony: Harmony | null;
}

/**
 * The chord symbols of each bar, in tick order. Symbols on any staff and voice count; when two
 * staves have one at the same moment, the upper staff's wins. Text that is not a chord is skipped.
 */
export function chordMarks(score: Pick<Score, 'parts' | 'bars'>): ChordMark[][] {
  return score.bars.map((_, m) => {
    const cap = capacityAt(score, m);
    const found = new Map<number, ChordMark>();
    for (const part of score.parts) {
      const measure = part.measures[m];
      if (!measure) continue;
      for (const { events } of voicesOf(measure)) {
        let tick = 0;
        for (const ev of events) {
          const text = ev.chordSymbol?.trim();
          if (text && !found.has(tick)) {
            if (isNoChord(text)) found.set(tick, { tick, text, harmony: null });
            else {
              const harmony = harmonyOf(text);
              if (harmony) found.set(tick, { tick, text, harmony });
            }
          }
          tick += eventTicks(ev, cap);
        }
      }
    }
    return [...found.values()].sort((a, b) => a.tick - b.tick);
  });
}

/** How many chord symbols the score has (N.C. included). */
export function chordCount(score: Pick<Score, 'parts' | 'bars'>): number {
  return chordMarks(score).reduce((n, bar) => n + bar.length, 0);
}

// --- Voicing ------------------------------------------------------------------------------------

export type VoicingMode = 'close' | 'drop2' | 'shell';

export interface VoiceRange {
  low: number;
  high: number;
  /** Where the voicing likes to sit (the average of its notes). */
  center: number;
}

export const PIANO_RANGE: VoiceRange = { low: 52, high: 79, center: 65 };
export const DROP2_RANGE: VoiceRange = { low: 48, high: 77, center: 62 };
export const SHELL_RANGE: VoiceRange = { low: 50, high: 70, center: 58 };
export const GUITAR_RANGE: VoiceRange = { low: 52, high: 72, center: 61 };
export const BASS_RANGE: VoiceRange = { low: 28, high: 50, center: 38 };
/** Below the voicing when no bass plays: a slash chord's own bass note. */
const LOW_RANGE: VoiceRange = { low: 40, high: 55, center: 47 };

/**
 * The intervals above the root a voicing uses, most important first: third, seventh, colours
 * (an altered fifth among them), fifth, root. Shells keep the third and seventh and at most one colour.
 */
export function voicingTones(h: Harmony, mode: VoicingMode, count = 4): number[] {
  const t = h.tones;
  const list: number[] = [];
  const add = (i: number | null) => {
    if (i === null) return;
    if (!list.some((x) => x % 12 === i % 12)) list.push(i);
  };
  add(t.third);
  add(t.seventh);
  if (t.alteredFifth) add(t.fifth);
  const colours = [...t.colours].sort((a, b) => (a % 12 === 2 ? -1 : 0) - (b % 12 === 2 ? -1 : 0) || a - b);
  if (mode === 'shell') {
    if (t.seventh === null) add(t.fifth);
    if (count > 2 && colours.length) add(colours[0]);
    return list.slice(0, count);
  }
  for (const c of colours) add(c);
  add(t.fifth);
  // Drop-2 voicings leave the root to the bass; close voicings keep it when there is room.
  if (mode === 'close') add(0);
  if (mode === 'drop2' && list.length < 4) add(0);
  return list.slice(0, count);
}

/** Every close-position stack of the pitch classes within a range: each inversion at each octave. */
function closeStacks(pcs: number[], range: VoiceRange): number[][] {
  const sorted = [...new Set(pcs.map((p) => ((p % 12) + 12) % 12))].sort((a, b) => a - b);
  const out: number[][] = [];
  for (let r = 0; r < sorted.length; r++) {
    const order = [...sorted.slice(r), ...sorted.slice(0, r)];
    for (let bottom = range.low - 12; bottom <= range.high; bottom++) {
      if (((bottom % 12) + 12) % 12 !== order[0]) continue;
      const notes = [bottom];
      for (const pc of order.slice(1)) {
        let n = notes[notes.length - 1] + 1;
        while (((n % 12) + 12) % 12 !== pc) n++;
        notes.push(n);
      }
      out.push(notes);
    }
  }
  return out;
}

/** Candidate voicings of a chord in a mode, all inside the range. */
export function voicingCandidates(h: Harmony, mode: VoicingMode, range: VoiceRange, count = 4): number[][] {
  const pcs = voicingTones(h, mode, count).map((i) => (h.root + i) % 12);
  let stacks = closeStacks(pcs, range);
  if (mode === 'drop2') {
    stacks = stacks.filter((s) => s.length >= 4).map((s) => [...s.slice(0, -2).concat(s[s.length - 2] - 12), s[s.length - 1]].sort((a, b) => a - b));
    if (!stacks.length) stacks = closeStacks(pcs, range);
  }
  return stacks.filter((s) => s[0] >= range.low && s[s.length - 1] <= range.high);
}

/**
 * How far one voicing moves to the next, in semitones: voices paired from the bottom when both
 * have as many notes, else each note's distance to the nearest note of the other (both ways, halved).
 */
export function voiceLeadDistance(a: number[], b: number[]): number {
  if (!a.length || !b.length) return 0;
  const x = [...a].sort((p, q) => p - q);
  const y = [...b].sort((p, q) => p - q);
  if (x.length === y.length) return x.reduce((sum, n, i) => sum + Math.abs(n - y[i]), 0);
  const near = (n: number, list: number[]) => Math.min(...list.map((m) => Math.abs(m - n)));
  return (x.reduce((s, n) => s + near(n, y), 0) + y.reduce((s, n) => s + near(n, x), 0)) / 2;
}

const mean = (notes: number[]) => notes.reduce((a, b) => a + b, 0) / notes.length;

/** The candidate closest to the previous voicing, kept near the range's centre. Without one, the most central. */
export function chooseVoicing(candidates: number[][], prev: number[] | null, range: VoiceRange): number[] {
  let best: number[] = [];
  let bestCost = Infinity;
  for (const c of candidates) {
    const drift = Math.abs(mean(c) - range.center);
    const cost = prev && prev.length ? voiceLeadDistance(prev, c) + 0.4 * drift + (drift > 7 ? 2 * (drift - 7) : 0) : drift;
    if (cost < bestCost - 1e-9) {
      best = c;
      bestCost = cost;
    }
  }
  return best;
}

/** A voicing of a chord in a mode, led from the previous one. */
export function voiceChord(h: Harmony, mode: VoicingMode, prev: number[] | null, range?: VoiceRange): number[] {
  const r = range ?? (mode === 'drop2' ? DROP2_RANGE : mode === 'shell' ? SHELL_RANGE : PIANO_RANGE);
  const count = mode === 'shell' ? 3 : 4;
  return chooseVoicing(voicingCandidates(h, mode, r, count), prev, r);
}

/** The note of a pitch class in a range nearest a reference note (lower on a tie). */
export function nearestNote(pc: number, ref: number, range: VoiceRange = BASS_RANGE): number {
  let best = -1;
  for (let n = range.low; n <= range.high; n++) {
    if (((n % 12) + 12) % 12 !== ((pc % 12) + 12) % 12) continue;
    if (best < 0 || Math.abs(n - ref) < Math.abs(best - ref)) best = n;
  }
  if (best >= 0) return best;
  // None in the range: the nearest anywhere.
  const r = ((pc % 12) + 12) % 12;
  const below = ref - ((((ref - r) % 12) + 12) % 12);
  return ref - below <= below + 12 - ref ? below : below + 12;
}

/** Open strings of a guitar in standard tuning, lowest first (sounding pitch). */
const GUITAR_STRINGS = [40, 45, 50, 55, 59, 64];

/**
 * A strummed guitar voicing, low to high: the chord-chart shape where there is one (open or barre,
 * as the diagrams draw it), else a bass note and a close voicing led from the previous chord.
 * A slash chord's bass replaces the shape's low strings.
 */
export function guitarVoicing(h: Harmony, prev: number[] | null): number[] {
  const shape = chordShape(h.text.replace(/\/[A-G][#♯b♭]?$/, ''));
  let notes: number[] = [];
  if (shape) notes = shape.frets.map((f, i) => (f < 0 ? -1 : GUITAR_STRINGS[i] + f)).filter((n) => n >= 0);
  if (notes.length < 3) {
    const upper = chooseVoicing(voicingCandidates(h, 'close', GUITAR_RANGE, 4), prev ? prev.slice(1) : null, GUITAR_RANGE);
    notes = [nearestNote(h.bass, 45, { low: 40, high: 52, center: 45 }), ...upper];
  }
  if (h.bass !== h.root) {
    const bass = nearestNote(h.bass, notes[0], { low: 40, high: 52, center: 45 });
    notes = [bass, ...notes.filter((n) => n > bass)];
  }
  return [...new Set(notes)].sort((a, b) => a - b);
}

// --- Rhythm patterns ----------------------------------------------------------------------------

const Q = TICKS_PER_QUARTER;
const E = Q / 2;

/** Compound time (6/8, 9/8, 12/8): beats of three 8ths. */
export function isCompoundTime(time: TimeSig): boolean {
  return time.beatType >= 8 && time.beats % 3 === 0 && time.beats > 3;
}

/** The beats of a bar in ticks: dotted quarters in compound time, else the written beat (quarters for /8 and shorter). */
export function beatTicks(time: TimeSig): number[] {
  const bar = barTicks(time);
  const step = isCompoundTime(time) ? 3 * E : Math.max(Q, (4 * Q) / time.beatType);
  const out: number[] = [];
  for (let t = 0; t < bar; t += step) out.push(t);
  return out;
}

export type CompFeel = 'pop' | 'ballad' | 'swing';

export interface Hit {
  /** Ticks into a full bar. */
  at: number;
  /** Loudness factor (accents). */
  gain: number;
  /** Guitar: a down or up stroke. */
  stroke?: 'down' | 'up';
  /** Fraction of the time to the next hit the chord sounds (default 0.92). */
  len?: number;
}

const isTime = (time: TimeSig, beats: number, type: number) => time.beats === beats && time.beatType === type;
const isFour = (time: TimeSig) => isTime(time, 4, 4) || isTime(time, 2, 2);

/** Piano comping rhythm for a bar. */
export function compPattern(time: TimeSig, feel: CompFeel): Hit[] {
  const bar = barTicks(time);
  if (isCompoundTime(time)) {
    const beats = beatTicks(time);
    if (feel === 'ballad') {
      // Every 8th, the beat leaning: the 12/8 ballad.
      const out: Hit[] = [];
      for (let t = 0; t < bar; t += E) out.push({ at: t, gain: t % (3 * E) === 0 ? (t === 0 ? 1 : 0.85) : 0.55 });
      return out;
    }
    return beats.flatMap((b, i) => [
      { at: b, gain: i === 0 ? 1 : 0.85 },
      { at: b + 2 * E, gain: 0.65 },
    ]);
  }
  if (feel === 'swing') {
    // The Charleston: on one and the "and" of two, short.
    if (bar <= 2 * Q) return [{ at: 0, gain: 1, len: 0.5 }];
    return [
      { at: 0, gain: 1, len: 0.45 },
      { at: 1.5 * Q, gain: 0.85, len: 0.6 },
    ];
  }
  if (feel === 'ballad') {
    if (bar <= 3 * Q) return [{ at: 0, gain: 1, len: 1 }];
    return [
      { at: 0, gain: 1, len: 1 },
      { at: bar / 2, gain: 0.8, len: 1 },
    ];
  }
  if (isFour(time))
    return [
      { at: 0, gain: 1 },
      { at: 1.5 * Q, gain: 0.8 },
      { at: 3 * Q, gain: 0.85 },
    ];
  return beatTicks(time).map((at, i) => ({ at, gain: i === 0 ? 1 : 0.7 }));
}

/** Guitar strumming in 8ths: down strokes on the beat, up strokes between. */
export function strumPattern(time: TimeSig): Hit[] {
  const D = (at: number, gain = 1): Hit => ({ at, gain, stroke: 'down' });
  const U = (at: number, gain = 0.7): Hit => ({ at, gain, stroke: 'up' });
  const bar = barTicks(time);
  if (isCompoundTime(time)) {
    // D d u D d u in each pair of dotted beats.
    return beatTicks(time).flatMap((b, i) => [D(b, i === 0 ? 1 : 0.9), D(b + E, 0.6), U(b + 2 * E)]);
  }
  if (isFour(time)) return [D(0), D(2 * E, 0.85), U(3 * E), U(5 * E), D(6 * E, 0.85), U(7 * E)];
  if (isTime(time, 3, 4)) return [D(0), D(2 * E, 0.85), U(3 * E), D(4 * E, 0.85), U(5 * E)];
  if (isTime(time, 2, 4)) return [D(0), D(2 * E, 0.85), U(3 * E)];
  const out: Hit[] = [];
  for (const b of beatTicks(time)) {
    out.push(D(b, b === 0 ? 1 : 0.85));
    if (b + E < bar) out.push(U(b + E));
  }
  return out;
}

export type BassRole = 'root' | 'fifth' | 'approach';

/** The bass of "bass and chords": root, fifth, and an approach note into the next root. */
export function bassPattern(time: TimeSig): { at: number; role: BassRole }[] {
  const beats = beatTicks(time);
  if (isFour(time))
    return [
      { at: 0, role: 'root' },
      { at: 2 * Q, role: 'fifth' },
      { at: 3 * Q, role: 'approach' },
    ];
  if (isTime(time, 3, 4)) return [{ at: 0, role: 'root' }];
  if (beats.length === 1) return [{ at: 0, role: 'root' }];
  if (beats.length === 2) return [{ at: 0, role: 'root' }, { at: beats[1], role: 'fifth' }];
  return beats.map((at, i) => ({ at, role: i === 0 ? 'root' : i === beats.length - 1 ? 'approach' : i % 2 ? 'fifth' : 'root' }));
}

/** The chords over "bass and chords": off the bass, on the beats between (boom-chick). */
export function offBeatPattern(time: TimeSig): Hit[] {
  if (isCompoundTime(time)) return beatTicks(time).flatMap((b) => [{ at: b + E, gain: 0.75 }, { at: b + 2 * E, gain: 0.65 }]);
  const beats = beatTicks(time);
  if (isFour(time)) return [{ at: Q, gain: 0.8 }, { at: 3 * Q, gain: 0.8 }];
  return beats.slice(1).map((at) => ({ at, gain: 0.75 }));
}

/** Jazz comping: drop-2 piano on the Charleston; guitar shells on every beat. */
export function jazzPattern(time: TimeSig, instrument: 'piano' | 'guitar'): Hit[] {
  if (instrument === 'guitar') return beatTicks(time).map((at, i) => ({ at, gain: i % 2 ? 0.8 : 0.7, len: 0.55, stroke: 'down' as const }));
  if (isCompoundTime(time)) return beatTicks(time).map((at, i) => ({ at, gain: i === 0 ? 1 : 0.8, len: 0.6 }));
  return compPattern(time, 'swing');
}

// --- Notes --------------------------------------------------------------------------------------

export type ChordVoice = 'piano' | 'guitar' | 'bass';

/** One note of the accompaniment, placed by its bar in the order played and a tick in that bar. */
export interface ChordNote {
  k: number;
  tick: number;
  /** Where it stops (it may run on into later bars: block chords hold until the next symbol). */
  endK: number;
  endTick: number;
  midi: number;
  /** Loudness relative to mezzo-forte. */
  gain: number;
  voice: ChordVoice;
  /** The instrument id whose sounds it uses. */
  instrument: string;
  /** Plucked (the bass). */
  pizz?: boolean;
  /** A strummed string comes this many seconds after the stroke starts. */
  delay?: number;
  /** Jazz: swung 8ths even where the score plays straight. */
  swing?: boolean;
}

export interface ChordPlayOptions {
  /** The bar (an index into the order) playback starts at: a chord already sounding is struck there. */
  from?: number;
  /** Whether a bar of the order plays swung (picks the swing comping rhythm). */
  swung?: (k: number) => boolean;
}

/** Loudness of the chords and the bass, under a melody at mezzo-forte. */
export const CHORD_GAIN = 0.5;
export const BASS_GAIN = 0.8;
/** Seconds between strings of a strummed chord. */
export const STRUM_STEP = 0.012;

interface Region {
  k: number;
  tick: number;
  h: Harmony | null;
}

const BIG = 1e7;
const pos = (k: number, tick: number) => k * BIG + tick;

/**
 * The accompaniment for a run of bars (`order` holds bar indexes as played, repeats unrolled).
 * Empty when chord playback is off or muted, or the score has no chord symbols.
 */
export function chordPlayNotes(score: Score, order: number[], opts: ChordPlayOptions = {}): ChordNote[] {
  const set = chordPlaySettings(score);
  if (set.style === 'off' || set.muted || !order.length) return [];
  const marks = chordMarks(score);
  const regions: Region[] = [];
  order.forEach((m, k) => {
    for (const mark of marks[m] ?? []) regions.push({ k, tick: mark.tick, h: mark.harmony });
  });
  if (!regions.length) return [];
  // Starting part of the way in: strike the chord in force at the start.
  const from = opts.from ?? 0;
  if (from > 0 && from < order.length) {
    const i = regionIndex(regions, from, 0);
    if (i >= 0 && regions[i].h && pos(regions[i].k, regions[i].tick) < pos(from, 0)) regions.splice(i + 1, 0, { k: from, tick: 0, h: regions[i].h });
  }
  const piano = set.instrument !== 'guitar';
  const guitar = set.instrument !== 'piano';
  const both = piano && guitar ? 0.75 : 1;
  const out: ChordNote[] = [];
  const lastK = order.length - 1;
  const lastCap = capacityAt(score, order[lastK]);
  const jazz = set.style === 'jazz';

  // Voicings, led from one chord to the next, cached per region.
  let prevPiano: number[] | null = null;
  let prevGuitar: number[] | null = null;
  const pianoCache = new Map<number, number[]>();
  const guitarCache = new Map<number, number[]>();
  const pianoMode: VoicingMode = jazz ? 'drop2' : 'close';
  const pianoVoicing = (ri: number): number[] => {
    let v = pianoCache.get(ri);
    if (!v) {
      const h = regions[ri].h as Harmony;
      v = voiceChord(h, pianoMode, prevPiano);
      prevPiano = v;
      // No bass playing: a slash chord's bass note goes under the voicing.
      if (!set.bass && h.bass !== h.root) v = [nearestNote(h.bass, v[0] - 7, { ...LOW_RANGE, high: Math.min(LOW_RANGE.high, v[0] - 1) }), ...v];
      pianoCache.set(ri, v);
    }
    return v;
  };
  const guitarVoicingAt = (ri: number): number[] => {
    let v = guitarCache.get(ri);
    if (!v) {
      const h = regions[ri].h as Harmony;
      v = jazz ? voiceChord(h, 'shell', prevGuitar) : guitarVoicing(h, prevGuitar);
      prevGuitar = v;
      guitarCache.set(ri, v);
    }
    return v;
  };

  const chordNotes = (voice: 'piano' | 'guitar', ri: number, k: number, tick: number, endK: number, endTick: number, gain: number, stroke?: 'down' | 'up'): void => {
    let notes = voice === 'piano' ? pianoVoicing(ri) : guitarVoicingAt(ri);
    const g = CHORD_GAIN * both * gain;
    if (voice === 'guitar') {
      // Up strokes catch the top strings only, high to low; down strokes go low to high.
      if (stroke === 'up') notes = notes.slice(-Math.min(4, notes.length)).reverse();
      notes.forEach((midi, i) =>
        out.push({ k, tick, endK, endTick, midi, gain: g * (stroke === 'up' ? 0.85 : 1), voice, instrument: 'guitar', ...(stroke ? { delay: i * STRUM_STEP } : {}), ...(jazz ? { swing: true } : {}) }),
      );
      return;
    }
    for (const midi of notes) out.push({ k, tick, endK, endTick, midi, gain: g, voice, instrument: 'piano', ...(jazz ? { swing: true } : {}) });
  };

  let prevBass = BASS_RANGE.center;
  const bassNote = (k: number, tick: number, endK: number, endTick: number, midi: number, gain = 1) => {
    prevBass = midi;
    out.push({ k, tick, endK, endTick, midi, gain: BASS_GAIN * gain, voice: 'bass', instrument: BASS_INSTRUMENT, pizz: true, ...(jazz ? { swing: true } : {}) });
  };

  // --- Block chords: one strike per symbol, held to the next.
  if (set.style === 'block') {
    regions.forEach((r, ri) => {
      if (!r.h) return;
      const next = regions[ri + 1];
      const endK = next ? next.k : lastK;
      const endTick = next ? next.tick : lastCap;
      if (piano) chordNotes('piano', ri, r.k, r.tick, endK, endTick, 1);
      if (guitar) chordNotes('guitar', ri, r.k, r.tick, endK, endTick, 1, 'down');
      if (set.bass) bassNote(r.k, r.tick, endK, endTick, nearestNote(r.h.bass, prevBass));
    });
    return out;
  }

  // --- Patterns, bar by bar.
  order.forEach((m, k) => {
    const time = timeAt(score, m);
    const cap = capacityAt(score, m);
    const full = barTicks(time);
    // A pickup bar is the end of a full bar.
    const phase = m === 0 && cap < full ? full - cap : 0;
    const place = <T extends { at: number }>(hits: T[]): (T & { tick: number })[] =>
      hits.map((h) => ({ ...h, tick: h.at - phase })).filter((h) => h.tick >= 0 && h.tick < cap);
    const starts = regions.filter((r) => r.k === k).map((r) => r.tick);
    const boundaryAfter = (tick: number) => Math.min(cap, ...starts.filter((t) => t > tick));
    const swung = jazz || (opts.swung?.(k) ?? false);
    const feel: CompFeel = swung ? 'swing' : score.tempo < 80 ? 'ballad' : 'pop';

    // The bass line.
    type BassHit = { tick: number; role: BassRole; walk?: boolean };
    let bassHits: BassHit[] = [];
    if (jazz) bassHits = place(beatTicks(time).map((at) => ({ at, role: 'root' as BassRole, walk: true })));
    else if (set.style === 'bass') bassHits = place(bassPattern(time));
    else if (set.bass) bassHits = place(bassPattern(time)).map((b) => ({ ...b, role: b.role === 'approach' ? 'fifth' : b.role }));
    if (set.bass) {
      // A chord change always brings its root.
      for (const t of starts) if (!bassHits.some((b) => b.tick === t)) bassHits.push({ tick: t, role: 'root', walk: jazz });
      bassHits.sort((a, b) => a.tick - b.tick);
      // Where the chord in force is new: a change, or the first bar played.
      const isFirstOfRegion = (ri: number, tick: number) => {
        const r = regions[ri];
        return r.k === k && r.tick === tick;
      };
      /** The chord after a bass hit (at the next hit, or the next bar), and whether it is a different one. */
      const after = (i: number, list: BassHit[]) => {
        const ri = regionIndex(regions, k, list[i].tick);
        const h = ri >= 0 ? regions[ri].h : null;
        const nextTick = i + 1 < list.length ? list[i + 1].tick : cap;
        const atNext = nextTick < cap ? regionIndex(regions, k, nextTick) : k + 1 < order.length ? regionIndex(regions, k + 1, 0) : -1;
        const nextH = atNext >= 0 ? regions[atNext].h : null;
        const changes = !!h && !!nextH && atNext !== ri && (nextH.root !== h.root || nextH.bass !== h.bass);
        return { ri, h, nextTick, nextH, changes };
      };
      // An approach note only leads somewhere new; otherwise the note before it carries on.
      bassHits = bassHits.filter((b, i, list) => b.role !== 'approach' || after(i, list).changes);
      // In each stretch of one chord within the bar, walk from its root towards what follows.
      bassHits.forEach((b, i) => {
        const { ri, h, nextTick, nextH, changes } = after(i, bassHits);
        if (!h) return;
        const end = Math.min(nextTick, boundaryAfter(b.tick));
        const endLen = end - b.tick;
        const first = isFirstOfRegion(ri, b.tick) || (b.tick === 0 && k === from);
        let note: number;
        if (b.walk) note = walkNote(h, nextH ?? h, prevBass, first || i === 0, i + 1 === bassHits.length || changes);
        else {
          const role: BassRole = first ? 'root' : b.role;
          if (role === 'root') note = nearestNote(h.bass, prevBass);
          else if (role === 'fifth') note = fifthOf(h, prevBass);
          else note = approachTo(nextH as Harmony, prevBass);
        }
        bassNote(k, b.tick, k, b.tick + Math.round(endLen * (b.walk ? 0.9 : 0.95)), note, b.tick === 0 ? 1 : 0.9);
      });
    }

    // The chords.
    const voices: ('piano' | 'guitar')[] = [];
    if (piano) voices.push('piano');
    if (guitar) voices.push('guitar');
    for (const voice of voices) {
      let hits: Hit[];
      if (jazz) hits = jazzPattern(time, voice);
      else if (set.style === 'guitar') hits = strumPattern(time);
      else if (set.style === 'bass') hits = offBeatPattern(time);
      else hits = compPattern(time, feel);
      const placed = place(hits);
      // A chord change between pattern hits is struck where it falls (unless the bass marks it).
      for (const t of starts) {
        if (placed.some((h) => h.tick === t)) continue;
        if (set.style === 'bass' && bassHits.some((b) => b.tick === t)) continue;
        placed.push({ at: t + phase, tick: t, gain: 0.9, ...(voice === 'guitar' || set.style === 'guitar' ? { stroke: 'down' as const } : {}) });
      }
      placed.sort((a, b) => a.tick - b.tick);
      placed.forEach((hit, i) => {
        const ri = regionIndex(regions, k, hit.tick);
        if (ri < 0 || !regions[ri].h) return;
        const next = i + 1 < placed.length ? placed[i + 1].tick : cap;
        const end = Math.min(next, boundaryAfter(hit.tick));
        const len = Math.max(1, Math.round((end - hit.tick) * (hit.len ?? 0.92)));
        const stroke = voice === 'guitar' ? (hit.stroke ?? 'down') : undefined;
        chordNotes(voice, ri, k, hit.tick, k, hit.tick + len, hit.gain, stroke);
      });
    }
  });
  return out.sort((a, b) => a.k - b.k || a.tick - b.tick || a.midi - b.midi);
}

/** The last region starting at or before a moment, or -1. */
function regionIndex(regions: Region[], k: number, tick: number): number {
  const p = pos(k, tick);
  let lo = 0;
  let hi = regions.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pos(regions[mid].k, regions[mid].tick) <= p) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The chord's fifth (or root again with none) in the bass, near the last note. */
export function fifthOf(h: Harmony, ref: number): number {
  return nearestNote((h.root + (h.tones.fifth ?? 0)) % 12, ref);
}

/** A note a semitone from the next chord's bass note, leading into it (from below when the line rises). */
export function approachTo(next: Harmony, ref: number): number {
  const target = nearestNote(next.bass, ref);
  let note = target > ref ? target - 1 : target + 1;
  if (note === ref) note = target > ref ? target + 1 : target - 1;
  if (note < BASS_RANGE.low) note += 12;
  if (note > BASS_RANGE.high) note -= 12;
  return note;
}

/**
 * One step of a walking bass: the root on a new chord, a semitone into the next chord's bass on the
 * last beat before it, and chord tones in between, moving towards where the line is going.
 */
export function walkNote(h: Harmony, next: Harmony, prev: number, first: boolean, last: boolean): number {
  if (first) return nearestNote(h.bass, prev);
  if (last) return approachTo(next, prev);
  const target = nearestNote(next.bass, prev);
  const up = target > prev || (target === prev && prev < BASS_RANGE.center);
  const tones = [0, h.tones.third ?? 4, h.tones.fifth ?? 7, h.tones.seventh ?? 9].map((i) => (h.root + i) % 12);
  let best = -1;
  for (let n = BASS_RANGE.low; n <= BASS_RANGE.high; n++) {
    if (!tones.includes(n % 12) || n === prev) continue;
    if (up ? n <= prev : n >= prev) continue;
    if (best < 0 || Math.abs(n - prev) < Math.abs(best - prev)) best = n;
  }
  // Nowhere left to go that way: turn round.
  if (best < 0) for (let n = BASS_RANGE.low; n <= BASS_RANGE.high; n++) if (tones.includes(n % 12) && n !== prev && (best < 0 || Math.abs(n - prev) < Math.abs(best - prev))) best = n;
  return best < 0 ? prev : best;
}
