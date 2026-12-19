/**
 * PDF export: the fonts a PDF embeds, and which characters each one has.
 *
 * jsPDF embeds TrueType fonts only, and the app's own fonts are WOFF2 (and variable), so static
 * TrueType copies are kept in ./pdfFonts as gzipped files, made by scripts/pdf-fonts.py. Each is a
 * file of the app's own (precached, so it works offline), fetched only when a PDF uses it (Petaluma
 * only for Jazz scores, for example).
 *
 * The copies are Modified Versions under the SIL Open Font License, so they carry neutral names
 * ("Cadenza PDF Music"...) instead of the originals' Reserved Font Names; the licences are next to
 * them. A family is found by the name the page SVGs use, and drawn under its PDF name, which is also
 * registered with the browser (registerForMeasuring) so svg2pdf measures text in the very font the
 * PDF draws it in.
 */
import { gunzipSync } from 'fflate';

export type FaceStyle = 'normal' | 'bold' | 'italic' | 'bolditalic';

export interface PdfFamily {
  /** The family name, as in the SVG. */
  name: string;
  /** The renamed copy's family name, used in the PDF (and in jsPDF and the browser while exporting). */
  pdfName: string;
  /** The font file (in ./pdfFonts, without .ttf.gz) for each face the family has. */
  faces: Partial<Record<FaceStyle, string>>;
  /** Names in a font-family list that this family stands for (lower case), the family's own first. */
  aliases: string[];
}

export const PDF_FAMILIES: PdfFamily[] = [
  { name: 'Bravura',
    pdfName: 'CadenzaPDFMusic', faces: { normal: 'Bravura' }, aliases: ['bravura'] },
  { name: 'Petaluma',
    pdfName: 'CadenzaPDFMusicHand', faces: { normal: 'Petaluma' }, aliases: ['petaluma'] },
  { name: 'Academico',
    pdfName: 'CadenzaPDFText', faces: { normal: 'Academico', bold: 'Academico-Bold' }, aliases: ['academico'] },
  { name: 'Petaluma Script',
    pdfName: 'CadenzaPDFTextHand', faces: { normal: 'PetalumaScript' }, aliases: ['petaluma script', 'cursive', 'comic sans ms'] },
  {
    name: 'EB Garamond Variable',
    pdfName: 'CadenzaPDFSerif',
    faces: { normal: 'EBGaramond', bold: 'EBGaramond-Bold', italic: 'EBGaramond-Italic', bolditalic: 'EBGaramond-BoldItalic' },
    aliases: ['eb garamond variable', 'eb garamond', 'iowan old style', 'georgia', 'times new roman', 'times', 'serif'],
  },
  {
    name: 'Instrument Sans Variable',
    pdfName: 'CadenzaPDFSans',
    faces: { normal: 'InstrumentSans', bold: 'InstrumentSans-Bold', italic: 'InstrumentSans-Italic', bolditalic: 'InstrumentSans-BoldItalic' },
    aliases: ['instrument sans variable', 'instrument sans', 'system-ui', '-apple-system', 'segoe ui', 'arial', 'helvetica', 'sans-serif'],
  },
];

/** Text that names no font we have is set in Academico (as VexFlow's default text font). */
export const DEFAULT_FAMILY = 'Academico';

export function familyNamed(name: string): PdfFamily | undefined {
  return PDF_FAMILIES.find((f) => f.name === name);
}

/** The family a PDF (renamed) font name stands for. */
export function familyOfPdfName(pdfName: string): PdfFamily | undefined {
  return PDF_FAMILIES.find((f) => f.pdfName === pdfName);
}

/** Split a CSS font-family list into names (quotes taken off). */
export function parseFamilyList(list: string): string[] {
  return list
    .split(',')
    .map((s) => s.trim().replace(/^['"]|['"]$/g, '').trim())
    .filter(Boolean);
}

/** The families a font-family list asks for, in order, each once. */
export function familiesFor(list: string): PdfFamily[] {
  const out: PdfFamily[] = [];
  for (const name of parseFamilyList(list)) {
    const fam = PDF_FAMILIES.find((f) => f.aliases.includes(name.toLowerCase()));
    if (fam && !out.includes(fam)) out.push(fam);
  }
  return out;
}

// --- Character maps ------------------------------------------------------------------------------

/**
 * The characters a TrueType font has, read from its cmap table (formats 4 and 12, the ones fonts
 * actually use). Pure.
 */
export function readCmap(ttf: Uint8Array): Set<number> {
  const dv = new DataView(ttf.buffer, ttf.byteOffset, ttf.byteLength);
  const tables = dv.getUint16(4);
  let cmap = -1;
  for (let i = 0; i < tables; i++) {
    const rec = 12 + i * 16;
    if (String.fromCharCode(ttf[rec], ttf[rec + 1], ttf[rec + 2], ttf[rec + 3]) === 'cmap') cmap = dv.getUint32(rec + 8);
  }
  const out = new Set<number>();
  if (cmap < 0) return out;
  const subtables = dv.getUint16(cmap + 2);
  for (let i = 0; i < subtables; i++) {
    const platform = dv.getUint16(cmap + 4 + i * 8);
    const offset = cmap + dv.getUint32(cmap + 8 + i * 8);
    // Unicode (0) or Windows Unicode (3); symbol fonts use 3/0 with the same code points.
    if (platform !== 0 && platform !== 3) continue;
    const format = dv.getUint16(offset);
    if (format === 4) {
      const segs = dv.getUint16(offset + 6) / 2;
      const ends = offset + 14;
      const starts = ends + segs * 2 + 2;
      const deltas = starts + segs * 2;
      const ranges = deltas + segs * 2;
      for (let s = 0; s < segs; s++) {
        const end = dv.getUint16(ends + s * 2);
        const start = dv.getUint16(starts + s * 2);
        const delta = dv.getUint16(deltas + s * 2);
        const rangeAt = ranges + s * 2;
        const range = dv.getUint16(rangeAt);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let glyph: number;
          if (range === 0) glyph = (c + delta) & 0xffff;
          else {
            const at = rangeAt + range + (c - start) * 2;
            glyph = at + 2 <= ttf.byteLength ? dv.getUint16(at) : 0;
            if (glyph) glyph = (glyph + delta) & 0xffff;
          }
          if (glyph) out.add(c);
        }
      }
    } else if (format === 12) {
      const groups = dv.getUint32(offset + 12);
      for (let g = 0; g < groups; g++) {
        const at = offset + 16 + g * 12;
        const start = dv.getUint32(at);
        const end = dv.getUint32(at + 4);
        const glyph = dv.getUint32(at + 8);
        for (let c = start; c <= end; c++) if (glyph + (c - start)) out.add(c);
      }
    }
  }
  return out;
}

// --- Loading -------------------------------------------------------------------------------------

/** A font file ready for jsPDF: its bytes as a binary string, and the characters it has. */
export interface LoadedFont {
  file: string;
  bytes: Uint8Array;
  binary: string;
  chars: Set<number>;
}

/** Reads one font file's TrueType bytes. Swapped in tests. */
export type FontReader = (file: string) => Promise<Uint8Array>;

const FILES = import.meta.glob<string>('./pdfFonts/*.ttf.gz', { query: '?url', import: 'default', eager: true });

/** The app's reader: the gzipped file, fetched and unzipped. */
export const readBundledFont: FontReader = async (file) => {
  const url = Object.entries(FILES).find(([path]) => path.endsWith(`/${file}.ttf.gz`))?.[1];
  if (!url) throw new Error(`The font ${file} could not be found.`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`The font ${file} could not be fetched.`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  // A server that sends .gz files with `Content-Encoding: gzip` has the browser unzip them already.
  return bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes;
};

function binaryString(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 0x8000) out += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return out;
}

const cache = new Map<string, Promise<LoadedFont>>();

/** Load font files (each once per visit). */
export function loadFonts(files: string[], read: FontReader = readBundledFont): Promise<LoadedFont[]> {
  return Promise.all(
    files.map((file) => {
      const key = read === readBundledFont ? file : '';
      const hit = key ? cache.get(key) : undefined;
      if (hit) return hit;
      const p = read(file).then((bytes) => ({ file, bytes, binary: binaryString(bytes), chars: readCmap(bytes) }));
      if (key) {
        cache.set(key, p);
        p.catch(() => cache.delete(key));
      }
      return p;
    }),
  );
}

const registered = new Set<string>();

/**
 * Make the renamed fonts known to the browser under their PDF names, so svg2pdf (which measures text
 * with the browser) measures centred and right-aligned text in the font the PDF uses. Skipped where
 * there is no FontFace (tests).
 */
export async function registerForMeasuring(faces: { font: LoadedFont; family: PdfFamily; style: FaceStyle }[]): Promise<void> {
  if (typeof FontFace === 'undefined' || typeof document === 'undefined' || !document.fonts) return;
  await Promise.all(
    faces.map(async ({ font, family, style }) => {
      const key = `${family.pdfName}/${style}`;
      if (registered.has(key)) return;
      registered.add(key);
      try {
        const face = new FontFace(family.pdfName, font.bytes.slice().buffer, {
          weight: style.startsWith('bold') ? '700' : '400',
          style: style.endsWith('italic') ? 'italic' : 'normal',
        });
        document.fonts.add(await face.load());
      } catch {
        registered.delete(key);
      }
    }),
  );
}
