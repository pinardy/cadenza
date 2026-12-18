/**
 * Opening a PDF in a worker, so a long one does not freeze the page: pdf.js reads the pages and the
 * music is recognised here, page by page with progress; the page then turns the MusicXML into a
 * score. Started by fromPdf (index.ts); cancelled by ending the worker.
 *
 * pdf.js normally starts a worker of its own. This is already one, so its worker code is loaded here
 * and runs on this thread (pdf.worker sets globalThis.pdfjsWorker, which pdf.js then uses).
 */
import 'pdfjs-dist/build/pdf.worker.mjs';
import * as pdfjs from 'pdfjs-dist';
import type { PdfJs } from './extract';
import { pdfToMusicXml } from './read';

/** Sent to the worker: the PDF's bytes (transferred). */
export interface PdfRequest {
  data: Uint8Array;
}

/** Sent back: pages read so far, the MusicXML and warnings, or why it failed. */
export type PdfReply = { type: 'progress'; done: number; of: number } | { type: 'done'; musicXml: string; warnings: string[] } | { type: 'error'; message: string };

const scope = self as unknown as {
  addEventListener(type: 'message', listener: (e: MessageEvent<PdfRequest>) => void): void;
  postMessage(message: PdfReply): void;
};

scope.addEventListener('message', async (e) => {
  // pdf.js talks to itself over this worker's messages too; those are not requests.
  if (!(e.data?.data instanceof Uint8Array)) return;
  try {
    const { musicXml, warnings } = await pdfToMusicXml(pdfjs as unknown as PdfJs, e.data.data, { onPage: (done, of) => scope.postMessage({ type: 'progress', done, of }) });
    scope.postMessage({ type: 'done', musicXml, warnings });
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : 'This PDF could not be read.' });
  }
});
