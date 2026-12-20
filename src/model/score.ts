import { barTicks, eventTicks, type BarTime } from './durations';
import { instrumentById } from './instruments';
import type { BarAttrs, Clef, Located, Measure, NoteEvent, Part, Score, Selection, TimeSig, VoiceNo } from './types';
import { EXTRA_VOICES, hasExtraVoices, setVoiceEvents, VOICES, voiceEvents, voicesOf } from './voices';

export function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

// --- Performance: edits copy only what they change -------------------------------------------------
//
// `fork` gives an edit a score of its own that shares every part, bar and measure with the score it
// came from. Before the edit changes one of those it takes its own copy (`ownPart`, `ownMeasure`,
// `ownBars`, `ownBar`), so the cost of an edit does not grow with the score, and whatever draws or
// saves the score can tell an untouched measure by its being the same object. The score an edit
// starts from is never changed (undo keeps it), so nothing that is still shared may be written to.
// A score made with `clone` owns everything; the `own…` calls then hand back what is there.

/** What a forked score has copies of its own of. */
const ownedBy = new WeakMap<Score, Set<object>>();

let checkingSharing = false;

/**
 * Development check, for unit tests: while on, every score an edit starts from (and every score made
 * for showing) is frozen all through, so a write to anything a new score still shares with an old
 * one throws instead of quietly changing the undo history.
 */
export function checkSharing(on: boolean): void {
  checkingSharing = on;
}

function deepFreeze(value: unknown): void {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
  Object.freeze(value);
  for (const v of Object.values(value)) deepFreeze(v);
}

/** Development check (see checkSharing): a score that is only for reading, such as the score as shown. */
export function readOnly(score: Score): Score {
  if (checkingSharing) deepFreeze(score);
  return score;
}

/**
 * A score to edit that shares its parts, bars and measures with `src`. Take a copy of whatever the
 * edit changes with `ownPart`, `ownMeasure`, `ownBars` or `ownBar` first; fields of the score itself
 * (title, tempo, the list of parts) can be set freely, but what they hold is still `src`'s.
 */
export function fork(src: Score): Score {
  if (checkingSharing) deepFreeze(src);
  const score: Score = { ...src, parts: [...src.parts] };
  ownedBy.set(score, new Set<object>([score.parts]));
  return score;
}

/** A part of a score being edited, safe to change: its own fields and its list of measures (not the measures). */
export function ownPart(score: Score, partIdx: number): Part {
  const owned = ownedBy.get(score);
  const part = score.parts[partIdx];
  if (!owned || !part || owned.has(part)) return part;
  if (!owned.has(score.parts)) {
    score.parts = [...score.parts];
    owned.add(score.parts);
  }
  const copy: Part = { ...part, measures: [...part.measures] };
  owned.add(copy);
  score.parts[partIdx] = copy;
  return copy;
}

/** A measure of a score being edited, safe to change all through. */
export function ownMeasure(score: Score, partIdx: number, measureIdx: number): Measure {
  const owned = ownedBy.get(score);
  const measure = score.parts[partIdx]?.measures[measureIdx];
  if (!owned || !measure || owned.has(measure)) return measure;
  const copy = clone(measure);
  owned.add(copy);
  ownPart(score, partIdx).measures[measureIdx] = copy;
  return copy;
}

/** Every part of a score being edited, safe to add bars to or take bars from (see ownPart). */
export function ownParts(score: Score): Part[] {
  score.parts.forEach((_, i) => ownPart(score, i));
  return score.parts;
}

/** The list of bars of a score being edited, safe to add to, cut from or reorder (the bars in it are still shared). */
export function ownBars(score: Score): BarAttrs[] {
  const owned = ownedBy.get(score);
  if (!owned || owned.has(score.bars)) return score.bars;
  score.bars = [...score.bars];
  owned.add(score.bars);
  return score.bars;
}

/** The attributes of one bar of a score being edited, safe to change. */
export function ownBar(score: Score, measureIdx: number): BarAttrs {
  const owned = ownedBy.get(score);
  const bar = score.bars[measureIdx];
  if (!owned || !bar || owned.has(bar)) return bar;
  const copy = clone(bar);
  owned.add(copy);
  ownBars(score)[measureIdx] = copy;
  return copy;
}

/** Tell a score being edited that a measure put into it is new (not shared), so `ownMeasure` need not copy it. */
export function adopt<T extends object>(score: Score, fresh: T): T {
  ownedBy.get(score)?.add(fresh);
  return fresh;
}

/**
 * Performance: a yes or no worked out from a measure, or from a part, remembered by the object.
 * Sound because a measure or part that is in a score is never changed (an edit makes its own copy),
 * so passes over the whole score at every edit only look the answer up for all but the edited bars.
 */
export function remembered<T extends object>(test: (o: T) => boolean): (o: T) => boolean {
  const known = new WeakMap<T, boolean>();
  return (o) => {
    let answer = known.get(o);
    if (answer === undefined) known.set(o, (answer = test(o)));
    return answer;
  };
}

export function measureRest(): NoteEvent {
  return { id: uid(), base: 'w', dots: 0, pitches: [], measureRest: true };
}

export function emptyMeasure(): Measure {
  return { events: [measureRest()] };
}

/** One part per staff of the instrument (a piano gives two braced parts). */
export function makeParts(instrumentId: string, barCount: number, name?: string): Part[] {
  const inst = instrumentById(instrumentId);
  const group = inst.staves.length > 1 ? uid() : undefined;
  return inst.staves.map((staff) => ({
    id: uid(),
    name: name ?? inst.name,
    instrument: inst.id,
    clef: staff.clef,
    measures: Array.from({ length: barCount }, emptyMeasure),
    ...(group ? { group } : {}),
  }));
}

export interface NewScoreOptions {
  title?: string;
  composer?: string;
  instruments?: string[];
  bars?: number;
  time?: TimeSig;
  key?: number;
  tempo?: number;
  /** Bar structure: start with a pickup bar this many ticks long. */
  pickup?: number;
}

export function newScore(opts: NewScoreOptions = {}): Score {
  const bars = Math.max(1, opts.bars ?? 8);
  return {
    version: 1,
    id: uid(),
    title: opts.title ?? '',
    composer: opts.composer ?? '',
    tempo: opts.tempo ?? 96,
    bars: Array.from({ length: bars }, (_, i) =>
      i === 0 ? { time: opts.time ?? { beats: 4, beatType: 4 }, key: opts.key ?? 0, ...(opts.pickup ? { pickup: opts.pickup } : {}) } : {},
    ),
    parts: (opts.instruments ?? ['violin']).flatMap((id) => makeParts(id, bars)),
  };
}

// --- Performance: what is in force at each bar, found once for a pass that reads the score -------
//
// timeAt, keyAt, capacityAt and clefAt search back for the last change, so a loop over every bar
// that calls them takes time growing with the square of the bars. Inside readingBars they look the
// answer up instead. No cache outlives the call, as edits change bars in place.

interface BarIndex {
  bars: Score['bars'];
  times: (TimeSig | undefined)[];
  keys: (number | undefined)[];
  capacities: number[];
  /** Per part of the score: the clef in force at the end of each bar (found when first asked). */
  clefEnds: Map<Part, Clef[] | null>;
}

let index: BarIndex | null = null;

function indexed(score: Pick<Score, 'bars'>): BarIndex | null {
  return index && index.bars === score.bars ? index : null;
}

/**
 * Performance: run `read` with what is in force at each bar of `score` (time signature, key, bar
 * length, each part's clef) worked out once, so lookups take no search. `read` must not change the
 * score's bars, or its parts' bars and clefs, while it runs.
 */
export function readingBars<T>(score: Pick<Score, 'bars'> & Partial<Pick<Score, 'parts'>>, read: () => T): T {
  if (indexed(score)) return read();
  const outer = index;
  const times: (TimeSig | undefined)[] = [];
  const keys: (number | undefined)[] = [];
  let time: TimeSig | undefined;
  let key: number | undefined;
  for (const bar of score.bars) {
    if (bar.time) time = bar.time;
    if (bar.key !== undefined) key = bar.key;
    times.push(time);
    keys.push(key);
  }
  const pickup = pickupTicks(score);
  const capacities = times.map((t, m) => (m === 0 && pickup ? pickup : barTicks(t ?? { beats: 4, beatType: 4 })));
  index = { bars: score.bars, times, keys, capacities, clefEnds: new Map((score.parts ?? []).map((p) => [p, null])) };
  try {
    return read();
  } finally {
    index = outer;
  }
}

/** The length of every bar in ticks, in one pass (see capacityAt). */
export function barCapacities(score: Pick<Score, 'bars'>): readonly number[] {
  return indexed(score)?.capacities ?? readingBars(score, () => (index as BarIndex).capacities);
}

export function timeAt(score: Pick<Score, 'bars'>, measureIdx: number): TimeSig {
  const known = indexed(score);
  if (known) return known.times[Math.min(measureIdx, known.times.length - 1)] ?? { beats: 4, beatType: 4 };
  for (let i = Math.min(measureIdx, score.bars.length - 1); i >= 0; i--) {
    const t = score.bars[i].time;
    if (t) return t;
  }
  return { beats: 4, beatType: 4 };
}

export function keyAt(score: Score, measureIdx: number): number {
  const known = indexed(score);
  if (known) return known.keys[Math.min(measureIdx, known.keys.length - 1)] ?? 0;
  for (let i = Math.min(measureIdx, score.bars.length - 1); i >= 0; i--) {
    const k = score.bars[i].key;
    if (k !== undefined) return k;
  }
  return 0;
}

export function capacityAt(score: Pick<Score, 'bars'>, measureIdx: number): number {
  const known = indexed(score);
  if (known && measureIdx >= 0 && measureIdx < known.capacities.length) return known.capacities[measureIdx];
  return barTimeAt(score, measureIdx).pickup ?? barTicks(timeAt(score, measureIdx));
}

// --- Bar structure: pickup bars, bar numbers, clef changes ---

/** The pickup length of bar 0, when the score starts with a pickup (shorter than its time signature). */
export function pickupTicks(score: Pick<Score, 'bars'>): number | undefined {
  const p = score.bars[0]?.pickup;
  return p && p > 0 && p < barTicks(timeAt(score, 0)) ? p : undefined;
}

/** The time signature of a bar, carrying the pickup length for a pickup bar. */
export function barTimeAt(score: Pick<Score, 'bars'>, measureIdx: number): BarTime {
  const time = timeAt(score, measureIdx);
  const pickup = measureIdx === 0 ? pickupTicks(score) : undefined;
  return pickup ? { ...time, pickup } : time;
}

/** The number printed for a bar: a pickup bar is bar 0 and the first full bar is bar 1, as in Sibelius. */
export function barNumber(score: Pick<Score, 'bars'>, measureIdx: number): number {
  // Movements: numbers start again at 1 in each movement after the first.
  for (let s = measureIdx; s > 0; s--) if (score.bars[s]?.movement) return measureIdx - s + 1;
  return pickupTicks(score) ? measureIdx : measureIdx + 1;
}

/**
 * The clef a part is in at a moment: `tick` ticks into bar `measureIdx` (the start of the bar by
 * default). That is its last change at or before that moment, mid-bar changes included, or the
 * part's own clef.
 */
export function clefAt(part: Part, measureIdx: number, tick = 0): Clef {
  const last = Math.min(measureIdx, part.measures.length - 1);
  const ends = clefEnds(part);
  if (ends && last >= 0) {
    const measure = part.measures[last];
    const within = measureIdx <= last ? tick : Infinity;
    const changes = measure.clefChanges ?? [];
    for (let c = changes.length - 1; c >= 0; c--) if (changes[c].tick <= within) return changes[c].clef;
    if (last > 0 && measure.clef) return measure.clef;
    return last > 0 ? ends[last - 1] : part.clef;
  }
  for (let i = last; i >= 0; i--) {
    const measure = part.measures[i];
    const within = i === last && measureIdx <= last ? tick : Infinity;
    const changes = measure.clefChanges ?? [];
    for (let c = changes.length - 1; c >= 0; c--) if (changes[c].tick <= within) return changes[c].clef;
    if (i > 0 && measure.clef) return measure.clef;
  }
  return part.clef;
}

/** Performance: inside readingBars, the clef in force at the end of each bar of a part of the score. */
function clefEnds(part: Part): Clef[] | null {
  if (!index?.clefEnds.has(part)) return null;
  const known = index.clefEnds.get(part);
  if (known) return known;
  const ends: Clef[] = [];
  let clef = part.clef;
  part.measures.forEach((measure, i) => {
    if (i > 0 && measure.clef) clef = measure.clef;
    const changes = measure.clefChanges ?? [];
    if (changes.length) clef = changes[changes.length - 1].clef;
    ends.push(clef);
  });
  index.clefEnds.set(part, ends);
  return ends;
}

/** The clef in force at the end of a bar, after any clef changes in it. */
export function clefAtEnd(part: Part, measureIdx: number): Clef {
  return clefAt(part, measureIdx, Infinity);
}

/** The events of one voice of a bar (empty for an extra voice the bar does not have). */
export function lane(measure: Measure, voice: VoiceNo): NoteEvent[] {
  return voiceEvents(measure, voice) ?? [];
}

export function locate(score: Score, sel: Selection | null | undefined): Located | null {
  if (!sel) return null;
  const partIdx = score.parts.findIndex((p) => p.id === sel.partId);
  if (partIdx < 0) return null;
  const part = score.parts[partIdx];
  for (let m = 0; m < part.measures.length; m++) {
    for (const voice of VOICES) {
      const events = lane(part.measures[m], voice);
      const eventIdx = events.findIndex((e) => e.id === sel.eventId);
      if (eventIdx < 0) continue;
      const cap = capacityAt(score, m);
      let tick = 0;
      for (let i = 0; i < eventIdx; i++) tick += eventTicks(events[i], cap);
      return { partIdx, measureIdx: m, eventIdx, voice, tick, event: events[eventIdx] };
    }
  }
  return null;
}

/** The event sounding at `tick` of a bar (the one that starts at or just before it). */
export function eventAtTick(score: Score, partIdx: number, measureIdx: number, tick: number, voice: VoiceNo = 1): NoteEvent {
  const events = lane(score.parts[partIdx].measures[measureIdx], voice);
  const cap = capacityAt(score, measureIdx);
  let pos = 0;
  for (const ev of events) {
    const len = eventTicks(ev, cap);
    if (tick < pos + len) return ev;
    pos += len;
  }
  return events[events.length - 1];
}

// --- Voices 2 to 4: an edit sees the cursor's voice in the place of voice 1 ---
//
// Performance: a bar with its voices exchanged is made once and remembered, and a bar the edit left
// alone goes back to the very bar it came from. So an edit in voice 2 costs what one in voice 1
// does, and the bars it did not touch stay the same objects.

/** Bars with voice 1 and another voice exchanged, by the bar they were made from. */
const exchanged = new WeakMap<Measure, Partial<Record<VoiceNo, Measure>>>();
/** For a bar in `exchanged`: the bar it was made from, and with which voice. */
const exchangedFrom = new WeakMap<Measure, { measure: Measure; voice: VoiceNo }>();

/** A bar with voice 1 and voice `v` exchanged. A bar without voice `v` gets an empty one, so voice-1 edits can run on any voice unchanged. */
function exchange(measure: Measure, v: VoiceNo): Measure {
  const known = exchanged.get(measure)?.[v];
  if (known) return known;
  const out: Measure = { ...measure, events: voiceEvents(measure, v) ?? [measureRest()] };
  setVoiceEvents(out, v, measure.events);
  exchanged.set(measure, { ...exchanged.get(measure), [v]: out });
  exchangedFrom.set(out, { measure, voice: v });
  return out;
}

/** Exchange voice 1 and voice `v` in every bar of a part of a score being edited. */
function swapVoices(score: Score, partIdx: number, v: VoiceNo): void {
  const part = ownPart(score, partIdx);
  part.measures = part.measures.map((m) => exchange(m, v));
}

/**
 * The reverse of swapVoices, after an edit. A bar the edit left alone becomes the bar it was made
 * from again; where that bar had no voice `v`, the empty one it was lent stays only if the cursor
 * (`keep`) is on it, as pruneVoices would leave it.
 */
function swapVoicesBack(score: Score, partIdx: number, v: VoiceNo, keep: Selection | null): void {
  const part = ownPart(score, partIdx);
  part.measures = part.measures.map((m) => {
    const from = exchangedFrom.get(m);
    if (from?.voice !== v) return exchange(m, v);
    if (voiceEvents(from.measure, v) || !m.events.some((e) => e.id === keep?.eventId)) return from.measure;
    const out: Measure = { ...from.measure };
    setVoiceEvents(out, v, m.events);
    return out;
  });
}

/** Drops each extra voice (2 to 4) that holds no notes, except the one the cursor is in (just switched to, not yet written). */
export function pruneVoices(src: Score, keep?: Selection | null): Score {
  const idle = (m: Measure, v: VoiceNo) => {
    const events = voiceEvents(m, v);
    return !!events && events.every((e) => !e.pitches.length && e.id !== keep?.eventId);
  };
  let score = src;
  src.parts.forEach((part, pi) =>
    part.measures.forEach((m, mi) => {
      // Performance: nearly every bar has voice 1 only.
      if (!hasExtraVoices(m) || !EXTRA_VOICES.some((v) => idle(m, v))) return;
      if (score === src) score = fork(src);
      const own = ownMeasure(score, pi, mi);
      for (const v of EXTRA_VOICES) if (idle(own, v)) setVoiceEvents(own, v, undefined);
    }),
  );
  return score;
}

/**
 * Runs an edit on whichever voice holds the selected note. For voices 2 to 4 the edit sees that
 * voice in the place of voice 1, so every voice-1 command works on any voice without knowing about it.
 */
export function editInVoice<R extends { score: Score; selection: Selection | null }>(
  src: Score,
  sel: Selection,
  edit: (score: Score) => R | null,
): R | null {
  const loc = locate(src, sel);
  if (!loc || loc.voice === 1) return edit(src);
  const swapped = fork(src);
  swapVoices(swapped, loc.partIdx, loc.voice);
  const res = edit(swapped);
  if (!res) return null;
  const score = fork(res.score);
  swapVoicesBack(score, loc.partIdx, loc.voice, res.selection);
  return { ...res, score: pruneVoices(score, res.selection) };
}

export function firstSelection(score: Score, partIdx = 0, measureIdx = 0): Selection | null {
  const part = score.parts[partIdx];
  const ev = part?.measures[measureIdx]?.events[0];
  return ev ? { partId: part.id, eventId: ev.id } : null;
}

/** The staves of one instrument: the part itself, or both staves of a braced pair. */
export function instrumentParts(parts: Part[], partId: string): Part[] {
  const target = parts.find((p) => p.id === partId);
  return target ? parts.filter((p) => p === target || (!!target.group && p.group === target.group)) : [];
}

/** Parts grouped by instrument, in score order: braced staves (a piano) form one block. */
export function instrumentBlocks(parts: Part[]): Part[][] {
  const out: Part[][] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && p.group && last[0].group === p.group) last.push(p);
    else out.push([p]);
  }
  return out;
}

/** Start and end positions of every part's grouping, used for braces and shared names. */
export function isGroupStart(parts: Part[], i: number): boolean {
  return !!parts[i].group && parts[i + 1]?.group === parts[i].group && parts[i - 1]?.group !== parts[i].group;
}

export function isGroupEnd(parts: Part[], i: number): boolean {
  return !!parts[i].group && parts[i - 1]?.group === parts[i].group;
}

/** Checks the "every bar is exactly full" invariant. Returns a list of problems (empty when valid). */
export function validate(score: Score): string[] {
  const problems: string[] = [];
  for (const part of score.parts) {
    if (part.measures.length !== score.bars.length) {
      problems.push(`${part.name}: ${part.measures.length} bars, score has ${score.bars.length}`);
    }
    part.measures.forEach((m, i) => {
      const cap = capacityAt(score, i);
      for (const { voice, events } of voicesOf(m)) {
        const total = events.reduce((sum, ev) => sum + eventTicks(ev, cap), 0);
        if (total !== cap) problems.push(`${part.name} bar ${i + 1}${voice > 1 ? ` voice ${voice}` : ''}: ${total} of ${cap} ticks`);
        // Nested tuplets: every note must still start and end on a whole tick.
        if (events.some((ev) => !Number.isInteger(eventTicks(ev, cap)))) {
          problems.push(`${part.name} bar ${i + 1}${voice > 1 ? ` voice ${voice}` : ''}: a tuplet note does not land on a whole tick`);
        }
      }
    });
  }
  return problems;
}
