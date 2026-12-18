/**
 * Opening a PDF: reads the vector drawing of a PDF exported by notation software (MuseScore,
 * LilyPond, Dorico, Cadenza, ...) and turns it into MusicXML, then a score. Scans and photos are
 * pictures, not drawings, so they cannot be read here: the error says where to take them.
 *
 * pdf.js (large) is loaded only when a PDF is opened, in a worker (pdfWorker.ts) that does all the
 * work, the MusicXML to score step included, so that a long PDF does not freeze the page; progress
 * comes back page by page, and the reading can be cancelled. Tests read on their own thread with
 * pdfToScore (read.ts).
 */
import type { ImportResult } from '../musicxmlImport';
import type { PdfReply, PdfRequest } from './pdfWorker';

export interface PdfOpenOptions {
  /** Pages read so far, of how many. */
  onProgress?: (done: number, of: number) => void;
  /** Cancels the reading: the promise then rejects with an AbortError. */
  signal?: AbortSignal;
}

/** Turn PDF bytes into a score (browser): read in a worker. The bytes are handed to it, so `data` is empty afterwards. */
export async function fromPdf(data: Uint8Array, opts: PdfOpenOptions = {}): Promise<ImportResult> {
  opts.signal?.throwIfAborted();
  if (typeof Worker === 'undefined') throw new Error('This browser cannot read PDFs (it has no web workers).');
  const worker = new Worker(new URL('./pdfWorker.ts', import.meta.url), { type: 'module', name: 'pdf' });
  return new Promise<ImportResult>((resolve, reject) => {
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
        resolve({ score: reply.score, warnings: reply.warnings });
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
}

export function isPdf(bytes: Uint8Array): boolean {
  return bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46; // %PDF
}
