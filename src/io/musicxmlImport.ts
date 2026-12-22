/**
 * MusicXML import (score-partwise). Reads what Cadenza can show and reports what it had to leave out.
 */
import { barCapacity, barTicks, durTicks, eventTicks, type BarTime, GRID, MAX_TUPLET_DEPTH, scaleByTuplets, snap, TICKS_PER_QUARTER, TUPLET_RATIOS, valueForTicks } from '../model/durations';
import { kindText, stepText } from '../model/chords';
import { buildMeasure, type NoteMarks, type RawNote, type RawTuplet } from '../model/edit';
import { guessInstrument, instrumentFromName, type Transposition } from '../model/instruments';
import { drumEntry, drumKit, drumSoundFor, guessPercussion, pitchForGm, soundForGm, type DrumKit } from '../model/percussion';
import { concertKeyOf, displayScore, isOctaveOnly, partToConcert, transpositionOf, useConcertClef } from '../model/written';
import { REPEAT_SPANS } from '../model/barRepeats';
import { settleReadRepeats, type BarChord } from '../model/barRepeatEdits';
import { tidyEngraving } from '../model/stems';
import { quarterAlter } from '../model/accidentals';
import { clampKey } from '../model/pitch';
import { clone, emptyMeasure, instrumentBlocks, pickupTicks, timeAt, uid } from '../model/score';
import { EXTRA_VOICES, setVoiceEvents, VOICES } from '../model/voices';
// Staves: cross-staff notes and cues.
import { CUE_LABEL_PREFIX, markCueRests } from '../model/staves';
import { normalizeSpans } from '../model/spans';
import { normalizeGliss } from '../model/gliss';
import { hideOctaves, normalizeLines } from '../model/lines';
import { GRACE_BASES } from '../model/grace';
import type {
  Articulation,
  BarAttrs,
  BarMarker,
  Clef,
  Dots,
  DurationBase,
  Dynamic,
  FreeText,
  GlissStyle,
  GraceNote,
  HairpinKind,
  Lyric,
  Measure,
  Part,
  Pitch,
  Score,
  Step,
  TimeSig,
} from '../model/types';
import { FREE_TEXT_PREFIX, TYPE_NAMES } from './musicxmlExport';
import { MOVEMENT_TITLE_ID } from './musicxmlExport';
import { tempoEffect } from '../model/tempo';
import { barMarkers, writeMarkers } from '../model/structure';
import { rehearsalLetter } from '../model/textmarks';
import type { BarRepeat, NoteEvent, NoteHead, OctaveLine, SlashKind, TabMode } from '../model/types';
// Drag items
import type { ItemOffsets, Offset, OffsetKind } from '../model/types';
import { capoTuning } from '../model/chordView';
import { readCapo, readChordViews } from './chordViewXml';
import { dropDefaultStrings, isFretted, isFrettedBass, tuningOf, tuningsFor } from '../model/guitar';
// Guitar techniques
import { readGuitarTech, readTabString, settleGuitarTech } from './guitarXml';
// Theory tools: figured bass and Roman numerals.
import { readFiguredBass, readRoman } from './theoryXml';
import { creditTitle, readTitleDetails } from './titleXml';
import { migrateLayouts, SCORE_LAYOUT, setStaffGap, setSystemGap, STAFF_DISTANCE_BASE, SYSTEM_DISTANCE_BASE } from '../model/layouts';

const DYNAMIC_NAMES: Record<string, Dynamic> = {
  pppp: 'pppp', ppp: 'ppp', pp: 'pp', p: 'p', mp: 'mp', mf: 'mf', f: 'f', ff: 'ff', fff: 'fff', ffff: 'ffff',
  sf: 'sf', sfz: 'sfz', rfz: 'rfz', fp: 'fp',
  // Close enough to read as one of the above (a warning says so).
  pppppp: 'pppp', ppppp: 'pppp', fffff: 'ffff', ffffff: 'ffff', sffz: 'sfz', fz: 'sfz', rf: 'rfz', sfp: 'fp', sfpp: 'fp', sfzp: 'fp',
};

const ARTICULATION_TAGS: [tag: string, mark: Articulation][] = [
  ['staccato', 'staccato'],
  ['staccatissimo', 'staccato'],
  ['tenuto', 'tenuto'],
  ['accent', 'accent'],
  ['strong-accent', 'marcato'],
  ['fermata', 'fermata'],
  ['trill-mark', 'trill'],
  ['up-bow', 'upbow'],
  ['down-bow', 'downbow'],
  // Lines and ornaments
  ['mordent', 'mordent'],
  ['inverted-mordent', 'invmordent'],
  ['turn', 'turn'],
  ['inverted-turn', 'invturn'],
  ['breath-mark', 'breath'],
  ['caesura', 'caesura'],
  ['falloff', 'fall'],
  ['doit', 'doit'],
  ['scoop', 'scoop'],
  ['plop', 'plop'],
];

const TYPE_BASES: Record<string, DurationBase> = Object.fromEntries(
  Object.entries(TYPE_NAMES).map(([base, name]) => [name, base as DurationBase]),
);

export interface ImportResult {
  score: Score;
  /** Things in the file this app could not represent. */
  warnings: string[];
}

function child(el: Element, name: string): Element | null {
  for (const c of Array.from(el.children)) if (c.tagName === name) return c;
  return null;
}

function text(el: Element | null | undefined, name: string): string | null {
  const c = el ? child(el, name) : null;
  return c?.textContent?.trim() ?? null;
}

function num(el: Element | null | undefined, name: string): number | null {
  const t = text(el, name);
  if (t === null || t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

function clefFrom(el: Element, counts: Dropped): Clef {
  const sign = text(el, 'sign');
  const line = num(el, 'line');
  const octave = num(el, 'clef-octave-change') ?? 0;
  if (sign === 'G' && octave === -1) return 'treble8vb';
  // Other octave clefs (treble 8va, bass 8vb...) are drawn without their small number.
  if (octave && sign !== 'percussion' && sign !== 'TAB') counts.clefs += 1;
  if (sign === 'percussion') return 'percussion';
  if (sign === 'F') return 'bass';
  if (sign === 'C') return line === 4 ? 'tenor' : 'alto';
  return 'treble';
}

function validTime(beats: number | null, beatType: number | null): TimeSig | null {
  if (!beats || !beatType || beats < 1 || beats > 32) return null;
  if (![1, 2, 4, 8, 16, 32].includes(beatType)) return null;
  return { beats, beatType };
}

/** Which staff of a part an element is on, from its <staff> number. */
function staffOf(el: Element, staves: number): number {
  return Math.max(0, Math.min(staves - 1, (num(el, 'staff') ?? 1) - 1));
}

function readPitch(el: Element): Pitch {
  // Percussion: an unpitched note is read by its place on the staff (the middle line when not given).
  if (el.tagName === 'unpitched') {
    return { step: (text(el, 'display-step') ?? 'B') as Step, alter: 0, octave: num(el, 'display-octave') ?? 4 };
  }
  return {
    step: (text(el, 'step') ?? 'C') as Step,
    // Semitones, or halves for quarter-tones (finer microtones go to the nearest one).
    alter: Math.max(-2, Math.min(2, Math.round((num(el, 'alter') ?? 0) * 2) / 2)) || 0,
    octave: num(el, 'octave') ?? 4,
  };
}

// --- Percussion: unpitched notes, noteheads, drum sounds ---------------------------------------------

/** The <pitch> or <unpitched> of a <note>. */
function pitchElOf(note: Element): Element | null {
  return child(note, 'pitch') ?? child(note, 'unpitched');
}

const HEAD_NAMES: Record<string, NoteHead> = { x: 'x', cross: 'x', 'circle-x': 'circle-x', diamond: 'diamond', slash: 'slash', triangle: 'triangle' };

/** A percussion staff being read: its drum map and the General MIDI key of each of the part's <score-instrument> ids. */
interface PercRead {
  kit: DrumKit;
  gm: Map<string, number>;
}

/**
 * A note's pitch with its notehead. On a percussion staff, a note whose <instrument> names a sound
 * the drum map has goes where the map writes that sound; one-line staves put every note on the line.
 */
function notePitch(note: Element, pitchEl: Element, perc: PercRead | null): Pitch {
  const pitch = readPitch(pitchEl);
  const head = HEAD_NAMES[text(note, 'notehead') ?? ''];
  if (head) pitch.head = head;
  // Courtesy accidentals: one in parentheses, brackets or editorial is bracketed; a cautionary one is forced to show.
  const acc = child(note, 'accidental');
  // Quarter-tones: some files name the accidental but leave the fraction out of <alter>.
  const quarter = quarterAlter(acc?.textContent?.trim());
  if (quarter !== undefined && Number.isInteger(pitch.alter)) pitch.alter = quarter;
  if (acc && ['parentheses', 'bracket', 'editorial'].some((a) => acc.getAttribute(a) === 'yes')) pitch.courtesy = 'bracketed';
  else if (acc?.getAttribute('cautionary') === 'yes') pitch.courtesy = 'show';
  if (!perc) return pitch;
  const gm = perc.gm.get(child(note, 'instrument')?.getAttribute('id') ?? '');
  const placed = drumSoundFor(perc.kit, pitch, pitch.head);
  if (gm !== undefined && placed?.gm !== gm && soundForGm(perc.kit, gm)) return pitchForGm(perc.kit, gm);
  return perc.kit.lines === 1 ? drumEntry(perc.kit, pitch) : { ...pitch, alter: 0 };
}

/** The General MIDI percussion key of each <score-instrument> of a <score-part>, from <midi-unpitched> (1-based). */
function unpitchedKeys(scorePart: Element): Map<string, number> {
  const out = new Map<string, number>();
  for (const mi of Array.from(scorePart.getElementsByTagName('midi-instrument'))) {
    const key = num(mi, 'midi-unpitched');
    if (key !== null) out.set(mi.getAttribute('id') ?? '', key - 1);
  }
  return out;
}

// --- Grace notes -------------------------------------------------------------------------------

/** Read a <note> holding <grace/>: a new grace note, or one more pitch of the last one (a chord). */
function readGrace(el: Element, graceEl: Element, pending: (GraceNote[] | undefined)[], li: number, perc: PercRead | null = null): void {
  const pitchEl = pitchElOf(el);
  if (!pitchEl) return;
  const pitch = notePitch(el, pitchEl, perc);
  const list = (pending[li] ??= []);
  const last = list[list.length - 1];
  if (child(el, 'chord') && last) {
    last.pitches.push(pitch);
    return;
  }
  const grace: GraceNote = { id: uid(), base: TYPE_BASES[text(el, 'type') ?? ''] ?? '8', pitches: [pitch] };
  if (!GRACE_BASES.includes(grace.base)) grace.base = '8';
  if (graceEl.getAttribute('slash') === 'yes') grace.slash = true;
  list.push(grace);
}

// --- Lyrics and chord symbols ---

/**
 * Verse `verse` (1–5) of a note's lyrics. Verse 1 falls back to the first lyric that is not numbered
 * as another verse (files may name verses rather than number them).
 */
function readLyric(note: Element, verse = 1): Lyric | undefined {
  const lyrics = Array.from(note.children).filter((c) => c.tagName === 'lyric');
  const numbered = (l: Element) => /^[2-5]$/.test(l.getAttribute('number') ?? '');
  const el =
    verse > 1
      ? lyrics.find((l) => l.getAttribute('number') === String(verse))
      : (lyrics.find((l) => (l.getAttribute('number') ?? '1') === '1') ?? lyrics.find((l) => !numbered(l)));
  if (!el) return undefined;
  // Syllables joined by an elision share one note: "sing‿a".
  const words = Array.from(el.children).filter((c) => c.tagName === 'text').map((t) => t.textContent?.trim() ?? '');
  const syllabic = text(el, 'syllabic');
  const joined = words.filter(Boolean).join('‿');
  if (!joined) return undefined;
  return syllabic === 'begin' || syllabic === 'middle' ? { text: joined, hyphen: true } : { text: joined };
}

/** A <harmony> as typed text: root, quality (the kind's own text when given) and bass. */
function readHarmony(el: Element): string {
  const kindEl = child(el, 'kind');
  const kind = kindEl?.textContent?.trim() ?? 'major';
  const kindLabel = kindEl?.getAttribute('text');
  const rootEl = child(el, 'root');
  if (kind === 'none' || !rootEl) return kindLabel || (kind === 'none' ? 'N.C.' : '');
  const step = (parent: Element, tag: string) => {
    const given = child(parent, `${tag}-step`)?.getAttribute('text');
    return given ?? stepText(text(parent, `${tag}-step`) ?? 'C', num(parent, `${tag}-alter`) ?? 0);
  };
  const degrees = Array.from(el.children)
    .filter((c) => c.tagName === 'degree')
    .map((d) => {
      const value = text(d, 'degree-value') ?? '';
      const alter = num(d, 'degree-alter') ?? 0;
      const sign = alter > 0 ? '#' : alter < 0 ? 'b' : '';
      const type = text(d, 'degree-type');
      return type === 'subtract' ? `no${value}` : type === 'add' ? `add${sign}${value}` : `${sign}${value}`;
    })
    .join('');
  const bassEl = child(el, 'bass');
  return `${step(rootEl, 'root')}${kindLabel ?? kindText(kind)}${degrees}${bassEl ? `/${step(bassEl, 'bass')}` : ''}`;
}

/** Put chord symbols on the voice-1 note or rest sounding at their moment. */
function placeHarmonies(measure: Measure, time: BarTime, harmonies: { tick: number; text: string }[] = []): void {
  const cap = barCapacity(time);
  for (const h of harmonies) {
    if (!h.text) continue;
    let pos = 0;
    for (const ev of measure.events) {
      const len = eventTicks(ev, cap);
      if (h.tick < pos + len || ev === measure.events[measure.events.length - 1]) {
        ev.chordSymbol ??= h.text;
        break;
      }
      pos += len;
    }
  }
}

// --- Text and string markings ---------------------------------------------------------------------

/** Something to put on the voice-1 note or rest at a moment of a bar (tempo, expression, pizz.). */
interface MomentText {
  tick: number;
  set: (ev: NoteEvent) => void;
}

function placeMoments(measure: Measure, time: BarTime, items: MomentText[] = []): void {
  const cap = barCapacity(time);
  for (const item of items) {
    let pos = 0;
    for (const ev of measure.events) {
      const len = eventTicks(ev, cap);
      if (item.tick < pos + len || ev === measure.events[measure.events.length - 1]) {
        item.set(ev);
        break;
      }
      pos += len;
    }
  }
}

/**
 * Words in a <direction>: pizz. and arco (or a <sound pizzicato>), tempo text (bold, or words that
 * change the tempo, or a metronome mark after the start) and expression text (the rest).
 */
function readDirectionText(el: Element, atStart: boolean): ((ev: NoteEvent) => void) | null {
  const wordEls = Array.from(el.getElementsByTagName('words'));
  let words = wordEls
    .map((w) => w.textContent ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  const sound = child(el, 'sound');
  const pizzicato = sound?.getAttribute('pizzicato');
  const pizzOff = relOffset(wordEls[0]);
  if (/^(pizz\.?|pizzicato)$/i.test(words) || (!words && pizzicato === 'yes')) return (ev) => (addOffset(ev, 'pizz', pizzOff), (ev.pizz = 'pizz'));
  if (/^arco\.?$/i.test(words) || (!words && pizzicato === 'no')) return (ev) => (addOffset(ev, 'pizz', pizzOff), (ev.pizz = 'arco'));
  const metronome = el.getElementsByTagName('metronome')[0];
  const perMinute = metronome ? num(metronome, 'per-minute') : null;
  if (perMinute && !/=/.test(words) && (words || !atStart)) {
    const unit = text(metronome, 'beat-unit');
    const sign = unit === 'half' ? '𝅗𝅥' : unit === 'eighth' ? '♪' : '♩';
    const dot = child(metronome, 'beat-unit-dot') ? '.' : '';
    words = `${words}${words ? ' ' : ''}${sign}${dot} = ${perMinute}`;
  }
  if (!words) return null;
  const bold = wordEls.some((w) => w.getAttribute('font-weight') === 'bold');
  const italic = wordEls.some((w) => w.getAttribute('font-style') === 'italic');
  const tempo = bold || (!italic && (!!tempoEffect(words) || !!perMinute || sound?.hasAttribute('tempo')));
  // Drag items: a hand offset on the words.
  const off = relOffset(wordEls[0]);
  return tempo
    ? (ev) => {
        if (!ev.tempoText) addOffset(ev, 'tempo', off);
        ev.tempoText ??= words;
      }
    : (ev) => {
        if (!ev.exprText) addOffset(ev, 'expr', off);
        ev.exprText ??= words;
      };
}

// --- Drag items: relative-x / relative-y (tenths, up positive) read as hand offsets (staff spaces, down positive).
function relOffset(el: Element | undefined | null): Offset | undefined {
  if (!el) return undefined;
  const dx = Math.round(Number(el.getAttribute('relative-x') ?? 0)) / 10 || 0;
  const dy = -Math.round(Number(el.getAttribute('relative-y') ?? 0)) / 10 || 0;
  return dx || dy ? { dx, dy } : undefined;
}

function addOffset(ev: { offsets?: ItemOffsets }, kind: OffsetKind, off: Offset | undefined): void {
  if (off) ev.offsets = { ...(ev.offsets ?? {}), [kind]: off };
}

/** The relative-y of each verse's lyric on a note, as offsets. */
function lyricOffsets(note: Element): ItemOffsets | undefined {
  const out: ItemOffsets = {};
  for (const l of Array.from(note.children).filter((c) => c.tagName === 'lyric')) {
    const n = Number(l.getAttribute('number') ?? '1');
    const off = relOffset(l);
    const kind = n === 1 || !Number.isInteger(n) ? 'lyric' : n >= 2 && n <= 5 ? (`lyric${n}` as OffsetKind) : null;
    if (off && kind) out[kind] = { dx: 0, dy: off.dy };
  }
  return Object.keys(out).length ? out : undefined;
}

/** Rehearsal marks that read as the next letter in turn are kept as automatic (empty) marks. */
function autoRehearsals(bars: BarAttrs[]): void {
  let next = 0;
  for (const bar of bars) {
    if (bar.rehearsal === undefined) continue;
    if (bar.rehearsal === rehearsalLetter(next)) bar.rehearsal = '';
    next += 1;
  }
}

// --- Bar structure: repeats, endings and jump markings ------------------------------------------

interface OpenEnding {
  at: { numbers: number[]; from: number } | null;
}

/** Ending numbers as written: "1", "1, 2", "1 2". */
function endingNumbers(value: string | null): number[] {
  return [...new Set((value ?? '').split(/[\s,]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 100))].sort((a, b) => a - b);
}

function readBarline(el: Element, m: number, bars: BarAttrs[], ending: OpenEnding, lastBar: boolean): void {
  const bar = bars[m];
  const location = el.getAttribute('location') ?? 'right';
  const style = text(el, 'bar-style');
  const repeat = child(el, 'repeat');
  const direction = repeat?.getAttribute('direction');
  if (direction === 'forward') bar.repeatStart = true;
  if (direction === 'backward') {
    bar.repeatEnd = true;
    const times = Number(repeat?.getAttribute('times'));
    if (Number.isInteger(times) && times > 2) bar.repeatTimes = Math.min(9, times);
  }
  if (location === 'right' && !repeat && (style === 'light-light' || (style === 'light-heavy' && !lastBar))) bar.barline = 'double';
  const endingEl = child(el, 'ending');
  if (!endingEl) return;
  const numbers = endingNumbers(endingEl.getAttribute('number'));
  if (!numbers.length) return;
  if (endingEl.getAttribute('type') === 'start') {
    ending.at = { numbers, from: m };
    bar.ending = { numbers };
    return;
  }
  const from = ending.at && ending.at.numbers.join() === numbers.join() ? ending.at.from : m;
  for (let i = from; i <= m; i++) bars[i].ending = { numbers: [...numbers] };
  ending.at = null;
}

/** A segno, coda or jump from a <direction> (or a bare <sound>): the <sound> attributes first, then the words. */
function readMarker(el: Element): BarMarker | null {
  const sound = el.tagName === 'sound' ? el : child(el, 'sound');
  const words = Array.from(el.getElementsByTagName('words'))
    .map((w) => w.textContent ?? '')
    .join(' ')
    .trim()
    .toLowerCase();
  const has = (attr: string) => !!sound?.hasAttribute(attr);
  const alFine = /al\s*fine/.test(words);
  const alCoda = /al\s*coda/.test(words);
  if (has('dacapo') || /^d\.\s*c\.|^da capo/.test(words)) return alFine ? 'dcalfine' : alCoda ? 'dcalcoda' : 'dc';
  if (has('dalsegno') || /^d\.\s*s\.|^dal segno/.test(words)) return alFine ? 'dsalfine' : alCoda ? 'dsalcoda' : 'ds';
  if (has('tocoda') || /^to coda/.test(words)) return 'tocoda';
  if (has('fine') || words === 'fine') return 'fine';
  if (has('segno') || el.getElementsByTagName('segno').length) return 'segno';
  if (has('coda') || el.getElementsByTagName('coda').length) return 'coda';
  return null;
}

// --- Nested tuplets --------------------------------------------------------------------------

/** A <tuplet> bracket being read: its number, and its ratio once known (given, or worked out). */
interface Bracket {
  number: string;
  actual?: number;
  normal?: number;
  /** A nested bracket: which nested group of the outer tuplet it is, and the time modification of its first note. */
  group?: number;
  combined?: [number, number];
}

/** An outer tuplet being read on one voice, with any tuplets nested in it. */
interface OpenTuplet {
  raw: RawTuplet;
  /** How long its notes have lasted so far, in ticks. */
  real: number;
  /** The brackets open now, outermost first. */
  brackets: Bracket[];
  outer: Bracket;
  nested: { member: RawTuplet['members'][number]; bracket: Bracket }[];
  groups: number;
  /** No <tuplet> bracket started it: it ends where the ratio changes (or, in files without brackets, on the beat). */
  implicit: boolean;
  bad: boolean;
  /** Text leftovers: a two-note tremolo (2:1), closed by its tremolo stop. */
  pair?: boolean;
}

function readBracket(el: Element): Bracket {
  const count = (name: string) => {
    const n = Number(el.getElementsByTagName(name)[0]?.getElementsByTagName('tuplet-number')[0]?.textContent);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  };
  return { number: el.getAttribute('number') ?? '1', actual: count('tuplet-actual'), normal: count('tuplet-normal') };
}

/**
 * A tuplet as read, checked: every ratio known and on offer, nested pairs that land on whole ticks,
 * and notes that add up to what the file says they last. Null when it has to be rounded instead.
 */
function finishTuplet(open: OpenTuplet): RawTuplet | null {
  const { outer } = open;
  const pairOk = !!open.pair && outer.actual === 2 && outer.normal === 1 && !open.nested.length;
  if (open.bad || !outer.actual || !outer.normal || (TUPLET_RATIOS[outer.actual] !== outer.normal && !pairOk)) return null;
  for (const { member, bracket } of open.nested) {
    if (!bracket.actual || !bracket.normal) {
      // Worked out from the time modification of its first note, which multiplies both ratios.
      const [a, n] = bracket.combined ?? [0, 0];
      if (a % outer.actual || n % outer.normal) return null;
      bracket.actual = a / outer.actual;
      bracket.normal = n / outer.normal;
    }
    if (TUPLET_RATIOS[bracket.actual] !== bracket.normal) return null;
    member.nest = { group: bracket.group ?? 0, actual: bracket.actual, normal: bracket.normal };
  }
  const raw: RawTuplet = { ...open.raw, actual: outer.actual, normal: outer.normal };
  const written = raw.members.reduce((sum, m) => sum + scaleByTuplets(durTicks(m.base, m.dots), m.nest ? [m.nest] : []), 0);
  const real = scaleByTuplets(written, [raw]);
  if (real % GRID !== 0 || Math.abs(real - open.real) > raw.members.length) return null;
  // 64th notes: in a quadruplet (and a few nested tuplets) they would land between ticks.
  if (!raw.members.every((m) => Number.isInteger(scaleByTuplets(durTicks(m.base, m.dots), m.nest ? [raw, m.nest] : [raw])))) return null;
  return raw;
}

/** Things in the file that could not be kept, counted while reading. */
interface Dropped {
  voices: number;
  tuplets: number;
  grace: number;
  clefs: number;
  /** Dynamics read as the nearest one the app has (sffz as sfz...). */
  dynamics: number;
  /** Notes in values finer than the 64th grid, rounded to it; and those of them left out. */
  short: number;
  shortLeftOut: number;
}

/**
 * Read one <part>. The first part sets the time and key signatures in `bars`; later parts follow them.
 * A part with several staves (a piano) becomes one braced part per staff.
 */
function readPart(
  partEl: Element,
  partNo: number,
  name: string,
  bars: BarAttrs[],
  counts: Dropped,
  hasBrackets: boolean,
  unpitched: Map<string, number> = new Map(),
): { parts: Part[]; tempo: number | null; transposition: Transposition | null } {
  let tempo: number | null = null;
  // Transposing instruments: the part's <transpose>, written to sounding (its notes and key are written pitch).
  let transposition: Transposition | null = null;
  const measureEls = Array.from(partEl.children).filter((c) => c.tagName === 'measure');
  // Stems and beams: a part whose notes carry <beam> says how all its notes are beamed.
  const fileBeams = Array.from(partEl.getElementsByTagName('note')).some((n) => !child(n, 'grace') && !!child(n, 'beam'));
  let divisions = 1;
  let time: TimeSig = { beats: 4, beatType: 4 };
  let staves = 1;
  const clefs: Clef[] = [];
  // Percussion: staff lines per staff (<staff-lines>), and the drum map of each percussion staff.
  const lines: number[] = [];
  const percOf = (staffIdx: number): PercRead | null => {
    if ((current[staffIdx] ?? clefs[staffIdx]) !== 'percussion' || staves > 1) return null;
    const kit = drumKit(guessPercussion(name, lines[staffIdx] ?? 5));
    return kit ? { kit, gm: unpitched } : null;
  };
  // The first four voices met on each staff become voices 1 to 4. Notes and tuplets are collected
  // per "lane": staff * VOICES.length + voice slot.
  const voicesSeen = new Map<number, string[]>();
  // Staves: the staff each voice was first met on (a note of it on another staff crosses staves),
  // and a cue label waiting for the next cue note on its staff.
  const voiceHome = new Map<string, number>();
  const pendingCueLabel: (string | undefined)[] = [];
  const staffMeasures: RawNote[][][] = [];
  const staffTuplets: RawTuplet[][][] = [];
  const staffHarmonies: { tick: number; text: string }[][][] = [];
  const staffTexts: MomentText[][][] = [];
  const staffFree: Omit<FreeText, 'id'>[][][] = [];
  // Dynamics and hairpins arrive as separate "directions": they wait here for the next note on their staff.
  const pendingDynamic: (Dynamic | undefined)[] = [];
  const pendingHairpin: (HairpinKind | undefined)[] = [];
  // Drag items: hand offsets of the waiting dynamic and hairpin.
  const pendingOffsets: (ItemOffsets | undefined)[] = [];
  const lastPitched: (NoteMarks | undefined)[] = [];
  const times: TimeSig[] = [];
  // Bar structure: each staff's clef as it goes, its changes by bar, and the ending bracket still open.
  const current: Clef[] = [];
  const clefChanges: Clef[][] = [];
  // Clef changes in the middle of a bar, per staff and bar.
  const midClefs: { tick: number; clef: Clef }[][][] = [];
  const ending: OpenEnding = { at: null };
  // Guitar and rhythm section: what each staff says about tablature, and its slash bars.
  const tabRead = newTabRead();
  const repeatRuns: (RepeatRun | undefined)[] = [];
  const repeatAt: BarRepeat[][] = [];

  measureEls.forEach((measureEl, m) => {
    if (partNo === 0) bars[m] = {};
    else if (!bars[m]) bars[m] = {};
    // Signatures first, so the bar length is right before notes are placed.
    for (const attrs of Array.from(measureEl.children).filter((c) => c.tagName === 'attributes')) {
      const d = num(attrs, 'divisions');
      if (d && d > 0) divisions = d;
      const s = num(attrs, 'staves');
      if (s && s > 0) staves = Math.min(4, s);
      const timeEl = child(attrs, 'time');
      const t = timeEl ? validTime(num(timeEl, 'beats'), num(timeEl, 'beat-type')) : null;
      // Common and cut time: the symbol only where it means 4/4 or 2/2.
      const symbol = timeEl?.getAttribute('symbol');
      if (t && symbol === 'common' && t.beats === 4 && t.beatType === 4) t.symbol = 'common';
      if (t && symbol === 'cut' && t.beats === 2 && t.beatType === 2) t.symbol = 'cut';
      if (t && partNo === 0) {
        time = t;
        bars[m].time = t;
      }
      for (const details of Array.from(attrs.children).filter((c) => c.tagName === 'staff-details')) {
        const n = num(details, 'staff-lines');
        if (n !== null) lines[Math.max(0, Number(details.getAttribute('number') ?? '1') - 1)] = n;
      }
      const transposeEl = child(attrs, 'transpose');
      if (transposeEl && !transposition) transposition = readTranspose(transposeEl);
      const keyEl = child(attrs, 'key');
      const fifths = keyEl ? num(keyEl, 'fifths') : null;
      if (fifths !== null && partNo === 0) bars[m].key = clampKey(concertKeyOf(clampKey(fifths), transposition));
    }
    // Later parts follow the bar lengths set by the first part.
    if (partNo > 0) time = timeAt({ bars }, m);
    const cap = barTicks(time);
    const toTicks = (div: number) => (div * TICKS_PER_QUARTER) / divisions;
    const perStaff: RawNote[][] = [];
    const perStaffTuplets: RawTuplet[][] = [];
    const perStaffHarmonies: { tick: number; text: string }[][] = [];
    const perStaffTexts: MomentText[][] = [];
    const perStaffFree: Omit<FreeText, 'id'>[][] = [];
    // Theory tools: figured bass waiting for the note after it (several in a row share one note: 4-3).
    let pendingFigures: string[] = [];
    const lastNote: (RawNote | RawTuplet['members'][number] | undefined)[] = [];
    // The tuplet being collected on each voice, and how long its notes have lasted so far.
    const openTuplet: (OpenTuplet | undefined)[] = [];
    const closeTuplet = (li: number) => {
      const open = openTuplet[li];
      openTuplet[li] = undefined;
      if (!open) return;
      const raw = finishTuplet(open);
      if (raw) (perStaffTuplets[li] ??= []).push(raw);
      else counts.tuplets += open.raw.members.length;
    };
    let pos = 0;
    let furthest = 0;
    // Grace notes read on each voice, waiting for the note they lead into.
    const pendingGrace: (GraceNote[] | undefined)[] = [];
    // Staves: where each voice has got to in this bar, and whether its last note crossed staves.
    const laneEnd = new Map<string, number>();
    const lastCross = new Map<string, 'up' | 'down' | undefined>();

    for (const el of Array.from(measureEl.children)) {
      // --- Bar structure: clef changes, repeat barlines and endings, jump markings.
      if (el.tagName === 'attributes') {
        readTabAttributes(el, tabRead);
        readRepeatStyles(el, repeatRuns, staves);
        for (const clefEl of Array.from(el.children).filter((c) => c.tagName === 'clef')) {
          const staffIdx = Math.max(0, Number(clefEl.getAttribute('number') ?? '1') - 1);
          const clef = clefFrom(clefEl, counts);
          if (clefs[staffIdx] === undefined) {
            clefs[staffIdx] = clef;
            current[staffIdx] = clef;
          } else if (current[staffIdx] !== clef) {
            // A change at the very start of a bar belongs to it, one at its end to the next bar, and one
            // in between stays where it is, drawn small before the note there.
            const tick = snap(pos);
            if (tick > 0 && tick < cap) ((midClefs[staffIdx] ??= [])[m] ??= []).push({ tick, clef });
            else (clefChanges[staffIdx] ??= [])[tick <= 0 ? m : m + 1] = clef;
            current[staffIdx] = clef;
          }
        }
        continue;
      }
      // --- Page layout: a new system or page here is a break after the bar before.
      if (el.tagName === 'print') {
        const page = el.getAttribute('new-page') === 'yes';
        if ((page || el.getAttribute('new-system') === 'yes') && partNo === 0 && m > 0) bars[m - 1].breakAfter = page ? 'page' : 'system';
        continue;
      }
      if (el.tagName === 'barline') {
        if (partNo === 0) readBarline(el, m, bars, ending, m === measureEls.length - 1);
        continue;
      }
      // Staves: a cue label (written by this app) waits for the cue's first note.
      if (el.tagName === 'direction' && (el.getAttribute('id') ?? '').startsWith(CUE_LABEL_PREFIX)) {
        pendingCueLabel[staffOf(el, staves)] = el.textContent?.trim() || undefined;
        continue;
      }
      let jump = false;
      // Movements: the title of a movement Cadenza wrote (see musicxmlExport movementTitleXml).
      if (el.tagName === 'direction' && el.getAttribute('id')?.startsWith(MOVEMENT_TITLE_ID)) {
        if (partNo === 0 && m > 0) bars[m].movement = { title: el.getElementsByTagName('words')[0]?.textContent?.trim() ?? '' };
        continue;
      }
      if ((el.tagName === 'direction' || el.tagName === 'sound') && partNo === 0) {
        const marker = readMarker(el);
        // A bar may hold several markers (a segno at its start and To Coda at its end).
        if (marker && !barMarkers(bars[m]).includes(marker)) writeMarkers(bars[m], [...barMarkers(bars[m]), marker]);
        jump = !!marker;
      }
      // Text and string markings: rehearsal marks, and words that are not a jump.
      if (el.tagName === 'direction') {
        const rehearsal = el.getElementsByTagName('rehearsal')[0]?.textContent?.trim();
        if (rehearsal && partNo === 0 && bars[m].rehearsal === undefined) {
          bars[m].rehearsal = rehearsal;
          // Drag items: where the mark was moved to.
          addOffset(bars[m], 'rehearsal', relOffset(el.getElementsByTagName('rehearsal')[0]));
        }
        // Text leftovers: staff and system text (ours, or any boxed words).
        const free = !jump && !rehearsal ? readFreeText(el) : null;
        if (free) {
          const tick = Math.max(0, Math.round(pos + toTicks(num(el, 'offset') ?? 0)));
          (perStaffFree[staffOf(el, staves)] ??= []).push({ ...free, tick: Math.min(tick, Math.max(0, cap - 1)) });
        }
        const words = !jump && !rehearsal && !free && readDirectionText(el, m === 0 && pos <= 0);
        if (words) (perStaffTexts[staffOf(el, staves)] ??= []).push({ tick: snap(Math.max(0, pos + toTicks(num(el, 'offset') ?? 0))), set: words });
        // Pedalling: a sustain pedal press, release or change, for the note or rest at that moment.
        const pedalType = el.getElementsByTagName('pedal')[0]?.getAttribute('type');
        const pedal = pedalType === 'start' || pedalType === 'resume' ? 'down' : pedalType === 'stop' || pedalType === 'discontinue' ? 'up' : pedalType === 'change' ? 'change' : null;
        const pedalOff = relOffset(el.getElementsByTagName('pedal')[0]);
        if (pedal) (perStaffTexts[staffOf(el, staves)] ??= []).push({ tick: snap(Math.max(0, pos + toTicks(num(el, 'offset') ?? 0))), set: (ev) => (addOffset(ev, 'pedal', pedalOff), (ev.pedal = pedal)) });
        // Lines and ornaments: an octave line starts at the event here, and stops at the one just before.
        const shiftEl = el.getElementsByTagName('octave-shift')[0];
        if (shiftEl) {
          const type = shiftEl.getAttribute('type');
          const big = Number(shiftEl.getAttribute('size') ?? '8') >= 15;
          const at = snap(Math.max(0, pos + toTicks(num(el, 'offset') ?? 0)));
          const si = staffOf(el, staves);
          if (type === 'down' || type === 'up') {
            const kind: OctaveLine = type === 'down' ? (big ? '15ma' : '8va') : big ? '15mb' : '8vb';
            const octaveOff = relOffset(shiftEl);
            (perStaffTexts[si] ??= []).push({ tick: at, set: (ev) => (addOffset(ev, 'octave', octaveOff), (ev.octave = kind)) });
          } else if (type === 'stop') {
            const stop = { tick: at - 1, set: (ev: NoteEvent) => (ev.octaveEnd = true) };
            if (at > 0) (perStaffTexts[si] ??= []).push(stop);
            else if (m > 0) (staffTexts[si]?.[m - 1] ?? []).push({ ...stop, tick: Number.MAX_SAFE_INTEGER });
          }
        }
      }
      if (el.tagName === 'backup') pos -= toTicks(num(el, 'duration') ?? 0);
      else if (el.tagName === 'forward') pos += toTicks(num(el, 'duration') ?? 0);
      else if (el.tagName === 'figured-bass') {
        const figures = readFiguredBass(el);
        if (figures) pendingFigures.push(figures);
      } else if (el.tagName === 'harmony' && readRoman(el) !== null) {
        const roman = readRoman(el) as string;
        (perStaffTexts[staffOf(el, staves)] ??= []).push({ tick: snap(pos + toTicks(num(el, 'offset') ?? 0)), set: (ev) => (ev.roman ??= roman) });
      } else if (el.tagName === 'harmony') {
        (perStaffHarmonies[staffOf(el, staves)] ??= []).push({ tick: snap(pos + toTicks(num(el, 'offset') ?? 0)), text: readHarmony(el) });
      }
      else if (el.tagName === 'direction' || el.tagName === 'sound') {
        const sound = el.tagName === 'sound' ? el : child(el, 'sound');
        const bpm = Number(sound?.getAttribute('tempo') ?? '') || num(el.getElementsByTagName('metronome')[0], 'per-minute');
        if (bpm && tempo === null) tempo = bpm;
        const onStaff = staffOf(el, staves);
        const dynTag = el.getElementsByTagName('dynamics')[0]?.firstElementChild?.tagName ?? '';
        const dynamic = DYNAMIC_NAMES[dynTag];
        if (dynamic && dynamic !== dynTag) counts.dynamics += 1;
        if (dynamic) pendingDynamic[onStaff] = dynamic;
        // Drag items: a dynamic or hairpin moved by hand.
        const dynamicOff = dynamic && relOffset(el.getElementsByTagName('dynamics')[0]);
        if (dynamicOff) pendingOffsets[onStaff] = { ...(pendingOffsets[onStaff] ?? {}), dynamic: dynamicOff };
        for (const w of Array.from(el.getElementsByTagName('wedge'))) {
          const type = w.getAttribute('type');
          const wedgeOff = type === 'crescendo' || type === 'diminuendo' ? relOffset(w) : undefined;
          if (wedgeOff) pendingOffsets[onStaff] = { ...(pendingOffsets[onStaff] ?? {}), hairpin: wedgeOff };
          if (type === 'crescendo') pendingHairpin[onStaff] = 'cresc';
          else if (type === 'diminuendo') pendingHairpin[onStaff] = 'dim';
          else if (type === 'stop') {
            const target = lastPitched[onStaff];
            if (target) target.hairpinEnd = true;
          }
        }
      } else if (el.tagName === 'note') {
        const graceEl = child(el, 'grace');
        const isChord = !!child(el, 'chord');
        const len = toTicks(num(el, 'duration') ?? 0);
        const voice = text(el, 'voice') ?? '1';
        // Staves: a note on another staff than its voice's, carrying straight on from the voice's last
        // note, is a cross-staff note of that voice (a voice met afresh on another staff is not).
        const writtenStaff = staffOf(el, staves);
        // Guitar and rhythm section: a staff whose notes give frets.
        if (el.getElementsByTagName('fret').length) tabRead.frets.add(writtenStaff);
        if (!voiceHome.has(voice)) voiceHome.set(voice, writtenStaff);
        const home = voiceHome.get(voice) as number;
        const crossing = home !== writtenStaff && !graceEl && (isChord ? !!lastCross.get(voice) : Math.abs((laneEnd.get(voice) ?? 0) - pos) < 1);
        const crossDir: 'up' | 'down' | undefined = crossing ? (writtenStaff < home ? 'up' : 'down') : undefined;
        if (!isChord && !graceEl) {
          laneEnd.set(voice, pos + len);
          lastCross.set(voice, crossDir);
        }
        const staffIdx = crossing ? home : writtenStaff;
        const cueEl = child(el, 'cue');
        const seen = voicesSeen.get(staffIdx) ?? [];
        if (!seen.includes(voice) && seen.length < VOICES.length) voicesSeen.set(staffIdx, [...seen, voice]);
        const slot = (voicesSeen.get(staffIdx) as string[]).indexOf(voice);
        const li = staffIdx * VOICES.length + slot;
        if (graceEl) {
          if (slot >= 0) readGrace(el, graceEl, pendingGrace, li, percOf(staffIdx));
          continue;
        }
        const start = pos;
        if (!isChord) pos += len;
        if (pendingFigures.length && !isChord) {
          const figures = pendingFigures.join('-');
          pendingFigures = [];
          (perStaffTexts[staffIdx] ??= []).push({ tick: snap(start), set: (ev) => ev.pitches.length && (ev.figuredBass ??= figures) });
        }
        furthest = Math.max(furthest, pos);
        const pitchEl = pitchElOf(el);
        if (slot < 0) {
          if (pitchEl) counts.voices += 1;
          continue;
        }
        const pitch = pitchEl && notePitch(el, pitchEl, percOf(staffIdx));
        if (!pitch && !isChord && pendingGrace[li]?.length) {
          counts.grace += (pendingGrace[li] as GraceNote[]).length;
          pendingGrace[li] = undefined;
        }
        const tieStart = Array.from(el.children).some((c) => c.tagName === 'tie' && c.getAttribute('type') === 'start');
        const notations = Array.from(el.getElementsByTagName('notations')).flatMap((n) => Array.from(n.children));
        const marked = (tag: string, type: string) => notations.some((c) => c.tagName === tag && c.getAttribute('type') === type);
        // Glissando: <slide> or <glissando>; a wavy line is wavy, any other line is straight. The stop needs nothing.
        const glissEl = notations.find((c) => (c.tagName === 'slide' || c.tagName === 'glissando') && c.getAttribute('type') === 'start');
        const glissStart: GlissStyle | undefined = glissEl ? (glissEl.getAttribute('line-type') === 'wavy' ? 'wavy' : 'straight') : undefined;
        const artics = ARTICULATION_TAGS.filter(([tag]) => el.getElementsByTagName(tag).length > 0).map(([, mark]) => mark);
        // What a freshly read note carries, including any dynamic or hairpin waiting for it.
        const marksNow = (): NoteMarks => {
          const marks: NoteMarks = { slurStart: marked('slur', 'start'), slurEnd: marked('slur', 'stop') };
          if (artics.length) marks.artics = [...new Set(artics)];
          // Guitar techniques: bends, hammer-ons, slides, P.M. and the like, and the string of a tab note.
          const tech = pitch ? readGuitarTech(el) : null;
          const tabString = pitch ? readTabString(el) : 0;
          if (tech || tabString) marks.gtr = { ...(tech ?? {}), ...(tabString ? { strings: [tabString] } : {}) };
          if (pitch && glissStart && !tech?.slide) marks.gliss = glissStart;
          if (pitch) {
            marks.lyric = readLyric(el);
            // Text and string markings on the note.
            marks.lyric2 = readLyric(el, 2);
            // Text leftovers: verses 3 to 5.
            marks.lyric3 = readLyric(el, 3);
            marks.lyric4 = readLyric(el, 4);
            marks.lyric5 = readLyric(el, 5);
            if (digit) marks.fingering = digit;
            const stringNo = Number(el.getElementsByTagName('string')[0]?.textContent);
            if (Number.isInteger(stringNo) && stringNo >= 1 && stringNo <= 9) marks.stringNo = stringNo;
            if (el.getElementsByTagName('harmonic').length) marks.harmonic = true;
            const tremEl = el.getElementsByTagName('tremolo')[0];
            const slashes = Number(tremEl?.textContent);
            if (tremEl && (tremEl.getAttribute('type') ?? 'single') === 'single' && slashes >= 1 && slashes <= 3) marks.tremolo = slashes as 1 | 2 | 3;
            // Text leftovers: the first note of a two-note tremolo carries its number of beams.
            if (tremEl?.getAttribute('type') === 'start') marks.tremolo2 = Math.max(1, Math.min(3, Math.round(slashes) || 3)) as 1 | 2 | 3;
            marks.dynamic = pendingDynamic[staffIdx];
            marks.hairpinStart = pendingHairpin[staffIdx];
            pendingDynamic[staffIdx] = undefined;
            pendingHairpin[staffIdx] = undefined;
            // Drag items: offsets of the dynamic and hairpin, and of the lyrics.
            const offs = { ...(pendingOffsets[staffIdx] ?? {}), ...(lyricOffsets(el) ?? {}) };
            pendingOffsets[staffIdx] = undefined;
            if (Object.keys(offs).length) marks.offsets = offs;
            if (pendingGrace[li]?.length) marks.graces = pendingGrace[li];
            pendingGrace[li] = undefined;
            // Lines and ornaments: trill lines (a wavy line), the trill's accidental, arpeggios.
            const wavy = Array.from(el.getElementsByTagName('wavy-line'));
            if (wavy.some((w) => w.getAttribute('type') === 'start')) {
              marks.trillStart = true;
              if (marks.artics) marks.artics = marks.artics.filter((a) => a !== 'trill');
              if (!marks.artics?.length) delete marks.artics;
            }
            if (wavy.some((w) => w.getAttribute('type') === 'stop')) marks.trillEnd = true;
            const accMark = el.getElementsByTagName('accidental-mark')[0]?.textContent?.trim();
            const trillAlter = accMark === 'sharp' ? 1 : accMark === 'flat' ? -1 : accMark === 'natural' ? 0 : undefined;
            if (trillAlter !== undefined && (marks.trillStart || marks.artics?.includes('trill'))) marks.trillAlter = trillAlter;
            const arp = el.getElementsByTagName('arpeggiate')[0];
            if (arp) marks.arpeggio = arp.getAttribute('direction') === 'up' ? 'up' : arp.getAttribute('direction') === 'down' ? 'down' : 'plain';
            // Stems and beams: the file's own (tidyEngraving keeps only what differs from automatic).
            const stemText = text(el, 'stem');
            if (stemText === 'up' || stemText === 'down') marks.stem = stemText;
            if (fileBeams) {
              const b1 = Array.from(el.children).find((c) => c.tagName === 'beam' && (c.getAttribute('number') ?? '1') === '1')?.textContent?.trim();
              marks.beam = b1 === 'continue' || b1 === 'end' ? 'join' : b1 === 'begin' ? 'break' : 'none';
            }
            // Staves: cross-staff and cue notes.
            if (crossDir) marks.crossStaff = crossDir;
            if (cueEl) {
              marks.cue = true;
              if (pendingCueLabel[staffIdx]) marks.cueLabel = pendingCueLabel[staffIdx];
              pendingCueLabel[staffIdx] = undefined;
            }
          }
          return marks;
        };
        const prev = lastNote[li];
        const finger = el.getElementsByTagName('fingering')[0]?.textContent?.trim();
        const digit = finger && /^[0-5]$/.test(finger) ? finger : '';
        if (isChord && prev && pitch) {
          if (glissStart && !prev.gtr?.slide) prev.gliss ??= glissStart;
          // Guitar techniques: each note of a tab chord names its string.
          const tabString = readTabString(el);
          if (tabString || prev.gtr?.strings) {
            const before = prev.gtr?.strings ?? new Array<number>(prev.pitches.length).fill(0);
            prev.gtr = { ...(prev.gtr ?? {}), strings: [...before, tabString] };
          }
          // Percussion: our ghost brackets go round everything struck together, so one ghost note of several is not one.
          if (prev.gtr?.ghost && percOf(staffIdx) && el.getElementsByTagName('notehead')[0]?.getAttribute('parentheses') !== 'yes') delete prev.gtr;
          // Lines and ornaments: every note of an arpeggiated chord carries <arpeggiate>.
          const arp = el.getElementsByTagName('arpeggiate')[0];
          if (arp && !prev.arpeggio) prev.arpeggio = arp.getAttribute('direction') === 'up' ? 'up' : arp.getAttribute('direction') === 'down' ? 'down' : 'plain';
          // Chord notes come bottom up; fingering is kept top down.
          if (digit) prev.fingering = digit + (prev.fingering ?? '');
          prev.pitches.push(pitch);
          prev.tie = prev.tie || tieStart;
          continue;
        }

        const mod = child(el, 'time-modification');
        const actual = mod ? (num(mod, 'actual-notes') ?? 0) : 0;
        const normal = mod ? (num(mod, 'normal-notes') ?? 0) : 0;
        // Text leftovers: a two-note tremolo is kept as a 2:1 group, closed by its tremolo stop.
        const tremType = el.getElementsByTagName('tremolo')[0]?.getAttribute('type');
        const pairNote = actual === 2 && normal === 1 && (tremType === 'start' || tremType === 'stop');
        // Nested tuplets: <tuplet> brackets, numbered when one is inside another.
        const tupletEls = notations.filter((c) => c.tagName === 'tuplet');
        const starts = tupletEls.filter((c) => c.getAttribute('type') === 'start');
        const stops = tupletEls.filter((c) => c.getAttribute('type') === 'stop');
        if (mod && actual > 0 && normal > 0 && (openTuplet[li] || starts.length || TUPLET_RATIOS[actual] === normal || pairNote)) {
          // A tuplet: keep its notes and rests exactly as written.
          const dots = Math.min(2, Array.from(el.children).filter((c) => c.tagName === 'dot').length) as Dots;
          const fromLength = valueForTicks(snap((len * actual) / normal));
          const base = TYPE_BASES[text(el, 'type') ?? ''] ?? fromLength?.base;
          if (base) {
            let open = openTuplet[li];
            // Without brackets, a change of ratio (or a bracket starting) begins a new tuplet.
            const restarts = !!open && !open.implicit && starts.some((st) => (st.getAttribute('number') ?? '1') === open?.outer.number);
            if (restarts || (open?.implicit && (starts.length || open.outer.actual !== actual || open.outer.normal !== normal))) {
              closeTuplet(li);
              open = undefined;
            }
            if (!open) {
              const outer: Bracket = starts.length ? readBracket(starts[0]) : { number: '1', actual, normal };
              open = { raw: { start, actual: 0, normal: 0, members: [] }, real: 0, brackets: [outer], outer, nested: [], groups: 0, implicit: !starts.length, bad: false, pair: pairNote };
              openTuplet[li] = open;
            }
            for (const st of open.raw.members.length || !starts.length ? starts : starts.slice(1)) {
              const b = readBracket(st);
              if (open.brackets.length >= MAX_TUPLET_DEPTH) open.bad = true;
              else {
                b.group = open.groups++;
                b.combined = [actual, normal];
                open.brackets.push(b);
              }
            }
            const depth = open.brackets.length;
            if (depth === 1) {
              // A note of the outer tuplet only: its time modification is the outer tuplet's.
              open.outer.actual ??= actual;
              open.outer.normal ??= normal;
              if (open.outer.actual !== actual || open.outer.normal !== normal) open.bad = true;
            }
            const member: RawTuplet['members'][number] = { base, dots, pitches: pitch ? [pitch] : [], tie: tieStart, ...marksNow() };
            if (depth === 2) open.nested.push({ member, bracket: open.brackets[1] });
            open.raw.members.push(member);
            open.real += len;
            lastNote[li] = member;
            if (pitch) lastPitched[staffIdx] = member;
            if (open.pair) {
              if (tremType === 'stop') closeTuplet(li);
              continue;
            }
            let closed = false;
            for (const st of stops) {
              const at = open.brackets.map((b) => b.number).lastIndexOf(st.getAttribute('number') ?? '1');
              if (at === 0) closed = true;
              else if (at > 0) open.brackets.splice(at);
            }
            if (closed || (open.implicit && !hasBrackets && Math.round(open.real) % GRID === 0)) closeTuplet(li);
            continue;
          }
        }
        closeTuplet(li);
        if (mod) counts.tuplets += 1;
        if (!pitch) {
          lastNote[li] = undefined;
          continue;
        }
        // Values finer than the 64th grid (128ths, 256ths, dotted 64ths) are rounded to it. A note that
        // then starts with the one before it in its voice is left out, not made into a chord with it.
        // Such a note off the grid goes back to the grid line before it, so a pair of 128ths keeps its first.
        let at = start;
        if (!mod && Math.abs(len - snap(len)) > 0.5) {
          counts.short += 1;
          if (Math.abs(start - snap(start)) > 0.5) at = Math.floor(start / GRID) * GRID;
          const before = perStaff[li]?.at(-1);
          if (before && snap(before.start) === snap(at)) {
            counts.shortLeftOut += 1;
            continue;
          }
        }
        const note: RawNote = { start: at, len, pitches: [pitch], tie: tieStart, ...marksNow() };
        (perStaff[li] ??= []).push(note);
        lastNote[li] = note;
        lastPitched[staffIdx] = note;
      }
    }
    for (let li = 0; li < staves * VOICES.length; li++) closeTuplet(li);
    // Grace notes at the end of a bar have no note to lead into.
    for (const left of pendingGrace) counts.grace += left?.length ?? 0;
    // Bar structure: a first bar holding fewer beats than the time signature is a pickup bar.
    if (m === 0 && partNo === 0 && snap(furthest) >= GRID && snap(furthest) < cap) bars[0].pickup = snap(furthest);
    for (let li = 0; li < staves * VOICES.length; li++) {
      (staffMeasures[li] ??= [])[m] = perStaff[li] ?? [];
      (staffTuplets[li] ??= [])[m] = perStaffTuplets[li] ?? [];
    }
    for (let si = 0; si < staves; si++) (staffHarmonies[si] ??= [])[m] = perStaffHarmonies[si] ?? [];
    for (let si = 0; si < staves; si++) (staffTexts[si] ??= [])[m] = perStaffTexts[si] ?? [];
    for (let si = 0; si < staves; si++) (staffFree[si] ??= [])[m] = perStaffFree[si] ?? [];
    times[m] = time;
    for (let si = 0; si < staves; si++) (tabRead.slashAt[si] ??= [])[m] = tabRead.slash[si] ?? null;
    // Bar repeats: which bar of a repeat sign this is, counted from where the signs start.
    for (let si = 0; si < staves; si++) {
      const run = repeatRuns[si];
      if (!run) continue;
      run.from ??= m;
      (repeatAt[si] ??= [])[m] = { span: run.span, at: (m - run.from) % run.span };
    }
  });

  const rawName = name || `Part ${partNo + 1}`;
  const parts: Part[] = [];
  const group = staves > 1 ? uid() : undefined;
  const named = staves > 1 ? instrumentFromName(rawName) : null;
  const braced = named && named.staves.length > 1 ? named : null;
  for (let s = 0; s < staves; s++) {
    const clef = clefs[s] ?? (s === 0 ? 'treble' : 'bass');
    // A braced instrument: a piano unless the name says another (harp, organ, marimba...).
    const instrument = staves > 1 ? (braced?.id ?? 'piano') : clef === 'percussion' ? guessPercussion(rawName, lines[s] ?? 5) : guessInstrument(rawName, clef, transposition).id;
    parts.push({
      id: uid(),
      name: rawName,
      instrument,
      clef,
      measures: (staffMeasures[s * VOICES.length] ?? []).map((raw, m) => {
        const time: BarTime = m === 0 && pickupTicks({ bars }) ? { ...times[m], pickup: pickupTicks({ bars }) } : times[m];
        const lane0 = s * VOICES.length;
        const measure = buildMeasure(time, raw, staffTuplets[lane0]?.[m] ?? []);
        placeHarmonies(measure, time, staffHarmonies[s]?.[m]);
        placeMoments(measure, time, staffTexts[s]?.[m]);
        const change = m > 0 ? clefChanges[s]?.[m] : undefined;
        const out: Measure = { ...measure };
        // Voices 2 to 4 are kept in the bars where they hold notes.
        for (const v of EXTRA_VOICES) {
          const extra = buildMeasure(time, staffMeasures[lane0 + v - 1]?.[m] ?? [], staffTuplets[lane0 + v - 1]?.[m] ?? []);
          if (extra.events.some((e) => e.pitches.length)) setVoiceEvents(out, v, extra.events);
        }
        if (change) out.clef = change;
        const mid = midClefs[s]?.[m];
        if (mid?.length) out.clefChanges = mid.sort((a, b) => a.tick - b.tick);
        const slash = tabRead.slashAt[s]?.[m];
        if (slash) out.slash = slash;
        const repeat = repeatAt[s]?.[m];
        if (repeat) {
          out.barRepeat = repeat;
          repeatChords.set(out, staffHarmonies[s]?.[m]?.filter((h) => h.text) ?? []);
        }
        return out;
      }),
      ...(group ? { group } : {}),
    });
  }
  // Guitar and rhythm section: a TAB staff becomes tablature on its guitar's staff.
  applyTabRead(parts, tabRead, staves, (clef) => guessInstrument(rawName, clef, transposition).id);
  // Text leftovers: staff text goes to its staff; system text once per moment.
  staffFree.forEach((byBar, s) =>
    byBar.forEach((list, m) => {
      for (const t of list) {
        const bar = (bars[m] ??= {});
        const texts = (bar.texts ??= []);
        if (t.place === 'system' && texts.some((x) => x.place === 'system' && x.tick === t.tick && x.text === t.text)) continue;
        texts.push({ id: uid(), ...t, ...(t.place === 'system' ? {} : { partId: parts[s]?.id ?? parts[0].id }) });
      }
    }),
  );
  return { parts, tempo, transposition };
}

/** Staff or system text: words in a <direction> this app wrote as such, or boxed words from anywhere. */
function readFreeText(el: Element): Omit<FreeText, 'id' | 'tick'> | null {
  const wordEls = Array.from(el.getElementsByTagName('words'));
  if (!wordEls.length) return null;
  const ours = (el.getAttribute('id') ?? '').startsWith(FREE_TEXT_PREFIX);
  const enclosure = wordEls[0].getAttribute('enclosure');
  const boxed = !!enclosure && enclosure !== 'none';
  if (!ours && !boxed) return null;
  const text = wordEls
    .map((w) => w.textContent ?? '')
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  const w = wordEls[0];
  const system = /^(only-top|also-top)$/.test(el.getAttribute('system') ?? '');
  const place: FreeText['place'] = system ? 'system' : el.getAttribute('placement') === 'below' ? 'below' : 'above';
  const style: FreeText['style'] = boxed ? 'boxed' : w.getAttribute('font-weight') === 'bold' ? 'bold' : w.getAttribute('font-style') === 'italic' ? 'italic' : 'plain';
  const dx = Number(w.getAttribute('relative-x') ?? 0) / 10 || 0;
  const dy = -Number(w.getAttribute('relative-y') ?? 0) / 10 || 0;
  return { text, place, style, ...(dx || dy ? { offset: { dx, dy } } : {}) };
}

// --- Transposing instruments ---

/** A <transpose> element as letter steps and semitones from written to sounding, octaves included. */
function readTranspose(el: Element): Transposition | null {
  const octaves = num(el, 'octave-change') ?? 0;
  const chromatic = (num(el, 'chromatic') ?? 0) + 12 * octaves;
  // Files may leave out <diatonic>: take the usual spelling of the interval.
  const diatonicGuess = Math.round(((num(el, 'chromatic') ?? 0) * 7) / 12);
  const steps = (num(el, 'diatonic') ?? diatonicGuess) + 7 * octaves;
  return steps || chromatic ? { steps, semitones: chromatic } : null;
}

/**
 * Read a MusicXML score. `parse` reads the XML: the browser's DOMParser by default; the workers that
 * open MusicXML and PDF files (musicxmlWorker.ts, pdf/pdfWorker.ts), which have none, pass a small
 * reader of their own (src/io/xml.ts).
 */
export function fromMusicXml(source: string, parse: (xml: string) => Document = (xml) => new DOMParser().parseFromString(xml, 'application/xml')): ImportResult {
  const doc = parse(source);
  if (doc.getElementsByTagName('parsererror').length) throw new Error('This file is not valid XML, so it cannot be read.');
  const root = doc.documentElement;
  if (root.tagName === 'score-timewise') {
    throw new Error('This is a "timewise" MusicXML file. Export it again as "partwise" (the usual setting) and import that.');
  }
  if (root.tagName !== 'score-partwise') throw new Error('This does not look like a MusicXML score.');

  const counts: Dropped = { voices: 0, tuplets: 0, grace: 0, clefs: 0, dynamics: 0, short: 0, shortLeftOut: 0 };
  // Files without tuplet brackets give no other clue to where a tuplet ends than the beat.
  const hasBrackets = source.includes('<tuplet');
  const names = new Map<string, string>();
  const unpitched = new Map<string, Map<string, number>>();
  for (const sp of Array.from(root.getElementsByTagName('score-part'))) {
    names.set(sp.getAttribute('id') ?? '', text(sp, 'part-name') ?? '');
    unpitched.set(sp.getAttribute('id') ?? '', unpitchedKeys(sp));
  }

  let tempo: number | null = null;
  const bars: BarAttrs[] = [];
  const parts: Part[] = [];
  const written: { parts: Part[]; transposition: Transposition }[] = [];
  const capos = new Map<string, number>();

  const partEls = Array.from(root.children).filter((c) => c.tagName === 'part');
  partEls.forEach((partEl, partNo) => {
    const id = partEl.getAttribute('id') ?? '';
    const read = readPart(partEl, partNo, names.get(id) ?? '', bars, counts, hasBrackets, unpitched.get(id));
    parts.push(...read.parts);
    // Capo: from the part's <staff-details>.
    const capo = readCapo(partEl);
    if (capo) for (const p of read.parts) capos.set(p.id, capo);
    tempo ??= read.tempo;
    if (read.transposition) written.push({ parts: read.parts, transposition: read.transposition });
  });

  if (!parts.length || !bars.length) throw new Error('No music was found in this file.');
  autoRehearsals(bars);
  if (!bars[0].time) bars[0].time = { beats: 4, beatType: 4 };
  if (bars[0].key === undefined) bars[0].key = 0;
  for (const part of parts) while (part.measures.length < bars.length) part.measures.push(emptyMeasure());

  const title =
    text(child(root, 'work'), 'work-title') ??
    text(root, 'movement-title') ??
    creditTitle(root) ??
    '';
  const composer =
    Array.from(root.getElementsByTagName('creator'))
      .find((c) => c.getAttribute('type') === 'composer')
      ?.textContent?.trim() ?? '';

  const warnings: string[] = [];
  if (counts.voices) warnings.push(`${counts.voices} notes in extra voices were left out (four voices per staff at most).`);
  if (counts.tuplets) warnings.push(`${counts.tuplets} notes in unusual or nested tuplets were rounded to the nearest plain rhythm.`);
  if (counts.grace) warnings.push(`${counts.grace} grace notes with no note after them were left out.`);
  if (counts.clefs) warnings.push(`${counts.clefs} octave clefs other than treble 8vb were read without their octave mark.`);
  if (counts.dynamics) warnings.push(`${counts.dynamics} dynamics were read as the nearest one the app has (sffz as sfz, rf as rfz...).`);
  if (counts.short) {
    const out = counts.shortLeftOut ? `, and ${counts.shortLeftOut} of them that then fell on the note before were left out` : '';
    warnings.push(`${counts.short} notes finer than a 64th (128ths, 256ths, dotted 64ths) were rounded to 64ths${out}.`);
  }

  // Movements: the title of a score's first movement is that movement's, not a subtitle.
  const inMovements = bars.some((b, m) => m > 0 && b.movement);
  const score: Score = {
    version: 1,
    id: uid(),
    title,
    composer,
    ...readTitleDetails(root, title, composer, inMovements ? null : text(root, 'movement-title')),
    tempo: Math.max(20, Math.min(300, Math.round(tempo ?? 96))),
    bars,
    parts,
  };
  // Movements: their breaks come with them, so the bars before keep none of their own.
  if (bars.some((b, m) => m > 0 && b.movement)) {
    bars.forEach((b, m) => {
      if (m === 0 || !b.movement) return;
      if (bars[m - 1].breakAfter === 'page') score.movementsOnNewPage = true;
      delete bars[m - 1].breakAfter;
    });
    const first = text(root, 'movement-title');
    bars[0].movement = { title: first && first !== title ? first : '' };
  }
  // Bar repeats: the notes written under a repeat sign go; the sign plays them from the bars before.
  settleReadRepeats(score, (measure) => repeatChords.get(measure));
  // Guitar techniques: dead notes on a guitar (before the noteheads go to sounding pitch), guitar slides on other staves back to glissandi.
  for (const part of parts) settleGuitarTech(part);
  // A guitar's treble 8vb is its usual treble clef: the instrument is already shown an octave up.
  for (const part of parts) {
    const t = transpositionOf(part.instrument);
    if (t && isOctaveOnly(t)) useConcertClef(part, 'treble8vb', 'treble');
  }
  // The score stores sounding pitch.
  for (const w of written) for (const part of w.parts) partToConcert(score, part, w.transposition);
  // Guitar and rhythm section: string numbers that only repeat the tab's own choice are dropped.
  for (const part of parts) dropDefaultStrings(part, capoTuning(tuningOf(part), capos.get(part.id)));
  // Staves: the rests around cue notes are cue rests (not drawn).
  // Lines and ornaments: notes under octave lines are written an octave off; the score keeps sounding pitch.
  const lined = normalizeLines(score);
  for (const part of lined.parts) hideOctaves(lined, part);
  if (/<pedal\b[^>]*\bline="yes"/.test(source) && !/<pedal\b[^>]*\bsign="yes"/.test(source)) lined.pedalLines = true;
  const done = readChordViews(root, readLayout(root, partEls, normalizeGliss(normalizeSpans(markCueRests(lined)))), capos);
  // Stems and beams: only what differs from automatic is kept.
  // The score as drawn is worked out from a copy, and is itself a copy it may write to: `done` is changed in
  // place here, and the drawing remembers bars at written pitch by the bar they came from.
  tidyEngraving(done, clone(displayScore(clone(done), false)));
  return { score: done, warnings };
}

// --- Layout: breaks and dragged gaps of the full score -----------------------------------------------

/**
 * Breaks read above (kept on the bars while reading) move into the score's layout. Distances in
 * <system-layout> and <staff-layout> are read back as dragged gaps only from files this app wrote:
 * other programs write their own spacing everywhere, which means nothing here.
 */
function readLayout(root: Element, partEls: Element[], read: Score): Score {
  let score = migrateLayouts(read);
  const software = Array.from(root.getElementsByTagName('software')).some((el) => el.textContent?.trim() === 'Cadenza');
  if (!software) return score;
  const blocks = instrumentBlocks(score.parts);
  partEls.forEach((partEl, bi) => {
    const block = blocks[bi] ?? [];
    Array.from(partEl.children)
      .filter((c) => c.tagName === 'measure')
      .forEach((measureEl, m) => {
        for (const print of Array.from(measureEl.children).filter((c) => c.tagName === 'print')) {
          const system = Number(print.getElementsByTagName('system-distance')[0]?.textContent);
          if (bi === 0 && Number.isFinite(system) && system) score = setSystemGap(score, SCORE_LAYOUT, m, system - SYSTEM_DISTANCE_BASE) ?? score;
          for (const staff of Array.from(print.getElementsByTagName('staff-layout'))) {
            const distance = Number(staff.getElementsByTagName('staff-distance')[0]?.textContent);
            const part = block[Number(staff.getAttribute('number') ?? '1') - 1];
            if (part && Number.isFinite(distance) && distance) score = setStaffGap(score, SCORE_LAYOUT, part.id, distance - STAFF_DISTANCE_BASE) ?? score;
          }
        }
      });
  });
  return score;
}

// --- Guitar and rhythm section: tablature and slashes -------------------------------------------------

interface TabRead {
  /** Staves with a TAB clef. */
  tabClef: Set<number>;
  /** Staves whose notes give frets. */
  frets: Set<number>;
  /** Each staff's tuning from <staff-tuning>, lowest string first, as MIDI numbers. */
  tunings: Map<number, number[]>;
  /** The slash style in force on each staff, and per staff and bar. */
  slash: (SlashKind | null)[];
  slashAt: (SlashKind | null)[][];
}

function newTabRead(): TabRead {
  return { tabClef: new Set(), frets: new Set(), tunings: new Map(), slash: [], slashAt: [] };
}

const STEP_SEMITONES: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

// --- Bar repeats ---------------------------------------------------------------------------------

/** Bar repeat signs in force on a staff: their length, and the bar they started in (known at the end of that bar). */
interface RepeatRun {
  span: BarRepeat['span'];
  from?: number;
}

/** The chord symbols of the bars read as repeat signs, at their own moments: the notes there may not start with them. */
const repeatChords = new WeakMap<Measure, BarChord[]>();

/** <measure-style><measure-repeat> in an <attributes>, for one staff or (with no number) for all of them. */
function readRepeatStyles(el: Element, runs: (RepeatRun | undefined)[], staves: number): void {
  for (const style of Array.from(el.children).filter((c) => c.tagName === 'measure-style')) {
    const repeat = child(style, 'measure-repeat');
    if (!repeat) continue;
    const number = Number(style.getAttribute('number'));
    const bars = Number(repeat.textContent?.trim() || 1);
    const span = REPEAT_SPANS.find((n) => n === bars);
    for (let si = 0; si < staves; si++) {
      if (number && number !== si + 1) continue;
      runs[si] = repeat.getAttribute('type') === 'start' && span ? { span } : undefined;
    }
  }
}

/** TAB clefs, <staff-details> tunings and <measure-style> slashes in an <attributes>. */
function readTabAttributes(el: Element, read: TabRead): void {
  for (const c of Array.from(el.children)) {
    const staffIdx = Math.max(0, Number(c.getAttribute('number') ?? '1') - 1);
    if (c.tagName === 'clef' && text(c, 'sign') === 'TAB') read.tabClef.add(staffIdx);
    if (c.tagName === 'staff-details') {
      const lines: [number, number][] = [];
      for (const t of Array.from(c.children).filter((x) => x.tagName === 'staff-tuning')) {
        const step = text(t, 'tuning-step') ?? '';
        const octave = num(t, 'tuning-octave');
        if (!(step in STEP_SEMITONES) || octave === null) continue;
        lines.push([Number(t.getAttribute('line') ?? lines.length + 1), (octave + 1) * 12 + STEP_SEMITONES[step] + (num(t, 'tuning-alter') ?? 0)]);
      }
      if (lines.length) read.tunings.set(staffIdx, lines.sort((a, b) => a[0] - b[0]).map(([, n]) => n));
    }
    if (c.tagName === 'measure-style') {
      const slash = child(c, 'slash');
      if (slash?.getAttribute('type') === 'start') read.slash[staffIdx] = slash.getAttribute('use-stems') === 'yes' ? 'rhythm' : 'beat';
      else if (slash?.getAttribute('type') === 'stop') read.slash[staffIdx] = null;
    }
  }
}

/**
 * A guitar part read from MusicXML: a lone TAB staff becomes a guitar showing tablature only; a
 * notation staff with a TAB staff under it (two staves) becomes one guitar staff showing both. A
 * staff with a tuning and frets but an ordinary clef shows tablature too.
 */
function applyTabRead(parts: Part[], read: TabRead, staves: number, guess: (clef: Clef) => string): void {
  const tabbed = (s: number) => read.tabClef.has(s) || (read.tunings.has(s) && read.frets.has(s));
  const setUp = (part: Part, s: number, mode: TabMode) => {
    const strings = read.tunings.get(s);
    if (!isFretted(part.instrument)) {
      const guessed = guess(read.tabClef.has(s) ? 'treble' : part.clef);
      part.instrument = isFretted(guessed)
        ? guessed
        : strings && strings.length <= 5 && strings[0] < 36
          ? 'bass-guitar'
          : strings && strings.length === 4 && Math.min(...strings) >= 55
            ? 'ukulele'
            : 'guitar';
    }
    if (read.tabClef.has(s)) part.clef = isFrettedBass(part.instrument) ? 'bass' : 'treble';
    part.tab = mode;
    const match = strings && tuningsFor(part.instrument).find((t) => t.strings.join() === strings.join());
    if (match && match.id !== tuningOf({ instrument: part.instrument }).id) part.tuning = match.id;
    delete part.group;
  };
  if (staves === 2 && tabbed(1) && !read.tabClef.has(0)) {
    // The tab staff repeats the notes of the staff above it.
    parts.splice(1, 1);
    setUp(parts[0], 1, 'with');
    if (!read.tunings.has(1) && read.tunings.has(0)) read.tunings.set(1, read.tunings.get(0) as number[]);
  } else if (staves === 1 && tabbed(0)) setUp(parts[0], 0, read.tabClef.has(0) ? 'only' : 'with');
}
