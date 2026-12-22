/**
 * Microphone input, the part that runs in the browser: sing or play a single line and have it
 * written down, or just watch the tuner.
 *
 *  - Step entry: each note heard is written at the cursor with the note value chosen, as if its
 *    letter had been typed; the cursor moves on.
 *  - Real-time take: the live recorder (recorder.ts) runs its count-in and click and the notes
 *    heard become its timed note-ons and note-offs, so a take is quantised like one played on a
 *    keyboard. The other instruments don't play along (the microphone would hear them).
 *  - Tuner: the note heard and how many cents off it is; nothing is written.
 *
 * Sound comes from getUserMedia through an AudioWorklet (a ScriptProcessor where there is none)
 * in 1024-sample chunks; detection and segmentation (audio/pitchDetect.ts) run here on a
 * 2048-sample window. The score stores sounding (concert) pitch, which is what is heard; a
 * transposing part shown at written pitch is written at its written note. The microphone is only
 * asked for when Start is pressed.
 */
import { useSyncExternalStore } from 'react';
import { clampRefA, frameOf, NoteTracker, type TrackEvent } from '../audio/pitchDetect';
import { drumKit } from '../model/percussion';
import { locate } from '../model/score';
import { enterHeardPitch } from './commands';
import { finishRecording, isRecording, loadRecording, recordHeard, startRecording } from './recorder';
import { store } from './store';

export type MicMode = 'step' | 'take' | 'tuner';
/** What the microphone is running for: a mode chosen here, or play-along practice (state/playAlong.ts). */
export type MicUse = MicMode | 'along';

/** Play-along practice: told of every note heard (stamped on the performance.now() clock), and when listening ends. */
export interface MicListener {
  note(e: TrackEvent, stampMs: number): void;
  ended(): void;
}

export interface MicSettings {
  mode: MicMode;
  /** Tuning: the A above middle C, 415 to 446 Hz. */
  refA: number;
}

export interface MicView {
  phase: 'off' | 'asking' | 'listening';
  /** The mode running (settings.mode may have been changed since). */
  running: MicUse | null;
  settings: MicSettings;
  /** Input level, 0 to 1 (−60 dB to 0 dB). */
  level: number;
  /** The pitch heard now (MIDI number with fraction), for the tuner needle. */
  reading: number | null;
  /** The note held now. */
  note: number | null;
  /** Notes written since Start. */
  written: number;
  /** Why the microphone could not be used, in plain words. */
  error: string | null;
  /** The Microphone sheet is open. */
  panel: boolean;
}

const SETTINGS_KEY = 'cadenza:mic:v1';
const CHUNK = 1024;
const WINDOW = 2048;

function loadSettings(): MicSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<MicSettings>;
    return { mode: saved.mode === 'take' || saved.mode === 'tuner' ? saved.mode : 'step', refA: clampRefA(Number(saved.refA ?? 440)) };
  } catch {
    return { mode: 'step', refA: 440 };
  }
}

let view: MicView = {
  phase: 'off',
  running: null,
  settings: typeof localStorage === 'undefined' ? { mode: 'step', refA: 440 } : loadSettings(),
  level: 0,
  reading: null,
  note: null,
  written: 0,
  error: null,
  panel: false,
};
const listeners = new Set<() => void>();

function setView(patch: Partial<MicView>): void {
  view = { ...view, ...patch };
  for (const l of listeners) l();
}

export function useMic(): MicView {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => view,
  );
}

export function micView(): MicView {
  return view;
}

export function setMicSettings(patch: Partial<MicSettings>): void {
  const settings = { ...view.settings, ...patch };
  settings.refA = clampRefA(settings.refA);
  setView({ settings });
  if (session) session.tracker = new NoteTracker({ ...session.tracker.opts, refA: settings.refA });
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // A convenience only.
  }
}

export function openMicPanel(): void {
  setView({ panel: true });
}

export function closeMicPanel(): void {
  setView({ panel: false });
}

function notifyUser(text: string, kind: 'info' | 'error' = 'info'): void {
  store.set({ notice: { text, kind } });
}

// --- The session -------------------------------------------------------------------------------

interface Session {
  mode: MicUse;
  listener?: MicListener;
  stream: MediaStream;
  ctx: AudioContext;
  nodes: AudioNode[];
  tracker: NoteTracker;
  /** The last WINDOW samples. */
  ring: Float32Array;
  filled: number;
  /** The take has started (real-time mode): when the recorder stops, so does the microphone. */
  taking: boolean;
  /** Input latency reported by the browser, seconds. */
  latency: number;
  lastPaint: number;
}

let session: Session | null = null;
/** A start in progress (waiting for permission): Stop cancels it. */
let pending = 0;

export function micRunning(): boolean {
  return session !== null || view.phase === 'asking';
}

/** Why there is no microphone here, or null when one may be asked for. */
export function micUnavailable(): string | null {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return typeof window !== 'undefined' && !window.isSecureContext
      ? 'The microphone can only be used on a secure page (https or localhost).'
      : 'This browser cannot use a microphone.';
  }
  if (typeof AudioContext === 'undefined') return 'This browser cannot analyse sound.';
  return null;
}

function explain(err: unknown): string {
  const name = err instanceof DOMException || (err && typeof err === 'object' && 'name' in err) ? String((err as { name: string }).name) : '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access was not allowed. Allow it for this site in the browser (the icon beside the address), then press Start again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No microphone was found. Connect one, then press Start again.';
    case 'NotReadableError':
    case 'AbortError':
      return 'The microphone could not be opened. Another app may be using it.';
    default:
      return 'The microphone could not be started.';
  }
}

/** What stops a mode from starting with the current selection, or null. */
function blocker(mode: MicUse): string | null {
  if (mode === 'tuner' || mode === 'along') return null;
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection) return mode === 'step' ? 'Select a note or rest to write from first.' : 'Select a bar to record into first: click a note or rest on the staff.';
  if (drumKit(s.score.parts[loc.partIdx].instrument)) return 'The microphone writes pitched notes. Select a staff that is not percussion.';
  return null;
}

/** Start listening in the mode chosen (or `mode`). Asks for the microphone. */
export async function startMic(mode: MicUse = view.settings.mode, listener?: MicListener): Promise<void> {
  if (micRunning()) return;
  // Play-along practice says what went wrong itself (view.error), beside its own Start.
  const notify = mode === 'along' ? () => undefined : notifyUser;
  const missing = micUnavailable();
  if (missing) {
    setView({ error: missing });
    notify(missing, 'error');
    return;
  }
  const block = blocker(mode);
  if (block) {
    notify(block);
    return;
  }
  const ticket = ++pending;
  setView({ phase: 'asking', running: mode, error: null, written: 0, reading: null, note: null, level: 0 });
  // A take writes what is heard through the recorder, whose arithmetic is fetched on first use.
  if (mode === 'take') await loadRecording().catch(() => undefined);
  let stream: MediaStream;
  try {
    // Raw sound: echo cancelling and noise suppression bend sustained tones.
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (err) {
    if (ticket !== pending) return;
    const text = explain(err);
    setView({ phase: 'off', running: null, error: text });
    notify(text, 'error');
    return;
  }
  if (ticket !== pending) {
    // Stopped while asking.
    for (const t of stream.getTracks()) t.stop();
    return;
  }
  let opened: Session;
  try {
    opened = await openSession(mode, stream);
  } catch (err) {
    for (const t of stream.getTracks()) t.stop();
    if (ticket !== pending) return;
    const text = err instanceof SilentClock ? NO_SOUND : 'The microphone could not be started.';
    setView({ phase: 'off', running: null, error: text });
    notify(text, 'error');
    return;
  }
  if (ticket !== pending) {
    // Stopped while the sound was starting.
    for (const t of stream.getTracks()) t.stop();
    void opened.ctx.close().catch(() => undefined);
    return;
  }
  session = opened;
  session.listener = listener;
  setView({ phase: 'listening' });
  window.addEventListener('keydown', onKeyDown, true);
  if (mode === 'take') {
    startRecording({ playAlong: false });
    if (!isRecording()) {
      stopMic();
      return;
    }
    session.taking = true;
  } else if (mode === 'step') {
    notify('Listening: sing or play a note and it is written at the cursor. Esc stops.');
  }
}

const WORKLET = `
class CadenzaMicTap extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Float32Array(${CHUNK}); this.n = 0; }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === ${CHUNK}) {
          this.port.postMessage({ samples: this.buf, end: currentTime + (i + 1) / sampleRate }, [this.buf.buffer]);
          this.buf = new Float32Array(${CHUNK});
          this.n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('cadenza-mic-tap', CadenzaMicTap);
`;

/** How long the audio clock may take to start, in milliseconds. */
const START_LIMIT_MS = 4000;
const NO_SOUND = 'The microphone could not be started, as the sound on this device did not start. Check that speakers or headphones are connected, reload the page, then press Start again.';
/** The audio clock never started: Firefox with no sound device waits for one for ever. */
class SilentClock extends Error {}

async function openSession(mode: MicUse, stream: MediaStream): Promise<Session> {
  const ctx = new AudioContext();
  if (ctx.state === 'suspended') {
    const resumed = ctx.resume().catch(() => undefined);
    await Promise.race([resumed, new Promise((done) => window.setTimeout(done, START_LIMIT_MS))]);
    if ((ctx.state as AudioContextState) === 'suspended') {
      void ctx.close().catch(() => undefined);
      throw new SilentClock();
    }
  }
  const source = ctx.createMediaStreamSource(stream);
  const track = stream.getAudioTracks()[0];
  const settings = (track?.getSettings?.() ?? {}) as MediaTrackSettings & { latency?: number };
  const s: Session = {
    mode,
    stream,
    ctx,
    nodes: [source],
    tracker: new NoteTracker({ refA: view.settings.refA }),
    ring: new Float32Array(WINDOW),
    filled: 0,
    taking: false,
    latency: typeof settings.latency === 'number' && settings.latency < 0.5 ? settings.latency : 0,
    lastPaint: 0,
  };
  let tap: AudioNode | null = null;
  if (ctx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    try {
      const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const node = new AudioWorkletNode(ctx, 'cadenza-mic-tap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
      node.port.onmessage = (e: MessageEvent<{ samples: Float32Array; end: number }>) => onChunk(s, e.data.samples, e.data.end);
      tap = node;
    } catch {
      tap = null;
    }
  }
  if (!tap) {
    // Older browsers: a ScriptProcessor does the same, on the main thread.
    const sp = ctx.createScriptProcessor(CHUNK, 1, 1);
    sp.onaudioprocess = (e) => onChunk(s, new Float32Array(e.inputBuffer.getChannelData(0)), e.playbackTime || ctx.currentTime);
    tap = sp;
  }
  // The tap writes silence; it is connected through so the browser keeps it running.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(tap);
  tap.connect(mute);
  mute.connect(ctx.destination);
  s.nodes.push(tap, mute);
  return s;
}

/** A chunk of sound from the microphone; `end` is when its last sample was taken, on the audio clock. */
function onChunk(s: Session, samples: Float32Array, end: number): void {
  if (session !== s) return;
  // Slide the window on.
  const n = samples.length;
  if (n >= WINDOW) s.ring.set(samples.subarray(n - WINDOW));
  else {
    s.ring.copyWithin(0, n);
    s.ring.set(samples, WINDOW - n);
  }
  s.filled = Math.min(WINDOW, s.filled + n);
  if (s.filled < WINDOW) return;
  // The window's centre on the audio clock, then on the performance.now() clock.
  const centre = end - WINDOW / 2 / s.ctx.sampleRate;
  const frame = frameOf(s.ring, s.ctx.sampleRate, centre);
  const events = s.tracker.push(frame);
  const toPerf = (ctxTime: number) => performance.now() - (s.ctx.currentTime - ctxTime + s.latency) * 1000;
  for (const e of events) heard(s, e, toPerf(e.time));

  // The take ended (Space, Esc, the Stop button or the end of the score): stop listening too.
  if (s.taking && !isRecording()) {
    stopMic();
    return;
  }
  // Repaint the meter and tuner at most every 50 ms.
  const now = performance.now();
  if (now - s.lastPaint >= 50 || events.length) {
    s.lastPaint = now;
    const db = frame.rms > 0 ? 20 * Math.log10(frame.rms) : -100;
    setView({ level: Math.max(0, Math.min(1, (db + 60) / 60)), reading: s.tracker.reading(), note: s.tracker.holding() });
  }
}

function heard(s: Session, e: TrackEvent, stampMs: number): void {
  // Tests (puppeteer with a fake microphone) can watch what is heard.
  const log = (window as unknown as { __cadenzaMicLog?: unknown[] }).__cadenzaMicLog;
  if (Array.isArray(log)) log.push({ ...e, stampMs });
  if (s.listener) {
    s.listener.note(e, stampMs);
    return;
  }
  if (s.mode === 'take') {
    if (s.taking) recordHeard(e.note, e.on, stampMs);
    return;
  }
  if (s.mode === 'step' && e.on) {
    if (enterHeardPitch(e.note)) setView({ written: view.written + 1 });
    else {
      notifyUser('Select a note or rest to write from, then sing or play again.');
    }
  }
}

/** Stop listening. A real-time take is written (one undo step), as when Record is stopped. */
export function stopMic(): void {
  pending++;
  const s = session;
  session = null;
  window.removeEventListener('keydown', onKeyDown, true);
  if (s) {
    // A note still sounding ends now.
    const ends = s.tracker.flush(s.ctx.currentTime);
    if (s.taking) {
      for (const e of ends) recordHeard(e.note, false);
      if (isRecording()) finishRecording();
    }
    for (const n of s.nodes) {
      try {
        n.disconnect();
      } catch {
        // Already disconnected.
      }
    }
    for (const t of s.stream.getTracks()) t.stop();
    void s.ctx.close().catch(() => undefined);
    if (s.mode === 'step' && view.written) notifyUser(`Wrote ${view.written} ${view.written === 1 ? 'note' : 'notes'} from the microphone.`);
  }
  setView({ phase: 'off', running: null, level: 0, reading: null, note: null });
  s?.listener?.ended();
}

/** The shortcut and the menu: start in the mode chosen, or stop. */
export function toggleMic(): void {
  if (micRunning()) stopMic();
  else void startMic();
}

/** Esc stops listening (in a take the recorder catches it first and the take ends). */
function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !session || session.taking || session.listener) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest?.('dialog[open]')) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  stopMic();
}
