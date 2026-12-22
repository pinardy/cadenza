/**
 * Checks a score read from a file, link, backup or folder, before anything draws or plays it: such a
 * file may be damaged, edited by hand, or made by something else. Pure.
 *
 * What the music rests on (notes, their lengths, clefs, bars) must be right, or the score is refused,
 * naming the bar. Anything else that cannot be read (a mark, a text, a setting) is left out, so one
 * bad value does not cost the whole score. Fields it does not know are kept as they are.
 *
 * The tables below name every field of the score types: a field added in types.ts without a line here
 * does not compile.
 */
import type { ChordPlay } from './chordplay';
import type { ChordView } from './chordView';
import type { ViewLayout } from './layouts';
import type { ChannelMix, ScoreMix } from './mix';
import type { PencilMark } from './pencil';
import { uid } from './score';
import type { BarAttrs, BarRepeat, ClefChange, Ending, EngravingStyle, FilmSettings, FreeText, GraceNote, GuitarBend, GuitarTech, HitPoint, Lyric, Measure, MovementMark, NoteEvent, Offset, Part, Pitch, Score, ScoreComment, TimeSig, TupletRef } from './types';

/** Checks a value, leaving out what is bad inside it; false when the value itself is no use. */
type Check = (value: unknown, left: LeftOut) => boolean;
/** How many marks and settings were left out. */
interface LeftOut {
  count: number;
}
type Obj = Record<string, unknown>;
type Fields<T> = Record<keyof T, Check>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

const text: Check = (v) => typeof v === 'string';
const flag: Check = (v) => typeof v === 'boolean';
const num: Check = (v) => typeof v === 'number' && Number.isFinite(v);
const within =
  (lo: number, hi: number): Check =>
  (v) =>
    num(v, NONE) && (v as number) >= lo && (v as number) <= hi;
const whole =
  (lo: number, hi: number): Check =>
  (v) =>
    Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi;
const NONE: LeftOut = { count: 0 };

/** One of a type's values: the table must name them all. */
const oneOf = <T extends string>(values: Record<T, 1>): Check => {
  const known = new Set(Object.keys(values));
  return (v) => typeof v === 'string' && known.has(v);
};
const oneOfNumbers = <T extends number>(values: Record<T, 1>): Check => {
  const known = new Set(Object.keys(values));
  return (v) => typeof v === 'number' && known.has(String(v));
};

/** A list in which every item must be right. */
const all =
  (item: Check): Check =>
  (v, left) =>
    Array.isArray(v) && v.every((x) => item(x, left));

/** A list whose bad items are left out. */
const some =
  (item: Check): Check =>
  (v, left) => {
    if (!Array.isArray(v)) return false;
    const good = v.filter((x) => item(x, left));
    left.count += v.length - good.length;
    if (good.length < v.length) v.splice(0, v.length, ...good);
    return true;
  };

/** Values by key (a part's id, a bar's number), bad ones left out. */
const byKey =
  (item: Check): Check =>
  (v, left) => {
    if (!isObj(v)) return false;
    for (const key of Object.keys(v)) {
      if (item(v[key], left)) continue;
      delete v[key];
      left.count++;
    }
    return true;
  };

/** An object: the fields in `must` have to be there and right; other bad ones are left out. */
const object = <T>(must: (keyof T & string)[], fields: Fields<Required<T>>): Check => {
  const needed = new Set<string>(must);
  const list = Object.entries(fields) as [string, Check][];
  return (v, left) => {
    if (!isObj(v)) return false;
    for (const [key, check] of list) {
      const there = Object.hasOwn(v, key);
      if (there && check(v[key], left)) continue;
      if (needed.has(key)) return false;
      if (!there) continue;
      delete v[key];
      left.count++;
    }
    return true;
  };
};

// --- Notes ------------------------------------------------------------------------------------------

const clef = oneOf<Part['clef']>({ treble: 1, treble8vb: 1, bass: 1, alto: 1, tenor: 1, percussion: 1 });
const duration = oneOf<NoteEvent['base']>({ w: 1, h: 1, q: 1, '8': 1, '16': 1, '32': 1, '64': 1 });
const head = oneOf<NonNullable<NoteEvent['head']>>({ x: 1, 'circle-x': 1, diamond: 1, slash: 1, triangle: 1 });
const half: Check = (v) => within(-2, 2)(v, NONE) && Number.isInteger((v as number) * 2);

const pitch = object<Pitch>(['step', 'alter', 'octave'], {
  step: oneOf<Pitch['step']>({ C: 1, D: 1, E: 1, F: 1, G: 1, A: 1, B: 1 }),
  alter: half,
  // Wider than any instrument: MIDI reaches from -1 to 9.
  octave: whole(-4, 14),
  head,
  courtesy: oneOf<NonNullable<Pitch['courtesy']>>({ show: 1, bracketed: 1 }),
});

const tuplet = object<TupletRef>(['id', 'actual', 'normal'], { id: text, actual: whole(1, 1000), normal: whole(1, 1000) });
const grace = object<GraceNote>(['id', 'base', 'pitches'], { id: text, base: duration, pitches: all(pitch), slash: flag });
const lyric = object<Lyric>(['text'], { text, hyphen: flag });
const offset = object<Offset>(['dx', 'dy'], { dx: num, dy: num });
const offsets = byKey(offset);
const beams = oneOfNumbers<1 | 2 | 3>({ 1: 1, 2: 1, 3: 1 });

const guitar = object<GuitarTech>([], {
  bend: object<GuitarBend>(['semis'], { semis: oneOfNumbers<GuitarBend['semis']>({ 1: 1, 2: 1, 3: 1, 4: 1 }), pre: flag, release: flag }),
  slideIn: oneOf<NonNullable<GuitarTech['slideIn']>>({ below: 1, above: 1 }),
  slideOut: oneOf<NonNullable<GuitarTech['slideOut']>>({ down: 1, up: 1 }),
  slide: oneOf<NonNullable<GuitarTech['slide']>>({ shift: 1, legato: 1 }),
  hopo: flag,
  tap: flag,
  pm: flag,
  ring: flag,
  vibrato: oneOf<NonNullable<GuitarTech['vibrato']>>({ normal: 1, wide: 1 }),
  artificial: flag,
  dead: flag,
  ghost: flag,
  strings: all(whole(0, 20)),
});

const event = object<NoteEvent>(['id', 'base', 'dots', 'pitches'], {
  id: text,
  base: duration,
  dots: whole(0, 2),
  pitches: all(pitch),
  tie: flag,
  measureRest: flag,
  tuplet,
  innerTuplets: all(tuplet),
  slurStart: flag,
  slurEnd: flag,
  hairpinStart: oneOf<NonNullable<NoteEvent['hairpinStart']>>({ cresc: 1, dim: 1 }),
  hairpinEnd: flag,
  dynamic: oneOf<NonNullable<NoteEvent['dynamic']>>({ pppp: 1, ppp: 1, pp: 1, p: 1, mp: 1, mf: 1, f: 1, ff: 1, fff: 1, ffff: 1, sf: 1, sfz: 1, rfz: 1, fp: 1 }),
  artics: some(
    oneOf<NonNullable<NoteEvent['artics']>[number]>({
      staccato: 1, tenuto: 1, accent: 1, marcato: 1, fermata: 1, trill: 1, upbow: 1, downbow: 1, mordent: 1, invmordent: 1,
      turn: 1, invturn: 1, breath: 1, caesura: 1, fall: 1, doit: 1, scoop: 1, plop: 1,
    }),
  ),
  gliss: oneOf<NonNullable<NoteEvent['gliss']>>({ straight: 1, wavy: 1 }),
  graces: some(grace),
  lyric,
  chordSymbol: text,
  tempoText: text,
  exprText: text,
  pizz: oneOf<NonNullable<NoteEvent['pizz']>>({ pizz: 1, arco: 1 }),
  fingering: text,
  stringNo: whole(1, 20),
  harmonic: flag,
  tremolo: beams,
  lyric2: lyric,
  lyric3: lyric,
  lyric4: lyric,
  lyric5: lyric,
  tremolo2: beams,
  pedal: oneOf<NonNullable<NoteEvent['pedal']>>({ down: 1, up: 1, change: 1 }),
  figuredBass: text,
  roman: text,
  octave: oneOf<NonNullable<NoteEvent['octave']>>({ '8va': 1, '8vb': 1, '15ma': 1, '15mb': 1 }),
  octaveEnd: flag,
  trillStart: flag,
  trillEnd: flag,
  trillAlter: whole(-1, 1),
  arpeggio: oneOf<NonNullable<NoteEvent['arpeggio']>>({ plain: 1, up: 1, down: 1 }),
  crossStaff: oneOf<NonNullable<NoteEvent['crossStaff']>>({ up: 1, down: 1 }),
  cue: flag,
  cueLabel: text,
  head,
  gtr: guitar,
  offsets,
  stem: oneOf<NonNullable<NoteEvent['stem']>>({ up: 1, down: 1 }),
  beam: oneOf<NonNullable<NoteEvent['beam']>>({ break: 1, join: 1, none: 1 }),
});

// --- Bars -------------------------------------------------------------------------------------------

const pencil = object<PencilMark>(['id', 'view', 'pen', 'colour', 'width', 'pts'], {
  id: text,
  view: text,
  pen: oneOf<PencilMark['pen']>({ pencil: 1, highlighter: 1 }),
  colour: oneOf<PencilMark['colour']>({ graphite: 1, red: 1, blue: 1 }),
  width: within(0, 100),
  pts: all(num),
  pr: all(num),
  stamp: oneOf<NonNullable<PencilMark['stamp']>>({ circle: 1, breath: 1, v: 1, glasses: 1, upbow: 1, downbow: 1 }),
});

const events = all(event);
const measure = object<Measure>(['events'], {
  events,
  // A voice that cannot be read is music lost: see `measures` below, which refuses the score.
  voice2: events,
  voice3: events,
  voice4: events,
  clef,
  clefChanges: some(object<ClefChange>(['tick', 'clef'], { tick: whole(1, 1e6), clef })),
  slash: oneOf<NonNullable<Measure['slash']>>({ beat: 1, rhythm: 1 }),
  barRepeat: object<BarRepeat>(['span', 'at'], { span: oneOfNumbers<BarRepeat['span']>({ 1: 1, 2: 1, 4: 1 }), at: whole(0, 3) }),
  ossia: flag,
  pencil: some(pencil),
});
const VOICES = ['voice2', 'voice3', 'voice4'] as const;

const time = object<TimeSig>(['beats', 'beatType'], {
  beats: whole(1, 1000),
  beatType: oneOfNumbers<1 | 2 | 4 | 8 | 16 | 32 | 64>({ 1: 1, 2: 1, 4: 1, 8: 1, 16: 1, 32: 1, 64: 1 }),
  symbol: oneOf<NonNullable<TimeSig['symbol']>>({ common: 1, cut: 1 }),
});
const marker = oneOf<NonNullable<BarAttrs['marker']>>({ segno: 1, coda: 1, fine: 1, tocoda: 1, dc: 1, dcalfine: 1, dcalcoda: 1, ds: 1, dsalfine: 1, dsalcoda: 1 });
const breakKind = oneOf<NonNullable<BarAttrs['breakAfter']>>({ system: 1, page: 1 });

const freeText = object<FreeText>(['id', 'text', 'tick', 'place', 'style'], {
  id: text,
  text,
  tick: within(0, 1e6),
  partId: text,
  place: oneOf<FreeText['place']>({ above: 1, below: 1, system: 1 }),
  style: oneOf<FreeText['style']>({ plain: 1, italic: 1, bold: 1, boxed: 1 }),
  offset,
});
const comment = object<ScoreComment>(['id', 'partId', 'text', 'author', 'at'], { id: text, partId: text, eventId: text, text, author: text, at: num, resolved: flag });

const barAttrs = object<BarAttrs>([], {
  time,
  key: whole(-7, 7),
  repeatStart: flag,
  repeatEnd: flag,
  repeatTimes: whole(1, 100),
  barline: oneOf<NonNullable<BarAttrs['barline']>>({ double: 1 }),
  ending: object<Ending>(['numbers'], { numbers: all(whole(1, 100)) }),
  marker,
  markers: some(marker),
  pickup: whole(1, 1e6),
  breakAfter: breakKind,
  rehearsal: text,
  texts: some(freeText),
  movement: object<MovementMark>(['title'], { title: text }),
  comments: some(comment),
  offsets,
});

// --- The score's settings -----------------------------------------------------------------------------

const layout = object<ViewLayout>([], {
  breaks: byKey(breakKind),
  staffSize: oneOf<NonNullable<ViewLayout['staffSize']>>({ small: 1, medium: 1, large: 1 }),
  systemGaps: byKey(num),
  staffGaps: byKey(num),
  chords: object<ChordView>([], { capo: whole(0, 11), both: flag, as: oneOf<NonNullable<ChordView['as']>>({ numbers: 1, roman: 1 }), minor: flag }),
  hideEmpty: flag,
  hideEmptyFirst: flag,
  shownStaves: byKey(all(text)),
});

const mix = object<ScoreMix>([], {
  channels: byKey(object<ChannelMix>([], { volume: num, pan: num, reverb: num })),
  master: num,
  reverb: num,
  swing: oneOf<NonNullable<ScoreMix['swing']>>({ straight: 1, light: 1, swing: 1, hard: 1 }),
  swingUnit: oneOf<NonNullable<ScoreMix['swingUnit']>>({ '8': 1, '16': 1 }),
  feel: oneOf<NonNullable<ScoreMix['feel']>>({ natural: 1, exact: 1 }),
});

const chordPlay = object<ChordPlay>([], {
  style: oneOf<NonNullable<ChordPlay['style']>>({ off: 1, block: 1, piano: 1, guitar: 1, bass: 1, jazz: 1 }),
  instrument: oneOf<NonNullable<ChordPlay['instrument']>>({ piano: 1, guitar: 1, both: 1 }),
  bass: flag,
  muted: flag,
});

const film = object<FilmSettings>(['offset'], {
  offset: num,
  fps: within(1, 240),
  timecodes: flag,
  hitPoints: some(object<HitPoint>(['id', 'name', 'time'], { id: text, name: text, time: num })),
  videoName: text,
});

const engraving = object<EngravingStyle>([], {
  house: oneOf<NonNullable<EngravingStyle['house']>>({ classic: 1, jazz: 1, modern: 1 }),
  spacing: oneOf<NonNullable<EngravingStyle['spacing']>>({ tight: 1, normal: 1, loose: 1 }),
  reminders: flag,
});

/** A part without its bars, which are checked one by one to say where the trouble is. */
const partHead = object<Omit<Part, 'measures'>>(['id', 'instrument', 'clef'], {
  id: text,
  name: text,
  instrument: text,
  clef,
  muted: flag,
  group: text,
  tab: oneOf<NonNullable<Part['tab']>>({ with: 1, only: 1 }),
  tuning: text,
  chordDiagrams: flag,
  ossiaOf: text,
  bracket: text,
});

/** The score without its bars and parts. */
const scoreHead = object<Omit<Score, 'bars' | 'parts' | 'version'>>([], {
  id: text,
  title: text,
  composer: text,
  subtitle: text,
  lyricist: text,
  arranger: text,
  dedication: text,
  copyright: text,
  tempo: within(1, 2000),
  layouts: byKey(layout),
  pedalLines: flag,
  mix,
  chordPlay,
  movementsOnNewPage: flag,
  cuesInScore: flag,
  film,
  engraving,
});

export interface CheckedScore {
  /** Why the score cannot be opened, in a few words ("bar 3 of Violin cannot be read"); null when it can. */
  problem: string | null;
  /** Marks and settings that could not be read, and were left out. */
  leftOut: number;
}

/** Check a score just read, in place: bad marks and settings are taken out of it. */
export function checkScore(data: object): CheckedScore {
  const score = data as Obj;
  const left: LeftOut = { count: 0 };
  const refuse = (problem: string): CheckedScore => ({ problem, leftOut: left.count });
  const { bars, parts } = score;
  if (!Array.isArray(bars) || !bars.length || !Array.isArray(parts) || !parts.length) return refuse('it has no bars');
  scoreHead(score, left);
  for (let m = 0; m < bars.length; m++) {
    const bar = bars[m] as unknown;
    // A time signature decides how long the bars are: without it nothing after it fits.
    if (!isObj(bar) || (bar.time !== undefined && !time(bar.time, left))) return refuse(`bar ${m + 1} cannot be read`);
    barAttrs(bar, left);
  }
  for (let p = 0; p < parts.length; p++) {
    const part = parts[p] as unknown;
    if (!partHead(part, left)) return refuse(`instrument ${p + 1} cannot be read`);
    const name = typeof (part as Obj).name === 'string' && (part as Obj).name ? String((part as Obj).name) : `instrument ${p + 1}`;
    const { measures } = part as Obj;
    if (!Array.isArray(measures)) return refuse(`${name} has no bars`);
    for (let m = 0; m < measures.length; m++) {
      const bar = measures[m] as unknown;
      if (!isObj(bar) || VOICES.some((v) => bar[v] !== undefined && !events(bar[v], left)) || !measure(bar, left)) return refuse(`bar ${m + 1} of ${name} cannot be read`);
    }
    (part as Obj).name ??= '';
  }
  // What every score has, where the file has none (or none that can be read).
  if (!score.id) score.id = uid();
  score.title ??= '';
  score.composer ??= '';
  score.tempo ??= 120;
  return { problem: null, leftOut: left.count };
}
