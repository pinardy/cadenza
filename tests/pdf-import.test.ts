import { describe, expect, test } from 'vitest';
import { fromPdfWith } from '../src/io/pdf';
import type { PdfJs } from '../src/io/pdf/extract';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { eventTicks } from '../src/model/durations';
import { midi } from '../src/model/pitch';
import { voicesOf } from '../src/model/voices';
import type { Score } from '../src/model/types';
import museScore from './fixtures/ms-piano.pdf?inline';
import lilyPond from './fixtures/ly-piano.pdf?inline';
import source from './fixtures/piano.musicxml?raw';

async function pdfjs(): Promise<PdfJs> {
  // jsdom has no web streams; pdf.js needs them.
  (globalThis as { ReadableStream?: unknown }).ReadableStream ??= (await import('node:stream/web' as string)).ReadableStream;
  return import('pdfjs-dist/legacy/build/pdf.mjs' as string);
}
const bytes = (dataUrl: string) => Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
/** Every bar as pitches and lengths. */
const music = (s: Score) => s.parts.map((p) => p.measures.map((m) => voicesOf(m).map((v) => v.events.map((e) => `${e.pitches.map((x) => midi(x)).join('+') || 'r'}:${eventTicks(e, 0)}`).join(' '))));

describe('PDF import', () => {
  const want = music(fromMusicXml(source).score);
  test.each([
    ['MuseScore (SMuFL font)', museScore],
    ['LilyPond (Emmentaler font)', lilyPond],
  ])('reads a grand staff exported by %s', async (_, pdf) => {
    const { score } = await fromPdfWith(await pdfjs(), bytes(pdf));
    expect(score.title).toBe('Piano Test');
    expect(music(score)).toEqual(want);
  }, 30_000);

  test('says a PDF without drawn music is a scan', async () => {
    const empty = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
    await expect(fromPdfWith(await pdfjs(), new TextEncoder().encode(empty))).rejects.toThrow(/scan.*Audiveris/);
  });
});
