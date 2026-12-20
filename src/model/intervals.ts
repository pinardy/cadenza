/**
 * Interval entry, as in Sibelius: add a note a 2nd to a 9th above the top note of a chord (or below
 * its bottom note), diatonic in the bar's key. Works on the pitches it is given: call it inside
 * editShown so a transposing part counts its intervals on the staff as written.
 */
import type { EditResult } from './edit';
import * as edit from './edit';
import { diatonic, fromDiatonic, sortPitches } from './pitch';
import { drumKit } from './percussion';
import { rangeNotes, type Range } from './range';
import { clone, keyAt, locate } from './score';
import type { Pitch, Score, Selection } from './types';

/** The interval numbers the keys add: 2nd to 9th (8 is the octave). */
export const INTERVALS = [2, 3, 4, 5, 6, 7, 8, 9] as const;

/** "2nd", "3rd", "octave", "9th". */
export function intervalOrdinal(n: number): string {
  return n === 8 ? 'octave' : `${n}${n === 2 ? 'nd' : n === 3 ? 'rd' : 'th'}`;
}

/**
 * The note `n` letters away (2 a step, 8 an octave) above `from` (dir 1) or below (-1), as the key
 * signature spells it. An octave keeps the note's own accidental.
 */
export function intervalPitch(from: Pitch, n: number, dir: 1 | -1, key: number): Pitch {
  const to = fromDiatonic(diatonic(from) + dir * (n - 1), key);
  return (n - 1) % 7 === 0 ? { ...to, alter: from.alter } : to;
}

/** The chord's top note (dir 1) or bottom note (-1). */
function outer(pitches: Pitch[], dir: 1 | -1): Pitch {
  return pitches.reduce((a, b) => (dir * (diatonic(b) - diatonic(a)) > 0 ? b : a));
}

/** The note an interval away from a chord, or null when it is off the keyboard. */
function added(pitches: Pitch[], n: number, dir: 1 | -1, key: number): Pitch | null {
  if (!pitches.length) return null;
  const p = intervalPitch(outer(pitches, dir), n, dir, key);
  return p.octave < 0 || p.octave > 8 ? null : p;
}

/** Add a note an interval above (or below) the selected note or chord. Null on a rest, or when there is nothing to add. */
export function addInterval(src: Score, sel: Selection, n: number, dir: 1 | -1): EditResult | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  const pitch = added(loc.event.pitches, n, dir, keyAt(src, loc.measureIdx));
  return pitch ? edit.toggleChordPitch(src, { partId: sel.partId, eventId: sel.eventId }, pitch, { base: loc.event.base, dots: loc.event.dots }) : null;
}

/**
 * Add the interval to every note of a passage (grace notes and drum staves are left alone). Counted
 * on sounding pitch in the concert key, which lands on the same notes as counting on the written staff.
 * Null when no note took it.
 */
export function rangeInterval(src: Score, r: Range, n: number, dir: 1 | -1): Score | null {
  const score = clone(src);
  let changed = false;
  for (const { event, measureIdx, partIdx } of rangeNotes(score, r)) {
    if (drumKit(score.parts[partIdx].instrument)) continue;
    const pitch = added(event.pitches, n, dir, keyAt(score, measureIdx));
    if (!pitch) continue;
    event.pitches = sortPitches([...event.pitches, pitch]);
    changed = true;
  }
  return changed ? score : null;
}
