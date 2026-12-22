/**
 * Guitar and rhythm-section notation: tunings, fret numbers for tablature, chord diagram shapes,
 * and slash bars. Pure: no DOM.
 *
 * Tablature is worked out from the notes (stored at concert pitch, which for a guitar is the pitch
 * that sounds). Each note goes on the string that needs the lowest fret, as long as the chord
 * stays under one hand; a string number on the note (circled, `stringNo`) picks the string.
 */
import { parseChord } from './chords';
import { midi } from './pitch';
import type { Measure, NoteEvent, Part, Pitch, Score, SlashKind, TabMode } from './types';

// --- Tunings -------------------------------------------------------------------------------------

export interface Tuning {
  id: string;
  label: string;
  /** Open strings as MIDI numbers, from the string furthest from the top (string 6 on a guitar) first; a ukulele's G is re-entrant. */
  strings: number[];
}

/** MIDI numbers: E2 = 40. */
export const TUNINGS: Tuning[] = [
  { id: 'standard', label: 'Standard (E A D G B E)', strings: [40, 45, 50, 55, 59, 64] },
  { id: 'drop-d', label: 'Drop D (D A D G B E)', strings: [38, 45, 50, 55, 59, 64] },
  { id: 'dadgad', label: 'DADGAD', strings: [38, 45, 50, 55, 57, 62] },
  { id: 'open-g', label: 'Open G (D G D G B D)', strings: [38, 43, 50, 55, 59, 62] },
  { id: 'half-down', label: 'Half step down (E♭ A♭ D♭ G♭ B♭ E♭)', strings: [39, 44, 49, 54, 58, 63] },
  { id: 'bass-standard', label: 'Bass: standard (E A D G)', strings: [28, 33, 38, 43] },
  { id: 'bass-drop-d', label: 'Bass: drop D (D A D G)', strings: [26, 33, 38, 43] },
  { id: 'bass-five', label: 'Bass: five strings (B E A D G)', strings: [23, 28, 33, 38, 43] },
  { id: 'uke-standard', label: 'Ukulele: standard (G C E A, high G)', strings: [67, 60, 64, 69] },
  { id: 'uke-low-g', label: 'Ukulele: low G (G C E A)', strings: [55, 60, 64, 69] },
  { id: 'uke-d', label: 'Ukulele: D tuning (A D F♯ B)', strings: [69, 62, 66, 71] },
];

/** Instruments that can show tablature, and the tuning each starts in. */
const FRETTED: Record<string, string> = {
  guitar: 'standard',
  'steel-guitar': 'standard',
  'electric-guitar': 'standard',
  'jazz-guitar': 'standard',
  'distortion-guitar': 'standard',
  ukulele: 'uke-standard',
  'bass-guitar': 'bass-standard',
};

/** The set of tunings a tuning belongs to: guitar, bass or ukulele (from its id's prefix). */
const tuningSet = (id: string): string => /^(bass|uke)-/.exec(id)?.[1] ?? '';

/** The highest fret tablature will use. */
export const MAX_FRET = 24;
/** Frets one hand can hold at once (lowest to highest fretted note of a chord). */
const HAND_SPAN = 4;

export function isFretted(instrument: string): boolean {
  return instrument in FRETTED;
}

/** Tunings offered for an instrument: guitar tunings for a guitar, bass tunings for a bass, ukulele tunings for a ukulele. */
export function tuningsFor(instrument: string): Tuning[] {
  const set = tuningSet(FRETTED[instrument] ?? 'standard');
  return TUNINGS.filter((t) => tuningSet(t.id) === set);
}

/** Whether a fretted instrument is a bass (its tablature goes under a bass clef). */
export function isFrettedBass(instrument: string): boolean {
  return tuningSet(FRETTED[instrument] ?? '') === 'bass';
}

export function tuningOf(part: Pick<Part, 'instrument' | 'tuning'>): Tuning {
  const offered = tuningsFor(part.instrument);
  return offered.find((t) => t.id === part.tuning) ?? offered.find((t) => t.id === FRETTED[part.instrument]) ?? TUNINGS[0];
}

/** How many strings a part's string numbers run to: the tuning's strings, else 4 (violin family). */
export function stringCount(part: Pick<Part, 'instrument' | 'tuning'>): number {
  return isFretted(part.instrument) ? tuningOf(part).strings.length : 4;
}

/** Whether the part shows tablature, and how. */
export function tabMode(part: Pick<Part, 'instrument' | 'tab'>): TabMode | null {
  return isFretted(part.instrument) && part.tab ? part.tab : null;
}

// --- Fret numbers -------------------------------------------------------------------------------

/** Where a note is played: `string` counts from the highest string (1), as on a tab staff. */
export interface FretPos {
  string: number;
  fret: number;
}

/** The semitone a note is fretted at. Frets have no quarter-tones: one is played a quarter-tone up from the fret below. */
const fretMidi = (p: Pitch) => Math.floor(midi(p));

/**
 * Strings and frets for the notes of a chord, in the order given (null for a note no string can
 * play). `pinned` puts the highest note on that string (1 = highest), when it can be played there.
 */
export function fretChord(pitches: Pitch[], tuning: Tuning, pinned?: number, pins?: number[]): (FretPos | null)[] {
  const n = tuning.strings.length;
  const notes = pitches.map(fretMidi);
  // Highest note first: it gets the pinned string, and ties break towards the higher strings.
  const order = notes.map((_, i) => i).sort((a, b) => notes[b] - notes[a]);
  const top = order[0];
  // Each string, numbered from the top (string 1 is the highest).
  const open = (s: number) => tuning.strings[n - s];
  const choices = notes.map((m, i) => {
    const out: FretPos[] = [];
    for (let s = 1; s <= n; s++) {
      const fret = m - open(s);
      if (fret >= 0 && fret <= MAX_FRET) out.push({ string: s, fret });
    }
    if (i === top && pinned) {
      const only = out.filter((c) => c.string === pinned);
      if (only.length) return only;
    }
    // Guitar techniques: a string chosen for this note of the chord.
    if (pins?.[i]) {
      const only = out.filter((c) => c.string === pins[i]);
      if (only.length) return only;
    }
    return out;
  });
  let best: (FretPos | null)[] | null = null;
  let bestCost = Infinity;
  const chosen: (FretPos | null)[] = notes.map(() => null);
  const used = new Set<number>();
  // Try every way of giving the notes different strings (six notes at most: cheap enough).
  const search = (k: number, placed: number) => {
    if (k === order.length) {
      const cost = costOf(chosen, notes.length - placed);
      if (cost < bestCost) {
        bestCost = cost;
        best = [...chosen];
      }
      return;
    }
    const i = order[k];
    for (const c of choices[i]) {
      if (used.has(c.string)) continue;
      used.add(c.string);
      chosen[i] = c;
      search(k + 1, placed + 1);
      used.delete(c.string);
    }
    // A note may be left out when nothing else works (more notes than strings, or out of range).
    chosen[i] = null;
    search(k + 1, placed);
  };
  search(0, 0);
  return best ?? notes.map(() => null);
}

/**
 * Guitar techniques: every way to play the chord with all its notes placed, best first (the first is
 * what fretChord picks). At most `limit` of them; the position key steps through these.
 */
export function fretOptions(pitches: Pitch[], tuning: Tuning, limit = 8): FretPos[][] {
  const n = tuning.strings.length;
  const notes = pitches.map(fretMidi);
  const open = (s: number) => tuning.strings[n - s];
  const choices = notes.map((m) => {
    const out: FretPos[] = [];
    for (let s = 1; s <= n; s++) {
      const fret = m - open(s);
      if (fret >= 0 && fret <= MAX_FRET) out.push({ string: s, fret });
    }
    return out;
  });
  const found: { pos: FretPos[]; cost: number }[] = [];
  const chosen: FretPos[] = [];
  const used = new Set<number>();
  const search = (i: number) => {
    if (i === notes.length) {
      found.push({ pos: [...chosen], cost: costOf(chosen, 0) });
      return;
    }
    for (const c of choices[i]) {
      if (used.has(c.string)) continue;
      used.add(c.string);
      chosen[i] = c;
      search(i + 1);
      used.delete(c.string);
    }
  };
  if (notes.length <= n) search(0);
  // Keep shapes one hand can hold (or the best there is), cheapest first.
  found.sort((a, b) => a.cost - b.cost);
  const playable = found.filter((f) => f.cost < 100);
  return (playable.length ? playable : found.slice(0, 1)).slice(0, limit).map((f) => f.pos);
}

/** Lower is better: every note placed, within one hand span, as low on the neck as possible. */
function costOf(chosen: (FretPos | null)[], missing: number): number {
  const fretted = chosen.filter((c): c is FretPos => !!c && c.fret > 0).map((c) => c.fret);
  const span = fretted.length ? Math.max(...fretted) - Math.min(...fretted) : 0;
  const sum = chosen.reduce((s, c) => s + (c ? c.fret : 0), 0);
  const low = fretted.length ? Math.min(...fretted) : 0;
  return missing * 1000 + (span > HAND_SPAN - 1 ? (span - HAND_SPAN + 1) * 100 : 0) + low * 3 + sum + span;
}

/** Fret positions for an event: one per pitch (null where none fits), or none for a rest. */
export function fretEvent(ev: Pick<NoteEvent, 'pitches' | 'stringNo' | 'gtr' | 'harmonic'>, tuning: Tuning): (FretPos | null)[] {
  if (!ev.pitches.length) return [];
  // Guitar techniques: a natural harmonic goes where the string has a harmonic (fret 12, 7, 5...).
  if (ev.harmonic && !ev.gtr?.artificial && !ev.gtr?.strings && ev.pitches.length === 1) {
    const node = harmonicPlace(fretMidi(ev.pitches[0]), tuning, ev.stringNo);
    if (node) return [node];
  }
  // Guitar techniques: strings chosen note by note (only while the chord keeps its size).
  const pins = ev.gtr?.strings?.length === ev.pitches.length ? ev.gtr.strings : undefined;
  return fretChord(ev.pitches, tuning, ev.stringNo, pins);
}

/** Frets where a string has a natural harmonic, the easiest first. */
export const HARMONIC_FRETS = [12, 7, 5, 19, 24, 4, 9, 16, 3];

/** The string and harmonic fret whose fretted pitch is `m`, if any (on `pinned` when given). */
export function harmonicPlace(m: number, tuning: Tuning, pinned?: number): FretPos | null {
  const n = tuning.strings.length;
  for (const fret of HARMONIC_FRETS) {
    for (let s = 1; s <= n; s++) {
      if (pinned && s !== pinned) continue;
      if (tuning.strings[n - s] + fret === m) return { string: s, fret };
    }
  }
  return null;
}

// --- Chord diagrams ------------------------------------------------------------------------------

/**
 * A chord shape for a six-string guitar in standard tuning: one entry per string from the lowest
 * (string 6) up, with the fret to hold, 0 for an open string, or -1 for a string not played.
 */
export type Shape = number[];

export interface ChordShape {
  frets: Shape;
  /** The fret a barre lies across, when the shape has one. */
  barre?: number;
}

/** Pitch classes of the open strings in standard tuning, lowest first. */
const STANDARD = [40, 45, 50, 55, 59, 64];

const PITCH_CLASS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** Open shapes, by root pitch class and quality. */
const OPEN: Record<string, Shape> = {
  '0:': [-1, 3, 2, 0, 1, 0],
  '9:': [-1, 0, 2, 2, 2, 0],
  '7:': [3, 2, 0, 0, 0, 3],
  '4:': [0, 2, 2, 1, 0, 0],
  '2:': [-1, -1, 0, 2, 3, 2],
  '9:m': [-1, 0, 2, 2, 1, 0],
  '4:m': [0, 2, 2, 0, 0, 0],
  '2:m': [-1, -1, 0, 2, 3, 1],
  '0:7': [-1, 3, 2, 3, 1, 0],
  '9:7': [-1, 0, 2, 0, 2, 0],
  '7:7': [3, 2, 0, 0, 0, 1],
  '4:7': [0, 2, 0, 1, 0, 0],
  '2:7': [-1, -1, 0, 2, 1, 2],
  '11:7': [-1, 2, 1, 2, 0, 2],
  '9:m7': [-1, 0, 2, 0, 1, 0],
  '4:m7': [0, 2, 0, 0, 0, 0],
  '2:m7': [-1, -1, 0, 2, 1, 1],
  '0:maj7': [-1, 3, 2, 0, 0, 0],
  '9:maj7': [-1, 0, 2, 1, 2, 0],
  '2:maj7': [-1, -1, 0, 2, 2, 2],
  '4:maj7': [0, 2, 1, 1, 0, 0],
  '5:maj7': [-1, -1, 3, 2, 1, 0],
  '7:maj7': [3, 2, 0, 0, 0, 2],
  '9:sus4': [-1, 0, 2, 2, 3, 0],
  '2:sus4': [-1, -1, 0, 2, 3, 3],
  '4:sus4': [0, 2, 2, 2, 0, 0],
  '9:sus2': [-1, 0, 2, 2, 0, 0],
  '2:sus2': [-1, -1, 0, 2, 3, 0],
};

/** Moveable shapes, relative to the barre fret: rooted on string 6 (E form) and string 5 (A form). */
const E_FORM: Record<string, Shape> = {
  '': [0, 2, 2, 1, 0, 0],
  m: [0, 2, 2, 0, 0, 0],
  '7': [0, 2, 0, 1, 0, 0],
  m7: [0, 2, 0, 0, 0, 0],
  maj7: [0, -1, 1, 1, 0, -1],
  sus4: [0, 2, 2, 2, 0, 0],
  dim: [0, 1, 2, 0, -1, -1],
  aug: [0, 3, 2, 1, 1, 0],
  '6': [0, 2, 2, 1, 2, 0],
  m6: [0, 2, 2, 0, 2, 0],
};
const A_FORM: Record<string, Shape> = {
  '': [-1, 0, 2, 2, 2, 0],
  m: [-1, 0, 2, 2, 1, 0],
  '7': [-1, 0, 2, 0, 2, 0],
  m7: [-1, 0, 2, 0, 1, 0],
  maj7: [-1, 0, 2, 1, 2, 0],
  sus4: [-1, 0, 2, 2, 3, 0],
  sus2: [-1, 0, 2, 2, 0, 0],
  dim: [-1, 0, 1, 2, 1, -1],
  dim7: [-1, 0, 1, 2, 1, 2],
  m7b5: [-1, 0, 1, 0, 1, -1],
  aug: [-1, 0, 3, 2, 2, 1],
  '6': [-1, 0, 2, 2, 2, 2],
  m6: [-1, 0, 2, 2, 1, 2],
};

/** A typed quality, read as one of the shapes in the tables (9ths as 7ths, add9 as major...). */
export function shapeQuality(quality: string): string | null {
  const q = quality.replace(/[\s()]/g, '');
  const rules: [RegExp, string][] = [
    [/^$|^(add\d+|2|5|maj$|M$)$/, ''],
    [/^(m|mi|min|-)(add\d+)?$/, 'm'],
    [/^(7|9|11|13)(sus4?)?$/, '7'],
    [/^(7|9|13)[b#♭♯+-]\d+.*$|^7alt$/, '7'],
    [/^(m|mi|min|-)(7|9|11|13)$/, 'm7'],
    [/^(maj|ma|M|Δ|\^)(7|9|11|13)?$|^Δ$/, 'maj7'],
    [/^(m7b5|ø7?|-7b5|min7b5|mi7b5)$/, 'm7b5'],
    [/^(dim7|°7|o7)$/, 'dim7'],
    [/^(dim|°|o)$/, 'dim'],
    [/^(aug|\+|\+5|#5)$/, 'aug'],
    [/^sus4?$/, 'sus4'],
    [/^sus2$/, 'sus2'],
    [/^(6|69|6\/9)$/, '6'],
    [/^(m|mi|min|-)(6|69)$/, 'm6'],
    [/^(m|mi|min|-)(maj|M|Δ)7?$/, 'm'],
  ];
  return rules.find(([re]) => re.test(q))?.[1] ?? null;
}

/** Move a relative shape up to `fret`, the barre. */
function moved(shape: Shape, fret: number): ChordShape {
  const frets = shape.map((f) => (f < 0 ? -1 : f + fret));
  // A barre when the outermost strings played both lie on the form's 0 (the first finger across them).
  const played = shape.map((f, i) => (f >= 0 ? i : -1)).filter((i) => i >= 0);
  const across = shape[played[0]] === 0 && shape[played[played.length - 1]] === 0;
  return { frets, ...(fret > 0 && across ? { barre: fret } : {}) };
}

/**
 * The diagram for a chord symbol on a guitar in `tuning`: an open shape where there is one, else
 * a barre shape (string 6 or string 5 root, whichever sits lower on the neck). Null when the text
 * is not a chord the table knows.
 */
export function chordShape(text: string, tuning?: Tuning): ChordShape | null {
  const chord = parseChord(text);
  if (!chord) return null;
  const quality = shapeQuality(chord.quality);
  if (quality === null) return null;
  const root = (((PITCH_CLASS[chord.root] + chord.alter) % 12) + 12) % 12;
  if (tuning && tuningSet(tuning.id) === 'uke') return ukuleleShape(root, quality, tuning);
  return guitarShape(root, quality, tuning);
}

/**
 * A ukulele's four strings are a guitar's top four tuned up a fourth (G C E A against D G B E), so
 * its shape for a chord is the top of the guitar shape for the chord a fourth lower.
 */
function ukuleleShape(root: number, quality: string, tuning: Tuning): ChordShape | null {
  const up = tuning.strings[tuning.strings.length - 1] - STANDARD[5];
  const guitar = guitarShape((((root - up) % 12) + 12) % 12, quality);
  if (!guitar) return null;
  const frets = guitar.frets.slice(2);
  const barre = guitar.barre !== undefined && frets[0] === guitar.barre && frets[3] === guitar.barre ? guitar.barre : undefined;
  return { frets, ...(barre !== undefined ? { barre } : {}) };
}

function guitarShape(root: number, quality: string, tuning?: Tuning): ChordShape | null {
  let shape: ChordShape | null = OPEN[`${root}:${quality}`] ? { frets: OPEN[`${root}:${quality}`] } : null;
  if (!shape) {
    const eFret = (root - 4 + 12) % 12;
    const aFret = (root - 9 + 12) % 12;
    const e = E_FORM[quality];
    const a = A_FORM[quality];
    // Prefer the form lower on the neck; fret 0 means the open E or A shape itself.
    const options: ChordShape[] = [];
    if (e) options.push(moved(e, eFret));
    if (a) options.push(moved(a, aFret));
    if (e && eFret === 0) options.push(moved(e, 12));
    if (a && aFret === 0) options.push(moved(a, 12));
    options.sort((x, y) => lowestFret(x) - lowestFret(y));
    shape = options[0] ?? null;
  }
  if (!shape) return null;
  return tuning && tuning.strings.length === 6 ? retune(shape, tuning) : shape;
}

function lowestFret(s: ChordShape): number {
  const held = s.frets.filter((f) => f > 0);
  return held.length ? Math.min(...held) : 0;
}

/** The same notes in another six-string tuning: strings tuned lower are fretted higher, or muted when out of reach. */
function retune(shape: ChordShape, tuning: Tuning): ChordShape {
  if (tuning.strings.every((m, i) => m === STANDARD[i])) return shape;
  const frets = shape.frets.map((f, i) => {
    if (f < 0) return -1;
    const fret = f + STANDARD[i] - tuning.strings[i];
    return fret < 0 || fret > MAX_FRET ? -1 : fret;
  });
  // A string tuned down may need a fret out of the hand's reach: leave it out then.
  frets.forEach((f, i) => {
    const others = frets.filter((g, j) => j !== i && g > 0);
    if (f > 0 && others.length && f - Math.min(...others) > HAND_SPAN - 1) frets[i] = -1;
  });
  return { frets, ...(shape.barre !== undefined && frets.some((f) => f === shape.barre) ? { barre: shape.barre } : {}) };
}

/** The first fret a diagram shows: 1 for shapes near the nut, else the lowest fret held. */
export function diagramStart(shape: ChordShape, rows = 4): number {
  const held = shape.frets.filter((f) => f > 0);
  if (!held.length || Math.max(...held) <= rows) return 1;
  return Math.min(...held);
}

/** Whether a part shows chord diagrams above its chord symbols. */
export function showsDiagrams(part: Pick<Part, 'chordDiagrams'>): boolean {
  return !!part.chordDiagrams;
}

// --- Slash notation --------------------------------------------------------------------------------

/** How a bar is shown: as written, beat slashes (one per beat), or rhythm slashes (the rhythm with slash heads). */
export function slashOf(measure: Measure | undefined): SlashKind | null {
  return measure?.slash ?? null;
}

/**
 * Set (or with `kind` null, clear) slashes on bars `from` to `to` of the given parts. When every
 * bar already shows `kind`, they go back to notes: the key toggles.
 */
export function setSlashes(src: Score, partIds: string[], from: number, to: number, kind: SlashKind | null): Score | null {
  const parts = src.parts.filter((p) => partIds.includes(p.id));
  if (!parts.length || from > to) return null;
  const all = parts.every((p) => p.measures.slice(from, to + 1).every((m) => m.slash === kind));
  const next = all ? null : kind;
  const score: Score = { ...src, parts: src.parts.map((p) => ({ ...p })) };
  for (const part of score.parts) {
    if (!partIds.includes(part.id)) continue;
    part.measures = part.measures.map((m, i) => {
      if (i < from || i > to) return m;
      const copy = { ...m };
      // Bar repeats: slashes in place of a repeat sign, not both.
      if (next) delete copy.barRepeat;
      if (next) copy.slash = next;
      else delete copy.slash;
      return copy;
    });
  }
  return score;
}

// --- Part settings -----------------------------------------------------------------------------------

export interface GuitarOptions {
  tab?: TabMode | null;
  tuning?: string | null;
  chordDiagrams?: boolean;
}

/** Change a part's tablature, tuning or chord diagrams. Null when nothing changes. */
export function setGuitarOptions(src: Score, partId: string, patch: GuitarOptions): Score | null {
  const idx = src.parts.findIndex((p) => p.id === partId);
  if (idx < 0) return null;
  const part: Part = { ...src.parts[idx] };
  const before = JSON.stringify([part.tab, part.tuning, part.chordDiagrams]);
  if ('tab' in patch) {
    if (patch.tab && isFretted(part.instrument)) part.tab = patch.tab;
    else delete part.tab;
  }
  if ('tuning' in patch) {
    if (patch.tuning && tuningsFor(part.instrument).some((t) => t.id === patch.tuning)) part.tuning = patch.tuning;
    else delete part.tuning;
  }
  if ('chordDiagrams' in patch) {
    if (patch.chordDiagrams) part.chordDiagrams = true;
    else delete part.chordDiagrams;
  }
  if (JSON.stringify([part.tab, part.tuning, part.chordDiagrams]) === before) return null;
  const parts = [...src.parts];
  parts[idx] = part;
  return { ...src, parts };
}

/**
 * Tidy string numbers read from a file with tablature (where every note names its string): keep a
 * single note's string only where it differs from the one tablature would choose. Chords lose it.
 * `tuning` is the part's own, or the one a capo makes of it.
 */
export function dropDefaultStrings(part: Part, tuning = tuningOf(part)): void {
  if (!tabMode(part)) return;
  for (const measure of part.measures)
    for (const events of [measure.events, measure.voice2, measure.voice3, measure.voice4])
      for (const ev of events ?? []) {
        if (!ev.stringNo) continue;
        if (ev.pitches.length !== 1 || fretChord(ev.pitches, tuning)[0]?.string === ev.stringNo) delete ev.stringNo;
      }
  // Guitar techniques: strings read note by note are kept only where they differ from the ones worked out.
  for (const measure of part.measures)
    for (const events of [measure.events, measure.voice2, measure.voice3, measure.voice4])
      for (const ev of events ?? []) {
        const strings = ev.gtr?.strings;
        if (!ev.gtr || !strings) continue;
        const auto = fretChord(ev.pitches, tuning, ev.stringNo);
        if (strings.length !== ev.pitches.length || strings.every((s, i) => !s || auto[i]?.string === s)) delete ev.gtr.strings;
        if (!Object.keys(ev.gtr).length) delete ev.gtr;
      }
}
