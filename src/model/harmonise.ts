/**
 * Harmony suggestions: propose a chord progression for a melody and write it as chord symbols.
 *
 * How it works: the melody of a staff is cut into slots where the chord may change (each bar, half
 * bar or beat, wherever a note or rest starts). Every chord of the key gets a cost in every slot
 * for how badly it fits the notes there (passing notes, suspensions and leaning notes cost little,
 * a long foreign note a lot), and every step from one chord to the next a cost for how usual it is.
 * The progression with the lowest total is found exactly (dynamic programming), so the same melody
 * always gives the same chords. Phrase ends ask for cadences, the first and last chords for the tonic.
 *
 * These are suggestions: a melody can be harmonised in many good ways. `alternatives` lists others
 * for one spot and `swapChord` puts one in. The four-part writer is in partwriting.ts.
 *
 * Pure. Positions are ticks from the start of the score (`absTick` in range.ts); pitches are
 * concert pitch, as everywhere in the model.
 */
import { playedPart, signAt } from './barRepeats';
import { chordsOverSign, type BarChord } from './barRepeatEdits';
import { harmonyOf, pitchClass, stepText } from './chords';
import { barOffset, barTicks, eventTicks } from './durations';
import { midi, samePitch, spellMidi } from './pitch';
import { absTick, normalizeRange, rangeEnd, rangeStart, wholeRange, type Range } from './range';
import { barTimeAt, capacityAt, fork, keyAt, lane, ownMeasure, ownPart, readingBars } from './score';
import { isHarmonyPart, tonicOf } from './theory';
import type { NoteEvent, Pitch, Score, Step, TimeSig, VoiceNo } from './types';
import { hasVoice, VOICES, voicesOf } from './voices';

/** How often the chord may change. */
export type ChordPace = 'bar' | 'half' | 'beat';
/** Plain triads; triads with dominant sevenths and secondary dominants; or a seventh on every chord. */
export type HarmonyStyle = 'triads' | 'sevenths' | 'jazz';
/** The key to read the melody in: worked out from it, or the major or minor key of the signature. */
export type KeyMode = 'auto' | 'major' | 'minor';

export interface SuggestOptions {
  pace: ChordPace;
  style: HarmonyStyle;
  mode: KeyMode;
}

export const DEFAULT_SUGGEST: SuggestOptions = { pace: 'half', style: 'sevenths', mode: 'auto' };

const mod = (n: number, m: number) => ((n % m) + m) % m;
const STEPS: readonly Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

// --- Reading the melody -------------------------------------------------------------------------

/** One sounding note of the melody: tied notes count as one. */
export interface MelodyNote {
  start: number;
  end: number;
  pitch: Pitch;
  midi: number;
  /** How strongly a phrase seems to end on this note, 0 to 1. */
  close: number;
}

export interface Melody {
  partId: string;
  voice: VoiceNo;
  range: Range;
  start: number;
  end: number;
  notes: MelodyNote[];
  /** Where a note or rest starts on the melody's staff: a chord symbol can only stand there. */
  onsets: Set<number>;
  /** Some notes were chords: only the top note of each was read. */
  chordal: boolean;
  /** Some notes were quarter-tones, read here as the semitone below. The notes in the score stay as they are. */
  quarterTones: boolean;
}

/** Staves a melody can be read from, with the notes of the passage in them (top staff first). */
export function melodyStaves(score: Score, range: Range | null): string[] {
  const r = range ?? wholeRange(score);
  return score.parts.filter((p) => r.partIds.includes(p.id) && isHarmonyPart(p) && hasNotes(score, p.id, r)).map((p) => p.id);
}

function hasNotes(score: Score, partId: string, r: Range): boolean {
  const stored = score.parts.find((p) => p.id === partId);
  if (!stored) return false;
  const part = playedPart(score, stored);
  for (let m = r.fromBar; m <= r.toBar; m++) {
    const measure = part.measures[m];
    if (!measure) continue;
    const cap = capacityAt(score, m);
    for (const { events } of voicesOf(measure)) {
      let tick = 0;
      for (const ev of events) {
        const inside = (m > r.fromBar || tick >= r.fromTick) && (m < r.toBar || tick < r.toTick);
        if (inside && ev.pitches.length && !ev.cue) return true;
        tick += eventTicks(ev, cap);
      }
    }
  }
  return false;
}

const topOf = (pitches: Pitch[]): Pitch => pitches.reduce((a, b) => (midi(b) > midi(a) ? b : a));

/** The melody of a staff over a passage (the whole staff without one), or a sentence saying why there is none. */
export function readMelody(score: Score, partId: string, range: Range | null): Melody | string {
  const stored = score.parts.find((p) => p.id === partId);
  if (!stored) return 'Choose a staff with a melody.';
  if (!isHarmonyPart(stored)) return `${stored.name} has no pitches to harmonise. Choose a staff with a melody.`;
  // A bar repeat sign is read as the notes it plays.
  const part = playedPart(score, stored);
  const whole = range ?? wholeRange(score, [partId]);
  const r = normalizeRange(score, { ...whole, partIds: [partId] });
  if (!r) return 'Choose a staff with a melody.';
  return readingBars(score, () => {
    const voice = r.voice ?? VOICES.find((v) => part.measures.slice(r.fromBar, r.toBar + 1).some((m) => hasVoice(m, v) && lane(m, v).some((e) => e.pitches.length && !e.cue))) ?? 1;
    const start = rangeStart(score, r);
    const end = rangeEnd(score, r);
    const notes: MelodyNote[] = [];
    const onsets = new Set<number>();
    const events: { ev: NoteEvent; start: number; bar: number; lastOfBar: boolean }[] = [];
    let chordal = false;
    let held: NoteEvent | null = null;
    let barStart = absTick(score, r.fromBar, 0);
    for (let m = r.fromBar; m <= r.toBar; m++) {
      const cap = capacityAt(score, m);
      const list = lane(part.measures[m], voice);
      let at = barStart;
      if (!list.length) held = null;
      list.forEach((ev, i) => {
        const len = eventTicks(ev, cap);
        const inside = at >= start && at < end;
        if (inside) onsets.add(at);
        if (inside && ev.pitches.length && !ev.cue) {
          const pitch = topOf(ev.pitches);
          if (ev.pitches.length > 1) chordal = true;
          const last = notes[notes.length - 1];
          if (held?.tie && last?.end === at && samePitch(last.pitch, pitch)) {
            last.end = Math.min(end, at + len);
            events[events.length - 1].ev = { ...events[events.length - 1].ev, artics: [...(events[events.length - 1].ev.artics ?? []), ...(ev.artics ?? [])] };
            events[events.length - 1].bar = m;
          } else {
            notes.push({ start: at, end: Math.min(end, at + len), pitch, midi: midi(pitch), close: 0 });
            events.push({ ev, start: at, bar: m, lastOfBar: false });
          }
          if (!list.slice(i + 1).some((e) => e.pitches.length)) events[events.length - 1].lastOfBar = true;
        }
        held = ev;
        at += len;
      });
      // Other voices of the staff can carry a chord symbol too.
      for (const { voice: v, events: other } of voicesOf(part.measures[m])) {
        if (v === voice) continue;
        let t = barStart;
        for (const ev of other) {
          if (t >= start && t < end) onsets.add(t);
          t += eventTicks(ev, cap);
        }
      }
      barStart += cap;
    }
    if (!notes.length) return 'There are no notes to harmonise here. Write a melody first.';
    // Chords are made of whole semitones. Rounding down keeps the alto below the note that sounds.
    let quarterTones = false;
    for (const n of notes) {
      if (Number.isInteger(n.pitch.alter)) continue;
      quarterTones = true;
      n.pitch = { ...n.pitch, alter: Math.floor(n.pitch.alter) };
      n.midi = midi(n.pitch);
    }
    markPhraseEnds(score, notes, events, end);
    return { partId, voice, range: r, start, end, notes, onsets, chordal, quarterTones };
  });
}

/** Mark where phrases seem to end: rests, long notes, fermatas, breaths, punctuation in the words, double barlines, and every fourth bar. */
function markPhraseEnds(score: Score, notes: MelodyNote[], events: { ev: NoteEvent; bar: number; lastOfBar: boolean }[], end: number): void {
  const lengths = notes.map((n) => n.end - n.start).sort((a, b) => a - b);
  const median = lengths[lengths.length >> 1];
  const firstFull = barOffset(barTimeAt(score, 0)) ? 1 : 0;
  const strength = notes.map((n, i) => {
    if (i === notes.length - 1) return 1;
    const { ev, bar, lastOfBar } = events[i];
    const len = n.end - n.start;
    const cap = capacityAt(score, bar);
    let s = 0;
    if (ev.artics?.some((a) => a === 'fermata' || a === 'breath' || a === 'caesura')) s = Math.max(s, 0.9);
    const gap = notes[i + 1].start - n.end;
    if (gap > 0) s = Math.max(s, gap * 4 >= cap ? 0.75 : 0.35);
    const around = notes.filter((o, j) => j !== i && Math.abs(o.start - n.start) < 2 * cap).map((o) => o.end - o.start);
    if (len >= 2 * median && len > Math.max(0, ...around)) s = Math.max(s, 0.6);
    const word = ev.lyric?.text ?? '';
    if (/[.;:!?]["'”’)]*$/.test(word)) s = Math.max(s, 0.75);
    else if (/,["'”’)]*$/.test(word)) s = Math.max(s, 0.5);
    const b = score.bars[bar];
    if (lastOfBar && (b.barline || b.repeatEnd || score.bars[bar + 1]?.repeatStart || score.bars[bar + 1]?.movement)) s = Math.max(s, 0.85);
    if (lastOfBar && (bar - firstFull) % 4 === 3) s += 0.4;
    return Math.min(0.95, s);
  });
  // The strongest first; nothing weaker close to it counts as an ending of its own.
  const order = strength.map((s, i) => ({ s, i })).filter((x) => x.s >= 0.4).sort((a, b) => b.s - a.s || b.i - a.i);
  const kept: number[] = [];
  for (const { s, i } of order) {
    const gap = 1.6 * capacityAt(score, events[i].bar);
    if (kept.some((k) => Math.abs(notes[k].start - notes[i].start) < gap)) continue;
    if (i !== notes.length - 1 && end - notes[i].start < gap) continue;
    kept.push(i);
    notes[i].close = s;
  }
}

// --- Beats and slots --------------------------------------------------------------------------------

/** Where the beats of a full bar fall, as people count them: dotted beats in compound time, pairs and a three in 5/8 and 7/8. */
export function pulsesOf(time: TimeSig): number[] {
  const bar = barTicks(time);
  const unit = bar / time.beats;
  const out: number[] = [];
  if (time.beatType >= 8) {
    if (time.beats % 3 === 0) for (let i = 0; i < time.beats; i += 3) out.push(i * unit);
    else {
      // 5/8 is 3 + 2, 7/8 is 2 + 2 + 3; even counts go in pairs.
      const odd = time.beats % 2 === 1;
      let i = 0;
      while (i < time.beats) {
        out.push(i * unit);
        const left = time.beats - i;
        i += odd && (left === 3 || (time.beats === 5 && i === 0)) ? 3 : 2;
      }
    }
    return out;
  }
  for (let i = 0; i < time.beats; i++) out.push(i * unit);
  return out;
}

/** How heavy a beat is, 0 to 1. */
function weightOf(i: number, count: number): number {
  if (i === 0) return 1;
  if (count % 2 === 0 && i === count / 2) return 0.75;
  if (count > 4 && i === Math.ceil(count / 2)) return 0.7;
  return 0.45;
}

/** A stretch with one chord. */
export interface Slot {
  start: number;
  end: number;
  bar: number;
  /** Start, in ticks from the start of the bar. */
  tick: number;
  /** The beat it starts on, from 1. */
  beat: number;
  weight: number;
  /** Part of an upbeat bar. */
  pickup: boolean;
  /** Key signature in force. */
  key: number;
  minor: boolean;
}

function slotsOf(score: Score, melody: Melody, opts: SuggestOptions): Slot[] {
  const { range: r, start, end } = melody;
  const modes = modesOf(score, melody, opts.mode);
  const slots: Slot[] = [];
  let barStart = absTick(score, r.fromBar, 0);
  for (let m = r.fromBar; m <= r.toBar; m++) {
    const time = barTimeAt(score, m);
    const cap = capacityAt(score, m);
    const offset = barOffset(time);
    const pulses = pulsesOf(time);
    const n = pulses.length;
    const pulseLen = pulses.length > 1 ? pulses[1] : barTicks(time);
    pulses.forEach((p, i) => {
      const half = Math.ceil(n / 2);
      const opens = opts.pace === 'beat' || i === 0 || (opts.pace === 'half' && i === half);
      const tick = p - offset;
      const at = barStart + tick;
      // An upbeat of a beat or more has a chord of its own from its first beat.
      const opensPickup = offset > 0 && tick >= 0 && tick < pulseLen && cap >= pulseLen;
      const opensPassage = m === r.fromBar && at >= start && at < start + pulseLen && !slots.length;
      if (tick < 0 || at < start || at >= end || !(opens || opensPickup || opensPassage)) return;
      if (!melody.onsets.has(at)) return;
      slots.push({ start: at, end, bar: m, tick, beat: i + 1, weight: weightOf(i, n), pickup: offset > 0, key: keyAt(score, m), minor: modes[m - r.fromBar] });
    });
    barStart += cap;
  }
  slots.forEach((s, i) => (s.end = slots[i + 1]?.start ?? end));
  return slots;
}

// --- Major or minor -----------------------------------------------------------------------------------

// How often each degree sounds in major and minor melodies (Temperley's revision of the Krumhansl-Kessler profiles).
const MAJOR_PROFILE = [5, 2, 3.5, 2, 4.5, 4, 2, 4.5, 2, 3.5, 1.5, 4];
const MINOR_PROFILE = [5, 2, 3.5, 4.5, 2, 4, 2, 4.5, 3.5, 2, 1.5, 4];

function correlation(a: number[], b: number[]): number {
  const ma = a.reduce((s, x) => s + x, 0) / a.length;
  const mb = b.reduce((s, x) => s + x, 0) / b.length;
  let ab = 0;
  let aa = 0;
  let bb = 0;
  a.forEach((x, i) => {
    ab += (x - ma) * (b[i] - mb);
    aa += (x - ma) ** 2;
    bb += (b[i] - mb) ** 2;
  });
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

/** Whether notes under a key signature read as its minor key rather than its major one. */
export function readsMinor(notes: Pick<MelodyNote, 'start' | 'end' | 'midi'>[], fifths: number): boolean {
  if (!notes.length) return false;
  const major = tonicOf(fifths, false);
  const doh = pitchClass(major.step, major.alter);
  const lah = mod(doh + 9, 12);
  const sounds = new Array<number>(12).fill(0);
  for (const n of notes) sounds[mod(n.midi, 12)] += n.end - n.start;
  const fit = (profile: number[], tonic: number) => correlation(sounds, profile.map((_, pc) => profile[mod(pc - tonic, 12)]));
  let minor = 2.5 * (fit(MINOR_PROFILE, lah) - fit(MAJOR_PROFILE, doh));
  const last = mod(notes[notes.length - 1].midi, 12);
  if (last === lah) minor += 1.6;
  if (last === doh) minor -= 1.6;
  if (mod(notes[0].midi, 12) === lah) minor += 0.2;
  // The raised leading note going up to the tonic gives a minor key away.
  notes.forEach((n, i) => {
    if (mod(n.midi, 12) === mod(lah - 1, 12) && notes[i + 1]?.midi === n.midi + 1) minor += 0.8;
  });
  return minor > 0;
}

/** For each bar of the passage: is it read in minor? One answer for each stretch between key changes. */
function modesOf(score: Score, melody: Melody, mode: KeyMode): boolean[] {
  const { range: r } = melody;
  const out: boolean[] = [];
  let from = r.fromBar;
  while (from <= r.toBar) {
    const key = keyAt(score, from);
    let to = from;
    while (to < r.toBar && keyAt(score, to + 1) === key) to += 1;
    const a = absTick(score, from, 0);
    const b = absTick(score, to + 1, 0);
    const minor = mode === 'auto' ? readsMinor(melody.notes.filter((n) => n.start >= a && n.start < b), key) : mode === 'minor';
    for (let m = from; m <= to; m++) out.push(minor);
    from = to + 1;
  }
  return out;
}

// --- The chords of a key --------------------------------------------------------------------------------

/** A chord the suggester knows in one key. */
export interface ChordOption {
  /** The chord symbol, spelled for the key: "F#m7". */
  text: string;
  /** What it does in the key: "V7/V". */
  roman: string;
  /** Its place in the progression rules: "V", "ii", "V/V". */
  role: string;
  root: number;
  /** Pitch classes: root, third, fifth, and the seventh or sixth. */
  tones: number[];
  /** The letter of each tone (0 is C) and its alteration, to tell a clash of spellings (F with F sharp). */
  letters: number[];
  major: boolean;
  seventh: boolean;
  /** How unusual it is on its own. */
  prior: number;
}

type Quality = '' | 'm' | 'dim' | '7' | 'maj7' | 'm7' | 'm7b5' | 'dim7' | '6' | 'm6';
const SHAPE: Record<Quality, number[]> = {
  '': [0, 4, 7],
  m: [0, 3, 7],
  dim: [0, 3, 6],
  '7': [0, 4, 7, 10],
  maj7: [0, 4, 7, 11],
  m7: [0, 3, 7, 10],
  m7b5: [0, 3, 6, 10],
  dim7: [0, 3, 6, 9],
  '6': [0, 4, 7, 9],
  m6: [0, 3, 7, 9],
};

/** Degree of the scale (0 is the tonic), semitones above the tonic, quality, name, role, prior. */
type Row = [degree: number, semis: number, quality: Quality, roman: string, role: string, prior: number];

const MAJOR_TRIADS: Row[] = [
  [0, 0, '', 'I', 'I', 0], [1, 2, 'm', 'ii', 'ii', 0.5], [2, 4, 'm', 'iii', 'iii', 1.9], [3, 5, '', 'IV', 'IV', 0.35],
  [4, 7, '', 'V', 'V', 0.15], [5, 9, 'm', 'vi', 'vi', 0.5], [6, 11, 'dim', 'vii°', 'vii', 3.4],
];
const MINOR_TRIADS: Row[] = [
  [0, 0, 'm', 'i', 'i', 0], [1, 2, 'dim', 'ii°', 'ii', 2.6], [2, 3, '', 'III', 'III', 1], [3, 5, 'm', 'iv', 'iv', 0.35],
  [4, 7, '', 'V', 'V', 0.15], [4, 7, 'm', 'v', 'v', 2.4], [5, 8, '', 'VI', 'VI', 0.7], [6, 10, '', 'VII', 'VII', 0.6], [6, 11, 'dim', 'vii°', 'vii', 3.4],
];

const MAJOR: Record<HarmonyStyle, Row[]> = {
  triads: [
    ...MAJOR_TRIADS,
    // Major chords from outside the key, for tunes with accidentals.
    [1, 2, '', 'V/V', 'V/V', 3], [2, 4, '', 'V/vi', 'V/vi', 3], [5, 9, '', 'V/ii', 'V/ii', 3], [6, 10, '', '♭VII', 'bVII', 3.6], [3, 5, 'm', 'iv', 'iv', 3.8],
  ],
  sevenths: [
    ...MAJOR_TRIADS,
    [4, 7, '7', 'V7', 'V7', 0.3], [1, 2, 'm7', 'ii7', 'ii', 0.9],
    [1, 2, '7', 'V7/V', 'V/V', 2.1], [2, 4, '7', 'V7/vi', 'V/vi', 2.1], [5, 9, '7', 'V7/ii', 'V/ii', 2.4], [0, 0, '7', 'V7/IV', 'V/IV', 2.5], [6, 11, '7', 'V7/iii', 'V/iii', 3.6],
    [6, 10, '', '♭VII', 'bVII', 3.6], [3, 5, 'm', 'iv', 'iv', 3.4], [6, 11, 'dim7', 'vii°7', 'vii', 3.6],
  ],
  jazz: [
    [0, 0, 'maj7', 'Imaj7', 'I', 0], [0, 0, '6', 'I6', 'I', 0.35], [1, 2, 'm7', 'ii7', 'ii', 0.2], [2, 4, 'm7', 'iii7', 'iii', 0.9], [3, 5, 'maj7', 'IVmaj7', 'IV', 0.6],
    [4, 7, '7', 'V7', 'V7', 0.1], [5, 9, 'm7', 'vi7', 'vi', 0.5], [6, 11, 'm7b5', 'viiø7', 'viiø', 1.8],
    [1, 2, '7', 'V7/V', 'V/V', 1.5], [2, 4, '7', 'V7/vi', 'V/vi', 1.4], [5, 9, '7', 'V7/ii', 'V/ii', 1.1], [0, 0, '7', 'V7/IV', 'V/IV', 1.6], [6, 11, '7', 'V7/iii', 'V/iii', 2.4],
    [3, 5, 'm6', 'iv6', 'iv', 2.4], [6, 10, '7', '♭VII7', 'bVII', 2.4], [1, 1, '7', '♭II7', 'bII7', 2.4],
  ],
};
const MINOR: Record<HarmonyStyle, Row[]> = {
  triads: [
    ...MINOR_TRIADS,
    [3, 5, '', 'IV', 'IVmaj', 3], [1, 2, '', 'V/V', 'V/V', 3.2], [0, 0, '', 'V/iv', 'V/iv', 3.2], [1, 1, '', '♭II', 'bII', 3.8],
  ],
  sevenths: [
    ...MINOR_TRIADS,
    [4, 7, '7', 'V7', 'V7', 0.3], [1, 2, 'm7b5', 'iiø7', 'ii', 1.5], [6, 11, 'dim7', 'vii°7', 'vii', 2.6], [6, 10, '7', 'V7/III', 'V/III', 1.7],
    [0, 0, '7', 'V7/iv', 'V/iv', 2.4], [1, 2, '7', 'V7/V', 'V/V', 2.6], [3, 5, '', 'IV', 'IVmaj', 3], [1, 1, '', '♭II', 'bII', 3.6],
  ],
  jazz: [
    [0, 0, 'm7', 'i7', 'i', 0.1], [0, 0, 'm6', 'i6', 'i', 0.4], [1, 2, 'm7b5', 'iiø7', 'ii', 0.3], [2, 3, 'maj7', 'IIImaj7', 'III', 0.7], [3, 5, 'm7', 'iv7', 'iv', 0.4],
    [4, 7, '7', 'V7', 'V7', 0.1], [5, 8, 'maj7', 'VImaj7', 'VI', 0.7], [6, 10, '7', 'V7/III', 'V/III', 0.8], [4, 7, 'm7', 'v7', 'v', 2.2],
    [0, 0, '7', 'V7/iv', 'V/iv', 1.5], [1, 2, '7', 'V7/V', 'V/V', 1.8], [3, 5, '7', 'IV7', 'IVmaj', 2.4], [6, 11, 'dim7', 'vii°7', 'vii', 2], [2, 3, '7', 'V7/VI', 'V/VI', 2], [1, 1, '7', '♭II7', 'bII7', 2.4],
  ],
};

const known = new Map<string, ChordOption[]>();

/** The chords on offer in a key, spelled for it. */
export function vocabulary(fifths: number, minor: boolean, style: HarmonyStyle): ChordOption[] {
  const id = `${fifths}|${minor}|${style}`;
  const have = known.get(id);
  if (have) return have;
  const tonic = tonicOf(fifths, minor);
  const tonicPc = pitchClass(tonic.step, tonic.alter);
  const out: ChordOption[] = [];
  for (const [degree, semis, quality, roman, role, prior] of (minor ? MINOR : MAJOR)[style]) {
    const letter = mod(STEPS.indexOf(tonic.step) + degree, 7);
    const root = mod(tonicPc + semis, 12);
    const alter = mod(root - pitchClass(STEPS[letter], 0) + 6, 12) - 6;
    // A root with a double sharp or flat is not worth reading.
    if (Math.abs(alter) > 1) continue;
    const shape = SHAPE[quality];
    const tones = shape.map((i) => mod(root + i, 12));
    // Thirds stack: every other letter (a sixth sits next to the fifth).
    const letters = shape.map((_, i) => mod(letter + (i === 3 && (quality === '6' || quality === 'm6') ? 5 : i * 2), 7));
    out.push({ text: stepText(STEPS[letter], alter) + quality, roman, role, root, tones, letters, major: shape[1] === 4, seventh: shape.length > 3 && !quality.endsWith('6'), prior });
  }
  known.set(id, out);
  return out;
}

// --- How chords follow one another -------------------------------------------------------------------

/** Cost of going from one role to another; anything not listed costs USUAL. */
const USUAL = 2.2;
const NEXT_MAJOR: Record<string, Record<string, number>> = {
  I: { ii: 0.5, iii: 0.9, IV: 0.1, V: 0.1, V7: 0.4, vi: 0.3, vii: 1.2, 'V/V': 0.7, 'V/vi': 0.7, 'V/ii': 0.6, 'V/IV': 0.4, 'V/iii': 1.5, bVII: 1, iv: 1.5, viiø: 0.7, bII7: 1.5 },
  ii: { V: 0, V7: 0, vii: 0.6, I: 1.8, IV: 1, vi: 1.4, 'V/V': 0.6, bII7: 0.2, iii: 1.6, iv: 1, 'V/vi': 1 },
  iii: { vi: 0, IV: 0.5, ii: 1.2, I: 2.2, V: 1.8, 'V/ii': 0.2, 'V/V': 1.5, V7: 2.2 },
  IV: { I: 0.4, V: 0.1, V7: 0.2, ii: 0.3, vi: 1.2, vii: 0.8, iv: 0.2, 'V/V': 0.5, bVII: 0.6, iii: 1, 'V/vi': 0.9 },
  V: { I: 0, V7: 0.1, vi: 0.5, IV: 2.4, ii: 2.6, iii: 1.8, 'V/vi': 0.9, 'V/IV': 1, 'V/ii': 1.6, 'V/V': 1 },
  V7: { I: -0.4, vi: 0.5, V: 1.2, IV: 3, ii: 3.2, iii: 1.8, 'V/vi': 1.1, 'V/IV': 0.6, 'V/ii': 1.4 },
  vi: { ii: 0, IV: 0.1, V: 0.6, V7: 0.9, iii: 1, I: 1.3, 'V/V': 0.2, 'V/ii': 1, 'V/IV': 1, iv: 1.2, 'V/vi': 0.8 },
  vii: { I: 0, vi: 1.4, iii: 1.6, V7: 1 },
  viiø: { 'V/vi': -0.3, iii: 1.2, I: 1.8 },
  bVII: { I: 0.4, IV: 0.4, V: 1.2 },
  iv: { I: 0.3, V: 0.4, V7: 0.4, bVII: 0.2 },
  bII7: { I: -0.2 },
  'V/V': { V: -0.3, V7: -0.3, ii: 1.4, I: 2.6 },
  'V/vi': { vi: -0.3, IV: 1 },
  'V/ii': { ii: -0.3, 'V/V': 0.4 },
  'V/IV': { IV: -0.3, ii: 1.2 },
  'V/iii': { iii: -0.3, 'V/vi': 1 },
};
const NEXT_MINOR: Record<string, Record<string, number>> = {
  i: { ii: 0.5, III: 0.4, iv: 0.1, V: 0.1, V7: 0.4, VI: 0.3, VII: 0.4, vii: 0.9, v: 1.2, 'V/V': 0.8, 'V/iv': 0.5, 'V/III': 0.6, IVmaj: 0.8, bII: 1, 'V/VI': 1 },
  ii: { V: 0, V7: 0, vii: 0.5, i: 1.8, bII7: 0.3 },
  III: { VI: 0.2, iv: 0.4, VII: 0.4, i: 0.7, V: 1, V7: 1.2, ii: 1, 'V/III': 0.5, 'V/iv': 1, 'V/VI': 0.4 },
  iv: { V: 0, V7: 0.1, i: 0.4, ii: 0.5, VII: 0.4, VI: 0.9, III: 0.9, vii: 0.6, 'V/III': 0.3, 'V/V': 0.6 },
  V: { i: 0, V7: 0.1, VI: 0.5, iv: 2.4, III: 2, VII: 2.6 },
  V7: { i: -0.4, VI: 0.5, V: 1.2, iv: 2.8, III: 2.2, VII: 3, 'V/iv': 1.2 },
  v: { i: 0.6, VI: 0.5, iv: 0.8, III: 1, VII: 1 },
  VI: { iv: 0.2, VII: 0.3, III: 0.5, ii: 0.3, V: 0.4, V7: 0.5, i: 0.9, bII: 0.5, 'V/III': 0.4, 'V/V': 0.8 },
  VII: { III: 0, i: 0.4, VI: 0.7, iv: 1, V: 1.2, 'V/III': 0.2, V7: 1.5 },
  vii: { i: 0, V7: 0.8, V: 0.8 },
  IVmaj: { V: 0.4, V7: 0.5, i: 0.5, VII: 0.3, 'V/III': 0.3 },
  bII: { V: 0, V7: 0, i: 1.5 },
  bII7: { i: -0.2 },
  'V/V': { V: -0.3, V7: -0.3 },
  'V/iv': { iv: -0.3, IVmaj: 0.5 },
  'V/III': { III: -0.3, i: 1, VI: 0.9 },
  'V/VI': { VI: -0.3 },
};

/** With sevenths everywhere, chords move more: round the fifths, and less straight back and forth between I and V. */
const NEXT_JAZZ: Record<string, Record<string, number>> = {
  I: { ii: 0.3, vi: 0.1, IV: 0.3, V7: 0.8, 'V/ii': 0.2, 'V/IV': 0.3, viiø: 0.5, iii: 0.7, i: 0, iv: 0.3, VI: 0.3 },
  i: { V7: 0.7, ii: 0.3, iv: 0.2, VI: 0.2, 'V/iv': 0.4 },
  V7: { I: -0.1, i: -0.1, iii: 0.5, vi: 0.6 },
  vi: { ii: -0.2, 'V/V': 0.2 },
  iii: { vi: 0, 'V/ii': -0.2 },
  'V/ii': { ii: -0.5, 'V/V': 0.1 },
  VI: { ii: -0.1 },
};

const DOMINANT = new Set(['V', 'V7', 'vii', 'bII7']);
const TONIC = new Set(['I', 'i']);

/** The melody around a slot boundary, for hearing the outer voices together. */
interface Edge {
  before: number | null;
  after: number | null;
  /** A new pitch comes in on the boundary. */
  moves: boolean;
}

/** Cost of moving from chord `a` in slot `s` to chord `b` in slot `t`. */
function stepCost(a: ChordOption, s: Slot, b: ChordOption, t: Slot, edge: Edge, close: number, final: boolean, options: SuggestOptions): number {
  const sameKey = s.key === t.key && s.minor === t.minor;
  if (a.text === b.text) {
    // A chord carried over the barline is plain but a little dull; from an upbeat it is the usual thing.
    if (s.pickup && t.weight >= 1) return 0;
    // Asked for a chord on every beat, a chord that sits still while the tune moves is dull too.
    const still = options.pace === 'beat' && edge.moves ? 0.45 : 0;
    if (t.weight < 1) return still + (s.weight < t.weight ? 0.2 : 0);
    return Math.max(still, 0.9);
  }
  // Changes sit better on strong beats.
  let cost = t.weight >= 1 ? 0 : t.weight >= 0.7 ? 0.35 : options.pace === 'beat' ? 0.5 : 0.8;
  if (a.root === b.root && sameKey) cost += a.role === 'V' && b.role === 'V7' ? 0.1 : b.role === 'V/IV' ? 0.4 : 1;
  else if (sameKey) cost += (options.style === 'jazz' ? NEXT_JAZZ[a.role]?.[b.role] : undefined) ?? (s.minor ? NEXT_MINOR : NEXT_MAJOR)[a.role]?.[b.role] ?? USUAL;
  else {
    // Into a new key: its tonic or dominant, best reached from a fifth above.
    cost += TONIC.has(b.role) ? 0.2 : DOMINANT.has(b.role) ? 0.3 : 1;
    if (mod(a.root - b.root, 12) !== 7) cost += 0.4;
  }
  // The tune and a root-position bass in consecutive octaves or fifths.
  if (edge.before !== null && edge.after !== null && edge.before !== edge.after && a.root !== b.root) {
    const x = mod(edge.before - a.root, 12);
    if (x === mod(edge.after - b.root, 12) && (x === 0 || x === 7)) cost += 0.9;
  }
  // Cadences: the dominant (less often the subdominant) into the tonic where a phrase ends.
  if (close > 0 && sameKey) {
    if (TONIC.has(b.role)) cost -= DOMINANT.has(a.role) ? (final ? 1.8 : 1.1) * close : a.role === 'IV' || a.role === 'iv' ? 0.5 * close : 0;
    else if (b.role === 'V' && !DOMINANT.has(a.role)) cost -= 0.6 * close;
  }
  return cost;
}

// --- How a chord fits the notes over it -----------------------------------------------------------------

/** A melody note as one slot hears it. */
interface Heard {
  note: MelodyNote;
  /** How long it sounds here, in beats. */
  beats: number;
  /** It starts in this slot (and is not held into it). */
  fresh: boolean;
  accent: boolean;
  prev: MelodyNote | null;
  next: MelodyNote | null;
}

const isStep = (a: number, b: number) => Math.abs(a - b) >= 1 && Math.abs(a - b) <= 2;

function heardIn(score: Score, melody: Melody, slots: Slot[]): Heard[][] {
  const { notes } = melody;
  let first = 0;
  return slots.map((slot) => {
    const time = barTimeAt(score, slot.bar);
    const pulses = pulsesOf(time);
    const pulse = pulses.length > 1 ? pulses[1] : barTicks(time);
    const barStart = slot.start - slot.tick - barOffset(time);
    while (first < notes.length && notes[first].end <= slot.start) first += 1;
    const out: Heard[] = [];
    for (let i = first; i < notes.length && notes[i].start < slot.end; i++) {
      const n = notes[i];
      const from = Math.max(n.start, slot.start);
      const prev = notes[i - 1];
      const next = notes[i + 1];
      out.push({
        note: n,
        beats: (Math.min(n.end, slot.end) - from) / pulse,
        fresh: n.start >= slot.start,
        accent: from === slot.start || pulses.includes(mod(from - barStart, barTicks(time))),
        prev: prev && n.start - prev.end < pulse ? prev : null,
        next: next && next.start - n.end < pulse ? next : null,
      });
    }
    return out;
  });
}

const letterOf = (p: Pitch) => STEPS.indexOf(p.step);

/** How badly a chord fits the notes of its slot. */
function fitCost(chord: ChordOption, heard: Heard[], style: HarmonyStyle): number {
  let cost = 0;
  for (const h of heard) {
    const pc = mod(h.note.midi, 12);
    const at = chord.tones.indexOf(pc);
    const long = Math.min(4, h.beats);
    if (at >= 0) {
      // On the seventh the tune should go down a step next.
      if (at === 3 && chord.seventh && style !== 'jazz') cost += h.next && h.next.midi < h.note.midi && isStep(h.next.midi, h.note.midi) ? 0.1 : 0.7;
      else if (at === 2) cost += 0.12;
      else if (at === 0) cost += 0.04;
      // A tune on the root rubs against a major seventh under it.
      if (at === 0 && style === 'jazz' && chord.text.endsWith('maj7')) cost += 0.5 * long;
      continue;
    }
    const above = mod(pc - chord.root, 12);
    if (style === 'jazz' && chord.seventh) {
      // Ninths and thirteenths belong to the style, elevenths over minor chords too.
      const minorChord = !chord.major;
      if (above === 2 || (above === 9 && !chord.text.endsWith('m7b5')) || (above === 5 && minorChord)) {
        cost += (h.accent ? 0.55 : 0.3) * long;
        continue;
      }
    }
    const stepIn = !!h.prev && isStep(h.prev.midi, h.note.midi);
    const stepOut = !!h.next && isStep(h.next.midi, h.note.midi);
    const heldIn = !h.fresh || h.prev?.midi === h.note.midi;
    let each: number;
    if (heldIn && h.next && h.next.midi < h.note.midi && stepOut) each = 0.7; // a suspension
    else if (stepIn && stepOut) each = h.accent ? 1 : 0.35; // passing and neighbour notes
    else if (stepOut) each = h.accent ? 1.3 : 0.8; // leaning notes
    else if (h.next && h.next.midi === h.note.midi && !h.accent) each = 0.8; // anticipations
    else if (stepIn && !h.accent) each = 1; // notes left by a leap
    else each = 2.4;
    // Weigh by length; a short note on the beat still counts.
    cost += each * (h.accent ? Math.max(0.6, long) : Math.max(0.35, long));
    // Long foreign notes are heard as wrong chords.
    if (long > 1 && !stepOut) cost += 1.5 * (long - 1);
    // The note a phrase comes to rest on belongs to its chord.
    cost += 2.5 * h.note.close;
    // F natural over a chord with F sharp.
    if (chord.letters.includes(letterOf(h.note.pitch))) cost += 2.5;
    // A semitone above a chord note.
    else if (chord.tones.includes(mod(pc - 1, 12)) && h.accent) cost += 0.4 * Math.min(2, long);
  }
  return cost;
}

/**
 * Folk tunes in minor often keep the seventh degree natural all through (Scarborough Fair). There
 * the major dominant sounds out of place, and the chords on the fifth and seventh degrees are
 * minor and major. True for each slot of such a stretch.
 */
function modalRegions(melody: Melody, slots: Slot[]): boolean[] {
  const answer = new Map<number, boolean>();
  return slots.map((s) => {
    if (!s.minor) return false;
    let modal = answer.get(s.key);
    if (modal === undefined) {
      const tonic = tonicOf(s.key, true);
      const pc = pitchClass(tonic.step, tonic.alter);
      const time = (semis?: number) => melody.notes.reduce((sum, n) => sum + (semis === undefined || mod(n.midi - pc, 12) === semis ? n.end - n.start : 0), 0);
      answer.set(s.key, (modal = time(11) === 0 && time(10) > 0.08 * time()));
    }
    return modal;
  });
}

const MODAL: Record<string, number> = { V: 1.8, V7: 1.6, vii: 1.5, v: -1.7, VII: -0.3, IVmaj: -1.5, 'V/III': -0.2 };
const modalCost = (c: ChordOption): number => MODAL[c.role] ?? 0;

// --- The best progression ---------------------------------------------------------------------------------

/** A proposed progression, slot by slot, with what is needed to weigh changes to it. */
export interface Proposal {
  melody: Melody;
  options: SuggestOptions;
  slots: Slot[];
  /** The chord of each slot. */
  picked: ChordOption[];
  /** Internal: the chords on offer in each slot, what each costs there, and the melody across slot boundaries. */
  weigh: { offer: ChordOption[][]; local: number[][]; edges: Edge[]; closes: number[] };
}

export function suggestChords(score: Score, melody: Melody, options: SuggestOptions = DEFAULT_SUGGEST): Proposal | string {
  return readingBars(score, () => {
    const slots = slotsOf(score, melody, options);
    if (!slots.length) return 'The passage is shorter than a beat. Select more of the melody.';
    const heard = heardIn(score, melody, slots);
    const offer = slots.map((s) => vocabulary(s.key, s.minor, options.style));
    const closes = slots.map((s) => Math.max(0, ...melody.notes.filter((n) => n.close && n.start >= s.start && n.start < s.end).map((n) => n.close)));
    const edges = slots.map((s, i): Edge => {
      const before = i ? melody.notes.filter((n) => n.start < s.start && n.end > slots[i - 1].start).pop() : undefined;
      const after = melody.notes.find((n) => n.end > s.start && n.start < s.end);
      return { before: before?.midi ?? null, after: after?.midi ?? null, moves: !!after && after.start === s.start && after.midi !== before?.midi };
    });
    // A phrase in the middle that rests on the fifth of the key asks for its dominant (a half close).
    const onFifth = slots.map((s) => {
      const tonic = tonicOf(s.key, s.minor);
      const fifth = mod(pitchClass(tonic.step, tonic.alter) + 7, 12);
      return melody.notes.some((n) => n.close > 0 && n.start >= s.start && n.start < s.end && mod(n.midi, 12) === fifth);
    });
    // The first slot of the first full bar, and the last with a note in it.
    const opening = slots[0].pickup ? slots.findIndex((s) => !s.pickup) : 0;
    let last = slots.length - 1;
    while (last > 0 && !heard[last].length) last -= 1;
    const modal = modalRegions(melody, slots);
    const near = slots.map((s) => {
      const margin = Math.min(...slots.map((o) => o.end - o.start), s.end - s.start);
      return melody.notes.filter((n) => n.end > s.start - margin && n.start < s.end + margin && (n.end <= s.start || n.start >= s.end)).map((n) => n.pitch);
    });
    const local = slots.map((slot, i) =>
      offer[i].map((c) => {
        let cost = c.prior + fitCost(c, heard[i], options.style) + (modal[i] ? modalCost(c) : 0);
        // F sharp in the chord just before or after F natural in the tune.
        if (near[i].some((p) => c.letters.includes(letterOf(p)) && !c.tones.includes(mod(midi(p), 12)))) cost += 1;
        const tonic = TONIC.has(c.role);
        const dominant = DOMINANT.has(c.role);
        if (i === opening) cost += tonic ? 0 : dominant ? 1.6 : 1.8;
        if (slot.pickup) cost += tonic ? 0 : dominant ? 0.1 : 1.2;
        if (i >= last) cost += tonic ? 0 : 5;
        else if (closes[i] > 0) cost += closes[i] * (tonic ? (onFifth[i] ? 0.6 : 0) : c.role === 'V' ? 0.2 : c.role === 'V7' ? 1 : c.role === 'vi' || c.role === 'VI' || c.role === 'IV' || c.role === 'III' ? 1.3 : 2.4);
        if (i >= last && c.seventh && options.style !== 'jazz') cost += 3;
        return cost;
      }),
    );
    const weigh = { offer, local, edges, closes };
    return { melody, options, slots, picked: cheapest(offer, local, (i) => offer[i - 1].map((a) => offer[i].map((b) => stepCost(a, slots[i - 1], b, slots[i], edges[i], closes[i], i === last, options))), options), weigh };
  });
}

/**
 * The cheapest progression: `local` is what each chord costs in each slot, `steps(i)` what each move
 * into slot `i` costs. The search also remembers the chord before the current one, so that going
 * straight back to it (G D G D) can be marked down.
 */
function cheapest(offer: ChordOption[][], local: number[][], steps: (i: number) => number[][], options: SuggestOptions): ChordOption[] {
  const back = options.pace === 'bar' ? 0.2 : options.pace === 'half' ? 0.35 : 0.6;
  // State: the chord now (`j`) and the different chord before it (`k`, or none), numbered k * size + j.
  const none = Math.max(...offer.map((o) => o.length));
  const size = none;
  const count = (none + 1) * size;
  let total = new Float64Array(count).fill(Infinity);
  local[0].forEach((c, j) => (total[none * size + j] = c));
  const from: Int32Array[] = [];
  for (let i = 1; i < offer.length; i++) {
    const step = steps(i);
    const next = new Float64Array(count).fill(Infinity);
    const came = new Int32Array(count).fill(-1);
    const sameOffer = offer[i] === offer[i - 1];
    for (let state = 0; state < count; state++) {
      if (total[state] === Infinity) continue;
      const j = state % size;
      const k = (state - j) / size;
      for (let n = 0; n < offer[i].length; n++) {
        const held = sameOffer && n === j;
        const cost = total[state] + step[j][n] + local[i][n] + (sameOffer && n === k && !held ? back : 0);
        const to = (held ? k : sameOffer ? j : none) * size + n;
        if (cost < next[to] - 1e-9) {
          next[to] = cost;
          came[to] = state;
        }
      }
    }
    from.push(came);
    total = next;
  }
  let state = 0;
  for (let k = 1; k < count; k++) if (total[k] < total[state] - 1e-9) state = k;
  const out: ChordOption[] = [];
  for (let i = offer.length - 1; i >= 0; i--) {
    out[i] = offer[i][state % size];
    if (i > 0) state = from[i - 1][state];
  }
  return out;
}

/** Whether a slot carries on the chord of the slot before. */
export const carriesOn = (p: Proposal, i: number): boolean => i > 0 && p.picked[i].text === p.picked[i - 1].text;

/** The slots a change at slot `i` covers: it and the ones after it that carry on its chord. */
function spanOf(p: Proposal, i: number): number {
  let end = i + 1;
  while (end < p.slots.length && carriesOn(p, end)) end += 1;
  return end;
}

/** Other chords for slot `i`, best first: the chord there now, then up to `count` more that suit the notes and their neighbours. */
export function alternatives(p: Proposal, i: number, count = 6): ChordOption[] {
  const end = spanOf(p, i);
  const { offer, local, edges, closes } = p.weigh;
  const costOf = (c: ChordOption): number => {
    let cost = 0;
    for (let k = i; k < end; k++) {
      const at = offer[k].findIndex((o) => o.text === c.text && o.roman === c.roman);
      // The chord is not on offer after a key change in the middle: no use here.
      if (at < 0) return Infinity;
      cost += local[k][at];
    }
    if (i > 0) cost += stepCost(p.picked[i - 1], p.slots[i - 1], c, p.slots[i], edges[i], closes[i], false, p.options);
    if (end < p.slots.length) cost += stepCost(c, p.slots[end - 1], p.picked[end], p.slots[end], edges[end], closes[end], false, p.options);
    return cost;
  };
  const now = p.picked[i];
  const seen = new Set([now.text]);
  const rest = offer[i]
    .map((c, k) => ({ c, k, cost: costOf(c) }))
    .filter((x) => Number.isFinite(x.cost))
    .sort((a, b) => a.cost - b.cost || a.k - b.k)
    .map((x) => x.c)
    .filter((c) => !seen.has(c.text) && seen.add(c.text));
  return [now, ...rest.slice(0, count)];
}

/** Put another chord in at slot `i`, up to where the chord there changed before. */
export function swapChord(p: Proposal, i: number, chord: ChordOption): Proposal {
  const end = spanOf(p, i);
  return { ...p, picked: p.picked.map((c, k) => (k >= i && k < end ? chord : c)) };
}

/** A chord and where it starts and ends. */
export interface PlacedChord {
  start: number;
  end: number;
  text: string;
}

/** The progression as chord changes: a chord that carries on is listed once. */
export function chordChanges(p: Proposal): PlacedChord[] {
  const out: PlacedChord[] = [];
  p.slots.forEach((slot, i) => {
    const text = p.picked[i].text;
    const last = out[out.length - 1];
    // The chord of an upbeat that carries on belongs at the first full bar.
    if (last && last.text === text) {
      last.end = slot.end;
      if (i === 1 && p.slots[0].pickup && !slot.pickup) last.start = slot.start;
    } else out.push({ start: slot.start, end: slot.end, text });
  });
  return out;
}

// --- Writing chord symbols ---------------------------------------------------------------------------------

/** Visit the notes and rests of the melody's staff that start in the passage. */
function staffEvents(score: Score, melody: Melody, visit: (at: { bar: number; voice: VoiceNo; index: number; start: number; event: NoteEvent }) => void): void {
  const part = score.parts.find((p) => p.id === melody.partId);
  if (!part) return;
  let barStart = absTick(score, melody.range.fromBar, 0);
  for (let bar = melody.range.fromBar; bar <= melody.range.toBar; bar++) {
    const cap = capacityAt(score, bar);
    for (const { voice, events } of voicesOf(part.measures[bar])) {
      let start = barStart;
      events.forEach((event, index) => {
        if (start >= melody.start && start < melody.end) visit({ bar, voice, index, start, event });
        start += eventTicks(event, cap);
      });
    }
    barStart += cap;
  }
}

/** How many chord symbols the melody's staff has in the passage. */
export function symbolsInPassage(score: Score, melody: Melody): number {
  let count = 0;
  staffEvents(score, melody, ({ event }) => {
    if (event.chordSymbol) count += 1;
  });
  return count;
}

/**
 * The chord symbols to stand over the bar repeat signs of the melody's staff. A sign plays the chords
 * of the bar it repeats unless it has its own, so it gets them where that would sound another
 * chord. They start with the one sounding as the bar begins, as they replace all of the source's.
 */
function signChords(src: Score, partIdx: number, melody: Melody, chords: PlacedChord[]): Map<number, { chords: BarChord[]; changed: boolean }> {
  const out = new Map<number, { chords: BarChord[]; changed: boolean }>();
  const part = src.parts[partIdx];
  if (!part.measures.some((m) => m.barRepeat)) return out;
  const { fromBar, toBar } = melody.range;
  /** The chords sounding in bar `m`, by place in the bar, and whether the first one is written at its start. */
  const heard = (m: number) => {
    const start = absTick(src, m, 0);
    const end = start + capacityAt(src, m);
    return chords.filter((c) => c.end > start && c.start < end).map((c) => ({ tick: Math.max(0, c.start - start), text: c.text }));
  };
  const startsWithChord = (m: number) => out.get(m)?.chords.some((c) => c.tick === 0) || chords.some((c) => c.start === absTick(src, m, 0));
  for (let m = fromBar; m <= toBar; m++) {
    const sign = signAt(part, m);
    // A passage that begins or ends inside the bar leaves the sign's own chords alone.
    if (!sign || absTick(src, m, 0) < melody.start || absTick(src, m, 0) + capacityAt(src, m) > melody.end) continue;
    const now = heard(m);
    const from = m - sign.span;
    const same = from >= fromBar && startsWithChord(from) && JSON.stringify(heard(from)) === JSON.stringify(now);
    const over = same ? [] : now;
    const was: BarChord[] = [];
    let tick = 0;
    for (const ev of part.measures[m].events) {
      if (ev.chordSymbol) was.push({ tick, text: ev.chordSymbol });
      tick += eventTicks(ev, capacityAt(src, m));
    }
    out.set(m, { chords: over, changed: JSON.stringify(was) !== JSON.stringify(over) });
  }
  return out;
}

/** Write chords as symbols over the melody, in place of the symbols its staff had in the passage. Null when nothing changes. */
export function writeChordSymbols(src: Score, melody: Melody, chords: PlacedChord[]): Score | null {
  const partIdx = src.parts.findIndex((p) => p.id === melody.partId);
  if (partIdx < 0) return null;
  const wanted = new Map(chords.map((c) => [c.start, c.text]));
  const changes: { bar: number; voice: VoiceNo; index: number; text: string | undefined }[] = [];
  // The melody's own voice first, so a symbol goes there when two voices start together.
  const found: Parameters<Parameters<typeof staffEvents>[2]>[0][] = [];
  staffEvents(src, melody, (at) => found.push(at));
  const signs = signChords(src, partIdx, melody, chords);
  found.sort((a, b) => Number(b.voice === melody.voice) - Number(a.voice === melody.voice) || a.start - b.start);
  for (const { bar, voice, index, start, event } of found) {
    if (signs.has(bar)) continue;
    const text = wanted.get(start);
    if (text) wanted.delete(start);
    if (event.chordSymbol !== text) changes.push({ bar, voice, index, text });
  }
  if (!changes.length && ![...signs.values()].some((s) => s.changed)) return null;
  const score = fork(src);
  for (const [bar, { chords: over, changed }] of signs) if (changed) ownPart(score, partIdx).measures[bar] = chordsOverSign(src, bar, src.parts[partIdx].measures[bar], over);
  for (const { bar, voice, index, text } of changes) {
    const event = lane(ownMeasure(score, partIdx, bar), voice)[index];
    if (text) event.chordSymbol = text;
    else {
      delete event.chordSymbol;
      // The symbol's hand offset goes with it.
      if (event.offsets?.chord) {
        delete event.offsets.chord;
        if (!Object.keys(event.offsets).length) delete event.offsets;
      }
    }
  }
  return score;
}

/** The name of the key a passage is read in: "D major", "B minor". */
export function keyNameOf(fifths: number, minor: boolean): string {
  const tonic = tonicOf(fifths, minor);
  const sign = tonic.alter > 0 ? '♯' : tonic.alter < 0 ? '♭' : '';
  return `${tonic.step}${sign} ${minor ? 'minor' : 'major'}`;
}


// --- Listening before applying ---------------------------------------------------------------------------------

/**
 * A copy of the score to listen to: only the staves given, up to the end of the passage, straight
 * through (no repeats, endings or jumps), with the chord symbols played as block chords if asked.
 */
export function listeningScore(score: Score, melody: Melody, partIds: string[], chords: boolean): Score {
  const bars = melody.range.toBar + 1;
  return {
    ...score,
    parts: score.parts.filter((p) => partIds.includes(p.id)).map((p) => ({ ...p, muted: false, measures: p.measures.slice(0, bars) })),
    bars: score.bars.slice(0, bars).map(({ repeatStart: _start, repeatEnd: _end, repeatTimes: _times, ending: _ending, marker: _marker, markers: _markers, ...bar }) => bar),
    chordPlay: chords ? { style: 'block', instrument: 'piano', bass: true } : { style: 'off' },
  };
}

/** The notes of a chord symbol, spaced plainly around middle C, to hear it on its own. Empty for N.C. */
export function chordNotes(text: string, key: number): Pitch[] {
  const h = harmonyOf(text);
  if (!h) return [];
  const { third, fifth, seventh } = h.tones;
  const upper = [0, third, fifth, seventh].filter((n): n is number => n !== null);
  return [40 + mod(h.bass - 40, 12), ...upper.map((n) => 55 + mod(h.root + n - 55, 12))].map((n) => spellMidi(n, key));
}
