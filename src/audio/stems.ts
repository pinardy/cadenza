/**
 * Audio stems: one file per instrument (and the chords, and a click), which add up to the mix.
 *
 * Each stem goes through its own channel strip as in the mix: fader, pan and reverb are in it. The
 * mix is also compressed as a whole and brought to a set level, which no stem could do alone, so the
 * mix is rendered first to see how far it was turned up or down at each moment (gainCurve.ts), and
 * every stem is turned the same way (and cuts the same notes short, where the mix ran out of voices). The click is not in the mix, so it stays as the metronome plays it.
 *
 * One file is rendered, encoded and handed over at a time, and its audio let go before the next.
 */
import type { Score } from '../model/types';
import { crc32 } from '../io/storedZip';
import { SAMPLE_RATE, aborted, audioPlan, mixCeiling, mixCompressor, offlineContext, orAbort, planFrames, renderWithProgress, schedule, type AudioPlan, type ClickOptions, type Cuts, type RenderOptions } from './exportAudio';
import { GainFit, applyGain } from './gainCurve';
import { encodeMp3InWorker } from './mp3Encode';
import { waitForScore } from './sounds';
import { stemSources } from './stemPlan';
import { wavHeader, wavSamples } from './wav';

/** Frames worked on before letting the page (and Cancel) have a turn. */
const RUN = 1 << 20;

/** Let the page catch up. Not a timer: those are held back while the page is in the background. */
function breathe(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(aborted());
  return new Promise((resolve, reject) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      if (signal?.aborted) reject(aborted());
      else resolve();
    };
    port2.postMessage(0);
  });
}

/** Do `work` over all the frames, a run at a time. */
async function inRuns(frames: number, work: (from: number, to: number) => void, signal?: AbortSignal): Promise<void> {
  for (let from = 0; from < frames; from += RUN) {
    await breathe(signal);
    work(from, Math.min(frames, from + RUN));
  }
}

/** Give audio back to the system now rather than at the next garbage collection, where the browser can. */
function letGo(channels: Float32Array[]): void {
  for (const c of channels) {
    try {
      (c.buffer as ArrayBuffer & { transfer?: (length: number) => ArrayBuffer }).transfer?.(0);
    } catch {
      // It is collected later.
    }
  }
}

const channelsOf = (buffer: AudioBuffer) => Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch));

/** How many frames this browser's compressor delays the sound: a quiet tick shows it. */
async function compressorLatency(): Promise<number> {
  const ctx = offlineContext(1, 4096);
  // Quiet to the end of the buffer: Firefox's compressor stops, tick and all, as soon as its input does.
  const tick = ctx.createBuffer(1, 4096, SAMPLE_RATE);
  tick.getChannelData(0)[0] = 0.001;
  const src = ctx.createBufferSource();
  src.buffer = tick;
  const comp = mixCompressor(ctx);
  src.connect(comp).connect(ctx.destination);
  src.start();
  const out = (await ctx.startRendering()).getChannelData(0);
  let at = 0;
  for (let i = 1; i < out.length; i++) if (Math.abs(out[i]) > Math.abs(out[at])) at = i;
  return at;
}

/** Room above full scale for the mix before the compressor, in loudest() below. */
const HEADROOM = 64;

/**
 * The louder of left and right at each moment, as one channel: |L+R|/2 + |L-R|/2. Comparing these
 * tells the gain as well as the stereo signals would, in half the memory.
 */
function loudest(ctx: BaseAudioContext, from: AudioNode): AudioNode {
  const split = ctx.createChannelSplitter(2);
  // Left and right even when the mix is mono.
  const stereo = ctx.createGain();
  stereo.channelCount = 2;
  stereo.channelCountMode = 'explicit';
  from.connect(stereo).connect(split);
  const out = ctx.createGain();
  out.gain.value = HEADROOM;
  for (const side of [1, -1]) {
    const left = ctx.createGain();
    const right = ctx.createGain();
    left.gain.value = 0.5 / HEADROOM;
    right.gain.value = (0.5 / HEADROOM) * side;
    const abs = ctx.createWaveShaper();
    abs.curve = new Float32Array([1, 0, 1]);
    split.connect(left, 0).connect(abs);
    split.connect(right, 1).connect(abs);
    abs.connect(out);
  }
  return out;
}

/** How far the mix was turned up or down at each moment, compressor and final level together. */
async function mixGain(score: Score, plan: AudioPlan, opts: RenderOptions): Promise<{ curve: Float32Array; scale: number; latency: number; cuts: Cuts }> {
  const latency = await orAbort(compressorLatency(), opts.signal);
  const frames = planFrames(plan);
  const ctx = offlineContext(2, frames);
  const bus = ctx.createGain();
  const comp = mixCompressor(ctx);
  bus.connect(comp);
  const pair = ctx.createChannelMerger(2);
  loudest(ctx, bus).connect(pair, 0, 0);
  loudest(ctx, comp).connect(pair, 0, 1);
  pair.connect(ctx.destination);
  const cuts: Cuts = new Map();
  const feed = schedule(ctx, bus, score, { ...plan, clicks: [] }, {}, { note: cuts });
  const [before, after] = channelsOf(await renderWithProgress(ctx, opts, feed));
  const fit = new GainFit(frames, latency);
  let peak = 0;
  await inRuns(
    frames,
    (from, to) => {
      fit.add(before, after, from, to);
      for (let i = from; i < to; i++) if (after[i] > peak) peak = after[i];
    },
    opts.signal,
  );
  letGo([before, after]);
  return { curve: fit.solve(), scale: peak > 0 ? mixCeiling(score) / peak : 1, latency, cuts };
}

export interface StemFile {
  label: string;
  data: Blob;
  /** For the zip (io/storedZip.ts). */
  crc: number;
}

export interface StemOptions extends RenderOptions, ClickOptions {
  format: 'wav' | 'mp3';
  kbps: number;
  /** What is being made now, for the progress notice. */
  onStep?: (label: string) => void;
}

async function encode(channels: Float32Array[], opts: StemOptions, onProgress: (f: number) => void): Promise<{ data: Blob; crc: number }> {
  if (opts.signal?.aborted) throw aborted();
  if (opts.format === 'mp3') {
    // The worker takes the audio over, and ends when done or cancelled.
    const job = encodeMp3InWorker(channels, SAMPLE_RATE, opts.kbps, onProgress);
    const cancel = () => job.cancel();
    opts.signal?.addEventListener('abort', cancel, { once: true });
    try {
      const bytes = await job.result;
      return { data: new Blob([bytes as BlobPart], { type: 'audio/mpeg' }), crc: crc32(bytes) };
    } finally {
      opts.signal?.removeEventListener('abort', cancel);
    }
  }
  const frames = channels[0].length;
  const header = wavHeader(frames, channels.length, SAMPLE_RATE);
  const parts: Blob[] = [new Blob([header])];
  let crc = crc32(header);
  await inRuns(
    frames,
    (from, to) => {
      const bytes = wavSamples(channels, from, to);
      crc = crc32(bytes, crc);
      // A Blob at once: the browser can move it out of the page's memory.
      parts.push(new Blob([bytes as BlobPart]));
      onProgress(to / frames);
    },
    opts.signal,
  );
  letGo(channels);
  return { data: new Blob(parts, { type: 'audio/wav' }), crc };
}

/** Of the time for one file, the share taken by rendering (the rest is encoding). */
const RENDERING = { wav: 0.8, mp3: 0.35 };

/** Make every stem, one at a time. Aborting rejects with an AbortError and leaves nothing running. */
export async function renderStems(score: Score, opts: StemOptions): Promise<StemFile[]> {
  const { signal } = opts;
  opts.onStep?.('the mix');
  await orAbort(waitForScore(score), signal);
  const plan = audioPlan(score, opts);
  const sources = stemSources(score, plan.notes);
  const jobs = sources.map(({ key, label }) => ({ label, plan: { ...plan, notes: plan.notes.filter((n) => n.channel === key), clicks: [] } as AudioPlan }));
  if (!jobs.length && !plan.clicks.length) throw new Error('No instrument makes a sound, so there is nothing to export.');
  if (plan.clicks.length) jobs.push({ label: 'Click', plan: { ...plan, notes: [] } });

  // Progress: every file is the same length; rendering also grows with the notes.
  const cost = (p: AudioPlan) => 1 + p.notes.length / 6000;
  const share = RENDERING[opts.format];
  const total = jobs.reduce((sum, j) => sum + cost(j.plan) + (1 - share) / share, cost(plan));
  let done = 0;
  const step = (size: number) => {
    const from = done;
    done += size;
    return (f: number) => opts.onProgress?.((from + f * size) / total);
  };

  const mix = await mixGain(score, plan, { signal, onProgress: step(cost(plan)) });
  const files: StemFile[] = [];
  for (const job of jobs) {
    opts.onStep?.(job.label);
    const ctx = offlineContext(2, planFrames(plan));
    const feed = schedule(ctx, ctx.destination, score, job.plan, opts, { follow: mix.cuts });
    const channels = channelsOf(await renderWithProgress(ctx, { signal, onProgress: step(cost(job.plan)) }, feed));
    // In step with the mix, which the compressor delays a little.
    for (const c of channels) c.copyWithin(mix.latency, 0).fill(0, 0, mix.latency);
    if (job.plan.notes.length) await inRuns(channels[0].length, (from, to) => channels.forEach((c) => applyGain(c, mix.curve, mix.scale, from, to)), signal);
    const file = await encode(channels, opts, step((1 - share) / share));
    // Where there was no room for it, the browser only says so when the file is read.
    await file.data
      .slice(-1)
      .arrayBuffer()
      .catch(() => Promise.reject(new Error('There is not enough room for these files on this device. Choose MP3, or fewer instruments (mute some).')));
    files.push({ label: job.label, ...file });
  }
  if (signal?.aborted) throw aborted();
  return files;
}
