/**
 * Opening a PDF, the heavy part: read the pages with pdf.js, recognise the music on them as MusicXML,
 * and turn that into a score. No DOM here (the XML is read by src/io/xml.ts), so it all runs in the PDF
 * worker (see pdfWorker.ts) as well as in tests.
 */
import { fromMusicXml, type ImportResult } from '../musicxmlImport';
import { readPdf, type PdfJs, type ReadOptions } from './extract';
import { recognise } from './recognise';
import { parseXml } from '../xml';

const OMR_HINT =
  'Scanned or photographed music needs an OMR program to read it first: try Audiveris (free), MuseScore\u2019s PDF import, PlayScore or SmartScore, save the result as MusicXML and open that here.';

/** The longest PDF read: pages past this are left out, with a warning. */
export const MAX_PAGES = 60;

export interface PdfMusic {
  musicXml: string;
  warnings: string[];
}

/** Turn PDF bytes into MusicXML with the pdf.js given. Rejects with an AbortError when cancelled. */
export async function pdfToMusicXml(pdfjs: PdfJs, data: Uint8Array, opts: ReadOptions = {}): Promise<PdfMusic> {
  let read;
  try {
    read = await readPdf(pdfjs, data, { maxPages: MAX_PAGES, ...opts });
  } catch (err) {
    if (opts.signal?.aborted) throw err;
    throw new Error('This PDF could not be read (it may be damaged or password-protected).', { cause: err });
  }
  const { pages, total } = read;
  const r = recognise(pages);
  if (!r.found.staves) {
    const drawn = pages.some((p) => p.glyphs.length > 20 || p.lines.length > 20);
    throw new Error(drawn ? `No music staves were found in this PDF. ${OMR_HINT}` : `This PDF looks like a scan (it holds pictures, not music notation). ${OMR_HINT}`);
  }
  if (!r.found.musicGlyphs) {
    throw new Error(`This PDF has staves but its music font is not one Cadenza knows (SMuFL fonts such as Bravura, and LilyPond\u2019s Emmentaler, are). ${OMR_HINT}`);
  }
  const warnings = [...r.warnings];
  if (total > pages.length) warnings.unshift(`This PDF has ${total} pages; only the first ${pages.length} were read.`);
  return { musicXml: r.musicXml, warnings };
}

/** Turn PDF bytes into a score with the pdf.js given, on this thread (the PDF worker, and tests). */
export async function pdfToScore(pdfjs: PdfJs, data: Uint8Array, opts: ReadOptions = {}): Promise<ImportResult> {
  const { musicXml, warnings } = await pdfToMusicXml(pdfjs, data, opts);
  const result = fromMusicXml(musicXml, parseXml);
  return { score: result.score, warnings: ['Read from a PDF: check the notes against the original.', ...warnings, ...result.warnings] };
}
