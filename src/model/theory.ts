/**
 * Theory tools: figured bass, Roman numeral analysis, note names, a part-writing checker
 * (consecutive fifths and octaves, ranges) and respelling of accidentals.
 *
 * Figured bass and Roman numerals are stored as typed (NoteEvent.figuredBass, NoteEvent.roman);
 * this module reads them for display and MusicXML. Everything here is pure.
 */
import { playedPart } from './barRepeats';
import { BASE_TICKS, eventTicks } from './durations';
import type { EditResult } from './edit';
import { alterSign, keyAlter, midi, pitchLabel, samePitch, spellMidi } from './pitch';
import type { Range } from './range';
import { barCapacities, capacityAt, clone, isGroupEnd, isGroupStart, keyAt, lane, locate, timeAt } from './score';
import type { TheoryKind } from './text';
import type { Lyric, NoteEvent, Part, Pitch, Score, Selection, Step, VoiceNo } from './types';
import { hasVoice, VOICES } from './voices';
import { isPercussion } from './percussion';
import { isOssia } from './staves';

/**
 * Staves that harmony and part-writing are read from: not percussion staves (their notes are
 * drum sounds), not ossias (another way to play bars already counted). Cue notes are left out
 * where they are read too: they are another instrument's music, and silent.
 */
export function isHarmonyPart(part: Pick<Part, 'instrument' | 'ossiaOf'>): boolean {
  return !isPercussion(part.instrument) && !isOssia(part);
}

const STEPS: readonly Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const SEMITONES: Record<Step, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const mod = (n: number, m: number) => ((n % m) + m) % m;

// --- Figured bass ----------------------------------------------------------------------------------

/** An accidental or other sign beside a figure. */
export type FigureSign = 'sharp' | 'flat' | 'natural' | 'double-sharp' | 'flat-flat' | 'plus' | 'slash' | 'back-slash';

/** One figure of a stack: an optional sign before, a number (or none: a lone accidental means the 3rd), a sign after. */
export interface Figure {
  prefix?: FigureSign;
  number?: string;
  suffix?: FigureSign;
}

/**
 * Typed figures: "/" stacks figures top to bottom (6/4, 6/5/3), "-" moves on to the next stack
 * over the same bass note (4-3, 6/4-5/3), # b n before or after a figure are sharps, flats and
 * naturals, a trailing \ or + raises the figure (a slashed 6, 4+).
 */
export function parseFigures(text: string): Figure[][] {
  const clean = cleanFigures(text);
  if (!clean) return [];
  return clean.split('-').map((col) => col.split('/').map(parseFigure));
}

const PREFIX: Record<string, FigureSign> = { '#': 'sharp', '♯': 'sharp', b: 'flat', '♭': 'flat', n: 'natural', '♮': 'natural', x: 'double-sharp', '𝄪': 'double-sharp', '##': 'double-sharp', bb: 'flat-flat', '𝄫': 'flat-flat', '+': 'plus' };
const SUFFIX: Record<string, FigureSign> = { ...PREFIX, '\\': 'back-slash', '+': 'plus' };

function parseFigure(text: string): Figure {
  const m = /^(##|bb|[#♯b♭n♮x𝄪𝄫+]?)(\d{0,2})(##|bb|[#♯b♭n♮x𝄪𝄫+\\]?)$/u.exec(text);
  if (!m) return { number: text };
  const [, pre, num, suf] = m;
  const fig: Figure = {};
  if (pre) fig.prefix = PREFIX[pre];
  if (num) fig.number = num;
  if (suf) fig.suffix = SUFFIX[suf];
  // A lone sign is written as a prefix (it stands for the 3rd).
  if (!num && !pre && suf) return { prefix: SUFFIX[suf] };
  return fig;
}

/** Figured bass as typed, tidied: no spaces, at most 4 stacked figures and 3 stacks. */
export function cleanFigures(text: string): string {
  const t = text.trim().replace(/\s+/g, '').replace(/,/g, '/');
  if (!t) return '';
  return t
    .split('-')
    .filter(Boolean)
    .slice(0, 3)
    .map((col) => col.split('/').filter(Boolean).slice(0, 4).join('/'))
    .filter(Boolean)
    .join('-');
}

const SIGN_TEXT: Record<FigureSign, string> = { sharp: '♯', flat: '♭', natural: '♮', 'double-sharp': '𝄪', 'flat-flat': '𝄫', plus: '+', slash: '', 'back-slash': '' };

/** A figure as plain text (for screen readers and tests): "♯6", "6̸" for a slashed 6 is shown as "6\\". */
export function figureText(f: Figure): string {
  const suf = f.suffix === 'back-slash' || f.suffix === 'slash' ? '\\' : f.suffix ? SIGN_TEXT[f.suffix] : '';
  return `${f.prefix ? SIGN_TEXT[f.prefix] : ''}${f.number ?? ''}${suf}`;
}

/** True when the figure is drawn with a stroke through it (a raised 6). */
export const slashed = (f: Figure): boolean => f.suffix === 'back-slash' || f.suffix === 'slash';

// --- Roman numerals --------------------------------------------------------------------------------

export interface RomanParts {
  /** ♭ or ♯ before the numeral (♭VI, ♯iv). */
  accidental: string;
  /** The numeral or name: I, ii, vii, N, It, Fr, Ger, Cad. */
  numeral: string;
  /** °, ø or + after the numeral. */
  quality: string;
  /** Inversion figures, top to bottom: ['6','5'] for 6/5, ['7'] for 7, [] for a root position triad. */
  figures: string[];
  /** The key it is borrowed from (V7/V): read the same way. */
  of?: RomanParts;
}

const QUALITY_SIGNS: Record<string, string> = { o: '°', '°': '°', ø: 'ø', '0': 'ø', h: 'ø', '+': '+' };

/** Read a Roman numeral as typed: V7/V, ii6, viio7, viiø7, bVI, Cad64, N6, Ger+6. Null for other text. */
export function parseRoman(text: string): RomanParts | null {
  const t = text.trim().replace(/\s+/g, '');
  const slash = t.indexOf('/');
  const head = slash < 0 ? t : t.slice(0, slash);
  const m = /^(b|#|♭|♯)?(Cad|It|Fr|Ger|N|[IViv]{1,3})(o|°|ø|h|\+)?(\+)?(\d{0,3})$/.exec(head);
  if (!m) return null;
  const [, acc, numeral, quality, plus, digits] = m;
  if (/^[IViv]+$/.test(numeral) && !/^(i{1,3}|iv|v|vi{1,2}|I{1,3}|IV|V|VI{1,2})$/.test(numeral)) return null;
  const parts: RomanParts = {
    accidental: acc ? (acc === 'b' || acc === '♭' ? '♭' : '♯') : '',
    numeral,
    quality: (quality ? QUALITY_SIGNS[quality] : '') + (plus ? '+' : ''),
    figures: digits.split(''),
  };
  // "Ger+6": the + belongs with the figure, as it is printed.
  if (slash >= 0) {
    const of = parseRoman(t.slice(slash + 1));
    if (!of) return null;
    parts.of = of;
  }
  return parts;
}

/** A Roman numeral as plain text with real signs (for screen readers and tests): "vii°7", "V6/5/V" style is avoided: "V65/V". */
export function romanText(r: RomanParts): string {
  return `${r.accidental}${r.numeral}${r.quality}${r.figures.join('')}${r.of ? `/${romanText(r.of)}` : ''}`;
}

/** Roman numerals as typed, tidied: no spaces. */
export function cleanRoman(text: string): string {
  return text.trim().replace(/\s+/g, '');
}

// --- Suggest a Roman numeral for a chord ------------------------------------------------------------

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];
const UPPER = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

type Quality = 'M' | 'm' | 'd' | 'A' | 'M7' | 'D7' | 'm7' | 'h7' | 'd7' | 'mM7';
/** Chord shapes as semitones above the root (a 7th chord may leave out its 5th). */
const SHAPES: [Quality, number[]][] = [
  ['D7', [0, 4, 7, 10]],
  ['M7', [0, 4, 7, 11]],
  ['m7', [0, 3, 7, 10]],
  ['h7', [0, 3, 6, 10]],
  ['d7', [0, 3, 6, 9]],
  ['mM7', [0, 3, 7, 11]],
  ['M', [0, 4, 7]],
  ['m', [0, 3, 7]],
  ['d', [0, 3, 6]],
  ['A', [0, 4, 8]],
  ['D7', [0, 4, 10]],
  ['M7', [0, 4, 11]],
  ['m7', [0, 3, 10]],
];

const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));

/** The major key's tonic for a key signature, or the relative minor's. */
export function tonicOf(fifths: number, minor: boolean): { step: Step; alter: number } {
  // C major: 0 fifths. Each fifth up is 4 steps up.
  const majorIdx = mod(fifths * 4, 7);
  const step = STEPS[minor ? mod(majorIdx + 5, 7) : majorIdx];
  return { step, alter: keyAlter(step, fifths) };
}

interface Analysed {
  text: string;
  /** Lower is plainer: diatonic chords first, then secondary, then borrowed. */
  cost: number;
}

/**
 * A Roman numeral for the notes sounding together, in the key with `fifths` sharps (or flats),
 * read in the major key and in its relative minor; the plainer reading wins (major on a tie).
 * Null when the notes are not a chord it knows, or when one is a quarter-tone (numerals name
 * chords of semitones only).
 */
export function suggestRoman(pitches: Pitch[], fifths: number): string | null {
  if (pitches.length < 2 || pitches.some((p) => !Number.isInteger(p.alter))) return null;
  const major = analyse(pitches, fifths, false);
  const minor = analyse(pitches, fifths, true);
  if (!major && !minor) return null;
  if (!minor) return major!.text;
  if (!major) return minor.text;
  return minor.cost < major.cost ? minor.text : major.text;
}

function analyse(pitches: Pitch[], fifths: number, minor: boolean): Analysed | null {
  const tonic = tonicOf(fifths, minor);
  const tonicPc = mod(SEMITONES[tonic.step] + tonic.alter, 12);
  const sorted = [...pitches].sort((a, b) => midi(a) - midi(b));
  const bass = sorted[0];
  const pcs = [...new Set(sorted.map((p) => mod(midi(p), 12)))];
  const rel = pcs.map((pc) => mod(pc - tonicPc, 12));
  const bassRel = mod(midi(bass) - tonicPc, 12);
  const degreeOf = (p: Pitch) => mod(STEPS.indexOf(p.step) - STEPS.indexOf(tonic.step), 7);

  // Augmented sixths and the Neapolitan, by their sounds against the tonic.
  if (bassRel === 8) {
    if (sameSet(rel, [8, 0, 6])) return { text: 'It+6', cost: 3 };
    if (sameSet(rel, [8, 0, 2, 6])) return { text: 'Fr+6', cost: 3 };
    if (sameSet(rel, [8, 0, 3, 6])) return { text: 'Ger+6', cost: 3 };
  }
  if (sameSet(rel, [1, 5, 8]) && bassRel === 5) return { text: 'N6', cost: 3 };

  // Find the root: the note the chord stacks in 3rds from.
  for (const root of sorted) {
    const rootPc = mod(midi(root), 12);
    const intervals = pcs.map((pc) => mod(pc - rootPc, 12));
    const shape = SHAPES.find(([, s]) => sameSet(intervals, s));
    if (!shape) continue;
    const quality = shape[0];
    const seventh = quality.length > 1;
    const bassInterval = mod(midi(bass) - rootPc, 12);
    const inversion = bassInterval === 0 ? 0 : bassInterval === 3 || bassInterval === 4 ? 1 : bassInterval === 6 || bassInterval === 7 || bassInterval === 8 ? 2 : 3;
    const figures = seventh ? ['7', '65', '43', '42'][inversion] : ['', '6', '64', ''][inversion];
    const degree = degreeOf(root);
    const expected = (minor ? MINOR_SCALE : MAJOR_SCALE)[degree];
    const actual = mod(rootPc - tonicPc, 12);
    let diff = mod(actual - expected + 6, 12) - 6;
    // In minor the leading note (raised 7th) is part of the key.
    if (minor && degree === 6 && diff === 1) diff = 0;
    const accidental = diff < 0 ? '♭' : diff > 0 ? '♯' : '';
    const numeral = numeralFor(degree, quality);
    const text = `${accidental}${numeral}${figures}`;
    if (!diff && diatonic(degree, quality, minor)) return { text, cost: minor ? 0.5 : 0 };
    // Not in the key: try a secondary dominant or leading-note chord of a degree of the key.
    const secondary = secondaryOf(rootPc, quality, figures, tonicPc, minor);
    if (secondary) return { text: secondary, cost: 2 };
    return { text, cost: diff ? 4 : 1.5 };
  }
  return null;
}

function numeralFor(degree: number, quality: Quality): string {
  const upper = UPPER[degree];
  switch (quality) {
    case 'M':
    case 'M7':
    case 'D7':
      return upper;
    case 'A':
      return `${upper}+`;
    case 'm':
    case 'm7':
    case 'mM7':
      return upper.toLowerCase();
    case 'd':
    case 'd7':
      return `${upper.toLowerCase()}°`;
    case 'h7':
      return `${upper.toLowerCase()}ø`;
  }
}

/** Is this chord quality the one the key gives on this degree (major, or minor with a raised leading note)? */
function diatonic(degree: number, quality: Quality, minor: boolean): boolean {
  const major: Quality[][] = [['M', 'M7'], ['m', 'm7'], ['m', 'm7'], ['M', 'M7'], ['M', 'D7'], ['m', 'm7'], ['d', 'h7']];
  // Harmonic minor, with the natural minor's VII as well.
  const minorQ: Quality[][] = [['m', 'mM7'], ['d', 'h7'], ['M', 'M7', 'A'], ['m', 'm7'], ['M', 'D7'], ['M', 'M7'], ['d', 'd7', 'h7', 'M', 'D7']];
  return (minor ? minorQ : major)[degree].includes(quality);
}

/** "V7/V", "viio7/ii": the chord as the dominant (or leading-note chord) of another degree of the key. */
function secondaryOf(rootPc: number, quality: Quality, figures: string, tonicPc: number, minor: boolean): string | null {
  const targetName = (deg: number) => {
    const q: ('M' | 'm' | 'd')[] = minor ? ['m', 'd', 'M', 'm', 'M', 'M', 'M'] : ['M', 'm', 'm', 'M', 'M', 'm', 'd'];
    return q[deg] === 'M' ? UPPER[deg] : UPPER[deg].toLowerCase();
  };
  for (let deg = 1; deg < 7; deg++) {
    const target = (minor ? MINOR_SCALE : MAJOR_SCALE)[deg];
    // Only major and minor triads can be tonicised.
    if (minor ? deg === 1 : deg === 6) continue;
    const targetPc = mod(tonicPc + target, 12);
    if ((quality === 'M' || quality === 'D7') && mod(rootPc - targetPc, 12) === 7) return `V${figures}/${targetName(deg)}`;
    if ((quality === 'd' || quality === 'd7' || quality === 'h7') && mod(rootPc - targetPc, 12) === 11) {
      const sign = quality === 'h7' ? 'ø' : '°';
      return `vii${sign}${figures}/${targetName(deg)}`;
    }
  }
  return null;
}

/** Every pitch sounding at a moment (bar and tick), in the given staves (all when left out): notes that start then and notes still held. */
export function soundingAt(score: Score, measureIdx: number, tick: number, partIds?: string[]): Pitch[] {
  const out: Pitch[] = [];
  const cap = capacityAt(score, measureIdx);
  for (const part of score.parts) {
    if ((partIds && !partIds.includes(part.id)) || !isHarmonyPart(part)) continue;
    // A bar repeat sign sounds as the notes it plays.
    const measure = (part.measures[measureIdx]?.barRepeat ? playedPart(score, part) : part).measures[measureIdx];
    if (!measure) continue;
    for (const voice of VOICES) {
      if (!hasVoice(measure, voice)) continue;
      let t = 0;
      for (const ev of lane(measure, voice)) {
        const len = eventTicks(ev, cap);
        if (tick >= t && tick < t + len && !ev.cue) out.push(...ev.pitches);
        t += len;
      }
    }
  }
  return out;
}

// --- Setting figured bass and Roman numerals ----------------------------------------------------

export type { TheoryKind } from './text';

/** Set figured bass (notes only) or a Roman numeral (notes or rests) at an event; empty text removes it. */
export function setTheoryText(src: Score, sel: Selection, kind: TheoryKind, text: string): EditResult | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  if (kind === 'figured' && !loc.event.pitches.length) return null;
  const clean = kind === 'figured' ? cleanFigures(text) : cleanRoman(text);
  const score = clone(src);
  const ev = lane(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)[loc.eventIdx];
  const field = kind === 'figured' ? 'figuredBass' : 'roman';
  if ((ev[field] ?? '') === clean) return null;
  if (clean) ev[field] = clean;
  else delete ev[field];
  return { score, selection: sel };
}

// --- Note names ---------------------------------------------------------------------------------

/** A pitch's letter name with its accidental: "F♯", "B♭", "C". */
export function noteName(p: Pitch): string {
  return `${p.step}${alterSign(p.alter)}`;
}

/** Every note (with its place) of the passage, staff by staff and voice by voice, or of the whole score. */
function eachNote(
  score: Score,
  r: Range | null,
  visit: (ev: NoteEvent, at: { partIdx: number; measureIdx: number; voice: VoiceNo; tick: number; prev: NoteEvent | undefined }) => void,
  opts: { cues?: boolean; ossias?: boolean } = {},
): void {
  score.parts.forEach((part, partIdx) => {
    if (r && !r.partIds.includes(part.id)) return;
    // Percussion notes are drum sounds, not pitches.
    if (isPercussion(part.instrument) || (!opts.ossias && isOssia(part))) return;
    for (const voice of VOICES) {
      if (r?.voice && r.voice !== voice) continue;
      let prev: NoteEvent | undefined;
      for (let m = 0; m < part.measures.length; m++) {
        const measure = part.measures[m];
        if (!hasVoice(measure, voice)) {
          prev = undefined;
          continue;
        }
        const cap = capacityAt(score, m);
        let tick = 0;
        for (const ev of lane(measure, voice)) {
          const inside = !r || ((m > r.fromBar || (m === r.fromBar && tick >= r.fromTick)) && (m < r.toBar || (m === r.toBar && tick < r.toTick)));
          if (inside && ev.pitches.length && (opts.cues || !ev.cue)) visit(ev, { partIdx, measureIdx: m, voice, tick, prev });
          prev = ev;
          tick += eventTicks(ev, cap);
        }
      }
    }
  });
}

const VERSES = ['lyric', 'lyric2', 'lyric3', 'lyric4', 'lyric5'] as const;

/**
 * Note names as lyrics under every note of the passage (the whole score when there is none), in
 * the first verse that is free on all of them. `nameOf` gives the name to write (the written
 * pitch for a transposing instrument); a chord gets the name of its top note. Notes tied from the
 * one before are skipped. Null when nothing changed or every verse is taken.
 */
export function noteNamesAsLyrics(src: Score, r: Range | null, nameOf: (p: Pitch, partIdx: number, measureIdx: number) => string = (p) => noteName(p)): { score: Score; verse: number } | null {
  const score = clone(src);
  const targets: { ev: NoteEvent; name: string }[] = [];
  eachNote(score, r, (ev, at) => {
    const held = !!at.prev?.tie && at.prev.pitches.some((p) => ev.pitches.some((q) => samePitch(p, q)));
    if (held) return;
    const top = [...ev.pitches].sort((a, b) => midi(b) - midi(a))[0];
    targets.push({ ev, name: nameOf(top, at.partIdx, at.measureIdx) });
  });
  if (!targets.length) return null;
  const verse = VERSES.findIndex((k) => targets.every((t) => !t.ev[k] || NAME_LIKE.test(t.ev[k]!.text)));
  if (verse < 0) return null;
  const key = VERSES[verse];
  let changed = false;
  for (const t of targets) {
    if (t.ev[key]?.text === t.name) continue;
    t.ev[key] = { text: t.name } satisfies Lyric;
    changed = true;
  }
  return changed ? { score, verse: verse + 1 } : null;
}

/** Lyrics that are note names already (written by an earlier run): they may be written over. */
const NAME_LIKE = /^[A-G](?:[♯♭]½?|½[♯♭]|𝄪|𝄫)?$/u;

// --- Ranges -------------------------------------------------------------------------------------

/**
 * The usual sounding range of each instrument (MIDI note numbers, lowest and highest). Notes
 * outside it are flagged by the checker. Voices are given a choral range.
 */
export const INSTRUMENT_RANGES: Record<string, [number, number]> = {
  violin: [55, 103],
  viola: [48, 88],
  cello: [36, 81],
  'double-bass': [28, 67],
  piccolo: [74, 108],
  flute: [60, 96],
  oboe: [58, 91],
  'cor-anglais': [52, 84],
  clarinet: [50, 91],
  'clarinet-a': [49, 90],
  'bass-clarinet': [38, 77],
  bassoon: [34, 75],
  'alto-sax': [49, 80],
  'tenor-sax': [44, 76],
  'baritone-sax': [36, 69],
  horn: [35, 77],
  'trumpet-bb': [52, 82],
  trumpet: [54, 84],
  trombone: [40, 72],
  piano: [21, 108],
  guitar: [40, 83],
  glockenspiel: [79, 108],
  soprano: [60, 81],
  'alto-voice': [53, 74],
  'tenor-voice': [48, 69],
  'bass-voice': [40, 64],
  // --- More instruments ---
  'bass-guitar': [28, 67],
  timpani: [36, 60],
  'string-section': [28, 103],
  harp: [23, 104],
  'alto-flute': [55, 91],
  recorder: [72, 98],
  contrabassoon: [22, 53],
  'soprano-sax': [56, 87],
  harmonica: [60, 96],
  cornet: [52, 82],
  flugelhorn: [52, 79],
  'bass-trombone': [28, 67],
  euphonium: [34, 70],
  tuba: [26, 65],
  organ: [36, 96],
  harpsichord: [29, 89],
  'electric-piano': [28, 100],
  celesta: [60, 108],
  accordion: [41, 93],
  'steel-guitar': [40, 83],
  'electric-guitar': [40, 88],
  'jazz-guitar': [40, 86],
  'distortion-guitar': [40, 88],
  ukulele: [60, 81],
  'upright-bass': [28, 67],
  'mezzo-soprano': [57, 79],
  'baritone-voice': [45, 67],
  choir: [40, 81],
  xylophone: [65, 108],
  vibraphone: [53, 89],
  marimba: [36, 96],
  'synth-pad': [24, 108],
  'synth-lead': [36, 96],
};

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
/** A MIDI note as a name with its octave: "A7". */
export function midiName(n: number): string {
  if (!Number.isInteger(n)) return pitchLabel(spellMidi(n, 0));
  return `${NAMES[mod(n, 12)]}${Math.floor(n / 12) - 1}`;
}

// --- Part-writing checker -------------------------------------------------------------------------

export type IssueKind = 'fifths' | 'octaves' | 'hidden-fifths' | 'hidden-octaves' | 'range';

export interface CheckOptions {
  /** Consecutive (parallel) fifths. */
  fifths: boolean;
  /** Consecutive octaves and unisons. */
  octaves: boolean;
  /** Hidden (direct) fifths and octaves between the outer voices, the upper voice leaping. */
  hidden: boolean;
  /** Notes outside the instrument's usual range. */
  ranges: boolean;
}

export const DEFAULT_CHECKS: CheckOptions = { fifths: true, octaves: true, hidden: false, ranges: true };

export interface CheckIssue {
  kind: IssueKind;
  /** Where the fault lands (the second chord), for sorting and "Bar 3". */
  measureIdx: number;
  tick: number;
  /** The notes involved: the two of the first chord, then the two of the second (one for a range). */
  notes: Selection[];
  /** What to show in the list, plain English. */
  text: string;
}

export const ISSUE_TITLES: Record<IssueKind, string> = {
  fifths: 'Consecutive fifths',
  octaves: 'Consecutive octaves',
  'hidden-fifths': 'Hidden fifths',
  'hidden-octaves': 'Hidden octaves',
  range: 'Out of range',
};

interface LineNote {
  midi: number;
  eventId: string;
  partId: string;
  /** Which note of the chord (index into pitches), to tell two lines on one note apart. */
  idx: number;
}

interface Line {
  id: string;
  label: string;
  partIdx: number;
  /** Notes by start, in absolute ticks; each holds until `end`. */
  notes: { start: number; end: number; note: LineNote }[];
}

function staffLabel(score: Score, partIdx: number): string {
  const parts = score.parts;
  const part = parts[partIdx];
  if (isGroupStart(parts, partIdx)) return `${part.name} (upper staff)`;
  if (isGroupEnd(parts, partIdx) && partIdx > 0 && parts[partIdx - 1].group === part.group) return `${part.name} (lower staff)`;
  return part.name;
}

/**
 * The lines of music to compare: each voice of each staff, split into its chord notes. The top
 * note of a chord, the next one down and so on are lines of their own, and the lowest note is
 * always the voice's bottom line, so the bass of a staff of chords stays one line.
 */
function linesOf(score: Score, partIds: string[]): Line[] {
  const lines = new Map<string, Line>();
  let base = 0;
  const starts: number[] = [];
  const caps = barCapacities(score);
  for (let m = 0; m < score.bars.length; m++) {
    starts.push(base);
    base += caps[m];
  }
  score.parts.forEach((part, partIdx) => {
    if (!partIds.includes(part.id) || !isHarmonyPart(part)) return;
    for (const voice of VOICES) {
      for (let m = 0; m < part.measures.length && m < score.bars.length; m++) {
        const measure = part.measures[m];
        if (!hasVoice(measure, voice)) continue;
        const cap = caps[m];
        let tick = 0;
        for (const ev of lane(measure, voice)) {
          const len = eventTicks(ev, cap);
          const at = starts[m] + tick;
          tick += len;
          if (!ev.pitches.length || ev.cue) continue;
          const order = ev.pitches.map((p, idx) => ({ p, idx })).sort((a, b) => midi(b.p) - midi(a.p));
          order.forEach(({ p, idx }, rank) => {
            const bottom = rank === order.length - 1 && order.length > 1;
            const key = `${part.id}|${voice}|${bottom ? 'b' : `t${rank}`}`;
            let line = lines.get(key);
            if (!line) {
              const voiceText = voice === 1 ? '' : `, voice ${voice}`;
              const which = bottom ? ', lowest note' : rank > 0 ? `, note ${rank + 1} from the top` : '';
              line = { id: key, label: `${staffLabel(score, partIdx)}${voiceText}${which}`, partIdx, notes: [] };
              lines.set(key, line);
            }
            line.notes.push({ start: at, end: at + len, note: { midi: midi(p), eventId: ev.id, partId: part.id, idx } });
          });
        }
      }
    }
  });
  for (const line of lines.values()) line.notes.sort((a, b) => a.start - b.start);
  return [...lines.values()];
}

function noteAt(line: Line, t: number): LineNote | null {
  // Lines are short enough per score that a scan is fine; keep it simple and exact.
  for (const n of line.notes) {
    if (n.start > t) break;
    if (t < n.end) return n.note;
  }
  return null;
}

const isFifth = (a: number, b: number) => mod(Math.abs(a - b), 12) === 7;
const isOctave = (a: number, b: number) => mod(Math.abs(a - b), 12) === 0;
const sameNote = (a: LineNote, b: LineNote) => a.eventId === b.eventId && a.idx === b.idx && a.partId === b.partId;

/** Where an absolute tick falls: bar and tick in it. */
function barOf(score: Score, abs: number): { measureIdx: number; tick: number } {
  let rest = abs;
  for (let m = 0; m < score.bars.length; m++) {
    const cap = capacityAt(score, m);
    if (rest < cap) return { measureIdx: m, tick: rest };
    rest -= cap;
  }
  return { measureIdx: score.bars.length - 1, tick: 0 };
}

/**
 * Check part-writing over a passage (or the whole score): consecutive fifths and octaves between
 * every pair of lines (voices of every staff), hidden fifths and octaves between the outer lines,
 * and notes outside their instrument's usual range. Issues come in score order.
 */
export function checkPartWriting(score: Score, opts: CheckOptions, r: Range | null = null, partIds: string[] = score.parts.map((p) => p.id)): CheckIssue[] {
  const ids = r ? r.partIds : partIds;
  const issues: CheckIssue[] = [];
  let from = 0;
  let to = Infinity;
  if (r) {
    for (let m = 0; m < r.fromBar; m++) from += capacityAt(score, m);
    from += r.fromTick;
    to = 0;
    for (let m = 0; m < r.toBar; m++) to += capacityAt(score, m);
    to += r.toTick;
  }
  const lines = linesOf(score, ids);
  const onsets = [...new Set(lines.flatMap((l) => l.notes.map((n) => n.start)))].sort((a, b) => a - b);

  if (opts.fifths || opts.octaves || opts.hidden) {
    const values = onsets.map((t) => lines.map((l) => noteAt(l, t)));
    // Outer lines at each moment: the highest and lowest sounding notes.
    const outer = values.map((row) => {
      let hi = -1;
      let lo = -1;
      row.forEach((n, i) => {
        if (!n) return;
        if (hi < 0 || n.midi > row[hi]!.midi) hi = i;
        if (lo < 0 || n.midi < row[lo]!.midi) lo = i;
      });
      return { hi, lo };
    });
    for (let a = 0; a < lines.length; a++) {
      for (let b = a + 1; b < lines.length; b++) {
        let last = -1;
        for (let k = 0; k < onsets.length; k++) {
          const A = values[k][a];
          const B = values[k][b];
          if (!A || !B || sameNote(A, B)) {
            last = -1;
            continue;
          }
          if (last >= 0) {
            const pA = values[last][a]!;
            const pB = values[last][b]!;
            const movedA = pA.midi !== A.midi;
            const movedB = pB.midi !== B.midi;
            if ((movedA || movedB) && onsets[k] >= from && onsets[k] < to) {
              const at = barOf(score, onsets[k]);
              const notes = [sel(pA), sel(pB), sel(A), sel(B)];
              const pair = `${lines[a].label} and ${lines[b].label}`;
              const bar = placeText(score, at.measureIdx, at.tick);
              if (movedA && movedB) {
                if (opts.fifths && isFifth(pA.midi, pB.midi) && isFifth(A.midi, B.midi))
                  issues.push({ kind: 'fifths', ...at, notes, text: `Consecutive fifths between ${pair}, ${bar}` });
                else if (opts.octaves && isOctave(pA.midi, pB.midi) && isOctave(A.midi, B.midi))
                  issues.push({ kind: 'octaves', ...at, notes, text: `Consecutive ${Math.abs(A.midi - B.midi) === 0 ? 'unisons' : 'octaves'} between ${pair}, ${bar}` });
                else if (opts.hidden) {
                  const o = outer[k];
                  const isOuter = (o.hi === a && o.lo === b) || (o.hi === b && o.lo === a);
                  const dirA = Math.sign(A.midi - pA.midi);
                  const dirB = Math.sign(B.midi - pB.midi);
                  const upper = A.midi > B.midi ? { now: A, before: pA } : { now: B, before: pB };
                  const leap = Math.abs(upper.now.midi - upper.before.midi) > 2;
                  if (isOuter && dirA === dirB && leap) {
                    if (isFifth(A.midi, B.midi) && !isFifth(pA.midi, pB.midi)) issues.push({ kind: 'hidden-fifths', ...at, notes, text: `Hidden fifth between ${pair}, ${bar}` });
                    else if (isOctave(A.midi, B.midi) && !isOctave(pA.midi, pB.midi)) issues.push({ kind: 'hidden-octaves', ...at, notes, text: `Hidden octave between ${pair}, ${bar}` });
                  }
                }
              }
            }
          }
          last = k;
        }
      }
    }
  }

  if (opts.ranges) {
    score.parts.forEach((part, partIdx) => {
      if (!ids.includes(part.id)) return;
      const range = INSTRUMENT_RANGES[part.instrument];
      if (!range) return;
      const [lo, hi] = range;
      eachNote(score, r, (ev, at) => {
        if (at.partIdx !== partIdx) return;
        const top = Math.max(...ev.pitches.map(midi));
        const bottom = Math.min(...ev.pitches.map(midi));
        const bar = placeText(score, at.measureIdx, at.tick);
        const where = { measureIdx: at.measureIdx, tick: at.tick, notes: [{ partId: part.id, eventId: ev.id }] };
        if (top > hi) issues.push({ kind: 'range', ...where, text: `Too high for ${staffLabel(score, partIdx)}: ${midiName(top)} (usual top ${midiName(hi)}), ${bar}` });
        else if (bottom < lo) issues.push({ kind: 'range', ...where, text: `Too low for ${staffLabel(score, partIdx)}: ${midiName(bottom)} (usual bottom ${midiName(lo)}), ${bar}` });
      });
    });
  }

  // Score order; one entry per fault even when it shows between several pairs of lines on the same notes.
  const seen = new Set<string>();
  return issues
    .sort((x, y) => x.measureIdx - y.measureIdx || x.tick - y.tick)
    .filter((i) => {
      const key = `${i.kind}|${i.notes.map((n) => n.eventId).sort().join(',')}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

const sel = (n: LineNote): Selection => ({ partId: n.partId, eventId: n.eventId });

/** "bar 3, beat 2" (beats of the time signature, from 1). */
function placeText(score: Score, measureIdx: number, tick: number): string {
  const beat = BASE_TICKS.w / timeAt(score, measureIdx).beatType;
  const n = tick / beat + 1;
  return `bar ${measureIdx + 1}, beat ${Number.isInteger(n) ? n : Math.round(n * 100) / 100}`;
}

// --- Respelling ---------------------------------------------------------------------------------

/** Every spelling of a pitch with at most `maxAlter` sharps or flats, lowest letter first. */
export function spellings(p: Pitch, maxAlter = 2): Pitch[] {
  const n = midi(p);
  const out: Pitch[] = [];
  for (let octave = p.octave - 1; octave <= p.octave + 1; octave++) {
    for (const step of STEPS) {
      const alter = n - ((octave + 1) * 12 + SEMITONES[step]);
      if (Math.abs(alter) <= maxAlter) out.push({ step, alter, octave });
    }
  }
  return out.sort((a, b) => a.octave * 7 + STEPS.indexOf(a.step) - (b.octave * 7 + STEPS.indexOf(b.step)));
}

/**
 * The enharmonic flip of a note: sharps become flats and flats sharps (C♯ ↔ D♭), naturals that
 * have one take a single accidental (E ↔ F♭, F ↔ E♯), others go to double accidentals. Pressing
 * again comes back round.
 */
export function respellPitch(p: Pitch): Pitch {
  let options = spellings(p, 1);
  if (options.length < 2) options = spellings(p, 2);
  const at = options.findIndex((q) => samePitch(q, p));
  if (at < 0) return options.find((q) => q.alter === 0) ?? options[0] ?? p;
  // From a sharp, the flat (the next letter up); from a flat, the sharp (the letter below).
  if (options.length === 2) return options[1 - at];
  if (p.alter > 0) return options[Math.min(options.length - 1, at + 1)];
  if (p.alter < 0) return options[Math.max(0, at - 1)];
  return options[(at + 1) % options.length];
}

/**
 * The spelling that fits the key: the key signature's own note if it is one, else the usual
 * chromatic spelling for its place in the major key: raised 1st, 4th and 5th, lowered 3rd and 7th
 * (in C: C♯, E♭, F♯, G♯, B♭).
 */
export function spellForKey(p: Pitch, fifths: number): Pitch {
  const n = midi(p);
  const inKey = spellMidi(n, fifths);
  // No key signature has quarter-tones: a half sharp or half flat of a natural is the plainest there is.
  if (!Number.isInteger(n)) return inKey;
  if (midi(inKey) === n && inKey.alter === keyAlter(inKey.step, fifths)) return inKey;
  const tonic = tonicOf(fifths, false);
  const tonicPc = mod(SEMITONES[tonic.step] + tonic.alter, 12);
  const rel = mod(n - tonicPc, 12);
  // Semitones above the tonic → raise the degree below (+1) or lower the degree above (-1).
  const RULE: Record<number, [number, number]> = { 1: [0, 1], 3: [2, -1], 6: [3, 1], 8: [4, 1], 10: [6, -1] };
  const [degree, alter] = RULE[rel] ?? [0, 0];
  const step = STEPS[mod(STEPS.indexOf(tonic.step) + degree, 7)];
  const spelled = keyAlter(step, fifths) + alter;
  const octave = Math.round((n - spelled - SEMITONES[step]) / 12) - 1;
  const out = { step, alter: spelled, octave };
  return Math.abs(spelled) <= 2 && midi(out) === n ? out : inKey;
}

/** Follow ties: the voice's events in order, for changing a held note's spelling along its whole length. */
function voiceLane(score: Score, partIdx: number, voice: VoiceNo): NoteEvent[] {
  return score.parts[partIdx].measures.flatMap((m) => lane(m, voice));
}

/** Change pitches of an event and carry the change along ties, both ways, so tied notes keep matching. */
function respellEvent(events: NoteEvent[], i: number, change: (p: Pitch) => Pitch, done: Set<NoteEvent>): void {
  const ev = events[i];
  if (!ev || done.has(ev)) return;
  done.add(ev);
  const before = ev.pitches;
  ev.pitches = before.map(change);
  /** Give `target` the new spelling of each of its pitches that was `from[k]` (now `to[k]`); false when none matched. */
  const carry = (target: NoteEvent, from: Pitch[], to: Pitch[]): boolean => {
    let touched = false;
    target.pitches = target.pitches.map((q) => {
      const k = from.findIndex((c) => samePitch(c, q));
      if (k < 0) return q;
      touched = true;
      return to[k];
    });
    return touched;
  };
  // Forward along ties, then back.
  let from = before;
  let to = ev.pitches;
  for (let j = i; events[j]?.tie && j + 1 < events.length; j++) {
    const next = events[j + 1];
    const old = next.pitches;
    if (done.has(next) || !carry(next, from, to)) break;
    done.add(next);
    from = old;
    to = next.pitches;
  }
  from = before;
  to = ev.pitches;
  for (let j = i - 1; j >= 0 && events[j].tie; j--) {
    const prev = events[j];
    const old = prev.pitches;
    if (done.has(prev) || !carry(prev, from, to)) break;
    done.add(prev);
    from = old;
    to = prev.pitches;
  }
}

/** Respell the selected note or chord (or grace note): each note flips to its other spelling. */
export function respellSelected(src: Score, sel: Selection): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || isPercussion(src.parts[loc.partIdx].instrument)) return null;
  const score = clone(src);
  const events = voiceLane(score, loc.partIdx, loc.voice);
  const i = events.findIndex((e) => e.id === sel.eventId);
  const ev = events[i];
  if (sel.grace) {
    const g = ev.graces?.find((x) => x.id === sel.grace);
    if (!g?.pitches.length) return null;
    g.pitches = g.pitches.map(respellPitch);
    return { score, selection: sel };
  }
  if (!ev.pitches.length) return null;
  respellEvent(events, i, respellPitch, new Set());
  return { score, selection: sel };
}

/** Respell every note of a passage to fit its bar's key. Null when nothing changes. */
export function respellForKey(src: Score, r: Range): Score | null {
  const score = clone(src);
  let changed = false;
  const done = new Set<NoteEvent>();
  const lanes = new Map<string, NoteEvent[]>();
  eachNote(score, r, (ev, at) => {
    const id = `${at.partIdx}|${at.voice}`;
    if (!lanes.has(id)) lanes.set(id, voiceLane(score, at.partIdx, at.voice));
    const events = lanes.get(id)!;
    const key = keyAt(score, at.measureIdx);
    const before = JSON.stringify([ev.pitches, ev.graces]);
    respellEvent(events, events.indexOf(ev), (p) => spellForKey(p, key), done);
    for (const g of ev.graces ?? []) g.pitches = g.pitches.map((p) => spellForKey(p, key));
    if (JSON.stringify([ev.pitches, ev.graces]) !== before) changed = true;
  }, { cues: true, ossias: true });
  return changed ? score : null;
}
