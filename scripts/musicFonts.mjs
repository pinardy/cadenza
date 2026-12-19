/**
 * Bundle size: VexFlow ships its fonts (Bravura, Academico, Petaluma...) as WOFF2 data URIs inside
 * JS modules. Bundled that way they are base64 in JS chunks: a third bigger than the font, parsed as
 * script, and fetched before the first paint. Here they are written out as the font files they are
 * (the bytes unchanged, so still the original fonts under their own names and the SIL Open Font
 * License), and the app loads them by URL (src/render/musicFontFiles.ts): the browser fetches them
 * alongside the script, and the service worker precaches them.
 *
 * `musicFontDir()` writes the files to a cache folder under node_modules and returns it (vite.config.ts
 * aliases it as `vexflow-font-files`), so nothing is committed and a VexFlow update is picked up.
 * `musicFontsPlugin()` adds the preload links for the fonts needed before the first paint, and copies
 * the fonts' licences into the build.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const SOURCE = join(ROOT, 'node_modules', 'vexflow', 'build', 'esm', 'src', 'fonts');
const CACHE = join(ROOT, 'node_modules', '.cache', 'cadenza-music-fonts');
const LICENCES = join(ROOT, 'src', 'render', 'pdfFonts');

/** VexFlow's font module (without .js) for each font file the app uses (without .woff2). */
export const MUSIC_FONTS = {
  Bravura: 'bravura',
  Academico: 'academico',
  AcademicoBold: 'academicobold',
  Petaluma: 'petaluma',
  PetalumaScript: 'petalumascript',
};

/** The fonts every score and the keypad need: fetched alongside the script, before the first paint. */
export const START_FONTS = ['Bravura', 'Academico', 'AcademicoBold'];

/** The WOFF2 bytes in one of VexFlow's font modules. */
export function fontBytes(code) {
  const m = /data:font\/woff2;(?:charset=[\w-]+;)?base64,([A-Za-z0-9+/=]+)/.exec(code);
  if (!m) throw new Error('musicFonts: no WOFF2 data URI in the VexFlow font module.');
  const bytes = Buffer.from(m[1], 'base64');
  if (bytes.subarray(0, 4).toString('latin1') !== 'wOF2') throw new Error('musicFonts: the VexFlow font is not WOFF2.');
  return bytes;
}

/** Write the font files (only those that changed) and return their folder. */
export function musicFontDir() {
  mkdirSync(CACHE, { recursive: true });
  for (const [file, module] of Object.entries(MUSIC_FONTS)) {
    const bytes = fontBytes(readFileSync(join(SOURCE, `${module}.js`), 'utf8'));
    const out = join(CACHE, `${file}.woff2`);
    let same = false;
    try {
      same = readFileSync(out).equals(bytes);
    } catch {
      // Not written yet.
    }
    if (!same) writeFileSync(out, bytes);
  }
  return CACHE;
}

/** The preload links for the start fonts among the build's files. */
export function preloadTags(fileNames) {
  return START_FONTS.flatMap((font) => {
    const file = fileNames.find((f) => new RegExp(`(^|/)${font}-[\\w-]+\\.woff2$`).test(f));
    // `crossorigin`: fonts are always fetched that way, and a preload fetched otherwise is not reused.
    return file ? [{ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', crossorigin: true, href: `./${file}` }, injectTo: 'head' }] : [];
  });
}

/** The Vite plugin (build only: the dev server needs neither). */
export function musicFontsPlugin() {
  return {
    name: 'cadenza-music-fonts',
    apply: 'build',
    generateBundle() {
      for (const file of readdirSync(LICENCES)) {
        if (/^OFL-.*\.txt$/.test(file)) this.emitFile({ type: 'asset', fileName: `licenses/${file}`, source: readFileSync(join(LICENCES, file)) });
      }
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        return preloadTags(Object.keys(ctx.bundle ?? {}));
      },
    },
  };
}
