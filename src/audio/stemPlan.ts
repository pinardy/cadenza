/**
 * Audio stems and practice tracks: what goes in each file. Pure (the rendering is in stems.ts).
 *
 * A stem is what one mixer channel adds to the mix: an instrument (a piano's two staves are one), or
 * the chord accompaniment. Channels that make no sound in the mix (muted, faded right down, or with
 * nothing to play) make no stem. Solo is a practice setting: no audio export follows it.
 */
import { exportName, uniqueLabels } from '../io/exportNames';
import { zipInstruments } from '../io/exportParts';
import { CHORDS_CHANNEL } from '../model/chordplay';
import { MIN_DB, channelSettings, withChannel } from '../model/mix';
import type { Score } from '../model/types';
import type { AudioPlan } from './exportAudio';

export interface StemSource {
  /** The mixer channel: an instrument's first part id, or CHORDS_CHANNEL. */
  key: string;
  label: string;
}

/** The channels heard in the mix, in score order with the chords last, their labels all different. */
export function stemSources(score: Score, notes: { channel?: string }[]): StemSource[] {
  const heard = new Set(notes.map((n) => n.channel));
  const all = [...zipInstruments(score).map((i) => ({ key: i.ids[0], label: i.label })), { key: CHORDS_CHANNEL, label: 'Chords' }];
  // An instrument may be called "Chords" or "Click" too.
  const labels = uniqueLabels(['Click', ...all.map((s) => s.label)]).slice(1);
  return all.map((s, i) => ({ key: s.key, label: labels[i] })).filter((s) => heard.has(s.key) && channelSettings(score, s.key).volume > MIN_DB);
}

/** "Title - 01 Violin.wav": numbered in score order (the click last), so they sort that way everywhere. */
export function stemNames(title: string, labels: string[], ext: string): string[] {
  const digits = Math.max(2, String(labels.length).length);
  return labels.map((label, i) => exportName(title, [`${String(i + 1).padStart(digits, '0')} ${label}`], ext));
}

// --- Practice tracks -----------------------------------------------------------------------------

/** A practice track: the mix without one channel, or with it brought forward. */
export interface PracticeMix {
  key: string;
  how: 'without' | 'louder';
}

/** How far everyone else steps back when one part is made louder (about half as loud), in dB. */
export const STEP_BACK_DB = 9;

export function practiceMix(score: Score, plan: AudioPlan, practice?: PracticeMix): { score: Score; plan: AudioPlan } {
  if (!practice) return { score, plan };
  if (practice.how === 'without') return { score, plan: { ...plan, notes: plan.notes.filter((n) => n.channel !== practice.key) } };
  // The others step back rather than the part stepping up, which the mix's compressor would undo.
  let out = score;
  for (const { key } of stemSources(score, plan.notes)) if (key !== practice.key) out = withChannel(out, key, { volume: channelSettings(score, key).volume - STEP_BACK_DB });
  return { score: out, plan };
}

// --- Size ------------------------------------------------------------------------------------------

/** Bytes in all of `files` audio files of this length (WAV is 16-bit stereo at 44.1 kHz). */
export function audioBytes(files: number, seconds: number, format: 'wav' | 'mp3', kbps: number): number {
  return Math.round(files * seconds * (format === 'wav' ? 44100 * 4 : kbps * 125));
}

/** From here a zip is likely to fail on a phone: say so, and suggest MP3. */
export const BIG_ZIP = 500e6;
/** The most a zip file can hold (without extensions some systems cannot open). */
export const MAX_ZIP = 0xffffffff - 0x10000;

/** "85 MB", "1.3 GB". */
export function sizeText(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}
