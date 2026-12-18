/**
 * Opening a MusicXML file (.musicxml, .xml, .mxl) from the page: read in a worker (musicxmlWorker.ts)
 * so that a long score does not freeze the page, and can be cancelled. Where there are no workers
 * (or one cannot start), it is read here with DOMParser, which gives the same score.
 */
import type { MusicXmlBytes } from './musicxmlFile';
import type { ImportResult } from './musicxmlImport';
import type { MusicXmlReply } from './musicxmlWorker';

/** Turn a MusicXML file's bytes into a score. Aborting `signal` stops the worker (an AbortError). */
export async function fromMusicXmlFile(file: MusicXmlBytes, signal?: AbortSignal): Promise<ImportResult> {
  signal?.throwIfAborted();
  if (typeof Worker === 'undefined') return readHere(file);
  const worker = new Worker(new URL('./musicxmlWorker.ts', import.meta.url), { type: 'module', name: 'musicxml' });
  return new Promise<ImportResult>((resolve, reject) => {
    const stop = () => {
      worker.terminate();
      reject(signal?.reason ?? new DOMException('Cancelled', 'AbortError'));
    };
    signal?.addEventListener('abort', stop, { once: true });
    const end = () => {
      worker.terminate();
      signal?.removeEventListener('abort', stop);
    };
    worker.onmessage = (e: MessageEvent<MusicXmlReply>) => {
      end();
      if (e.data.type === 'done') resolve({ score: e.data.score, warnings: e.data.warnings });
      else reject(new Error(e.data.message));
    };
    worker.onerror = (e) => {
      e.preventDefault();
      end();
      readHere(file).then(resolve, reject);
    };
    // Copied, not transferred: the bytes are kept for the fallback, should the worker not start.
    worker.postMessage(file);
  });
}

async function readHere(file: MusicXmlBytes): Promise<ImportResult> {
  const { musicXmlToScore } = await import('./musicxmlFile');
  return musicXmlToScore(file);
}
