/**
 * Export: the fonts a saved SVG needs, embedded in it as @font-face data URIs so it looks the same in
 * any app or browser that opens it (and when drawn to a PNG, where page fonts are not available).
 *
 * The fonts are fetched from the app's own woff2 files when exporting (they are precached, so this
 * works offline): the music fonts of the score's house style (musicFontFiles.ts), and EB Garamond
 * for page titles.
 */
import garamondUrl from '@fontsource-variable/eb-garamond/files/eb-garamond-latin-wght-normal.woff2?url';
import garamondItalicUrl from '@fontsource-variable/eb-garamond/files/eb-garamond-latin-wght-italic.woff2?url';
import { type EmbeddedFont } from './exportSvg';
import { JAZZ_FONTS, START_FONTS, type MusicFontFile } from './musicFontFiles';

let garamond: Promise<EmbeddedFont[]> | null = null;

async function dataUri(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error('The font could not be fetched.');
  const bytes = new Uint8Array(await res.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:font/woff2;base64,${btoa(bin)}`;
}

const music = new Map<string, Promise<string>>();

/** A music font as a data URI (fetched once per visit; a failed fetch is tried again next time). */
function musicFont(f: MusicFontFile): Promise<EmbeddedFont> {
  let src = music.get(f.url);
  if (!src) {
    src = dataUri(f.url);
    music.set(f.url, src);
    src.catch(() => music.delete(f.url));
  }
  return src.then((uri) => ({ family: f.family, src: uri, ...(f.weight ? { weight: f.weight } : {}) }));
}

/** Every font engraved pages may use (the Jazz style's too when `jazz`). EB Garamond is left out if it cannot be read. */
export async function exportFonts(jazz = false): Promise<EmbeddedFont[]> {
  garamond ??= Promise.all([
    dataUri(garamondUrl).then((src): EmbeddedFont => ({ family: 'EB Garamond Variable', src, weight: '400 800' })),
    dataUri(garamondItalicUrl).then((src): EmbeddedFont => ({ family: 'EB Garamond Variable', src, style: 'italic', weight: '400 800' })),
  ]).catch(() => []);
  const fonts = await Promise.all([...START_FONTS, ...(jazz ? JAZZ_FONTS : [])].map(musicFont));
  return [...fonts, ...(await garamond)];
}
