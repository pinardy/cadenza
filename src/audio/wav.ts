/** Audio as 16-bit PCM WAV files. Pure: no Web Audio needed. */

const HEADER = 44;

/** The start of a WAV file of this many frames; the samples (wavSamples) follow it. */
export function wavHeader(frames: number, count: number, sampleRate: number): Uint8Array<ArrayBuffer> {
  const dataBytes = frames * count * 2;
  const out = new Uint8Array(HEADER);
  const view = new DataView(out.buffer);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i);
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true); // fmt chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, count, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * count * 2, true); // bytes per second
  view.setUint16(32, count * 2, true); // bytes per frame
  view.setUint16(34, 16, true); // bits per sample
  text(36, 'data');
  view.setUint32(40, dataBytes, true);
  return out;
}

/** Frames `from` up to `to` as 16-bit samples, the channels taking turns; into `out` at `at` when given. */
export function wavSamples(channels: Float32Array[], from: number, to: number, out = new Uint8Array((to - from) * Math.max(1, channels.length) * 2), at = 0): Uint8Array {
  const count = Math.max(1, channels.length);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  for (let i = from; i < to; i++) {
    for (let ch = 0; ch < count; ch++) {
      const x = channels[ch]?.[i] ?? 0;
      const v = Math.max(-1, Math.min(1, Number.isNaN(x) ? 0 : x));
      view.setInt16(at, v < 0 ? Math.round(v * 0x8000) : Math.round(v * 0x7fff), true);
      at += 2;
    }
  }
  return out;
}

/** A whole WAV file. */
export function encodeWav(channels: Float32Array[], sampleRate: number): Uint8Array {
  const count = Math.max(1, channels.length);
  const frames = channels.length ? Math.min(...channels.map((c) => c.length)) : 0;
  const out = new Uint8Array(HEADER + frames * count * 2);
  out.set(wavHeader(frames, count, sampleRate));
  return wavSamples(channels, 0, frames, out, HEADER);
}

/** Scale audio so its loudest sample sits at `ceiling`. */
export function normalise(channels: Float32Array[], ceiling = 0.89): void {
  let peak = 0;
  for (const c of channels) for (let i = 0; i < c.length; i++) peak = Math.max(peak, Math.abs(c[i]));
  if (peak <= 0) return;
  const k = ceiling / peak;
  for (const c of channels) for (let i = 0; i < c.length; i++) c[i] *= k;
}
