/**
 * Re-input pitches (as in Sibelius): new pitches typed over notes already written, keeping their
 * rhythm and everything on them. A tied chain of notes counts as one note; rests are skipped.
 */
import type { EditResult } from './edit';
import { referencePitch, stepSelection } from './cursor';
import { mainOf } from './grace';
import { sortPitches } from './pitch';
import { rangeContains, rangeNotes, type Range } from './range';
import { clone, fork, locate, ownMeasure } from './score';
import type { Pitch, Score, Selection } from './types';

/** Same voice: the cursor steps into voice 1 where a bar lacks the voice, and re-input stops there. */
const sameVoice = (score: Score, a: Selection, b: Selection): boolean => locate(score, a)?.voice === locate(score, b)?.voice;

/** The next event in the note's own voice (never a grace note), or null at the end of the staff. */
function nextEvent(score: Score, sel: Selection): Selection | null {
  const next = stepSelection(score, mainOf(sel), 1);
  return next && sameVoice(score, sel, next) ? mainOf(next) : null;
}

function prevEvent(score: Score, sel: Selection): Selection | null {
  // Step back from the note's first grace note, so its grace notes are passed over.
  const grace = locate(score, sel)?.event.graces?.[0];
  const prev = stepSelection(score, grace ? { ...mainOf(sel), grace: grace.id } : mainOf(sel), -1);
  return prev && sameVoice(score, sel, prev) ? mainOf(prev) : null;
}

const isNote = (score: Score, sel: Selection | null): boolean => !!locate(score, sel)?.event.pitches.length;

/** The first note of the tied chain the note is in. */
export function chainStart(score: Score, sel: Selection): Selection {
  let at = mainOf(sel);
  for (let prev = prevEvent(score, at); prev && isNote(score, prev) && locate(score, prev)?.event.tie; prev = prevEvent(score, prev)) at = prev;
  return at;
}

/** The note and the notes tied on from it, in order (empty on a rest). */
export function tieChain(score: Score, sel: Selection): Selection[] {
  const out: Selection[] = [];
  for (let at: Selection | null = mainOf(sel); at && isNote(score, at); at = nextEvent(score, at)) {
    out.push(at);
    if (!locate(score, at)?.event.tie) break;
  }
  return out;
}

/** Whether the note lies inside the passage re-input started from (anywhere, without one). */
function inPassage(score: Score, sel: Selection, passage: Range | null): boolean {
  if (!passage) return true;
  const loc = locate(score, sel);
  return !!loc && rangeContains(passage, sel.partId, loc.measureIdx, loc.tick);
}

/** The first note at or after `sel` (skipping rests), within the passage; null when there is none. */
export function noteFrom(score: Score, sel: Selection, passage: Range | null = null): Selection | null {
  for (let at: Selection | null = mainOf(sel); at && inPassage(score, at, passage); at = nextEvent(score, at)) {
    if (isNote(score, at)) return chainStart(score, at);
  }
  return null;
}

/** The note re-input goes on to after this one (past its ties and any rests), or null at the end. */
export function nextNote(score: Score, sel: Selection, passage: Range | null = null): Selection | null {
  const chain = tieChain(score, sel);
  const after = chain.length ? nextEvent(score, chain[chain.length - 1]) : nextEvent(score, sel);
  return after && noteFrom(score, after, passage);
}

/** Where re-input over a passage starts: its first note (on its first staff), or null. */
export function passageStart(score: Score, passage: Range): Selection | null {
  const first = rangeNotes(score, passage)[0];
  return first ? chainStart(score, { partId: score.parts[first.partIdx].id, eventId: first.event.id }) : null;
}

/**
 * The pitch a typed letter is measured against: the note before the one being re-input (as in
 * normal entry), or the note's own pitch when nothing comes before it on the staff.
 */
export function reinputReference(score: Score, sel: Selection): Pitch {
  const prev = prevEvent(score, chainStart(score, sel));
  const own = locate(score, sel)?.event.pitches;
  return prev ? referencePitch(score, prev) : own?.length ? own[own.length - 1] : referencePitch(score, sel);
}

export interface ReinputResult extends EditResult {
  /** The next note to re-input, or null when this was the last one (the cursor then stays on it). */
  next: Selection | null;
}

/**
 * Give a note (and the notes tied on from it) new pitches, keeping its rhythm and marks, and move
 * on to the next note. `keepHead` false drops a notehead set on the whole note (a drum staff takes
 * its noteheads from the pitches).
 */
export function reinputNote(src: Score, sel: Selection, pitches: Pitch[], passage: Range | null = null, keepHead = true): ReinputResult | null {
  const head = chainStart(src, sel);
  const chain = tieChain(src, head);
  if (!chain.length || !pitches.length) return null;
  const score = clone(src);
  const sorted = sortPitches(pitches.map((p) => ({ ...p })));
  for (const at of chain) {
    const ev = locate(score, at)?.event;
    if (!ev) continue;
    ev.pitches = sorted.map((p) => ({ ...p }));
    if (!keepHead) delete ev.head;
  }
  const next = nextNote(score, head, passage);
  return { score, selection: next ?? head, next };
}

/**
 * Change the first note of a tied chain with `change` (an edit that keeps the note's id, such as an
 * accidental or ↑ ↓), then give the rest of the chain the same pitches.
 */
export function editChain(src: Score, sel: Selection, change: (score: Score, sel: Selection) => EditResult | null): EditResult | null {
  const head = chainStart(src, sel);
  const chain = tieChain(src, head);
  const result = change(src, head);
  const pitches = result && locate(result.score, head)?.event.pitches;
  if (!result || !pitches) return null;
  if (chain.length < 2) return result;
  // The edit's score shares the bars it did not change (with the undo history too): copy only the bars the chain runs into.
  const score = fork(result.score);
  for (const at of chain.slice(1)) {
    const where = locate(score, at);
    if (!where) continue;
    ownMeasure(score, where.partIdx, where.measureIdx);
    const ev = locate(score, at)?.event;
    if (ev) ev.pitches = pitches.map((p) => ({ ...p }));
  }
  return { ...result, score };
}
