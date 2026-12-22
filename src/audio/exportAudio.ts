/** Render the whole score to audio offline, with the same instruments as playback. */
import type { Score } from '../model/types';
import { applyFeel, buildTimeline, type PlayNote } from './timeline';
import { countInClicks, metronomeClicks, type Click } from './practice';
import type { ClickSound } from './clickSounds';
import { practiceMix, type PracticeMix } from './stemPlan';
import { Synth, impulseResponse } from './synth';
import { MixGraph } from './mixer';
import { dbToGain, masterDb, playFeel } from '../model/mix';
import { liveSampler, waitForScore } from './sounds';
import { encodeWav, normalise } from './wav';

export const SAMPLE_RATE = 44100;
/** A moment of quiet before the first note. */
const LEAD = 0.05;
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

/** Schedules the sounds that start before `until` seconds and were not scheduled yet. */
export type Feed = (until: number) => void;

/** Seconds of music rendered between stops when it is fed, and so how far ahead sounds are scheduled. */
const FEED_SECONDS = 1;

/**
 * Render an OfflineAudioContext, reporting progress. It has no progress event, so it is suspended at
 * even steps, the progress reported, and resumed; once aborted it is left suspended (and dropped).
 *
 * `feed` hands the sounds over at those stops, a little ahead of time, instead of all at the start. The
 * result is the same, but browsers go through every sound still to come for each moment they render:
 * with thousands of notes waiting, a long score would take hours (time grew with its length squared).
 */
export function renderWithProgress(ctx: OfflineAudioContext, opts: RenderOptions = {}, feed?: Feed): Promise<AudioBuffer> {
  const { onProgress, signal } = opts;
  let fed = false;
  let fail: (err: unknown) => void = () => undefined;
  const failed = new Promise<never>((_, reject) => (fail = reject));
  // Some browsers cannot suspend offline rendering: progress then jumps to the end (cancel still works).
  if ((onProgress || signal || feed) && typeof ctx.suspend === 'function') {
    // Suspend times fall on whole render quanta (128 frames), one per quantum at most.
    const quanta = Math.floor(ctx.length / 128);
    const even = Math.max(1, Math.ceil(quanta / PROGRESS_STEPS));
    const every = feed ? Math.min(even, Math.max(1, Math.round((FEED_SECONDS * ctx.sampleRate) / 128))) : even;
    /** Feed up to the stop after next, so nothing is late. */
    const ahead = (q: number) => feed?.(((q + 2 * every) * 128) / ctx.sampleRate);
    ahead(0);
    fed = true;
    for (let q = every; q < quanta; q += every) {
      const frame = q * 128;
      let suspended: Promise<void>;
      try {
        suspended = ctx.suspend(frame / ctx.sampleRate);
      } catch {
        fed = false;
        break;
      }
      suspended.then(
        () => {
          if (signal?.aborted) return;
          ahead(q);
          // Progress at the even steps only: that is often enough for a notice.
          if (q % even < every) onProgress?.(frame / ctx.length);
          if (!signal?.aborted) void ctx.resume();
        },
        () => undefined,
      ).catch(fail);
    }
  }
  if (!fed) feed?.(Infinity);
  return orAbort(Promise.race([ctx.startRendering(), failed]), signal).then((buffer) => {
    onProgress?.(1);
    return buffer;
  });
}

// --- What is rendered ---------------------------------------------------------------------------

/** Clicks to go with an export: the metronome on every beat, and a bar of clicks before the music. */
export interface ClickOptions {
  click?: boolean;
  countIn?: boolean;
  /** The metronome's own sound and volume. */
  sound?: ClickSound;
  volume?: number;
}

/** Everything heard in an export and when. Every file of one export shares it, so they all line up. */
export interface AudioPlan {
  notes: PlayNote[];
  /** Metronome and count-in clicks, on the clock of the notes (the count-in is before 0). */
  clicks: Click[];
  /** Seconds into the file where the music starts. */
  start: number;
  /** Length of the file in seconds, with room for the last notes to die away. */
  seconds: number;
}

export function audioPlan(score: Score, opts: ClickOptions = {}): AudioPlan {
  // Same swing and natural feel as playback (the nudges are seeded per note).
  const timeline = applyFeel(buildTimeline(score), playFeel(score));
  const count = opts.countIn ? countInClicks(score, 0, 1) : { clicks: [], length: 0 };
  const clicks = [...count.clicks.map((c) => ({ ...c, time: c.time - count.length })), ...(opts.click ? metronomeClicks(score, timeline) : [])];
  return { notes: timeline.notes, clicks, start: LEAD + count.length, seconds: Math.max(0.5, timeline.total + TAIL) + count.length };
}

export function offlineContext(channels: number, frames: number): OfflineAudioContext {
  const Ctor =
    window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  if (!Ctor) throw new Error('This browser cannot make audio files.');
  return new Ctor(channels, frames, SAMPLE_RATE);
}

/** Frames in every file of an export. */
export const planFrames = (plan: Pick<AudioPlan, 'seconds'>): number => Math.ceil(plan.seconds * SAMPLE_RATE);

/** The compressor on the whole mix, set as in playback (player.ts). */
export function mixCompressor(ctx: BaseAudioContext): DynamicsCompressorNode {
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16;
  comp.ratio.value = 5;
  return comp;
}

/** Which notes a mix cut short, having no more voices for them, and when: stems do the same (see Synth.playAs). */
export type Cuts = Map<PlayNote, number>;

/**
 * Set up the notes, through their channel strips, and clicks, straight (as in playback), into `out`:
 * the result is given to renderWithProgress, which has them scheduled as it goes.
 * `note` fills in the cuts of this mix; `follow` makes the same cuts as another.
 */
export function schedule(ctx: OfflineAudioContext, out: AudioNode, score: Score, plan: AudioPlan, opts: ClickOptions = {}, cuts: { note?: Cuts; follow?: Cuts } = {}): Feed {
  // Offline there is no hurry, so let more notes ring together.
  const synth = new Synth(ctx, out, cuts.follow ? Infinity : 96);
  synth.sampler = liveSampler();
  synth.cuts = cuts.note ?? null;
  // Playback mix: each instrument through its channel strip.
  const mix = new MixGraph(ctx, out, impulseResponse(ctx), score, false);
  let note = 0;
  let click = 0;
  return (until) => {
    for (; note < plan.notes.length && plan.start + plan.notes[note].time < until; note++) {
      const n = plan.notes[note];
      synth.playAs(n, plan.start + n.time, mix.input(n.channel), cuts.follow);
    }
    for (; click < plan.clicks.length && plan.start + plan.clicks[click].time < until; click++) {
      const c = plan.clicks[click];
      synth.click(plan.start + c.time, c.accent, out, opts.sound, opts.volume);
    }
  };
}

/** The level the loudest moment of a mix is brought to: the master fader sets it (never past full scale). */
export const mixCeiling = (score: Score): number => Math.min(0.99, 0.89 * dbToGain(masterDb(score)));

/**
 * Export: the rendered audio itself (normalised), for encoders other than WAV. A practice track is the
 * same mix with one part left out or brought forward, and perhaps clicks (see stemPlan.ts).
 */
export async function renderScoreAudio(
  written: Score,
  opts: RenderOptions = {},
  track: ClickOptions & { practice?: PracticeMix } = {},
): Promise<{ channels: Float32Array[]; sampleRate: number }> {
  // Rendering happens in one go, so every sampled pack must be here first (failures use the synth).
  await orAbort(waitForScore(written), opts.signal);
  const { score, plan } = practiceMix(written, audioPlan(written, track), track.practice);
  const ctx = offlineContext(2, planFrames(plan));
  const comp = mixCompressor(ctx);
  comp.connect(ctx.destination);
  const buffer = await renderWithProgress(ctx, opts, schedule(ctx, comp, score, plan, track));
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch));
  // The mix is normalised; the master fader then sets the level of the file.
  normalise(channels, mixCeiling(score));
  return { channels, sampleRate: buffer.sampleRate };
}
