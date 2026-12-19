/** Render the whole score to audio offline, with the same instruments as playback. */
import type { Score } from '../model/types';
import { applyFeel, buildTimeline } from './timeline';
import { Synth, impulseResponse } from './synth';
import { MixGraph } from './mixer';
import { dbToGain, masterDb, playFeel } from '../model/mix';
import { liveSampler, waitForScore } from './sounds';
import { encodeWav, normalise } from './wav';

const SAMPLE_RATE = 44100;
/** Room for the last notes and the reverb to die away. */
const TAIL = 2;

/** Progress and cancel for an audio export: `onProgress` gets 0 to 1 as it renders; aborting rejects with an AbortError. */
export interface RenderOptions {
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/** How many times rendering stops to report progress. */
const PROGRESS_STEPS = 50;

export async function renderScoreWav(score: Score, opts: RenderOptions = {}): Promise<Uint8Array> {
  const { channels, sampleRate } = await renderScoreAudio(score, opts);
  return encodeWav(channels, sampleRate);
}

/** What a cancelled export rejects with (the same as fetch and other aborted work). */
export function aborted(): DOMException {
  return new DOMException('Audio export cancelled.', 'AbortError');
}

/** Wait for `work`, or reject as soon as the signal aborts. */
export function orAbort<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work;
  if (signal.aborted) return Promise.reject(aborted());
  return new Promise<T>((resolve, reject) => {
    const stop = () => reject(aborted());
    signal.addEventListener('abort', stop, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/**
 * Render an OfflineAudioContext, reporting progress. It has no progress event, so it is suspended at
 * even steps, the progress reported, and resumed; once aborted it is left suspended (and dropped).
 */
export function renderWithProgress(ctx: OfflineAudioContext, opts: RenderOptions = {}): Promise<AudioBuffer> {
  const { onProgress, signal } = opts;
  // Some browsers cannot suspend offline rendering: progress then jumps to the end (cancel still works).
  if ((onProgress || signal) && typeof ctx.suspend === 'function') {
    // Suspend times fall on whole render quanta (128 frames), one per quantum at most.
    const quanta = Math.floor(ctx.length / 128);
    const every = Math.max(1, Math.ceil(quanta / PROGRESS_STEPS));
    for (let q = every; q < quanta; q += every) {
      const frame = q * 128;
      let suspended: Promise<void>;
      try {
        suspended = ctx.suspend(frame / ctx.sampleRate);
      } catch {
        break;
      }
      suspended.then(
        () => {
          if (signal?.aborted) return;
          onProgress?.(frame / ctx.length);
          if (!signal?.aborted) void ctx.resume();
        },
        () => undefined,
      );
    }
  }
  return orAbort(ctx.startRendering(), signal).then((buffer) => {
    onProgress?.(1);
    return buffer;
  });
}

/** Export: the rendered audio itself (normalised), for encoders other than WAV. */
export async function renderScoreAudio(score: Score, opts: RenderOptions = {}): Promise<{ channels: Float32Array[]; sampleRate: number }> {
  // Rendering happens in one go, so every sampled pack must be here first (failures use the synth).
  await orAbort(waitForScore(score), opts.signal);
  // Same swing and natural feel as playback (the nudges are seeded per note).
  const timeline = applyFeel(buildTimeline(score), playFeel(score));
  const seconds = Math.max(0.5, timeline.total + TAIL);
  const Ctor =
    window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Ctor) throw new Error('This browser cannot make audio files.');
  const ctx = new Ctor(2, Math.ceil(seconds * SAMPLE_RATE), SAMPLE_RATE);
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.ratio.value = 5;
  comp.connect(ctx.destination);
  // Offline there is no hurry, so let more notes ring together.
  const synth = new Synth(ctx, comp, 96);
  synth.sampler = liveSampler();
  const start = 0.05;
  // Playback mix: each instrument through its channel strip.
  const mix = new MixGraph(ctx, comp, impulseResponse(ctx), score, false);
  for (const note of timeline.notes) synth.play(note, start + note.time, mix.input(note.channel));
  const buffer = await renderWithProgress(ctx, opts);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch));
  // The mix is normalised; the master fader then sets the level of the file (never past full scale).
  normalise(channels, Math.min(0.99, 0.89 * dbToGain(masterDb(score))));
  return { channels, sampleRate: buffer.sampleRate };
}
