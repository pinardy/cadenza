/**
 * The fonts of the Classic and Modern house styles: Bravura for the music, Academico for text in the
 * score. They are font files of the app's own (see musicFontFiles.ts), preloaded by index.html and
 * precached, so they work offline (the Jazz style's fonts load the first time a score asks for
 * them: see house.ts). This is what the package's 'vexflow/bravura' entry does, without that entry's
 * import of every VexFlow class (see vexflow.ts) or its fonts embedded in the script.
 */
import { cssFont, START_FONTS, type MusicFontFile } from './musicFontFiles';
import { Font, VexFlow } from './vexflow';

/** Register font files with the document and fetch them. Rejects if one cannot be loaded. */
export function loadFontFiles(files: MusicFontFile[]): Promise<unknown> {
  return Promise.all(files.map((f) => Font.load(f.family, f.url, { display: f.display, ...(f.weight ? { weight: f.weight } : {}) })));
}

const started = loadFontFiles(START_FONTS).catch(() => undefined);
VexFlow.setFonts('Bravura', 'Academico');

/**
 * Notation is measured with the music font, and text with Academico (bold for tempo marks and the
 * like), so wait for them before the first draw; not for ever, if a font cannot be fetched.
 */
export async function startFontsReady(timeoutMs = 3000): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const wanted = [started, ...[...START_FONTS.map(cssFont), 'italic 12px Academico'].map((f) => document.fonts.load(f))];
  const timeout = new Promise((resolve) => window.setTimeout(resolve, timeoutMs));
  await Promise.race([Promise.allSettled(wanted), timeout]);
}
