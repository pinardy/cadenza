/**
 * What a glyph in a music font means. Fonts that follow SMuFL (Bravura, Leland, Petaluma, MuseScore's
 * MScore, Dorico's and Cadenza's fonts) put each symbol at a fixed codepoint, given either as the
 * glyph's Unicode or as its name (uniE0A4). LilyPond's Emmentaler names its glyphs (noteheads.s2).
 */
import type { DurationBase } from '../../model/types';
import type { PdfGlyph } from './types';

export type HeadType = 'dw' | 'w' | 'h' | 'q';
export type Artic = 'staccato' | 'staccatissimo' | 'accent' | 'tenuto' | 'marcato' | 'fermata';

export type Sym =
  | { k: 'head'; type: HeadType }
  | { k: 'rest'; base: DurationBase | 'lg' | 'dw' | '64' }
  | { k: 'clef'; sign: 'G' | 'F' | 'C' | 'percussion'; octave: number }
  | { k: 'acc'; alter: number }
  | { k: 'flag'; beams: number }
  | { k: 'dot' }
  | { k: 'digit'; n: number }
  | { k: 'timesym'; symbol: 'common' | 'cut' }
  | { k: 'tuplet'; n: number }
  | { k: 'dyn'; text: string }
  | { k: 'artic'; artic: Artic }
  | { k: 'brace' }
  /** One of the two dots of a repeat barline (a plain dot can be one too). */
  | { k: 'repdot' }
  /** A whole repeat barline drawn as one glyph. */
  | { k: 'repeat'; side: 'start' | 'end' | 'both' }
  | { k: 'mark'; mark: 'segno' | 'coda' }
  /** The slash through a grace note's stem (acciaccatura). */
  | { k: 'graceslash' }
  /** A note of a metronome mark (♩ = 120), as text fonts with SMuFL glyphs draw it, and its dot. */
  | { k: 'metnote'; base: MetUnit }
  | { k: 'metdot' };

/** The beat of a metronome mark, as MusicXML names it. */
export type MetUnit = 'breve' | 'whole' | 'half' | 'quarter' | 'eighth' | '16th';

const REST_BASES: (DurationBase | 'dw' | '64')[] = ['dw', 'w', 'h', 'q', '8', '16', '32', '64'];

/** SMuFL codepoints. */
function smufl(cp: number): Sym | null {
  switch (cp) {
    case 0xe0a0:
      return { k: 'head', type: 'dw' };
    case 0xe0a2:
      return { k: 'head', type: 'w' };
    case 0xe0a3:
      return { k: 'head', type: 'h' };
    case 0xe0a4:
    case 0xe0a9: // x
    case 0xe0db: // diamond black
      return { k: 'head', type: 'q' };
    case 0xe050:
      return { k: 'clef', sign: 'G', octave: 0 };
    case 0xe052:
      return { k: 'clef', sign: 'G', octave: -1 };
    case 0xe053:
      return { k: 'clef', sign: 'G', octave: 1 };
    case 0xe05c:
      return { k: 'clef', sign: 'C', octave: 0 };
    case 0xe062:
      return { k: 'clef', sign: 'F', octave: 0 };
    case 0xe064:
      return { k: 'clef', sign: 'F', octave: -1 };
    case 0xe069:
    case 0xe06a:
      return { k: 'clef', sign: 'percussion', octave: 0 };
    case 0xe08a:
      return { k: 'timesym', symbol: 'common' };
    case 0xe08b:
      return { k: 'timesym', symbol: 'cut' };
    case 0xe260:
      return { k: 'acc', alter: -1 };
    case 0xe261:
      return { k: 'acc', alter: 0 };
    case 0xe262:
      return { k: 'acc', alter: 1 };
    case 0xe263:
      return { k: 'acc', alter: 2 };
    case 0xe264:
      return { k: 'acc', alter: -2 };
    // Quarter-tones (Stein-Zimmermann)
    case 0xe280:
      return { k: 'acc', alter: -0.5 };
    case 0xe281:
      return { k: 'acc', alter: -1.5 };
    case 0xe282:
      return { k: 'acc', alter: 0.5 };
    case 0xe283:
      return { k: 'acc', alter: 1.5 };
    case 0xe1e7:
      return { k: 'dot' };
    case 0xe000:
      return { k: 'brace' };
    case 0xe040:
      return { k: 'repeat', side: 'start' };
    case 0xe041:
      return { k: 'repeat', side: 'end' };
    case 0xe042:
      return { k: 'repeat', side: 'both' };
    case 0xe043:
    case 0xe044:
      return { k: 'repdot' };
    case 0xe047:
      return { k: 'mark', mark: 'segno' };
    case 0xe048:
    case 0xe049:
      return { k: 'mark', mark: 'coda' };
    case 0xe560:
    case 0xe561:
    case 0xe564:
    case 0xe565:
    case 0xe566:
    case 0xe567:
      return { k: 'graceslash' };
    case 0xe4a0:
    case 0xe4a1:
      return { k: 'artic', artic: 'accent' };
    case 0xe4a2:
    case 0xe4a3:
      return { k: 'artic', artic: 'staccato' };
    case 0xe4a4:
    case 0xe4a5:
      return { k: 'artic', artic: 'tenuto' };
    case 0xe4a6:
    case 0xe4a7:
    case 0xe4a8:
    case 0xe4a9:
      return { k: 'artic', artic: 'staccatissimo' };
    case 0xe4ac:
    case 0xe4ad:
      return { k: 'artic', artic: 'marcato' };
    case 0xe4c0:
    case 0xe4c1:
      return { k: 'artic', artic: 'fermata' };
  }
  if (cp >= 0xe080 && cp <= 0xe089) return { k: 'digit', n: cp - 0xe080 };
  if (cp >= 0xe880 && cp <= 0xe889) return { k: 'tuplet', n: cp - 0xe880 };
  if (cp >= 0xe240 && cp <= 0xe247) return { k: 'flag', beams: ((cp - 0xe240) >> 1) + 1 };
  if (cp >= 0xe4e2 && cp <= 0xe4e9) return { k: 'rest', base: REST_BASES[cp - 0xe4e2] };
  if (cp === 0xe4e1) return { k: 'rest', base: 'lg' };
  // Metronome marks: metNoteDoubleWhole ... metNote16thDown, metAugmentationDot.
  if (cp >= 0xeca0 && cp <= 0xecaa) return { k: 'metnote', base: (['breve', 'breve', 'whole', 'half', 'half', 'quarter', 'quarter', 'eighth', 'eighth', '16th', '16th'] as const)[cp - 0xeca0] };
  if (cp === 0xecb7) return { k: 'metdot' };
  // Dynamics: single letters, and the combined marks.
  const letters: Record<number, string> = { 0xe520: 'p', 0xe521: 'm', 0xe522: 'f', 0xe523: 'r', 0xe524: 's', 0xe525: 'z', 0xe526: 'n' };
  if (letters[cp]) return { k: 'dyn', text: letters[cp] };
  const combined: Record<number, string> = {
    0xe527: 'pppppp', 0xe528: 'ppppp', 0xe529: 'pppp', 0xe52a: 'ppp', 0xe52b: 'pp', 0xe52c: 'mp', 0xe52d: 'mf', 0xe52e: 'pf', 0xe52f: 'ff',
    0xe530: 'fff', 0xe531: 'ffff', 0xe532: 'fffff', 0xe533: 'ffffff', 0xe534: 'fp', 0xe535: 'fz', 0xe536: 'sf', 0xe537: 'sfp', 0xe538: 'sfpp',
    0xe539: 'sfz', 0xe53a: 'sfzp', 0xe53b: 'sffz', 0xe53c: 'rf', 0xe53d: 'rfz',
  };
  if (combined[cp]) return { k: 'dyn', text: combined[cp] };
  return null;
}

const DIGITS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];

/** LilyPond's Emmentaler (and fonts made like it: LilyJAZZ, Gonville). */
function emmentaler(name: string): Sym | null {
  let m: RegExpMatchArray | null;
  if ((m = name.match(/^noteheads\.([sud])(M1|0|1|2)/))) return { k: 'head', type: m[2] === 'M1' ? 'dw' : m[2] === '0' ? 'w' : m[2] === '1' ? 'h' : 'q' };
  if ((m = name.match(/^rests\.(M1|0|1|2|3|4|5|6)o?$/))) return { k: 'rest', base: REST_BASES[m[1] === 'M1' ? 0 : Number(m[1]) + 1] };
  if (/^rests\.M2o?$/.test(name)) return { k: 'rest', base: 'lg' };
  if ((m = name.match(/^clefs\.(G|F|C|percussion)(_change)?$/))) return { k: 'clef', sign: m[1] as 'G' | 'F' | 'C' | 'percussion', octave: 0 };
  if ((m = name.match(/^flags\.[ud]([3-6])$/))) return { k: 'flag', beams: Number(m[1]) - 2 };
  const acc: Record<string, number> = { 'accidentals.sharp': 1, 'accidentals.flat': -1, 'accidentals.natural': 0, 'accidentals.doublesharp': 2, 'accidentals.flatflat': -2, 'accidentals.sharp.slashslash.stem': 0.5, 'accidentals.sharp.slashslash.stemstemstem': 1.5, 'accidentals.mirroredflat': -0.5, 'accidentals.mirroredflat.flat': -1.5 };
  if (name in acc) return { k: 'acc', alter: acc[name] };
  if (name === 'dots.dot') return { k: 'dot' };
  if (name === 'timesig.C44') return { k: 'timesym', symbol: 'common' };
  if (name === 'timesig.C22') return { k: 'timesym', symbol: 'cut' };
  // Plain digits, and the ones over multi-bar rests (four.alt).
  const d = DIGITS.indexOf(name.replace(/\.alt$/, ''));
  if (d >= 0) return { k: 'digit', n: d };
  if (/^[pmfrsz]$/.test(name)) return { k: 'dyn', text: name };
  if (/^brace/.test(name)) return { k: 'brace' };
  if (name === 'scripts.segno') return { k: 'mark', mark: 'segno' };
  if (name === 'scripts.coda' || name === 'scripts.varcoda') return { k: 'mark', mark: 'coda' };
  if (/^flags\.[ud]grace$/.test(name)) return { k: 'graceslash' };
  const scripts: Record<string, Artic> = {
    'scripts.staccato': 'staccato', 'scripts.ustaccatissimo': 'staccatissimo', 'scripts.dstaccatissimo': 'staccatissimo', 'scripts.sforzato': 'accent',
    'scripts.tenuto': 'tenuto', 'scripts.umarcato': 'marcato', 'scripts.dmarcato': 'marcato', 'scripts.ufermata': 'fermata', 'scripts.dfermata': 'fermata',
  };
  if (scripts[name]) return { k: 'artic', artic: scripts[name] };
  return null;
}

const LILY_FONT = /emmentaler|feta|lilyjazz|gonville|lilypond/i;

/** What a glyph is, or null for text and anything not read. */
export function symbolOf(g: PdfGlyph): Sym | null {
  const cp = g.unicode ? g.unicode.codePointAt(0) ?? 0 : 0;
  if (cp >= 0xe000 && cp <= 0xf8ff && g.unicode.length <= 2) {
    const s = smufl(cp);
    if (s) return s;
  }
  if (g.name) {
    const uni = g.name.match(/^uni([0-9A-Fa-f]{4})$/) ?? g.name.match(/^u([0-9A-Fa-f]{4,5})$/);
    if (uni) {
      const s = smufl(parseInt(uni[1], 16));
      if (s) return s;
    }
    if (LILY_FONT.test(g.font) || /^(noteheads|rests|clefs|flags|accidentals|dots|timesig|scripts)\./.test(g.name)) {
      const s = emmentaler(g.name);
      if (s) return s;
    }
  }
  if (LILY_FONT.test(g.font) && /brace/i.test(g.font)) return { k: 'brace' };
  return null;
}

/** Text set in a music font (LilyPond's volta numbers: fattened.one, period), as plain text, or ''. */
export function musicFontText(g: PdfGlyph): string {
  const m = g.name?.match(/^fattened\.([a-z]+)$/);
  if (m && DIGITS.includes(m[1])) return String(DIGITS.indexOf(m[1]));
  return g.name === 'period' ? '.' : g.name === 'comma' ? ',' : '';
}

/** True for glyphs of a music font (read or not), so they are not taken for text. */
export function isMusicFont(g: PdfGlyph): boolean {
  const cp = g.unicode ? g.unicode.codePointAt(0) ?? 0 : 0;
  return (cp >= 0xe000 && cp <= 0xf8ff) || LILY_FONT.test(g.font) || /bravura|leland|petaluma|mscore|finale|maestro|opus|sebastian|november|engraver|cadenza pdf music/i.test(g.font) && !/text/i.test(g.font);
}
