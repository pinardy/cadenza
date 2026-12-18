/** MIDI keyboard input: chord grouping. */

/** Keys pressed within this many milliseconds of the first one form a chord. */
export const CHORD_WINDOW_MS = 40;

/**
 * Group note-ons into chords: each group starts with a note and takes every note that follows
 * within `windowMs` of that first note. Repeated keys in a group count once.
 */
export function groupNoteOns<T extends { note: number; time: number }>(events: T[], windowMs = CHORD_WINDOW_MS): number[][] {
  const groups: number[][] = [];
  let start = -Infinity;
  for (const e of [...events].sort((a, b) => a.time - b.time)) {
    if (!groups.length || e.time - start > windowMs) {
      groups.push([e.note]);
      start = e.time;
    } else if (!groups[groups.length - 1].includes(e.note)) {
      groups[groups.length - 1].push(e.note);
    }
  }
  return groups;
}
