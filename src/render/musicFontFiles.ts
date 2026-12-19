/**
 * The music fonts' files: VexFlow's own WOFF2 fonts, written out of its JS modules when the app is
 * built (scripts/musicFonts.mjs) and fetched by URL, so the browser streams and caches them as fonts
 * and the script stays small. The service worker precaches them, so they work offline.
 */
import academicoUrl from 'vexflow-font-files/Academico.woff2?url';
import academicoBoldUrl from 'vexflow-font-files/AcademicoBold.woff2?url';
import bravuraUrl from 'vexflow-font-files/Bravura.woff2?url';
import petalumaUrl from 'vexflow-font-files/Petaluma.woff2?url';
import petalumaScriptUrl from 'vexflow-font-files/PetalumaScript.woff2?url';

export interface MusicFontFile {
  family: string;
  url: string;
  weight?: 'bold';
  /** `block`: a music font, whose glyphs mean nothing in another font. `swap`: text. */
  display: 'block' | 'swap';
}

/** Bravura and Academico: every house style and the keypad use them, so they load before the first paint. */
export const START_FONTS: MusicFontFile[] = [
  { family: 'Bravura', url: bravuraUrl, display: 'block' },
  { family: 'Academico', url: academicoUrl, display: 'swap' },
  { family: 'Academico', url: academicoBoldUrl, weight: 'bold', display: 'swap' },
];

/** The Jazz house style's fonts, fetched the first time a score asks for them. */
export const JAZZ_FONTS: MusicFontFile[] = [
  { family: 'Petaluma', url: petalumaUrl, display: 'block' },
  { family: 'Petaluma Script', url: petalumaScriptUrl, display: 'swap' },
];

/** What `document.fonts.load` takes to wait for a font. */
export function cssFont(f: MusicFontFile): string {
  return `${f.weight ?? ''} ${f.display === 'block' ? 30 : 12}px '${f.family}'`.trim();
}
