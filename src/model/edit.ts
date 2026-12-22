/**
 * Editing commands. Each one takes a score and returns a new score plus where the cursor ends up,
 * or null when there is nothing to do. Scores are never mutated in place, which keeps undo trivial.
 *
 * Performance: the commands used all the time (writing, moving, deleting and marking notes) copy
 * only the bars they change and share the rest with the score they started from (`fork` and
 * `ownMeasure` in score.ts). So the score a command returns must not be changed in place either:
 * take a `clone` first. Rare whole-score commands (bars, time and key signatures, parts) still
 * copy the whole score.
 */
import {
  BASE_TICKS,
  GRID,
  barCapacity,
  barOffset,
  TUPLET_RATIOS,
  barTicks,
  sameTime,
  durTicks,
  eventTicks,
  fillRests,
  snap,
  splitNote,
  valueForTicks,
  MAX_TUPLET_DEPTH,
  scaleByTuplets,
  setTupletStack,
  tupletStack,
  tupletsFit,
  tupletGrid,
  canWrite,
  writtenTicks,
  type NoteValue,
} from './durations';
import { diatonic, fromDiatonic, keyAlter, samePitch, sortPitches } from './pitch';
// Drag items: hand offsets travel with their marks.
import { momentOffsets } from './offsets';
import type { ItemOffsets } from './types';
import {
  adopt,
  barTimeAt,
  capacityAt,
  clefAt,
  clefAtEnd,
  clone,
  fork,
  ownBars,
  ownMeasure,
  ownParts,
  editInVoice,
  emptyMeasure,
  eventAtTick,
  firstSelection,
  instrumentBlocks,
  instrumentParts,
  keyAt,
  locate,
  makeParts,
  measureRest,
  pickupTicks,
  timeAt,
  uid,
} from './score';
import type {
  Articulation,
  BarAttrs,
  Clef,
  Dots,
  DurationBase,
  Dynamic,
  GlissStyle,
  GraceNote,
  HairpinKind,
  Located,
  Lyric,
  Measure,
  NoteEvent,
  PedalMark,
  OctaveLine,
  ArpeggioKind,
  Pitch,
  Score,
  Selection,
  TimeSig,
  TupletRef,
  VoiceNo,
  GuitarTech,
} from './types';
import { hasVoice, setVoiceEvents, voiceEvents, voicesOf } from './voices';
import { isTremoloPair, unpairAt } from './tremolo';
import { shiftLayouts } from './layouts';
import { clearBarRepeats, unlinkRepeats } from './barRepeats';
import { pinMovementStarts } from './movements';

export interface EditResult {
  score: Score;
  selection: Selection | null;
}

interface Seg {
  start: number;
  ev: NoteEvent;
}

/** Everything attached to a note that should survive when the note is rewritten (made longer, shorter, or cut). */
export interface NoteMarks {
  slurStart?: boolean;
  slurEnd?: boolean;
  hairpinStart?: HairpinKind;
  hairpinEnd?: boolean;
  dynamic?: Dynamic;
  artics?: Articulation[];
  gliss?: GlissStyle;
  graces?: GraceNote[];
  lyric?: Lyric;
  chordSymbol?: string;
  // --- Text and string markings ---
  tempoText?: string;
  exprText?: string;
  pizz?: 'pizz' | 'arco';
  fingering?: string;
  stringNo?: number;
  harmonic?: boolean;
  tremolo?: 1 | 2 | 3;
  lyric2?: Lyric;
  // --- Text leftovers: verses 3 to 5 ---
  lyric3?: Lyric;
  lyric4?: Lyric;
  lyric5?: Lyric;
  /** Two-note tremolo beams, on the first note of a pair (see tremolo.ts). */
  tremolo2?: 1 | 2 | 3;
  /** Pedalling: a sustain pedal mark at this moment. */
  pedal?: PedalMark;
  // --- Theory tools ---
  figuredBass?: string;
  roman?: string;
  // --- Lines and ornaments ---
  octave?: OctaveLine;
  octaveEnd?: boolean;
  trillStart?: boolean;
  trillEnd?: boolean;
  trillAlter?: -1 | 0 | 1;
  arpeggio?: ArpeggioKind;
  // --- Staves: cross-staff notes and cues ---
  crossStaff?: 'up' | 'down';
  cue?: boolean;
  cueLabel?: string;
  // --- Guitar techniques ---
  gtr?: GuitarTech;
  // --- Drag items: hand offsets of the marks above (see offsets.ts) ---
  offsets?: ItemOffsets;
  // --- Stems and beams ---
  stem?: 'up' | 'down';
  beam?: 'break' | 'join' | 'none';
}

function marksOf(ev: NoteEvent): NoteMarks {
  const { slurStart, slurEnd, hairpinStart, hairpinEnd, dynamic, artics, gliss, graces, lyric, chordSymbol } = ev;
  const { tempoText, exprText, pizz, fingering, stringNo, harmonic, tremolo, lyric2, pedal } = ev;
  const { lyric3, lyric4, lyric5, tremolo2 } = ev;
  // Theory tools
  const { figuredBass, roman } = ev;
  // Staves: cross-staff notes and cues.
  const { crossStaff, cue, cueLabel } = ev;
  // Lines and ornaments.
  const { octave, octaveEnd, trillStart, trillEnd, trillAlter, arpeggio } = ev;
  return {
    ...{ slurStart, slurEnd, hairpinStart, hairpinEnd, dynamic, artics, gliss, graces, lyric, chordSymbol, tempoText, exprText, pizz, fingering, stringNo, harmonic, tremolo, lyric2, pedal, lyric3, lyric4, lyric5, tremolo2, crossStaff, cue, cueLabel, figuredBass, roman },
    ...{ octave, octaveEnd, trillStart, trillEnd, trillAlter, arpeggio },
    // Guitar techniques.
    ...(ev.gtr ? { gtr: ev.gtr } : {}),
    // Drag items: marks keep where they were dragged to.
    ...(ev.offsets ? { offsets: clone(ev.offsets) } : {}),
    // Stems and beams.
    ...(ev.stem ? { stem: ev.stem } : {}),
    ...(ev.beam ? { beam: ev.beam } : {}),
  };
}

// --- Text and string markings: marks that belong to a moment, so rests keep them too ---
export type MomentMarks = Pick<NoteMarks, 'chordSymbol' | 'tempoText' | 'exprText' | 'pizz' | 'pedal' | 'roman' | 'octave' | 'octaveEnd'>;

export function momentOf(ev: MomentMarks): MomentMarks {
  const out: MomentMarks = {};
  if (ev.chordSymbol) out.chordSymbol = ev.chordSymbol;
  if (ev.tempoText) out.tempoText = ev.tempoText;
  if (ev.exprText) out.exprText = ev.exprText;
  if (ev.pizz) out.pizz = ev.pizz;
  // Pedalling: a pedal mark belongs to its moment too.
  if (ev.pedal) out.pedal = ev.pedal;
  // Theory tools: a Roman numeral belongs to its moment.
  if (ev.roman) out.roman = ev.roman;
  // Lines and ornaments: octave lines start and end at moments of the staff, rests included.
  if (ev.octave) out.octave = ev.octave;
  if (ev.octaveEnd) out.octaveEnd = true;
  return out;
}

export function hasMoment(ev: MomentMarks): boolean {
  return !!(ev.chordSymbol || ev.tempoText || ev.exprText || ev.pizz || ev.pedal || ev.roman || ev.octave || ev.octaveEnd);
}

export function applyMoment(ev: MomentMarks, marks: MomentMarks): void {
  Object.assign(ev, momentOf(marks));
}

/** A rewritten note can become several tied pieces: opening marks go on the first, closing marks on the last. */
function applyMarks(ev: NoteMarks, marks: NoteMarks, first: boolean, last: boolean): void {
  if (first) {
    if (marks.slurStart) ev.slurStart = true;
    if (marks.hairpinStart) ev.hairpinStart = marks.hairpinStart;
    if (marks.dynamic) ev.dynamic = marks.dynamic;
    if (marks.artics?.length) ev.artics = [...marks.artics];
    if (marks.graces?.length) ev.graces = clone(marks.graces);
    // Lyrics and chord symbols belong to where the note starts.
    if (marks.lyric) ev.lyric = { ...marks.lyric };
    if (marks.chordSymbol) ev.chordSymbol = marks.chordSymbol;
    // Text and string markings belong to where the note starts too.
    applyMoment(ev, marks);
    if (marks.fingering) ev.fingering = marks.fingering;
    if (marks.stringNo) ev.stringNo = marks.stringNo;
    if (marks.harmonic) ev.harmonic = true;
    if (marks.lyric2) ev.lyric2 = { ...marks.lyric2 };
    if (marks.lyric3) ev.lyric3 = { ...marks.lyric3 };
    if (marks.lyric4) ev.lyric4 = { ...marks.lyric4 };
    if (marks.lyric5) ev.lyric5 = { ...marks.lyric5 };
    if (marks.tremolo2) ev.tremolo2 = marks.tremolo2;
    // Theory tools: figured bass belongs to where the bass note starts.
    if (marks.figuredBass) ev.figuredBass = marks.figuredBass;
    // Lines and ornaments: a trill line and an arpeggio start where the note starts.
    if (marks.trillStart) ev.trillStart = true;
    if (marks.trillAlter !== undefined) ev.trillAlter = marks.trillAlter;
    if (marks.arpeggio) ev.arpeggio = marks.arpeggio;
    // Guitar techniques start where the note starts (a slide or hammer-on to the next note goes from the last piece).
    if (marks.gtr) {
      const { slide, hopo, slideOut, ...rest } = marks.gtr;
      void slide;
      void hopo;
      void slideOut;
      if (Object.keys(rest).length) ev.gtr = clone(rest);
    }
    // Drag items: hand offsets go with the marks (lines keep theirs on the note they start on).
    if (marks.offsets) ev.offsets = clone(marks.offsets);
    // Stems and beams: how the note beams to the one before belongs to where it starts.
    if (marks.beam) ev.beam = marks.beam;
  }
  // Stems and beams: every tied piece keeps the stem direction.
  if (marks.stem) ev.stem = marks.stem;
  if (last && marks.gtr && (marks.gtr.slide || marks.gtr.hopo || marks.gtr.slideOut)) {
    ev.gtr = { ...(ev.gtr ?? {}), ...(marks.gtr.slide ? { slide: marks.gtr.slide } : {}), ...(marks.gtr.hopo ? { hopo: true } : {}), ...(marks.gtr.slideOut ? { slideOut: marks.gtr.slideOut } : {}) };
  }
  // A tremolo goes on every tied piece of the note.
  if (marks.tremolo) ev.tremolo = marks.tremolo;
  // Lines and ornaments: an octave line ends with the last tied piece (applyMoment put it on the first).
  if (!last) delete ev.octaveEnd;
  // Staves: every tied piece stays on the other staff, and stays a cue; the cue's label goes first.
  if (marks.crossStaff) ev.crossStaff = marks.crossStaff;
  if (marks.cue) ev.cue = true;
  if (first && marks.cueLabel) ev.cueLabel = marks.cueLabel;
  if (last) {
    if (marks.slurEnd) ev.slurEnd = true;
    if (marks.hairpinEnd) ev.hairpinEnd = true;
    // A glissando leaves from the last of the tied pieces, towards the next note.
    if (marks.gliss) ev.gliss = marks.gliss;
    if (marks.octaveEnd) ev.octaveEnd = true;
    if (marks.trillEnd) ev.trillEnd = true;
  }
}

/** The marks for one bar's share of a note that runs over several bars. */
function share(marks: NoteMarks, first: boolean, last: boolean): NoteMarks {
  const out: NoteMarks = {};
  applyMarks(out, marks, first, last);
  return out;
}

function clearMarks(ev: NoteEvent): void {
  delete ev.tie;
  delete ev.slurStart;
  delete ev.slurEnd;
  delete ev.hairpinStart;
  delete ev.hairpinEnd;
  delete ev.dynamic;
  delete ev.artics;
  delete ev.gliss;
  delete ev.graces;
  delete ev.lyric;
  delete ev.chordSymbol;
  delete ev.tempoText;
  delete ev.exprText;
  delete ev.pizz;
  delete ev.fingering;
  delete ev.stringNo;
  delete ev.harmonic;
  delete ev.tremolo;
  delete ev.lyric2;
  delete ev.lyric3;
  delete ev.lyric4;
  delete ev.lyric5;
  delete ev.tremolo2;
  delete ev.pedal;
  // Theory tools
  delete ev.figuredBass;
  delete ev.roman;
  // Lines and ornaments.
  delete ev.octave;
  delete ev.octaveEnd;
  delete ev.trillStart;
  delete ev.trillEnd;
  delete ev.trillAlter;
  delete ev.arpeggio;
  // Staves: a rest is never drawn on the other staff.
  delete ev.crossStaff;
  // Drag items
  delete ev.offsets;
  // Stems and beams
  delete ev.stem;
  delete ev.beam;
}

function isRest(ev: NoteEvent): boolean {
  return ev.pitches.length === 0;
}

function noteSegs(start: number, len: number, pitches: Pitch[], tieOut: boolean, firstId?: string, marks: NoteMarks = {}): Seg[] {
  const out: Seg[] = [];
  const pieces = splitNote(len);
  let pos = start;
  pieces.forEach((v, i) => {
    const last = i === pieces.length - 1;
    const ev: NoteEvent = { id: i === 0 && firstId ? firstId : uid(), base: v.base, dots: v.dots, pitches: clone(pitches) };
    if (!last || tieOut) ev.tie = true;
    applyMarks(ev, marks, i === 0, last);
    out.push({ start: pos, ev });
    pos += durTicks(v.base, v.dots);
  });
  return out;
}

function restSegs(start: number, len: number, time: TimeSig, explicit = false): Seg[] {
  const exact = explicit ? valueForTicks(len) : undefined;
  const values = exact ? [exact] : fillRests(start + barOffset(time), len, time);
  let pos = start;
  return values.map((v) => {
    const ev: NoteEvent = { id: uid(), base: v.base, dots: v.dots, pitches: [] };
    const seg = { start: pos, ev };
    pos += durTicks(v.base, v.dots);
    return seg;
  });
}

/**
 * Lay segments out, filling every gap with rests so the space is exactly full. Normally the space
 * is a bar; inside a tuplet it is the group, measured in written values.
 */
function rebuild(
  segs: Seg[],
  time: TimeSig,
  cap = barCapacity(time),
  advance: (ev: NoteEvent) => number = (ev) => eventTicks(ev, cap),
): NoteEvent[] {
  const sorted = [...segs].sort((a, b) => a.start - b.start);
  const events: NoteEvent[] = [];
  let pos = 0;
  for (const seg of sorted) {
    if (seg.start > pos) events.push(...restSegs(pos, seg.start - pos, time).map((s) => s.ev));
    events.push(seg.ev);
    pos = seg.start + advance(seg.ev);
  }
  if (pos < cap) events.push(...restSegs(pos, cap - pos, time).map((s) => s.ev));
  return events;
}

/** One thing occupying a stretch of a bar: a single event, or a whole tuplet group (never split). */
interface Item {
  start: number;
  len: number;
  events: NoteEvent[];
  tuplet?: TupletRef;
}

function barItems(measure: Measure, cap: number): Item[] {
  const out: Item[] = [];
  let pos = 0;
  for (const ev of measure.events) {
    const len = eventTicks(ev, cap);
    const last = out[out.length - 1];
    if (ev.tuplet && last?.tuplet?.id === ev.tuplet.id) {
      last.events.push(ev);
      last.len += len;
    } else {
      out.push({ start: pos, len, events: [ev], tuplet: ev.tuplet });
    }
    pos += len;
  }
  return out;
}

function itemSegs(item: Item): Seg[] {
  let pos = item.start;
  return item.events.map((ev) => {
    const seg = { start: pos, ev };
    pos += eventTicks(ev, item.len);
    return seg;
  });
}

type TupletItem = Item & { tuplet: TupletRef };

function tupletAt(measure: Measure, cap: number, tick: number): TupletItem | undefined {
  return barItems(measure, cap).find((i): i is TupletItem => !!i.tuplet && tick >= i.start && tick < i.start + i.len);
}

/**
 * Empty [start, start + len) of a bar and return what stays. A note cut by `start` keeps its first
 * part; a tuplet that the range touches at all is removed whole.
 */
function clearRange(measure: Measure, time: TimeSig, start: number, len: number): Seg[] {
  const cap = barCapacity(time);
  const end = start + len;
  const kept: Seg[] = [];
  for (const item of barItems(measure, cap)) {
    const ev = item.events[0];
    if (item.start + item.len <= start || item.start >= end) {
      if (!ev.measureRest) kept.push(...itemSegs(item));
    } else if (!item.tuplet && item.start < start && !isRest(ev)) {
      kept.push(...noteSegs(item.start, start - item.start, ev.pitches, false, ev.id, marksOf(ev)));
    }
  }
  return kept;
}

/**
 * Overwrite [start, start + len) of one bar with a note (or an explicit rest when `pitches` is empty).
 */
function writeIntoMeasure(
  measure: Measure,
  time: TimeSig,
  start: number,
  len: number,
  pitches: Pitch[],
  tieOut: boolean,
  marks: NoteMarks = {},
): { firstId: string } {
  // A chord symbol (or tempo, expression or pizz. text) written on a rest stays when a note is written over that rest.
  const under = barItems(measure, barCapacity(time)).find((i) => i.start === start && !i.tuplet)?.events[0];
  // Lines and ornaments: a note that runs on (tied, or over the barline) does not end an octave line here; its last piece does.
  const endsHere = !!marks.octaveEnd || !tieOut;
  if (under && pitches.length) marks = { ...marks, ...momentOf(under), ...momentOf(marks) };
  // Drag items: the moment's marks keep their hand offsets too.
  const kept0 = under && pitches.length ? momentOffsets(under) : undefined;
  if (kept0) marks = { ...marks, offsets: { ...kept0, ...(marks.offsets ?? {}) } };
  if (!endsHere && marks.octaveEnd) {
    marks = { ...marks };
    delete marks.octaveEnd;
  }
  const kept = clearRange(measure, time, start, len);
  const fresh = pitches.length ? noteSegs(start, len, pitches, tieOut, undefined, marks) : restSegs(start, len, time, true);
  measure.events = rebuild([...kept, ...fresh], time);
  // Bar repeats: a note or rest written into a repeat sign makes it a normal bar.
  delete measure.barRepeat;
  return { firstId: fresh[0].ev.id };
}

/** Only steers how rests are grouped inside a tuplet. */
const INSIDE_TUPLET: TimeSig = { beats: 4, beatType: 4 };

// --- Nested tuplets: groups inside groups ------------------------------------------------------
// A tuplet group is measured in its own written values. Inside it, a nested group is one block
// (like a tuplet in a bar): written over, it goes whole. `depth` counts the tuplets a group is in.

/** A tuplet group: its events, the tuplets they all share (outermost first), and where it starts in the bar. */
interface Group {
  events: NoteEvent[];
  refs: TupletRef[];
  start: number;
}

/** How long an event is in the written values of a group `depth` tuplets deep (0: ticks of the bar). */
function unitLen(ev: NoteEvent, depth: number): number {
  return scaleByTuplets(writtenTicks(ev), tupletStack(ev).slice(depth));
}

/** A group's events as blocks in its own written values: single events, and nested groups whole. */
function groupItems(events: NoteEvent[], depth: number): Item[] {
  const out: Item[] = [];
  let pos = 0;
  for (const ev of events) {
    const len = unitLen(ev, depth);
    const inner = tupletStack(ev)[depth];
    const last = out[out.length - 1];
    if (inner && last?.tuplet?.id === inner.id) {
      last.events.push(ev);
      last.len += len;
    } else out.push({ start: pos, len, events: [ev], tuplet: inner });
    pos += len;
  }
  return out;
}

function groupItemSegs(item: Item, depth: number): Seg[] {
  let pos = item.start;
  return item.events.map((ev) => {
    const seg = { start: pos, ev };
    pos += unitLen(ev, depth);
    return seg;
  });
}

/** Where each event of a bar starts, in ticks. */
function eventStarts(measure: Measure, cap: number): number[] {
  let pos = 0;
  return measure.events.map((ev) => {
    const at = pos;
    pos += eventTicks(ev, cap);
    return at;
  });
}

/** The group `depth` tuplets deep that event `idx` of a bar is in (depth 1 is its outermost tuplet). */
function groupOf(measure: Measure, cap: number, idx: number, depth: number): Group | undefined {
  const ref = tupletStack(measure.events[idx])[depth - 1];
  if (!ref) return undefined;
  const same = (ev: NoteEvent | undefined) => !!ev && tupletStack(ev)[depth - 1]?.id === ref.id;
  let first = idx;
  while (same(measure.events[first - 1])) first -= 1;
  let last = idx;
  while (same(measure.events[last + 1])) last += 1;
  return {
    events: measure.events.slice(first, last + 1),
    refs: tupletStack(measure.events[idx]).slice(0, depth),
    start: eventStarts(measure, cap)[first],
  };
}

/** The innermost tuplet group whose note starts exactly at `tick`, for writing inside it. */
function innermostGroupAt(measure: Measure, cap: number, tick: number): Group | undefined {
  const idx = eventStarts(measure, cap).indexOf(tick);
  if (idx < 0) return undefined;
  return groupOf(measure, cap, idx, tupletStack(measure.events[idx]).length);
}

/** Empty [from, to) of a group (in its written values): a note cut at `from` keeps its first part, a nested group goes whole. */
function clearInGroup(group: Group, from: number, to: number): Seg[] {
  const depth = group.refs.length;
  const kept: Seg[] = [];
  for (const item of groupItems(group.events, depth)) {
    const ev = item.events[0];
    if (item.start + item.len <= from || item.start >= to) kept.push(...groupItemSegs(item, depth));
    else if (!item.tuplet && item.start < from && !isRest(ev)) {
      kept.push(...noteSegs(item.start, from - item.start, ev.pitches, false, ev.id, marksOf(ev)));
    }
  }
  return kept;
}

/** Lay out a group's new contents, filling gaps with rests, and put it back in the bar in place of the old one. */
function replaceGroup(measure: Measure, group: Group, segs: Seg[]): NoteEvent[] {
  const depth = group.refs.length;
  const cap = group.events.reduce((sum, ev) => sum + unitLen(ev, depth), 0);
  const rebuilt = rebuild(segs, INSIDE_TUPLET, cap, (ev) => unitLen(ev, depth));
  for (const ev of rebuilt) if (tupletStack(ev).length < depth) setTupletStack(ev, group.refs);
  measure.events.splice(measure.events.indexOf(group.events[0]), group.events.length, ...rebuilt);
  return rebuilt;
}

/**
 * Overwrite part of a tuplet (or of a tuplet inside one), starting at one of its notes. Works like
 * writing into a bar, but in the group's own written values; a note too long for the group is cut at its end.
 */
function writeIntoTuplet(
  measure: Measure,
  group: Group,
  tick: number,
  len: number,
  pitches: Pitch[],
  tieOut: boolean,
  marks: NoteMarks,
): { firstId: string; nextTick: number } | null {
  const depth = group.refs.length;
  const real = (written: number) => scaleByTuplets(written, group.refs);
  const items = groupItems(group.events, depth);
  const capW = items.reduce((sum, i) => sum + i.len, 0);
  const startW = items.find((i) => !i.tuplet && group.start + real(i.start) === tick)?.start;
  if (startW === undefined) return null;
  // 64th notes: where they would land between ticks, the shortest note in the tuplet is a 32nd.
  const grid = tupletGrid(group.refs);
  const endW = Math.min(startW + Math.max(grid, Math.floor(len / grid) * grid), capW);
  const fresh = pitches.length
    ? noteSegs(startW, endW - startW, pitches, tieOut, undefined, marks)
    : restSegs(startW, endW - startW, INSIDE_TUPLET, true);
  replaceGroup(measure, group, [...clearInGroup(group, startW, endW), ...fresh]);
  return { firstId: fresh[0].ev.id, nextTick: group.start + real(endW) };
}

/** Turn a tuplet back into plain rests: in the bar for an outermost tuplet, inside its outer tuplet for a nested one. */
function dissolveTuplet(measure: Measure, time: TimeSig, id: string): void {
  const idx = measure.events.findIndex((ev) => tupletStack(ev).some((r) => r.id === id));
  if (idx < 0) return;
  const depth = tupletStack(measure.events[idx]).findIndex((r) => r.id === id);
  if (depth === 0) {
    const items = barItems(measure, barCapacity(time)).filter((i) => i.tuplet?.id !== id && !i.events[0].measureRest);
    measure.events = rebuild(items.flatMap(itemSegs), time);
    collapseIfEmpty(measure);
    return;
  }
  const outer = groupOf(measure, barCapacity(time), idx, depth) as Group;
  const segs = groupItems(outer.events, depth)
    .filter((i) => i.tuplet?.id !== id)
    .flatMap((i) => groupItemSegs(i, depth));
  replaceGroup(measure, outer, segs);
}

/** Why a tuplet cannot be made at the cursor, or null when it can. */
export type TupletProblem = 'fit' | 'deep' | 'ratio' | 'short';

/**
 * Make a tuplet inside the group the selected event is in (a triplet inside a quintuplet). The
 * selected note becomes its first note, as with a tuplet in a bar. Returns why it cannot be done
 * when the group has no room, the nesting is already two deep, or the ticks would not come out whole.
 */
function nestInGroup(
  score: Score,
  loc: Located,
  value: NoteValue,
  actual: number,
): { selection: Selection } | TupletProblem {
  const normal = TUPLET_RATIOS[actual];
  const measure = ownMeasure(score, loc.partIdx, loc.measureIdx);
  const cap = capacityAt(score, loc.measureIdx);
  const stack = tupletStack(loc.event);
  if (stack.length >= MAX_TUPLET_DEPTH) return 'deep';
  const ref: TupletRef = { id: uid(), actual, normal };
  if (!tupletsFit([...stack, ref])) return 'ratio';
  const group = groupOf(measure, cap, loc.eventIdx, stack.length) as Group;
  const depth = stack.length;
  const items = groupItems(group.events, depth);
  const capW = items.reduce((sum, i) => sum + i.len, 0);
  const startW = items.find((i) => i.events[0] === measure.events[loc.eventIdx])?.start;
  const pitched = !isRest(loc.event);
  const base = pitched ? loc.event.base : value.base;
  const span = BASE_TICKS[base] * normal;
  const inner = [...stack, ref];
  // 64th notes: in some tuplets they would land between ticks.
  if (!tupletsFit(inner, base)) return 'short';
  if (startW === undefined || startW % GRID !== 0 || startW + span > capW) return 'fit';
  const members = Array.from({ length: actual }, (_, i): Seg => {
    const ev: NoteEvent = { id: uid(), base, dots: 0, pitches: i === 0 && pitched ? clone(loc.event.pitches) : [] };
    setTupletStack(ev, inner);
    return { start: startW + (i * span) / actual, ev };
  });
  if (pitched) applyMarks(members[0].ev, marksOf(loc.event), true, true);
  replaceGroup(measure, group, [...clearInGroup(group, startW, startW + span), ...members]);
  return { selection: { partId: score.parts[loc.partIdx].id, eventId: members[pitched ? 1 : 0].ev.id } };
}

export interface RawNote extends NoteMarks {
  start: number;
  len: number;
  pitches: Pitch[];
  tie?: boolean;
}

/** A complete tuplet read from a file: where it starts and its notes and rests as written. */
export interface RawTuplet {
  start: number;
  actual: number;
  normal: number;
  members: (NoteMarks & { base: DurationBase; dots: Dots; pitches: Pitch[]; tie?: boolean; nest?: RawNest })[];
}

/** Nested tuplets: a member of a tuplet inside the RawTuplet. Members with the same `group` form one nested tuplet. */
export interface RawNest {
  group: number;
  actual: number;
  normal: number;
}

/** How long a member of a RawTuplet lasts in the tuplet's written values (a nested tuplet's note lasts less). */
function rawMemberLen(m: RawTuplet['members'][number]): number {
  return scaleByTuplets(durTicks(m.base, m.dots), m.nest ? [m.nest] : []);
}

/**
 * Build a full bar from loosely timed notes (used by file import). Notes are snapped to the grid,
 * clipped to the bar, and anything overlapping an earlier note cuts that note short.
 * Tuplets are placed whole, or left out if they do not fit.
 */
export function buildMeasure(time: TimeSig, raw: RawNote[], tuplets: RawTuplet[] = []): Measure {
  const cap = barCapacity(time);
  type Block = { start: number; len: number } & ({ note: RawNote; tuplet?: never } | { tuplet: RawTuplet; note?: never });
  const blocks: Block[] = raw
    .map((n) => ({ ...n, start: snap(n.start), len: Math.max(GRID, snap(n.len)) }))
    .filter((n) => n.pitches.length && n.start >= 0 && n.start < cap)
    .map((n) => ({ start: n.start, len: n.len, note: n }));
  for (const t of tuplets) {
    const start = Math.round(t.start);
    // On the grid as written, and on whole ticks as played (64ths are not in every tuplet).
    const onGrid = t.members.every((m) => durTicks(m.base, m.dots) % GRID === 0 && Number.isInteger(scaleByTuplets(durTicks(m.base, m.dots), m.nest ? [t, m.nest] : [t])));
    // Nested tuplets: every nested size must nest, and each nested group must fill whole written values.
    const nests = new Map<number, number>();
    for (const m of t.members) if (m.nest) nests.set(m.nest.group, (nests.get(m.nest.group) ?? 0) + rawMemberLen(m));
    const nestOk =
      t.members.every((m) => !m.nest || tupletsFit([t, m.nest])) && [...nests.values()].every((w) => w % GRID === 0);
    const len = scaleByTuplets(t.members.reduce((sum, m) => sum + rawMemberLen(m), 0), [t]);
    if (onGrid && nestOk && start % GRID === 0 && len % GRID === 0 && start >= 0 && start + len <= cap) blocks.push({ start, len, tuplet: t });
  }
  blocks.sort((x, y) => x.start - y.start);

  const segs: Seg[] = [];
  blocks.forEach((block, i) => {
    const next = blocks[i + 1];
    if (block.tuplet) {
      if (next && next.start < block.start + block.len) return;
      const { actual, normal } = block.tuplet;
      const ref: TupletRef = { id: uid(), actual, normal };
      const nestIds = new Map<number, string>();
      let pos = block.start;
      for (const m of block.tuplet.members) {
        const ev: NoteEvent = { id: uid(), base: m.base, dots: m.dots, pitches: sortPitches(m.pitches), tuplet: { ...ref } };
        if (m.nest) {
          if (!nestIds.has(m.nest.group)) nestIds.set(m.nest.group, uid());
          ev.innerTuplets = [{ id: nestIds.get(m.nest.group) as string, actual: m.nest.actual, normal: m.nest.normal }];
        }
        if (m.pitches.length) {
          if (m.tie) ev.tie = true;
          applyMarks(ev, m, true, true);
        }
        segs.push({ start: pos, ev });
        pos += eventTicks(ev, cap);
      }
      return;
    }
    const item = block.note;
    if (next?.note && next.start === item.start) {
      // Same moment twice: merge into one chord.
      const other = next.note;
      other.pitches = sortPitches([...item.pitches, ...other.pitches.filter((p) => !item.pitches.some((q) => samePitch(p, q)))]);
      other.len = Math.max(other.len, item.len);
      other.tie = other.tie || item.tie;
      applyMarks(other, item, true, true);
      return;
    }
    const limit = Math.min(cap, next ? next.start : cap);
    const len = Math.min(item.len, limit - item.start);
    if (len < GRID) return;
    const cut = len < item.len;
    segs.push(...noteSegs(item.start, len, sortPitches(item.pitches), !!item.tie && (!cut || limit === cap), undefined, item));
  });
  if (!segs.length) return emptyMeasure();
  return { events: rebuild(segs, time) };
}

function ensureBars(score: Score, count: number): void {
  if (score.bars.length >= count) return;
  const bars = ownBars(score);
  const parts = ownParts(score);
  while (bars.length < count) {
    bars.push({});
    for (const part of parts) part.measures.push(adopt(score, emptyMeasure()));
  }
}

/** A moment in a part. A located note is one too. */
interface Position {
  measureIdx: number;
  tick: number;
}

/** The position `tick` into a bar, or the start of the next bar once the bar is full. */
function positionAt(measureIdx: number, tick: number, cap: number): Position {
  return tick >= cap ? { measureIdx: measureIdx + 1, tick: 0 } : { measureIdx, tick };
}

/**
 * Write a note starting anywhere; anything that does not fit in the bar is tied into the next one.
 * Starting on a tuplet's note writes inside that tuplet instead.
 */
function writeNote(
  score: Score,
  partIdx: number,
  at: Position,
  len: number,
  pitches: Pitch[],
  tieOut = false,
  marks: NoteMarks = {},
): { firstId: string; next: Position } {
  let m = at.measureIdx;
  let t = at.tick;
  let remaining = snap(len);
  let firstId = '';
  for (;;) {
    ensureBars(score, m + 1);
    const time = barTimeAt(score, m);
    const cap = barCapacity(time);
    const measure = ownMeasure(score, partIdx, m);
    let group = innermostGroupAt(measure, cap, t);
    // Two-note tremolos: a note of the pair's own value at one of its notes replaces that note; anything else undoes the pair first.
    const beams = group && isTremoloPair(group.events[0]) ? (group.events[0].tremolo2 ?? 1) : 0;
    if (group && beams) {
      let pos = group.start;
      const member = group.events.find((ev) => {
        const here = pos === t;
        pos += eventTicks(ev, cap);
        return here;
      });
      if (!member || !pitches.length || writtenTicks(member) !== remaining) {
        unpairAt(measure.events, measure.events.indexOf(group.events[0]));
        group = undefined;
      }
    }
    const inside = group && writeIntoTuplet(measure, group, t, remaining, pitches, tieOut, share(marks, !firstId, true));
    if (inside && group && beams) {
      const first = measure.events.find((ev) => ev.tuplet?.id === group?.refs[0]?.id);
      if (first) first.tremolo2 = beams as 1 | 2 | 3;
    }
    if (inside) {
      firstId ||= inside.firstId;
      return { firstId, next: positionAt(m, inside.nextTick, cap) };
    }
    t = snap(t);
    const here = Math.min(remaining, cap - t);
    const spills = pitches.length > 0 && remaining - here > 0;
    const res = writeIntoMeasure(measure, time, t, here, pitches, spills || tieOut, share(marks, !firstId, !spills));
    firstId ||= res.firstId;
    remaining = spills ? remaining - here : 0;
    t += here;
    if (remaining <= 0) return { firstId, next: positionAt(m, t, cap) };
    m += 1;
    t = 0;
  }
}

function selectAt(score: Score, partIdx: number, pos: Position): Selection {
  ensureBars(score, pos.measureIdx + 1);
  const ev = eventAtTick(score, partIdx, pos.measureIdx, pos.tick);
  return { partId: score.parts[partIdx].id, eventId: ev.id };
}

function collapseIfEmpty(measure: Measure): void {
  if (measure.events.every(isRest)) measure.events = [measureRest()];
}

/** Wraps a command written for voice 1 so it acts on whichever voice holds the selected note. */
function voiced<A extends unknown[]>(fn: (src: Score, sel: Selection, ...args: A) => EditResult | null) {
  return (src: Score, sel: Selection, ...args: A): EditResult | null => editInVoice(src, sel, (score) => fn(score, sel, ...args));
}

/**
 * Change the selected note in place; the cursor stays on it. Rests are left alone, and `change`
 * can return false to call the edit off.
 */
function editNote(src: Score, sel: Selection, change: (ev: NoteEvent, score: Score, loc: Located) => boolean | void): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || isRest(loc.event)) return null;
  const score = fork(src);
  const ev = ownMeasure(score, loc.partIdx, loc.measureIdx).events[loc.eventIdx];
  return change(ev, score, loc) === false ? null : { score, selection: sel };
}

// ---------------------------------------------------------------------------------------------
// Note entry
// ---------------------------------------------------------------------------------------------

/** Replace whatever is under the cursor with a note or chord, then move the cursor past it. */
export const enterNote = voiced(function enterNote(src: Score, sel: Selection, pitches: Pitch[], value: NoteValue): EditResult | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  return enterNoteAt(src, sel.partId, loc.measureIdx, loc.tick, pitches, value);
});

export function enterNoteAt(
  src: Score,
  partId: string,
  measureIdx: number,
  tick: number,
  pitches: Pitch[],
  value: NoteValue,
  /** Move the cursor past the new note (typing) or leave it on the note (placing by tap). */
  advance = true,
  voice: VoiceNo = 1,
): EditResult | null {
  if (voice !== 1) {
    const bar = src.parts.find((p) => p.id === partId)?.measures[measureIdx];
    const anchor = bar && voiceEvents(bar, voice)?.[0];
    if (!anchor) return null;
    return editInVoice(src, { partId, eventId: anchor.id }, (s) => enterNoteAt(s, partId, measureIdx, tick, pitches, value, advance));
  }
  if (!canWrite(value)) return null;
  const score = fork(src);
  const partIdx = score.parts.findIndex((p) => p.id === partId);
  if (partIdx < 0 || measureIdx >= score.bars.length) return null;
  const cap = capacityAt(score, measureIdx);
  const inTuplet = tupletAt(score.parts[partIdx].measures[measureIdx], cap, tick);
  const start = inTuplet ? tick : Math.min(snap(tick), cap - GRID);
  const res = writeNote(score, partIdx, { measureIdx, tick: start }, durTicks(value.base, value.dots), sortPitches(pitches));
  return { score, selection: advance ? selectAt(score, partIdx, res.next) : { partId, eventId: res.firstId } };
}

export const enterRest = voiced(function enterRest(src: Score, sel: Selection, value: NoteValue): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !canWrite(value)) return null;
  const score = fork(src);
  const res = writeNote(score, loc.partIdx, loc, durTicks(value.base, value.dots), []);
  return { score, selection: selectAt(score, loc.partIdx, res.next) };
});

/** Add a pitch to the note under the cursor (or remove it if it is already there). The cursor stays put. */
export const toggleChordPitch = voiced(function toggleChordPitch(src: Score, sel: Selection, pitch: Pitch, value: NoteValue): EditResult | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  const score = fork(src);
  const ev = ownMeasure(score, loc.partIdx, loc.measureIdx).events[loc.eventIdx];
  if (isRest(ev)) {
    if (!canWrite(value)) return null;
    const res = writeNote(score, loc.partIdx, loc, durTicks(value.base, value.dots), [pitch]);
    return { score, selection: { partId: sel.partId, eventId: res.firstId } };
  }
  const existing = ev.pitches.findIndex((p) => diatonic(p) === diatonic(pitch));
  // Percussion: the same place with another notehead is another sound, so it replaces the note there.
  const same = (p: Pitch) => samePitch(p, pitch) && (p.head ?? ev.head ?? null) === (pitch.head ?? null);
  if (existing >= 0) {
    if (ev.pitches.length === 1 && same(ev.pitches[0])) return null;
    if (same(ev.pitches[existing])) ev.pitches.splice(existing, 1);
    else ev.pitches[existing] = pitch;
  } else {
    ev.pitches = sortPitches([...ev.pitches, pitch]);
  }
  return { score, selection: sel };
});

/** Turn the selected note into rests. An emptied bar goes back to a whole-bar rest, an emptied tuplet to plain rests. */
function deleteInVoice(src: Score, sel: Selection): EditResult | null {
  let loc = locate(src, sel);
  if (!loc) return null;
  const score = fork(src);
  const measure = ownMeasure(score, loc.partIdx, loc.measureIdx);
  const time = barTimeAt(score, loc.measureIdx);
  // Two-note tremolos: deleting a note of the pair undoes the pair, then deletes that note.
  if (isTremoloPair(loc.event) && unpairAt(measure.events, loc.eventIdx)) loc = { ...loc, event: measure.events[loc.eventIdx] };
  if (loc.event.tuplet) {
    // A note becomes a rest; a tuplet left with only rests goes, and then so may the tuplet around it.
    const ev = measure.events[loc.eventIdx];
    const wasRest = isRest(ev);
    ev.pitches = [];
    clearMarks(ev);
    let dissolved = false;
    const stack = tupletStack(ev);
    for (let d = stack.length - 1; d >= 0; d--) {
      const members = measure.events.filter((e) => tupletStack(e)[d]?.id === stack[d].id);
      if (!members.every(isRest)) break;
      dissolveTuplet(measure, time, stack[d].id);
      dissolved = true;
    }
    if (wasRest && !dissolved) return null;
    return { score, selection: selectAt(score, loc.partIdx, loc) };
  }
  if (isRest(loc.event)) {
    if (loc.event.measureRest || !measure.events.every(isRest)) return null;
    measure.events = [measureRest()];
  } else {
    writeIntoMeasure(measure, time, loc.tick, eventTicks(loc.event, barCapacity(time)), [], false);
    collapseIfEmpty(measure);
  }
  return { score, selection: selectAt(score, loc.partIdx, loc) };
}

/** Deleting the last note of an extra voice (2 to 4) in a bar (or its whole-bar rest) takes that voice out of the bar. */
export function deleteEvent(src: Score, sel: Selection): EditResult | null {
  const loc = locate(src, sel);
  // Bar repeats: Delete on a repeat sign takes the whole sign off.
  if (loc && src.parts[loc.partIdx].measures[loc.measureIdx].barRepeat) return { score: clearBarRepeats(src, [sel.partId], loc.measureIdx, loc.measureIdx).score, selection: sel };
  if (!loc || loc.voice === 1) return deleteInVoice(src, sel);
  const res = editInVoice(src, sel, (score) => deleteInVoice(score, sel));
  const kept = res?.score ?? src;
  if (voiceEvents(kept.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)?.some((e) => !isRest(e))) return res;
  const score = fork(kept);
  setVoiceEvents(ownMeasure(score, loc.partIdx, loc.measureIdx), loc.voice, undefined);
  return { score, selection: selectAt(score, loc.partIdx, loc) };
}

/**
 * Move the cursor to the same moment in another voice (1 to 4). A voice the bar does not have yet
 * starts out as rests; the voice the cursor leaves goes away again if nothing was written in it.
 */
export function setVoice(src: Score, sel: Selection, voice: VoiceNo): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || loc.voice === voice) return null;
  const at = (score: Score): EditResult => ({
    score,
    selection: { partId: sel.partId, eventId: eventAtTick(score, loc.partIdx, loc.measureIdx, loc.tick, voice).id },
  });
  const measure = src.parts[loc.partIdx].measures[loc.measureIdx];
  const leavesIdle = loc.voice !== 1 && !voiceEvents(measure, loc.voice)?.some((e) => !isRest(e));
  if (hasVoice(measure, voice) && !leavesIdle) return at(src);
  const score = fork(src);
  const target = ownMeasure(score, loc.partIdx, loc.measureIdx);
  if (leavesIdle) setVoiceEvents(target, loc.voice, undefined);
  if (!hasVoice(target, voice)) {
    const time = barTimeAt(score, loc.measureIdx);
    const cap = barCapacity(time);
    const tick = Math.min(snap(loc.tick), cap - GRID);
    setVoiceEvents(target, voice, tick ? [...restSegs(0, tick, time), ...restSegs(tick, cap - tick, time)].map((r) => r.ev) : [measureRest()]);
  }
  return at(score);
}

/**
 * Make a tuplet at the cursor: `actual` notes in the time of fewer or more (3 in the time of 2,
 * 5 in the time of 4, ...). A selected note becomes its first note and sets the note value; on a
 * rest the value comes from the keypad. On a note already in a tuplet of the same size, that tuplet
 * is removed; a tuplet of another size is made inside it (nested), see nestTuplet.
 */
export const toggleTuplet = voiced(function toggleTuplet(src: Score, sel: Selection, value: NoteValue, actual: number = 3): EditResult | null {
  const loc = locate(src, sel);
  const normal = TUPLET_RATIOS[actual];
  if (!loc || !normal) return null;
  // Two-note tremolos: a tuplet key on a pair undoes the pair, keeping its notes (a pair is never nested).
  if (isTremoloPair(loc.event)) return unpairResult(src, sel, loc);
  const stack = tupletStack(loc.event);
  if (stack.length) {
    const same = [...stack].reverse().find((r) => r.actual === actual);
    return same ? removeTupletAt(src, loc, same.id) : nestAt(src, loc, value, actual);
  }
  return makeTuplet(src, sel, loc, value, actual);
});

/** Text leftovers: undo the two-note tremolo the selected note is in; the cursor stays. */
function unpairResult(src: Score, sel: Selection, loc: Located): EditResult {
  const score = fork(src);
  unpairAt(ownMeasure(score, loc.partIdx, loc.measureIdx).events, loc.eventIdx);
  return { score, selection: sel };
}

/** Remove one tuplet the selected note is in (its notes become rests); the cursor goes to where it began. */
function removeTupletAt(src: Score, loc: Located, id: string): EditResult {
  const score = fork(src);
  const measure = ownMeasure(score, loc.partIdx, loc.measureIdx);
  const time = barTimeAt(score, loc.measureIdx);
  const cap = barCapacity(time);
  const depth = tupletStack(loc.event).findIndex((r) => r.id === id);
  const start = (groupOf(measure, cap, loc.eventIdx, depth + 1) as Group).start;
  dissolveTuplet(measure, time, id);
  return { score, selection: selectAt(score, loc.partIdx, { measureIdx: loc.measureIdx, tick: start }) };
}

function nestAt(src: Score, loc: Located, value: NoteValue, actual: number): EditResult | null {
  const score = fork(src);
  const res = nestInGroup(score, loc, value, actual);
  return typeof res === 'string' ? null : { score, selection: res.selection };
}

/**
 * Make a tuplet at the cursor, inside the tuplet the cursor is in if there is one (never removing
 * one): the way to put a triplet inside a triplet. Elsewhere it is the same as toggleTuplet.
 */
export const nestTuplet = voiced(function nestTuplet(src: Score, sel: Selection, value: NoteValue, actual: number = 3): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !TUPLET_RATIOS[actual]) return null;
  if (isTremoloPair(loc.event)) return unpairResult(src, sel, loc);
  return loc.event.tuplet ? nestAt(src, loc, value, actual) : makeTuplet(src, sel, loc, value, actual);
});

/** Why a tuplet key would do nothing at the cursor (for a message), or null when it would work. */
export function tupletProblem(src: Score, sel: Selection, value: NoteValue, actual: number, nest = false): TupletProblem | null {
  let problem: TupletProblem | null = 'fit';
  editInVoice(src, sel, (score) => {
    problem = tupletProblemInVoice(score, sel, value, actual, nest);
    return null;
  });
  return problem;
}

function tupletProblemInVoice(src: Score, sel: Selection, value: NoteValue, actual: number, nest: boolean): TupletProblem | null {
  const loc = locate(src, sel);
  if (!loc || !TUPLET_RATIOS[actual]) return 'fit';
  if (isTremoloPair(loc.event)) return null;
  const stack = tupletStack(loc.event);
  if (!stack.length) {
    const base = isRest(loc.event) ? value.base : loc.event.base;
    if (!tupletsFit([{ actual, normal: TUPLET_RATIOS[actual] }], base)) return 'short';
    return makeTuplet(src, sel, loc, value, actual) ? null : 'fit';
  }
  if (!nest && stack.some((r) => r.actual === actual)) return null;
  const res = nestInGroup(fork(src), loc, value, actual);
  return typeof res === 'string' ? res : null;
}

function makeTuplet(src: Score, sel: Selection, loc: Located, value: NoteValue, actual: number): EditResult | null {
  const normal = TUPLET_RATIOS[actual];
  const score = fork(src);
  const measure = ownMeasure(score, loc.partIdx, loc.measureIdx);
  const time = barTimeAt(score, loc.measureIdx);
  const cap = barCapacity(time);
  const pitched = !isRest(loc.event);
  const base = pitched ? loc.event.base : value.base;
  const span = BASE_TICKS[base] * normal;
  if (loc.tick % GRID !== 0 || loc.tick + span > cap) return null;
  const ref: TupletRef = { id: uid(), actual, normal };
  if (!tupletsFit([ref], base)) return null;
  const kept = clearRange(measure, time, loc.tick, span);
  const members = Array.from({ length: actual }, (_, i): Seg => ({
    start: loc.tick + (i * span) / actual,
    ev: { id: uid(), base, dots: 0, pitches: i === 0 && pitched ? clone(loc.event.pitches) : [], tuplet: { ...ref } },
  }));
  if (pitched) applyMarks(members[0].ev, marksOf(loc.event), true, true);
  measure.events = rebuild([...kept, ...members], time);
  // After a note, carry on at the second slot; on a rest, start filling from the first.
  return { score, selection: { partId: sel.partId, eventId: members[pitched ? 1 : 0].ev.id } };
}

/** Add or remove an articulation on the selected note. Up-bow and down-bow replace each other. */
export const toggleArticulation = voiced((src: Score, sel: Selection, mark: Articulation) =>
  editNote(src, sel, (ev) => {
    const had = ev.artics ?? [];
    const opposite: Partial<Record<Articulation, Articulation>> = { upbow: 'downbow', downbow: 'upbow' };
    const next = had.includes(mark) ? had.filter((a) => a !== mark) : [...had.filter((a) => a !== opposite[mark]), mark];
    if (next.length) ev.artics = next;
    else delete ev.artics;
  }),
);

/** Put a dynamic on the selected note; the same one again takes it off. */
export const setDynamic = voiced((src: Score, sel: Selection, dynamic: Dynamic) =>
  editNote(src, sel, (ev) => {
    if (ev.dynamic === dynamic) delete ev.dynamic;
    else ev.dynamic = dynamic;
  }),
);

/** Change the length of the selected note. A longer note overwrites what follows it. */
export const setValue = voiced(function setValue(src: Score, sel: Selection, value: NoteValue): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || isRest(loc.event)) return null;
  if (loc.event.base === value.base && loc.event.dots === value.dots) return null;
  if (!canWrite(value)) return null;
  const score = fork(src);
  const res = writeNote(score, loc.partIdx, loc, durTicks(value.base, value.dots), loc.event.pitches, !!loc.event.tie, marksOf(loc.event));
  return { score, selection: { partId: sel.partId, eventId: res.firstId } };
});

/** Move the selected note up or down by scale steps (7 = an octave, which keeps its accidental). */
export const transpose = voiced((src: Score, sel: Selection, steps: number) =>
  editNote(src, sel, (ev, score, loc) => {
    const key = keyAt(score, loc.measureIdx);
    ev.pitches = ev.pitches.map((p) => {
      const moved = fromDiatonic(diatonic(p) + steps, key);
      return steps % 7 === 0 ? { ...moved, alter: p.alter } : moved;
    });
    return ev.pitches.every((p) => p.octave >= 0 && p.octave <= 8);
  }),
);

export const setAccidental = voiced((src: Score, sel: Selection, alter: number) =>
  editNote(src, sel, (ev, score, loc) => {
    const key = keyAt(score, loc.measureIdx);
    // Pressing the same accidental twice puts the note back to what the key signature gives it.
    const alreadySet = ev.pitches.every((p) => p.alter === alter);
    ev.pitches = ev.pitches.map((p) => ({ ...p, alter: alreadySet ? keyAlter(p.step, key) : alter }));
  }),
);

/**
 * Tie the selected note to the next one. If a rest follows, the note is repeated there first,
 * so "note, tie, tie" quickly builds a long held note.
 */
export const toggleTie = voiced(function toggleTie(src: Score, sel: Selection): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || isRest(loc.event)) return null;
  const score = fork(src);
  const ev = ownMeasure(score, loc.partIdx, loc.measureIdx).events[loc.eventIdx];
  if (ev.tie) {
    delete ev.tie;
    return { score, selection: sel };
  }
  ev.tie = true;
  const cap = capacityAt(score, loc.measureIdx);
  const nextPos = positionAt(loc.measureIdx, loc.tick + eventTicks(ev, cap), cap);
  ensureBars(score, nextPos.measureIdx + 1);
  const next = eventAtTick(score, loc.partIdx, nextPos.measureIdx, nextPos.tick);
  if (isRest(next)) {
    const res = writeNote(score, loc.partIdx, nextPos, writtenTicks(ev), ev.pitches);
    return { score, selection: { partId: sel.partId, eventId: res.firstId } };
  }
  return { score, selection: sel };
});

// ---------------------------------------------------------------------------------------------
// Bars, time and key signatures
// ---------------------------------------------------------------------------------------------

export function appendBars(src: Score, count = 1): EditResult {
  const score = fork(src);
  ensureBars(score, score.bars.length + count);
  return { score, selection: null };
}

export function insertBar(src: Score, measureIdx: number): EditResult {
  const score = clone(src);
  let idx = Math.max(0, Math.min(measureIdx, score.bars.length));
  // Bar structure: nothing goes in front of a pickup bar; the new bar follows it instead.
  if (idx === 0 && pickupTicks(score)) idx = 1;
  if (idx === 0) {
    // The new first bar takes over the opening time and key; repeats, endings and markers stay with their bar.
    const first = score.bars[0];
    const opening: BarAttrs = {};
    if (first.time) opening.time = first.time;
    if (first.key !== undefined) opening.key = first.key;
    // Movements: the first movement's title stays with the first bar.
    if (first.movement) opening.movement = first.movement;
    delete first.movement;
    delete first.time;
    delete first.key;
    score.bars.unshift(opening);
    shiftLayouts(score, 0, 1);
  } else {
    // A bar inserted inside an ending becomes part of it.
    const before = score.bars[idx - 1]?.ending;
    const after = score.bars[idx]?.ending;
    const inside = before && after && before.numbers.join() === after.numbers.join() && !score.bars[idx - 1].repeatEnd;
    score.bars.splice(idx, 0, inside ? { ending: clone(before) } : {});
    shiftLayouts(score, idx, 1);
    // Movements: a bar inserted before a movement's first bar becomes its new first bar.
    const pushed = score.bars[idx + 1];
    if (pushed?.movement) {
      const head = score.bars[idx];
      head.movement = pushed.movement;
      if (pushed.time) head.time = pushed.time;
      if (pushed.key !== undefined) head.key = pushed.key;
      delete pushed.movement;
      delete pushed.time;
      delete pushed.key;
    }
  }
  for (const part of score.parts) part.measures.splice(idx, 0, emptyMeasure());
  return { score, selection: null };
}

export function deleteBar(src: Score, measureIdx: number): EditResult | null {
  if (measureIdx < 0 || measureIdx >= src.bars.length) return null;
  const score = clone(src);
  if (score.bars.length === 1) {
    delete score.bars[0].pickup;
    for (const part of score.parts) part.measures[0] = emptyMeasure();
    return { score, selection: firstSelection(score) };
  }
  const hasNext = measureIdx + 1 < score.bars.length;
  const nextTime = hasNext ? timeAt(score, measureIdx + 1) : undefined;
  const nextKey = hasNext ? keyAt(score, measureIdx + 1) : undefined;
  // Bar structure: a repeat that starts or ends in the deleted bar moves to its neighbour, and so does a clef change.
  const gone = score.bars[measureIdx];
  // The clef each staff is in once the deleted bar is over (after any mid-bar change in it).
  const clefs = score.parts.map((p) => clefAtEnd(p, measureIdx));
  score.bars.splice(measureIdx, 1);
  shiftLayouts(score, measureIdx, -1);
  for (const part of score.parts) part.measures.splice(measureIdx, 1);
  if (gone.repeatStart && score.bars[measureIdx]) score.bars[measureIdx].repeatStart = true;
  if (gone.repeatEnd && score.bars[measureIdx - 1]) {
    score.bars[measureIdx - 1].repeatEnd = true;
    if (gone.repeatTimes) score.bars[measureIdx - 1].repeatTimes = gone.repeatTimes;
  }
  if (measureIdx === 0) delete score.bars[0].pickup;
  // Movements: the start of a movement passes to the bar that takes its place (unless that one starts a movement).
  const heir = score.bars[measureIdx];
  const movementGone = !!gone.movement && !!heir && !heir.movement;
  if (movementGone) heir.movement = gone.movement;
  score.parts.forEach((part, pi) => {
    const next = part.measures[measureIdx];
    if (!next || next.clef || clefAt(part, measureIdx) === clefs[pi]) return;
    if (measureIdx === 0) part.clef = clefs[pi];
    else next.clef = clefs[pi];
  });
  if (nextTime && nextKey !== undefined) {
    // The bar that slides into this slot keeps sounding in the time and key it had before.
    const bar = score.bars[measureIdx];
    delete bar.time;
    delete bar.key;
    if (measureIdx === 0 || bar.movement || !sameTime(timeAt(score, measureIdx), nextTime)) bar.time = nextTime;
    if (measureIdx === 0 || bar.movement || keyAt(score, measureIdx) !== nextKey) bar.key = nextKey;
  }
  const target = Math.min(measureIdx, score.bars.length - 1);
  return { score, selection: firstSelection(score, 0, target) };
}

/** Refit every voice of a bar to a new length; an extra voice left with no notes goes. */
function refitVoices(measure: Measure, oldTime: TimeSig, newTime: TimeSig): void {
  for (const { voice, events } of voicesOf(measure)) {
    const holder = { events };
    refit(holder, oldTime, newTime);
    if (voice === 1 || holder.events.some((e) => !isRest(e))) setVoiceEvents(measure, voice, holder.events);
    else setVoiceEvents(measure, voice, undefined);
  }
}

/** Fit a bar's contents to a new length: notes past the end are cut, a short bar is padded with rests. */
function refit(measure: Measure, oldTime: TimeSig, newTime: TimeSig): void {
  if (measure.events.every(isRest)) {
    measure.events = [measureRest()];
    return;
  }
  const newCap = barCapacity(newTime);
  const segs: Seg[] = [];
  for (const item of barItems(measure, barCapacity(oldTime))) {
    const ev = item.events[0];
    if (item.start >= newCap) continue;
    if (item.start + item.len <= newCap) {
      if (item.tuplet || !isRest(ev)) segs.push(...itemSegs(item));
    } else if (!item.tuplet && !isRest(ev)) {
      segs.push(...noteSegs(item.start, newCap - item.start, ev.pitches, false, ev.id, share(marksOf(ev), true, false)));
    }
  }
  measure.events = rebuild(segs, newTime);
  collapseIfEmpty(measure);
}

/** Change the time signature from a bar onwards (until the next change already in the score). */
export function setTime(src: Score, measureIdx: number, time: TimeSig): EditResult | null {
  if (measureIdx < 0 || measureIdx >= src.bars.length) return null;
  if (sameTime(timeAt(src, measureIdx), time)) return null;
  // Bar repeats: signs that would repeat a bar of another length become notes first.
  const next = src.bars.findIndex((b, m) => m > measureIdx && b.time);
  const linked = barTicks(timeAt(src, measureIdx)) === barTicks(time) ? src : unlinkRepeats(src, measureIdx, next < 0 ? src.bars.length : next);
  const score = clone(linked);
  const oldTimes = score.bars.map((_, m) => barTimeAt(score, m));
  // Movements: each movement keeps its own time signature, so a movement start always carries one.
  pinMovementStarts(score);
  if (measureIdx > 0 && !score.bars[measureIdx].movement && sameTime(timeAt(score, measureIdx - 1), time)) delete score.bars[measureIdx].time;
  else score.bars[measureIdx].time = time;
  // A pickup bar stays a pickup only while it is still shorter than a full bar.
  if (measureIdx === 0 && score.bars[0].pickup && score.bars[0].pickup >= barTicks(time)) delete score.bars[0].pickup;
  for (let m = measureIdx; m < score.bars.length; m++) {
    const later = score.bars[m].time;
    if (m > measureIdx && later) {
      // A later change that now repeats the new signature is redundant.
      if (sameTime(later, time) && !score.bars[m].movement) delete score.bars[m].time;
      break;
    }
    const newTime = barTimeAt(score, m);
    for (const part of score.parts) {
      const measure = part.measures[m];
      refitVoices(measure, oldTimes[m], newTime);
    }
  }
  return { score, selection: null };
}

/**
 * Bar structure: make bar 0 a pickup bar of `ticks` (0 or a full bar makes it a full bar again).
 * Notes that no longer fit are cut; a longer bar is padded with rests.
 */
export function setPickup(src: Score, ticks: number): EditResult | null {
  const full = barTicks(timeAt(src, 0));
  const len = ticks > 0 && ticks < full ? snap(ticks) : undefined;
  if (len === pickupTicks(src)) return null;
  const score = clone(unlinkRepeats(src, 0, 1));
  const oldTime = barTimeAt(score, 0);
  if (len) score.bars[0].pickup = len;
  else delete score.bars[0].pickup;
  const newTime = barTimeAt(score, 0);
  for (const part of score.parts) {
    const measure = part.measures[0];
    refitVoices(measure, oldTime, newTime);
  }
  return { score, selection: firstSelection(score) };
}

export function setKey(src: Score, measureIdx: number, key: number): EditResult | null {
  if (measureIdx < 0 || measureIdx >= src.bars.length) return null;
  const score = clone(src);
  // Movements: each movement keeps its own key, so a movement start always carries one.
  pinMovementStarts(score);
  if (measureIdx > 0 && !score.bars[measureIdx].movement && keyAt(score, measureIdx - 1) === key) delete score.bars[measureIdx].key;
  else score.bars[measureIdx].key = key;
  for (let m = measureIdx + 1; m < score.bars.length; m++) {
    if (score.bars[m].key === undefined) continue;
    if (score.bars[m].key === key && !score.bars[m].movement) delete score.bars[m].key;
    break;
  }
  return { score, selection: null };
}

// ---------------------------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------------------------

export function addInstrument(src: Score, instrumentId: string): EditResult {
  const score = clone(src);
  const parts = makeParts(instrumentId, score.bars.length);
  // Number repeated instruments: Violin 1, Violin 2.
  const same = score.parts.filter((p) => p.instrument === instrumentId);
  if (same.length) {
    const base = parts[0].name;
    const groups = new Set(same.map((p) => p.group ?? p.id));
    if (groups.size === 1) for (const p of same) if (p.name === base) p.name = `${base} 1`;
    for (const p of parts) p.name = `${base} ${groups.size + 1}`;
  }
  score.parts.push(...parts);
  return { score, selection: { partId: parts[0].id, eventId: parts[0].measures[0].events[0].id } };
}

/** Removes the part, along with the other staff of a braced pair. */
export function removePart(src: Score, partId: string): EditResult | null {
  const doomed = instrumentParts(src.parts, partId).map((p) => p.id);
  if (!doomed.length || doomed.length >= src.parts.length) return null;
  const score = clone(src);
  score.parts = score.parts.filter((p) => !doomed.includes(p.id));
  return { score, selection: firstSelection(score) };
}

export function renamePart(src: Score, partId: string, name: string): EditResult | null {
  const score = clone(src);
  const staves = instrumentParts(score.parts, partId);
  for (const p of staves) p.name = name;
  return staves.length ? { score, selection: null } : null;
}

export function movePart(src: Score, partId: string, dir: 1 | -1): EditResult | null {
  const score = clone(src);
  const blocks = instrumentBlocks(score.parts);
  const from = blocks.findIndex((b) => b.some((p) => p.id === partId));
  const to = from + dir;
  if (from < 0 || to < 0 || to >= blocks.length) return null;
  [blocks[from], blocks[to]] = [blocks[to], blocks[from]];
  score.parts = blocks.flat();
  return { score, selection: null };
}

export function setClef(src: Score, partId: string, clef: Clef): EditResult | null {
  const score = clone(src);
  const part = score.parts.find((p) => p.id === partId);
  if (!part || part.clef === clef) return null;
  part.clef = clef;
  return { score, selection: null };
}

export function toggleMute(src: Score, partId: string): EditResult | null {
  const score = clone(src);
  const staves = instrumentParts(score.parts, partId);
  const muted = !staves.find((p) => p.id === partId)?.muted;
  for (const p of staves) p.muted = muted;
  return staves.length ? { score, selection: null } : null;
}

// ---------------------------------------------------------------------------------------------
// Range selection: building blocks shared with range.ts (copy, paste, repeat over a passage)
// ---------------------------------------------------------------------------------------------

export { applyMarks, barItems, clearRange, collapseIfEmpty, ensureBars, marksOf, noteSegs, rebuild, restSegs, share };
export type { Item, Seg };
