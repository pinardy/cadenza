/**
 * How chord symbols are shown in one view (the score, or a part): the shapes to play with a capo,
 * or numbers (Nashville) or Roman numerals in the key. Only the way they look changes. The chords
 * in the score stay as typed, at sounding pitch, for playback, editing, transposing and export.
 * Pure: no DOM.
 */
import { chordDisplay, displayQuality, parseChord, pitchClass, type ChordDisplay, type ChordName } from './chords';
import { chordShape, isFretted, isFrettedBass, tabMode, tuningOf, type Tuning } from './guitar';
import { midi } from './pitch';
import { keyAt } from './score';
import { fifthsOf, tonicOf } from './transpose';
import { allEvents } from './voices';
import { displayShift, isOctaveOnly } from './written';
import type { Part, Score, Step } from './types';

/** Settings of a view, kept in its layout (layouts.ts). Missing fields: no capo, chords as typed. */
export interface ChordView {
  /** The fret the capo is on (1 to 11). */
  capo?: number;
  /** With a capo: the sounding chord with its shape after it, "B♭ (G)", instead of the shape alone. */
  both?: true;
  /** Show the chords as numbers or Roman numerals in the key in force. */
  as?: 'numbers' | 'roman';
  /** Count from the relative minor's home note (Am is 1m) instead of the major key's (Am is 6m). */
  minor?: true;
}

export const MAX_CAPO = 11;

/** A view's chord settings with nothing but usable values in them, or null when chords show as typed. */
export function tidyChordView(v: Partial<Record<keyof ChordView, unknown>> | undefined | null): ChordView | null {
  if (!v || typeof v !== 'object') return null;
  const out: ChordView = {};
  const capo = Math.round(Number(v.capo ?? 0));
  if (capo >= 1 && capo <= MAX_CAPO) {
    out.capo = capo;
    if (v.both) out.both = true;
  }
  if (v.as === 'numbers' || v.as === 'roman') {
    out.as = v.as;
    if (v.minor) out.minor = true;
  }
  return Object.keys(out).length ? out : null;
}

// --- Which staves a capo changes -------------------------------------------------------------------

const hasChords = (part: Part) => part.measures.some((m) => allEvents(m).some((e) => e.chordSymbol));

/**
 * The staves a view's capo is for: its guitars and ukuleles. When those have no chord symbols of
 * their own (or there are none), the chords belong to a lead sheet for the guitarist, so the staves
 * that do have them join in. Transposing staves keep the chords their own players read.
 */
export function capoParts(score: Pick<Score, 'parts'>, visible: string[], concert: boolean): Part[] {
  const parts = score.parts.filter((p) => visible.includes(p.id) && !p.ossiaOf);
  const guitars = parts.filter((p) => isFretted(p.instrument) && !isFrettedBass(p.instrument));
  if (guitars.some(hasChords)) return guitars;
  const sheet = parts.filter((p) => {
    if (guitars.includes(p) || isFrettedBass(p.instrument) || !hasChords(p)) return false;
    const t = displayShift(p.instrument, concert);
    return !t || isOctaveOnly(t);
  });
  return parts.filter((p) => guitars.includes(p) || sheet.includes(p));
}

/** A tuning with a capo on: tablature then counts frets from the capo (0 is the string open at the capo). */
export function capoTuning(tuning: Tuning, capo: number | undefined): Tuning {
  return capo ? { ...tuning, strings: tuning.strings.map((s) => s + capo) } : tuning;
}

/** How many notes of a guitar's tablature lie under the capo, so no string can play them (a quarter-tone just under it too). */
export function notesUnderCapo(part: Part, capo: number): number {
  if (!tabMode(part)) return 0;
  const lowest = Math.min(...tuningOf(part).strings) + capo;
  let n = 0;
  for (const m of part.measures) for (const ev of allEvents(m)) n += ev.pitches.filter((p) => midi(p) < lowest).length;
  return n;
}

// --- Spelling --------------------------------------------------------------------------------------

const STEPS: readonly Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const mod = (n: number, m: number) => ((n % m) + m) % m;
/** -6 to 5: how far a pitch class is from another, the short way round. */
const near = (n: number) => mod(n + 6, 12) - 6;
const ACC_TEXT: Record<number, string> = { [-2]: 'bb', [-1]: 'b', 0: '', 1: '#', 2: '##' };
const ACC_SIGN: Record<number, string> = { [-2]: '𝄫', [-1]: '♭', 0: '', 1: '♯', 2: '𝄪' };

interface Note {
  step: Step;
  alter: number;
}

/** The key the shapes are in: the sounding key a capo's frets lower, in its simpler spelling (F♯ rather than G♭). */
export function shapeKey(fifths: number, capo: number): number {
  return mod(fifths - 7 * capo + 5, 12) - 5;
}

/** Whether a note belongs to a major key as spelled (E♯ does in F♯ major, not in C). */
const inKey = (n: Note, fifths: number) => {
  const f = fifthsOf(n.step, n.alter);
  return f >= fifths - 1 && f <= fifths + 5;
};

/** A pitch class as it is plainly written: a natural for a white key, else the sharp or flat the key has or leans to. */
function plainNote(pc: number, fifths: number): Note {
  for (const step of STEPS) if (pitchClass(step, 0) === pc) return { step, alter: 0 };
  const named = (alter: number): Note => ({ step: STEPS.find((s) => pitchClass(s, alter) === pc) as Step, alter });
  const [sharp, flat] = [named(1), named(-1)];
  if (inKey(sharp, fifths) !== inKey(flat, fifths)) return inKey(sharp, fifths) ? sharp : flat;
  return fifths > 0 ? sharp : flat;
}

/** A note a capo's frets lower, spelled for the key of the shapes. */
function shapeNote(n: Note, fifths: number, capo: number): Note {
  const to = shapeKey(fifths, capo);
  const letters = STEPS.indexOf(tonicOf(to).step) - STEPS.indexOf(tonicOf(fifths).step);
  const pc = mod(pitchClass(n.step, n.alter) - capo, 12);
  const step = STEPS[mod(STEPS.indexOf(n.step) + letters, 7)];
  const out = { step, alter: near(pc - pitchClass(step, 0)) };
  // Double sharps and flats, and white keys under another name (C♭, E♯), are only trouble on a guitar.
  const awkward = Math.abs(out.alter) > 1 || (out.alter !== 0 && [0, 4, 5, 11].includes(pc) && !inKey(out, to));
  if (!awkward) return out;
  return plainNote(pc, to);
}

const noteText = (n: Note) => `${n.step}${ACC_TEXT[n.alter] ?? ''}`;

/** The chord shape to play for a sounding chord with a capo on, in the sounding key `fifths`. Null for text that is not a chord. */
export function capoShape(text: string, fifths: number, capo: number): string | null {
  const chord = parseChord(text);
  if (!chord) return null;
  if (!capo) return text.trim();
  const root = shapeNote({ step: chord.root, alter: chord.alter }, fifths, capo);
  return `${noteText(root)}${chord.quality}${chord.bass ? `/${noteText(shapeNote(chord.bass, fifths, capo))}` : ''}`;
}

// --- Numbers and Roman numerals ----------------------------------------------------------------------

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** The usual name of each semitone above the home note, for roots spelled out of the way: [degree, alteration]. */
const USUAL_MAJOR: [number, number][] = [[1, 0], [2, -1], [2, 0], [3, -1], [3, 0], [4, 0], [4, 1], [5, 0], [6, -1], [6, 0], [7, -1], [7, 0]];
const USUAL_MINOR: [number, number][] = [[1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [4, 1], [5, 0], [6, 0], [6, 1], [7, 0], [7, 1]];

type NumberStyle = Pick<ChordView, 'as' | 'minor'>;

/** Roman numerals in a minor key name the steps of the minor scale; numbers always those of the major scale (♭3, ♭6, ♭7). */
const scaleOf = (style: NumberStyle) => (style.as === 'roman' && style.minor ? MINOR : MAJOR);

/** The note that is 1: the major key's, or its relative minor's. */
export function homeNote(fifths: number, minor?: boolean): Note {
  const t = tonicOf(fifths);
  if (!minor) return { step: t.step, alter: t.alter };
  const step = STEPS[mod(STEPS.indexOf(t.step) + 5, 7)];
  return { step, alter: near(pitchClass(t.step, t.alter) + 9 - pitchClass(step, 0)) };
}

/** Minor or diminished, by the way the quality starts: a small Roman numeral. */
const minorish = (quality: string) => /^(min|mi|m(?!aj|a\d|a$)|-)/.test(quality);
const dimmed = (quality: string) => /^(dim|°|o(?!mit)|ø)/.test(quality);

function degree(n: Note, home: Note, scale: number[]): { n: number; acc: number } {
  const at = mod(STEPS.indexOf(n.step) - STEPS.indexOf(home.step), 7);
  return { n: at + 1, acc: near(pitchClass(n.step, n.alter) - pitchClass(home.step, home.alter) - scale[at]) };
}

/** A chord as a number (6m7, ♭7, 5/7) or Roman numeral (vi7, ♭VII, V/7), in parts for drawing. */
function numbered(chord: ChordName, fifths: number, style: NumberStyle): ChordDisplay {
  const home = homeNote(fifths, style.minor);
  const scale = scaleOf(style);
  const usual = scale === MINOR ? USUAL_MINOR : USUAL_MAJOR;
  const dim = dimmed(chord.quality);
  const root = { step: chord.root, alter: chord.alter };
  let d = degree(root, home, scale);
  const above = mod(pitchClass(root.step, root.alter) - pitchClass(home.step, home.alter), 12);
  // A root spelled out of the way (B for C♭ in A♭) takes its usual number, ♭3 and not ♯2. A passing
  // diminished chord is properly a sharpened step (♯1°, ♯5°).
  const [un, ua] = usual[above];
  const fine = (d.n === un && d.acc === ua) || (Math.abs(d.acc) === 1 && ([1, 6].includes(above) || (dim && d.acc === 1 && above !== 0 && above !== 5)));
  let letters = 0;
  if (!fine) {
    letters = un - d.n;
    d = { n: un, acc: ua };
  }
  let bass = '';
  if (chord.bass) {
    const step = STEPS[mod(STEPS.indexOf(chord.bass.step) + letters, 7)];
    let b = degree({ step, alter: near(pitchClass(chord.bass.step, chord.bass.alter) - pitchClass(step, 0)) }, home, scale);
    if (Math.abs(b.acc) > 1) {
      const [n, acc] = usual[mod(pitchClass(chord.bass.step, chord.bass.alter) - pitchClass(home.step, home.alter), 12)];
      b = { n, acc };
    }
    bass = `/${ACC_SIGN[b.acc] ?? ''}${b.n}`;
  }
  let quality = chord.quality;
  let name = String(d.n);
  if (style.as === 'roman') {
    const small = minorish(quality) || dim;
    name = small ? ROMAN[d.n - 1].toLowerCase() : ROMAN[d.n - 1];
    // The small numeral says minor already; a half-diminished seventh gets its own sign.
    if (minorish(quality)) quality = quality.replace(/^(min|mi|m|-)/, '').replace(/^7\(?b5\)?/, 'ø7');
    // The leading note's chord in minor is plain vii°.
    if (scale === MINOR && dim && d.n === 7 && d.acc === 1) d = { n: 7, acc: 0 };
  }
  return { root: `${ACC_SIGN[d.acc] ?? ''}${name}`, quality: displayQuality(quality), bass };
}

const DEGREE = /^([b#♭♯]?)(?:([1-7])|(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i))((?:[^/]|\/(?=9))*)(?:\/([b#♭♯]?)([1-7]))?$/;
const alterOf = (sign: string | undefined) => (sign === 'b' || sign === '♭' ? -1 : sign === '#' || sign === '♯' ? 1 : 0);

/**
 * A number or numeral typed for a chord (6m7, b7, 5/7, V7, ii), as the real chord in the key. Null
 * when it does not read as one.
 */
export function chordFromNumber(text: string, fifths: number, style: NumberStyle): string | null {
  const m = DEGREE.exec(text.trim());
  if (!m || m[4].startsWith('/')) return null;
  const home = homeNote(fifths, style.minor);
  const at = (n: number, acc: number, scale: number[]): Note => {
    const step = STEPS[mod(STEPS.indexOf(home.step) + n - 1, 7)];
    const pc = mod(pitchClass(home.step, home.alter) + scale[n - 1] + acc, 12);
    const alter = near(pc - pitchClass(step, 0));
    if (Math.abs(alter) <= 1) return { step, alter };
    return plainNote(pc, fifths);
  };
  let quality = m[4];
  let n = Number(m[2]);
  let acc = alterOf(m[1]);
  // A numeral typed in a numbers view still counts by its own scale.
  const scale = m[3] && style.minor ? MINOR : m[3] ? MAJOR : scaleOf(style);
  if (m[3]) {
    n = ROMAN.indexOf(m[3].toUpperCase()) + 1;
    if (m[3] === m[3].toLowerCase() && !minorish(quality)) {
      if (/^ø/.test(quality)) quality = quality.replace(/^ø7?/, 'm7b5');
      else if (dimmed(quality)) {
        if (scale === MINOR && n === 7 && !acc) acc = 1;
      } else quality = `m${quality}`;
    }
  }
  const bass = m[6] ? `/${noteText(at(Number(m[6]), alterOf(m[5]), scale))}` : '';
  const chord = `${noteText(at(n, acc, scale))}${quality}${bass}`;
  return parseChord(chord) ? chord : null;
}

// --- What is drawn ----------------------------------------------------------------------------------

/** A chord symbol as a view shows it. */
export interface ChordLook {
  /** Drawn one after another: chords set as chords, and plain text as it is. */
  pieces: (ChordDisplay | string)[];
  /** The chord to draw a diagram of (the shape under the capo, or the sounding chord). */
  shape: string;
}

/** How one chord symbol looks. `fifths` is the key it is written in; `capo` is 0 on staves the capo is not for. */
export function chordLook(text: string, view: ChordView | null, fifths: number, capo: number): ChordLook {
  const chord = parseChord(text);
  // N.C. and other text stays as typed.
  if (!chord) return { pieces: [text], shape: text };
  const typed = chordDisplay(text) as ChordDisplay;
  const shape = capoShape(text, fifths, capo) ?? text;
  if (view?.as) return { pieces: [numbered(chord, fifths, view)], shape };
  if (!capo) return { pieces: [typed], shape };
  const held = chordDisplay(shape) as ChordDisplay;
  return { pieces: view?.both ? [typed, ' (', held, ')'] : [held], shape };
}

const RAISED: Record<string, string> = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹' };

/** A look in one line of text, for hints: figures straight after a number are raised, so 5⁷ is not read as 57. */
export function lookText(look: ChordLook): string {
  return look.pieces
    .map((p) => {
      if (typeof p === 'string') return p;
      const quality = /\d$/.test(p.root) ? p.quality.replace(/^\d+/, (d) => [...d].map((c) => RAISED[c]).join('')) : p.quality;
      return `${p.root}${quality}${p.bass}`;
    })
    .join('');
}

// --- The easiest fret ---------------------------------------------------------------------------------

export interface CapoChoice {
  capo: number;
  /** The different shapes to play, in the order they come. */
  shapes: string[];
  cost: number;
}

export interface CapoChord {
  text: string;
  /** The key in force where it stands. */
  fifths: number;
  count: number;
}

/** The different chords of some staves, in the order they come, with the key at each. */
export function chordsOf(score: Score, parts: Part[]): CapoChord[] {
  const found = new Map<string, CapoChord>();
  score.bars.forEach((_, m) => {
    const fifths = keyAt(score, m);
    for (const part of parts)
      for (const ev of allEvents(part.measures[m] ?? { events: [] })) {
        const text = ev.chordSymbol?.trim();
        if (!text || !parseChord(text)) continue;
        const known = found.get(`${text}|${fifths}`);
        if (known) known.count += 1;
        else found.set(`${text}|${fifths}`, { text, fifths, count: 1 });
      }
  });
  return [...found.values()];
}

/** How hard a shape is: open shapes are easy, barres hard, and harder up the neck. */
function effort(shape: string, tuning?: Tuning): number {
  const s = chordShape(shape, tuning);
  if (!s) return 2;
  const held = s.frets.filter((f) => f > 0);
  if (s.barre === undefined && s.frets.includes(0) && Math.max(0, ...held) <= 4) return held.length > 3 ? 0.4 : 0;
  return (s.barre === undefined ? 2 : 3) + Math.max(0, Math.min(...held) - 3) * 0.2;
}

/** Playing with a capo on a fret: the shapes, and how hard they are together (often-used chords count for more). */
export function capoChoice(chords: CapoChord[], capo: number, tuning?: Tuning): CapoChoice {
  const shapes: string[] = [];
  // A capo is a small bother, and high up the neck it leaves little room for the hand.
  let cost = capo ? 0.3 + capo * 0.12 + Math.max(0, capo - 7) * 0.8 : 0;
  for (const c of chords) {
    const shape = capoShape(c.text, c.fifths, capo) as string;
    if (!shapes.includes(shape)) shapes.push(shape);
    cost += effort(shape, tuning) * Math.sqrt(c.count);
  }
  return { capo, shapes, cost };
}

/** The fret (0 for none) whose shapes are easiest for these chords; null without any chords. */
export function easiestCapo(chords: CapoChord[], tuning?: Tuning): CapoChoice | null {
  if (!chords.length) return null;
  let best = capoChoice(chords, 0, tuning);
  for (let capo = 1; capo <= MAX_CAPO; capo++) {
    const c = capoChoice(chords, capo, tuning);
    if (c.cost < best.cost) best = c;
  }
  return best;
}
