/**
 * Two-note tremolos on the page: the pair's notes keep their written values (two half notes) but
 * are spaced as the time they take, with parallel stems, and beams drawn between the stems (between
 * the noteheads for whole notes). VexFlow's AlternatingTremolo does the drawing.
 */
import { AlternatingTremolo, Beam, type RenderContext, type StaveNote, type StaveNoteStruct } from 'vexflow/bravura';
import { diatonic } from '../model/pitch';
import { tremoloStart } from '../model/tremolo';
import type { NoteEvent } from '../model/types';

export interface TremoloPlan {
  /** For each event: its beams and stem direction when it belongs to a complete pair. */
  members: ({ beams: 1 | 2 | 3; stem: 1 | -1 } | undefined)[];
  /** Index of the first note of each pair. */
  starts: number[];
}

/** VexFlow draws pairs of whole, half or quarter notes. */
const DRAWN = new Set(['w', 'h', 'q']);

/** Which events form two-note tremolos, and which way their (shared) stems point. */
export function tremoloPlan(events: NoteEvent[], centreAt: (i: number) => number, stem: 0 | 1 | -1): TremoloPlan {
  const plan: TremoloPlan = { members: events.map(() => undefined), starts: [] };
  events.forEach((ev, i) => {
    const beams = tremoloStart(events, i);
    const next = events[i + 1];
    if (!beams || !next || !DRAWN.has(ev.base) || next.base !== ev.base || ev.dots || next.dots) return;
    const ds = [...ev.pitches, ...next.pitches].map(diatonic);
    const dir: 1 | -1 = stem || ((Math.max(...ds) + Math.min(...ds)) / 2 >= centreAt(i) ? -1 : 1);
    plan.members[i] = { beams, stem: dir };
    plan.members[i + 1] = { beams, stem: dir };
    plan.starts.push(i);
  });
  return plan;
}

/** The note as VexFlow wants a tremolo endpoint: written value kept, half of it counted. */
export function tremoloEndpoint(struct: StaveNoteStruct, beams: 1 | 2 | 3): StaveNoteStruct {
  return AlternatingTremolo.endpoint(struct, beams);
}

export type TremoloBeams = AlternatingTremolo;

export function tremoloBeams(first: StaveNote, last: StaveNote, beams: 1 | 2 | 3): TremoloBeams {
  return new AlternatingTremolo(first, last, beams);
}

/** Draw a pair's beams. A pair VexFlow cannot place (too little room between the heads) is left plain. */
export function drawTremoloBeams(ctx: RenderContext, t: TremoloBeams): void {
  try {
    t.setContext(ctx).draw();
  } catch {
    // The notes are still drawn; only the beams are missing.
  }
}

/**
 * VexFlow beams notes by the time they take, so a pair written as quarters (taking eighths) would be
 * beamed. Take the pair's notes out of any beam; the notes either side keep theirs.
 */
export function unbeamPairs(beams: Beam[], notes: StaveNote[], plan: TremoloPlan): Beam[] {
  if (!plan.starts.length) return beams;
  const paired = new Set(notes.filter((_, i) => plan.members[i]));
  // Beaming also turns stems by beat; a pair keeps its shared direction.
  notes.forEach((n, i) => {
    const m = plan.members[i];
    if (m && n.getStemDirection() !== m.stem) n.setStemDirection(m.stem);
  });
  return beams.flatMap((beam) => {
    const inBeam = beam.getNotes() as StaveNote[];
    if (!inBeam.some((n) => paired.has(n))) return [beam];
    for (const n of inBeam) n.setBeam(undefined as unknown as Beam);
    const runs: StaveNote[][] = [[]];
    for (const n of inBeam) {
      if (paired.has(n)) runs.push([]);
      else runs[runs.length - 1].push(n);
    }
    return runs.filter((r) => r.length > 1).map((r) => new Beam(r));
  });
}
