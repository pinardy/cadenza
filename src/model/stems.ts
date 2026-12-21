/**
 * Stems and beams: a note's own stem direction (NoteEvent.stem) and how it beams to the event
 * before it (NoteEvent.beam), over the automatic ones.
 *
 * The drawing decides the automatic stems and beam groups (VexFlow, in render/engrave.ts) and then
 * lets these overrides win, with beamLinks and beamRuns below. The rest of this module is a close
 * guess at what is drawn, from the score alone: what the flip key flips, and what MusicXML export
 * and import compare against so files keep only what differs from automatic.
 */
import type { EditResult } from './edit';
import { capacityAt, clefAt, clone, lane, locate, timeAt } from './score';
import { eventTicks, isCompound, TICKS_PER_QUARTER } from './durations';
import { clefCentre, diatonic } from './pitch';
import { isPercussion } from './percussion';
import { voicesOf } from './voices';
import type { NoteEvent, Part, Score, Selection, TimeSig, VoiceNo } from './types';

export type StemDir = NonNullable<NoteEvent['stem']>;
export type BeamMode = NonNullable<NoteEvent['beam']>;

/** 1 for up, -1 for down, as VexFlow has them. */
export const stemSign = (d: StemDir): 1 | -1 => (d === 'up' ? 1 : -1);
const dirOf = (sign: number): StemDir => (sign === -1 ? 'down' : 'up');

const SHORT = new Set(['8', '16', '32']);

/** Whether an event can sit under a beam: 8ths and shorter (a rest only inside a beam, never at its ends). */
export function canBeam(ev: NoteEvent): boolean {
  return SHORT.has(ev.base) && !ev.measureRest;
}

/** Whether any event carries a stem or beam override (the drawing skips its extra pass when none do). */
export function hasEngraving(events: NoteEvent[]): boolean {
  return events.some((e) => e.stem || e.beam);
}

/**
 * Which events beam to the one before them (links[0] is always false), given which do
 * automatically. Start-a-beam and no-beam cut the beam before the note (no-beam after it too);
 * join ties a short note to the short event before it, across a beat or over a rest.
 */
export function beamLinks(events: NoteEvent[], auto: boolean[], beamable: (i: number) => boolean = (i) => canBeam(events[i])): boolean[] {
  return events.map((ev, i) => {
    if (i === 0) return false;
    const prev = events[i - 1];
    if (ev.beam === 'break' || ev.beam === 'none' || prev.beam === 'none') return false;
    if (!beamable(i) || !beamable(i - 1)) return false;
    return ev.beam === 'join' || !!auto[i];
  });
}

/** Runs of linked events, as indices: rests at either end left out, two events or more. */
export function beamRuns(events: NoteEvent[], links: boolean[]): number[][] {
  const runs: number[][] = [];
  let run: number[] = [];
  const close = () => {
    while (run.length && !events[run[0]].pitches.length) run.shift();
    while (run.length && !events[run[run.length - 1]].pitches.length) run.pop();
    if (run.length > 1) runs.push(run);
  };
  events.forEach((_, i) => {
    if (!links[i]) {
      close();
      run = [];
    }
    run.push(i);
  });
  close();
  return runs;
}

// --- A guess at the automatic beaming and stems, from the score alone ---

/** The length of each beam group in a bar, as VexFlow groups them (engrave.ts beamGroups). */
function groupTicks(t: TimeSig): number {
  const unit = (4 * TICKS_PER_QUARTER) / t.beatType;
  if (isCompound(t)) return 3 * unit;
  if (t.beatType === 2) return 2 * TICKS_PER_QUARTER;
  if (t.beatType >= 8) {
    if (t.beats === 1) return unit;
    if (t.beats === 3) return 3 * unit;
    return (t.beats % 3 === 0 ? 3 : 2) * unit;
  }
  return TICKS_PER_QUARTER;
}

/** Which events of a voice's bar beam to the one before automatically: short notes in the same beat. */
export function autoLinks(score: Pick<Score, 'bars'>, measureIdx: number, events: NoteEvent[]): boolean[] {
  const cap = capacityAt(score, measureIdx);
  const group = groupTicks(timeAt(score, measureIdx));
  const starts: number[] = [];
  events.reduce((t, ev) => (starts.push(t), t + eventTicks(ev, cap)), 0);
  return events.map((ev, i) => {
    if (i === 0) return false;
    const prev = events[i - 1];
    if (!canBeam(ev) || !canBeam(prev) || !ev.pitches.length || !prev.pitches.length) return false;
    const g = Math.floor(starts[i - 1] / group);
    const end = starts[i] + eventTicks(ev, cap);
    return Math.floor(starts[i] / group) === g && end <= (g + 1) * group;
  });
}

/** The beam groups of a voice's bar, overrides included. */
export function laneRuns(score: Pick<Score, 'bars'>, measureIdx: number, events: NoteEvent[]): number[][] {
  return beamRuns(events, beamLinks(events, autoLinks(score, measureIdx, events)));
}

/** VexFlow's weighing: lines above the middle line count down, below count up. */
function lineWeight(part: Part, measureIdx: number, ev: NoteEvent, tick: number): number[] {
  const centre = diatonic(clefCentre(clefAt(part, measureIdx, tick)));
  return ev.pitches.map((p) => (diatonic(p) - centre) / 2);
}

/**
 * How each event of a voice's bar is drawn: its stem direction (null for a rest), as the drawing
 * decides it. With `auto`, the event's own stem overrides are left out (what automatic would give).
 * Voices sharing a staff point their own way; a lone voice follows the notes, a beam all its notes.
 */
export function laneStems(score: Score, partIdx: number, measureIdx: number, voice: VoiceNo, auto = false): (StemDir | null)[] {
  const part = score.parts[partIdx];
  const measure = part.measures[measureIdx];
  const events = lane(measure, voice);
  const shared = voicesOf(measure).length > 1;
  const forced = shared ? (voice % 2 === 1 ? 1 : -1) : isPercussion(part.instrument) ? 1 : 0;
  const cap = capacityAt(score, measureIdx);
  const starts: number[] = [];
  events.reduce((t, ev) => (starts.push(t), t + eventTicks(ev, cap)), 0);
  const weights = events.map((ev, i) => lineWeight(part, measureIdx, ev, starts[i]));
  const own = (i: number) => (!auto && events[i].stem ? stemSign(events[i].stem as StemDir) : 0);
  const out: (StemDir | null)[] = events.map((ev, i) => {
    if (!ev.pitches.length) return null;
    if (own(i)) return dirOf(own(i));
    if (forced) return dirOf(forced);
    const w = weights[i];
    return (Math.min(...w) + Math.max(...w)) / 2 < 0 ? 'up' : 'down';
  });
  for (const run of laneRuns(score, measureIdx, events)) {
    const set = run.map(own).find(Boolean);
    const sum = run.reduce((s, i) => s + weights[i].reduce((a, b) => a + b, 0), 0);
    const dir = set ? dirOf(set) : forced ? dirOf(forced) : sum >= 0 ? 'down' : 'up';
    for (const i of run) if (events[i].pitches.length) out[i] = dir;
  }
  return out;
}

// --- Edits ---

/** A note of a voice's bar to change: where it is, by indices. */
export interface LaneSpot {
  partIdx: number;
  measureIdx: number;
  voice: VoiceNo;
  eventIdx: number;
}

/** The events beamed with this one (itself alone when it is not beamed). */
function beamMates(score: Score, at: LaneSpot): number[] {
  const events = lane(score.parts[at.partIdx].measures[at.measureIdx], at.voice);
  return laneRuns(score, at.measureIdx, events).find((r) => r.includes(at.eventIdx)) ?? [at.eventIdx];
}

const spotKey = (at: LaneSpot, i = at.eventIdx) => `${at.partIdx}:${at.measureIdx}:${at.voice}:${i}`;

/**
 * Set (or with null, clear) the stem direction of notes, and of every note beamed with them, as a
 * beam has one direction. Null when nothing changes.
 */
export function setStems(src: Score, spots: LaneSpot[], dir: StemDir | null): Score | null {
  const score = clone(src);
  let changed = false;
  for (const at of spots) {
    const events = lane(score.parts[at.partIdx].measures[at.measureIdx], at.voice);
    for (const i of beamMates(src, at)) {
      const ev = events[i];
      if (!ev?.pitches.length || (ev.stem ?? null) === dir) continue;
      if (dir) ev.stem = dir;
      else delete ev.stem;
      changed = true;
    }
  }
  return changed ? score : null;
}

/**
 * The flip key: turn each note's stem (with the notes beamed to it) the other way from how it is
 * drawn now. Where that is the automatic direction, the override goes, so flipping twice is back
 * to automatic. `shown` is the score as drawn (written pitch), with the same ids, for directions.
 */
export function flipStems(src: Score, shown: Score, spots: LaneSpot[]): Score | null {
  const score = clone(src);
  const done = new Set<string>();
  let changed = false;
  for (const at of spots) {
    if (done.has(spotKey(at))) continue;
    const now = laneStems(shown, at.partIdx, at.measureIdx, at.voice)[at.eventIdx];
    if (!now) continue;
    const mates = beamMates(src, at);
    const autoDirs = laneStems(shown, at.partIdx, at.measureIdx, at.voice, true);
    const target: StemDir = now === 'up' ? 'down' : 'up';
    const events = lane(score.parts[at.partIdx].measures[at.measureIdx], at.voice);
    for (const i of mates) {
      done.add(spotKey(at, i));
      const ev = events[i];
      if (!ev?.pitches.length) continue;
      if (autoDirs[i] === target) delete ev.stem;
      else ev.stem = target;
      changed = true;
    }
  }
  return changed ? score : null;
}

/** The voice's bar and index of a selected note or rest. */
export function spotOf(score: Score, sel: Selection | null): LaneSpot | null {
  const loc = locate(score, sel);
  return loc && { partIdx: loc.partIdx, measureIdx: loc.measureIdx, voice: loc.voice, eventIdx: loc.eventIdx };
}

/** A beam key on one note: set that beaming; again (when it already has it) back to automatic. */
export function toggleBeam(src: Score, sel: Selection, mode: BeamMode): EditResult | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  return setBeamAt(src, sel, loc.event.beam === mode ? null : mode);
}

/** Set (or with null, clear) how one note or rest beams to the event before it. */
export function setBeamAt(src: Score, sel: Selection, mode: BeamMode | null): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || (loc.event.beam ?? null) === mode) return null;
  const score = clone(src);
  const ev = lane(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)[loc.eventIdx];
  if (mode) ev.beam = mode;
  else delete ev.beam;
  return { score, selection: sel };
}

/**
 * Beaming over a passage, voice by voice (`events` in time order, as range.ts lists them, all of
 * one voice of one staff in each `lanes` entry):
 *  - join: beam the passage as one group in each bar (a new beam at its start, the rest joined);
 *  - none: no beams at all;
 *  - break: a new beam at the start of the passage;
 *  - null: automatic beaming throughout.
 * When the passage already has exactly that, it goes back to automatic. False when nothing changes.
 */
export function beamPassage(lanes: { event: NoteEvent; first: boolean }[][], mode: BeamMode | null): boolean {
  const want = (e: { event: NoteEvent; first: boolean }, i: number): BeamMode | undefined => {
    if (mode === 'none') return e.event.pitches.length ? 'none' : undefined;
    if (mode === 'break') return i === 0 && !e.first ? 'break' : e.event.beam;
    if (mode === 'join') return e.first ? undefined : i === 0 ? 'break' : 'join';
    return undefined;
  };
  const all = lanes.flatMap((l) => l.map((e, i) => ({ ev: e.event, mode: want(e, i) })));
  const already = mode !== null && all.every((x) => x.ev.beam === x.mode);
  let changed = false;
  for (const x of all) {
    const next = already ? undefined : x.mode;
    if (x.ev.beam === next) continue;
    if (next) x.ev.beam = next;
    else delete x.ev.beam;
    changed = true;
  }
  return changed;
}

// --- MusicXML: beams and stems as files have them ---

/**
 * The <beam> values (number 1, 2, 3) of each event of a voice's bar, from its beam groups:
 * begin, continue, end, or a hook for a beam level only one note of the group has.
 */
export function beamValues(events: NoteEvent[], runs: number[][]): string[][] {
  const levels = (ev: NoteEvent) => (ev.base === '32' ? 3 : ev.base === '16' ? 2 : ev.base === '8' ? 1 : 0);
  const out: string[][] = events.map(() => []);
  for (const run of runs) {
    run.forEach((i, k) => {
      const n = levels(events[i]);
      for (let level = 1; level <= n; level++) {
        const before = k > 0 && levels(events[run[k - 1]]) >= level;
        const after = k < run.length - 1 && levels(events[run[k + 1]]) >= level;
        out[i].push(level === 1 ? (k === 0 ? 'begin' : k === run.length - 1 ? 'end' : 'continue') : before && after ? 'continue' : before ? 'end' : after ? 'begin' : k === 0 ? 'forward hook' : 'backward hook');
      }
    });
  }
  return out;
}

/**
 * After reading a file: keep only the beaming and stems that differ from automatic. On the way in,
 * `beam` holds the file's own beaming of each note (join: beamed to the note before; break: begins
 * a beam; none: no beam) and `stem` the file's direction; both are rewritten to the fewest
 * overrides that draw the same. `shown` is the score as drawn (written pitch), with the same ids.
 */
export function tidyEngraving(score: Score, shown: Score): void {
  score.parts.forEach((part, partIdx) => {
    part.measures.forEach((measure, measureIdx) => {
      for (const { voice, events } of voicesOf(measure)) {
        if (!hasEngraving(events)) continue;
        const shownEvents = lane(shown.parts[partIdx].measures[measureIdx], voice);
        if (events.some((e) => e.beam)) {
          const auto = autoLinks(score, measureIdx, events);
          // Notes the file beams to the note before; rests and the tied pieces of a split note follow automatic.
          const wanted = events.map((e, i) => {
            if (i === 0) return false;
            const here = e.beam;
            const before = events[i - 1].beam;
            return here && before ? here === 'join' : auto[i];
          });
          for (const e of events) delete e.beam;
          for (let i = 1; i < events.length; i++) {
            if (wanted[i] === auto[i]) continue;
            if (wanted[i]) events[i].beam = 'join';
            else if (i + 1 < events.length && !wanted[i + 1] && auto[i + 1]) {
              // Cut on both sides: the note has no beam.
              events[i].beam = 'none';
              auto[i + 1] = false;
            } else events[i].beam = 'break';
          }
          events.forEach((e, i) => {
            if (!shownEvents[i]) return;
            if (e.beam) shownEvents[i].beam = e.beam;
            else delete shownEvents[i].beam;
          });
        }
        if (events.some((e) => e.stem)) {
          // The file's own direction stays only where automatic would draw the note the other way.
          const autoDirs = laneStems(shown, partIdx, measureIdx, voice, true);
          events.forEach((e, i) => {
            if (e.stem && autoDirs[i] === e.stem) delete e.stem;
          });
        }
      }
    });
  });
}
