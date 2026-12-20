/** Stems and beams: flip or set stem directions, and break, join or take off beams (see model/stems.ts). */
import { markTarget } from '../../model/cursor';
import { rangeEvents, type Range } from '../../model/range';
import { clone, lane } from '../../model/score';
import { beamPassage, flipStems, setBeamAt, setStems, spotOf, toggleBeam, type BeamMode, type LaneSpot, type StemDir } from '../../model/stems';
import type { Score } from '../../model/types';
import { displayScore } from '../../model/written';
import { store } from '../store';
import { apply, editRange, notify } from './shared';

/** Each note of a passage, as a place in its voice's bar. */
function rangeSpots(score: Score, r: Range): LaneSpot[] {
  return rangeEvents(score, r)
    .filter((e) => e.event.pitches.length)
    .map((e) => ({ partIdx: e.partIdx, measureIdx: e.measureIdx, voice: e.voice, eventIdx: lane(score.parts[e.partIdx].measures[e.measureIdx], e.voice).indexOf(e.event) }));
}

/** The note a stem or beam command acts on alone: the selected one, or the one just written. */
function targetSpot(score: Score): LaneSpot | null {
  return spotOf(score, markTarget(score, store.get().selection));
}

function editStems(change: (score: Score, spots: LaneSpot[]) => Score | null): void {
  if (store.get().range) return editRange((score, r) => change(score, rangeSpots(score, r)));
  const { score, selection } = store.get();
  const spot = targetSpot(score);
  if (!spot) {
    notify('Select a note to change its stem.');
    return;
  }
  const next = change(score, [spot]);
  apply(next && { score: next, selection });
}

/**
 * Flip key (X, as in Sibelius): the stem turns the other way from how it is drawn, with the notes
 * beamed to it; again and it is back to automatic. On a passage, every note flips.
 */
export function flipStem(): void {
  const concert = store.get().concertPitch;
  editStems((score, spots) => flipStems(score, displayScore(score, concert), spots));
}

/** Stems up, down, or (null) back to automatic, on the note (and its beam) or every note of a passage. */
export function setStem(dir: StemDir | null): void {
  editStems((score, spots) => setStems(score, spots, dir));
}

/**
 * A beam key. On a note: start a new beam at it, join it to the beam before, or no beam; again (or
 * null) for automatic. On a passage: join beams it as one group, no beam unbeams it, start begins a
 * new beam at its start; again (or null) for automatic beaming throughout.
 */
export function beam(mode: BeamMode | null): void {
  if (store.get().range) {
    return editRange((src, r) => {
      const score = clone(src);
      const events = rangeEvents(score, r);
      // One list per voice of each staff, each event knowing whether it starts its bar.
      const lanes = new Map<string, { event: (typeof events)[number]['event']; first: boolean }[]>();
      for (const e of events) {
        const key = `${e.partIdx}:${e.voice}`;
        const list = lanes.get(key) ?? [];
        list.push({ event: e.event, first: e.tick === 0 });
        lanes.set(key, list);
      }
      return beamPassage([...lanes.values()], mode) ? score : null;
    });
  }
  const { score, selection } = store.get();
  const target = markTarget(score, selection);
  if (!target) {
    notify('Select a note to change its beam.');
    return;
  }
  const result = mode ? toggleBeam(score, target, mode) : setBeamAt(score, target, null);
  if (result) result.selection = selection;
  apply(result);
}

/** Properties panel: set the beaming of the selected note outright (null: automatic). */
export function setBeam(mode: BeamMode | null): void {
  const { score, selection } = store.get();
  const target = markTarget(score, selection);
  if (!target) return;
  const result = setBeamAt(score, target, mode);
  if (result) result.selection = selection;
  apply(result);
}
