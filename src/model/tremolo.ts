/**
 * Two-note (fingered) tremolos: two notes of one voice that alternate quickly, written with beams
 * between their stems. Each note is written with the full value of the pair (two half notes for a
 * tremolo lasting a half note), so the pair is kept as a 2:1 tuplet group: both notes carry the same
 * TupletRef { actual: 2, normal: 1 }, and the first carries `tremolo2`, the number of beams. Real
 * durations never change when a pair is made or undone, so every bar stays exactly full.
 *
 * As in Sibelius, a pair is made from two notes entered at half the value: making it doubles their
 * written values, and undoing it halves them again.
 */
import type { EditResult } from './edit';
import { setTupletStack, tupletStack } from './durations';
import { clone, lane, locate, uid } from './score';
import type { DurationBase, NoteEvent, Score, Selection, TupletRef } from './types';
import { voicesOf } from './voices';

/** The value a note is written with once paired, from the value it was entered with. */
const DOUBLED: Partial<Record<DurationBase, DurationBase>> = { h: 'w', q: 'h', '8': 'q' };
const HALVED: Partial<Record<DurationBase, DurationBase>> = { w: 'h', h: 'q', q: '8' };

/**
 * Whether an event belongs to a two-note tremolo pair: its tuplet stack is a single 2:1 group (the
 * only 2:1 group the app makes; a pair is never nested in or around another tuplet).
 */
export function isTremoloPair(ev: Pick<NoteEvent, 'tuplet' | 'innerTuplets'> | undefined): boolean {
  const stack = ev ? tupletStack(ev) : [];
  return stack.length === 1 && stack[0].actual === 2 && stack[0].normal === 1;
}

/** The id of the pair an event belongs to, if it is in one. */
function pairOf(ev: NoteEvent | undefined): string | undefined {
  return ev && isTremoloPair(ev) ? tupletStack(ev)[0].id : undefined;
}

/** Whether event `i` of a voice starts a complete two-note tremolo, and its number of beams. */
export function tremoloStart(events: NoteEvent[], i: number): 1 | 2 | 3 | 0 {
  const a = events[i];
  const b = events[i + 1];
  const id = pairOf(a);
  if (!a?.tremolo2 || !id || pairOf(b) !== id) return 0;
  if (pairOf(events[i - 1]) === id) return 0;
  return a.pitches.length && b.pitches.length ? a.tremolo2 : 0;
}

/** The index of the other note of the pair that event `i` belongs to, or -1. */
export function tremoloPartner(events: NoteEvent[], i: number): number {
  const id = pairOf(events[i]);
  if (!id) return -1;
  if (pairOf(events[i + 1]) === id) return i + 1;
  if (pairOf(events[i - 1]) === id) return i - 1;
  return -1;
}

/** Undo the pair holding event `i` in place: plain notes at half the written value again. Returns false if there is none. */
export function unpairAt(events: NoteEvent[], i: number): boolean {
  const id = pairOf(events[i]);
  if (!id) return false;
  for (const ev of events) {
    if (pairOf(ev) !== id) continue;
    const half = HALVED[ev.base];
    if (half) ev.base = half;
    setTupletStack(ev, []);
    delete ev.tremolo2;
  }
  return true;
}

/** Undo every pair in a bar's voices that holds the event with this id. */
export function unpairEvent(events: NoteEvent[], eventId: string): boolean {
  return unpairAt(
    events,
    events.findIndex((e) => e.id === eventId),
  );
}

/** Why the note at `i` cannot start a pair, or null when it can. */
function pairProblem(events: NoteEvent[], i: number): string | null {
  const a = events[i];
  const b = events[i + 1];
  if (!a?.pitches.length) return 'Select the first of two notes for a two-note tremolo.';
  if (!b?.pitches.length) return 'A two-note tremolo needs another note straight after this one, in the same bar and voice.';
  if (tupletStack(a).length || tupletStack(b).length) return 'A two-note tremolo cannot be made from notes in a tuplet.';
  if (a.base !== b.base || a.dots || b.dots || !DOUBLED[a.base]) {
    return 'A two-note tremolo needs two undotted notes of the same value: eighths, quarters or halves.';
  }
  return null;
}

/** Make notes `i` and `i + 1` a two-note tremolo with `beams` beams, in place. */
export function makePair(events: NoteEvent[], i: number, beams: 1 | 2 | 3): boolean {
  if (pairProblem(events, i)) return false;
  const ref: TupletRef = { id: uid(), actual: 2, normal: 1 };
  for (const ev of [events[i], events[i + 1]]) {
    ev.base = DOUBLED[ev.base] as DurationBase;
    setTupletStack(ev, [ref]);
    // The notes alternate; a single-note tremolo on either would say something else.
    delete ev.tremolo;
  }
  // A tie from the first note into the second would make the pair one held note.
  delete events[i].tie;
  events[i].tremolo2 = beams;
  return true;
}

export interface TremoloPairResult extends EditResult {
  /** The number of beams now (0 once the pair is undone). */
  beams: 0 | 1 | 2 | 3;
}

/**
 * The two-note tremolo key: on a plain note, pair it with the next note (one beam); on a pair,
 * one, two, three beams, then undo the pair. Returns a message when no pair can be made here.
 */
export function cycleTremoloPair(src: Score, sel: Selection): TremoloPairResult | string | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  const score = clone(src);
  const events = lane(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice);
  const i = loc.eventIdx;
  if (isTremoloPair(events[i])) {
    const first = pairOf(events[i - 1]) === pairOf(events[i]) ? i - 1 : i;
    const now = events[first].tremolo2 ?? 0;
    if (now >= 3) {
      unpairAt(events, first);
      return { score, selection: sel, beams: 0 };
    }
    const beams = (now + 1) as 1 | 2 | 3;
    events[first].tremolo2 = beams;
    return { score, selection: sel, beams };
  }
  const problem = pairProblem(events, i);
  if (problem) return problem;
  makePair(events, i, 1);
  return { score, selection: sel, beams: 1 };
}

/** Every complete pair in a score, for tests and checks: [first, second] events. */
export function tremoloPairs(score: Score): [NoteEvent, NoteEvent][] {
  const out: [NoteEvent, NoteEvent][] = [];
  for (const part of score.parts)
    for (const m of part.measures)
      for (const { events } of voicesOf(m)) events.forEach((_, i) => tremoloStart(events, i) && out.push([events[i], events[i + 1]]));
  return out;
}
