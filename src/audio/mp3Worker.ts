/**
 * Export: MP3 encoding in a worker, so a long score does not freeze the page. lamejs loads here, as
 * its own unmodified file (see encodeAudio.ts). Started by src/audio/mp3Encode.ts.
 */
import { encodeMp3, loadMp3Encoder, MP3_PACKAGE } from './encodeAudio';

/** Sent to the worker: the rendered audio (its buffers transferred, not copied). */
export interface Mp3Request {
  channels: Float32Array[];
  sampleRate: number;
  kbps: number;
}

/** Sent back: progress (0…1), the MP3 file (its buffer transferred), or why it failed. */
export type Mp3Reply = { type: 'progress'; fraction: number } | { type: 'done'; data: Uint8Array } | { type: 'error'; message: string };

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<Mp3Request>) => void) | null;
  postMessage(message: Mp3Reply, transfer?: Transferable[]): void;
};

scope.onmessage = async (e) => {
  const { channels, sampleRate, kbps } = e.data;
  try {
    const Encoder = await loadMp3Encoder();
    if (!Encoder) throw new Error(`MP3 export needs the ${MP3_PACKAGE} package, which this copy of the app does not include. Choose WAV or WebM instead.`);
    let shown = -1;
    const data = encodeMp3(channels, sampleRate, kbps, Encoder, (fraction) => {
      // Whole percents are plenty for the notice.
      const pct = Math.floor(fraction * 100);
      if (pct === shown) return;
      shown = pct;
      scope.postMessage({ type: 'progress', fraction });
    });
    scope.postMessage({ type: 'done', data }, [data.buffer as ArrayBuffer]);
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : 'The MP3 file could not be made.' });
  }
};
