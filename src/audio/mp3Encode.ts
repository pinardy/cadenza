/**
 * Export: MP3 encoding off the main thread. The rendered audio goes to a worker (src/audio/mp3Worker.ts)
 * with its buffers transferred, not copied; progress comes back as it encodes, and the job can be
 * cancelled. Where workers are not available (tests), it encodes here instead.
 */
import { encodeMp3, loadMp3Encoder, MP3_PACKAGE } from './encodeAudio';
import type { Mp3Reply, Mp3Request } from './mp3Worker';

export interface Mp3Job {
  /** The MP3 file; rejects with an Mp3Cancelled error after cancel(). */
  result: Promise<Uint8Array>;
  cancel(): void;
}

/** What a cancelled MP3 job rejects with. */
export class Mp3Cancelled extends Error {
  constructor() {
    super('MP3 export cancelled.');
    this.name = 'Mp3Cancelled';
  }
}

/**
 * Encode rendered audio as MP3 in a worker. The channels' buffers are handed to the worker, so they
 * are empty here afterwards.
 */
export function encodeMp3InWorker(channels: Float32Array[], sampleRate: number, kbps: number, onProgress?: (fraction: number) => void): Mp3Job {
  if (typeof Worker === 'undefined') return encodeHere(channels, sampleRate, kbps, onProgress);
  const worker = new Worker(new URL('./mp3Worker.ts', import.meta.url), { type: 'module', name: 'mp3' });
  let reject: (err: Error) => void = () => undefined;
  const result = new Promise<Uint8Array>((resolve, fail) => {
    reject = fail;
    worker.onmessage = (e: MessageEvent<Mp3Reply>) => {
      const reply = e.data;
      if (reply.type === 'progress') onProgress?.(reply.fraction);
      else {
        worker.terminate();
        if (reply.type === 'done') resolve(reply.data);
        else fail(new Error(reply.message));
      }
    };
    worker.onerror = (e) => {
      e.preventDefault();
      worker.terminate();
      fail(new Error(`The MP3 encoder could not start${e.message ? ` (${e.message})` : ''}.`));
    };
  });
  const request: Mp3Request = { channels, sampleRate, kbps };
  // Each buffer once (channels may share one).
  const buffers = [...new Set(channels.map((c) => c.buffer))].filter((b): b is ArrayBuffer => b instanceof ArrayBuffer);
  try {
    worker.postMessage(request, buffers);
  } catch {
    // A buffer that cannot be handed over is copied instead.
    worker.postMessage(request);
  }
  return {
    result,
    cancel() {
      worker.terminate();
      reject(new Mp3Cancelled());
    },
  };
}

/** The fallback: encode on this thread (the page waits). */
function encodeHere(channels: Float32Array[], sampleRate: number, kbps: number, onProgress?: (fraction: number) => void): Mp3Job {
  let cancelled = false;
  const result = loadMp3Encoder().then((Encoder) => {
    if (cancelled) throw new Mp3Cancelled();
    if (!Encoder) throw new Error(`MP3 export needs the ${MP3_PACKAGE} package, which this copy of the app does not include. Choose WAV or WebM instead.`);
    return encodeMp3(channels, sampleRate, kbps, Encoder, onProgress);
  });
  return {
    result,
    cancel() {
      cancelled = true;
    },
  };
}
