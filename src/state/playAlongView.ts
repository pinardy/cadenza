/**
 * Play-along practice: what is shown of it, its settings, and where keys go while it listens.
 * Kept apart from the session itself (playAlong.ts), which is only fetched when it is used: this
 * much is needed on every page, by the piano, the MIDI keyboard and the shells around the lazy parts.
 */
import { useSyncExternalStore } from 'react';
import type { MarkKind, Spot, Summary } from '../audio/playAlong';

/** Wait for me, or play on in time. */
export type AlongMode = 'wait' | 'time';
/** What is listened to: a MIDI keyboard, the microphone, or the keys on screen and the computer keyboard. */
export type AlongInput = 'midi' | 'mic' | 'keys';

export interface AlongSound {
  /** Hear the other parts (In time). */
  others: boolean;
  /** Hear the metronome click (In time). */
  click: boolean;
}

export interface AlongSettings {
  mode: AlongMode;
  input: AlongInput;
  /** The input was chosen in the sheet. Until then it is the on-screen keys, or a MIDI keyboard once one is connected. */
  picked: boolean;
  /** What is heard while playing in time. The microphone has its own: it would hear the other parts as playing. */
  sound: { mic: AlongSound; keys: AlongSound };
  /** The right note in another octave counts. Microphones often hear one octave out. */
  anyOctave: { mic: boolean; keys: boolean };
  /** Sound the notes played on a MIDI keyboard. */
  hearKeys: boolean;
  /** On a transposing part, a MIDI keyboard's keys are the notes as written (as everywhere in the app), not as they sound. */
  keysWritten: boolean;
}

export const DEFAULT_ALONG: AlongSettings = {
  mode: 'wait',
  input: 'keys',
  picked: false,
  sound: { mic: { others: false, click: true }, keys: { others: true, click: true } },
  anyOctave: { mic: true, keys: false },
  hearKeys: true,
  keysWritten: true,
};

/** What happened to the last note, in a word. */
export interface AlongAnswer {
  kind: MarkKind;
  /** The note played instead, by name. */
  heard?: string;
  /** Changes with every answer, so the same word twice is seen to be new. */
  serial: number;
}

export interface AlongView {
  /** Off; waiting for the microphone or MIDI; count-in; playing; the summary. */
  phase: 'off' | 'starting' | 'counting' | 'running' | 'done';
  mode: AlongMode;
  input: AlongInput;
  settings: AlongSettings;
  /** "Violin, bars 5–8". */
  what: string;
  /** Count-in: the beat being counted, 0 before the first. */
  beat: number;
  /** The bar being played (its printed number). */
  bar: number;
  /** Wait for me: the notes still to play, by name, and the events they belong to. */
  next: string[];
  nextKeys: string[];
  /** Moments gone by, of how many. */
  at: number;
  of: number;
  answer: AlongAnswer | null;
  /** Marks on the notes, by eventKey (audio/playAlong.ts). Never part of the score. */
  marks: ReadonlyMap<string, MarkKind>;
  summary: AlongSummary | null;
}

export interface AlongSummary extends Summary {
  mode: AlongMode;
  input: AlongInput;
  /** The bar it was stopped at (printed number), when it did not reach the end. */
  stoppedAt: number | null;
  /** Nothing at all was heard. */
  silent: boolean;
  /** The weak bars with their printed numbers, for the buttons. */
  spots: (Spot & { label: string })[];
}

const SETTINGS_KEY = 'cadenza:playalong:v1';

function loadSettings(): AlongSettings {
  const d = DEFAULT_ALONG;
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<AlongSettings>;
    const sound = (k: 'mic' | 'keys'): AlongSound => ({ others: s.sound?.[k]?.others ?? d.sound[k].others, click: s.sound?.[k]?.click ?? d.sound[k].click });
    const picked = s.input === 'mic' || s.input === 'keys' || (s.input === 'midi' && s.picked === true);
    return {
      mode: s.mode === 'time' ? 'time' : 'wait',
      // A MIDI keyboard saved before the choice was recorded was only the old default: most people have none.
      input: picked ? s.input! : d.input,
      picked,
      sound: { mic: sound('mic'), keys: sound('keys') },
      anyOctave: { mic: s.anyOctave?.mic ?? d.anyOctave.mic, keys: s.anyOctave?.keys ?? d.anyOctave.keys },
      hearKeys: s.hearKeys !== false,
      keysWritten: s.keysWritten !== false,
    };
  } catch {
    return d;
  }
}

const NONE: ReadonlyMap<string, MarkKind> = new Map();

export const ALONG_OFF: Omit<AlongView, 'settings'> = {
  phase: 'off',
  mode: 'wait',
  input: 'midi',
  what: '',
  beat: 0,
  bar: 0,
  next: [],
  nextKeys: [],
  at: 0,
  of: 0,
  answer: null,
  marks: NONE,
  summary: null,
};

let view: AlongView = { ...ALONG_OFF, settings: loadSettings() };
const listeners = new Set<() => void>();

export function alongView(): AlongView {
  return view;
}

export function setAlongView(patch: Partial<AlongView>): void {
  view = { ...view, ...patch };
  for (const l of listeners) l();
}

/** The selector must return a stored value, not a new object. */
export function usePlayAlong<T>(selector: (v: AlongView) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => selector(view),
  );
}

export function setAlongSettings(patch: Partial<AlongSettings>): void {
  setAlongView({ settings: { ...view.settings, ...patch } });
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(view.settings));
  } catch {
    // A convenience only.
  }
}

// --- Keys --------------------------------------------------------------------------------------

/** A key pressed (`on`) or let go: the MIDI key, and when, on the performance.now() clock. */
export type AlongKeys = (note: number, on: boolean, stampMs?: number) => void;
let keys: AlongKeys | null = null;

export function setAlongKeys(to: AlongKeys | null): void {
  keys = to;
}

/** Hand a key from a MIDI keyboard or the on-screen piano to play-along practice. False when it is not listening. */
export function sendAlong(note: number, on: boolean, stampMs?: number): boolean {
  if (!keys) return false;
  keys(note, on, stampMs);
  return true;
}

// --- The menu's Play along… -----------------------------------------------------------------------

/** Practice opens with its Play along section unfolded, once. */
let asked = false;

export function askPlayAlong(): void {
  asked = true;
}

export function takePlayAlongAsked(): boolean {
  const was = asked;
  asked = false;
  return was;
}
