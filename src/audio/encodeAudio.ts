/**
 * Export: audio formats other than WAV.
 *
 * - MP3 uses the pure-JS LAME port `@breezystack/lamejs` when it is installed. It is optional: the
 *   module is found with import.meta.glob, so the app builds without it and MP3 shows as unavailable.
 *   Install it (`npm install @breezystack/lamejs`) and MP3 export works with no other change.
 *   The encoding itself runs in a worker (src/audio/mp3Worker.ts, started by src/audio/mp3Encode.ts),
 *   which loads lamejs there, so the page stays responsive.
 * - WebM (Opus) uses the browser's MediaRecorder, which records in real time: it takes as long as the
 *   music. Browsers do not record MP3 (audio/mpeg) this way.
 */

/** The part of lamejs's Mp3Encoder used here. */
export interface Mp3EncoderLike {
  encodeBuffer(left: Int16Array, right?: Int16Array): ArrayLike<number> & { buffer: ArrayBufferLike; byteOffset: number; length: number };
  flush(): ArrayLike<number> & { buffer: ArrayBufferLike; byteOffset: number; length: number };
}
export type Mp3EncoderCtor = new (channels: number, sampleRate: number, kbps: number) => Mp3EncoderLike;

export const MP3_PACKAGE = '@breezystack/lamejs';
export const MP3_BITRATES = [128, 192, 256, 320] as const;
export const OPUS_BITRATES = [96, 128, 192] as const;

const LAME = import.meta.glob<Record<string, unknown>>('/node_modules/@breezystack/lamejs/dist/lamejs.js');

/** Whether the MP3 encoder package is in this build (without loading it). */
export function hasMp3Encoder(): boolean {
  return Object.keys(LAME).length > 0;
}

/** The MP3 encoder, or null when the package is not installed. */
export async function loadMp3Encoder(): Promise<Mp3EncoderCtor | null> {
  const load = Object.values(LAME)[0];
  if (!load) return null;
  try {
    const mod = await load();
    const ctor = (mod.Mp3Encoder ?? (mod.default as Record<string, unknown> | undefined)?.Mp3Encoder) as Mp3EncoderCtor | undefined;
    return ctor ?? null;
  } catch {
    return null;
  }
}

/** Float samples (-1…1) to 16-bit integers. */
export function toInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, Number.isNaN(samples[i]) ? 0 : samples[i]));
    out[i] = v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff);
  }
  return out;
}

/** Samples handed to LAME at a time (a multiple of its 1152-sample frame). */
const MP3_BLOCK = 1152 * 10;

/**
 * Encode audio as MP3 with the given encoder (injected so it can be tested without lamejs). Mono or
 * stereo. `onProgress` hears the fraction done after each block.
 */
export function encodeMp3(channels: Float32Array[], sampleRate: number, kbps: number, Encoder: Mp3EncoderCtor, onProgress?: (fraction: number) => void): Uint8Array {
  const stereo = channels.length > 1;
  const left = toInt16(channels[0] ?? new Float32Array(0));
  const right = stereo ? toInt16(channels[1]) : undefined;
  const encoder = new Encoder(stereo ? 2 : 1, sampleRate, kbps);
  const chunks: Uint8Array[] = [];
  const keep = (data: { buffer: ArrayBufferLike; byteOffset: number; length: number }) => {
    if (data.length) chunks.push(new Uint8Array(data.buffer, data.byteOffset, data.length).slice());
  };
  for (let i = 0; i < left.length; i += MP3_BLOCK) {
    keep(encoder.encodeBuffer(left.subarray(i, i + MP3_BLOCK), right?.subarray(i, i + MP3_BLOCK)));
    onProgress?.(Math.min(1, (i + MP3_BLOCK) / left.length));
  }
  keep(encoder.flush());
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The MediaRecorder type for WebM with Opus, or null when this browser cannot record it. */
export function opusMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const type of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']) {
    if (MediaRecorder.isTypeSupported(type)) return type;
  }
  return null;
}

/** Record rendered audio to WebM (Opus) by playing it, silently, into a MediaRecorder. Takes as long as the audio. */
export async function recordOpus(channels: Float32Array[], sampleRate: number, kbps: number, onProgress?: (fraction: number) => void, signal?: AbortSignal): Promise<Blob> {
  const mime = opusMime();
  if (!mime) throw new Error('This browser cannot record WebM audio. Choose WAV instead.');
  const ctx = new AudioContext({ sampleRate });
  try {
    const buffer = ctx.createBuffer(channels.length, channels[0]?.length ?? 0, sampleRate);
    channels.forEach((c, i) => buffer.copyToChannel(c as Float32Array<ArrayBuffer>, i));
    const dest = ctx.createMediaStreamDestination();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(dest);
    const recorder = new MediaRecorder(dest.stream, { mimeType: mime, audioBitsPerSecond: kbps * 1000 });
    const parts: Blob[] = [];
    recorder.ondataavailable = (e) => {
      if (e.data.size) parts.push(e.data);
    };
    const done = new Promise<void>((resolve) => (recorder.onstop = () => resolve()));
    await ctx.resume();
    recorder.start(1000);
    const started = ctx.currentTime;
    const timer = window.setInterval(() => onProgress?.(Math.min(1, (ctx.currentTime - started) / buffer.duration)), 500);
    source.onended = () => {
      window.clearInterval(timer);
      recorder.stop();
    };
    // Cancel: stop the recording where it is (onended then stops the recorder) and drop it.
    const cancel = () => source.stop();
    signal?.addEventListener('abort', cancel, { once: true });
    source.start();
    await done;
    signal?.removeEventListener('abort', cancel);
    if (signal?.aborted) throw new DOMException('Audio export cancelled.', 'AbortError');
    return new Blob(parts, { type: mime.split(';')[0] });
  } finally {
    void ctx.close();
  }
}
