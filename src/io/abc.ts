/**
 * ABC notation (a plain-text format folk-tune sites use) to a one-staff Score.
 *
 * Supported: the X T C M L Q K headers (and K M L changes in the tune), notes with octave marks
 * (, and '), accidentals (^ _ = and doubles, carried through the bar), lengths (A2, A/2, A/, A3/2),
 * broken rhythm (> <), rests (z x, and Z for whole bars), bar lines, repeats (|: :| ::), 1st and
 * 2nd endings, ties (-), chords ([CEG]), tuplets ((3abc, (p:q:r), slurs ( ), chord symbols ("Am"),
 * and the common decorations (. ~ H T u v L and !fermata! !trill! !p! ...).
 * Left out, and listed in the result: grace notes, lyrics, text annotations, extra voices, and
 * any other tune after the first. LilyPond is not read.
 * Pure: no DOM.
 */
import { BASE_TICKS, GRID, barTicks, fillRests, splitNote, valueForTicks, type NoteValue } from '../model/durations';
import { keyAlter } from '../model/pitch';
import { measureRest, uid } from '../model/score';
import { normalizeSpans } from '../model/spans';
import type { TitleDetail } from '../model/titlePage';
import type { Articulation, BarAttrs, Clef, Dynamic, Measure, NoteEvent, Pitch, Score, Step, TimeSig } from '../model/types';

const WHOLE = BASE_TICKS.w;

export interface AbcResult {
  score: Score;
  /** Plain-English notes on what was changed or left out. */
  warnings: string[];
  /** The text is a whole tune (it has a K: header, and X: or T:), not just a few bars of notes. */
  whole: boolean;
  title: string;
}

// --- Spotting ABC on the clipboard ---------------------------------------------------------------

const HEADER = /^[A-Za-z]:/;
const MUSIC_ONLY = /^[\sA-Ga-gzxZ^_=,'0-9/|[\]:()\-<>.~"!+{}]+$/;

/** True when text reads as ABC: a tune with headers, or a line of ABC notes (at least two notes). */
export function looksLikeAbc(text: string): boolean {
  const t = text.trim();
  if (!t || t.startsWith('<') || t.startsWith('{')) return false;
  const lines = t.split(/\r?\n/).map((l) => l.trim());
  if (lines.some((l) => /^K:/.test(l)) && lines.some((l) => /^(X|T|M|L):/.test(l))) return true;
  const music = lines.filter((l) => l && !HEADER.test(l) && !l.startsWith('%'));
  if (!music.length || !music.every((l) => MUSIC_ONLY.test(l))) return false;
  // Words like "Bad" or "Cafe" are not music: ask for a bar line, a length, or spaces between notes.
  const notes = music.join(' ').match(/[A-Ga-gz]/g) ?? [];
  return notes.length >= 2 && /[|0-9/'\s,]/.test(music.join(' '));
}

// --- Headers -------------------------------------------------------------------------------------

const MAJOR_FIFTHS: Record<string, number> = {
  C: 0, G: 1, D: 2, A: 3, E: 4, B: 5, 'F#': 6, 'C#': 7, F: -1, Bb: -2, Eb: -3, Ab: -4, Db: -5, Gb: -6, Cb: -7,
  'G#': 8, 'D#': 9, 'A#': 10, 'E#': 11, 'B#': 12, Fb: -8,
};
const MODES: Record<string, number> = { maj: 0, ion: 0, min: -3, m: -3, aeo: -3, mix: -1, dor: -2, phr: -4, lyd: 1, loc: -5 };

export interface AbcKey {
  fifths: number;
  clef?: Clef;
}

/** K: field: "D", "Ador", "Bb", "F#m", "Emin", "G clef=bass", "none". */
export function parseKey(value: string, warn: (w: string) => void = () => undefined): AbcKey {
  const out: AbcKey = { fifths: 0 };
  const clef = /(?:clef=)?\b(treble|bass|alto|tenor)\b/i.exec(value);
  if (clef) out.clef = clef[1].toLowerCase() as Clef;
  const v = value.replace(/clef=\S+/i, '').replace(/\b(treble|bass|alto|tenor)\b/i, '').trim();
  if (!v || /^none\b/i.test(v)) return out;
  if (/^hp\b/i.test(v)) {
    out.fifths = 2;
    return out;
  }
  const m = /^([A-Ga-g])([#b]?)\s*([A-Za-z]*)/.exec(v);
  if (!m) {
    warn(`The key "${value}" was not understood, so C major is used.`);
    return out;
  }
  const root = m[1].toUpperCase() + m[2];
  const modeWord = m[3].toLowerCase();
  const mode = modeWord === '' ? 0 : modeWord === 'm' ? -3 : MODES[modeWord.slice(0, 3)];
  if (mode === undefined) warn(`The mode "${m[3]}" was not understood, so major is used.`);
  const fifths = (MAJOR_FIFTHS[root] ?? 0) + (mode ?? 0);
  if (/\s[_^=][A-Ga-g]/.test(v.slice(m[0].length))) warn('Extra accidentals in the key signature were left out.');
  // Keep inside 7 flats to 7 sharps (a theoretical key is written as its enharmonic twin).
  out.fifths = fifths > 7 ? fifths - 12 : fifths < -7 ? fifths + 12 : fifths;
  return out;
}

/** M: field: "6/8", "C", "C|", "none" (free time is written in 4/4). */
export function parseMeter(value: string, warn: (w: string) => void = () => undefined): TimeSig {
  const v = value.trim();
  if (v === 'C') return { beats: 4, beatType: 4, symbol: 'common' };
  if (v === 'C|') return { beats: 2, beatType: 2, symbol: 'cut' };
  const simple = /^(\d+)\s*\/\s*(\d+)$/.exec(v);
  if (simple) return { beats: Number(simple[1]), beatType: Number(simple[2]) };
  const sum = /^\(?([\d+]+)\)?\s*\/\s*(\d+)$/.exec(v);
  if (sum) {
    warn(`The time signature ${v} is written as ${eval0(sum[1])}/${sum[2]}.`);
    return { beats: eval0(sum[1]), beatType: Number(sum[2]) };
  }
  if (!/^none$/i.test(v)) warn(`The time signature "${v}" was not understood, so 4/4 is used.`);
  return { beats: 4, beatType: 4 };
}

const eval0 = (s: string): number => s.split('+').reduce((a, b) => a + (Number(b) || 0), 0);

/** L: field "1/8" as ticks. */
function parseUnit(value: string): number | null {
  const m = /^(\d+)\s*\/\s*(\d+)/.exec(value.trim());
  if (!m) return null;
  const t = (WHOLE * Number(m[1])) / Number(m[2]);
  return Number.isFinite(t) && t > 0 ? t : null;
}

/** Q: field "1/4=120", "120", "\"Allegro\" 3/8=60": quarter notes per minute. */
function parseTempo(value: string): number | null {
  const m = /(?:(\d+)\/(\d+)\s*=\s*)?(\d+)\s*$/.exec(value.replace(/"[^"]*"/g, '').trim());
  if (!m) return null;
  const bpm = Number(m[3]);
  const beat = m[1] ? Number(m[1]) / Number(m[2]) : 0.25;
  const q = Math.round((bpm * beat) / 0.25);
  return q >= 20 && q <= 400 ? q : null;
}

// --- The tune as read: bars of timed items ---------------------------------------------------------

interface Item {
  /** How long it sounds. */
  ticks: number;
  pitches: Pitch[];
  tie?: boolean;
  /** Written value inside a tuplet. */
  written?: NoteValue;
  tuplet?: { id: string; actual: number; normal: number };
  slurStart?: boolean;
  slurEnd?: boolean;
  artics?: Articulation[];
  dynamic?: Dynamic;
  chordSymbol?: string;
}

interface AbcBar {
  items: Item[];
  /** Z4: this many whole bars of rest instead of items. */
  rests?: number;
  repeatStart?: boolean;
  repeatEnd?: boolean;
  double?: boolean;
  ending?: number[];
  time?: TimeSig;
  key?: number;
}

/** What the reader found, before it becomes a Score (the tests look at this). */
export interface AbcTune {
  title: string;
  composer: string;
  /** The other title-page lines the file has. */
  details: Partial<Record<TitleDetail, string>>;
  tempo: number | null;
  time: TimeSig;
  key: number;
  clef: Clef;
  bars: AbcBar[];
  warnings: string[];
  whole: boolean;
}

const DECORATIONS: Record<string, Articulation | Dynamic | null> = {
  staccato: 'staccato',
  tenuto: 'tenuto',
  accent: 'accent',
  '>': 'accent',
  emphasis: 'accent',
  marcato: 'marcato',
  '^': 'marcato',
  fermata: 'fermata',
  trill: 'trill',
  upbow: 'upbow',
  downbow: 'downbow',
  pp: 'pp',
  p: 'p',
  mp: 'mp',
  mf: 'mf',
  f: 'f',
  ff: 'ff',
  pppp: 'pppp',
  ppp: 'ppp',
  fff: 'fff',
  ffff: 'ffff',
  sf: 'sf',
  rfz: 'rfz',
  sfz: 'sfz',
  fp: 'fp',
  // Lines and ornaments: mordents, turns and breath marks.
  mordent: 'mordent',
  lowermordent: 'mordent',
  uppermordent: 'invmordent',
  pralltriller: 'invmordent',
  breath: 'breath',
  turn: 'turn',
  invertedturn: 'invturn',
  // Read and left out without a fuss: ornaments the app doesn't draw.
  roll: null,
  segno: null,
  coda: null,
  fine: null,
  'D.C.': null,
  'D.S.': null,
  '0': null,
  '1': null,
  '2': null,
  '3': null,
  '4': null,
  '5': null,
  plus: null,
  wedge: null,
  open: null,
  thumb: null,
  snap: null,
  invertedfermata: 'fermata',
  slide: null,
  arpeggio: null,
  'crescendo(': null,
  'crescendo)': null,
  'diminuendo(': null,
  'diminuendo)': null,
  '<(': null,
  '<)': null,
  '>(': null,
  '>)': null,
};
const SHORT_DECORATIONS: Record<string, string> = { '.': 'staccato', '~': 'roll', H: 'fermata', T: 'trill', u: 'upbow', v: 'downbow', L: 'accent', M: 'mordent', P: 'pralltriller', S: 'segno', O: 'coda', R: 'roll', J: 'slide' };
const DYNAMICS = new Set(['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'sf', 'sfz', 'rfz', 'fp']);
/** Tuplet "in the time of" defaults from the ABC standard, where they match the app's tuplets. */
const TUPLET_NORMAL: Record<number, number> = { 2: 3, 3: 2, 4: 3, 5: 4, 6: 4, 7: 4, 9: 8 };

export interface AbcOptions {
  /** The key (fifths) for notes with no K: header: a few bars copied without the tune's headers. Default C major. */
  defaultKey?: number;
}

/** Read the first tune of an ABC text. */
export function readAbc(text: string, options: AbcOptions = {}): AbcTune {
  const warnings = new Set<string>();
  const warn = (w: string) => void warnings.add(w);
  const left = new Set<string>();

  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  let title = '';
  let composer = '';
  const details: AbcTune['details'] = {};
  let tempo: number | null = null;
  let time: TimeSig | null = null;
  let headerTime: TimeSig | null = null;
  let unit: number | null = null;
  let key: AbcKey = { fifths: options.defaultKey ?? 0 };
  let sawX = false;
  let sawK = false;
  let inBody = false;
  let voiceId: string | null = null;
  let skippingVoice = false;

  const bars: AbcBar[] = [];
  let bar: AbcBar = { items: [] };
  let activeEnding: number[] | null = null;
  let fifths = key.fifths;
  let barAccidentals = new Map<string, number>();
  // Changes that wait for the next bar to start.
  let pendingTime: TimeSig | undefined;
  let pendingKey: number | undefined;

  // Per-note state carried between tokens.
  let decos: string[] = [];
  let chordSymbol: string | undefined;
  let slurOpen = 0;
  let brokenNext = 1;
  let tuplet: { id: string; actual: number; normal: number; left: number } | null = null;
  let lastItem: Item | null = null;

  const theUnit = (): number => {
    if (unit) return unit;
    const t = time ?? { beats: 4, beatType: 4 };
    return t.beats / t.beatType < 0.75 ? WHOLE / 16 : WHOLE / 8;
  };

  const startBar = () => {
    bar = { items: [], ...(activeEnding ? { ending: activeEnding } : {}) };
    if (pendingTime) bar.time = pendingTime;
    if (pendingKey !== undefined) bar.key = pendingKey;
    pendingTime = undefined;
    pendingKey = undefined;
    barAccidentals = new Map();
  };

  const field = (name: string, value: string, header: boolean) => {
    const v = value.trim();
    switch (name) {
      case 'T':
        if (!title) title = v;
        // A second title at the top is the subtitle; one inside the tune names a section.
        else if (header && v) details.subtitle ??= v;
        break;
      case 'C':
        // ABC has one field for everyone who made the tune; the words say who did what.
        if (/^(arr\b|arranged\b)/i.test(v)) details.arranger ??= v;
        else if (/^(words|lyrics|text)\b/i.test(v)) details.lyricist ??= v;
        else if (!composer) composer = v;
        break;
      case 'M': {
        const m = parseMeter(v, warn);
        if (header) headerTime = m;
        else if (bar.items.length) pendingTime = m;
        else bar.time = m;
        time = m;
        break;
      }
      case 'L': {
        const u = parseUnit(v);
        if (u) unit = u;
        break;
      }
      case 'Q':
        tempo ??= parseTempo(v);
        break;
      case 'K': {
        const k = parseKey(v, warn);
        if (!inBody) key = k;
        else if (bar.items.length) pendingKey = k.fifths;
        else bar.key = k.fifths;
        fifths = k.fifths;
        break;
      }
      case 'V': {
        const id = v.split(/\s+/)[0];
        if (voiceId === null) voiceId = id;
        skippingVoice = id !== voiceId;
        if (skippingVoice) left.add('voices after the first');
        break;
      }
      case 'w':
      case 'W':
        left.add('lyrics');
        break;
      default:
        break;
    }
  };

  const addItem = (item: Item) => {
    if (chordSymbol) item.chordSymbol = chordSymbol;
    chordSymbol = undefined;
    for (const d of decos) {
      const mark = DECORATIONS[d];
      if (mark === undefined) left.add(`the decoration !${d}!`);
      else if (mark === null) {
        if (d === 'roll') left.add('ornaments (rolls)');
      } else if (DYNAMICS.has(mark)) item.dynamic = mark as Dynamic;
      else if (item.pitches.length) item.artics = [...new Set([...(item.artics ?? []), mark as Articulation])];
    }
    decos = [];
    if (slurOpen > 0 && item.pitches.length) {
      item.slurStart = true;
      slurOpen = 0;
    }
    if (brokenNext !== 1) {
      item.ticks *= brokenNext;
      brokenNext = 1;
    }
    if (tuplet) {
      const written = valueForTicks(item.ticks);
      if (written) {
        item.written = written;
        item.tuplet = { id: tuplet.id, actual: tuplet.actual, normal: tuplet.normal };
      }
      item.ticks = (item.ticks * tuplet.normal) / tuplet.actual;
      if (--tuplet.left <= 0) tuplet = null;
    }
    bar.items.push(item);
    lastItem = item;
  };

  /** Read a length multiplier at s[i]: "", "2", "/2", "/", "//", "3/2". */
  const readLength = (s: string, i: number): [number, number] => {
    const m = /^(\d*)((?:\/\d*)*)/.exec(s.slice(i))!;
    let num = m[1] ? Number(m[1]) : 1;
    let den = 1;
    const slashes = m[2].match(/\/\d*/g) ?? [];
    for (const sl of slashes) den *= sl.length > 1 ? Number(sl.slice(1)) : 2;
    if (!num) num = 1;
    return [num / den, i + m[0].length];
  };

  /** Read one note's pitch at s[i]: accidentals, letter, octave marks. */
  const readPitch = (s: string, i: number): [Pitch, number] | null => {
    // Quarter-tones: ^/ or ^1/2 is half a sharp, _3/2 a flat and a half.
    const m = /^(?:(\^\^|__|=)|([\^_])(\d*\/\d*)?)?([A-Ga-g])([,']*)/.exec(s.slice(i));
    if (!m) return null;
    const letter = m[4];
    const step = letter.toUpperCase() as Step;
    let octave = letter === step ? 4 : 5;
    for (const c of m[5]) octave += c === "'" ? 1 : -1;
    const acc = m[1] ?? m[2];
    const memo = `${step}${octave}`;
    let alter: number;
    if (acc) {
      alter = acc === '^^' ? 2 : acc === '^' ? 1 : acc === '__' ? -2 : acc === '_' ? -1 : 0;
      if (m[3]) {
        const [num, den] = m[3].split('/');
        const size = (Number(num) || 1) / (Number(den) || 2);
        const nearest = Math.min(2, Math.round(size * 2) / 2);
        if (nearest !== size) warn('Microtones are rounded to the nearest quarter-tone.');
        alter = alter * nearest || 0;
      }
      barAccidentals.set(memo, alter);
    } else alter = barAccidentals.get(memo) ?? keyAlter(step, fifths);
    return [{ step, alter, octave }, i + m[0].length];
  };

  const closeBar = (closing: { repeatEnd?: boolean; double?: boolean }) => {
    const target = bar.items.length || bar.rests ? bar : bars[bars.length - 1];
    if (target) {
      if (closing.repeatEnd) target.repeatEnd = true;
      if (closing.double) target.double = true;
    }
    if (bar.items.length || bar.rests) {
      bars.push(bar);
      startBar();
    } else barAccidentals = new Map();
  };

  const music = (line: string) => {
    const s = line.replace(/%.*$/, '');
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      // --- Bar lines (and endings after them) ---
      if (c === '|' || (c === ':' && /[|:\]]/.test(s[i + 1] ?? '')) || (c === '[' && s[i + 1] === '|')) {
        let j = i;
        while (j < s.length && (/[|:\]]/.test(s[j]) || (s[j] === '[' && s[j + 1] === '|'))) j++;
        const sym = s.slice(i, j);
        const repeatEnd = sym.startsWith(':');
        const repeatStart = sym.endsWith(':');
        const double = /\|\||\|\]|\[\|/.test(sym);
        if (repeatEnd || double) activeEnding = null;
        closeBar({ repeatEnd, double: double && !repeatEnd && !repeatStart });
        if (repeatStart) bar.repeatStart = true;
        i = j;
        // An ending straight after the bar line: |1  :|2  |[2
        const end = /^\[?(\d+(?:[,-]\d+)*)/.exec(s.slice(i));
        if (end && (s[i] !== '[' || /\d/.test(s[i + 1] ?? ''))) {
          activeEnding = endingNumbers(end[1]);
          bar.ending = activeEnding;
          i += end[0].length;
        }
        continue;
      }
      // --- [1 ending, [K:..] inline field, or a chord ---
      if (c === '[') {
        const end = /^\[(\d+(?:[,-]\d+)*)/.exec(s.slice(i));
        if (end) {
          activeEnding = endingNumbers(end[1]);
          bar.ending = activeEnding;
          i += end[0].length;
          continue;
        }
        const inline = /^\[([A-Za-z]):([^\]]*)\]/.exec(s.slice(i));
        if (inline) {
          field(inline[1], inline[2], false);
          i += inline[0].length;
          continue;
        }
        // A chord: [CEG]2, [C2E2G2], [C-E-]
        let j = i + 1;
        const pitches: Pitch[] = [];
        let first: number | null = null;
        let tie = false;
        while (j < s.length && s[j] !== ']') {
          const p = readPitch(s, j);
          if (!p) {
            j++;
            continue;
          }
          pitches.push(p[0]);
          const [mult, k] = readLength(s, p[1]);
          first ??= mult;
          j = k;
          if (s[j] === '-') {
            tie = true;
            j++;
          }
        }
        const [outer, k] = readLength(s, j + 1);
        i = k;
        if (s[i] === '-') {
          tie = true;
          i++;
        }
        if (pitches.length) {
          const uniq = pitches.filter((p, n) => pitches.findIndex((q) => q.step === p.step && q.octave === p.octave && q.alter === p.alter) === n);
          addItem({ ticks: theUnit() * (first ?? 1) * outer, pitches: uniq, ...(tie ? { tie } : {}) });
        }
        continue;
      }
      // --- Tuplets and slurs ---
      if (c === '(') {
        const t = /^\((\d)(?::(\d*))?(?::(\d*))?/.exec(s.slice(i));
        if (t) {
          const p = Number(t[1]);
          const q = t[2] ? Number(t[2]) : TUPLET_NORMAL[p];
          const r = t[3] ? Number(t[3]) : p;
          if (q && TUPLET_NORMAL[p] === q) tuplet = { id: uid(), actual: p, normal: q, left: r };
          else if (q) {
            // A ratio the app has no tuplet for: the notes still get their real length.
            tuplet = { id: uid(), actual: p, normal: q, left: r };
            warn(`The ${p}:${q} tuplet is written as plain notes.`);
          } else warn(`The tuplet (${p} was left out.`);
          i += t[0].length;
          continue;
        }
        slurOpen++;
        i++;
        continue;
      }
      if (c === ')') {
        if (lastItem && lastItem.pitches.length) lastItem.slurEnd = true;
        i++;
        continue;
      }
      // --- Chord symbols and annotations ---
      if (c === '"') {
        const j = s.indexOf('"', i + 1);
        const body = s.slice(i + 1, j < 0 ? s.length : j);
        if (/^[\^_<>@]/.test(body)) left.add('text annotations');
        else if (body.trim()) chordSymbol = body.trim();
        i = j < 0 ? s.length : j + 1;
        continue;
      }
      // --- Decorations ---
      if (c === '!' || (c === '+' && /^\+[A-Za-z().<>]+\+/.test(s.slice(i)))) {
        const j = s.indexOf(c, i + 1);
        if (j < 0) {
          i++;
          continue;
        }
        decos.push(s.slice(i + 1, j));
        i = j + 1;
        continue;
      }
      if (c in SHORT_DECORATIONS) {
        decos.push(SHORT_DECORATIONS[c]);
        i++;
        continue;
      }
      // --- Grace notes (left out) ---
      if (c === '{') {
        const j = s.indexOf('}', i);
        left.add('grace notes');
        i = j < 0 ? s.length : j + 1;
        continue;
      }
      // --- Broken rhythm ---
      if (c === '>' || c === '<') {
        let n = 0;
        while (s[i + n] === c) n++;
        const short = 1 / 2 ** n;
        const long = 2 - short;
        if (lastItem && !lastItem.tuplet) lastItem.ticks *= c === '>' ? long : short;
        brokenNext = c === '>' ? short : long;
        i += n;
        continue;
      }
      // --- Notes ---
      const p = readPitch(s, i);
      if (p) {
        const [mult, k] = readLength(s, p[1]);
        i = k;
        let tie = false;
        if (s[i] === '-') {
          tie = true;
          i++;
        }
        addItem({ ticks: theUnit() * mult, pitches: [p[0]], ...(tie ? { tie } : {}) });
        continue;
      }
      // --- Rests ---
      if (c === 'z' || c === 'x') {
        const [mult, k] = readLength(s, i + 1);
        addItem({ ticks: theUnit() * mult, pitches: [] });
        i = k;
        continue;
      }
      if (c === 'Z' || c === 'X') {
        const m = /^\d*/.exec(s.slice(i + 1))!;
        if (bar.items.length) closeBar({});
        bar.rests = Number(m[0]) || 1;
        closeBar({});
        i += 1 + m[0].length;
        continue;
      }
      if (/[\s`y$\\]/.test(c) || c === '-') {
        i++;
        continue;
      }
      left.add('some characters that are not notes');
      i++;
    }
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('%')) {
      const rights = /^%%\s*(?:abc-)?copyright\s+(.+)$/i.exec(line);
      if (rights) details.copyright = [details.copyright, rights[1].trim()].filter(Boolean).join('\n');
      // A blank line ends a tune.
      if (!line && inBody && (bars.length || bar.items.length)) break;
      continue;
    }
    const f = /^([A-Za-z+]):(.*)$/.exec(line);
    if (f && !(f[1] === '|' || f[1] === ':')) {
      const name = f[1];
      if (name === 'X') {
        if (inBody || sawX) {
          left.add('other tunes after the first');
          break;
        }
        sawX = true;
        continue;
      }
      if (name === 'K') sawK = true;
      field(name, f[2], !inBody);
      if (name === 'K') inBody = true;
      continue;
    }
    inBody = true;
    if (skippingVoice) continue;
    music(line);
    // An ending runs to the end of its line at most (or to a repeat or double bar line).
    if (!line.endsWith('\\')) activeEnding = null;
    if (bar.items.length === 0 && !activeEnding && bar.ending) delete bar.ending;
  }
  if (bar.items.length || bar.rests) bars.push(bar);
  if (tuplet) warn('A tuplet at the end was short of notes.');

  const leftOut = [...left];
  if (leftOut.length) warnings.add(`Left out: ${joinList(leftOut)}.`);

  return {
    title,
    composer,
    details,
    tempo,
    time: headerTime ?? { beats: 4, beatType: 4 },
    key: key.fifths,
    clef: key.clef ?? 'treble',
    bars,
    warnings: [...warnings],
    whole: sawK && (sawX || !!title),
  };
}

function endingNumbers(spec: string): number[] {
  const out: number[] = [];
  for (const part of spec.split(',')) {
    const [a, b] = part.split('-').map(Number);
    if (b && b >= a) for (let n = a; n <= b; n++) out.push(n);
    else if (a) out.push(a);
  }
  return out;
}

function joinList(items: string[]): string {
  return items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0];
}

// --- From bars of items to a Score -----------------------------------------------------------------

/** ABC text to a one-staff score. Throws when there is no music in it. */
export function fromAbc(text: string, options: AbcOptions = {}): AbcResult {
  const tune = readAbc(text, options);
  const warnings = [...tune.warnings];
  if (!tune.bars.some((b) => b.items.some((it) => it.pitches.length) || b.rests)) throw new Error('No ABC notes were found to paste.');

  const measures: Measure[] = [];
  const attrs: BarAttrs[] = [];
  let time = tune.time;
  let rounded = false;
  let brokenTuplet = false;
  const shortBars: number[] = [];

  const finish = (events: NoteEvent[], pos: number, cap: number, isPickup: boolean, isLast: boolean) => {
    if (pos < cap) {
      if (!isPickup && !isLast && pos > 0) shortBars.push(measures.length + 1);
      for (const v of fillRests(pos, cap - pos, time)) events.push({ id: uid(), base: v.base, dots: v.dots, pitches: [] });
    }
    if (events.every((e) => !e.pitches.length && !e.chordSymbol && !e.dynamic)) return [measureRest()];
    return events;
  };

  tune.bars.forEach((b, bi) => {
    if (b.time) time = b.time;
    const head: BarAttrs = {};
    if (measures.length === 0) {
      head.time = time;
      head.key = b.key ?? tune.key;
    } else {
      if (b.time) head.time = b.time;
      if (b.key !== undefined) head.key = b.key;
    }
    if (b.repeatStart) head.repeatStart = true;
    if (b.ending) head.ending = { numbers: b.ending };
    const cap = barTicks(time);
    const tail = (): BarAttrs => ({
      ...(b.repeatEnd ? { repeatEnd: true } : {}),
      ...(b.double && !b.repeatEnd ? { barline: 'double' as const } : {}),
    });

    if (b.rests) {
      for (let n = 0; n < b.rests; n++) {
        attrs.push({ ...(n === 0 ? head : measures.length === 0 ? { time, key: tune.key } : {}), ...(b.ending ? { ending: { numbers: b.ending } } : {}), ...(n === b.rests - 1 ? tail() : {}) });
        measures.push({ events: [measureRest()] });
      }
      return;
    }

    // Snap lengths outside tuplets to the 64th grid; check each tuplet fits.
    const items = b.items.map((it) => ({ ...it }));
    for (const it of items) {
      if (!it.tuplet && it.ticks % GRID !== 0) {
        it.ticks = Math.max(GRID, Math.round(it.ticks / GRID) * GRID);
        rounded = true;
      }
    }
    const total = items.reduce((t, it) => t + it.ticks, 0);
    const isPickup = measures.length === 0 && total > 0 && total < cap && total % GRID === 0;
    const firstCap = isPickup ? total : cap;
    const isLast = bi === tune.bars.length - 1;

    // Lay the items out, starting a new bar whenever one fills (notes over a bar line are tied).
    let events: NoteEvent[] = [];
    let pos = 0;
    let barCap = firstCap;
    let started = 0;
    const flush = (final: boolean) => {
      const at = attrs.length;
      attrs.push(started === 0 ? { ...head, ...(isPickup ? { pickup: total } : {}) } : b.ending ? { ending: { numbers: b.ending } } : {});
      if (final) Object.assign(attrs[at], tail());
      measures.push({ events: finish(events, pos, barCap, isPickup && started === 0, isLast && final) });
      events = [];
      pos = 0;
      barCap = cap;
      started++;
    };

    for (let n = 0; n < items.length; n++) {
      const it = items[n];
      if (it.tuplet) {
        // A whole tuplet group: it goes in as is if it fits in this bar and its notes have plain written values.
        const group = [it];
        while (items[n + 1]?.tuplet?.id === it.tuplet.id) group.push(items[++n]);
        const len = group.reduce((t, g) => t + g.ticks, 0);
        const plain = group.every((g) => g.written) && TUPLET_NORMAL[it.tuplet.actual] === it.tuplet.normal && Number.isInteger(len) && len % GRID === 0 && group.every((g) => Number.isInteger(g.ticks));
        if (pos >= barCap) flush(false);
        if (plain && pos + len <= barCap) {
          for (const g of group) events.push(eventOf(g, g.written!, !!g.tie, true, true, g.tuplet));
          pos += len;
          continue;
        }
        brokenTuplet = true;
        for (const g of group) {
          g.tuplet = undefined;
          g.ticks = Math.max(GRID, Math.round(g.ticks / GRID) * GRID);
        }
        n -= group.length;
        continue;
      }
      let left = it.ticks;
      let first = true;
      while (left > 0) {
        if (pos >= barCap) flush(false);
        const take = Math.min(left, barCap - pos);
        const values = splitNote(take);
        values.forEach((v, k) => {
          const lastPiece = left - take === 0 && k === values.length - 1;
          const tie = it.pitches.length > 0 && (!lastPiece || !!it.tie);
          events.push(eventOf(it, v, tie, first, lastPiece));
          first = false;
        });
        pos += take;
        left -= take;
      }
    }
    flush(true);
  });

  if (shortBars.length) warnings.push(`Bar${shortBars.length > 1 ? 's' : ''} ${joinList(shortBars.map(String))} ${shortBars.length > 1 ? 'were' : 'was'} short, so rests were added.`);
  if (rounded) warnings.push('Notes shorter than a 64th were rounded.');
  if (brokenTuplet) warnings.push('A tuplet that did not fit was written as plain notes.');

  const inst = tune.clef === 'bass' ? 'cello' : tune.clef === 'alto' ? 'viola' : 'violin';
  const score: Score = {
    version: 1,
    id: uid(),
    title: tune.title,
    composer: tune.composer,
    ...tune.details,
    tempo: tune.tempo ?? 96,
    bars: attrs,
    parts: [{ id: uid(), name: inst === 'violin' ? 'Violin' : inst === 'cello' ? 'Cello' : 'Viola', instrument: inst, clef: tune.clef, measures }],
  };
  return { score: normalizeSpans(score), warnings, whole: tune.whole, title: tune.title };
}

function eventOf(it: Item, v: NoteValue, tie: boolean, first: boolean, last: boolean, tuplet?: Item['tuplet']): NoteEvent {
  const ev: NoteEvent = { id: uid(), base: v.base, dots: v.dots, pitches: it.pitches.map((p) => ({ ...p })) };
  if (tie && it.pitches.length) ev.tie = true;
  if (tuplet) ev.tuplet = { ...tuplet };
  if (first) {
    if (it.slurStart) ev.slurStart = true;
    if (it.artics?.length) ev.artics = [...it.artics];
    if (it.dynamic) ev.dynamic = it.dynamic;
    if (it.chordSymbol) ev.chordSymbol = it.chordSymbol;
  }
  if (last && it.slurEnd) ev.slurEnd = true;
  return ev;
}
