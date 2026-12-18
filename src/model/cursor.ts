/** Moving the cursor. These read the score and never change it. */
import { clefCentre } from './pitch';
import { clefAt, eventAtTick, lane, locate } from './score';
import type { Measure, NoteEvent, Pitch, Score, Selection, VoiceNo } from './types';
import { voiceEvents } from './voices';

/** The voice to move through in a bar: the cursor's own, or voice 1 where the bar does not have it. */
function laneFor(measure: Measure, voice: VoiceNo): NoteEvent[] {
  return voiceEvents(measure, voice) ?? measure.events;
}

/**
 * The next or previous thing to select. Grace notes count: they come just before their main note,
 * so → walks through them into the note and ← walks back out through them.
 */
export function stepSelection(score: Score, sel: Selection, dir: 1 | -1): Selection | null {
  const graces = locate(score, sel)?.event.graces ?? [];
  const main = { partId: sel.partId, eventId: sel.eventId };
  const at = sel.grace ? graces.findIndex((g) => g.id === sel.grace) : graces.length;
  const to = at + dir;
  if (to >= 0 && to < graces.length) return { ...main, grace: graces[to].id };
  if (sel.grace && to === graces.length) return main;
  const next = stepEvent(score, main, dir);
  const first = dir === 1 && next ? locate(score, next)?.event.graces?.[0] : undefined;
  return next && first ? { ...next, grace: first.id } : next;
}

function stepEvent(score: Score, sel: Selection, dir: 1 | -1): Selection | null {
  const loc = locate(score, sel);
  if (!loc) return null;
  const part = score.parts[loc.partIdx];
  let m = loc.measureIdx;
  let e = loc.eventIdx + dir;
  if (e < 0) {
    m -= 1;
    if (m < 0) return null;
    e = laneFor(part.measures[m], loc.voice).length - 1;
  } else if (e >= lane(part.measures[m], loc.voice).length) {
    m += 1;
    if (m >= part.measures.length) return null;
    e = 0;
  }
  return { partId: part.id, eventId: laneFor(part.measures[m], loc.voice)[e].id };
}

export function stepBar(score: Score, sel: Selection, dir: 1 | -1): Selection | null {
  const loc = locate(score, sel);
  if (!loc) return null;
  const m = loc.measureIdx + dir;
  if (m < 0 || m >= score.bars.length) return null;
  const part = score.parts[loc.partIdx];
  return { partId: part.id, eventId: laneFor(part.measures[m], loc.voice)[0].id };
}

/** Jump to the same moment in the staff above or below. */
export function stepPart(score: Score, sel: Selection, dir: 1 | -1, visible?: string[]): Selection | null {
  const loc = locate(score, sel);
  if (!loc) return null;
  let idx = loc.partIdx + dir;
  while (idx >= 0 && idx < score.parts.length && visible && !visible.includes(score.parts[idx].id)) idx += dir;
  if (idx < 0 || idx >= score.parts.length) return null;
  const ev = eventAtTick(score, idx, loc.measureIdx, loc.tick);
  return { partId: score.parts[idx].id, eventId: ev.id };
}

/** The pitch new notes are measured against: the closest earlier note in the part, or the middle of the staff. */
export function referencePitch(score: Score, sel: Selection): Pitch {
  const loc = locate(score, sel);
  const grace = sel.grace && loc?.event.graces?.find((g) => g.id === sel.grace);
  if (grace && grace.pitches.length) return grace.pitches[grace.pitches.length - 1];
  if (!loc) return clefCentre('treble');
  const part = score.parts[loc.partIdx];
  for (let m = loc.measureIdx; m >= 0; m--) {
    const events = laneFor(part.measures[m], loc.voice);
    for (let e = m === loc.measureIdx ? loc.eventIdx : events.length - 1; e >= 0; e--) {
      const pitches = events[e].pitches;
      if (pitches.length) return pitches[pitches.length - 1];
    }
  }
  return clefCentre(clefAt(part, loc.measureIdx, loc.tick));
}

/**
 * The note that marks (dynamics, articulations, hairpins) apply to. Straight after typing, the
 * cursor sits on the rest after the new note; marks then go on that note, as in Sibelius, so the
 * cursor can stay where the next note goes.
 */
export function markTarget(score: Score, sel: Selection | null): Selection | null {
  if (!sel) return null;
  if (locate(score, sel)?.event.pitches.length) return sel;
  const prev = stepSelection(score, sel, -1);
  return prev && locate(score, prev)?.event.pitches.length ? prev : null;
}
