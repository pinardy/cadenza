/** Music symbols as SMuFL code points in the Bravura font that VexFlow loads. The keypad and the engraver share them. */
import type { Articulation, DurationBase, Dynamic } from '../model/types';

export const NOTE_GLYPHS: Record<DurationBase, string> = {
  w: '\uE1D2',
  h: '\uE1D3',
  q: '\uE1D5',
  '8': '\uE1D7',
  '16': '\uE1D9',
  '32': '\uE1DB',
  '64': '\uE1DD',
};

export const GLYPHS = {
  rest: '\uE4E5',
  flat: '\uE260',
  natural: '\uE261',
  sharp: '\uE262',
  dot: '\uE1E7',
} as const;

/** Quarter-tone accidentals (Stein-Zimmermann), by alteration. Bravura and Petaluma both have them. */
export const QUARTER_GLYPHS: Record<string, string> = {
  '-1.5': '\uE281',
  '-0.5': '\uE280',
  '0.5': '\uE282',
  '1.5': '\uE283',
};

export const ARTICULATION_GLYPHS: Record<Articulation, string> = {
  staccato: '\uE4A2',
  tenuto: '\uE4A4',
  accent: '\uE4A0',
  marcato: '\uE4AC',
  fermata: '\uE4C0',
  trill: '\uE566',
  upbow: '\uE612',
  downbow: '\uE610',
  // --- Lines and ornaments ---
  mordent: '\uE56D',
  invmordent: '\uE56C',
  turn: '\uE567',
  invturn: '\uE568',
  breath: '\uE4CE',
  caesura: '\uE4D1',
  fall: '\uE5D7',
  doit: '\uE5D4',
  scoop: '\uE5D0',
  plop: '\uE5E0',
};

/** Bar repeat signs, by the bars they repeat (repeat1Bar, repeat2Bars, repeat4Bars), and the small digits over them. */
export const REPEAT_SIGN_GLYPHS = { 1: '\uE500', 2: '\uE501', 4: '\uE502' } as const;
export const smallNumber = (n: number): string => [...String(n)].map((d) => String.fromCharCode(0xe880 + Number(d))).join('');

// --- Lines and ornaments ---
/** Octave line labels (ottavaAlta, ottavaBassaVb, quindicesimaAlta, quindicesimaBassaMb) and arpeggio signs. */
export const LINE_GLYPHS = {
  '8va': '\uE511',
  '8vb': '\uE51C',
  '15ma': '\uE515',
  '15mb': '\uE51D',
  arpeggio: '\uE63C',
  arpeggioUp: '\uE634',
  arpeggioDown: '\uE635',
  wiggle: '\uEAA4',
} as const;

export const DYNAMIC_GLYPHS: Record<Dynamic, string> = {
  pppp: '\uE529',
  ppp: '\uE52A',
  pp: '\uE52B',
  p: '\uE520',
  mp: '\uE52C',
  mf: '\uE52D',
  f: '\uE522',
  ff: '\uE52F',
  fff: '\uE530',
  ffff: '\uE531',
  sf: '\uE536',
  sfz: '\uE539',
  rfz: '\uE53D',
  fp: '\uE534',
};

/** Grace notes for the keypad: slashed (acciaccatura) and plain (appoggiatura), stems up. */
export const GRACE_GLYPHS = {
  acciaccatura: '\uE560',
  appoggiatura: '\uE562',
} as const;
