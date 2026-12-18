/**
 * Theory tools in MusicXML: figured bass as <figured-bass> (before the note it belongs to) and
 * Roman numerals as <harmony> with a <numeral> (MusicXML 4), the numeral as typed kept in the
 * numeral-root's text attribute.
 */
import { parseFigures, parseRoman, type Figure, type FigureSign, type RomanParts } from '../model/theory';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function figureXml(f: Figure): string {
  const prefix = f.prefix ? `<prefix>${f.prefix}</prefix>` : '';
  const number = f.number ? `<figure-number>${esc(f.number)}</figure-number>` : '';
  const suffix = f.suffix ? `<suffix>${f.suffix}</suffix>` : '';
  return `<figure>${prefix}${number}${suffix}</figure>`;
}

/**
 * Figured bass for a note lasting `duration` divisions. Several stacks over one note (4-3) become
 * <figured-bass> elements one after another, sharing the note's length.
 */
export function figuredBassXml(text: string, duration: number): string {
  const columns = parseFigures(text);
  if (!columns.length) return '';
  const n = columns.length;
  const share = Math.floor(duration / n);
  return columns
    .map((col, i) => {
      const len = i === n - 1 ? duration - share * (n - 1) : share;
      const dur = n > 1 && len > 0 ? `<duration>${len}</duration>` : '';
      return `      <figured-bass>${col.map(figureXml).join('')}${dur}</figured-bass>\n`;
    })
    .join('');
}

const SIGNS = new Set<FigureSign>(['sharp', 'flat', 'natural', 'double-sharp', 'flat-flat', 'plus', 'slash', 'back-slash']);
const SIGN_TEXT: Record<string, string> = { sharp: '#', flat: 'b', natural: 'n', 'double-sharp': 'x', 'flat-flat': 'bb', 'sharp-sharp': 'x', plus: '+', slash: '\\', 'back-slash': '\\', backslash: '\\' };

/** One <figured-bass> element as typed text: "6/4", "#6", "6\\". */
export function readFiguredBass(el: Element): string {
  return Array.from(el.children)
    .filter((c) => c.tagName === 'figure')
    .map((f) => {
      const get = (tag: string) => Array.from(f.children).find((c) => c.tagName === tag)?.textContent?.trim() ?? '';
      const prefix = get('prefix');
      const suffix = get('suffix');
      const num = get('figure-number');
      const pre = SIGNS.has(prefix as FigureSign) || prefix === 'sharp-sharp' ? (SIGN_TEXT[prefix] ?? '') : '';
      // A slash before a number is drawn through it, the same as after.
      const slash = pre === '\\';
      const suf = SIGN_TEXT[suffix] ?? '';
      return `${slash ? '' : pre}${num}${slash ? '\\' : suf}`;
    })
    .filter(Boolean)
    .join('/');
}

// --- Roman numerals ----------------------------------------------------------------------------

const DEGREES: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, n: 2, it: 6, fr: 6, ger: 6, cad: 1 };

function kindOfRoman(r: RomanParts): string {
  const seventh = r.figures.includes('7') || r.figures.join('') === '65' || r.figures.join('') === '43' || r.figures.join('') === '42';
  if (r.quality.includes('ø')) return 'half-diminished';
  if (r.quality.includes('°')) return seventh ? 'diminished-seventh' : 'diminished';
  if (r.quality.includes('+') && /^[IV]+$/.test(r.numeral)) return 'augmented';
  if (r.numeral === r.numeral.toLowerCase() && /^[iv]+$/.test(r.numeral)) return seventh ? 'minor-seventh' : 'minor';
  return seventh ? 'dominant' : 'major';
}

/** A Roman numeral as <harmony>: its degree, alteration and key, with the exact text kept. */
export function romanXml(text: string, keyFifths: number, staff: number | null): string {
  const r = parseRoman(text);
  const staffXml = staff ? `<staff>${staff}</staff>` : '';
  const degree = r ? (DEGREES[r.numeral.toLowerCase()] ?? 1) : 1;
  const alter = r?.accidental === '♭' || r?.numeral === 'N' ? -1 : r?.accidental === '♯' ? 1 : 0;
  const kind = r ? kindOfRoman(r) : 'none';
  return (
    `      <harmony placement="below"><numeral><numeral-root text="${esc(text)}">${degree}</numeral-root>` +
    `${alter ? `<numeral-alter>${alter}</numeral-alter>` : ''}` +
    `<numeral-key><numeral-fifths>${keyFifths}</numeral-fifths><numeral-mode>major</numeral-mode></numeral-key></numeral>` +
    `<kind text="">${kind}</kind>${staffXml}</harmony>\n`
  );
}

const UPPER = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** A <harmony> with a <numeral>: the numeral as typed (its text), else built from degree, alteration and kind. Null for chord symbols. */
export function readRoman(el: Element): string | null {
  const numeral = Array.from(el.children).find((c) => c.tagName === 'numeral');
  if (!numeral) return null;
  const root = Array.from(numeral.children).find((c) => c.tagName === 'numeral-root');
  const given = root?.getAttribute('text');
  if (given) return given;
  const degree = Math.max(1, Math.min(7, Number(root?.textContent) || 1));
  const alter = Number(Array.from(numeral.children).find((c) => c.tagName === 'numeral-alter')?.textContent) || 0;
  const kind = Array.from(el.children).find((c) => c.tagName === 'kind')?.textContent?.trim() ?? 'major';
  const minor = /minor|diminished/.test(kind);
  const base = minor ? UPPER[degree - 1].toLowerCase() : UPPER[degree - 1];
  const sign = kind === 'half-diminished' ? 'ø7' : kind === 'diminished-seventh' ? 'o7' : kind === 'diminished' ? 'o' : kind === 'augmented' ? '+' : /seventh|dominant/.test(kind) ? '7' : '';
  return `${alter < 0 ? 'b' : alter > 0 ? '#' : ''}${base}${sign}`;
}
