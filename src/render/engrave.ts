/**
 * Draws a score into a container with VexFlow and reports where everything landed,
 * so the editor can hit-test taps, highlight the selection and move the playback line.
 */
import {
  Accidental,
  Articulation as VexArticulation,
  BarlineType,
  Beam,
  ClefNote,
  Dot,
  Element as VexElement,
  Font,
  Formatter,
  Fraction,
  GraceNote,
  GraceNoteGroup,
  Metrics,
  Modifier,
  MultiMeasureRest,
  NoteSubGroup,
  type RenderContext,
  Renderer,
  Stave,
  StaveConnector,
  StaveNote,
  StaveTie,
  SVGContext,
  Tuplet,
  Voice,
  VoltaType,
} from './vexflow';
import { BASE_TICKS, barTicks, eventTicks, isCompound, tupletStack } from '../model/durations';
import { clefCentre, diatonic, fromDiatonic, keyName, vexKey } from '../model/pitch';
import { ACC_CODES, applyQuarterAccidentals, hasQuarterNotes } from './quarterAccidentals';
import { guessSystems, SystemBreaker, type Sys } from './breaks';
import { barNumber, capacityAt, clefAt, keyAt, pickupTicks, isGroupEnd, isGroupStart, readingBars, timeAt } from '../model/score';
import { barMarkers, clefSpots, endingLabel, endingRun, MARKER_LABELS, markerAtStart } from '../model/structure';
import type { Articulation, Clef, NoteEvent, NoteHead, Part, Pitch, Score, TimeSig, TupletRef, VoiceNo } from '../model/types';
import { headOf, isGhost, isPercussion, staffLines } from '../model/percussion';
import { displayKeyAt, displayScore } from '../model/written';
import { drawSpanners, noSpanners } from './spanners';
// Lines and ornaments
import { addArpeggios, addLineMarks, addLineRoom, LinePass, trillOrnament } from './lines';
import { MARK_LINE_STEP, markedVoices, voiceMarkOffset } from './markLines';
import { VOICES, voiceEvents, voicesOf, voiceStem } from '../model/voices';
import { addTextRoom, freeStack, hasSystemText, removeTextRoom, SystemText, TEMPO_ROOM, textRoom, type FreeTextBox, type TextLines } from './text';
import { shownFreeTexts } from '../model/freetext';
import { titleBlock, type PageHeader } from './titleBlock';
import { TITLE_DETAILS } from '../model/titlePage';
import { isEmptyBar, multiRestGroups, pageGeometry, paginate, type PageGeometry, type PaginateOptions, type PageSizeId, type StaffSizeId } from '../model/pages';
import { addStringMarks, dropDrawnMarks } from './stringmarks';
import { rehearsalLabels } from '../model/textmarks';
import { overrideBeams } from './beaming';
import { hasEngraving, stemSign } from '../model/stems';
import { drawTremoloBeams, tremoloBeams, tremoloEndpoint, tremoloPlan, unbeamPairs, type TremoloBeams } from './tremolo';
import type { ViewLayout } from '../model/layouts';
import { shortName, shownStaves } from '../model/staffHiding';
import { alignMarkLines, clearance, Skyline, type Box, type MarkItem } from './skyline';
import { houseFonts, houseFontsReady, houseOf, spacingFactor, swapFamily, useHouse } from './house';
import { DYNAMIC_GLYPHS } from './glyphs';
import { signLooks, sourceBar } from '../model/barRepeats';
import { drawRepeatSign, SIGN_NUMBER_ROOM, signRuns, type SignBox } from './barRepeats';
import { exprTextWidth } from './text';
import { barReminders } from '../model/accidentals';
// --- Guitar and rhythm section ---
import type { SlashKind } from '../model/types';
import { isFretted, showsDiagrams, tuningOf } from '../model/guitar';
import { DIAGRAM_ROOM, drawChordDiagram, drawTabNotes, makeTabStave, tabBottom, tabExtent, tabHitBox, tabInfo, tabTop, type TabInfo } from './guitar';
// Guitar techniques
import { addGhostBrackets, addGuitarMarks, addGuitarRoom, GuitarPass } from './guitarTech';
import { drawTabSlashes } from './guitar';
// Capo and number charts
import { chordLooks, isCapoText, lookOf, type ChordLooks } from './chordLooks';
import { nextInVoice } from '../model/gliss';
import type { TabNote } from './vexflow';
import { drawNoteNames } from './theory';
import { octaveAbove, octaveSpans } from '../model/lines';
import { isMovementEnd, isMovementStart, movementBreakAfter, movementTitleAt, strongerBreak } from '../model/movements';
// Staves: cross-staff notes, cue notes and ossia staves.
import { crossTarget, isCueLane, ossiaAsDrawn } from '../model/staves';
import { crossBeams, drawCueLabel, noteScale, OSSIA_ROOM, OSSIA_SCALE, OSSIA_SPACE, ossiaStave, ossiaTop, SmallNote } from './staves';
// Drag items: marks moved by hand.
import { itemKey } from '../model/offsets';
import { closeItem, openItem, stripItemMarkers } from './items';

export interface EventBox {
  partId: string;
  eventId: string;
  measureIdx: number;
  tick: number;
  systemIdx: number;
  voice: VoiceNo;
  isRest: boolean;
  /** Set on the tap target of one of the event's grace notes. */
  grace?: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MeasureBox {
  partId: string;
  measureIdx: number;
  systemIdx: number;
  clef: Clef;
  /** Clef changes in the middle of the bar: where each small clef stands, its moment, and the clef from there on. */
  clefChanges?: { x: number; tick: number; clef: Clef }[];
  x: number;
  w: number;
  noteStartX: number;
  noteEndX: number;
  topLineY: number;
  bottomLineY: number;
  spacing: number;
}

export interface SystemBox {
  idx: number;
  x: number;
  w: number;
  top: number;
  bottom: number;
  firstMeasure: number;
  lastMeasure: number;
  // --- Layout: hand adjustments ---
  /** Extra room above this system, dragged by hand (layout units). */
  gap?: number;
  /** Page view: room the page added above this system to spread its systems out, and the page it is on. */
  spread?: number;
  page?: number;
  /** Layout quality: the part ids of the staves on this system, when empty staves are hidden on it. */
  staves?: string[];
}

export interface Layout {
  /** Size in unzoomed units; multiply by zoom for CSS pixels. */
  width: number;
  height: number;
  zoom: number;
  events: EventBox[];
  measures: MeasureBox[];
  systems: SystemBox[];
  /** The lyric and chord lines of each staff on each system, for the text entry box. */
  textLines: (TextLines & { partId: string; systemIdx: number })[];
  /** Text leftovers: where each piece of staff and system text was drawn, for selecting and dragging it. */
  freeTexts: (FreeTextBox & { systemIdx: number })[];
  /** Page view: where each page sits, and the title block of page 1 (unzoomed units). */
  pages?: PageBox[];
  header?: PageHeader;
}

export interface EngraveOptions {
  /** Available width in CSS pixels. */
  width: number;
  zoom: number;
  /** Part ids to draw, in score order. */
  visible: string[];
  /** Transposing instruments: show sounding pitch instead of written pitch. */
  concertPitch?: boolean;
  // --- Page layout ---
  /** Lay the systems onto fixed pages. `width` is then ignored and `zoom` only sets the display size. */
  page?: { size: PageSizeId; staff: StaffSizeId };
  /** Collapse runs of empty bars into multi-bar rests (used in parts). */
  multiRests?: boolean;
  /**
   * A part layout: the instrument's name, printed at the top left of page 1 (staves then carry no names).
   * Hook for written pitch: a transposing part is drawn through the same note code as the full score.
   */
  partName?: string;
  /**
   * The view's own layout (the score's or this part's): breaks, and gaps dragged by hand. Without
   * one, the breaks kept on the bars apply.
   */
  layout?: ViewLayout;
  // --- Theory tools ---
  /** Letter names on the noteheads (teaching): inside them or beside them. */
  noteNames?: 'inside' | 'beside';
  // --- Performance ---
  /**
   * Keep each system's drawing in `container` from one call to the next and draw again only the
   * systems whose bars, place or surroundings changed (the editor's own view of the score). The
   * result is the same as drawing everything again. Print and export leave this off.
   */
  incremental?: boolean;
  /**
   * Mark the notes, beams and tuplets of voices 2 to 4 with a `cz-voiceN` class, so the editor can
   * colour them by voice. Print, export and the performance view leave this off and stay black.
   */
  voiceClasses?: boolean;
}

// --- Performance: VexFlow's SVG context deep-clones its state on every save and restore (thousands of
// times per score). The state holds only strings and numbers, so a shallow copy does the same job.
type SavedState = { font: string; state: Record<string, unknown>; attributes: Record<string, unknown> };
const svgProto = SVGContext.prototype as unknown as {
  save: () => unknown;
  restore: () => unknown;
};
type SvgState = { stateStack: SavedState[]; fontCSSString: string; state: Record<string, unknown>; attributes: Record<string, unknown> };
svgProto.save = function (this: SvgState) {
  this.stateStack.push({ font: this.fontCSSString, state: { ...this.state }, attributes: { ...this.attributes } });
  return this;
};
svgProto.restore = function (this: SvgState) {
  const saved = this.stateStack.pop();
  if (saved) {
    this.state = { ...saved.state };
    this.attributes = { ...saved.attributes };
    this.fontCSSString = saved.font;
  }
  return this;
};

// Layout quality: house styles. Drawing code names 'Bravura' and 'Academico'; the style in force swaps them.
const svgSetFont = SVGContext.prototype.setFont;
SVGContext.prototype.setFont = function (this: SVGContext, f?: Parameters<typeof Font.validate>[0], size?: string | number, weight?: string | number, style?: string) {
  const info = Font.validate(f, size, weight, style);
  return svgSetFont.call(this, { ...info, family: swapFamily(info.family ?? '') });
};

// VexFlow looks up engraving defaults by dotted path, and measures the same glyphs over and over. Both
// answers never change while the app runs (fonts are fixed), so they are remembered.
const metricsCache = new Map<string, unknown>();
const metricsGet = Metrics.get.bind(Metrics);
Metrics.get = ((key: string, defaultValue?: unknown) => {
  const id = defaultValue === undefined ? key : `${key}\u0000${String(defaultValue)}`;
  if (metricsCache.has(id)) return metricsCache.get(id);
  const value = metricsGet(key, defaultValue as never);
  metricsCache.set(id, value);
  return value;
}) as typeof Metrics.get;

// VexFlow finds a drawn element by its id in the whole document. The same notes can be drawn twice in it:
// the screen's score while a print or export is engraved, and (performance) a system's old drawing while
// it is drawn again, until the new one is swapped in. So the groups opened with an id while engraving are
// remembered, and the lookup finds the one in the drawing being made.
let drawnIds: Map<string, Element> | null = null;
const svgOpenGroup = SVGContext.prototype.openGroup;
SVGContext.prototype.openGroup = function (this: SVGContext, cls?: string, id?: string) {
  const group = svgOpenGroup.call(this, cls, id);
  if (id && drawnIds && !drawnIds.has(id)) drawnIds.set(id, group as Element);
  return group;
} as typeof svgOpenGroup;
const lookupProto = VexElement.prototype as unknown as { getSVGElement: (suffix?: string) => SVGElement | undefined; attrs: { id: string } };
const getSVGElement = lookupProto.getSVGElement;
lookupProto.getSVGElement = function (this: { attrs: { id: string } }, suffix = '') {
  return (drawnIds?.get(`${this.attrs.id}${suffix}`) as SVGElement | undefined) ?? getSVGElement.call(this, suffix);
};

type Measured = { _textMetrics: TextMetrics; _height: number; _width: number; metricsValid: boolean; fontInfo: Record<string, unknown>; text: string };
const textCache = new Map<string, TextMetrics>();
const elementProto = VexElement.prototype as unknown as { measureText: () => TextMetrics };
const measureText = elementProto.measureText;
elementProto.measureText = function (this: Measured) {
  const f = this.fontInfo;
  const key = `${f.family}|${f.size}|${f.weight}|${f.style}|${this.text}`;
  let metrics = textCache.get(key);
  if (!metrics) {
    metrics = measureText.call(this);
    // Only once the fonts have loaded: earlier measurements use a fallback font.
    if (typeof document === 'undefined' || document.fonts?.status === 'loaded') textCache.set(key, metrics);
    return metrics;
  }
  this._textMetrics = { ...metrics };
  this._height = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
  this._width = metrics.width;
  this.metricsValid = true;
  return this._textMetrics;
};

const STAVE_STEP = 106;
/** Room above the first staff of a system (VexFlow adds 40 more) and below its last staff. */
const SYSTEM_TOP = 16;
const FIRST_SYSTEM_TOP = 38;
const SYSTEM_BOTTOM = 56;
const MARGIN = 12;
const MIN_BAR = 86;
/** Extra width a bar gets for each note with grace notes. */
const GRACE_ROOM = 12;

/** VexFlow's codes for the articulations that sit on the notehead side, and for those always above. */
const NEAR_HEAD: Partial<Record<Articulation, string>> = { staccato: 'a.', tenuto: 'a-', accent: 'a>' };
const ALWAYS_ABOVE: Partial<Record<Articulation, string>> = { marcato: 'a^', fermata: 'a@a', upbow: 'a|', downbow: 'am' };

// --- Drag items: the event each tuplet bracket starts on, and which bracket it is (outer or nested).
const tupletOwners = new WeakMap<Tuplet, { ev: NoteEvent; kind: 'tuplet' | 'tuplet2' }>();

// --- Nested tuplets ---
/** Extra room between an outer tuplet bracket and the bracket nested in it. */
const NESTED_GAP = 5;

/** A VexFlow tuplet whose bracket can stand further off the notes (for the outer one of a nested pair). */
class NestableTuplet extends Tuplet {
  setExtraOffset(gap: number): this {
    this.options.yOffset = -this.options.location * gap;
    return this;
  }
}

/** One voice of one bar, ready to format. */
interface BuiltLane {
  voiceNo: VoiceNo;
  events: NoteEvent[];
  notes: StaveNote[];
  voice: Voice;
  beams: Beam[];
  tuplets: Tuplet[];
  /** Each event's grace notes, drawn small before it. */
  graces: GraceNote[][];
  /** Text leftovers: the beams of each two-note tremolo, drawn once the notes are placed. */
  tremolos: TremoloBeams[];
  /** Mid-bar clef changes hung in front of notes of this voice, with the moment each takes effect. */
  clefNotes: { note: ClefNote; tick: number; clef: Clef }[];
  /**
   * Guitar and rhythm section: a bar of beat slashes draws one slash per beat in place of its notes.
   * `real` are the bar's own events (voice 1) and, for each, the slash it falls on.
   */
  real?: { events: NoteEvent[]; slashOf: number[] };
  /** Staves: the staff each note is drawn on, as a step from its own (-1 above, 1 below, 0 its own). */
  cross: number[];
}

// --- Staves: how a voice is drawn (small notes, notes on the other staff, cue voices left out) ---
interface LaneLook {
  /** Draw this note small (cue and ossia notes). */
  scale?: (ev: NoteEvent) => number | undefined;
  /** A note drawn on another staff of the instrument: that staff's clef there, and which way it is. */
  cross?: (ev: NoteEvent, tick: number) => { clef: Clef; step: number } | undefined;
  /** Leave out voices that hold only a cue (the full score, unless cues are shown in it). */
  hideCues?: boolean;
  /** Guitar and rhythm section: draw the notes as slashes, moved this many steps from the middle line. */
  slash?: SlashKind;
  slashShift?: number;
}

/** VexFlow's clef, and its small 8: treble 8vb is the treble clef with notes read an octave lower. */
const vexClef = (c: Clef): string => (c === 'treble8vb' ? 'treble' : c);
const clefMark = (c: Clef): string | undefined => (c === 'treble8vb' ? '8vb' : undefined);
const clefShift = (c: Clef): number => (c === 'treble8vb' ? -1 : 0);

function timeSpec(t: TimeSig): string {
  return t.symbol === 'common' ? 'C' : t.symbol === 'cut' ? 'C|' : `${t.beats}/${t.beatType}`;
}

function beamGroups(t: TimeSig): Fraction[] {
  if (isCompound(t)) return [new Fraction(3, 8)];
  if (t.beatType === 2) return [new Fraction(1, 2)];
  if (t.beatType >= 8) return Beam.getDefaultBeamGroups(timeSpec(t));
  return [new Fraction(1, 4)];
}

/**
 * Where a voice sits on its side of a shared staff (voices 1 and 3 go up, 2 and 4 down): 1 for the
 * first voice on that side, 2 for the second (voice 3 beside voice 1, voice 4 beside voice 2). Rests
 * of both take the same place on their side; where they meet, VexFlow sets them side by side.
 */
function voiceRestLevel(voices: { voice: VoiceNo }[], voice: VoiceNo): number {
  return voices.filter((v) => v.voice <= voice && v.voice % 2 === voice % 2).length;
}

/**
 * Lay out one voice. `stem` is 0 for a staff with one voice (stems follow the notes), or 1 / -1 when
 * voices share it: then voices 1 and 3 point up, 2 and 4 down, and their rests move out of each
 * other's way (up or down with their stems).
 */
function buildLane(score: Score, part: Part, measureIdx: number, events: NoteEvent[], voiceNo: VoiceNo, stem: 0 | 1 | -1, look: LaneLook = {}): BuiltLane {
  const time = timeAt(score, measureIdx);
  // Each note is placed in the clef in force where it starts (a clef can change in the middle of the bar).
  const cap = capacityAt(score, measureIdx);
  const starts: number[] = [];
  events.reduce((t, ev) => (starts.push(t), t + eventTicks(ev, cap)), 0);
  // Staves: a cross-staff note is placed in the clef of the staff it is drawn on.
  const crossed = events.map((ev, i) => look.cross?.(ev, starts[i]));
  const clefs = starts.map((t, i) => crossed[i]?.clef ?? clefAt(part, measureIdx, t));
  // Steps to move a rest out of the other voices' way. Whole and half rests hang from and sit on lines, so they move less.
  const restShift = (ev: NoteEvent) => stem * (ev.base === 'h' || (ev.base === 'w' && stem === 1) ? 2 : 4);
  // Text leftovers: two-note tremolos, whose notes each sound for half their written value.
  const pairs = tremoloPlan(events, (i) => diatonic(clefCentre(clefs[i])), stem);
  // Percussion: a lone voice on a drum staff keeps its stems up.
  const up = !stem && isPercussion(part.instrument);
  // Stems and beams: a note's own stem direction wins (not on a two-note tremolo or a slash).
  const own = (i: number) => (events[i].stem && events[i].pitches.length && !pairs.members[i] && !look.slash ? stemSign(events[i].stem) : 0);
  const notes = events.map((ev, i) => {
    const clef = clefs[i];
    const centre = diatonic(clefCentre(clef));
    const rest = ev.pitches.length === 0;
    // Slash bars: one slash notehead on the middle line in place of the notes.
    const slashed = !!look.slash && !rest;
    const struct = {
      keys: rest ? [vexKey(fromDiatonic(centre + restShift(ev), 0))] : slashed ? [vexKey(fromDiatonic(centre + (look.slashShift ?? 0), 0))] : ev.pitches.map((p) => headedKey(p, ev)),
      ...(slashed ? { type: 's' } : {}),
      duration: rest ? `${ev.base}r` : ev.base,
      dots: ev.dots,
      clef: vexClef(clef),
      octaveShift: clefShift(clef),
      autoStem: !rest && !stem && !pairs.members[i] && !up && !own(i),
      ...(own(i) ? { stemDirection: own(i) } : stem ? { stemDirection: stem } : pairs.members[i] ? { stemDirection: pairs.members[i].stem } : up ? { stemDirection: 1 } : {}),
      alignCenter: !!ev.measureRest,
    };
    const full = pairs.members[i] ? tremoloEndpoint(struct, pairs.members[i].beams) : struct;
    // Staves: cue and ossia notes are drawn small.
    const scale = look.scale?.(ev);
    const note = scale ? new SmallNote(full, scale) : new StaveNote(full);
    for (let d = 0; d < ev.dots; d++) Dot.buildAndAttach([note], { all: true });
    note.setAttribute('id', ev.id);
    addTextRoom(ev, note);
    // Beat slashes have no stems.
    if (look.slash === 'beat') note.getStem()?.setVisibility(false);
    return note;
  });
  const graces = events.map((ev, i) => (ev.pitches.length && ev.graces?.length && !look.slash ? attachGraces(notes[i], ev, clefs[i], stem) : []));
  // Tuplets change how long their notes last, so they are set up before the voice counts its beats.
  // Nested tuplets: inner groups are made first, so VexFlow stacks the outer bracket further out.
  const runs: { notes: StaveNote[]; ref: TupletRef; nested: boolean; first: number; depth: number }[] = [];
  const deepest = Math.max(0, ...events.map((ev) => tupletStack(ev).length));
  for (let d = deepest - 1; d >= 0; d--) {
    events.forEach((ev, i) => {
      const ref = tupletStack(ev)[d];
      // Text leftovers: a two-note tremolo is drawn as one, not as a tuplet.
      if (!ref || pairs.members[i]) return;
      const nested = tupletStack(ev).length > 1;
      if (i > 0 && tupletStack(events[i - 1])[d]?.id === ref.id) {
        const run = runs[runs.length - 1];
        run.notes.push(notes[i]);
        run.nested ||= nested;
      } else runs.push({ notes: [notes[i]], ref, nested, first: i, depth: d });
    });
  }
  const tuplets = runs.map(
    (run) => new NestableTuplet(run.notes, { numNotes: run.ref.actual, notesOccupied: run.ref.normal, ...(stem ? { location: stem } : {}) }),
  );
  // Drag items: each bracket remembers the event it starts on, which keeps its hand offset.
  tuplets.forEach((t, i) => tupletOwners.set(t, { ev: events[runs[i].first], kind: runs[i].depth === 0 ? 'tuplet' : 'tuplet2' }));
  const voice = new Voice({ numBeats: time.beats, beatValue: time.beatType }).setMode(Voice.Mode.SOFT);
  voice.addTickables(notes);
  const ownStems = notes.map((n) => ({ dir: n.getStemDirection(), auto: n.isAutoStem() }));
  const beams = unbeamPairs(Beam.generateBeams(notes, { groups: beamGroups(time), ...(stem || up ? { stemDirection: stem || 1 } : {}) }), notes, pairs);
  // Nested tuplets: VexFlow's beat grouping leaves a nested group of short notes unbeamed when a longer
  // note follows it in the same beat; such a group gets a beam of its own.
  for (const run of runs) {
    const runEvents = events.slice(run.first, run.first + run.notes.length);
    const short = runEvents.every((ev) => ['8', '16', '32', '64'].includes(ev.base));
    if (!run.nested || run.notes.length < 2 || !short || run.notes.some((n) => n.hasBeam())) continue;
    if (runEvents[0].pitches.length === 0 || runEvents[runEvents.length - 1].pitches.length === 0) continue;
    beams.push(new Beam(run.notes, !stem));
  }
  // Stems and beams: beams broken, joined or left off by hand, and stems turned by hand, win.
  if (hasEngraving(events) && !look.slash) {
    beams.splice(0, beams.length, ...overrideBeams(beams, notes, events, ownStems, stem || (up ? 1 : 0), (i) => !pairs.members[i]));
  }
  // Staves: a beam joining notes on two staves runs between them.
  const cross = crossed.map((c) => c?.step ?? 0);
  if (cross.some(Boolean)) beams.splice(0, beams.length, ...crossBeams(beams, (n) => cross[notes.indexOf(n)] ?? 0));
  // 64th notes: four unbroken beams over a long run are hard to count, so in a beam that has 64ths the
  // inner beams break at every eighth of the bar and between tuplets, and one beam carries on across.
  // A break never leaves a note on its own: its beams would be stubs.
  const lead = Math.max(0, barTicks(time) - cap);
  for (const beam of beams) {
    const at = beam.getNotes().map((n) => notes.indexOf(n as StaveNote));
    if (at.includes(-1) || !at.some((i) => events[i].base === '64')) continue;
    const breaks: number[] = [];
    let from = 0;
    at.forEach((i, k) => {
      const next = events[at[k + 1]];
      if (!next || k - from < 1 || at.length - 1 - k < 2) return;
      const onEighth = (lead + starts[i] + eventTicks(events[i], cap)) % BASE_TICKS['8'] === 0;
      if (!onEighth && events[i].tuplet?.id === next.tuplet?.id) return;
      breaks.push(k);
      from = k + 1;
    });
    if (breaks.length) beam.breakSecondaryAt(breaks);
  }
  // A beam already groups the three notes; without one, a bracket has to.
  // Nested tuplets always get brackets, so it is clear which notes each number covers.
  tuplets.forEach((tuplet, i) => tuplet.setBracketed(runs[i].nested || !runs[i].notes.every((n) => n.hasBeam())).setRatioed(false));
  // Beaming puts each outer tuplet on its stem side; the tuplets nested in it go on the same side.
  if (!stem) {
    runs.forEach((run, i) => {
      if (!run.nested) return;
      let first = run.first;
      while (first > 0 && tupletStack(events[first - 1])[0]?.id === tupletStack(events[run.first])[0]?.id) first -= 1;
      tuplets[i].setTupletLocation(notes[first].getStemDirection() === -1 ? Tuplet.LOCATION_BOTTOM : Tuplet.LOCATION_TOP);
    });
  }
  // An outer bracket stands a little further off than VexFlow's nesting step, to clear the inner number.
  runs.forEach((run, i) => {
    if (run.nested && run.ref.id === tupletStack(events[run.first])[0]?.id) tuplets[i].setExtraOffset(NESTED_GAP);
  });
  // Articulations go on once stems are settled: dots, lines and accents sit on the notehead side.
  events.forEach((ev, i) => {
    const note = notes[i];
    const headSide = note.getStemDirection() === 1 ? Modifier.Position.BELOW : Modifier.Position.ABOVE;
    const outside = stem === -1 ? Modifier.Position.BELOW : Modifier.Position.ABOVE;
    for (const mark of ev.artics ?? []) {
      if (NEAR_HEAD[mark]) note.addModifier(new VexArticulation(NEAR_HEAD[mark] as string).setPosition(headSide), 0);
      else if (ALWAYS_ABOVE[mark]) {
        // A lower voice takes its fermata underneath, turned over.
        const code = mark === 'fermata' && stem === -1 ? 'a@u' : (ALWAYS_ABOVE[mark] as string);
        note.addModifier(new VexArticulation(code).setPosition(outside), 0);
      }
      else if (mark === 'trill' && !ev.trillStart) note.addModifier(trillOrnament(ev), 0);
    }
    // Text and string markings: fingering, pizz./arco, harmonic, string number, tremolo.
    if (!look.slash) {
      addStringMarks(ev, note, stem);
      // Guitar techniques: tapping, vibrato, artificial harmonics, ghost brackets (and bends without tablature).
      if (ev.gtr && isFretted(part.instrument)) addGuitarMarks(ev, note, stem, !!tabInfo(part));
      // Percussion: ghost notes are in brackets too.
      else if (isGhost(ev) && isPercussion(part.instrument)) addGhostBrackets(note);
      // Lines and ornaments: mordents, turns, jazz marks, breath marks, the tr of a trill line.
      addLineMarks(ev, note, stem);
    }
  });
  return {
    voiceNo,
    events,
    notes,
    voice,
    beams,
    tuplets,
    graces,
    clefNotes: [],
    cross,
    tremolos: pairs.starts.map((i) => tremoloBeams(notes[i], notes[i + 1], pairs.members[i]?.beams ?? 1)),
  };
}

// --- Percussion: noteheads and one-line staves ------------------------------------------------------

/** VexFlow's notehead codes (the third part of a key: "g/5/x"). */
const HEAD_CODES: Record<NoteHead, string> = { x: 'x', 'circle-x': 'cx', diamond: 'di', slash: 's', triangle: 'tu' };

/** A note's VexFlow key, with its notehead when it is not the normal one. */
function headedKey(p: Pitch, ev?: NoteEvent): string {
  // Guitar techniques: a dead note has an x head.
  const head = headOf(p, ev) ?? (ev?.gtr?.dead ? 'x' : undefined);
  return head ? `${vexKey(p)}/${HEAD_CODES[head]}` : vexKey(p);
}

/** Single-line percussion: only the middle line is drawn, and barlines reach a space either side of it. */
function percussionStave(stave: Stave, part: Part): Stave {
  if (staffLines(part.instrument) !== 1) return stave;
  stave.setConfigForLines([0, 1, 2, 3, 4].map((l) => ({ visible: l === 2 })));
  stave.options.barlineSpan = { top: 1, bottom: 3 };
  return stave;
}

// --- Grace notes -------------------------------------------------------------------------------

/**
 * Hang a note's grace notes in front of it: small, stems up (down in voices 2 and 4), slashed for an
 * acciaccatura, beamed when there are several short ones, and slurred into the main note.
 */
function attachGraces(note: StaveNote, ev: NoteEvent, clef: Clef, stem: 0 | 1 | -1): GraceNote[] {
  const list = ev.graces ?? [];
  const beamed = list.length > 1 && list.every((g) => g.base !== 'q');
  const out = list.map((g, i) => {
    const grace = new GraceNote({
      keys: g.pitches.map((p) => headedKey(p)),
      duration: g.base,
      clef: vexClef(clef),
      octaveShift: clefShift(clef),
      stemDirection: stem === -1 ? -1 : 1,
      // A beamed group carries one slash, through the first stem.
      slash: !!g.slash && (!beamed || i === 0),
    });
    grace.setAttribute('id', g.id);
    return grace;
  });
  const group = new GraceGroup(out, stem === -1);
  if (beamed) group.beamNotes();
  note.addModifier(group, 0);
  return out;
}

/** VexFlow curves the grace slur away from the grace stems: in voices 2 and 4 (stems down) it still has to go below. */
class GraceGroup extends GraceNoteGroup {
  constructor(
    notes: GraceNote[],
    private slurBelow: boolean,
  ) {
    super(notes, true);
  }

  getLayoutElements() {
    const out = super.getLayoutElements();
    if (this.slurBelow && this.slur instanceof StaveTie) this.slur.setDirection(1);
    return out;
  }
}

/** Tap target of a grace note: a little wider and taller than its head. */
function graceBox(grace: GraceNote, dy: number) {
  const left = grace.getNoteHeadBeginX();
  const right = grace.getNoteHeadEndX();
  const ys = grace.getYs();
  const top = Math.min(...ys) + dy;
  const bottom = Math.max(...ys) + dy;
  return { x: left - 3, y: top - 9, w: right - left + 6, h: bottom - top + 18 };
}

function buildBar(score: Score, part: Part, measureIdx: number, key: number, look: LaneLook = {}, reminders?: Set<string>): BuiltLane[] {
  // Staves: a voice holding only a cue is left out where cues are hidden.
  // Guitar and rhythm section: a bar shown as slashes (on a part shown as tablature only, low
  // enough to sit in the middle of the tab staff that stands in its place).
  const slash = part.measures[measureIdx]?.slash;
  if (slash) return [buildSlashLane(score, part, measureIdx, slash, tabInfo(part)?.mode === 'only' ? -3 : 0, look)];
  const voices = voicesOf(part.measures[measureIdx]).filter((v) => !(look.hideCues && isCueLane(v.events)));
  const shared = voices.length > 1;
  // Staves: a cue takes the stems-up side, so the player's own rests sit below it (as in Sibelius).
  const cued = shared && voices.some((v) => isCueLane(v.events));
  const stemOf = (voice: VoiceNo, events: NoteEvent[]) => (cued ? (isCueLane(events) ? 1 : -1) : voiceStem(voice, shared));
  const lanes = voices.map(({ voice, events }) => buildLane(score, part, measureIdx, events, voice, stemOf(voice, events), look));
  // VexFlow sorts out notes that meet at one moment by their order: with three voices it moves the
  // middle one right and keeps the outer ones' stems apart. Put a second voice on one side (voice 3
  // beside voice 1, or voice 4 beside voice 2) in the middle, so it is the one that steps aside.
  const order = (l: BuiltLane) => (voiceRestLevel(voices, l.voiceNo) > 1 ? 1 : voiceStem(l.voiceNo, shared) === -1 ? 2 : 0);
  lanes.sort((a, b) => order(a) - order(b));
  hangClefChanges(score, part, measureIdx, lanes);
  // Accidentals carry through the bar across all its voices.
  if (hasQuarterNotes(lanes)) applyQuarterAccidentals(lanes, key);
  else
    Accidental.applyAccidentals(
      lanes.map((l) => l.voice),
      keyName(key),
    );
  if (!isPercussion(part.instrument)) for (const lane of lanes) addCourtesy(lane, reminders);
  return lanes;
}

// --- Courtesy accidentals ------------------------------------------------------------------------

/** Force the accidentals the bar rules leave out where a note asks (or a reminder is due), bracketed when asked. */
function addCourtesy(lane: BuiltLane, reminders?: Set<string>): void {
  const force = (note: StaveNote, id: string, pitches: Pitch[]) =>
    pitches.forEach((p, i) => {
      const how = p.courtesy ?? (reminders?.has(`${id}:${i}`) ? 'show' : undefined);
      if (!how) return;
      let acc = note.getModifiersByType(Accidental.CATEGORY).find((m) => m.getIndex() === i) as InstanceType<typeof Accidental> | undefined;
      if (!acc) {
        acc = new Accidental(ACC_CODES[String(p.alter)] ?? 'n');
        note.addModifier(acc, i);
      }
      if (how === 'bracketed') acc.setAsCautionary();
    });
  lane.events.forEach((ev, i) => {
    if (!ev.pitches.length) return;
    force(lane.notes[i], ev.id, ev.pitches);
    (ev.graces ?? []).forEach((g, gi) => lane.graces[i][gi] && force(lane.graces[i][gi], g.id, g.pitches));
  });
}

// --- Guitar and rhythm section: slash bars ---------------------------------------------------------

/**
 * A bar shown as slashes. Rhythm slashes keep voice 1's rhythm with slash noteheads; beat slashes
 * draw one stemless slash per beat (dotted quarters in compound time), and each of the bar's own
 * events is tied to the slash of the beat it starts in, for taps, chord symbols and the cursor.
 */
function buildSlashLane(score: Score, part: Part, measureIdx: number, kind: SlashKind, shift: number, look: LaneLook = {}): BuiltLane {
  const events = part.measures[measureIdx].events;
  if (kind === 'rhythm') return buildLane(score, part, measureIdx, events, 1, 0, { ...look, slash: 'rhythm', slashShift: shift });
  const time = timeAt(score, measureIdx);
  const cap = capacityAt(score, measureIdx);
  const compound = isCompound(time);
  const beatTicks = compound ? (3 * 4 * 10080) / time.beatType : (4 * 10080) / time.beatType;
  const bases: Record<number, string> = compound ? { 2: 'w', 4: 'h', 8: 'q', 16: '8' } : { 1: 'w', 2: 'h', 4: 'q', 8: '8', 16: '16' };
  const base = bases[time.beatType] ?? 'q';
  const count = Math.max(1, Math.floor(cap / beatTicks));
  const slashes: NoteEvent[] = Array.from({ length: count }, (_, i) => ({
    id: `${events[0]?.id ?? 'bar'}-slash-${i}`,
    base: base as NoteEvent['base'],
    dots: compound ? 1 : 0,
    pitches: [{ step: 'B', alter: 0, octave: 4 }],
  }));
  // A voice that does not fill the bar exactly is fine here: it is drawn in soft mode.
  const lane = buildLane(score, part, measureIdx, slashes, 1, 0, { ...look, slash: 'beat', slashShift: shift });
  const slashOf: number[] = [];
  let tick = 0;
  for (const ev of events) {
    slashOf.push(Math.min(count - 1, Math.floor(tick / beatTicks)));
    tick += eventTicks(ev, cap);
  }
  // Chord symbols on the bar's own events make room over their slash.
  const given = new Set<number>();
  events.forEach((ev, i) => {
    if (!given.has(slashOf[i]) && ev.chordSymbol) {
      addTextRoom(ev, lane.notes[slashOf[i]]);
      given.add(slashOf[i]);
    }
  });
  lane.real = { events, slashOf };
  return lane;
}

// --- Clef changes in the middle of a bar ---------------------------------------------------------

/**
 * Hang a small clef in front of the note where each mid-bar clef change happens: in the first voice
 * (1 to 4) with a note or rest starting right there, else before voice 1's next note.
 */
function hangClefChanges(score: Score, part: Part, measureIdx: number, lanes: BuiltLane[]): void {
  const cap = capacityAt(score, measureIdx);
  for (const spot of clefSpots(part, measureIdx, cap)) {
    const lane = lanes.find((l) => l.voiceNo === spot.voice);
    if (!lane) continue;
    let t = 0;
    const idx = lane.events.findIndex((ev) => {
      const here = t === spot.at;
      t += eventTicks(ev, cap);
      return here;
    });
    // A change with no note after it shows as the small clef at the end of the bar instead.
    if (idx < 0) continue;
    const clefNote = new ClefNote(vexClef(spot.clef), 'small', clefMark(spot.clef));
    lane.notes[idx].addModifier(new ClefGroup([clefNote]), 0);
    lane.clefNotes.push({ note: clefNote, tick: spot.tick, clef: spot.clef });
  }
}

/** Space after a small mid-bar clef. */
const CLEF_GAP = 9;

/** A small clef hung before a note, with a little air between it and the note. */
class ClefGroup extends NoteSubGroup {
  preFormat() {
    const fresh = !this.preFormatted;
    super.preFormat();
    if (fresh) this.setWidth(this.getWidth() + CLEF_GAP);
  }
}

/** The clef the staff shows at the end of a bar: after the last small clef drawn inside it. */
function shownClefAtEnd(score: Score, part: Part, m: number): Clef {
  const cap = capacityAt(score, m);
  const drawn = clefSpots(part, m, cap).filter((s) => s.at < cap);
  return drawn.length ? drawn[drawn.length - 1].clef : clefAt(part, m);
}

const headerCache = new Map<string, number>();

/** Width taken by clef, key and time signature at the start of a stave. */
function headerWidth(clef: Clef | null, key: number | null, cancelKey: number | null, time: TimeSig | null): number {
  const id = `${clef}|${key}|${cancelKey}|${time ? timeSpec(time) : ''}`;
  const cached = headerCache.get(id);
  if (cached !== undefined) return cached;
  const stave = new Stave(0, 0, 500);
  if (clef) stave.addClef(vexClef(clef), 'default', clefMark(clef));
  if (key !== null) stave.addKeySignature(keyName(key), cancelKey !== null ? keyName(cancelKey) : undefined);
  if (time) stave.addTimeSignature(timeSpec(time));
  const w = stave.getNoteStartX();
  headerCache.set(id, w);
  return w;
}

/**
 * The tap target of a note or rest. Where voices share the staff each target reaches from its own
 * heads outwards (up for voices 1 and 3, down for 2 and 4), so a tap above or below picks the voice.
 */
function hitBox(note: StaveNote, rest: boolean, voiceNo: VoiceNo, split: boolean, topLineY: number, bottomLineY: number, dy: number) {
  const bb = note.getBoundingBox();
  // A rest with a mid-bar clef hung on it: its box would take in the clef, so use the rest itself.
  const byBox = rest && !note.getModifiersByType('NoteSubGroup').length;
  const left = byBox ? bb.getX() : note.getNoteHeadBeginX();
  const right = byBox ? bb.getX() + bb.getW() : note.getNoteHeadEndX();
  let y0 = Math.min(topLineY - 6, bb.getY() + dy);
  let y1 = Math.max(bottomLineY + 6, bb.getY() + bb.getH() + dy);
  if (split) {
    const heads = rest ? [bb.getY(), bb.getY() + bb.getH()] : note.getYs();
    if (voiceNo % 2 === 1) y1 = Math.max(...heads) + dy + 5;
    else y0 = Math.min(...heads) + dy - 5;
  }
  return { x: left - 4, y: y0 - 4, w: right - left + 8, h: y1 - y0 + 8 };
}

/** The start of each system: the line joining its staves, braces, the bar number and, on the first, the instrument names. */
function drawSystemStart(ctx: RenderContext, parts: Part[], staves: Stave[], sys: Sys, systemIdx: number, showNames: boolean, shortNames = false): void {
  if (parts.length > 1) {
    new StaveConnector(staves[0], staves[parts.length - 1]).setType('singleLeft').setContext(ctx).draw();
  }
  parts.forEach((_, pi) => {
    if (isGroupStart(parts, pi)) {
      new StaveConnector(staves[pi], staves[pi + 1]).setType('brace').setContext(ctx).draw();
    }
  });
  // --- Score templates: family brackets over runs of staves that share a bracket id ---
  for (let pi = 0; pi < parts.length; pi++) {
    const id = parts[pi].bracket;
    if (!id || parts[pi - 1]?.bracket === id) continue;
    let last = pi;
    while (parts[last + 1]?.bracket === id) last++;
    new StaveConnector(staves[pi], staves[last]).setType('bracket').setContext(ctx).draw();
  }
  if (sys.first > 0 && !sys.movementStart) {
    ctx.save();
    ctx.setFont('Academico', 9, 'normal', 'italic');
    ctx.fillText(String(sys.number), sys.x + 2, staves[0].getYForLine(0) - 8);
    ctx.restore();
  }
  if ((systemIdx === 0 || sys.movementStart) && showNames) {
    ctx.save();
    ctx.setFont('Academico', 11);
    parts.forEach((part, pi) => {
      if (isGroupEnd(parts, pi)) return;
      const staveMid = staves[pi].getYForLine(2);
      const y = isGroupStart(parts, pi) ? (staveMid + staves[pi + 1].getYForLine(2)) / 2 : staveMid;
      const name = part.name.length > 16 ? `${part.name.slice(0, 15)}…` : part.name;
      ctx.fillText(name, MARGIN - 4, y + 4);
    });
    ctx.restore();
  } else if (shortNames) {
    // Layout quality: short names on later systems, where empty staves may be hidden.
    ctx.save();
    ctx.setFont('Academico', 10);
    parts.forEach((part, pi) => {
      if (isGroupEnd(parts, pi)) return;
      const staveMid = staves[pi].getYForLine(2);
      const y = isGroupStart(parts, pi) ? (staveMid + staves[pi + 1].getYForLine(2)) / 2 : staveMid;
      ctx.fillText(shortName(part), MARGIN - 4, y + 4);
    });
    ctx.restore();
  }
}

export function engrave(container: HTMLElement, stored: Score, opts: EngraveOptions): Layout {
  return startEngrave(container, stored, opts).layout;
}

/**
 * Performance: engrave in steps. The whole score is laid out at once (which bars go on which system),
 * but only the systems down to `first` are drawn now; `run` and `drawTo` draw the rest, in order. Until
 * then the systems not drawn yet hold room of the size the ones drawn suggest, and the layout holds only
 * what is drawn (on page view, the pages that are complete). Without `first`, everything is drawn now.
 * A new engraving of the same container stops the one before.
 */
export function startEngrave(container: HTMLElement, stored: Score, opts: EngraveOptions, first?: DrawTarget): EngraveJob {
  // Transposing instruments: draw written pitch, each staff with its own key signature.
  // Capo and number charts: the chord symbols as this view shows them.
  const looks = chordLooks(displayScore(stored, !!opts.concertPitch), opts.visible, !!opts.concertPitch, opts.layout?.chords);
  const score = looks.score;
  // Performance: what is in force at each bar is found once per step, not searched for at every bar.
  return readingBars(score, () => engraveJob(container, stored, looks, opts, first));
}

function engraveJob(container: HTMLElement, stored: Score, looks: ChordLooks, opts: EngraveOptions, first?: DrawTarget): EngraveJob {
  const score = looks.score;
  running.get(container)?.cancel();
  // Performance: what this container showed after the last call, to reuse (forgotten until this call succeeds).
  const before = opts.incremental ? drawnBefore.get(container) : undefined;
  const ids = new Map<string, Element>();
  drawnIds = ids;
  drawnBefore.delete(container);
  if (!before) container.replaceChildren();
  const concert = !!opts.concertPitch;
  // Performance: a staff's key signature depends only on the concert key, so it is worked out once per key.
  const shownKeys = new Map<Part, Map<number, number>>();
  const partKey = (part: Part, m: number): number => {
    const concertKey = keyAt(score, m);
    let known = shownKeys.get(part);
    if (!known) shownKeys.set(part, (known = new Map()));
    let key = known.get(concertKey);
    if (key === undefined) known.set(concertKey, (key = displayKeyAt(score, part, m, concert)));
    return key;
  };
  // Page layout: on pages the systems are drawn at their real size and the pages scaled for display.
  const paged = opts.page ? pageGeometry(opts.page.size, opts.page.staff) : null;
  const zoom = paged ? 1 : opts.zoom;
  const pageW = paged ? paged.width - 2 * paged.margin + 2 * MARGIN : Math.max(240, opts.width / zoom);
  // Staves: ossia parts are drawn over their staff, not as staves of their own.
  const parts = score.parts.filter((p) => opts.visible.includes(p.id) && !p.ossiaOf);
  // Layout quality: the house style's fonts, and how loosely its notes are spaced.
  if (useHouse(stored.engraving)) {
    metricsCache.clear();
    headerCache.clear();
    textCache.clear();
  }
  const density = spacingFactor(stored.engraving);
  const reminders = !!stored.engraving?.reminders;
  const barCount = score.bars.length;
  const layout: Layout = { width: pageW, height: 0, zoom, events: [], measures: [], systems: [], textLines: [], freeTexts: [] };
  if (!parts.length || !barCount) {
    container.replaceChildren();
    container.removeAttribute('data-drawing');
    drawnIds = null;
    return finishedJob(layout);
  }
  // Multi-bar rests: the first bar of each run stands for the whole run; the bars after it are hidden.
  // Layout: this view's breaks and hand-dragged gaps.
  // Movements: a new system (or page) before each movement, whatever the layout says.
  const breakOf = (m: number) => strongerBreak(movementBreakAfter(score, m), opts.layout ? opts.layout.breaks?.[m] : score.bars[m]?.breakAfter);
  // Layout quality: `pi` is the staff's place among the staves shown on the system (the top one gets no gap).
  const staffGapOf = (part: Part, pi: number) => (pi > 0 ? (opts.layout?.staffGaps?.[part.id] ?? 0) : 0);
  const restRuns = new Map((opts.multiRests ? multiRestGroups(score, parts, (m) => !!breakOf(m)) : []).map(([a, b]) => [a, b]));
  const hidden = new Set([...restRuns].flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + 1 + i)));
  const endOf = (m: number) => restRuns.get(m) ?? m;
  // Guitar and rhythm section: tablature per staff, worked out from the sounding (stored) pitches.
  const tabs: (TabInfo | null)[] = parts.map((p) => tabInfo(p, looks.capoOf(p)));
  const sounding = new Map<string, NoteEvent>();
  for (const p of stored.parts)
    if (tabs[parts.findIndex((q) => q.id === p.id)]) for (const m of p.measures) for (const v of voicesOf(m)) for (const ev of v.events) sounding.set(ev.id, ev);
  const concertOf = (ev: NoteEvent) => sounding.get(ev.id) ?? ev;

  // --- Staves: cue notes show in parts (and in the score when asked); ossias over the staves shown.
  const cuesShown = !!opts.partName || !!stored.cuesInScore;
  const lookFor = (pi: number, m: number): LaneLook => ({
    hideCues: !cuesShown,
    scale: (ev) => noteScale(ev, false),
    cross: (ev, tick) => {
      if (!ev.crossStaff || !ev.pitches.length) return undefined;
      const t = crossTarget(parts, pi, ev.crossStaff);
      return t < 0 ? undefined : { clef: clefAt(parts[t], m, tick), step: t - pi };
    },
  });
  const ossias = score.parts
    .filter((p) => p.ossiaOf)
    .map((o) => ({ part: o, hostIdx: parts.findIndex((h) => h.id === o.ossiaOf) }))
    .filter((o) => o.hostIdx >= 0)
    .map((o) => ({ ...o, drawn: ossiaAsDrawn(o.part, parts[o.hostIdx]) }));
  const ossiaBuilt: (BuiltLane[] | null)[][] = [];
  const ossiaOpen = ossias.map(() => VOICES.map(() => noSpanners()));

  // Performance: systems and bar widths found last time can be reused only while everything that is not kept per bar or per system is the same.
  const wholeKey = opts.incremental ? scoreKey(stored, opts, [pageW, zoom, density, cuesShown]) : '';
  const reusable = before?.key === wholeKey ? before : undefined;
  const contents = new Contents(before?.contents);
  // Lines and ornaments: each staff's octave lines, found once.
  const spansOf = parts.map((p) => octaveSpans(score, p));
  const spansFor = (part: Part) => spansOf[parts.indexOf(part)] ?? octaveSpans(score, part);
  // Performance: the octave lines over each bar of each staff, written out once (most bars have none).
  const spanKeys: (string | undefined)[][] = spansOf.map((spans) => {
    const byBar: (string | undefined)[] = [];
    for (const o of spans) {
      const text = JSON.stringify(o);
      for (let m = o.fromBar; m <= o.toBar; m++) byBar[m] = (byBar[m] ?? '') + text;
    }
    return byBar;
  });
  // Bar repeats: each staff's repeat signs. They depend on the bars around, so they are part of the keys below.
  const allSigns = parts.map(signLooks);
  // The staves of one instrument share the number over a sign: it stands over the top one, clear of the barline between them.
  const signs = allSigns.map((list, pi) => {
    const above = parts[pi].group && parts[pi - 1]?.group === parts[pi].group ? allSigns[pi - 1] : undefined;
    return above ? list.map((s, m) => (s && above[m]?.number === s.number ? { ...s, number: 0 } : s)) : list;
  });
  const signKey = (pi: number, m: number) => {
    const s = signs[pi][m];
    return s ? `%${s.span}.${m - s.first}.${s.number}` : '';
  };
  const pickup = pickupTicks(score) ?? 0;
  /**
   * What a bar's notes are built from: its content and what is in force there. Performance: this is
   * asked of every bar at every engraving, so it only joins short ids (see `Contents`).
   */
  const barKey = (m: number): string => {
    let k = `${m}|${restRuns.has(m) ? 1 : 0}|${m === 0 ? pickup : 0}|${timeSpec(timeAt(score, m))}|${capacityAt(score, m)}|${contents.id(stored.bars[m])}|${looks.tag(m)}`;
    for (const p of stored.parts) k += `|${contents.id(p.measures[m])}`;
    for (let pi = 0; pi < parts.length; pi++) k += `|${clefAt(parts[pi], m)}|${partKey(parts[pi], m)}|${spanKeys[pi][m] ?? ''}|${signKey(pi, m)}`;
    // Courtesy accidentals: reminders depend on the bar before.
    if (reminders && m > 0) for (const p of parts) k += `|${contents.id(p.measures[sourceBar(score, p, m - 1) ?? m - 1])}|${partKey(p, m - 1)}`;
    return k;
  };
  const naturals = new Map<string, number>();
  // What an engraving stopped half-way leaves for the next: the widths and systems known before, and its own.
  const naturalsSoFar = new Map(reusable?.naturals);
  const systemsSoFar = new Map(reusable?.systems);

  // 1. Build the notes for every bar and find how much room each bar wants.
  // Performance: a bar whose width is known from last time is built only if its system is drawn again.
  // Lines and ornaments: lower notes of arpeggios that run across two staves, per bar.
  const arpLinks: { note: StaveNote; pi: number }[][] = [];
  const built: BuiltLane[][][] = [];
  const formatters: Formatter[] = [];
  const natural: number[] = [];
  const buildAt = (m: number): number => {
    // Courtesy accidentals: reminders after a bar that altered a note, when the house style asks.
    const remindersOf = (part: Part) => (reminders && m > 0 ? barReminders(score, part, m, partKey(part, m - 1), partKey(part, m)) : undefined);
    const bars = parts.map((part, pi) => buildBar(score, part, m, partKey(part, m), lookFor(pi, m), remindersOf(part)));
    // Staves: the ossias shown in this bar, formatted with the staves so their notes line up.
    const ossiaLanes = ossias.map((o) => (o.part.measures[m]?.ossia ? buildBar(score, o.drawn, m, partKey(parts[o.hostIdx], m), { scale: () => OSSIA_SCALE }) : null));
    ossiaBuilt[m] = ossiaLanes;
    // Lines and ornaments: arpeggio lines, joined across braced staves.
    arpLinks[m] = addArpeggios(score, parts, m, bars);
    const formatter = new Formatter();
    // Voices on one staff are joined so their notes line up and their heads keep clear of each other.
    for (const lanes of bars) formatter.joinVoices(lanes.map((l) => l.voice));
    for (const lanes of ossiaLanes) if (lanes) formatter.joinVoices(lanes.map((l) => l.voice));
    const minW = formatter.preCalculateMinTotalWidth([...bars.flat(), ...ossiaLanes.flatMap((l) => l ?? [])].map((l) => l.voice));
    built[m] = bars;
    formatters[m] = formatter;
    // Grace notes squeeze the note before them; give each group a little air.
    const graced = Math.max(...bars.map((lanes) => lanes.reduce((n, l) => n + l.graces.filter((g) => g.length).length, 0)));
    // Bar structure: a pickup bar may be narrower than a full bar.
    const least = m === 0 && pickupTicks(score) ? PICKUP_MIN_BAR : MIN_BAR;
    // Layout quality: the house style's spacing (tight, normal, loose) scales the room notes get.
    return restRuns.has(m) ? MULTI_REST_BAR : Math.max(least * Math.min(1, density), (minW * 1.3 + 34) * density + graced * GRACE_ROOM);
  };
  // Performance: a bar is measured when the systems are broken as far as it (see SystemBreaker), not all on opening.
  const measure = (m: number): number => {
    const found = natural[m];
    if (found !== undefined) return found;
    let width = 0;
    if (hidden.has(m)) {
      built[m] = [];
      formatters[m] = new Formatter();
      ossiaBuilt[m] = [];
    } else {
      const key = opts.incremental ? barKey(m) : '';
      const known = m > 0 ? reusable?.naturals.get(key) : undefined;
      width = known ?? buildAt(m);
      if (opts.incremental) {
        naturals.set(key, width);
        naturalsSoFar.set(key, width);
      }
    }
    natural[m] = width;
    return width;
  };
  measure(0);
  /** Build the bars of a system that is drawn (some may have been left unbuilt above). */
  const ensureBuilt = (first: number, last: number) => {
    for (let m = first; m <= last; m++) if (!hidden.has(m) && !built[m]) buildAt(m);
  };

  const multi = parts.length > 1;
  const widestName = Math.max(...parts.map((p) => p.name.length));
  const showNames = !opts.partName && (multi || score.parts.length > 1);
  const firstIndent = showNames ? Math.min(118, 18 + widestName * 6.6) : 0;
  const systemLeft = MARGIN + (multi ? 6 : 0);
  // Layout quality: with empty staves hidden, later systems carry short names so each staff can be told apart.
  const shortNames = showNames && !opts.partName && !!opts.layout?.hideEmpty;
  const laterIndent = shortNames ? Math.min(64, 16 + Math.max(...parts.map((p) => shortName(p).length)) * 6.6) : 0;

  const worstClefHeader = (m: number, withTime: boolean) =>
    Math.max(...parts.map((p) => headerWidth(clefAt(p, m), partKey(p, m), null, withTime ? timeAt(score, m) : null)));
  // Bar structure: room for repeat barlines and for a small clef before a clef change.
  const structureExtra = (m: number) => {
    const bar = score.bars[m];
    if (hidden.has(m)) return 0;
    const end = endOf(m);
    const clefChange = end + 1 < barCount && parts.some((p) => clefAt(p, end + 1) !== shownClefAtEnd(score, p, end));
    return (bar.repeatStart ? 8 : 0) + (bar.repeatEnd ? 8 : 0) + (clefChange ? CHANGE_CLEF_ROOM : 0);
  };
  // Extra room a bar needs for a change of key or time in the middle of a system.
  const inlineExtra = (m: number) => {
    const bar = score.bars[m];
    if (m === 0 || hidden.has(m) || (bar.key === undefined && !bar.time)) return structureExtra(m);
    const keyed = (p: Part) =>
      headerWidth(null, bar.key !== undefined ? partKey(p, m) : null, bar.key !== undefined ? partKey(p, m - 1) : null, bar.time ?? null);
    return Math.max(...parts.map(keyed)) + structureExtra(m);
  };
  const startExtra = (m: number) => worstClefHeader(m, m === 0 || !!score.bars[m].time || isMovementStart(score, m)) + structureExtra(m);

  const breaker = new SystemBreaker({
    barCount,
    natural: measure,
    start: startExtra,
    inline: inlineExtra,
    firstX: systemLeft + firstIndent,
    x: systemLeft + laterIndent,
    pageW,
    margin: MARGIN,
    joined: (m) => hidden.has(m),
    together: (m) => signs.some((s) => !!s[m] && s[m].first < m),
    forced: (m) => !!breakOf(m),
    indented: (m) => showNames && isMovementStart(score, m),
  });
  const systems = breaker.systems;
  /** Whether system `idx` is the score's last (asked only of systems that are final). */
  const isLastSystem = (idx: number) => breaker.done && idx === systems.length - 1;
  // Layout quality: hide empty staves (full score only; a staff with staff text on the system stays).
  const hideEmpty = !opts.partName && !!opts.layout?.hideEmpty;
  // Staves: a staff whose ossia has notes on the system stays too; each movement's first system counts as a first system.
  const ossiaPlays = (host: Part, s: { first: number; last: number }) =>
    score.parts.some((o) => {
      if (o.ossiaOf !== host.id) return false;
      for (let m = s.first; m <= s.last; m++) if (o.measures[m]?.ossia && !isEmptyBar([o], m)) return true;
      return false;
    });
  const shown: boolean[][] = [];
  /** Break the systems as far as system `idx` and make it ready to draw; false when there is none. */
  const ready = (idx: number): boolean => {
    if (!breaker.settle(idx)) return false;
    if (shown[idx]) return true;
    const sys = systems[idx];
    sys.number = barNumber(score, sys.first);
    sys.movementStart = isMovementStart(score, sys.first);
    shown[idx] = shownStaves(
      parts,
      [sys],
      hideEmpty ? opts.layout : undefined,
      (p, s) => shownFreeTexts(score, s.first, s.last, [p.id]).length > 0 || ossiaPlays(p, s),
      () => idx === 0 || !!sys.movementStart,
      !cuesShown,
    )[0];
    return true;
  };

  // Each system is its own SVG, so a printed page can break between systems and never through one.
  const pixelWidth = Math.round(pageW * zoom);
  let offsetPx = 0;

  // Voice 1 of a two-voice bar keeps its stems, and the slurs at their tips, high: lift the tempo clear of them.
  // Nested tuplets: their stacked brackets above the first bar need the tempo higher still.
  const nestedAbove = built[0][0].some((l) => l.events.some((e) => (e.innerTuplets?.length ?? 0) > 0) && l.notes.some((n) => n.getStemDirection() === 1));
  // So does the bracket or number of a triplet on high stems-up notes (a shuffle on the hi-hat) under the mark.
  const bracketAbove = built[0][0].some((l) => l.events.slice(0, 2).some((e, i) => !!e.tuplet && !!l.notes[i] && l.notes[i].getStemDirection() === 1 && l.notes[i].getKeyLine(l.notes[i].getKeys().length - 1) >= 5));
  const tempoShift = (built[0][0].length > 1 ? -34 : -22) - (nestedAbove || bracketAbove ? 16 : 0);

  // Page layout: each system as drawn, so page view can move it onto its page.
  const drawn: DrawnSystem[] = [];
  // --- Text and string markings: rehearsal letters, and whether a tempo text replaces the opening metronome mark.
  const rehearsals = rehearsalLabels(score);
  const openingText = parts.some((p) => !!p.measures[0] && voicesOf(p.measures[0]).some((v) => v.events[0]?.tempoText));

  // 3. Draw. Spanners still waiting for their last note, per voice: index part * 4 + voice - 1.
  const open = parts.flatMap(() => VOICES.map(() => noSpanners()));
  // Lines and ornaments: octave and trill lines, drawn once every bar is; the pedal held at each system's start.
  const linePass = new LinePass(score, parts);
  // Guitar techniques: marks between notes, and the tab notes they join.
  const guitarPass = new GuitarPass();
  const tabNotesDrawn = new Map<string, TabNote>();
  const pedalDown = parts.map(() => false);

  // --- Performance: reusing systems drawn before. A system is drawn again unless its key (its bars,
  // their surroundings and its place) is the one it was drawn with, and nothing (a tie, slur, hairpin,
  // octave or trill line, pedal, guitar technique) runs into it from the system before or out of it
  // into the next, now or when it was drawn.
  const quiet = (o: object) => Object.values(o).every((v) => v == null);
  const passesIdle = () =>
    open.every(quiet) && ossiaOpen.every((list) => list.every(quiet)) && linePass.idle() && guitarPass.idle() && !pedalDown.some(Boolean);
  const systemKey = (sys: Sys, systemIdx: number): string => {
    const k: unknown[] = [systemIdx, isLastSystem(systemIdx), sys.first, sys.last, sys.x, sys.avail, sys.number, !!sys.movementStart];
    k.push(movementTitleAt(score, sys.first), timeSpec(timeAt(score, sys.first)), shown[systemIdx]?.join(), tempoShift, openingText, sys.last === barCount - 1);
    for (let mm = sys.first - 1; mm <= sys.last + 1; mm++) {
      k.push(contents.id(stored.bars[mm]), looks.tag(mm));
      for (const p of stored.parts) k.push(contents.id(p.measures[mm]));
      if (mm < sys.first || mm > sys.last) continue;
      k.push(natural[mm], signs.map((_, pi) => signKey(pi, mm)).join(), mm === sys.first ? startExtra(mm) : inlineExtra(mm), hidden.has(mm), endOf(mm), rehearsals.get(mm), String(endingRun(score, mm)));
    }
    parts.forEach((p, pi) => {
      k.push(clefAt(p, sys.first), partKey(p, sys.first), sys.first > 0 ? partKey(p, sys.first - 1) : '', clefAt(p, sys.last + 1));
      // Performance: most staves have no octave line.
      k.push(spansOf[pi].length ? JSON.stringify(spansOf[pi].filter((o) => o.fromBar <= sys.last + 1 && o.toBar >= sys.first - 1)) : '[]');
    });
    return k.map((v) => (typeof v === 'number' ? String(v) : JSON.stringify(v) ?? '')).join('|');
  };
  /** Each system's holder in order (incremental drawing places them at the end). */
  const holders: HTMLElement[] = [];
  /** The holders of systems drawn since they were last placed (see `step`). */
  let waiting: HTMLElement[] = [];
  const keep = new Map<string, KeptSystem>();

  const drawSystem = (sys: Sys, systemIdx: number) => {
    const sysKey = opts.incremental ? systemKey(sys, systemIdx) : '';
    const startIdle = !!opts.incremental && passesIdle();
    const old = startIdle ? reusable?.systems.get(sysKey) : undefined;
    if (old?.isolated) {
      const gap = opts.layout?.systemGaps?.[sys.first] ?? 0;
      if (!paged) {
        const gapPx = gap ? Math.round(Math.max(systemIdx === 0 ? 0 : -40, gap) * zoom) : 0;
        old.holder.style.marginTop = gap ? `${gapPx}px` : '';
        offsetPx += gapPx;
      }
      const dy = offsetPx / zoom;
      drawn.push({ holder: old.holder, svg: old.svg, dy, height: old.height, events: layout.events.length, measures: layout.measures.length, textLines: layout.textLines.length, freeTexts: layout.freeTexts.length });
      putEntries(layout, old, dy - old.dy);
      layout.systems.push({ ...old.system, top: old.system.top + dy - old.dy, bottom: old.system.bottom + dy - old.dy, gap });
      offsetPx += old.pixelHeight;
      holders.push(old.holder);
      keep.set(sysKey, old);
      systemsSoFar.set(sysKey, old);
      return;
    }
    ensureBuilt(sys.first, sys.last);
    // Movements: the movement's title gets a line of its own above the system.
    const movementTitle = movementTitleAt(score, sys.first);
    const top = (systemIdx === 0 ? FIRST_SYSTEM_TOP : SYSTEM_TOP) + (movementTitle ? MOVEMENT_TITLE_ROOM : 0);
    // Layout quality: the staves this system shows (empty ones may be hidden), as indices into `parts`.
    // Below, `sp` and a local staff index `pi` refer to the shown staves; `vis[pi]` is the staff's index in `parts`.
    const vis = parts.flatMap((_, i) => (shown[systemIdx][i] ? [i] : []));
    const sp = vis.map((i) => parts[i]);
    // Staves move apart to make room for lyrics below and chord symbols above.
    // Text leftovers: the staff and system text on this system.
    const free = shownFreeTexts(score, sys.first, sys.last, sp.map((p) => p.id));
    const room = textRoom(sp, sys.first, sys.last, free);
    // Guitar and rhythm section: a tab staff takes room under its staff; chord diagrams above the chord symbols.
    const spTabs = vis.map((g) => tabs[g]);
    const diagramRoom = sp.map((p, pi) => (showsDiagrams(p) && room.chords[pi] ? DIAGRAM_ROOM : 0));
    sp.forEach((_, pi) => {
      room.below[pi] += tabExtent(spTabs[pi]);
      room.above[pi] += diagramRoom[pi];
    });
    const diagrams: { pi: number; text: string; x: number }[] = [];
    // Lines and ornaments: room for octave lines and trill lines.
    addLineRoom(spansFor, sp, sys.first, sys.last, room);
    // Guitar techniques: room for P.M. and let ring lines.
    addGuitarRoom(sp, sys.first, sys.last, room);
    const text = new SystemText(room, sp.length);
    for (const f of free) text.freeText(f.text.place === 'system' ? 0 : sp.findIndex((p) => p.id === f.text.partId), f.measureIdx, f.text);
    // On the first system the tempo mark goes up, clear of the chord symbols.
    // Text leftovers: staff text above the top staff pushes the tempo line (and the opening metronome mark) up.
    const topFree = free.some((f) => f.text.place === 'above' && f.text.partId === sp[0].id);
    const freeLift = topFree ? 18 * (1 + freeStack(free, (t) => t.place === 'above' && t.partId === sp[0].id)) : 0;
    const tempoLift = (systemIdx === 0 && room.chords[0] ? Math.max(0, room.chordGap[0] + 24 + tempoShift) + diagramRoom[0] : 0) + freeLift;
    room.above[0] += tempoLift;
    // Bar structure: ending brackets and jump markings sit above the top staff.
    const structured = score.bars.slice(sys.first, sys.last + 1).some((b) => b.ending || barMarkers(b).length);
    if (structured) room.above[0] += STRUCTURE_ROOM;
    // Two or more jump words in one bar stand one above the other.
    const stackedWords = Math.max(0, ...score.bars.slice(sys.first, sys.last + 1).map((b) => barMarkers(b).filter((k) => !markerAtStart(k)).length - 1));
    room.above[0] += stackedWords * 15;
    // Text and string markings: tempo text and rehearsal marks get a line of their own above the top staff,
    // above the brackets and jump markings, and above the opening metronome mark.
    const systemText = hasSystemText(sp, (mm) => rehearsals.has(mm), sys.first, sys.last, free);
    const textLift = (structured ? STRUCTURE_ROOM : 0) + (systemIdx === 0 && !openingText ? 18 + tempoLift : freeLift + diagramRoom[0]);
    if (systemText) room.above[0] += TEMPO_ROOM + (systemIdx === 0 && !openingText ? 18 : 0);
    // Text leftovers: system text that stacks (over other system text, or over the opening metronome mark) needs more room.
    const openingFree = systemIdx === 0 && !openingText && free.some((f) => f.text.place === 'system' && f.measureIdx === 0 && f.text.tick === 0);
    room.above[0] += (freeStack(free, (t) => t.place === 'system') + (openingFree ? 1 : 0)) * 20;
    // Dynamics: each further voice of a staff with dynamics on this system gets a line of its own, and room for it.
    const sharedMarks = sp.map((p) => markedVoices(p, sys.first, sys.last));
    // Staves: room above each shown staff with an ossia on this system (local staff indices).
    const ossiaHosts = new Set(
      ossias
        .filter((o) => o.part.measures.some((mm, i) => mm.ossia && i >= sys.first && i <= sys.last && !hidden.has(i)))
        .map((o) => vis.indexOf(o.hostIdx))
        .filter((li) => li >= 0),
    );
    for (const pi of ossiaHosts) room.above[pi] += OSSIA_ROOM;
    const ossiaBar = (pi: number, mm: number) => ossias.some((o) => o.hostIdx === vis[pi] && !!o.part.measures[mm]?.ossia);
    const staveY: number[] = [];
    let nextY = top;
    for (let pi = 0; pi < sp.length; pi++) {
      nextY += room.above[pi] + staffGapOf(sp[pi], pi);
      staveY.push(nextY);
      nextY += STAVE_STEP + room.below[pi] + Math.max(0, sharedMarks[pi].length - 1) * MARK_LINE_STEP;
    }
    const stavesHeight = nextY - STAVE_STEP - top + 80;
    const holder = document.createElement('div');
    holder.className = 'system';
    holder.dataset.system = String(systemIdx);
    container.appendChild(holder);
    waiting.push(holder);
    // Layout: room dragged above this system. Page view adds it when laying out pages instead.
    const gap = opts.layout?.systemGaps?.[sys.first] ?? 0;
    if (!paged && gap) {
      const gapPx = Math.round(Math.max(systemIdx === 0 ? 0 : -40, gap) * zoom);
      holder.style.marginTop = `${gapPx}px`;
      offsetPx += gapPx;
    }
    const renderer = new Renderer(holder, Renderer.Backends.SVG);
    let pixelHeight = Math.round((top + stavesHeight + SYSTEM_BOTTOM) * zoom);
    renderer.resize(pixelWidth, pixelHeight);
    const ctx = renderer.getContext();
    ctx.scale(zoom, zoom);
    // Where this system starts on the whole page, in unzoomed units.
    const dy = offsetPx / zoom;
    const drawnSystem: DrawnSystem = { holder, svg: holder.querySelector('svg'), dy, height: pixelHeight / zoom, events: layout.events.length, measures: layout.measures.length, textLines: layout.textLines.length, freeTexts: layout.freeTexts.length };
    drawn.push(drawnSystem);
    const fixed = (mm: number) => (mm === sys.first ? startExtra(mm) : inlineExtra(mm));
    let sumFixed = 0;
    let sumNatural = 0;
    for (let mm = sys.first; mm <= sys.last; mm++) {
      sumFixed += fixed(mm);
      sumNatural += natural[mm];
    }
    let stretch = (sys.avail - sumFixed) / sumNatural;
    const isLast = isLastSystem(systemIdx);
    // A nearly empty last line stays loose instead of being pulled across the page.
    if (isLast && stretch > 1.7) stretch = 1.3;

    const rightEdge = sys.x + sumFixed + sumNatural * stretch;
    let systemNoteStart = sys.x;
    let x = sys.x;
    let firstStaves: Stave[] = [];
    let firstTabs: (Stave | null)[] = [];
    // Guitar and rhythm section: the tab staff of each shown staff that has one, under or in place of it.
    const tabStavesFor = (mm: number, end: number, xx: number, width: number, staves: Stave[]) => {
      const bar = score.bars[mm];
      return sp.map((_, pi) => {
        const info = spTabs[pi];
        if (!info) return null;
        return makeTabStave(xx, tabTop(info, staves[pi].getYForLine(0)), width, info, {
          first: mm === sys.first,
          repeatStart: bar.repeatStart,
          repeatEnd: score.bars[end].repeatEnd,
          double: score.bars[end].barline === 'double' && end < barCount - 1,
          final: end === barCount - 1,
          time: info.mode === 'only' && (mm === 0 || !!bar.time) ? timeSpec(timeAt(score, mm)) : undefined,
        });
      });
    };
    // Layout quality: skylines. `rels` hold each staff's ink measured before the staves are placed (y from
    // the staff's top line), to set the distance between staves; `skies` the ink as drawn (y on the system).
    const newSky = () => new Skyline(sys.x - 24, rightEdge + 24);
    const rels = sp.map(newSky);
    const skies = sp.map(newSky);
    const placed: PlacedBar[] = [];

    // 3a. Staves and formatting; the notes measured against their staves where they stand for now.
    for (let mm = sys.first; mm <= sys.last; mm++) {
      if (hidden.has(mm)) continue;
      // Multi-bar rests: the run of empty bars this bar stands for (end === mm for an ordinary bar).
      const end = endOf(mm);
      const width = fixed(mm) + natural[mm] * stretch;
      const time = timeAt(score, mm);
      const bar = score.bars[mm];
      const staves = sp.map((part, pi) => {
        const stave = percussionStave(new Stave(x, staveY[pi], width), part);
        if (mm === sys.first) {
          stave.addClef(vexClef(clefAt(part, mm)), 'default', clefMark(clefAt(part, mm)));
          stave.addKeySignature(keyName(partKey(part, mm)));
          if (mm === 0 || bar.time || sys.movementStart) stave.addTimeSignature(timeSpec(time));
        } else {
          if (bar.key !== undefined) stave.addKeySignature(keyName(partKey(part, mm)), keyName(partKey(part, mm - 1)));
          if (bar.time) stave.addTimeSignature(timeSpec(time));
        }
        if (end === barCount - 1 || isMovementEnd(score, end)) stave.setEndBarType(BarlineType.END);
        if (mm === 0 && pi === 0 && !openingText) stave.setTempo({ duration: 'q', bpm: score.tempo }, tempoShift - tempoLift - (ossiaHosts.has(0) ? OSSIA_ROOM : 0));
        decorateStave(stave, score, part, end, pi === 0, sys);
        return stave;
      });
      const provisionalTabs = tabStavesFor(mm, end, x, width, staves);
      const noteStartX = Math.max(...staves.map((s) => s.getNoteStartX()), ...provisionalTabs.map((t) => t?.getNoteStartX() ?? 0));
      staves.forEach((s) => s.setNoteStartX(noteStartX));
      const noteEndX = Math.min(...staves.map((s) => s.getNoteEndX()));
      if (mm === sys.first) systemNoteStart = noteStartX;
      // Every staff's voices are formatted together (hidden staves too), so the bar spaces as it always does.
      formatters[mm].format(
        [...built[mm].flat(), ...(ossiaBuilt[mm] ?? []).flatMap((l) => l ?? [])].map((l) => l.voice),
        Math.max(30, noteEndX - noteStartX - 14),
      );
      for (const lanes of built[mm]) for (const l of lanes) removeTextRoom(l.notes);
      // VexFlow hides one of two equal rests that meet; each voice keeps its own, as in Sibelius.
      for (const lanes of built[mm]) if (lanes.length > 1) for (const l of lanes) for (const n of l.notes) n.renderOptions.draw = true;
      // Staves: the rests around a cue are not drawn.
      for (const lanes of built[mm]) for (const l of lanes) l.events.forEach((ev, i) => ev.cue && !ev.pitches.length && (l.notes[i].renderOptions.draw = false));
      // Bar repeats: the rests a repeat sign stands on are not drawn; the sign is, once the staves are.
      built[mm].forEach((lanes, g) => {
        if (signs[g][mm]) for (const l of lanes) for (const n of l.notes) n.renderOptions.draw = false;
      });
      const bars = vis.map((g) => built[mm][g]);
      staves.forEach((stave, pi) => {
        const top0 = stave.getYForLine(0);
        rels[pi].add({ x: stave.getX(), y: 0, w: stave.getWidth(), h: 40 });
        // Guitar and rhythm section: the tab staff under the staff is part of it.
        const tabInfo0 = spTabs[pi];
        if (tabInfo0) rels[pi].add({ x: stave.getX(), y: 0, w: stave.getWidth(), h: tabBottom(tabInfo0, 0) });
        if (end > mm) return;
        if (signs[vis[pi]][mm]?.number) rels[pi].add({ x, y: -SIGN_NUMBER_ROOM, w: width, h: SIGN_NUMBER_ROOM });
        // Staves: an ossia over this bar stands above the staff.
        if (ossiaBar(pi, mm)) rels[pi].add({ x: stave.getX(), y: ossiaTop(stave) - top0 - 12, w: stave.getWidth(), h: 12 + OSSIA_ROOM - 20 });
        for (const l of bars[pi]) {
          l.events.forEach((ev, i) => {
            const n = l.notes[i];
            // Staves: a cross-staff note is measured on the staff it is drawn on.
            const on = l.cross[i] ? pi + l.cross[i] : pi;
            const onStave = staves[on] ?? stave;
            n.setStave(onStave);
            if (n.renderOptions.draw === false) return;
            for (const b of plannedInk(n, ev)) rels[on]?.add({ ...b, y: b.y - onStave.getYForLine(0) });
          });
          for (const t of l.tuplets) {
            const b = tupletInk(t);
            rels[pi].add({ ...b, y: b.y - top0 });
          }
        }
      });
      placed.push({ mm, end, x, width, staves, bars, noteStartX, noteEndX });
      x += width;
    }

    // Slurs, circled string numbers and dynamics lines of one staff, added to a skyline whose y runs from `origin`.
    const voiceSeq = (pi: number, v: VoiceNo) => {
      const seq: { ev: NoteEvent; note: StaveNote; split: boolean; cross: boolean }[] = [];
      for (const b of placed) {
        if (b.end > b.mm) continue;
        const lanes = b.bars[pi];
        for (const l of lanes) if (l.voiceNo === v) l.events.forEach((ev, i) => seq.push({ ev, note: l.notes[i], split: lanes.length > 1, cross: !!l.cross[i] }));
      }
      return seq;
    };
    const addSlurInk = (sky: Skyline, pi: number, origin: number) => {
      for (const v of VOICES) {
        // Staves: notes drawn on the other staff of the instrument don't shape this staff's slurs.
        const seq = voiceSeq(pi, v).filter((e) => !e.cross);
        if (!seq.length) continue;
        const was = open[vis[pi] * VOICES.length + v - 1].slur;
        for (const box of slurInk(seq, v, was ? { above: was.above } : null, systemNoteStart, rightEdge)) sky.add({ ...box, y: box.y - origin });
        // Circled string numbers sit under the staff, above the dynamics.
        for (const { ev, note } of seq) {
          if (!ev.stringNo || !ev.pitches.length) continue;
          const low = reachOf(note).bottom - origin;
          const cx = (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2;
          sky.add({ x: cx - 7, y: Math.max(placed[0].staves[pi].getYForLine(4) - origin + 13, low + 10) - 10, w: 14, h: 14 });
        }
      }
    };
    const solidMarks: MarkItem[][] = sp.map(() => []);
    /** Where the dynamics, hairpins and expression text of staff `pi` go, against the ink of `sky`. */
    const markLinesOf = (sky: Skyline, pi: number, bottomLine: number, record: boolean) => {
      const items: MarkItem[] = [];
      const solid = (m: MarkItem) => record && solidMarks[pi].push(m);
      for (const v of VOICES) {
        const was = open[vis[pi] * VOICES.length + v - 1].hairpin;
        let hairpinFrom: number | null = was ? systemNoteStart : null;
        for (const { ev, note: n } of voiceSeq(pi, v)) {
          if (!ev.pitches.length) continue;
          const left = n.getNoteHeadBeginX();
          const right = n.getNoteHeadEndX();
          const centre = (left + right) / 2;
          let dynRight = right;
          if (ev.dynamic) {
            const w = measureGlyph(ctx, DYNAMIC_GLYPHS[ev.dynamic], 20);
            items.push({ left: centre - w / 2, right: centre + w / 2 });
            solid({ left: centre - w / 2, right: centre + w / 2 });
            dynRight = centre + w / 2;
          }
          if (ev.exprText) {
            const ex = ev.dynamic ? dynRight + 4 : left;
            items.push({ left: ex, right: ex + exprTextWidth(ctx, ev.exprText) });
          }
          if (ev.hairpinEnd && hairpinFrom !== null) {
            items.push({ left: hairpinFrom, right });
            solid({ left: hairpinFrom, right });
            hairpinFrom = null;
          }
          if (ev.hairpinStart) hairpinFrom = ev.dynamic ? dynRight + 5 : left;
        }
        if (hairpinFrom !== null) {
          items.push({ left: hairpinFrom, right: rightEdge - 4 });
          solid({ left: hairpinFrom, right: rightEdge - 4 });
        }
      }
      return alignMarkLines(
        items.map((s) => ({ ...s, need: sky.bottomOver(s.left, s.right) + MARK_PAD + MARK_ASCENT })),
        bottomLine + MARK_BASE,
        MARK_ALIGN,
      );
    };

    // Lines and ornaments: octave lines (8va, 8vb...) as ink: a band just outside the notes under each one.
    const octaveBands = sp.map((part) =>
      spansFor(part)
        .filter((o) => o.fromBar <= sys.last && o.toBar >= sys.first)
        .flatMap((o) => {
          const from = placed.find((b) => b.mm >= o.fromBar) ?? null;
          const to = [...placed].reverse().find((b) => b.mm <= o.toBar) ?? null;
          return from && to ? [{ left: from.mm > o.fromBar ? from.x : from.noteStartX, right: to.x + to.width, above: octaveAbove(o.kind) }] : [];
        }),
    );
    const addOctaveInk = (sky: Skyline, pi: number) => {
      for (const o of octaveBands[pi]) {
        if (o.above) sky.add({ x: o.left, y: sky.topOver(o.left, o.right) - OCTAVE_BAND, w: o.right - o.left, h: OCTAVE_BAND });
        else sky.add({ x: o.left, y: sky.bottomOver(o.left, o.right), w: o.right - o.left, h: OCTAVE_BAND });
      }
    };

    // 3b. Push staves apart where the ink of one would reach the ink of the next (text lines included).
    sp.forEach((_, pi) => {
      const rel = rels[pi];
      const origin = placed[0]?.staves[pi].getYForLine(0) ?? 0;
      addSlurInk(rel, pi, origin);
      const tabRel = spTabs[pi] ? tabBottom(spTabs[pi] as TabInfo, 0) : 40;
      const ml = markLinesOf(rel, pi, tabRel, false);
      const extra = Math.max(0, sharedMarks[pi].length - 1) * MARK_LINE_STEP;
      for (const g of ml.groups) rel.add({ x: g.left, y: g.y - MARK_ASCENT, w: g.right - g.left, h: MARK_ASCENT + 5 + extra });
      const ink = rel.extent();
      // Lyrics: a line (or several) under everything else.
      if (room.firstLine[pi] || room.sung2[pi] || room.verses[pi]) {
        const lines = (room.firstLine[pi] && room.sung2[pi] ? VERSE_LINE : 0) + (room.verses[pi] ? (room.verses[pi] - 1) * VERSE_LINE : 0);
        const y = Math.max(tabRel + room.lyricGap[pi], ink.bottom + LYRIC_CLEAR);
        rel.add({ x: rel.x0, y: y - 9, w: rel.x1 - rel.x0, h: 12 + lines });
      }
      // Chord symbols: a line over everything else (with chord diagrams over them).
      if (room.chords[pi]) {
        const y = Math.min(-room.chordGap[pi], ink.top - 8);
        rel.add({ x: rel.x0, y: y - 12 - diagramRoom[pi], w: rel.x1 - rel.x0, h: 15 + diagramRoom[pi] });
      }
      // Lines and ornaments: octave lines over or under their notes.
      addOctaveInk(rel, pi);
    });
    let pushed = 0;
    const plannedY = [...staveY];
    for (let pi = 1; pi < sp.length; pi++) {
      const planned = plannedY[pi] - plannedY[pi - 1];
      const needed = clearance(rels[pi - 1], rels[pi]) + STAFF_CLEAR + staffGapOf(sp[pi], pi);
      pushed += Math.max(0, Math.ceil(needed - planned));
      staveY[pi] += pushed;
    }
    if (pushed) for (const b of placed) b.staves.forEach((s, pi) => s.setY(staveY[pi]));

    // 3c. Draw staves, notes, beams and tuplets, and fill the skylines with their ink.
    for (const b of placed) {
      const { mm, end, staves, bars } = b;
      const bar = score.bars[mm];
      // Guitar and rhythm section: the tab staves, where the staves now stand.
      const tabStaves = tabStavesFor(mm, end, b.x, b.width, staves);
      tabStaves.forEach((t) => t?.setNoteStartX(b.noteStartX));
      b.tabStaves = tabStaves;
      // Lines and ornaments: a cross-staff arpeggio reaches the lower staff's chord before that staff is drawn.
      for (const link of arpLinks[mm] ?? []) {
        const li = vis.indexOf(link.pi);
        if (li >= 0) link.note.setStave(staves[li]);
      }
      staves.forEach((stave, pi) => {
        const part = sp[pi];
        // Guitar and rhythm section: tablature only keeps the staff (for taps and spacing) but hides it.
        const tab = spTabs[pi];
        const tabStave = tabStaves[pi];
        const tabOnly = tab?.mode === 'only';
        // A slash bar keeps its slashes in sight: only the staff lines are hidden there.
        const slashBar = !!part.measures[mm]?.slash && end === mm;
        let grouped = false;
        if (tabOnly) {
          (ctx.openGroup('tab-only-staff') as SVGElement).setAttribute('visibility', 'hidden');
          grouped = true;
        }
        const closeHidden = () => {
          if (grouped) ctx.closeGroup();
          grouped = false;
        };
        const finishTab = () => {
          closeHidden();
          if (!tabStave || !tab) return;
          tabStave.setContext(ctx).draw();
          skies[pi].add({ x: tabStave.getX(), y: tabTop(tab, stave.getYForLine(0)), w: tabStave.getWidth(), h: tabBottom(tab, 0) - tabTop(tab, 0) });
          if (end > mm) return;
          // Guitar techniques: a slash bar's slashes show on the tab staff too.
          if (part.measures[mm]?.slash) {
            if (tab.mode === 'with') drawTabSlashes(ctx, tabStave, bars[pi].flatMap((l) => l.notes));
            return;
          }
          const lanes = bars[pi];
          drawTabNotes(
            ctx,
            tabStave,
            lanes,
            tab,
            concertOf,
            (ev, li, i) => {
              const prev = i > 0 ? lanes[li].events[i - 1] : mm > 0 ? voiceEvents(part.measures[mm - 1], lanes[li].voiceNo)?.at(-1) : undefined;
              return !!prev?.tie && prev.pitches.some((a) => ev.pitches.some((bb) => a.step === bb.step && a.octave === bb.octave && a.alter === bb.alter));
            },
            tabNotesDrawn,
          );
        };
        stave.setContext(ctx).draw();
        // The staff itself: text never goes inside it.
        skies[pi].add({ x: stave.getX(), y: stave.getYForLine(0), w: stave.getWidth(), h: stave.getYForLine(4) - stave.getYForLine(0) });
        if (end > mm) {
          drawMultiRest(ctx, stave, score, sp[pi], mm, end, systemIdx, dy, layout);
          skies[pi].add({ x: stave.getNoteStartX(), y: stave.getYForLine(0) - 24, w: stave.getNoteEndX() - stave.getNoteStartX(), h: 24 });
          finishTab();
          return;
        }
        if (slashBar) closeHidden();
        for (const l of bars[pi]) {
          if (opts.voiceClasses && l.voiceNo > 1) markVoice(l);
          // Staves: cross-staff notes are drawn on the other staff of the instrument.
          if (l.cross.some(Boolean)) {
            l.notes.forEach((n, i) => n.setStave(l.cross[i] ? staves[pi + l.cross[i]] : stave));
            l.voice.preserveStaveAssignments = true;
            l.voice.draw(ctx);
          } else l.voice.draw(ctx, stave);
          // Ink of the notes with their marks (fingering and the like go once drawn), on the staff each is drawn on.
          l.notes.forEach((n, i) => {
            if (n.renderOptions.draw === false) return;
            const sky = skies[pi + (l.cross[i] ?? 0)] ?? skies[pi];
            for (const box of noteInk(n)) sky.add(box);
          });
          dropDrawnMarks(l.notes);
          for (const beam of l.beams) {
            beam.setContext(ctx).draw();
            for (const box of beamInk(beam)) skies[pi].add(box);
          }
          for (const tuplet of l.tuplets) {
            // Drag items: a tuplet bracket can be moved up or down by hand.
            const owner = tupletOwners.get(tuplet);
            if (owner) openItem(ctx, itemKey(owner.kind, owner.ev.id), owner.ev.offsets?.[owner.kind]);
            tuplet.setContext(ctx).draw();
            if (owner) closeItem(ctx);
            skies[pi].add(tupletInk(tuplet));
          }
          for (const t of l.tremolos) drawTremoloBeams(ctx, t);
          // Staves: a cue is labelled with the instrument it comes from.
          l.events.forEach((ev, i) => ev.cueLabel && drawCueLabel(ctx, ev.cueLabel, l.notes[i], stave));
        }
        finishTab();
      });
      // Staves: the ossias over this bar (over shown staves only); their ink goes on the host's skyline.
      const cap = capacityAt(score, mm);
      ossias.forEach((o, oi) => {
        const lanes = ossiaBuilt[mm]?.[oi];
        const li = vis.indexOf(o.hostIdx);
        if (!lanes || end > mm || li < 0) {
          ossiaOpen[oi] = VOICES.map(() => noSpanners());
          return;
        }
        const host = staves[li];
        drawOssiaBar(ctx, o.part.id, o.drawn, lanes, host, { x: mm === sys.first ? b.noteStartX - 12 : b.x, end: b.x + b.width, noteStartX: b.noteStartX, noteEndX: b.noteEndX, mm, systemIdx, dy, cap, systemNoteStart, rightEdge }, ossiaOpen[oi], layout);
        skies[li].add({ x: b.x, y: ossiaTop(host), w: b.width, h: host.getYForLine(0) - ossiaTop(host) });
        for (const l of lanes) for (const n of l.notes) for (const box of noteInk(n)) skies[li].add(box);
      });
      // Barlines run through braced staves (piano).
      sp.forEach((_, pi) => {
        if (isGroupStart(sp, pi)) {
          new StaveConnector(staves[pi], staves[pi + 1])
            .setType(end === barCount - 1 || isMovementEnd(score, end) || score.bars[end].repeatEnd ? 'boldDoubleRight' : score.bars[end].barline === 'double' ? 'thinDouble' : 'singleRight')
            .setContext(ctx)
            .draw();
          if (bar.repeatStart) new StaveConnector(staves[pi], staves[pi + 1]).setType('boldDoubleLeft').setContext(ctx).draw();
        }
      });
      if (mm === sys.first) {
        firstStaves = staves;
        firstTabs = tabStaves;
      }
    }
    // Bar repeats: the signs, over the barlines now drawn.
    const signBoxes = new Map<string, SignBox>();
    sp.forEach((part, pi) => {
      const tab = spTabs[pi];
      for (const sign of signRuns(signs[vis[pi]], placed)) {
        const { bars, look } = sign;
        const stave = bars[0].staves[pi];
        const lines = tab?.mode === 'only' ? [] : [{ top: stave.getYForLine(0), bottom: stave.getYForLine(4) }];
        if (tab) lines.push({ top: tabTop(tab, stave.getYForLine(0)), bottom: tabBottom(tab, stave.getYForLine(0)) });
        const eventIds = bars.flatMap((b) => voicesOf(part.measures[b.mm]).flatMap((v) => v.events.map((e) => e.id)));
        const { box, ink } = drawRepeatSign(ctx, look, sign.x, lines, eventIds);
        if (ink) skies[pi].add(ink);
        for (const b of bars) signBoxes.set(`${pi}|${b.mm}`, { ...box, y: box.y + dy });
      }
    });
    // Slurs, string numbers and octave lines as they will be drawn, then each staff's dynamics lines, clear of all that ink
    // (under the tab staff, where there is one).
    sp.forEach((_, pi) => {
      addSlurInk(skies[pi], pi, 0);
      // Lines and ornaments: octave lines above clear the slurs and marks under them too.
      const above = octaveBands[pi].filter((o) => o.above);
      if (above.length) linePass.ceiling(systemIdx, vis[pi], Math.min(...above.map((o) => skies[pi].topOver(o.left, o.right))));
      addOctaveInk(skies[pi], pi);
    });
    const staffBottom = (pi: number) => (spTabs[pi] ? tabBottom(spTabs[pi] as TabInfo, firstStaves[pi].getYForLine(0)) : firstStaves[pi].getYForLine(4));
    const markLines = sp.map((_, pi) => markLinesOf(skies[pi], pi, staffBottom(pi), true));

    // 3d. Hit boxes, spanners, dynamics and the text of each note.
    for (const b of placed) {
      const { mm, end, width, staves, bars, noteStartX, noteEndX } = b;
      const cap = capacityAt(score, mm);
      staves.forEach((stave, pi) => {
        if (end > mm) return;
        const part = sp[pi];
        const topLineY = stave.getYForLine(0) + dy;
        const bottomLineY = stave.getYForLine(4) + dy;
        // Clef changes in the middle of the bar: where the small clefs landed, for taps on the staff.
        const changes = part.measures[mm].clefChanges ?? [];
        const clefXs = bars[pi]
          .flatMap((l) => l.clefNotes)
          .map(({ note, tick, clef }) => ({ x: note.getAbsoluteX(), tick, clef }))
          .sort((a, b) => a.tick - b.tick);
        layout.measures.push({
          partId: part.id,
          measureIdx: mm,
          systemIdx,
          clef: clefAt(part, mm),
          ...(changes.length && clefXs.length ? { clefChanges: clefXs } : {}),
          x: b.x,
          w: width,
          noteStartX,
          noteEndX,
          topLineY,
          bottomLineY,
          spacing: stave.getSpacingBetweenLines(),
        });

        const split = bars[pi].length > 1;
        const tab = spTabs[pi];
        const tabOnly = tab?.mode === 'only';
        for (const { voiceNo, events: drawnEvents, notes, graces, cross, real } of bars[pi]) {
          // Beat slashes: the bar's own events, each on the slash of its beat.
          const events = real ? real.events : drawnEvents;
          let tick = 0;
          events.forEach((ev, ei) => {
            const note = real ? notes[real.slashOf[ei]] : notes[ei];
            const rest = ev.pitches.length === 0;
            // Staves: a cross-staff note is tapped where it is drawn; the hidden rests around a cue can't be tapped.
            const crossed = cross[real ? real.slashOf[ei] : ei];
            const on = crossed ? staves[pi + crossed] : stave;
            if (!(ev.cue && rest)) {
              layout.events.push({
                partId: part.id,
                eventId: ev.id,
                measureIdx: mm,
                tick,
                systemIdx,
                voice: voiceNo,
                isRest: rest,
                ...hitBox(note, rest, voiceNo, split, on.getYForLine(0) + dy, on.getYForLine(4) + dy, dy),
                // Guitar and rhythm section: tablature only is tapped on the tab staff.
                ...(tabOnly && tab ? tabHitBox(tab, stave.getYForLine(0), dy) : {}),
                // Bar repeats: the sign stands for a bar's one rest.
                ...(events.length === 1 ? signBoxes.get(`${pi}|${mm}`) : {}),
              });
            }
            if (diagramRoom[pi] && ev.chordSymbol) diagrams.push({ pi, text: lookOf(ev).shape, x: ev.measureRest ? noteStartX : note.getNoteHeadBeginX() });
            const graceBase = { partId: part.id, eventId: ev.id, measureIdx: mm, tick, systemIdx, voice: voiceNo, isRest: false };
            if (!real) graces[ei].forEach((g, gi) => layout.events.push({ ...graceBase, grace: ev.graces?.[gi]?.id, ...graceBox(g, dy) }));
            tick += eventTicks(ev, cap);
            // Dynamics and hairpins share a line under the staff (one per voice when voices share it), clear of the ink above.
            const voiceMarkY = markLines[pi].at(note.getNoteHeadBeginX()) + voiceMarkOffset(sharedMarks[pi], voiceNo);
            drawSpanners(open[vis[pi] * VOICES.length + voiceNo - 1], { ev, note, ctx, systemIdx, voiceNo, split, markY: voiceMarkY, systemNoteStart, rightEdge });
            text.note(pi, voiceNo, ev, note, voiceMarkY);
            // Theory tools: letter names on the noteheads.
            if (opts.noteNames && !rest && !ev.cue && !isPercussion(part.instrument)) drawNoteNames(ctx, note, ev, opts.noteNames);
            // Lines and ornaments: octave and trill lines (indexed by the staff's place among all staves).
            linePass.note({ pi: vis[pi], voiceNo, ev, note, ctx, systemIdx, systemNoteStart, rightEdge, wholeBar: !!ev.measureRest });
            // Guitar techniques: slides, hammer-ons and P.M. lines are drawn once the system's notes are in place.
            if (!real && isFretted(part.instrument)) {
              guitarPass.note({
                pi,
                lane: `${vis[pi]}|${voiceNo}`,
                ev,
                next: nextInVoice(part, voiceNo, mm, ei),
                note,
                tab: tabNotesDrawn.get(ev.id) ?? null,
                tabOnly,
                tabTop: tab ? tabTop(tab, stave.getYForLine(0)) : null,
                ctx,
                systemIdx,
                systemNoteStart,
                rightEdge,
              });
            }
            // A whole-bar rest sits in the middle of the bar; text at its moment goes to the start.
            text.moment(pi, mm, tick - eventTicks(ev, cap), ev.measureRest ? noteStartX : note.getNoteHeadBeginX());
          });
        }
      });

      if (end === mm) drawMarker(ctx, score, mm, staves[0], bars[0].flatMap((l) => l.notes));
      const rehearsal = rehearsals.get(mm);
      if (rehearsal) text.rehearsal(staves[0].getX() + (mm === sys.first ? 0 : -6), rehearsal, mm, score.bars[mm].offsets?.rehearsal);
    }
    // Guitar techniques: draw this system's slides, hammer-ons and P.M. lines; text keeps clear of them.
    guitarPass.system((pi, box) => skies[pi]?.add(box));
    // The dynamics and hairpins now drawn are ink too, for the text placed after them.
    markLines.forEach((ml, pi) => {
      const extra = Math.max(0, sharedMarks[pi].length - 1) * MARK_LINE_STEP;
      for (const g of ml.groups) skies[pi].add({ x: g.left, y: g.y - MARK_ASCENT, w: g.right - g.left, h: MARK_ASCENT + 5 + extra });
      text.marks(pi, solidMarks[pi].map((m) => ({ x: m.left, y: ml.at(m.left) - MARK_ASCENT + 2, w: m.right - m.left, h: MARK_ASCENT + 2 + extra })));
    });

    // Guitar and rhythm section: the system's line reaches down to the last tab staff; a staff and its tab are joined.
    drawSystemStart(ctx, sp, firstStaves.map((s, pi) => (pi === sp.length - 1 ? (firstTabs[pi] ?? s) : s)), sys, systemIdx, showNames, shortNames);
    firstTabs.forEach((t, pi) => {
      if (t && spTabs[pi]?.mode === 'with') new StaveConnector(firstStaves[pi], t).setType('singleLeft').setContext(ctx).draw();
    });
    // Text leftovers: system text keeps clear of the opening metronome mark.
    if (systemIdx === 0 && !openingText) text.reserveSystemLine(systemNoteStart - 30, systemNoteStart + 50);
    // Lines and ornaments: pedal marks as bracket lines, carried from system to system.
    if (score.pedalLines) text.pedalLine = { held: vis.map((g) => pedalDown[g]), left: systemNoteStart - 6, right: rightEdge - 2 };
    text.diagrams = diagrams.map((d) => ({ pi: d.pi, x: d.x, h: DIAGRAM_ROOM - 14 }));
    const lines = text.draw(
      ctx,
      // Staves: text above a staff with an ossia goes above the ossia.
      // Guitar and rhythm section: text below a staff with tablature goes below the tab.
      firstStaves.map((s, pi) => ({ top: ossiaHosts.has(pi) ? ossiaTop(s) - 4 : s.getYForLine(0), bottom: staffBottom(pi) })),
      systemText ? textLift : 0,
      skies,
    );
    lines.forEach((l, pi) =>
      layout.textLines.push({
        partId: sp[pi].id,
        systemIdx,
        lyricY: l.lyricY + dy,
        lyric2Y: l.lyric2Y + dy,
        chordY: l.chordY + dy,
        verse2Y: l.verse2Y + dy,
        verseY: l.verseY.map((y) => y + dy),
        exprY: l.exprY + dy,
        tempoY: l.tempoY + dy,
        // Theory tools
        figuredY: l.figuredY + dy,
        romanY: l.romanY + dy,
      }),
    );
    for (const b of text.freeBoxes) if (!isCapoText(b.id)) layout.freeTexts.push({ ...b, y: b.y + dy, systemIdx });
    // Guitar and rhythm section: chord diagrams over the chord symbols (their room was kept above; they are ink too).
    for (const d of diagrams) {
      const part = sp[d.pi];
      const bottom = lines[d.pi].chordY - 17;
      drawChordDiagram(ctx, d.text, d.x + 1, bottom, isFretted(part.instrument) ? tuningOf(part) : undefined);
      skies[d.pi].add({ x: d.x, y: bottom - DIAGRAM_ROOM + 14, w: 36, h: DIAGRAM_ROOM - 14 });
    }
    if (score.pedalLines) text.pedalHeldAfter.forEach((held, pi) => (pedalDown[vis[pi]] = held));
    text.belowY.forEach((y, pi) => linePass.floor(systemIdx, vis[pi], y));
    // Movements: the title over the system; with tempo text or a rehearsal mark there, it goes above them
    // (layout quality: the system grows to fit it).
    if (movementTitle) {
      const titleY = Math.min(top - MOVEMENT_TITLE_ROOM, systemText ? lines[0].tempoY - 42 : Infinity, skies[0].extent().top - 26);
      drawMovementTitle(ctx, movementTitle, titleY);
      skies[0].add({ x: MARGIN, y: titleY + 6, w: 200, h: 18 });
    }

    // Layout quality: push systems apart when the ink reaches past the room this system was given.
    const inkTop = Math.min(...skies.map((s) => s.extent().top));
    const inkBottom = Math.max(...skies.map((s) => s.extent().bottom));
    const unzoomed = pixelHeight / zoom;
    const growTop = Number.isFinite(inkTop) ? Math.max(0, Math.ceil(TRIM_TOP + SYSTEM_CLEAR - inkTop)) : 0;
    const growBottom = Number.isFinite(inkBottom) ? Math.max(0, Math.ceil(inkBottom + SYSTEM_CLEAR - (unzoomed - TRIM_BOTTOM))) : 0;
    if (growTop || growBottom) {
      pixelHeight = Math.round((unzoomed + growTop + growBottom) * zoom);
      renderer.resize(pixelWidth, pixelHeight);
      (ctx as SVGContext).setViewBox(0, -growTop, pixelWidth / zoom, pixelHeight / zoom);
      if (growTop) nudgeEntries(layout, drawnSystem, growTop);
      drawnSystem.height = pixelHeight / zoom;
    }
    offsetPx += pixelHeight;

    const firstTop = firstStaves[0].getYForLine(0);
    layout.systems.push({
      idx: systemIdx,
      x: sys.x,
      w: rightEdge - sys.x,
      top: firstTop + dy + growTop,
      bottom: staffBottom(sp.length - 1) + dy + growTop,
      firstMeasure: sys.first,
      lastMeasure: sys.last,
      gap,
      ...(sp.length < parts.length ? { staves: sp.map((p) => p.id) } : {}),
    });
    holders.push(holder);
    if (opts.incremental) {
      const kept_: KeptSystem = {
        holder,
        svg: drawnSystem.svg,
        dy,
        height: drawnSystem.height,
        pixelHeight,
        isolated: startIdle && passesIdle(),
        ...takeEntries(layout, drawnSystem),
        system: { ...(layout.systems.at(-1) as SystemBox) },
      };
      keep.set(sysKey, kept_);
      systemsSoFar.set(sysKey, kept_);
    }
  };

  // --- Performance: drawing in steps. `next` is the first system not drawn yet.
  drawnIds = null;
  let next = 0;
  let done = false;
  let cancelled = false;
  let pageZoom = opts.zoom;
  let kept: KeptPage[] = opts.incremental ? (reusable?.pages ?? []) : [];
  let shown_: Layout = layout;
  /** Systems whose place is settled: all drawn ones, or on page view those on pages before the last one drawn on. */
  let settled = 0;
  const pending = paged ? null : document.createElement('div');
  pending?.setAttribute('class', 'systems-to-come');
  const gapAt = (firstBar: number) => opts.layout?.systemGaps?.[firstBar] ?? 0;
  /** The height (layout units, as drawn) a system not drawn yet is given: that of the last one drawn with as many staves (when known). */
  const guess = (staves?: number): number => {
    const count = (i: number) => shown[i]?.filter(Boolean).length;
    let fallback = drawn.at(-1)?.height ?? 0;
    if (staves === undefined) return fallback;
    for (let i = drawn.length - 1; i >= 0; i--) {
      if (i === 0 && drawn.length > 1) continue;
      if (count(i) === staves) return drawn[i].height;
      if (i === drawn.length - 1) fallback = drawn[i].height;
    }
    return fallback;
  };
  /**
   * The systems to come: those broken already, then the rest of the bars as a guess. After an edit that
   * is how they were laid out before (so nothing jumps while they are drawn again); otherwise see guessSystems.
   */
  const prior = reusable?.spans.at(-1)?.last === barCount - 1 ? reusable.spans : undefined;
  const guessed = !prior || !!reusable?.guessed;
  const rest = (): PendingSystems => {
    const out: PendingSystems = { heights: [], lastMeasure: [], gaps: [] };
    for (let s = next; s < systems.length; s++) {
      out.heights.push(guess(shown[s]?.filter(Boolean).length));
      out.lastMeasure.push(systems[s].last);
      out.gaps.push(gapAt(systems[s].first));
    }
    const later = guess();
    let from = breaker.nextBar;
    if (prior) {
      for (const span of prior) {
        if (span.last < from) continue;
        out.heights.push(span.height);
        out.lastMeasure.push(span.last);
        out.gaps.push(gapAt(from));
        from = span.last + 1;
      }
      return out;
    }
    for (const g of guessSystems(breaker, barCount, (m) => !!breakOf(m))) {
      out.heights.push(later);
      out.lastMeasure.push(g.last);
      out.gaps.push(gapAt(g.first));
    }
    return out;
  };
  /** The systems as laid out now, for the next engraving's guess: those drawn, then the guess for the rest. */
  const spans = (more?: PendingSystems) => [
    ...drawn.map((d, i) => ({ last: systems[i].last, height: d.height })),
    ...(more?.lastMeasure.map((last, i) => ({ last, height: more.heights[i] })) ?? []),
  ];
  /** Draw systems in order until `stop` says enough (at least one). */
  const drawSome = (stop: () => boolean) => {
    if (useHouse(stored.engraving)) {
      metricsCache.clear();
      headerCache.clear();
      textCache.clear();
    }
    drawnIds = ids;
    try {
      do {
        drawSystem(systems[next], next);
        next++;
        // Lines and ornaments: octave and trill lines are drawn as soon as they end.
        linePass.flush();
      } while (ready(next) && !stop());
    } finally {
      drawnIds = null;
    }
  };
  /** After a step: lay out what is drawn, with room kept for the rest. */
  const place = () => {
    waiting = [];
    if (!ready(next)) {
      done = true;
      running.delete(container);
      linePass.finish();
      layout.height = offsetPx / zoom;
      kept = paged ? layoutPages(container, layout, drawn, score, opts, paged, opts.incremental ? kept : undefined).kept : [];
      if (!paged) placeChildren(container, holders);
      contents.done();
      if (opts.incremental) drawnBefore.set(container, { key: wholeKey, systems: keep, pages: kept, contents, naturals, spans: spans() });
      container.removeAttribute('data-drawing');
      settled = next;
      if (pageZoom !== opts.zoom) setPageZoom(container, layout, pageZoom);
      shown_ = layout;
      return;
    }
    const more = rest();
    if (paged) {
      const laid = layoutPages(container, layout, drawn, score, { ...opts, zoom: pageZoom }, paged, kept, more);
      kept = laid.kept;
      settled = laid.settled;
    } else {
      const px = more.heights.reduce((sum, h, i) => sum + Math.round(h * zoom) + (more.gaps[i] ? Math.round(Math.max(-40, more.gaps[i]) * zoom) : 0), 0);
      pending!.style.height = `${px}px`;
      placeChildren(container, [...holders, pending!]);
      layout.height = (offsetPx + px) / zoom;
      settled = next;
    }
    // A system drawn again later may reuse what this step drew (an edit before the rest is drawn).
    if (opts.incremental) drawnBefore.set(container, { key: wholeKey, systems: systemsSoFar, pages: kept, contents, naturals: naturalsSoFar, spans: spans(more), guessed });
    // For what counts pages or bars from the drawing: the rest is still a guess.
    if (guessed) container.setAttribute('data-drawing', '');
    const upTo = drawn[settled] ?? { events: layout.events.length, measures: layout.measures.length, textLines: layout.textLines.length, freeTexts: layout.freeTexts.length };
    shown_ = {
      ...layout,
      events: layout.events.slice(0, upTo.events),
      measures: layout.measures.slice(0, upTo.measures),
      textLines: layout.textLines.slice(0, upTo.textLines),
      freeTexts: layout.freeTexts.slice(0, upTo.freeTexts),
      systems: layout.systems.slice(0, settled),
      pages: layout.pages?.slice(),
      zoom: paged ? pageZoom : zoom,
    };
  };
  /** `unless`: leave what is drawn out of the page for now (a later step places it), unless all is drawn or this says so. */
  const step = (stop: () => boolean, unless?: () => boolean): Layout => {
    if (done || cancelled) return shown_;
    return readingBars(score, () => {
      drawSome(stop);
      if (!unless || !ready(next) || unless()) place();
      // Out of the page until they are placed: the browser then has nothing new to lay out and paint.
      else for (const holder of waiting.splice(0)) holder.remove();
      return shown_;
    });
  };
  /** The layout y (unzoomed) down to which everything is drawn and settled. */
  const settledY = () => {
    if (done) return Infinity;
    if (!paged) return offsetPx / zoom;
    return settled ? ((layout.systems[settled - 1].page ?? 0) + 1) * (paged.height + PAGE_GAP) : 0;
  };
  const reached = (t: DrawTarget) => {
    if (t.bar !== undefined && !(settled > 0 && layout.systems[settled - 1].lastMeasure >= t.bar)) return false;
    if (t.y !== undefined && settledY() < t.y) return false;
    return true;
  };
  /** Page view: how many systems would be settled with what is drawn now (pages are filled in order). */
  const settledNow = () => {
    if (!paged) return next;
    if (!ready(next)) return next;
    const heights = drawn.map((d) => d.height - TRIM_TOP - TRIM_BOTTOM);
    const plan = paginate(heights, pagePlanOptions(paged, score, opts, layout.systems.map((s) => s.lastMeasure), layout.systems.map((s) => s.gap ?? 0)));
    return plan.length > 1 ? plan[plan.length - 1].systems[0] : 0;
  };
  /** The same test as `reached`, before the pages are laid out (cheaper: only the count of settled systems is needed). */
  const reachedNow = (t: DrawTarget) => {
    // Not drawn yet, so not settled either (and cheaper to tell).
    if (t.bar !== undefined && !(next > 0 && systems[next - 1].last >= t.bar)) return false;
    const n = settledNow();
    if (t.bar !== undefined && !(n > 0 && systems[n - 1].last >= t.bar)) return false;
    if (t.y !== undefined) {
      if (n === 0) return false;
      // A rough test first (the systems' bottoms as drawn, before the pages): pages only add room.
      if (!paged) return offsetPx / zoom >= t.y;
      const g = paged;
      const pagesDone = paginate(
        drawn.slice(0, n).map((d) => d.height - TRIM_TOP - TRIM_BOTTOM),
        pagePlanOptions(g, score, opts, layout.systems.map((s) => s.lastMeasure), layout.systems.map((s) => s.gap ?? 0)),
      ).length;
      return pagesDone * (g.height + PAGE_GAP) >= t.y;
    }
    return true;
  };
  const job: EngraveJob = {
    get layout() {
      return shown_;
    },
    get done() {
      return done;
    },
    run(more, later) {
      return step(() => !more(), later ? () => !!later.unless && reachedNow(later.unless) : undefined);
    },
    drawTo(target) {
      if (done || cancelled || reached(target)) return shown_;
      const t0 = performance.now();
      return step(() => {
        const spent = performance.now() - t0;
        return spent >= (target.limit ?? Infinity) || (reachedNow(target) && spent >= (target.budget ?? 0));
      });
    },
    reached: (target) => done || reached(target),
    setZoom(z) {
      pageZoom = z;
      if (paged && !done) shown_ = { ...shown_, zoom: z };
    },
    cancel() {
      if (done || cancelled) return;
      cancelled = true;
      contents.done();
      if (running.get(container) === job) running.delete(container);
    },
  };
  running.set(container, job);
  const drawStart = performance.now();
  ready(0);
  drawSome(() => !!first && reachedNow(first) && performance.now() - drawStart >= (first.budget ?? 0));
  place();
  container.setAttribute('role', 'img');
  container.setAttribute('aria-label', score.title ? `Score: ${score.title}` : 'Score');
  return job;
}

/**
 * Performance: how far a step of engraving draws: down to a place (unzoomed layout y) and through a bar, then
 * for at least `budget` ms; but for no longer than `limit` ms (a far target is then drawn to in later steps).
 */
export interface DrawTarget {
  y?: number;
  bar?: number;
  budget?: number;
  limit?: number;
}

/** Performance: an engraving in progress (see startEngrave). */
export interface EngraveJob {
  /** What is drawn so far (all of it once done). */
  readonly layout: Layout;
  readonly done: boolean;
  /**
   * Draw on, a system at a time, while `more` says so (at least one system). With `later`, what is drawn is
   * not put into the page yet (which costs the browser a layout of the whole score) unless that finishes the
   * score or reaches `later.unless`: a step without `later`, or drawTo, puts in all that waits.
   */
  run(more: () => boolean, later?: { unless?: DrawTarget }): Layout;
  /** Draw on until `target` is drawn (or its `limit` is spent). */
  drawTo(target: DrawTarget): Layout;
  /** Whether `target` is drawn and settled. */
  reached(target: DrawTarget): boolean;
  /** Page view: the pages were resized (setPageZoom); later steps keep the new size. */
  setZoom(zoom: number): void;
  /** Stop: nothing more is drawn. */
  cancel(): void;
}

const running = new WeakMap<HTMLElement, EngraveJob>();

function finishedJob(layout: Layout): EngraveJob {
  return { layout, done: true, run: () => layout, drawTo: () => layout, reached: () => true, setZoom: () => {}, cancel: () => {} };
}

// --- Layout quality: the ink of what has been drawn, for the skylines ------------------------------------

/** Room under the staff's bottom line where dynamics sit when nothing is in the way, and how they clear the ink. */
const MARK_BASE = 30;
const MARK_ASCENT = 12;
const MARK_PAD = 8;
/** Dynamics within this much of the staff's normal line share one line across the system. */
const MARK_ALIGN = 22;
/** Air kept between a system's ink and the edge of its drawing. */
const SYSTEM_CLEAR = 4;
/** Lines and ornaments: the band an octave line takes outside the notes under it. */
const OCTAVE_BAND = 22;
/** Air kept between the ink of one staff and the ink of the staff below it. */
const STAFF_CLEAR = 6;
/** Lyric lines: the step between verses, and the air kept above them (as text.ts places them). */
const VERSE_LINE = 17;
const LYRIC_CLEAR = 16;

/** One bar of a system, drawn: its staves and the lanes of the staves shown. */
interface PlacedBar {
  mm: number;
  end: number;
  x: number;
  width: number;
  staves: Stave[];
  bars: BuiltLane[][];
  noteStartX: number;
  noteEndX: number;
  /** Guitar and rhythm section: the tab staves of the bar, once the staves are placed. */
  tabStaves?: (Stave | null)[];
}

const toBox = (b: { getX(): number; getY(): number; getW(): number; getH(): number }): Box => ({ x: b.getX(), y: b.getY(), w: b.getW(), h: b.getH() });

/** A note's heads, stem and flag, and the marks hung on it (articulations, fingering...) where they landed. */
function noteInk(note: StaveNote): Box[] {
  const out: Box[] = [];
  try {
    const own = toBox(note.getBoundingBox(false));
    out.push(own);
    const midY = own.y + own.h / 2;
    const midX = own.x + own.w / 2;
    for (const m of note.getModifiers()) {
      try {
        const b = toBox(m.getBoundingBox());
        // Marks not yet placed report a box at the origin: only those near the note count.
        if (b.w > 0 && b.h > 0 && Math.abs(b.y + b.h / 2 - midY) < 120 && Math.abs(b.x + b.w / 2 - midX) < 80) out.push(b);
      } catch {
        // A mark with nothing to measure.
      }
    }
  } catch {
    // Nothing drawn to measure.
  }
  return out;
}

/**
 * A note's ink before it is drawn (its stave set, so it has its height): heads, stem (with room for a
 * beam at its tip), flag, and a line for each articulation and stacked mark on its side.
 */
function plannedInk(note: StaveNote, ev: NoteEvent): Box[] {
  const out: Box[] = [];
  try {
    const own = toBox(note.getBoundingBox(false));
    const r = reachOf(note);
    const top = Math.min(own.y, r.top);
    const bottom = Math.max(own.y + own.h, r.bottom);
    out.push({ x: own.x, y: top - (note.hasBeam() && note.getStemDirection() === 1 ? 4 : 0), w: own.w, h: bottom - top + (note.hasBeam() && note.getStemDirection() === -1 ? 4 : 0) });
    if (!ev.pitches.length) return out;
    const up = note.getStemDirection() === 1;
    const near = (ev.artics ?? []).filter((a) => a === 'staccato' || a === 'tenuto' || a === 'accent').length;
    const over = (ev.artics ?? []).length - near + (ev.fingering?.length ?? 0) + (ev.harmonic ? 1 : 0) + (ev.pizz ? 1 : 0);
    const heads = note.getYs();
    if (near) {
      // On the notehead side.
      if (up) out.push({ x: own.x, y: Math.max(...heads) + 4, w: own.w, h: near * 10 + 2 });
      else out.push({ x: own.x, y: Math.min(...heads) - 6 - near * 10, w: own.w, h: near * 10 + 2 });
    }
    if (over) out.push({ x: own.x - 2, y: Math.min(top, ...heads) - over * 12 - 4, w: own.w + 4, h: over * 12 });
  } catch {
    // Nothing to measure.
  }
  return out;
}

function beamInk(beam: Beam): Box[] {
  try {
    const b = toBox(beam.getBoundingBox());
    return [{ x: b.x, y: b.y - 2, w: b.w, h: b.h + 4 }];
  } catch {
    return [];
  }
}

function tupletInk(tuplet: Tuplet): Box {
  try {
    const b = toBox(tuplet.getBoundingBox());
    if (b.w > 0 && b.y !== 0) return b;
  } catch {
    // Measured from the notes below.
  }
  try {
    const notes = tuplet.getNotes() as StaveNote[];
    const y = tuplet.getYPosition();
    const x0 = notes[0].getAbsoluteX();
    const x1 = notes[notes.length - 1].getAbsoluteX() + 12;
    return { x: x0, y: y - 14, w: x1 - x0, h: 16 };
  } catch {
    return { x: 0, y: 0, w: 0, h: 0 };
  }
}

/** How high and low a note reaches, stems included. */
function reachOf(note: StaveNote): { top: number; bottom: number } {
  const ys = note.getYs();
  let top = Math.min(...ys) - 5;
  let bottom = Math.max(...ys) + 5;
  try {
    if (note.hasStem()) {
      const { topY, baseY } = note.getStemExtents();
      top = Math.min(top, topY, baseY);
      bottom = Math.max(bottom, topY, baseY);
    }
  } catch {
    // No stem.
  }
  return { top, bottom };
}

/**
 * Where the slurs of one voice on one system go, as spanners.ts draws them: over the notes when any
 * stem under them points down (or for voices 1 and 3 sharing a staff), else under them; arching by
 * up to 28 units. `carried` is a slur that started on an earlier system.
 */
function slurInk(
  seq: { ev: NoteEvent; note: StaveNote; split: boolean }[],
  voiceNo: VoiceNo,
  carried: { above: boolean } | null,
  systemNoteStart: number,
  rightEdge: number,
): Box[] {
  const out: Box[] = [];
  let from: { x: number; above: boolean; notes: StaveNote[] } | null = carried ? { x: systemNoteStart, above: carried.above, notes: [] } : null;
  const close = (x2: number, split: boolean) => {
    if (!from) return;
    const up = split ? voiceNo % 2 === 1 : from.above;
    const reach = from.notes.map(reachOf);
    if (!reach.length) return;
    const span = Math.max(10, x2 - from.x);
    const arch = Math.max(10, Math.min(28, 8 + span * 0.07)) * 0.75;
    const edge = up ? Math.min(...reach.map((r) => r.top)) - 3 - arch : Math.max(...reach.map((r) => r.bottom)) + 3 + arch;
    out.push({ x: from.x, y: up ? edge : edge - 3, w: x2 - from.x, h: 3 });
  };
  let split = false;
  for (const { ev, note, split: shared } of seq) {
    split = shared;
    if (!ev.pitches.length) continue;
    const stemDown = note.getStemDirection() === -1;
    if (from) {
      from.notes.push(note);
      if (stemDown) from.above = true;
    }
    const cx = (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2;
    if (ev.slurEnd && from) {
      close(cx, shared);
      from = null;
    }
    if (ev.slurStart) from = { x: cx, above: stemDown, notes: [note] };
  }
  close(rightEdge - 2, split);
  return out;
}

function measureGlyph(ctx: RenderContext, glyph: string, pt: number): number {
  ctx.save();
  ctx.setFont('Bravura', pt);
  const w = ctx.measureText(glyph).width;
  ctx.restore();
  return w;
}

/** Move the entries a system has put in the layout down by `dy` (it grew at the top). */
function nudgeEntries(layout: Layout, d: DrawnSystem, dy: number): void {
  for (let i = d.events; i < layout.events.length; i++) layout.events[i].y += dy;
  for (let i = d.measures; i < layout.measures.length; i++) {
    layout.measures[i].topLineY += dy;
    layout.measures[i].bottomLineY += dy;
  }
  for (let i = d.textLines; i < layout.textLines.length; i++) {
    const t = layout.textLines[i];
    t.lyricY += dy;
    t.lyric2Y += dy;
    t.chordY += dy;
    t.verse2Y += dy;
    t.exprY += dy;
    t.tempoY += dy;
    t.verseY = t.verseY.map((y) => y + dy);
    t.figuredY += dy;
    t.romanY += dy;
  }
  for (let i = d.freeTexts; i < layout.freeTexts.length; i++) layout.freeTexts[i].y += dy;
}

// --- Movements: the title over a movement's first system --------------------------------------------

/** Room above a system for its movement's title. */
const MOVEMENT_TITLE_ROOM = 30;

function drawMovementTitle(ctx: RenderContext, title: string, y: number): void {
  ctx.save();
  ctx.setFont('Academico', 15, 'bold');
  ctx.fillText(title.length > 60 ? `${title.slice(0, 59)}…` : title, MARGIN, y + 20);
  ctx.restore();
}

// --- Staves: ossia ---------------------------------------------------------------------------------

interface OssiaSpot {
  x: number;
  end: number;
  noteStartX: number;
  noteEndX: number;
  mm: number;
  systemIdx: number;
  dy: number;
  cap: number;
  systemNoteStart: number;
  rightEdge: number;
}

/** Voice colours: the class that marks a lane's notes, beams and tuplets with their voice (voices 2-4). */
function markVoice(l: BuiltLane): void {
  const cls = `cz-voice${l.voiceNo}`;
  for (const n of l.notes) n.addClass(cls);
  for (const b of l.beams) b.addClass(cls);
  for (const t of l.tuplets) t.addClass(cls);
}

/** One bar of an ossia: its small staff over the host staff, its notes (lined up with the staff's) and their tap targets. */
function drawOssiaBar(ctx: RenderContext, partId: string, part: Part, lanes: BuiltLane[], host: Stave, at: OssiaSpot, open: ReturnType<typeof noSpanners>[], layout: Layout): void {
  const stave = ossiaStave(host, at.x, at.end - at.x);
  stave.setNoteStartX(at.noteStartX);
  stave.setContext(ctx).draw();
  for (const l of lanes) {
    l.voice.draw(ctx, stave);
    dropDrawnMarks(l.notes);
    for (const beam of l.beams) beam.setContext(ctx).draw();
    for (const tuplet of l.tuplets) tuplet.setContext(ctx).draw();
    for (const t of l.tremolos) drawTremoloBeams(ctx, t);
  }
  const topLineY = stave.getYForLine(0) + at.dy;
  const bottomLineY = stave.getYForLine(4) + at.dy;
  layout.measures.push({
    partId,
    measureIdx: at.mm,
    systemIdx: at.systemIdx,
    clef: clefAt(part, at.mm),
    x: at.x,
    w: at.end - at.x,
    noteStartX: at.noteStartX,
    noteEndX: at.noteEndX,
    topLineY,
    bottomLineY,
    spacing: OSSIA_SPACE,
  });
  const split = lanes.length > 1;
  for (const { voiceNo, events, notes } of lanes) {
    let tick = 0;
    events.forEach((ev, ei) => {
      const rest = !ev.pitches.length;
      layout.events.push({ partId, eventId: ev.id, measureIdx: at.mm, tick, systemIdx: at.systemIdx, voice: voiceNo, isRest: rest, ...hitBox(notes[ei], rest, voiceNo, split, topLineY, bottomLineY, at.dy) });
      drawSpanners(open[voiceNo - 1], { ev, note: notes[ei], ctx, systemIdx: at.systemIdx, voiceNo, split, markY: stave.getYForLine(4) + 18, systemNoteStart: at.systemNoteStart, rightEdge: at.rightEdge });
      tick += eventTicks(ev, at.cap);
    });
  }
}

// --- Bar structure: repeat barlines, endings, jump markings, clef changes ---------------------------

/** Narrowest a pickup bar gets. */
const PICKUP_MIN_BAR = 44;
/** Width of the small clef drawn before a clef change. */
const CHANGE_CLEF_ROOM = 26;
/** Room above the top staff for ending brackets and jump markings. */
const STRUCTURE_ROOM = 16;

/** Repeat and double barlines, the small clef before a clef change, and (on the top staff) ending brackets. */
function decorateStave(stave: Stave, score: Score, part: Part, m: number, top: boolean, sys: Sys): void {
  const bar = score.bars[m];
  if (bar.repeatStart) stave.setBegBarType(BarlineType.REPEAT_BEGIN);
  if (bar.repeatEnd) stave.setEndBarType(BarlineType.REPEAT_END);
  else if (bar.barline === 'double' && m < score.bars.length - 1) stave.setEndBarType(BarlineType.DOUBLE);
  const next = clefAt(part, m + 1);
  if (m + 1 < score.bars.length && next !== shownClefAtEnd(score, part, m)) stave.addEndClef(vexClef(next), 'small', clefMark(next));
  if (!top || !bar.ending) return;
  const run = endingRun(score, m) as [number, number];
  // The bracket opens (with its number) where the ending starts, and again at the start of a new system.
  const opens = m === run[0] || m === sys.first;
  // It closes with a hook unless it is the last ending and leads straight on (no repeat).
  const closes = m === run[1] && !!score.bars[run[1]].repeatEnd;
  const type = opens ? (closes ? VoltaType.BEGIN_END : VoltaType.BEGIN) : closes ? VoltaType.END : VoltaType.MID;
  stave.setVoltaType(type, m === run[0] ? endingLabel(bar.ending.numbers) : '', -6);
}

/** Segno and coda signs over the start of a bar; Fine, D.C., D.S. and To Coda over its end. */
function drawMarker(ctx: RenderContext, score: Score, m: number, stave: Stave, notes: StaveNote[]): void {
  const bar = score.bars[m];
  // Clear of the highest note (and its stem) in the bar, but under an ending bracket.
  const highest = Math.min(...notes.map((n) => n.getBoundingBox().getY()));
  if (bar.repeatEnd && (bar.repeatTimes ?? 2) > 2) {
    // A section played more than twice says how many times, over its end repeat.
    ctx.save();
    ctx.setFont('Academico', 11, 'normal', 'italic');
    const label = `${bar.repeatTimes}×`;
    ctx.fillText(label, stave.getX() + stave.getWidth() - ctx.measureText(label).width - 2, Math.min(stave.getYForLine(0) - 6, highest - 4));
    ctx.restore();
  }
  const markers = barMarkers(bar);
  if (!markers.length) return;
  const y = Math.max(stave.getYForLine(0) - 52, Math.min(stave.getYForLine(0) - (score.bars[m].ending ? 34 : 16), highest - 8));
  ctx.save();
  // Segno and coda side by side at the left; the words at the right, one above the other.
  let left = stave.getX() + 4;
  for (const marker of markers.filter(markerAtStart)) {
    ctx.setFont('Bravura', 26);
    ctx.fillText(marker === 'segno' ? '\uE047' : '\uE048', left, y);
    left += 24;
  }
  const right = stave.getX() + stave.getWidth() - 4;
  markers
    .filter((k) => !markerAtStart(k))
    .reverse()
    .forEach((marker, i) => {
      const label = MARKER_LABELS[marker];
      const line = y - i * 15;
      ctx.setFont('Academico', 12, 'bold', 'italic');
      const w = ctx.measureText(label).width;
      if (marker === 'tocoda') {
        // "To Coda" ends with the coda sign.
        ctx.fillText(label, right - w - 22, line);
        ctx.setFont('Bravura', 22);
        ctx.fillText('\uE048', right - 18, line);
      } else ctx.fillText(label, right - w, line);
    });
  ctx.restore();
}

// --- Multi-bar rests ----------------------------------------------------------------------------

/** Width a multi-bar rest asks for. */
const MULTI_REST_BAR = 150;

/**
 * Draw an H-bar with the number of bars over it for bars `first` to `last` of one staff. Every rest
 * in those bars gets the H-bar as its tap target (a tap lands on the first bar), so the cursor and the
 * playback line find hidden bars too.
 */
function drawMultiRest(ctx: RenderContext, stave: Stave, score: Score, part: Part, first: number, last: number, systemIdx: number, dy: number, layout: Layout): void {
  new MultiMeasureRest(last - first + 1, { numberOfMeasures: last - first + 1 }).setStave(stave).setContext(ctx).draw();
  const noteStartX = stave.getNoteStartX();
  const noteEndX = stave.getNoteEndX();
  const topLineY = stave.getYForLine(0) + dy;
  const bottomLineY = stave.getYForLine(4) + dy;
  const box = { x: noteStartX + 4, y: topLineY - 24, w: Math.max(20, noteEndX - noteStartX - 8), h: bottomLineY - topLineY + 32 };
  for (let m = first; m <= last; m++) {
    layout.measures.push({
      partId: part.id,
      measureIdx: m,
      systemIdx,
      clef: clefAt(part, m),
      x: stave.getX(),
      w: stave.getWidth(),
      noteStartX,
      noteEndX,
      topLineY,
      bottomLineY,
      spacing: stave.getSpacingBetweenLines(),
    });
    const cap = capacityAt(score, m);
    voicesOf(part.measures[m]).forEach(({ voice, events: list }) => {
      let tick = 0;
      for (const ev of list) {
        layout.events.push({ partId: part.id, eventId: ev.id, measureIdx: m, tick, systemIdx, voice, isRest: true, ...box });
        tick += eventTicks(ev, cap);
      }
    });
  }
}

// --- Page view: systems laid onto fixed pages -----------------------------------------------------

interface DrawnSystem {
  holder: HTMLElement;
  /** The system's drawing. */
  svg: SVGSVGElement | null;
  /** Where the system was drawn in the continuous layout, and its height. */
  dy: number;
  height: number;
  /** Where its entries start in the layout's lists. */
  events: number;
  measures: number;
  textLines: number;
  freeTexts: number;
  /** Page view: moved to its place on its page (once, when the page is settled). */
  placed?: boolean;
}

// --- Performance: systems kept from one engraving to the next (EngraveOptions.incremental) ---------

/** A system as drawn, with what it put in the layout (in the place it was drawn at, `dy`). */
interface KeptSystem {
  holder: HTMLElement;
  svg: SVGSVGElement | null;
  dy: number;
  height: number;
  pixelHeight: number;
  /** Nothing ran into the system from the one before or out of it into the next: it can be reused. */
  isolated: boolean;
  events: EventBox[];
  measures: MeasureBox[];
  textLines: Layout['textLines'];
  freeTexts: Layout['freeTexts'];
  system: SystemBox;
}

/** A page as laid out: what is on it (`sig`) and the group each system's drawing sits in. */
interface KeptPage {
  svg: SVGSVGElement;
  sig: string;
  groups: (SVGGElement | null)[];
}

interface Drawn {
  /** Everything that is not kept per system: options, score and part settings, sizes, fonts. */
  key: string;
  systems: Map<string, KeptSystem>;
  pages: KeptPage[];
  /** A short id for the content of each bar and measure (see `Contents`). */
  contents: Contents;
  /** The width each bar wanted, by what it is built from (see `barKey` in engrave). */
  naturals: Map<string, number>;
  /** The systems as last laid out (last bar, height as drawn), in order: the best guess for those a later engraving has not reached yet. */
  spans: { last: number; height: number }[];
  /** Some of `spans` were never drawn: a guess from the bars alone. */
  guessed?: boolean;
}

const drawnBefore = new WeakMap<HTMLElement, Drawn>();

let nextContentId = 1;

/** The id of a bar's or measure's content: `text` is what the keys hold, `json` the content it stands for. */
interface ContentId {
  text: string;
  json: string;
}

/**
 * Performance: the id each bar and measure object was given. Scores are never changed in place and
 * an edit copies only the measures it changes (see `fork` in model/score.ts), so nearly every
 * object an engraving meets was met by the one before, and is not written out again.
 */
const idOf = new WeakMap<object, ContentId>();

/**
 * Short ids for the content of bars and measures, for the bars' and systems' keys. An object met
 * before keeps its id; a new object (an edited measure, or every measure after an edit that copied
 * the whole score) is known by what it holds: the same content keeps its id from one engraving to
 * the next.
 */
class Contents {
  readonly ids = new Map<string, ContentId>();

  constructor(private before?: Contents) {}

  /** Done engraving: let go of the ids of the engraving before (which would otherwise chain back to the first). */
  done(): void {
    this.before = undefined;
  }

  id(o: unknown): string {
    if (o === undefined) return 'u';
    if (o === null || typeof o !== 'object') return JSON.stringify(o);
    let known = idOf.get(o);
    if (!known) {
      const json = JSON.stringify(o);
      known = this.ids.get(json) ?? this.before?.ids.get(json) ?? { text: `#${nextContentId++}`, json };
      idOf.set(o, known);
    }
    // Kept for the next engraving, where a copy of this content takes the same id.
    this.ids.set(known.json, known);
    return known.text;
  }
}

/** Score fields that are not drawn in systems: the title block is laid out with the pages, the rest is not drawn. */
const NOT_IN_SYSTEMS = new Set(['parts', 'bars', 'title', 'composer', ...TITLE_DETAILS, 'layouts', 'mix', 'chordPlay', 'film']);

function scoreKey(score: Score, opts: EngraveOptions, sizes: unknown[]): string {
  const fields = (o: object, skip: (k: string) => boolean) =>
    Object.keys(o)
      .filter((k) => !skip(k))
      .sort()
      .map((k) => `${k}:${JSON.stringify((o as Record<string, unknown>)[k])}`)
      .join(',');
  // Breaks only decide which bars go on which system, and dragged gaps where systems go: both are in the systems' own keys.
  const layout = opts.layout ? { ...opts.layout, breaks: undefined, systemGaps: undefined } : undefined;
  const fonts = typeof document === 'undefined' ? '' : (document.fonts?.status ?? '');
  return [
    JSON.stringify({ ...opts, layout, incremental: undefined }),
    JSON.stringify(sizes),
    fonts,
    houseFontsReady(houseOf(score.engraving)),
    fields(score, (k) => NOT_IN_SYSTEMS.has(k)),
    ...score.parts.map((p) => fields(p, (k) => k === 'measures')),
  ].join('\n');
}

/** Copies of what a system put in the layout. */
function takeEntries(layout: Layout, d: DrawnSystem): Pick<KeptSystem, 'events' | 'measures' | 'textLines' | 'freeTexts'> {
  return {
    events: layout.events.slice(d.events).map((e) => ({ ...e })),
    measures: layout.measures.slice(d.measures).map((m) => ({ ...m, ...(m.clefChanges ? { clefChanges: m.clefChanges.map((c) => ({ ...c })) } : {}) })),
    textLines: layout.textLines.slice(d.textLines).map((t) => ({ ...t, verseY: [...t.verseY] })),
    freeTexts: layout.freeTexts.slice(d.freeTexts).map((f) => ({ ...f })),
  };
}

/** Put a kept system's entries back in the layout, moved down by `dy`. */
function putEntries(layout: Layout, k: KeptSystem, dy: number): void {
  for (const e of k.events) layout.events.push({ ...e, y: e.y + dy });
  for (const m of k.measures) layout.measures.push({ ...m, topLineY: m.topLineY + dy, bottomLineY: m.bottomLineY + dy, ...(m.clefChanges ? { clefChanges: m.clefChanges.map((c) => ({ ...c })) } : {}) });
  for (const t of k.textLines) {
    layout.textLines.push({
      ...t,
      lyricY: t.lyricY + dy,
      lyric2Y: t.lyric2Y + dy,
      chordY: t.chordY + dy,
      verse2Y: t.verse2Y + dy,
      verseY: t.verseY.map((y) => y + dy),
      exprY: t.exprY + dy,
      tempoY: t.tempoY + dy,
      figuredY: t.figuredY + dy,
      romanY: t.romanY + dy,
    });
  }
  for (const f of k.freeTexts) layout.freeTexts.push({ ...f, y: f.y + dy });
}

/** Make `parent`'s children exactly `wanted`, in order, moving as few of them as possible (a moved drawing is styled again). */
function placeChildren(parent: Element, wanted: Node[]): void {
  const want = new Set(wanted);
  for (const child of Array.from(parent.childNodes)) if (!want.has(child)) child.remove();
  let at = parent.firstChild;
  for (const node of wanted) {
    if (node === at) at = at.nextSibling;
    else parent.insertBefore(node, at);
  }
}

/** Set an attribute only when it changes (an unchanged drawing then needs no new style or layout). */
function setAttr(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

export interface PageBox {
  top: number;
  width: number;
  height: number;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
/** Room between pages on the desk, in layout units. */
const PAGE_GAP = 36;
/** White space a system's drawing keeps above its top staff and below its bottom one that pages can trim. */
const TRIM_TOP = 26;
const TRIM_BOTTOM = 24;
/** Layout quality: the title font follows the house style. */
const pageFont = () => houseFonts().title;

function svgText(parent: Element, text: string, x: number, y: number, size: number, anchor: 'start' | 'middle' | 'end', extra = ''): void {
  const el = document.createElementNS(SVG_NS, 'text');
  el.setAttribute('x', String(x));
  el.setAttribute('y', String(y));
  el.setAttribute('font-size', String(size));
  el.setAttribute('font-family', pageFont());
  el.setAttribute('text-anchor', anchor);
  el.setAttribute('fill', '#000');
  if (extra) el.setAttribute('font-style', extra);
  el.textContent = text;
  parent.appendChild(el);
}

/** How systems are put on pages: the room on each page, the breaks asked for and the gaps dragged by hand (per system). */
function pagePlanOptions(g: PageGeometry, score: Score, opts: EngraveOptions, lastMeasure: number[], gaps: number[]): PaginateOptions {
  const avail = g.height - 2 * g.margin;
  const breakOf = (m: number) => strongerBreak(movementBreakAfter(score, m), opts.layout ? opts.layout.breaks?.[m] : score.bars[m]?.breakAfter);
  const { headerH, footH } = titleBlock(g, score, opts.partName);
  return {
    firstAvail: avail - headerH - footH,
    avail,
    pageBreakAfter: (s) => breakOf(lastMeasure[s]) === 'page',
    maxGap: 25 / g.mm,
    gaps,
  };
}

/** Performance: the systems not drawn yet, after those drawn: their guessed heights (as drawn), last bars and dragged gaps. */
interface PendingSystems {
  heights: number[];
  lastMeasure: number[];
  gaps: number[];
}

/**
 * Move the drawn systems onto pages: one SVG per page with the systems nested in it, the title block
 * on page 1 and page numbers on the rest. Hit boxes move with their systems.
 * Performance: given the pages laid out last time (`before`), a page that holds the same systems in
 * the same places and the same title is kept, with only its systems drawn again swapped in. With
 * systems still to come (`more`), pages are laid out for them too, at their guessed heights; only the
 * systems on the pages before the last one drawn on are settled (moved to their place for good).
 */
function layoutPages(
  container: HTMLElement,
  layout: Layout,
  drawn: DrawnSystem[],
  score: Score,
  opts: EngraveOptions,
  g: PageGeometry,
  before?: KeptPage[],
  more?: PendingSystems,
): { kept: KeptPage[]; settled: number } {
  const mmU = (mm: number) => mm / g.mm;
  const left = g.margin;
  const right = g.width - g.margin;
  const centre = g.width / 2;
  const { headerH, texts, ...header } = titleBlock(g, score, opts.partName);
  layout.header = header;

  const heights = [...drawn.map((d) => d.height), ...(more?.heights ?? [])].map((h) => h - TRIM_TOP - TRIM_BOTTOM);
  const lastMeasure = [...layout.systems.map((s) => s.lastMeasure), ...(more?.lastMeasure ?? [])];
  const gaps = [...layout.systems.map((s) => s.gap ?? 0), ...(more?.gaps ?? [])];
  const plan = paginate(heights, pagePlanOptions(g, score, opts, lastMeasure, gaps));
  // With systems to come, the page the last drawn system is on may still change.
  const open = more ? Math.max(0, plan.findIndex((p) => p.systems.includes(drawn.length - 1))) : plan.length;
  const settled = open < plan.length ? plan[open].systems[0] : drawn.length;

  const pages: SVGSVGElement[] = [];
  const kept: KeptPage[] = [];
  layout.pages = [];
  /** Put system `s` (the k-th on page `pi`) on its page; it is moved for good once its page is settled. */
  const placeOn = (pi: number, top: number, k: number, s: number, x: number, y: number, spread: number) => {
    const d = drawn[s];
    if (!d.svg) return;
    placeSystem(d.svg, x, y);
    if (pi >= open || d.placed) return;
    d.placed = true;
    shiftSystem(layout, s, d, drawn[s + 1], x, top + y - d.dy);
    layout.systems[s].page = pi;
    layout.systems[s].spread = k > 0 ? spread : 0;
  };
  plan.forEach((page, pi) => {
    const top = pi * (g.height + PAGE_GAP);
    layout.pages?.push({ top, width: g.width, height: g.height });
    const x = left - MARGIN;
    const yIns = page.systems.map((_, k) => g.margin + (pi === 0 ? headerH : 0) + page.ys[k] - TRIM_TOP);
    const sig = JSON.stringify([pi, g, headerH, score.title, opts.partName, pi === 0 ? texts : null, page.systems, yIns]);
    const old = before?.[pi]?.sig === sig ? before[pi] : undefined;
    const svg = old?.svg ?? document.createElementNS(SVG_NS, 'svg');
    const groups: (SVGGElement | null)[] = old?.groups ?? [];
    kept.push({ svg, sig, groups });
    if (!old) {
      svg.setAttribute('class', 'page');
      svg.setAttribute('viewBox', `0 0 ${g.width} ${g.height}`);
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', `Page ${pi + 1}`);
      if (pi === 0) {
        for (const t of texts) svgText(svg, t.text, t.x, t.y, t.size, t.anchor, t.italic ? 'italic' : '');
      } else {
        // Later pages: the page number at the outer corner and the title, small, in the middle.
        const hy = g.margin - mmU(5);
        svgText(svg, String(pi + 1), pi % 2 === 0 ? right : left, hy, mmU(4), pi % 2 === 0 ? 'end' : 'start');
        const running = [score.title, opts.partName].filter(Boolean).join(' · ');
        if (running) svgText(svg, running, centre, hy, mmU(3.2), 'middle', 'italic');
      }
    }
    page.systems.forEach((s, k) => {
      const inner = drawn[s]?.svg;
      if (!inner) {
        if (!old) groups[k] = null;
        return;
      }
      // The same page: only the drawings of systems drawn again are swapped in.
      // Layout: each system in a group of its own, so a dragged system can be moved before it is let go.
      let group = groups[k];
      if (!group) {
        group = document.createElementNS(SVG_NS, 'g');
        group.setAttribute('data-system', String(s));
        svg.appendChild(group);
        groups[k] = group;
      }
      if (group.firstChild !== inner || group.childNodes.length !== 1) group.replaceChildren(inner);
      placeOn(pi, top, k, s, x, yIns[k], page.spread ?? 0);
    });
    pages.push(svg);
  });
  if (before) placeChildren(container, pages);
  else container.replaceChildren(...pages);
  layout.width = g.width;
  layout.height = plan.length * (g.height + PAGE_GAP) - PAGE_GAP;
  setPageZoom(container, layout, opts.zoom);
  return { kept, settled };
}

/** A system's drawing at its place on a page. */
function placeSystem(inner: SVGSVGElement, x: number, y: number): void {
  if (inner.hasAttribute('style')) inner.removeAttribute('style');
  setAttr(inner, 'overflow', 'visible');
  setAttr(inner, 'x', String(x));
  setAttr(inner, 'y', String(y));
}

/** Move one system's hit boxes, text lines and outline by (dx, dy). */
function shiftSystem(layout: Layout, s: number, d: DrawnSystem, next: DrawnSystem | undefined, dx: number, dy: number): void {
  for (let i = d.events; i < (next?.events ?? layout.events.length); i++) {
    const e = layout.events[i];
    e.x += dx;
    e.y += dy;
  }
  for (let i = d.measures; i < (next?.measures ?? layout.measures.length); i++) {
    const m = layout.measures[i];
    m.x += dx;
    m.noteStartX += dx;
    m.noteEndX += dx;
    m.clefChanges = m.clefChanges?.map((c) => ({ ...c, x: c.x + dx }));
    m.topLineY += dy;
    m.bottomLineY += dy;
  }
  for (let i = d.textLines; i < (next?.textLines ?? layout.textLines.length); i++) {
    const t = layout.textLines[i];
    t.lyricY += dy;
    t.lyric2Y += dy;
    t.chordY += dy;
    // Text leftovers: every text line moves with its system.
    t.verse2Y += dy;
    t.exprY += dy;
    t.tempoY += dy;
    t.verseY = t.verseY.map((y) => y + dy);
    // Theory tools
    t.figuredY += dy;
    t.romanY += dy;
  }
  for (let i = d.freeTexts; i < (next?.freeTexts ?? layout.freeTexts.length); i++) {
    const f = layout.freeTexts[i];
    f.x += dx;
    f.y += dy;
  }
  const sys = layout.systems[s];
  sys.x += dx;
  sys.top += dy;
  sys.bottom += dy;
}

/**
 * Show engraved pages at a new size without engraving again: zoom is CSS pixels per layout unit.
 * Returns the layout with its zoom changed (a new object, so views redraw their overlays).
 */
export function setPageZoom(container: HTMLElement, layout: Layout, zoom: number): Layout {
  if (!layout.pages) return layout;
  for (const svg of Array.from(container.querySelectorAll<SVGSVGElement>(':scope > svg.page'))) {
    setAttr(svg, 'width', String(Math.round(layout.width * zoom)));
    setAttr(svg, 'height', String(Math.round((layout.pages[0]?.height ?? 0) * zoom)));
    const gap = `${PAGE_GAP * zoom}px`;
    if (svg.style.marginBottom !== gap) svg.style.marginBottom = gap;
  }
  layout.zoom = zoom;
  return { ...layout, zoom };
}

/**
 * Print: engrave the given layouts (the score, or one part after another) as real-size pages, one SVG
 * per printed page. The container must be in the document (text is measured) but may be hidden.
 */
export function engravePrint(
  container: HTMLElement,
  score: Score,
  jobs: Omit<EngraveOptions, 'width' | 'zoom'>[],
  // Pencil marks: called with each job's pages and layout, to draw over them before printing.
  onJob?: (pages: SVGSVGElement[], layout: Layout, jobIndex: number) => void,
): void {
  container.replaceChildren();
  jobs.forEach((job, jobIndex) => {
    if (!job.page) return;
    const g = pageGeometry(job.page.size, job.page.staff);
    const host = document.createElement('div');
    host.className = 'print-job';
    container.appendChild(host);
    const layout = engrave(host, score, { ...job, width: 0, zoom: 1 });
    // Drag items: printed pages carry no handle boxes or item markers.
    stripItemMarkers(host);
    const pages = Array.from(host.querySelectorAll<SVGSVGElement>(':scope > svg.page'));
    onJob?.(pages, layout, jobIndex);
    for (const svg of pages) {
      svg.setAttribute('width', `${(g.width * g.mm).toFixed(2)}mm`);
      svg.setAttribute('height', `${(g.height * g.mm).toFixed(2)}mm`);
      svg.style.marginBottom = '';
    }
  });
}
