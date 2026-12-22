/**
 * MIDI keyboard input through the Web MIDI API. Off until the user turns it on in Score setup:
 * access is only asked for then, never at startup.
 */
import { useSyncExternalStore } from 'react';
import { CHORD_WINDOW_MS } from '../io/midiChords';
import { enterMidiChord } from './commands';
import { sendAlong } from './playAlongView';
import { isRecording, recordNoteOff, recordNoteOn } from './recorder';

export interface MidiKeyboardState {
  on: boolean;
  /** A one-line status for the setup panel. */
  status: string;
  kind: 'idle' | 'waiting' | 'connected' | 'none' | 'error';
}

// Minimal Web MIDI types, so this works whatever the TypeScript DOM library has.
interface MidiPort {
  name?: string | null;
  manufacturer?: string | null;
  state?: string;
  onmidimessage: ((e: { data: Uint8Array | null; timeStamp: number }) => void) | null;
}
interface MidiAccess {
  inputs: { forEach(cb: (input: MidiPort) => void): void };
  onstatechange: (() => void) | null;
}
type RequestAccess = (opts?: { sysex?: boolean }) => Promise<MidiAccess>;

const OFF: MidiKeyboardState = { on: false, status: '', kind: 'idle' };
let state: MidiKeyboardState = OFF;
const listeners = new Set<() => void>();
let access: MidiAccess | null = null;
const ports = new Set<MidiPort>();

function set(next: MidiKeyboardState): void {
  state = next;
  for (const l of listeners) l();
}

export function midiSupported(): boolean {
  return typeof navigator !== 'undefined' && typeof (navigator as unknown as { requestMIDIAccess?: unknown }).requestMIDIAccess === 'function';
}

export const UNSUPPORTED_MESSAGE = 'This browser cannot use MIDI keyboards. Try Chrome or Edge on a computer, or Chrome on Android.';

// --- Chord grouping: a chord closes CHORD_WINDOW_MS after its first key (see groupNoteOns). ---
let pending: number[] = [];
let timer: number | null = null;

function noteOn(note: number): void {
  if (!pending.includes(note)) pending.push(note);
  if (timer !== null) return;
  timer = window.setTimeout(() => {
    const chord = pending;
    pending = [];
    timer = null;
    enterMidiChord(chord);
  }, CHORD_WINDOW_MS);
}

function onMessage(e: { data: Uint8Array | null; timeStamp?: number }): void {
  const d = e.data;
  if (!d || d.length < 3) return;
  // --- Live recording: while a take runs, keys go to the recorder with their times, not into the score.
  if (isRecording()) {
    const kind = d[0] & 0xf0;
    const stamp = typeof e.timeStamp === 'number' && e.timeStamp > 0 ? e.timeStamp : undefined;
    if (kind === 0x90 && d[2] > 0) recordNoteOn(d[1], d[2], stamp);
    else if (kind === 0x80 || kind === 0x90) recordNoteOff(d[1], stamp);
    return;
  }
  // Play-along practice: keys are listened to, not written.
  const status = d[0] & 0xf0;
  if ((status === 0x90 || status === 0x80) && sendAlong(d[1], status === 0x90 && d[2] > 0, e.timeStamp)) return;
  // Note-on with a velocity; a note-on at velocity 0 is a note-off.
  if ((d[0] & 0xf0) === 0x90 && d[2] > 0) noteOn(d[1]);
}

function connectInputs(): void {
  if (!access) return;
  for (const p of ports) p.onmidimessage = null;
  ports.clear();
  const names: string[] = [];
  access.inputs.forEach((input) => {
    if (input.state === 'disconnected') return;
    input.onmidimessage = onMessage;
    ports.add(input);
    names.push(input.name || input.manufacturer || 'MIDI keyboard');
  });
  set(
    names.length
      ? { on: true, kind: 'connected', status: `Connected: ${names.join(', ')}` }
      : { on: true, kind: 'none', status: 'No MIDI keyboard found. Plug one in and it is picked up straight away.' },
  );
}

export async function enableMidiKeyboard(): Promise<void> {
  if (!midiSupported()) {
    set({ on: false, kind: 'error', status: UNSUPPORTED_MESSAGE });
    return;
  }
  set({ on: true, kind: 'waiting', status: 'Asking the browser for MIDI access…' });
  try {
    const request = (navigator as unknown as { requestMIDIAccess: RequestAccess }).requestMIDIAccess.bind(navigator);
    access = await request({ sysex: false });
    if (!state.on) {
      access = null;
      return;
    }
    access.onstatechange = connectInputs;
    connectInputs();
  } catch {
    access = null;
    set({ on: false, kind: 'error', status: 'MIDI access was not allowed. Allow it in the browser’s site settings, then try again.' });
  }
}

export function midiKeyboard(): MidiKeyboardState {
  return state;
}

export function disableMidiKeyboard(): void {
  for (const p of ports) p.onmidimessage = null;
  ports.clear();
  if (access) access.onstatechange = null;
  access = null;
  if (timer !== null) window.clearTimeout(timer);
  timer = null;
  pending = [];
  set(OFF);
}

export function toggleMidiKeyboard(): void {
  if (state.on) disableMidiKeyboard();
  else void enableMidiKeyboard();
}

export function useMidiKeyboard(): MidiKeyboardState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}
