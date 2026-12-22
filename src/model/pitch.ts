import type { Clef, Pitch, Step } from './types';

const STEPS: readonly Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const SEMITONES: Record<Step, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const SHARP_ORDER: readonly Step[] = ['F', 'C', 'G', 'D', 'A', 'E', 'B'];
const FLAT_ORDER: readonly Step[] = ['B', 'E', 'A', 'D', 'G', 'C', 'F'];

/** Major key names by fifths, index = fifths + 7. */
const KEY_NAMES = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'] as const;
const MINOR_NAMES = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'] as const;

export function keyName(fifths: number): string {
  return KEY_NAMES[clampKey(fifths) + 7];
}

export function keyLabel(fifths: number): string {
  const k = clampKey(fifths);
  const pretty = (s: string) => s.replace('#', '♯').replace('b', '♭');
  const count = k === 0 ? 'no sharps or flats' : `${Math.abs(k)} ${k > 0 ? 'sharp' : 'flat'}${Math.abs(k) > 1 ? 's' : ''}`;
  return `${pretty(KEY_NAMES[k + 7])} major / ${pretty(MINOR_NAMES[k + 7])} minor (${count})`;
}

export function clampKey(fifths: number): number {
  return Math.max(-7, Math.min(7, Math.round(fifths)));
}

/** The alteration a step gets from the key signature alone. */
export function keyAlter(step: Step, fifths: number): number {
  if (fifths > 0) return SHARP_ORDER.slice(0, fifths).includes(step) ? 1 : 0;
  if (fifths < 0) return FLAT_ORDER.slice(0, -fifths).includes(step) ? -1 : 0;
  return 0;
}

/** The MIDI number of a pitch. Quarter-tones end in .5 (a half sharp C4 is 60.5). */
export function midi(p: Pitch): number {
  return (p.octave + 1) * 12 + SEMITONES[p.step] + p.alter;
}

/** Position on an endless ladder of note names: C0 = 0, D0 = 1, ... C1 = 7. */
export function diatonic(p: Pitch): number {
  return p.octave * 7 + STEPS.indexOf(p.step);
}

export function fromDiatonic(index: number, fifths: number): Pitch {
  const step = STEPS[((index % 7) + 7) % 7];
  return { step, alter: keyAlter(step, fifths), octave: Math.floor(index / 7) };
}

/**
 * Spell a quarter-tone (a MIDI number ending in .5) as the half sharp or half flat of a natural note:
 * one of its neighbours always is one. Between E and F, and B and C, both are, and `dir` decides
 * (up: E half sharp; down: F half flat).
 */
export function spellQuarter(note: number, dir: number): Pitch {
  const below = Math.floor(note);
  const pitchAt = (n: number, alter: number): Pitch | null => {
    const step = STEPS.find((s) => SEMITONES[s] === ((n % 12) + 12) % 12);
    return step ? { step, alter, octave: Math.floor(n / 12) - 1 } : null;
  };
  const sharp = pitchAt(below, 0.5);
  const flat = pitchAt(below + 1, -0.5);
  return (dir < 0 ? (flat ?? sharp) : (sharp ?? flat)) as Pitch;
}

/** Spell a MIDI note the way the key signature would. */
export function spellMidi(note: number, fifths: number): Pitch {
  if (!Number.isInteger(note)) return spellQuarter(note, fifths < 0 ? -1 : 1);
  const pc = ((note % 12) + 12) % 12;
  const octaveOf = (step: Step, alter: number) => Math.floor((note - alter - SEMITONES[step]) / 12) - 1;
  for (const step of STEPS) {
    const alter = keyAlter(step, fifths);
    if ((((SEMITONES[step] + alter) % 12) + 12) % 12 === pc) return { step, alter, octave: octaveOf(step, alter) };
  }
  const alter = fifths < 0 ? -1 : 1;
  for (const step of STEPS) {
    if ((((SEMITONES[step] + alter) % 12) + 12) % 12 === pc) return { step, alter, octave: octaveOf(step, alter) };
  }
  return { step: 'C', alter: 0, octave: 4 };
}

export function samePitch(a: Pitch, b: Pitch): boolean {
  return a.step === b.step && a.alter === b.alter && a.octave === b.octave;
}

export function sortPitches(pitches: Pitch[]): Pitch[] {
  return [...pitches].sort((a, b) => diatonic(a) - diatonic(b) || a.alter - b.alter);
}

const ACCIDENTAL_TEXT: Record<string, string> = { '-2': 'bb', '-1': 'b', '0': '', '1': '#', '2': '##' };

/** VexFlow key string, e.g. "f#/4". Quarter-tones give the plain letter: the engraver adds their signs itself. */
export function vexKey(p: Pitch): string {
  return `${p.step.toLowerCase()}${ACCIDENTAL_TEXT[String(p.alter)] ?? ''}/${p.octave}`;
}

const ALTER_SIGNS: Record<string, string> = { '-2': '𝄫', '-1.5': '♭½', '-1': '♭', '-0.5': '½♭', '0': '', '0.5': '½♯', '1': '♯', '1.5': '♯½', '2': '𝄪' };

/**
 * An alteration as a sign in text. Quarter-tones read as they are said ("½♯" half sharp, "♯½" sharp
 * and a half): their own signs are in the music fonts only.
 */
export function alterSign(alter: number): string {
  return ALTER_SIGNS[String(alter)] ?? '';
}

export function pitchLabel(p: Pitch): string {
  return `${p.step}${alterSign(p.alter)}${p.octave}`;
}

/** Diatonic position of the bottom staff line for each clef. */
export const CLEF_BOTTOM_LINE: Record<Clef, number> = {
  treble: diatonic({ step: 'E', alter: 0, octave: 4 }),
  treble8vb: diatonic({ step: 'E', alter: 0, octave: 3 }),
  bass: diatonic({ step: 'G', alter: 0, octave: 2 }),
  alto: diatonic({ step: 'F', alter: 0, octave: 3 }),
  tenor: diatonic({ step: 'D', alter: 0, octave: 3 }),
  // Percussion: places on the staff are read as in the treble clef (bass drum F4, snare C5).
  percussion: diatonic({ step: 'E', alter: 0, octave: 4 }),
};

/** The middle line of the staff: where a part starts when nothing has been written yet. */
export function clefCentre(clef: Clef): Pitch {
  return fromDiatonic(CLEF_BOTTOM_LINE[clef] + 4, 0);
}

/** The octave of `step` that lands closest to `near` (Sibelius-style letter entry). */
export function nearestStep(step: Step, near: Pitch, fifths: number): Pitch {
  const target = diatonic(near);
  const stepIdx = STEPS.indexOf(step);
  let best = near.octave * 7 + stepIdx;
  for (const candidate of [best - 7, best + 7]) {
    if (Math.abs(candidate - target) < Math.abs(best - target)) best = candidate;
  }
  return fromDiatonic(best, fifths);
}
