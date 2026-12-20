/**
 * Score templates (Sibelius "manuscript paper"): ready-made instrument line-ups with their order,
 * brackets and braces, starting key, time and tempo, and page style. Pure data plus two functions:
 * scoreFromTemplate builds a new score from one, templateFromScore takes one from a score (its
 * set-up only, never its notes). User templates are kept by src/state/templates.ts.
 */
import { setHideEmpty, setLayoutStaffSize, SCORE_LAYOUT } from './layouts';
import { withMix, type SwingStyle } from './mix';
import type { StaffSizeId } from './pages';
import { instrumentById } from './instruments';
import { emptyMeasure, instrumentBlocks, keyAt, makeParts, newScore, pickupTicks, timeAt, uid } from './score';
import { realParts } from './staves';
import type { Clef, HouseStyleId, Part, Score, SlashKind, TabMode, TimeSig } from './types';

/** One instrument of a template, in score order. */
export interface TemplateInstrument {
  instrument: string;
  /** Its name in the score (Violin I, Vocals); the instrument's own name when left out. */
  name?: string;
  /** A clef other than the instrument's own (first staff only). */
  clef?: Clef;
  tab?: TabMode;
  tuning?: string;
  /** Every bar starts as slashes (rhythm-section guitar). */
  slash?: SlashKind;
  chordDiagrams?: boolean;
  /** Consecutive instruments with the same label share one bracket. */
  bracket?: string;
  /** Keep only the first staff of a two-staff instrument (a lead sheet on one piano staff). */
  oneStaff?: boolean;
}

export interface ScoreTemplate {
  id: string;
  name: string;
  /** One line, shown under the name. */
  description: string;
  /** Built in (can't be deleted), or kept by the user. */
  builtIn?: boolean;
  /** Empty for Blank: the instruments are chosen by hand. */
  instruments: TemplateInstrument[];
  /** Title used when none is typed; also the field's placeholder. */
  title?: string;
  /** The composer field's placeholder (never written into the score). */
  composer?: string;
  key?: number;
  time?: TimeSig;
  tempo?: number;
  bars?: number;
  /** Pickup bar length in ticks. */
  pickup?: number;
  /** Page style of the full score. */
  staffSize?: StaffSizeId;
  hideEmpty?: boolean;
  swing?: SwingStyle;
  house?: HouseStyleId;
}

const I = (instrument: string, name?: string, more: Omit<TemplateInstrument, 'instrument' | 'name'> = {}): TemplateInstrument => ({
  instrument,
  ...(name ? { name } : {}),
  ...more,
});
const B = (bracket: string, list: TemplateInstrument[]): TemplateInstrument[] => list.map((i) => ({ ...i, bracket }));

const SATB = B('choir', [I('soprano'), I('alto-voice'), I('tenor-voice'), I('bass-voice')]);
const QUARTET = [I('violin', 'Violin I'), I('violin', 'Violin II'), I('viola'), I('cello')];

/** The built-in templates, in the order they are offered. Ids are kept in users' choices: don't rename them. */
export const TEMPLATES: ScoreTemplate[] = [
  { id: 'blank', name: 'Blank', description: 'Choose the instruments yourself.', builtIn: true, instruments: [] },
  {
    id: 'solo-piano',
    name: 'Solo instrument and piano',
    description: 'Violin with piano accompaniment. Change the solo instrument as you like.',
    builtIn: true,
    instruments: [I('violin'), I('piano')],
    title: 'Sonata',
  },
  { id: 'string-quartet', name: 'String quartet', description: 'Two violins, viola and cello, bracketed.', builtIn: true, instruments: B('strings', QUARTET), title: 'String quartet' },
  {
    id: 'string-orchestra',
    name: 'String orchestra',
    description: 'Violins I and II, violas, cellos and basses.',
    builtIn: true,
    instruments: B('strings', [I('violin', 'Violin I'), I('violin', 'Violin II'), I('viola'), I('cello'), I('double-bass')]),
    title: 'Serenade for strings',
  },
  { id: 'satb', name: 'SATB choir', description: 'Soprano, alto, tenor and bass staves, ready for lyrics.', builtIn: true, instruments: SATB, title: 'Anthem', tempo: 80 },
  {
    id: 'satb-piano',
    name: 'SATB and piano',
    description: 'Choir with a piano part under it.',
    builtIn: true,
    instruments: [...SATB, I('piano')],
    title: 'Anthem',
    tempo: 80,
  },
  {
    id: 'wind-quintet',
    name: 'Wind quintet',
    description: 'Flute, oboe, clarinet, horn and bassoon.',
    builtIn: true,
    instruments: B('winds', [I('flute'), I('oboe'), I('clarinet'), I('horn'), I('bassoon')]),
    title: 'Wind quintet',
  },
  {
    id: 'brass-quintet',
    name: 'Brass quintet',
    description: 'Two trumpets, horn, trombone and bass trombone.',
    builtIn: true,
    instruments: B('brass', [I('trumpet-bb', 'Trumpet in B♭ 1'), I('trumpet-bb', 'Trumpet in B♭ 2'), I('horn'), I('trombone'), I('trombone', 'Bass trombone')]),
    title: 'Brass quintet',
  },
  {
    id: 'concert-band',
    name: 'Concert band',
    description: 'Compact wind band with saxes, brass and percussion. Empty staves hide.',
    builtIn: true,
    instruments: [
      ...B('woodwind', [
        I('flute'),
        I('oboe'),
        I('clarinet', 'Clarinet in B♭ 1'),
        I('clarinet', 'Clarinet in B♭ 2'),
        I('bass-clarinet'),
        I('bassoon'),
        I('alto-sax'),
        I('tenor-sax'),
        I('baritone-sax'),
      ]),
      ...B('brass', [I('trumpet-bb', 'Trumpet in B♭ 1'), I('trumpet-bb', 'Trumpet in B♭ 2'), I('horn'), I('trombone')]),
      ...B('percussion', [I('timpani'), I('snare-drum'), I('bass-drum'), I('cymbals')]),
    ],
    title: 'March',
    key: -2,
    tempo: 120,
    staffSize: 'small',
    hideEmpty: true,
  },
  {
    id: 'orchestra',
    name: 'Symphony orchestra',
    description: 'Compact orchestra: woodwind, brass, timpani and strings. Empty staves hide.',
    builtIn: true,
    instruments: [
      ...B('woodwind', [I('flute'), I('oboe'), I('clarinet'), I('bassoon')]),
      ...B('brass', [I('horn'), I('trumpet-bb'), I('trombone')]),
      I('timpani'),
      ...B('strings', [I('violin', 'Violin I'), I('violin', 'Violin II'), I('viola'), I('cello'), I('double-bass')]),
    ],
    title: 'Symphony',
    staffSize: 'small',
    hideEmpty: true,
  },
  {
    id: 'big-band',
    name: 'Jazz big band',
    description: 'Saxes, trumpets, trombones and a rhythm section, swung. Empty staves hide.',
    builtIn: true,
    instruments: [
      ...B('saxes', [I('alto-sax', 'Alto sax 1'), I('alto-sax', 'Alto sax 2'), I('tenor-sax', 'Tenor sax 1'), I('tenor-sax', 'Tenor sax 2'), I('baritone-sax', 'Baritone sax')]),
      ...B('trumpets', [I('trumpet-bb', 'Trumpet 1'), I('trumpet-bb', 'Trumpet 2'), I('trumpet-bb', 'Trumpet 3'), I('trumpet-bb', 'Trumpet 4')]),
      ...B('trombones', [I('trombone', 'Trombone 1'), I('trombone', 'Trombone 2'), I('trombone', 'Trombone 3'), I('trombone', 'Bass trombone')]),
      ...B('rhythm', [I('guitar', 'Guitar', { slash: 'beat' }), I('piano'), I('double-bass', 'Bass'), I('drum-kit', 'Drums')]),
    ],
    title: 'Chart',
    key: -3,
    tempo: 160,
    bars: 32,
    staffSize: 'small',
    hideEmpty: true,
    swing: 'swing',
    house: 'jazz',
  },
  {
    id: 'lead-sheet',
    name: 'Lead sheet',
    description: 'One melody staff for the tune and chord symbols, in the jazz style.',
    builtIn: true,
    instruments: [I('piano', 'Melody', { oneStaff: true })],
    title: 'Tune',
    bars: 32,
    tempo: 120,
    house: 'jazz',
  },
  {
    id: 'rock-band',
    name: 'Rock band',
    description: 'Vocals, two guitars and bass with tab, and drums.',
    builtIn: true,
    instruments: [I('soprano', 'Vocals'), I('guitar', 'Guitar 1', { tab: 'with' }), I('guitar', 'Guitar 2', { tab: 'with' }), I('bass-guitar', 'Bass', { tab: 'with' }), I('drum-kit', 'Drums')],
    title: 'Song',
    tempo: 120,
    bars: 32,
  },
  { id: 'piano-solo', name: 'Piano solo', description: 'One grand staff.', builtIn: true, instruments: [I('piano')], title: 'Piece' },
  { id: 'guitar-tab', name: 'Guitar solo with tab', description: 'Guitar notation with tablature under it.', builtIn: true, instruments: [I('guitar', undefined, { tab: 'with' })], title: 'Study' },
];

export function templateById(id: string, more: ScoreTemplate[] = []): ScoreTemplate | undefined {
  return [...TEMPLATES, ...more].find((t) => t.id === id);
}

/** What the New score dialog lets the user change on top of the template. */
export interface TemplateChoices {
  title?: string;
  composer?: string;
  key?: number;
  time?: TimeSig;
  tempo?: number;
  bars?: number;
  pickup?: number;
}

/** The parts of one template instrument (two for a piano unless `oneStaff`). */
function partsOf(ti: TemplateInstrument, bars: number): Part[] {
  const made = makeParts(ti.instrument, bars, ti.name);
  const parts = ti.oneStaff ? made.slice(0, 1).map(({ group: _g, ...p }) => p) : made;
  return parts.map((p, i) => {
    const out: Part = { ...p };
    if (i === 0 && ti.clef) out.clef = ti.clef;
    if (ti.tab) out.tab = ti.tab;
    if (ti.tuning) out.tuning = ti.tuning;
    if (ti.chordDiagrams) out.chordDiagrams = true;
    if (ti.slash) out.measures = out.measures.map(() => ({ ...emptyMeasure(), slash: ti.slash }));
    return out;
  });
}

/** A new, empty score laid out as the template says. Choices win over the template's defaults. */
export function scoreFromTemplate(t: ScoreTemplate, choices: TemplateChoices = {}): Score {
  const bars = Math.max(1, choices.bars ?? t.bars ?? 16);
  let score = newScore({
    title: choices.title?.trim() || t.title || '',
    composer: choices.composer?.trim() ?? '',
    key: choices.key ?? t.key ?? 0,
    time: choices.time ?? t.time ?? { beats: 4, beatType: 4 },
    tempo: choices.tempo ?? t.tempo ?? 96,
    bars,
    pickup: choices.pickup ?? t.pickup,
    instruments: [],
  });
  const list = t.instruments.length ? t.instruments : [I('violin')];
  // Brackets: each run of consecutive instruments with the same label gets an id of its own.
  let runLabel: string | undefined;
  let runId = '';
  const parts: Part[] = [];
  for (const ti of list) {
    if (ti.bracket !== runLabel) {
      runLabel = ti.bracket;
      runId = uid();
    }
    for (const p of partsOf(ti, bars)) parts.push(ti.bracket ? { ...p, bracket: runId } : p);
  }
  score = { ...score, parts };
  if (t.staffSize) score = setLayoutStaffSize(score, SCORE_LAYOUT, t.staffSize) ?? score;
  if (t.hideEmpty) score = setHideEmpty(score, SCORE_LAYOUT, { hideEmpty: true }) ?? score;
  if (t.swing && t.swing !== 'straight') score = withMix(score, { swing: t.swing });
  if (t.house) score = { ...score, engraving: { ...score.engraving, house: t.house } };
  return score;
}

/** The instruments of a template as one line: "Violin I, Violin II, Viola, Cello". */
export function templateSummary(t: ScoreTemplate, max = 6): string {
  const names = t.instruments.map((i) => i.name ?? instrumentById(i.instrument).name);
  return names.length > max ? `${names.slice(0, max).join(', ')} and ${names.length - max} more` : names.join(', ');
}

/** What sort of line-up a template is, for its icon in the New score dialog. */
export type TemplateKind = 'blank' | 'choir' | 'strings' | 'piano' | 'solo' | 'winds' | 'brass' | 'band' | 'orchestra' | 'guitar' | 'leadsheet' | 'mixed';

export function templateKind(t: ScoreTemplate): TemplateKind {
  const list = t.instruments;
  if (!list.length) return 'blank';
  if (list.length === 1 && list[0].oneStaff) return 'leadsheet';
  const fams = list.map((i) => instrumentById(i.instrument).family);
  const has = (f: string) => fams.includes(f as (typeof fams)[number]);
  const only = (...fs: string[]) => fams.every((f) => fs.includes(f));
  if (only('voices', 'keyboards') && fams.filter((f) => f === 'voices').length >= 2) return 'choir';
  if (only('keyboards')) return 'piano';
  if (only('guitars')) return 'guitar';
  if (only('strings')) return 'strings';
  if (only('brass')) return 'brass';
  // A wind quintet has a horn among its woodwind.
  if (only('woodwind', 'brass') && fams.filter((f) => f === 'woodwind').length >= fams.length / 2) return 'winds';
  if (list.some((i) => i.instrument === 'drum-kit')) return 'band';
  if (has('strings') && (has('woodwind') || has('brass'))) return 'orchestra';
  if ((has('woodwind') || has('brass')) && has('percussion')) return 'band';
  if (list.length === 2 && has('keyboards')) return 'solo';
  return 'mixed';
}

/** How many staves a template makes (a piano is two, tablature is not counted). */
export function templateStaves(t: ScoreTemplate): number {
  return t.instruments.reduce((n, i) => n + (i.oneStaff ? 1 : instrumentById(i.instrument).staves.length), 0);
}

/**
 * A template from a score: its instruments (names, clefs, tab, slashes, brackets), opening key, time
 * and tempo, length and page style. Never its notes, marks or text.
 */
export function templateFromScore(score: Score, name: string, id = `user-${uid()}`): ScoreTemplate {
  const instruments: TemplateInstrument[] = instrumentBlocks(realParts(score.parts)).map((block) => {
    const p = block[0];
    const inst = instrumentById(p.instrument);
    const ti: TemplateInstrument = { instrument: p.instrument };
    if (p.name !== inst.name) ti.name = p.name;
    if (p.clef !== inst.staves[0].clef) ti.clef = p.clef;
    if (p.tab) ti.tab = p.tab;
    if (p.tuning) ti.tuning = p.tuning;
    if (p.chordDiagrams) ti.chordDiagrams = true;
    const slash = p.measures[0]?.slash;
    if (slash && p.measures.every((m) => m.slash === slash)) ti.slash = slash;
    if (p.bracket) ti.bracket = p.bracket;
    if (block.length < inst.staves.length) ti.oneStaff = true;
    return ti;
  });
  const layout = score.layouts?.[SCORE_LAYOUT];
  const t: ScoreTemplate = {
    id,
    name: name.trim() || score.title || 'My template',
    description: `Made from “${score.title || 'Untitled'}”.`,
    instruments,
    key: keyAt(score, 0),
    time: { ...timeAt(score, 0) },
    tempo: score.tempo,
    bars: score.bars.length,
  };
  if (score.title) t.title = score.title;
  const pickup = pickupTicks(score);
  if (pickup) t.pickup = pickup;
  if (layout?.staffSize) t.staffSize = layout.staffSize;
  if (layout?.hideEmpty) t.hideEmpty = true;
  if (score.mix?.swing && score.mix.swing !== 'straight') t.swing = score.mix.swing;
  if (score.engraving?.house) t.house = score.engraving.house;
  return t;
}

/** A template read back from storage, or null when it is damaged. */
export function parseTemplate(raw: unknown): ScoreTemplate | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Partial<ScoreTemplate>;
  if (typeof t.id !== 'string' || typeof t.name !== 'string' || !Array.isArray(t.instruments)) return null;
  const instruments = t.instruments.filter((i): i is TemplateInstrument => !!i && typeof i === 'object' && typeof (i as TemplateInstrument).instrument === 'string');
  if (!instruments.length) return null;
  return { ...(t as ScoreTemplate), instruments, builtIn: false, description: typeof t.description === 'string' ? t.description : '' };
}
