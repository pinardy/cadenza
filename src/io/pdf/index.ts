/**
 * Opening a PDF: reads the vector drawing of a PDF exported by notation software (MuseScore,
 * LilyPond, Dorico, Cadenza, ...) and turns it into MusicXML, then a score. Scans and photos are
 * pictures, not drawings, so they cannot be read here: the error says where to take them.
 *
 * pdf.js (large) is loaded only when a PDF is opened, in a worker (pdfWorker.ts) so that a long PDF does
 * not freeze the page; progress comes back page by page, and the reading can be cancelled.
 */
import { fromMusicXml, type ImportResult } from '../musicxmlImport';
import type { PdfJs } from './extract';
import { pdfToMusicXml, type PdfMusic } from './read';
import type { PdfReply, PdfRequest } from './pdfWorker';

export interface PdfOpenOptions {
  /** Pages read so far, of how many. */
  onProgress?: (done: number, of: number) => void;
  /** Cancels the reading: the promise then rejects with an AbortError. */
  signal?: AbortSignal;
  /** Read at most this many pages (default 60). */
  maxPages?: number;
}

function toScore({ musicXml, warnings }: PdfMusic): ImportResult {
  const result = fromMusicXml(musicXml);
  return { score: result.score, warnings: ['Read from a PDF: check the notes against the original.', ...warnings, ...result.warnings] };
}

/** Turn PDF bytes into a score with the pdf.js given, on this thread (tests). */
export async function fromPdfWith(pdfjs: PdfJs, data: Uint8Array, opts: PdfOpenOptions = {}): Promise<ImportResult> {
  return toScore(await pdfToMusicXml(pdfjs, data, { maxPages: opts.maxPages, onPage: opts.onProgress, signal: opts.signal }));
}

/** Turn PDF bytes into a score (browser): read in a worker. The bytes are handed to it, so `data` is empty afterwards. */
export async function fromPdf(data: Uint8Array, opts: PdfOpenOptions = {}): Promise<ImportResult> {
  opts.signal?.throwIfAborted();
  if (typeof Worker === 'undefined') throw new Error('This browser cannot read PDFs (it has no web workers).');
  const worker = new Worker(new URL('./pdfWorker.ts', import.meta.url), { type: 'module', name: 'pdf' });
  const music = await new Promise<PdfMusic>((resolve, reject) => {
    const stop = () => {
      worker.terminate();
      reject(opts.signal?.reason ?? new DOMException('Cancelled', 'AbortError'));
    };
    opts.signal?.addEventListener('abort', stop, { once: true });
    const end = () => {
      worker.terminate();
      opts.signal?.removeEventListener('abort', stop);
    };
    worker.onmessage = (e: MessageEvent<PdfReply>) => {
      const reply = e.data;
      // pdf.js inside the worker posts messages of its own (no type).
      if (reply?.type === 'progress') opts.onProgress?.(reply.done, reply.of);
      else if (reply?.type === 'done') {
        end();
        resolve(reply);
      } else if (reply?.type === 'error') {
        end();
        reject(new Error(reply.message));
      }
    };
    worker.onerror = (e) => {
      e.preventDefault();
      end();
      reject(new Error(`The PDF reader could not start${e.message ? ` (${e.message})` : ''}.`));
    };
    const request: PdfRequest = { data };
    worker.postMessage(request, [data.buffer as ArrayBuffer]);
  });
  return toScore(music);
}

export function isPdf(bytes: Uint8Array): boolean {
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
}
