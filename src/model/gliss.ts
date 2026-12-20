/**
 * Glissandi: a line from one note to the very next event in the same voice. It is stored as
 * `gliss` on the first note only, so it can never come apart. A glissando never jumps over a rest:
 * if the next event is a rest (or there is none), it is dropped. The one exception is the rest the
 * cursor is on, so that "write C, press L, write E" works: the line waits there for its note, and
 * is drawn, played and exported only once that note is written.
 */
import type { EditResult } from './edit';
import { clone, lane, locate, fork, ownMeasure, remembered } from './score';
import { VOICES } from './voices';
import type { GlissStyle, Measure, NoteEvent, Part, Score, Selection, VoiceNo } from './types';

/** The event straight after bar `m`, index `i` of a voice: later in the bar, or first in the next bar. */
export function nextInVoice(part: Part, voice: VoiceNo, m: number, i: number): NoteEvent | null {
  const here = lane(part.measures[m], voice);
  if (i + 1 < here.length) return here[i + 1];
  const after = part.measures[m + 1];
  return after ? (lane(after, voice)[0] ?? null) : null;
}

/** The event straight after the selected one in its voice. */
export function nextAfter(score: Score, sel: Selection | null): NoteEvent | null {
  const loc = locate(score, sel);
  return loc ? nextInVoice(score.parts[loc.partIdx], loc.voice, loc.measureIdx, loc.eventIdx) : null;
}

/** Whether a glissando from this event has its note to go to (or may wait on the rest at `waitAt`). */
function glissFits(part: Part, voice: VoiceNo, m: number, i: number, waitAt?: string): boolean {
  const next = nextInVoice(part, voice, m, i);
  return lane(part.measures[m], voice)[i].pitches.length > 0 && !!next && (next.pitches.length > 0 || next.id === waitAt);
}

// Performance: most bars hold no glissando.
const hasGliss = remembered((m: Measure) => VOICES.some((v) => lane(m, v).some((e) => e.gliss)));

function strays(score: Score, waitAt?: string): [Part, VoiceNo, number, number][] {
  const out: [Part, VoiceNo, number, number][] = [];
  for (const part of score.parts) {
    part.measures.forEach((measure, m) => {
      if (!hasGliss(measure)) return;
      for (const voice of VOICES) {
        lane(measure, voice).forEach((ev, i) => {
          if (ev.gliss && !glissFits(part, voice, m, i, waitAt)) out.push([part, voice, m, i]);
        });
      }
    });
  }
  return out;
}

/**
 * Drop any glissando whose next event is not a note, except one waiting on the rest at the cursor
 * (`keep`). Returns the same score when nothing changes.
 */
export function normalizeGliss(src: Score, keep?: Selection | null): Score {
  if (!strays(src, keep?.eventId).length) return src;
  const score = clone(src);
  for (const [part, voice, m, i] of strays(score, keep?.eventId)) delete lane(part.measures[m], voice)[i].gliss;
  return score;
}

/** The note a glissando on this event goes to, or null when it has none (yet). */
export function glissTarget(part: Part, voice: VoiceNo, m: number, i: number): NoteEvent | null {
  const next = nextInVoice(part, voice, m, i);
  return lane(part.measures[m], voice)[i].gliss && next?.pitches.length ? next : null;
}

/** The style of the glissando starting on the selected note, if any. */
export function glissAt(score: Score, sel: Selection | null): GlissStyle | null {
  return locate(score, sel)?.event.gliss ?? null;
}

/**
 * Glissando key: add one of this style to the next event, switch an existing one to this style,
 * or remove it when it already has this style. Null when there is no next event in the voice.
 * (A glissando to a rest only survives `normalizeGliss` when the cursor is on that rest.)
 */
export function toggleGliss(src: Score, sel: Selection, style: GlissStyle = 'straight'): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !loc.event.pitches.length) return null;
  const score = fork(src);
  const ev = lane(ownMeasure(score, loc.partIdx, loc.measureIdx), loc.voice)[loc.eventIdx];
  if (ev.gliss === style) delete ev.gliss;
  else if (nextInVoice(score.parts[loc.partIdx], loc.voice, loc.measureIdx, loc.eventIdx)) ev.gliss = style;
  else return null;
  return { score, selection: sel };
}
