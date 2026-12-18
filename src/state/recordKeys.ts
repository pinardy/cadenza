/**
 * Live recording from the computer keyboard: the middle row of letters plays the white keys and
 * the row above the black keys, as in most music apps (A is C, W is C♯, S is D … K is the next C).
 * Z and X move down or up an octave. Pure, so it can be tested.
 */

/** Semitones above the octave's C for each letter. */
const QWERTY: Record<string, number> = {
  a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11,
  k: 12, o: 13, l: 14, p: 15, ';': 16,
};

/** The MIDI note a key plays with `c` as the C at A, or null for a key that is not a piano key. */
export function qwertyNote(key: string, c: number): number | null {
  const off = QWERTY[key.toLowerCase()];
  if (off === undefined) return null;
  const n = c + off;
  return n >= 0 && n <= 127 ? n : null;
}

/** The keys as shown in the hint: white keys, then black keys. */
export const QWERTY_HINT = { white: 'A S D F G H J K L ;', black: 'W E T Y U O P', octave: 'Z X' };

/** Lowest and highest C the keyboard can start from. */
export const QWERTY_LOW_C = 24;
export const QWERTY_HIGH_C = 96;
