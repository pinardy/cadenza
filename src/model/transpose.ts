/**
 * Transposing by an interval, with correct spelling: a major second up from F♯ is G♯, a minor
 * second up from F♯ is G (not F𝄪). Transposing the whole score also changes its key signatures,
 * choosing the simpler of two enharmonic keys (D♭ major rather than C♯ major).
 */
import { isPercussion } from './percussion';
import { parseChord } from './chords';
import { diatonic, midi, spellMidi } from './pitch';
import { type Range, coversScore, rangeEvents, rangeNotes, wholeRange } from './range';
import { clone, keyAt } from './score';
import type { Pitch, Score, Step } from './types';

export interface Interval {
  name: string;
  /** Letter names moved: a third moves two letters (C to E). */
  steps: number;
  semitones: number;
}

export const INTERVALS: Interval[] = [
  { name: 'Minor second', steps: 1, semitones: 1 },
  { name: 'Major second', steps: 1, semitones: 2 },
  { name: 'Minor third', steps: 2, semitones: 3 },
  { name: 'Major third', steps: 2, semitones: 4 },
  { name: 'Perfect fourth', steps: 3, semitones: 5 },
  { name: 'Augmented fourth', steps: 3, semitones: 6 },
  { name: 'Diminished fifth', steps: 4, semitones: 6 },
  { name: 'Perfect fifth', steps: 4, semitones: 7 },
  { name: 'Minor sixth', steps: 5, semitones: 8 },
  { name: 'Major sixth', steps: 5, semitones: 9 },
  { name: 'Minor seventh', steps: 6, semitones: 10 },
  { name: 'Major seventh', steps: 6, semitones: 11 },
  { name: 'Octave', steps: 7, semitones: 12 },
];

const STEPS: readonly Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
/** Each natural note's place on the circle of fifths, counted from C. */
const FIFTHS: Record<Step, number> = { F: -1, C: 0, G: 1, D: 2, A: 3, E: 4, B: 5 };
const TONICS: Step[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];

/** Move a pitch by letter names and semitones; the accidental is whatever makes the sound right. */
export function shiftPitch(p: Pitch, steps: number, semitones: number): Pitch {
  const d = diatonic(p) + steps;
  const step = STEPS[((d % 7) + 7) % 7];
  const octave = Math.floor(d / 7);
  const q: Pitch = { step, alter: midi(p) + semitones - midi({ step, alter: 0, octave }), octave };
  // Courtesy accidentals: a forced accidental stays forced at written pitch and when transposed.
  if (p.courtesy) q.courtesy = p.courtesy;
  return q;
}

/** Transpose one pitch by an interval, up or down. Past a double sharp or flat it is respelled. */
export function transposePitch(p: Pitch, interval: Interval, up: boolean, key = 0): Pitch {
  const sign = up ? 1 : -1;
  const q = shiftPitch(p, sign * interval.steps, sign * interval.semitones);
  return Math.abs(q.alter) <= 2 ? q : spellMidi(midi(q), key);
}

/** The major key of a tonic, on the circle of fifths (may run past ±7 before it is simplified). */
export function fifthsOf(step: Step, alter: number): number {
  return FIFTHS[step] + 7 * alter;
}

/** The tonic of a major key. */
export function tonicOf(fifths: number): Pitch {
  const i = ((fifths + 1) % 7 + 7) % 7;
  return { step: TONICS[i], alter: Math.floor((fifths + 1) / 7), octave: 4 };
}

/**
 * The key a key signature moves to. `respell` is 1 when the new key was swapped for its flat
 * enharmonic (C♯ → D♭), so notes move one letter up with the same sound; -1 for the sharp one.
 */
export function transposeKey(fifths: number, interval: Interval, up: boolean): { key: number; respell: number } {
  const t = shiftPitch(tonicOf(fifths), (up ? 1 : -1) * interval.steps, (up ? 1 : -1) * interval.semitones);
  const raw = fifthsOf(t.step, t.alter);
  let key = raw;
  const other = raw - 12 * Math.sign(raw);
  if (Math.abs(raw) > 6 && Math.abs(other) < Math.abs(raw)) key = other;
  return { key, respell: (raw - key) / 12 };
}

const ACC_TEXT: Record<number, string> = { [-2]: 'bb', [-1]: 'b', 0: '', 1: '#', 2: '##' };

/** A chord symbol moved by the interval: root and bass are respelled, the rest is kept as typed. */
export function transposeChordSymbol(text: string, interval: Interval, up: boolean, respell = 0): string {
  const chord = parseChord(text);
  if (!chord) return text;
  const move = (step: Step, alter: number) => {
    let p = transposePitch({ step, alter, octave: 4 }, interval, up);
    if (respell) p = shiftPitch(p, respell, 0);
    if (Math.abs(p.alter) > 2) p = spellMidi(midi(p), 0);
    return `${p.step}${ACC_TEXT[p.alter] ?? ''}`;
  };
  const bass = chord.bass ? `/${move(chord.bass.step, chord.bass.alter)}` : '';
  return `${move(chord.root, chord.alter)}${chord.quality}${bass}`;
}

/**
 * Transpose the notes, grace notes and chord symbols of a range (or of the whole score when the
 * range is null). When the range is the whole score, key signatures change too. Returns null when a
 * note would leave the usable octaves.
 */
export function transposeScore(src: Score, range: Range | null, interval: Interval, up: boolean): Score | null {
  const r = range ?? wholeRange(src);
  const whole = coversScore(src, r);
  const score = clone(src);
  // Per bar: the key it ends up in, and how its notes are respelled to suit it.
  const keys = src.bars.map((_, m) => (whole ? transposeKey(keyAt(src, m), interval, up) : { key: keyAt(src, m), respell: 0 }));
  if (whole) score.bars.forEach((bar, m) => bar.key !== undefined && (bar.key = keys[m].key));
  let ok = true;
  const move = (p: Pitch, m: number): Pitch => {
    let q = transposePitch(p, interval, up, keys[m].key);
    if (keys[m].respell) q = shiftPitch(q, keys[m].respell, 0);
    if (Math.abs(q.alter) > 2) q = spellMidi(midi(q), keys[m].key);
    if (q.octave < 0 || q.octave > 8) ok = false;
    return q;
  };
  for (const { event, measureIdx: m, partIdx } of rangeNotes(score, r)) {
    // Percussion: unpitched staves stay as they are.
    if (isPercussion(score.parts[partIdx].instrument)) continue;
    event.pitches = event.pitches.map((p) => move(p, m));
    for (const g of event.graces ?? []) g.pitches = g.pitches.map((p) => move(p, m));
  }
  // Chord symbols can sit on rests too.
  for (const { event, measureIdx: m } of rangeEvents(score, r)) {
    if (event.chordSymbol) event.chordSymbol = transposeChordSymbol(event.chordSymbol, interval, up, keys[m].respell);
  }
  return ok ? score : null;
}
