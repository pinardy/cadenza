/**
 * Quarter-tones: half sharps and flats, and sharps and flats and a half (`Pitch.alter` in halves).
 * Moving notes by a quarter-tone, and finding out whether a score has any.
 *
 * A quarter-tone's MIDI number ends in .5. Sound (playback, audio and MIDI export) uses it as it is;
 * what only knows semitones either works on the fret or key below (tablature, the on-screen piano)
 * or says it cannot (Roman numerals).
 */
import type { EditResult } from './edit';
import { drumKit } from './percussion';
import { midi } from './pitch';
import { type Range, rangeNotes, spellChromatic } from './range';
import { fork, keyAt, lane, locate, ownMeasure } from './score';
import type { GraceNote, Measure, NoteEvent, Pitch, Score, Selection } from './types';
import { allEvents } from './voices';

/** The quarter-tone alterations, lowest first. */
export const QUARTER_ALTERS = [-1.5, -0.5, 0.5, 1.5] as const;

export const isQuarterTone = (p: Pick<Pitch, 'alter'>): boolean => !Number.isInteger(p.alter);

const eventHas = (ev: NoteEvent): boolean => ev.pitches.some(isQuarterTone) || !!ev.graces?.some((g) => g.pitches.some(isQuarterTone));

/** Performance: bars are shared between versions of a score, so each is looked through once. */
const known = new WeakMap<Measure, boolean>();

function barHas(measure: Measure): boolean {
  let has = known.get(measure);
  if (has === undefined) known.set(measure, (has = allEvents(measure).some(eventHas)));
  return has;
}

/** Whether any note (or grace note) of the score is a quarter-tone. */
export function hasQuarterTones(score: Score): boolean {
  return score.parts.some((p) => p.measures.some(barHas));
}

const inOctaves = (p: Pitch) => p.octave >= 0 && p.octave <= 8;

/** A pitch a quarter-tone up (1) or down (-1), spelled with the plainest sign: C, C half sharp, C♯, D half flat, D. */
export function quarterStep(p: Pitch, dir: 1 | -1, key: number): Pitch {
  const q = spellChromatic(midi(p) + dir / 2, key, dir);
  return { ...p, step: q.step, alter: q.alter, octave: q.octave };
}

/** Move the pitches of a note or grace note; false when one would leave the usable octaves. */
function stepAll(target: Pick<NoteEvent | GraceNote, 'pitches'>, dir: 1 | -1, key: number): boolean {
  target.pitches = target.pitches.map((p) => quarterStep(p, dir, key));
  return target.pitches.every(inOctaves);
}

/** Move the selected note, chord or grace note by a quarter-tone. Null on a rest, a drum staff or at the end of the range. */
export function nudgeQuarter(src: Score, sel: Selection, dir: 1 | -1): EditResult | null {
  const loc = locate(src, sel);
  if (!loc?.event.pitches.length || drumKit(src.parts[loc.partIdx].instrument)) return null;
  const score = fork(src);
  const ev = lane(ownMeasure(score, loc.partIdx, loc.measureIdx), loc.voice)[loc.eventIdx];
  const target = sel.grace ? ev.graces?.find((g) => g.id === sel.grace) : ev;
  return target && stepAll(target, dir, keyAt(score, loc.measureIdx)) ? { score, selection: sel } : null;
}

/** Move every note (and grace note) of a passage by a quarter-tone; drum staves stay as they are. Null when nothing can move. */
export function rangeQuarter(src: Score, r: Range, dir: 1 | -1): Score | null {
  const pitched = (partIdx: number) => !drumKit(src.parts[partIdx].instrument);
  const notes = rangeNotes(src, r).filter((n) => pitched(n.partIdx));
  if (!notes.length) return null;
  const score = fork(src);
  for (const { partIdx, measureIdx } of notes) ownMeasure(score, partIdx, measureIdx);
  for (const { event, measureIdx, partIdx } of rangeNotes(score, r)) {
    if (!pitched(partIdx)) continue;
    const key = keyAt(score, measureIdx);
    if (![event, ...(event.graces ?? [])].every((n) => stepAll(n, dir, key))) return null;
  }
  return score;
}
