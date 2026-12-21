/**
 * Lines and ornaments: octave lines, trill lines, arpeggios, ornaments, breaths and jazz marks.
 *
 * Octave lines (8va, 8vb, 15ma, 15mb) belong to a staff: the start and end marks sit on voice-1
 * events (notes or rests), and every note of the staff that starts under the line is shown an
 * octave (or two) away from where it sounds. Like a transposing instrument, the score keeps
 * sounding pitch, so playback and MIDI need nothing; display and entry go through displayScore
 * and editShown (written.ts), which use showOctaves / hideOctaves here.
 *
 * Trill lines belong to one voice: `trillStart` on the first note, `trillEnd` on the last (it may
 * be the same note). Ornaments, breaths and jazz marks are articulations (NoteEvent.artics).
 */
import { eventTicks } from './durations';
import type { EditResult } from './edit';
import { diatonic, fromDiatonic } from './pitch';
import type { Range } from './range';
import { barCapacities, capacityAt, clone, eventAtTick, fork, lane, locate, ownMeasure, remembered } from './score';
import type { ArpeggioKind, Articulation, Measure, NoteEvent, OctaveLine, Part, Pitch, Score, Selection, VoiceNo } from './types';
import { VOICES } from './voices';
import { isPercussion } from './percussion';

// --- Octave lines --------------------------------------------------------------------------------

export const OCTAVE_LINES: OctaveLine[] = ['8va', '8vb', '15ma', '15mb'];

export const OCTAVE_NAMES: Record<OctaveLine, string> = {
  '8va': '8va: an octave higher than written',
  '8vb': '8vb: an octave lower than written',
  '15ma': '15ma: two octaves higher than written',
  '15mb': '15mb: two octaves lower than written',
};

/** Octaves the notes under the line sound above (positive) or below (negative) where they are written. */
export function octaveShift(kind: OctaveLine): number {
  return kind === '8va' ? 1 : kind === '8vb' ? -1 : kind === '15ma' ? 2 : -2;
}

/** 8va and 15ma are drawn above the staff, 8vb and 15mb below. */
export function octaveAbove(kind: OctaveLine): boolean {
  return kind === '8va' || kind === '15ma';
}

/** An octave line: from the start of one bar position to the end of another (exclusive), with the events carrying its ends. */
export interface OctaveSpan {
  kind: OctaveLine;
  fromBar: number;
  fromTick: number;
  toBar: number;
  /** Where the last event under the line ends, in ticks from the start of `toBar`. */
  toTick: number;
  startId: string;
  endId: string;
}

interface Walked {
  spans: OctaveSpan[];
  /** Ids of start or end marks with no partner. */
  strays: string[];
}

function walkOctaves(score: Pick<Score, 'bars'>, part: Part): Walked {
  const spans: OctaveSpan[] = [];
  const strays: string[] = [];
  let open: { kind: OctaveLine; bar: number; tick: number; id: string } | null = null;
  const caps = barCapacities(score);
  part.measures.forEach((measure, m) => {
    const cap = caps[m] ?? capacityAt(score, m);
    let tick = 0;
    for (const ev of measure.events) {
      const len = eventTicks(ev, cap);
      if (ev.octave) {
        if (open) strays.push(open.id);
        open = { kind: ev.octave, bar: m, tick, id: ev.id };
      }
      if (ev.octaveEnd) {
        if (open) spans.push({ kind: open.kind, fromBar: open.bar, fromTick: open.tick, toBar: m, toTick: tick + len, startId: open.id, endId: ev.id });
        else strays.push(ev.id);
        open = null;
      }
      tick += len;
    }
    // Octave marks only belong to voice 1.
    for (const voice of VOICES) if (voice !== 1) for (const ev of lane(measure, voice)) if (ev.octave || ev.octaveEnd) strays.push(ev.id);
  });
  if (open) strays.push((open as { id: string }).id);
  return { spans, strays };
}

/** Percussion staves have no octave lines: their notes are drum sounds, not pitches. */
export function takesOctaveLines(part: Pick<Part, 'instrument'>): boolean {
  return !isPercussion(part.instrument);
}

/** The octave lines of a staff, in order. Marks without a partner are left out. */
export function octaveSpans(score: Pick<Score, 'bars'>, part: Part): OctaveSpan[] {
  // Performance: most staves have no octave line, so skip the walk.
  return takesOctaveLines(part) && hasOctaveLines(part) ? walkOctaves(score, part).spans : [];
}

export function hasOctaveLines(part: Part): boolean {
  return part.measures.some((m) => m.events.some((e) => e.octave));
}

const before = (aBar: number, aTick: number, bBar: number, bTick: number) => aBar < bBar || (aBar === bBar && aTick < bTick);

/** The octave line over a moment of a staff, if any. */
export function octaveSpanAt(spans: OctaveSpan[], bar: number, tick: number): OctaveSpan | null {
  return spans.find((s) => !before(bar, tick, s.fromBar, s.fromTick) && before(bar, tick, s.toBar, s.toTick)) ?? null;
}

/**
 * Move every note (and grace note) of a staff that starts under an octave line by `dir` times its
 * shift, in place. Performance: in a score being edited (see `fork`) only the bars under a line are
 * copied; the rest stay shared.
 */
function shiftUnderLines(score: Score, part: Part, dir: 1 | -1): void {
  const spans = octaveSpans(score, part);
  if (!spans.length) return;
  const caps = barCapacities(score);
  const partIdx = score.parts.indexOf(part);
  for (let m = 0; m < part.measures.length; m++) {
    if (!spans.some((s) => s.fromBar <= m && m <= s.toBar)) continue;
    const measure = partIdx < 0 ? part.measures[m] : ownMeasure(score, partIdx, m);
    const cap = caps[m] ?? capacityAt(score, m);
    for (const voice of VOICES) {
      let tick = 0;
      for (const ev of lane(measure, voice)) {
        const span = octaveSpanAt(spans, m, tick);
        tick += eventTicks(ev, cap);
        // Cue notes show another instrument's line at its own pitch: an octave line is not theirs.
        if (!span || ev.cue) continue;
        const by = dir * octaveShift(span.kind);
        const move = (p: Pitch): Pitch => ({ ...p, octave: p.octave + by });
        ev.pitches = ev.pitches.map(move);
        for (const g of ev.graces ?? []) g.pitches = g.pitches.map(move);
      }
    }
  }
}

/** Notes under octave lines as they are shown (8va: an octave lower than they sound), in place. */
export function showOctaves(score: Score, part: Part): void {
  shiftUnderLines(score, part, -1);
}

/** Notes under octave lines back to sounding pitch: the reverse of showOctaves, in place. */
export function hideOctaves(score: Score, part: Part): void {
  shiftUnderLines(score, part, 1);
}

/** The score with the notes under octave lines as shown; the same score when it has none. */
export function shownOctaves(score: Score): Score {
  if (!score.parts.some(hasOctaveLines)) return score;
  const out = fork(score);
  for (let i = 0; i < out.parts.length; i++) showOctaves(out, out.parts[i]);
  return out;
}

/** Octaves between the sounding and the shown pitch at a selection: 1 under an 8va, 0 under no line. */
export function octaveShiftAt(score: Score, sel: Selection | null): number {
  const loc = locate(score, sel);
  if (!loc) return 0;
  const span = octaveSpanAt(octaveSpans(score, score.parts[loc.partIdx]), loc.measureIdx, loc.tick);
  return span ? octaveShift(span.kind) : 0;
}

/** Voice-1 events of a staff in order, with where they are. */
function voiceOneEvents(score: Score, part: Part): { ev: NoteEvent; bar: number; tick: number; len: number }[] {
  const out: { ev: NoteEvent; bar: number; tick: number; len: number }[] = [];
  const caps = barCapacities(score);
  part.measures.forEach((measure, m) => {
    const cap = caps[m] ?? capacityAt(score, m);
    let tick = 0;
    for (const ev of measure.events) {
      const len = eventTicks(ev, cap);
      out.push({ ev, bar: m, tick, len });
      tick += len;
    }
  });
  return out;
}

function clearOctave(part: Part, span: OctaveSpan): void {
  for (const measure of part.measures) {
    for (const ev of measure.events) {
      if (ev.id === span.startId) delete ev.octave;
      if (ev.id === span.endId) delete ev.octaveEnd;
    }
  }
}

/** Put a line over voice-1 events `from` to `to` (indexes into voiceOneEvents), clearing any line it overlaps. */
function setOctave(score: Score, partIdx: number, from: number, to: number, kind: OctaveLine): void {
  const part = score.parts[partIdx];
  const events = voiceOneEvents(score, part);
  const a = events[from];
  const b = events[to];
  for (const span of octaveSpans(score, part)) {
    const overlaps = before(span.fromBar, span.fromTick, b.bar, b.tick + b.len) && before(a.bar, a.tick, span.toBar, span.toTick);
    if (overlaps) clearOctave(part, span);
  }
  a.ev.octave = kind;
  b.ev.octaveEnd = true;
}

/**
 * Octave line key on a note or rest: a line from it to the next event of the staff (voice 1). On
 * an event under a line of this kind, the line goes; under a line of another kind, it changes kind.
 */
export function toggleOctaveLine(src: Score, sel: Selection, kind: OctaveLine): EditResult | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  if (!takesOctaveLines(src.parts[loc.partIdx])) return null;
  const score = clone(src);
  const part = score.parts[loc.partIdx];
  const span = octaveSpanAt(octaveSpans(score, part), loc.measureIdx, loc.tick);
  if (span) {
    if (span.kind === kind) clearOctave(part, span);
    else for (const ev of part.measures.flatMap((m) => m.events)) if (ev.id === span.startId) ev.octave = kind;
    return { score, selection: sel };
  }
  const events = voiceOneEvents(score, part);
  const here = eventAtTick(score, loc.partIdx, loc.measureIdx, loc.tick, 1);
  const i = events.findIndex((e) => e.ev === here);
  if (i < 0) return null;
  // To the next event, unless another line starts there.
  const next = events[i + 1];
  setOctave(score, loc.partIdx, i, next && !next.ev.octave ? i + 1 : i, kind);
  return { score, selection: sel };
}

/**
 * An octave line over a passage, on each of its staves. When the passage is exactly a line of this
 * kind already, the line goes instead.
 */
export function octaveOverRange(src: Score, r: Range, kind: OctaveLine): Score | null {
  const score = clone(src);
  let changed = false;
  score.parts.forEach((part, partIdx) => {
    if (!r.partIds.includes(part.id) || !takesOctaveLines(part)) return;
    const events = voiceOneEvents(score, part);
    const from = events.findIndex((e) => !before(e.bar, e.tick, r.fromBar, r.fromTick) || (e.bar === r.fromBar && e.tick + e.len > r.fromTick));
    let to = -1;
    events.forEach((e, i) => {
      if (before(e.bar, e.tick, r.toBar, r.toTick)) to = i;
    });
    if (from < 0 || to < from) return;
    const same = octaveSpans(score, part).find((s) => s.startId === events[from].ev.id && s.endId === events[to].ev.id && s.kind === kind);
    if (same) clearOctave(part, same);
    else setOctave(score, partIdx, from, to, kind);
    changed = true;
  });
  return changed ? score : null;
}

/** The kind of octave line over the selected event, if any. */
export function octaveLineAt(score: Score, sel: Selection | null): OctaveLine | null {
  const loc = locate(score, sel);
  if (!loc) return null;
  return octaveSpanAt(octaveSpans(score, score.parts[loc.partIdx]), loc.measureIdx, loc.tick)?.kind ?? null;
}

// --- Trill lines ---------------------------------------------------------------------------------

/** A trill line in one voice: the ids of the events under it, first to last. */
export interface TrillSpan {
  ids: string[];
  alter?: -1 | 0 | 1;
}

function walkTrills(part: Part, voice: VoiceNo): { spans: TrillSpan[]; strays: string[] } {
  const spans: TrillSpan[] = [];
  const strays: string[] = [];
  let open: TrillSpan | null = null;
  for (const measure of part.measures) {
    for (const ev of lane(measure, voice)) {
      const rest = !ev.pitches.length;
      if (ev.trillStart) {
        if (open) strays.push(open.ids[0]);
        open = rest ? null : { ids: [], ...(ev.trillAlter !== undefined ? { alter: ev.trillAlter } : {}) };
        if (rest) strays.push(ev.id);
      }
      if (open) open.ids.push(ev.id);
      if (ev.trillEnd) {
        if (open && !rest) spans.push(open);
        else strays.push(ev.id);
        if (open && rest) strays.push(open.ids[0]);
        open = null;
      }
    }
  }
  if (open) strays.push((open as TrillSpan).ids[0]);
  return { spans, strays };
}

/** The trill lines of one voice of a staff. */
export function trillSpans(part: Part, voice: VoiceNo): TrillSpan[] {
  return walkTrills(part, voice).spans;
}

function trillOf(score: Score, sel: Selection | null): { span: TrillSpan; part: Part; voice: VoiceNo } | null {
  const loc = locate(score, sel);
  if (!loc || !sel) return null;
  const part = score.parts[loc.partIdx];
  const span = trillSpans(part, loc.voice).find((s) => s.ids.includes(sel.eventId));
  return span ? { span, part, voice: loc.voice } : null;
}

/** Whether the selected note is under a trill line. */
export function trillLineAt(score: Score, sel: Selection | null): boolean {
  return !!trillOf(score, sel);
}

function clearTrill(part: Part, voice: VoiceNo, span: TrillSpan): void {
  for (const measure of part.measures) {
    for (const ev of lane(measure, voice)) {
      if (ev.id === span.ids[0]) {
        delete ev.trillStart;
        delete ev.trillAlter;
      }
      if (ev.id === span.ids[span.ids.length - 1]) delete ev.trillEnd;
    }
  }
}

function startTrill(first: NoteEvent, last: NoteEvent): void {
  first.trillStart = true;
  last.trillEnd = true;
  // The line has its own tr: a trill mark on the first note would be a second one.
  if (first.artics?.includes('trill')) {
    const left = first.artics.filter((a) => a !== 'trill');
    if (left.length) first.artics = left;
    else delete first.artics;
  }
}

/**
 * Trill line key on a note: tr with a wavy line to the end of the note. On a note under a trill
 * line, the line goes. Longer lines: select the passage first.
 */
export function toggleTrillLine(src: Score, sel: Selection): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !loc.event.pitches.length) return null;
  const score = clone(src);
  const found = trillOf(score, sel);
  if (found) {
    clearTrill(found.part, found.voice, found.span);
    return { score, selection: sel };
  }
  const ev = lane(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)[loc.eventIdx];
  const alter = ev.trillAlter;
  startTrill(ev, ev);
  if (alter !== undefined) ev.trillAlter = alter;
  return { score, selection: sel };
}

/** A trill line from the first to the last note of a passage, in its top staff (and the passage's voice). */
export function trillOverRange(src: Score, r: Range): Score | null {
  const score = clone(src);
  const partIdx = score.parts.findIndex((p) => p.id === r.partIds[0]);
  if (partIdx < 0) return null;
  const part = score.parts[partIdx];
  const voice = r.voice ?? 1;
  const notes: NoteEvent[] = [];
  const caps = barCapacities(score);
  part.measures.forEach((measure, m) => {
    const cap = caps[m] ?? capacityAt(score, m);
    let tick = 0;
    for (const ev of lane(measure, voice)) {
      const inside = !before(m, tick, r.fromBar, r.fromTick) && before(m, tick, r.toBar, r.toTick);
      if (inside && ev.pitches.length) notes.push(ev);
      tick += eventTicks(ev, cap);
    }
  });
  if (!notes.length) return null;
  const first = notes[0];
  const last = notes[notes.length - 1];
  const spans = trillSpans(part, voice);
  const same = spans.find((s) => s.ids[0] === first.id && s.ids[s.ids.length - 1] === last.id);
  if (same) {
    clearTrill(part, voice, same);
    return score;
  }
  // Lines that overlap the new one go.
  const ids = new Set(part.measures.flatMap((m) => lane(m, voice)).map((e) => e.id));
  const order = [...ids];
  const a = order.indexOf(first.id);
  const b = order.indexOf(last.id);
  for (const s of spans) {
    const sa = order.indexOf(s.ids[0]);
    const sb = order.indexOf(s.ids[s.ids.length - 1]);
    if (sa <= b && sb >= a) clearTrill(part, voice, s);
  }
  startTrill(first, last);
  return score;
}

/** The trill accidental key's cycle: none, sharp, flat, natural, none. */
export function nextTrillAlter(a: -1 | 0 | 1 | undefined): -1 | 0 | 1 | undefined {
  return a === undefined ? 1 : a === 1 ? -1 : a === -1 ? 0 : undefined;
}

/**
 * Trill accidental key: steps the accidental over the tr of the selected note's trill line (or
 * trill mark) through sharp, flat, natural and none. A note without a trill gets a trill mark.
 */
export function cycleTrillAlter(src: Score, sel: Selection): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !loc.event.pitches.length) return null;
  const score = clone(src);
  const found = trillOf(score, sel);
  const startId = found ? found.span.ids[0] : sel.eventId;
  const part = score.parts[loc.partIdx];
  const ev = part.measures.flatMap((m) => lane(m, loc.voice)).find((e) => e.id === startId);
  if (!ev) return null;
  if (!found && !ev.artics?.includes('trill')) ev.artics = [...(ev.artics ?? []), 'trill'];
  const next = nextTrillAlter(ev.trillAlter);
  if (next === undefined) delete ev.trillAlter;
  else ev.trillAlter = next;
  return { score, selection: sel };
}

// --- Keeping marks paired ------------------------------------------------------------------------

const lostAlter = (ev: NoteEvent) => ev.trillAlter !== undefined && !ev.trillStart && !ev.artics?.includes('trill');
// Performance: most bars hold no octave or trill mark, and a staff whose bars hold none has nothing to fix.
const lined = remembered((m: Measure) => VOICES.some((v) => lane(m, v).some((e) => e.octave || e.octaveEnd || e.trillStart || e.trillEnd || e.trillAlter !== undefined)));
/** Whether a staff has half a line left, or a trill accidental with no trill (which bars are which length does not matter). */
const untidyLines = remembered(
  (p: Part) =>
    p.measures.some(lined) &&
    (walkOctaves({ bars: [] }, p).strays.length > 0 ||
      VOICES.some((v) => walkTrills(p, v).strays.length > 0) ||
      p.measures.some((m) => VOICES.some((v) => lane(m, v).some(lostAlter)))),
);

/**
 * Editing can delete one end of an octave or trill line; this removes whatever half is left (and
 * trill accidentals with no trill). Returns the same score when there is nothing to fix.
 */
export function normalizeLines(src: Score): Score {
  if (!src.parts.some(untidyLines)) return src;
  const strayOct = src.parts.map((p) => walkOctaves(src, p).strays);
  const strayTrill = src.parts.map((p) => VOICES.flatMap((v) => walkTrills(p, v).strays));
  const score = clone(src);
  score.parts.forEach((part, pi) => {
    const oct = new Set(strayOct[pi]);
    const tr = new Set(strayTrill[pi]);
    for (const measure of part.measures) {
      for (const voice of VOICES) {
        for (const ev of lane(measure, voice)) {
          if (oct.has(ev.id)) {
            delete ev.octave;
            delete ev.octaveEnd;
          }
          if (tr.has(ev.id)) {
            delete ev.trillStart;
            delete ev.trillEnd;
          }
          if (lostAlter(ev)) delete ev.trillAlter;
        }
      }
    }
  });
  return score;
}

// --- Ornaments, breaths and jazz marks ------------------------------------------------------------

/** Marks of one family replace each other on a note (a turn replaces a mordent; a fall replaces a doit). */
export const MARK_FAMILIES: Articulation[][] = [
  ['mordent', 'invmordent', 'turn', 'invturn', 'trill'],
  ['breath', 'caesura'],
  ['fall', 'doit'],
  ['scoop', 'plop'],
];

export const ORNAMENT_NAMES: Partial<Record<Articulation, string>> = {
  mordent: 'Mordent: the note, the note below, the note',
  invmordent: 'Inverted mordent: the note, the note above, the note',
  turn: 'Turn: the note above, the note, the note below, the note',
  invturn: 'Inverted turn: the note below, the note, the note above, the note',
  breath: 'Breath mark after the note',
  caesura: 'Caesura: a short silence after the note',
  fall: 'Fall: the pitch drops away at the end',
  doit: 'Doit: the pitch rises at the end',
  scoop: 'Scoop: slides up into the note',
  plop: 'Plop: falls into the note from above',
};

function withMark(ev: NoteEvent, mark: Articulation | null, family: Articulation[]): void {
  const kept = (ev.artics ?? []).filter((a) => !family.includes(a));
  const next = mark ? [...kept, mark] : kept;
  if (next.length) ev.artics = next;
  else delete ev.artics;
}

const familyOf = (mark: Articulation) => MARK_FAMILIES.find((f) => f.includes(mark)) ?? [mark];

/** Put an ornament (or breath or jazz mark) on a note, replacing others of its family; the same one again takes it off. */
export function toggleOrnament(src: Score, sel: Selection, mark: Articulation): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !loc.event.pitches.length) return null;
  const score = clone(src);
  const ev = lane(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)[loc.eventIdx];
  withMark(ev, ev.artics?.includes(mark) ? null : mark, familyOf(mark));
  return { score, selection: sel };
}

/** The same over every note of a passage: on, unless every note has it already. */
export function ornamentAll(events: NoteEvent[], mark: Articulation): void {
  const off = events.every((e) => e.artics?.includes(mark));
  for (const e of events) withMark(e, off ? null : mark, familyOf(mark));
}

/** Step a note through a list of marks of one family and then none. */
function cycleMarks(src: Score, sel: Selection, list: Articulation[]): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !loc.event.pitches.length) return null;
  const score = clone(src);
  const ev = lane(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)[loc.eventIdx];
  const at = list.findIndex((m) => ev.artics?.includes(m));
  withMark(ev, list[at + 1] ?? null, list);
  return { score, selection: sel };
}

export const BREATHS: Articulation[] = ['breath', 'caesura'];
export const JAZZ: Articulation[] = ['fall', 'doit', 'scoop', 'plop'];

/** Breath key: breath mark, then caesura, then none. */
export const cycleBreath = (src: Score, sel: Selection) => cycleMarks(src, sel, BREATHS);
/** Jazz key: fall, doit, scoop, plop, then none. */
export const cycleJazz = (src: Score, sel: Selection) => cycleMarks(src, sel, JAZZ);

// --- Arpeggios -----------------------------------------------------------------------------------

/** The arpeggio key's cycle: none, plain, arrow up, arrow down, none. */
export function nextArpeggio(a: ArpeggioKind | undefined): ArpeggioKind | undefined {
  return a === undefined ? 'plain' : a === 'plain' ? 'up' : a === 'up' ? 'down' : undefined;
}

export const ARPEGGIO_NAMES: Record<ArpeggioKind, string> = {
  plain: 'Arpeggio: the chord rolled from the bottom',
  up: 'Arpeggio with an arrow up: rolled from the bottom',
  down: 'Arpeggio with an arrow down: rolled from the top',
};

export function cycleArpeggio(src: Score, sel: Selection): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !loc.event.pitches.length) return null;
  const score = clone(src);
  const ev = lane(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)[loc.eventIdx];
  const next = nextArpeggio(ev.arpeggio);
  if (next) ev.arpeggio = next;
  else delete ev.arpeggio;
  return { score, selection: sel };
}

/** Arpeggios over every chord of a passage (both staves of a piano roll as one): the next kind after the first chord's. */
export function arpeggioAll(events: NoteEvent[]): void {
  const next = nextArpeggio(events[0]?.arpeggio);
  for (const e of events) {
    if (next) e.arpeggio = next;
    else delete e.arpeggio;
  }
}

// --- Playback helpers ----------------------------------------------------------------------------

/** The note a step above (1) or below (-1) in the key, or with an accidental when given. */
export function neighbour(p: Pitch, dir: 1 | -1, key: number, alter?: number): Pitch {
  const q = fromDiatonic(diatonic(p) + dir, key);
  return alter === undefined ? q : { ...q, alter };
}

/** The quick notes an ornament plays at the start of its note, before the note itself carries on. */
export function ornamentGroup(mark: Articulation, main: Pitch, key: number): Pitch[] {
  const up = neighbour(main, 1, key);
  const down = neighbour(main, -1, key);
  if (mark === 'mordent') return [main, down];
  if (mark === 'invmordent') return [main, up];
  if (mark === 'turn') return [up, main, down];
  if (mark === 'invturn') return [down, main, up];
  return [];
}
