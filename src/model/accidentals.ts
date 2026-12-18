import { keyAlter, samePitch } from './pitch';
import type { NoteEvent, Pitch } from './types';

type AccidentalName = 'sharp' | 'flat' | 'natural' | 'double-sharp' | 'flat-flat';

const NAMES: Record<string, AccidentalName> = {
  '-2': 'flat-flat',
  '-1': 'flat',
  '0': 'natural',
  '1': 'sharp',
  '2': 'double-sharp',
};

/**
 * Which notes in a bar need a printed accidental: any note that differs from what the key
 * signature and earlier accidentals in the bar imply. Notes tied in from before never repeat theirs.
 * Returns one list per event, with an entry (or null) per pitch.
 */
export function printedAccidentals(events: NoteEvent[], key: number, tiedIn: Pitch[] = []): (AccidentalName | null)[][] {
  const state = new Map<string, number>();
  let carried = tiedIn;
  return events.map((ev) => {
    const row = ev.pitches.map((p) => {
      const slot = `${p.step}${p.octave}`;
      // A tie carries the accidental for the held note only; the next F in the bar must say so again.
      if (carried.some((q) => samePitch(p, q))) return null;
      const current = state.get(slot) ?? keyAlter(p.step, key);
      state.set(slot, p.alter);
      return current === p.alter ? null : NAMES[String(p.alter)];
    });
    carried = ev.tie ? ev.pitches : [];
    return row;
  });
}
