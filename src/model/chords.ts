/**
 * Chord symbols (C, Am7, F#m7b5, Bb/D). They are stored as typed; this reads them for display and
 * for MusicXML. Anything that does not read as a chord is still kept and shown as typed.
 */
import type { Step } from './types';

export interface ChordName {
  root: Step;
  alter: number;
  /** Everything after the root: m7, sus4, 7b9 ... as typed, with plain b and #. */
  quality: string;
  bass?: { step: Step; alter: number };
}

const ACCIDENTALS: Record<string, number> = { '': 0, '#': 1, '♯': 1, b: -1, '♭': -1, '##': 2, bb: -2 };

/** The words and figures a chord's quality may use. Anything else makes the text "not a chord". */
const QUALITY = /^(?:maj|ma|min|mi|dim|aug|sus|add|alt|omit|no|\/9|[mMΔ°oø+\-#♯b♭()\s,^]|\d)*$/;

export function parseChord(text: string): ChordName | null {
  // "6/9" is part of the quality; any other slash brings in the bass note.
  const match = /^([A-G])(##|bb|[#♯b♭]?)((?:[^/]|\/(?=9))*?)(?:\/([A-G])([#♯b♭]?))?$/.exec(text.trim());
  if (!match) return null;
  const [, root, acc, rawQuality, bass, bassAcc] = match;
  const quality = rawQuality.replace(/♭/g, 'b').replace(/♯/g, '#');
  if (!QUALITY.test(quality)) return null;
  return {
    root: root as Step,
    alter: ACCIDENTALS[acc] ?? 0,
    quality,
    ...(bass ? { bass: { step: bass as Step, alter: ACCIDENTALS[bassAcc] ?? 0 } } : {}),
  };
}

const ALTER_SIGNS: Record<number, string> = { [-2]: '𝄫', [-1]: '♭', 0: '', 1: '♯', 2: '𝄪' };

/** How a chord symbol is printed: root and bass with real accidentals, the quality set smaller and raised. */
export interface ChordDisplay {
  root: string;
  quality: string;
  bass: string;
}

export function displayQuality(quality: string): string {
  return quality
    .replace(/^(dim|o)(?=\d|$)/, '°')
    .replace(/b(?=\d)/g, '♭')
    .replace(/#(?=\d)/g, '♯');
}

export function chordDisplay(text: string): ChordDisplay | null {
  const chord = parseChord(text);
  if (!chord) return null;
  return {
    root: chord.root + ALTER_SIGNS[chord.alter],
    quality: displayQuality(chord.quality),
    bass: chord.bass ? `/${chord.bass.step}${ALTER_SIGNS[chord.bass.alter]}` : '',
  };
}

// --- MusicXML <kind> -----------------------------------------------------------------------------

const KINDS: [RegExp, string][] = [
  [/^$/, 'major'],
  [/^(m|mi|min|-)$/, 'minor'],
  [/^(aug|\+)$/, 'augmented'],
  [/^(dim|°|o)$/, 'diminished'],
  [/^7$/, 'dominant'],
  [/^(maj7|ma7|M7|Δ7?|\^7?)$/, 'major-seventh'],
  [/^(m7|mi7|min7|-7)$/, 'minor-seventh'],
  [/^(dim7|°7|o7)$/, 'diminished-seventh'],
  [/^(aug7|\+7|7#5|7\+5)$/, 'augmented-seventh'],
  [/^(m7b5|ø7?|-7b5|min7b5|mi7b5)$/, 'half-diminished'],
  [/^(m\(?maj7\)?|mM7|min\(?maj7\)?|-\(?maj7\)?|mΔ7?)$/, 'major-minor'],
  [/^6$/, 'major-sixth'],
  [/^(m6|min6|mi6|-6)$/, 'minor-sixth'],
  [/^9$/, 'dominant-ninth'],
  [/^(maj9|M9|Δ9)$/, 'major-ninth'],
  [/^(m9|min9|mi9|-9)$/, 'minor-ninth'],
  [/^11$/, 'dominant-11th'],
  [/^(maj11|M11|Δ11)$/, 'major-11th'],
  [/^(m11|min11|mi11|-11)$/, 'minor-11th'],
  [/^13$/, 'dominant-13th'],
  [/^(maj13|M13|Δ13)$/, 'major-13th'],
  [/^(m13|min13|mi13|-13)$/, 'minor-13th'],
  [/^sus2$/, 'suspended-second'],
  [/^sus4?$/, 'suspended-fourth'],
  [/^5$/, 'power'],
];

/** The MusicXML kind closest to a typed quality. The exact text travels in the kind's text attribute. */
export function kindOf(quality: string): string {
  const q = quality.replace(/\s/g, '');
  const exact = KINDS.find(([re]) => re.test(q));
  if (exact) return exact[1];
  if (/^(maj|M|Δ)/.test(q)) return 'major-seventh';
  if (/^(m|min|mi|-)/.test(q)) return /^\D*7/.test(q) ? 'minor-seventh' : 'minor';
  if (/^(dim|°|o)/.test(q)) return 'diminished';
  if (/^(aug|\+)/.test(q)) return 'augmented';
  if (/^(7|9|11|13)/.test(q)) return 'dominant';
  if (/^sus/.test(q)) return 'suspended-fourth';
  return 'major';
}

/** A short quality for each MusicXML kind, used when a file gives no text of its own. */
const KIND_TEXT: Record<string, string> = {
  major: '',
  minor: 'm',
  augmented: '+',
  diminished: 'dim',
  dominant: '7',
  'major-seventh': 'maj7',
  'minor-seventh': 'm7',
  'diminished-seventh': 'dim7',
  'augmented-seventh': '+7',
  'half-diminished': 'm7b5',
  'major-minor': 'm(maj7)',
  'major-sixth': '6',
  'minor-sixth': 'm6',
  'dominant-ninth': '9',
  'major-ninth': 'maj9',
  'minor-ninth': 'm9',
  'dominant-11th': '11',
  'major-11th': 'maj11',
  'minor-11th': 'm11',
  'dominant-13th': '13',
  'major-13th': 'maj13',
  'minor-13th': 'm13',
  'suspended-second': 'sus2',
  'suspended-fourth': 'sus4',
  power: '5',
  pedal: 'ped',
};

export function kindText(kind: string): string {
  return KIND_TEXT[kind] ?? '';
}

export function stepText(step: string, alter: number): string {
  return step + (alter === 1 ? '#' : alter === -1 ? 'b' : alter === 2 ? '##' : alter === -2 ? 'bb' : '');
}

// --- Chord playback: what a chord symbol sounds -------------------------------------------------

/** "N.C." (no chord), and its usual spellings: playback is silent until the next chord symbol. */
export function isNoChord(text: string): boolean {
  return /^\(?\s*n\.?\s*c\.?\s*\)?$/i.test(text.trim());
}

/**
 * The notes of a chord, as semitones above its root, by role. Voicings take them in order of
 * importance: the third (or the suspended note) and seventh (or sixth) first, then the colour
 * tones, then the fifth and root, which a voicing may leave out.
 */
export interface ChordTones {
  /** 3 or 4; 2 or 5 when suspended; null with no third (a power chord, or "no3"). */
  third: number | null;
  /** 7, or 6 / 8 when flattened or sharpened; null when left out. */
  fifth: number | null;
  /** 9 (a sixth), 10, 11, or 9 for a diminished seventh; null for a triad. */
  seventh: number | null;
  /** Extensions and alterations above the octave: 13 (♭9), 14 (9), 15 (♯9), 17 (11), 18 (♯11), 20 (♭13), 21 (13). */
  colours: number[];
  /** The fifth is altered (♭5, ♯5, aug, dim): it is then as important as a colour tone. */
  alteredFifth: boolean;
}

const DEGREE: Record<string, number> = { '2': 14, '4': 17, '6': 21, '9': 14, '11': 17, '13': 21 };

/**
 * Read a chord's quality (m7, 7b9, maj9, 6/9, 13#11, sus4, add9, alt, dim7, ø, 5 ...) into its
 * tones. Null when the quality cannot be read.
 */
export function chordTones(quality: string): ChordTones | null {
  let q = quality.replace(/[\s(),]/g, '').replace(/♭/g, 'b').replace(/♯/g, '#');
  let third: number | null = 4;
  let fifth: number | null = 7;
  let seventh: number | null = null;
  let altered = false;
  let majSeven = false;
  /** Δ or ^ with no number is a major seventh chord; "maj" alone is a major triad. */
  let delta = false;
  let dim = false;
  const colours = new Set<number>();
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(q);
    if (m) q = q.slice(m[0].length);
    return m;
  };
  // A power chord.
  if (q === '5') return { third: null, fifth: 7, seventh: null, colours: [], alteredFifth: false };
  // The triad.
  let mark: RegExpExecArray | null;
  if ((mark = take(/^(maj|ma(?=\d)|M|Δ|\^)/))) {
    majSeven = true;
    delta = /[Δ^]/.test(mark[0]);
  } else if (take(/^(min|mi|m|-)(?!aj)/)) third = 3;
  else if (take(/^(dim|°|o(?!mit))/)) {
    third = 3;
    fifth = 6;
    dim = true;
    altered = true;
  } else if (take(/^ø/)) {
    third = 3;
    fifth = 6;
    seventh = 10;
    altered = true;
  } else if (take(/^(aug|\+)(?!\d)/) || take(/^(aug|\+)(?=7)/)) {
    fifth = 8;
    altered = true;
  }
  // A minor chord with a major seventh: m(maj7), mΔ.
  if (take(/^(maj|ma(?=\d)|M|Δ|\^)/)) majSeven = delta = true;
  const sevenOf = () => (majSeven ? 11 : dim ? 9 : 10);
  let guard = 0;
  while (q.length && guard++ < 40) {
    let m: RegExpExecArray | null;
    if ((m = take(/^(maj|ma(?=\d)|M|Δ|\^)/))) {
      majSeven = true;
      if (seventh !== null || /[Δ^]/.test(m[0])) seventh = 11;
    } else if (take(/^(6\/9|69)/)) {
      seventh = seventh ?? 9;
      colours.add(14);
    } else if ((m = take(/^sus(2|4)?/))) {
      third = m[1] === '2' ? 2 : 5;
    } else if ((m = take(/^add([b#]?)(\d+)/))) {
      const base = DEGREE[m[2]];
      if (base !== undefined) colours.add(base + (m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0));
    } else if ((m = take(/^(omit|no)(\d)/))) {
      if (m[2] === '3') third = null;
      if (m[2] === '5') fifth = null;
    } else if (take(/^alt/)) {
      seventh = 10;
      fifth = null;
      colours.add(13).add(15).add(20);
    } else if ((m = take(/^([b#+-])(\d+)/))) {
      const up = m[1] === '#' || m[1] === '+' ? 1 : -1;
      const n = m[2];
      if (n === '5') {
        fifth = 7 + up;
        altered = true;
      } else if (DEGREE[n] !== undefined) colours.add((n === '6' ? 21 : DEGREE[n]) + up);
    } else if ((m = take(/^(\d+)/))) {
      const n = Number(m[1]);
      if (n === 6) seventh = seventh ?? 9;
      else if (n === 7) seventh = sevenOf();
      else if (n === 9) {
        seventh = sevenOf();
        colours.add(14);
      } else if (n === 11) {
        seventh = sevenOf();
        colours.add(14).add(17);
        // A plain dominant eleventh leaves out the third, which clashes with the eleventh.
        if (third === 4 && !majSeven) third = null;
      } else if (n === 13) {
        seventh = sevenOf();
        colours.add(14).add(21);
      } else if (n === 2) colours.add(14);
      else if (n === 4) third = 5;
      else if (n === 5) {
        // "C5" handled above; elsewhere a bare 5 changes nothing.
      } else return null;
    } else q = q.slice(1);
  }
  // A triangle with no number (CΔ, CmΔ) is a major seventh chord.
  if (delta && seventh === null) seventh = 11;
  // An eleventh with a sharpened eleventh written replaces the natural one.
  if (colours.has(18)) colours.delete(17);
  if (colours.has(13) || colours.has(15)) colours.delete(14);
  if (colours.has(20)) colours.delete(21);
  // ♭13 or ♯5 in place of the fifth.
  if (colours.has(20) && fifth === 8) colours.delete(20);
  return { third, fifth, seventh, colours: [...colours].sort((a, b) => a - b), alteredFifth: altered };
}

const PITCH_CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** A pitch class (0 = C) for a step and alteration. */
export function pitchClass(step: Step, alter: number): number {
  return (((PITCH_CLASS[step] + alter) % 12) + 12) % 12;
}

/** A chord symbol read for playback: root and bass pitch classes and the tones above the root. */
export interface Harmony {
  root: number;
  /** The bass note's pitch class: the root, or a slash chord's bass. */
  bass: number;
  tones: ChordTones;
  text: string;
}

/** Read a chord symbol for playback; null for N.C. and for text that is not a chord. */
export function harmonyOf(text: string): Harmony | null {
  const chord = parseChord(text);
  if (!chord) return null;
  const tones = chordTones(chord.quality);
  if (!tones) return null;
  const root = pitchClass(chord.root, chord.alter);
  return { root, bass: chord.bass ? pitchClass(chord.bass.step, chord.bass.alter) : root, tones, text: text.trim() };
}
