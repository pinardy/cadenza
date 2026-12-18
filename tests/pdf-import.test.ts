import { describe, expect, test } from 'vitest';
import { pdfToScore } from '../src/io/pdf/read';
import type { PdfJs } from '../src/io/pdf/extract';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { eventTicks } from '../src/model/durations';
import { midi } from '../src/model/pitch';
import { voicesOf } from '../src/model/voices';
import type { Score } from '../src/model/types';
import museScore from './fixtures/ms-piano.pdf?inline';
import lilyPond from './fixtures/ly-piano.pdf?inline';
import source from './fixtures/piano.musicxml?raw';
// Three pages, two parts: repeats, 1st and 2nd endings, segno, coda and jumps, hairpins, grace notes.
import museScoreDuet from './fixtures/ms-duet.pdf?inline';
import lilyPondDuet from './fixtures/ly-duet.pdf?inline';
import duetSource from './fixtures/duet.musicxml?raw';
// MuseScore 3 with multi-bar rests and "hide empty staves" on: tempo with a metronome mark, expression
// text, rehearsal marks, a four-bar rest, and systems of two staves and of one.
import museScoreTexts from './fixtures/ms-texts.pdf?inline';
import textsSource from './fixtures/texts.musicxml?raw';

async function pdfjs(): Promise<PdfJs> {
  // jsdom has no web streams; pdf.js needs them.
  (globalThis as { ReadableStream?: unknown }).ReadableStream ??= (await import('node:stream/web' as string)).ReadableStream;
  return import('pdfjs-dist/legacy/build/pdf.mjs' as string);
}
const bytes = (dataUrl: string) => Uint8Array.from(atob(dataUrl.split(',')[1]), (c) => c.charCodeAt(0));
/** Every bar as pitches and lengths. */
const music = (s: Score) => s.parts.map((p) => p.measures.map((m) => voicesOf(m).map((v) => v.events.map((e) => `${e.pitches.map((x) => midi(x)).join('+') || 'r'}:${eventTicks(e, 0)}`).join(' '))));
/** The bar structure, and the grace notes, hairpins and dynamics on each note. */
const marks = (s: Score) => [
  s.bars.map((b) => [b.repeatStart, b.repeatEnd, b.ending?.numbers, b.markers ?? b.marker, b.barline]),
  s.parts.map((p) => p.measures.map((m) => m.events.map((e) => [e.graces?.map((g) => `${g.pitches.map(midi)}${g.slash ? '/' : ''}`), e.hairpinStart, e.hairpinEnd, e.dynamic]))),
];

/** The score's tempo, its rehearsal marks by bar, and each part's tempo (T) and expression (E) text by bar. */
const texts = (s: Score) => [
  s.tempo,
  s.bars.flatMap((b, m) => (b.rehearsal === undefined ? [] : [`${m}:${b.rehearsal}`])),
  s.parts.map((p) => p.measures.flatMap((m, i) => m.events.flatMap((e) => [e.tempoText ? `${i} T ${e.tempoText}` : '', e.exprText ? `${i} E ${e.exprText}` : ''].filter(Boolean)))),
];

describe('PDF import', () => {
  const want = music(fromMusicXml(source).score);
  test.each([
    ['MuseScore (SMuFL font)', museScore],
    ['LilyPond (Emmentaler font)', lilyPond],
  ])('reads a grand staff exported by %s', async (_, pdf) => {
    const { score } = await pdfToScore(await pdfjs(), bytes(pdf));
    expect(score.title).toBe('Piano Test');
    expect(music(score)).toEqual(want);
  }, 30_000);

  const duet = fromMusicXml(duetSource).score;
  test.each([
    ['MuseScore', museScoreDuet],
    ['LilyPond', lilyPondDuet],
  ])('reads repeats, endings, jumps, hairpins and grace notes over three pages (%s)', async (_, pdf) => {
    const { score, warnings } = await pdfToScore(await pdfjs(), bytes(pdf));
    expect(score.parts.map((p) => p.name)).toEqual(['Flute', 'Violoncello']);
    expect(music(score)).toEqual(music(duet));
    expect(marks(score)).toEqual(marks(duet));
    expect(texts(score)).toEqual(texts(duet));
    expect(warnings).toHaveLength(1);
  }, 30_000);

  test('reads tempo and expression text, rehearsal marks, multi-bar rests and systems that hide empty staves', async () => {
    const { score, warnings } = await pdfToScore(await pdfjs(), bytes(museScoreTexts));
    const want = fromMusicXml(textsSource).score;
    expect(texts(want)).toEqual([120, ['4:', '12:'], [['0 T Allegro ♩ = 120', '0 E dolce', '14 T rit.', '15 T a tempo'], ['4 E espress.'], ['12 E cantabile']]]);
    expect(texts(score)).toEqual(texts(want));
    expect(score.parts.map((p) => p.name)).toEqual(['Flute', 'Oboe', 'Violoncello']);
    expect(music(score)).toEqual(music(want));
    expect(warnings).toHaveLength(1);
  }, 30_000);

  test('says when it stops at the page limit, and can be cancelled', async () => {
    const { warnings } = await pdfToScore(await pdfjs(), bytes(museScoreDuet), { maxPages: 2 });
    expect(warnings).toContain('This PDF has 3 pages; only the first 2 were read.');
    const abort = new AbortController();
    const pages: number[] = [];
    const read = pdfToScore(await pdfjs(), bytes(museScoreDuet), { signal: abort.signal, onPage: (done) => (pages.push(done), abort.abort()) });
    await expect(read).rejects.toThrow(/abort/i);
    expect(pages).toEqual([1]);
  }, 30_000);

  test('says a PDF without drawn music is a scan', async () => {
    const empty = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF';
    await expect(pdfToScore(await pdfjs(), new TextEncoder().encode(empty))).rejects.toThrow(/scan.*Audiveris/);
  });
});
