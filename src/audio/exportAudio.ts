/** Render the whole score to audio offline, with the same instruments as playback. */
import type { Score } from '../model/types';
import { applyFeel, buildTimeline } from './player';
import { Synth, impulseResponse } from './synth';
import { MixGraph } from './mixer';
import { dbToGain, masterDb, playFeel } from '../model/mix';
import { liveSampler, waitForScore } from './sounds';
import { encodeWav, normalise } from './wav';

const SAMPLE_RATE = 44100;
/** Room for the last notes and the reverb to die away. */
const TAIL = 2;

export async function renderScoreWav(score: Score): Promise<Uint8Array> {
  const { channels, sampleRate } = await renderScoreAudio(score);
  return encodeWav(channels, sampleRate);
}

/** Export: the rendered audio itself (normalised), for encoders other than WAV. */
export async function renderScoreAudio(score: Score): Promise<{ channels: Float32Array[]; sampleRate: number }> {
  // Rendering happens in one go, so every sampled pack must be here first (failures use the synth).
  await waitForScore(score);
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
  const buffer = await ctx.startRendering();
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch));
  // The mix is normalised; the master fader then sets the level of the file (never past full scale).
  normalise(channels, Math.min(0.99, 0.89 * dbToGain(masterDb(score))));
  return { channels, sampleRate: buffer.sampleRate };
}
