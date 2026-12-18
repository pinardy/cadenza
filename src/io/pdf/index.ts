/**
 * Opening a PDF: reads the vector drawing of a PDF exported by notation software (MuseScore,
 * LilyPond, Dorico, Cadenza, ...) and turns it into MusicXML, then a score. Scans and photos are
 * pictures, not drawings, so they cannot be read here: the error says where to take them.
 *
 * pdf.js (large) is loaded only when a PDF is opened.
 */
import { fromMusicXml, type ImportResult } from '../musicxmlImport';
import { readPdf, type PdfJs } from './extract';
import { recognise } from './recognise';

const OMR_HINT =
  'Scanned or photographed music needs an OMR program to read it first: try Audiveris (free), MuseScore\u2019s PDF import, PlayScore or SmartScore, save the result as MusicXML and open that here.';

/** Turn PDF bytes into a score with the pdf.js given (the browser build or, in tests, the Node one). */
export async function fromPdfWith(pdfjs: PdfJs, data: Uint8Array): Promise<ImportResult> {
  let pages;
  try {
    pages = await readPdf(pdfjs, data);
  } catch {
    throw new Error('This PDF could not be read (it may be damaged or password-protected).');
  }
  const r = recognise(pages);
  if (!r.found.staves) {
    const drawn = pages.some((p) => p.glyphs.length > 20 || p.lines.length > 20);
    throw new Error(drawn ? `No music staves were found in this PDF. ${OMR_HINT}` : `This PDF looks like a scan (it holds pictures, not music notation). ${OMR_HINT}`);
  }
  if (!r.found.musicGlyphs) {
    throw new Error(`This PDF has staves but its music font is not one Cadenza knows (SMuFL fonts such as Bravura, and LilyPond\u2019s Emmentaler, are). ${OMR_HINT}`);
  }
  const result = fromMusicXml(r.musicXml);
  return {
    score: result.score,
    warnings: ['Read from a PDF: check the notes against the original.', ...r.warnings, ...result.warnings],
  };
}

/** Turn PDF bytes into a score (browser). */
export async function fromPdf(data: Uint8Array): Promise<ImportResult> {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return fromPdfWith(pdfjs as unknown as PdfJs, data);
}

export function isPdf(bytes: Uint8Array): boolean {
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
}
