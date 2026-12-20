/**
 * Stems and beams, drawn: a note's own stem direction and beaming (NoteEvent.stem and .beam, see
 * model/stems.ts) win over VexFlow's automatic ones. VexFlow groups the voice first; this regroups
 * it where a note says so and turns the stems of each beam the way its notes ask.
 */
import { beamLinks, beamRuns, stemSign } from '../model/stems';
import type { NoteEvent } from '../model/types';
import { Beam, type StaveNote } from './vexflow';

/**
 * The beams of a voice once the overrides are applied. `beams` are VexFlow's automatic ones,
 * `own` each note's stem direction before beaming (its override, its voice's, or from its notes),
 * `forced` the voice's direction when voices share the staff (0 when free), and `beamable` says
 * which notes may go under a beam at all (two-note tremolos may not). A beam left as it was is kept.
 */
export function overrideBeams(
  beams: Beam[],
  notes: StaveNote[],
  events: NoteEvent[],
  own: { dir: number; auto: boolean }[],
  forced: number,
  beamable: (i: number) => boolean,
): Beam[] {
  const beamOf = new Map<StaveNote, Beam>();
  for (const b of beams) for (const n of b.getNotes() as StaveNote[]) beamOf.set(n, b);
  const auto = notes.map((n, i) => i > 0 && !!beamOf.get(n) && beamOf.get(n) === beamOf.get(notes[i - 1]));
  const runs = beamRuns(events, beamLinks(events, auto, (i) => beamable(i) && ['8', '16', '32'].includes(events[i].base) && !events[i].measureRest));
  const setOf = (run: number[]) => run.map((i) => events[i].stem).find(Boolean);
  // A beam VexFlow made with the same notes, and no stem asked for, stays.
  const kept = new Set<Beam>();
  for (const run of runs) {
    const b = beamOf.get(notes[run[0]]);
    if (b && !setOf(run) && b.getNotes().length === run.length && run.every((i) => beamOf.get(notes[i]) === b)) kept.add(b);
  }
  const keptNotes = new Set([...kept].flatMap((b) => b.getNotes() as StaveNote[]));
  // Every other note goes back to its own direction, off any beam.
  notes.forEach((n, i) => {
    if (keptNotes.has(n) || !beamable(i)) return;
    if (beamOf.has(n) || n.getStemDirection() !== own[i].dir) n.setStemDirection(own[i].dir, own[i].auto);
  });
  const out: Beam[] = beams.filter((b) => kept.has(b));
  for (const run of runs) {
    const group = run.map((i) => notes[i]);
    if (kept.has(beamOf.get(group[0]) as Beam)) continue;
    const set = setOf(run);
    const dir = set ? stemSign(set) : forced;
    if (dir) for (const n of group) n.setStemDirection(dir, false);
    out.push(new Beam(group, !dir));
  }
  return out;
}
