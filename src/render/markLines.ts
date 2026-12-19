/**
 * Dynamics lines under a staff. Normally all voices of a staff share one line under it. When more
 * than one voice carries dynamics or hairpins on the same system they would collide there, so each
 * marked voice after the first moves to its own line below (the first keeps a single voice's place).
 */
import type { NoteEvent, Part, VoiceNo } from '../model/types';
import { VOICES, voiceEvents as eventsOf } from '../model/voices';

/** How far below the previous voice's line the next marked voice's dynamics go. */
export const MARK_LINE_STEP = 22;

const marked = (ev: NoteEvent) => !!(ev.dynamic || ev.hairpinStart || ev.hairpinEnd);

/** The events of one voice in one bar (extra voices are often missing). */
const voiceEvents = (part: Part, m: number, voice: VoiceNo): NoteEvent[] => (part.measures[m] && eventsOf(part.measures[m], voice)) ?? [];

/** Performance: per part and voice, whether a hairpin is open at the start of each bar (found once: a long score asks at every system). */
const openAtBar = new WeakMap<Part['measures'], Map<VoiceNo, boolean[]>>();

/** A hairpin in this voice started before bar `first` and has not ended by then. */
function hairpinOpenAt(part: Part, first: number, voice: VoiceNo): boolean {
  let voices = openAtBar.get(part.measures);
  if (!voices) openAtBar.set(part.measures, (voices = new Map()));
  let at = voices.get(voice);
  if (!at) {
    at = [];
    let open = false;
    for (let m = 0; m < part.measures.length; m++) {
      at.push(open);
      for (const ev of voiceEvents(part, m, voice)) {
        if (ev.hairpinEnd) open = false;
        if (ev.hairpinStart) open = true;
      }
    }
    at.push(open);
    voices.set(voice, at);
  }
  return at[Math.min(first, at.length - 1)] ?? false;
}

function voiceMarked(part: Part, first: number, last: number, voice: VoiceNo): boolean {
  if (hairpinOpenAt(part, first, voice)) return true;
  for (let m = first; m <= last; m++) if (voiceEvents(part, m, voice).some(marked)) return true;
  return false;
}

/** The voices of this staff with dynamics or hairpins in bars `first` to `last` (one system), in voice order. */
export function markedVoices(part: Part, first: number, last: number): VoiceNo[] {
  return VOICES.filter((v) => voiceMarked(part, first, last, v));
}

/** True when more than one voice of this staff has dynamics or hairpins in bars `first` to `last`. */
export function sharedMarkLine(part: Part, first: number, last: number): boolean {
  return markedVoices(part, first, last).length > 1;
}

/** How far below the staff's dynamics line this voice's marks go, given the system's marked voices. */
export function voiceMarkOffset(marked: VoiceNo[], voice: VoiceNo): number {
  return marked.length > 1 ? Math.max(0, marked.indexOf(voice)) * MARK_LINE_STEP : 0;
}

/** Two-voice form of `voiceMarkOffset`: voice 2 moves down one line when the line is shared. Single-voice layout is unchanged. */
export function markLineOffset(shared: boolean, voice: VoiceNo): number {
  return shared && voice !== 1 ? MARK_LINE_STEP : 0;
}
