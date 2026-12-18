import { barTicks, eventTicks, type BarTime } from './durations';
import { instrumentById } from './instruments';
import type { Clef, Located, Measure, NoteEvent, Part, Score, Selection, TimeSig, VoiceNo } from './types';
import { EXTRA_VOICES, setVoiceEvents, VOICES, voiceEvents, voicesOf } from './voices';

export function uid(): string {
  return Math.random().toString(36).slice(2, 10);
}

export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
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

export function timeAt(score: Pick<Score, 'bars'>, measureIdx: number): TimeSig {
  for (let i = Math.min(measureIdx, score.bars.length - 1); i >= 0; i--) {
    const t = score.bars[i].time;
    if (t) return t;
  }
  return { beats: 4, beatType: 4 };
}

export function keyAt(score: Score, measureIdx: number): number {
  for (let i = Math.min(measureIdx, score.bars.length - 1); i >= 0; i--) {
    const k = score.bars[i].key;
    if (k !== undefined) return k;
  }
  return 0;
}

export function capacityAt(score: Pick<Score, 'bars'>, measureIdx: number): number {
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
  for (let i = last; i >= 0; i--) {
    const measure = part.measures[i];
    const within = i === last && measureIdx <= last ? tick : Infinity;
    const changes = measure.clefChanges ?? [];
    for (let c = changes.length - 1; c >= 0; c--) if (changes[c].tick <= within) return changes[c].clef;
    if (i > 0 && measure.clef) return measure.clef;
  }
  return part.clef;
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

/**
 * Exchange voice 1 and voice `v` of a part in place. Bars without voice `v` get an empty one, so
 * voice-1 edits can run on any voice unchanged. Swapping twice restores the part.
 */
function swapVoices(part: Part, v: VoiceNo): void {
  if (v === 1) return;
  for (const m of part.measures) {
    const other = voiceEvents(m, v) ?? [measureRest()];
    setVoiceEvents(m, v, m.events);
    m.events = other;
  }
}

/** Drops each extra voice (2 to 4) that holds no notes, except the one the cursor is in (just switched to, not yet written). */
export function pruneVoices(score: Score, keep?: Selection | null): Score {
  const idle = (m: Measure, v: VoiceNo) => {
    const events = voiceEvents(m, v);
    return !!events && events.every((e) => !e.pitches.length && e.id !== keep?.eventId);
  };
  if (!score.parts.some((p) => p.measures.some((m) => EXTRA_VOICES.some((v) => idle(m, v))))) return score;
  const out = clone(score);
  for (const part of out.parts) for (const m of part.measures) for (const v of EXTRA_VOICES) if (idle(m, v)) setVoiceEvents(m, v, undefined);
  return out;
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
  const swapped = clone(src);
  swapVoices(swapped.parts[loc.partIdx], loc.voice);
  const res = edit(swapped);
  if (!res) return null;
  const score = clone(res.score);
  swapVoices(score.parts[loc.partIdx], loc.voice);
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
