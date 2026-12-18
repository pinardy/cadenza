/**
 * Voices of a staff (Sibelius has four). Voice 1 is `Measure.events`; voices 2 to 4 live in the
 * optional `voice2`, `voice3` and `voice4` fields, present only in bars that use them. These helpers
 * are the one place that knows that layout, so the rest of the code can loop over voices.
 */
import type { Measure, NoteEvent, VoiceNo } from './types';

/** Every voice number, in order. */
export const VOICES: readonly VoiceNo[] = [1, 2, 3, 4];

/** The voices after voice 1, which a bar has only when they are used. */
export const EXTRA_VOICES: readonly Exclude<VoiceNo, 1>[] = [2, 3, 4];

const KEY = { 2: 'voice2', 3: 'voice3', 4: 'voice4' } as const;

/** The events of voice `v` of a bar, or undefined for an extra voice the bar does not have. */
export function voiceEvents(measure: Measure, v: VoiceNo): NoteEvent[] | undefined {
  return v === 1 ? measure.events : measure[KEY[v]];
}

/** Whether a bar has voice `v` (voice 1 always). */
export function hasVoice(measure: Measure, v: VoiceNo): boolean {
  return !!voiceEvents(measure, v);
}

/** Replace the events of voice `v` of a bar; undefined takes an extra voice out of the bar. */
export function setVoiceEvents(measure: Measure, v: VoiceNo, events: NoteEvent[] | undefined): void {
  if (v === 1) {
    if (events) measure.events = events;
    return;
  }
  if (events) measure[KEY[v]] = events;
  else delete measure[KEY[v]];
}

/** The voices a bar has, voice 1 first. */
export function voicesOf(measure: Measure): { voice: VoiceNo; events: NoteEvent[] }[] {
  const out: { voice: VoiceNo; events: NoteEvent[] }[] = [];
  for (const voice of VOICES) {
    const events = voiceEvents(measure, voice);
    if (events) out.push({ voice, events });
  }
  return out;
}

/** Every event of a bar, all voices, voice by voice. */
export function allEvents(measure: Measure): NoteEvent[] {
  return voicesOf(measure).flatMap((v) => v.events);
}

/** Whether a bar has any voice beyond voice 1. */
export function hasExtraVoices(measure: Measure): boolean {
  return EXTRA_VOICES.some((v) => !!voiceEvents(measure, v));
}

/** Stem direction of a voice: free (0) when it is alone; otherwise up for voices 1 and 3, down for 2 and 4. */
export function voiceStem(voice: VoiceNo, shared: boolean): 0 | 1 | -1 {
  if (!shared) return 0;
  return voice % 2 === 1 ? 1 : -1;
}

/** The voice after `v`, wrapping 4 back to 1: what the keypad's voice key steps to. */
export function nextVoice(v: VoiceNo = 1): VoiceNo {
  return ((v % VOICES.length) + 1) as VoiceNo;
}
