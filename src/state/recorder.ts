/**
 * Live recording (Flexi-time), the part that runs in the browser: a count-in and click (and,
 * if wanted, the other instruments) from the selected bar, keys from a MIDI keyboard, the computer
 * keyboard or the on-screen piano collected with their times, the take redrawn every bar, and one
 * undo step for the whole take when it stops (Space, Esc, or the Record button again).
 * The thinking (pairing keys, quantising, voices, the hand split) is in io/recording.ts.
 */
import { useSyncExternalStore } from 'react';
import { player, SOUND_FAILED } from '../audio/player';
import type { QuantiseSettings, TakeEvent } from '../io/recording';
import { appendBars } from '../model/edit';
import { barNumber, clefAt, firstSelection, locate } from '../model/score';
import { ScoreClock } from '../model/timecode';
import type { Score } from '../model/types';
import { partShift } from '../model/written';
import { playbackStopHooks, stopPlayback } from './commands';
import { qwertyNote, QWERTY_HIGH_C, QWERTY_LOW_C } from './recordKeys';
import { store, type Snapshot } from './store';

export interface RecordSettings extends QuantiseSettings {
  /** Hear the other instruments while recording (the click always plays). */
  playAlong: boolean;
  /** On a piano, record into both staves, split by hand. */
  split: boolean;
}

/** The quantising part matches io/recording.ts's DEFAULT_QUANTISE (tests/recording.test.ts checks). */
export const DEFAULT_RECORD: RecordSettings = { grid: 16, triplets: true, playAlong: true, split: true };

// Bundle size: the take's arithmetic (io/recording.ts, with the MIDI file quantiser) is a chunk of
// its own, fetched when the page is idle after start or else at the first Record.
type Recording = typeof import('../io/recording');
let recording: Recording | null = null;
let loading: Promise<Recording> | null = null;

export function loadRecording(): Promise<Recording> {
  loading ??= import('../io/recording').then(
    (m) => (recording = m),
    (err: unknown) => {
      loading = null;
      throw err;
    },
  );
  return loading;
}

export interface RecorderView {
  phase: 'idle' | 'counting' | 'recording';
  settings: RecordSettings;
  /** The staff (or piano) being recorded into, the bar the take started at and the bar it has reached (shown numbers). */
  staff: string;
  fromBar: number;
  atBar: number;
  /** Keys played so far. */
  played: number;
  /** The C that the computer keyboard's A plays. */
  qwertyC: number;
}

const SETTINGS_KEY = 'cadenza:record:v1';
const HISTORY_LIMIT = 200;
/** Extra empty bars given to the click so a take can run past the end of the score. */
const RUN_ON_BARS = 64;

function loadSettings(): RecordSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Partial<RecordSettings>;
    return {
      grid: saved.grid === 8 ? 8 : 16,
      triplets: saved.triplets !== false,
      playAlong: saved.playAlong !== false,
      split: saved.split !== false,
    };
  } catch {
    return { ...DEFAULT_RECORD };
  }
}

let view: RecorderView = { phase: 'idle', settings: typeof localStorage === 'undefined' ? DEFAULT_RECORD : loadSettings(), staff: '', fromBar: 0, atBar: 0, played: 0, qwertyC: 60 };
const listeners = new Set<() => void>();

function setView(patch: Partial<RecorderView>): void {
  view = { ...view, ...patch };
  for (const l of listeners) l();
}

export function useRecorder(): RecorderView {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => view,
  );
}

export function isRecording(): boolean {
  return take !== null;
}

export function setRecordSettings(patch: Partial<RecordSettings>): void {
  setView({ settings: { ...view.settings, ...patch } });
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(view.settings));
  } catch {
    // A convenience only.
  }
}

interface Take {
  rec: Recording;
  original: Snapshot;
  partId: string;
  partIdx: number;
  fromBar: number;
  staves: string[];
  instrument: string;
  /** Semitones from a key to the note stored (a transposing part shown at written pitch). */
  transpose: number;
  speed: number;
  /** The first downbeat on the performance.now() clock, kept up to date from the audio clock (it may start late or drift). */
  startMs: number;
  /** Keys as played, timed from the first downbeat by the audio clock at the moment each was played. */
  events: TakeEvent[];
  clock: ScoreClock;
  shownBar: number;
  timer: number;
  /** Computer keys held, and the note each one started. */
  keys: Map<string, number>;
  /** On-screen piano keys held, by pointer. */
  pointers: Map<number, number>;
}

let take: Take | null = null;

/** Seconds of score time since the take's first downbeat. */
function now(t: Take, stampMs = performance.now()): number {
  return ((stampMs - t.startMs) / 1000) * t.speed;
}

/** Line the take up with the audio clock again (the click is what the player follows). */
function resync(t: Take): void {
  t.startMs = player.musicStart() ?? t.startMs;
}

function notify(text: string, kind: 'info' | 'error' = 'info'): void {
  store.set({ notice: { text, kind } });
}

/**
 * Start recording at the selected note's bar, into its staff. `playAlong` overrides the setting for
 * this take (the microphone records without the other instruments, which it would hear).
 */
export function startRecording(opts: { playAlong?: boolean } = {}): void {
  if (take) return;
  const rec = recording;
  if (!rec) {
    void loadRecording().then(
      () => startRecording(opts),
      () => notify('Recording could not be loaded. Check the connection and try again.', 'error'),
    );
    return;
  }
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection) {
    const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
    notify(`Select a bar to record into first: ${coarse ? 'tap' : 'click'} a note or rest on the staff.`);
    return;
  }
  if (s.playing) stopPlayback();
  const score = s.score;
  const partId = s.selection.partId;
  const part = score.parts[loc.partIdx];
  const fromBar = loc.measureIdx;
  const staves = rec.takeStaves(score, partId, view.settings.split);
  // The click runs on past the end of the score; the staves being recorded (and, if wanted, everyone else) are silent.
  const padded = appendBars(score, RUN_ON_BARS).score;
  const heard: Score = {
    ...padded,
    parts: padded.parts.map((p) => (staves.includes(p.id) || !(opts.playAlong ?? view.settings.playAlong) ? { ...p, muted: true } : p)),
  };
  // Muting goes through Part.muted, as the mixer's mute does; the practice solo still applies.
  const practice = { ...s.practice, loop: false, metronome: true, countIn: 1 };
  store.set({ playing: true, playhead: { time: 0, measureIdx: fromBar, tick: 0 }, range: null, rangeEnds: null, textEntry: null });
  player.play(
    heard,
    fromBar,
    (playhead) => store.set({ playhead }),
    (failed) => {
      // Without the audio clock the keys played have no times to be written at.
      if (failed && take) take.events = [];
      finishRecording();
      if (failed) notify(SOUND_FAILED, 'error');
    },
    practice,
  );
  const shift = partShift(score, partId, s.concertPitch);
  const bass = staves.length === 1 && clefAt(part, fromBar) === 'bass';
  take = {
    rec,
    original: { score, selection: s.selection },
    partId,
    partIdx: loc.partIdx,
    fromBar,
    staves,
    instrument: part.instrument,
    transpose: shift?.semitones ?? 0,
    speed: practice.speed > 0 ? practice.speed : 1,
    startMs: player.musicStart() ?? performance.now(),
    events: [],
    clock: new ScoreClock(score),
    shownBar: fromBar,
    timer: window.setInterval(tick, 150),
    keys: new Map(),
    pointers: new Map(),
  };
  playbackStopHooks.add(finishRecording);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', releaseAll);
  const name = staves.length > 1 ? `${part.name} (both hands)` : part.name;
  setView({ phase: 'counting', staff: name, fromBar: barNumber(score, fromBar), atBar: barNumber(score, fromBar), played: 0, qwertyC: bass ? 48 : 60 });
}

/** Redraw the take as each bar ends. */
function tick(): void {
  const t = take;
  if (!t) return;
  resync(t);
  const sec = now(t);
  if (sec < 0) return;
  if (view.phase === 'counting') setView({ phase: 'recording' });
  const bar = t.clock.positionAt(t.clock.secondsAt(t.fromBar) + sec).bar;
  const shownBarNo = barNumber(t.original.score, bar);
  if (shownBarNo !== view.atBar) setView({ atBar: shownBarNo });
  // Once a bar: drawing the score takes the page a moment, so not more often.
  if (bar > t.shownBar) {
    t.shownBar = bar;
    if (!t.events.length) return;
    const res = t.rec.recordTake(t.original.score, t.events, { partId: t.partId, fromBar: t.fromBar, quantise: view.settings, split: view.settings.split, until: sec, transpose: t.transpose });
    store.set({ score: res.score });
  }
}

/** Stop recording and write the take, as one undo step. */
export function finishRecording(): void {
  const t = take;
  if (!t) return;
  take = null;
  resync(t);
  const end = now(t);
  window.clearInterval(t.timer);
  playbackStopHooks.delete(finishRecording);
  window.removeEventListener('keydown', onKeyDown, true);
  window.removeEventListener('keyup', onKeyUp, true);
  window.removeEventListener('blur', releaseAll);
  if (store.get().playing) stopPlayback();
  else player.stop();
  setView({ phase: 'idle' });
  const res = t.rec.recordTake(t.original.score, t.events, { partId: t.partId, fromBar: t.fromBar, quantise: view.settings, split: view.settings.split, until: Math.max(0, end), transpose: t.transpose });
  const s = store.get();
  if (!res.notes) {
    store.set({ score: t.original.score, selection: t.original.selection, notice: { text: 'Nothing was played, so nothing was written.', kind: 'info' } });
    return;
  }
  const first = barNumber(res.score, res.firstBar);
  const last = barNumber(res.score, res.lastBar);
  const bars = first === last ? `bar ${first}` : `bars ${first}–${last}`;
  store.set({
    score: res.score,
    selection: firstSelection(res.score, t.partIdx, res.firstBar) ?? t.original.selection,
    past: [...s.past, t.original].slice(-HISTORY_LIMIT),
    future: [],
    coalesce: null,
    notice: { text: `Recorded ${res.notes} ${res.notes === 1 ? 'note' : 'notes'} into ${bars}. Undo takes back the whole take.`, kind: 'info' },
  });
}

export function toggleRecording(): void {
  if (take) finishRecording();
  else startRecording();
}

// --- Keys in ---------------------------------------------------------------------------------

/** A key pressed while recording, from any source. `stampMs` is on the performance.now() clock. */
export function recordNoteOn(note: number, vel = 90, stampMs?: number): void {
  const t = take;
  if (!t) return;
  resync(t);
  t.events.push({ time: now(t, stampMs), note, on: true, vel });
  player.liveNote(note + t.transpose, t.instrument);
  setView({ played: view.played + 1 });
}

export function recordNoteOff(note: number, stampMs?: number): void {
  const t = take;
  if (!t) return;
  resync(t);
  t.events.push({ time: now(t, stampMs), note, on: false });
}

/**
 * Microphone input: a note heard starting (`on`) or ending, at sounding pitch. Not played back
 * (the microphone would hear it); on a transposing part shown at written pitch the take adds the
 * transposition to every key, so it is taken off here first.
 */
export function recordHeard(sounding: number, on: boolean, stampMs?: number): void {
  const t = take;
  if (!t) return;
  resync(t);
  const note = sounding - t.transpose;
  t.events.push(on ? { time: now(t, stampMs), note, on: true, vel: 80 } : { time: now(t, stampMs), note, on: false });
  if (on) setView({ played: view.played + 1 });
}

/** On-screen piano: a key pressed and let go by one finger or the mouse. */
export function pianoDown(pointerId: number, note: number, stampMs?: number): void {
  if (!take) return;
  take.pointers.set(pointerId, note);
  recordNoteOn(note, 90, stampMs);
}

export function pianoUp(pointerId: number, stampMs?: number): void {
  const note = take?.pointers.get(pointerId);
  if (!take || note === undefined) return;
  take.pointers.delete(pointerId);
  recordNoteOff(note, stampMs);
}

function releaseAll(): void {
  const t = take;
  if (!t) return;
  for (const note of [...t.keys.values(), ...t.pointers.values()]) recordNoteOff(note);
  t.keys.clear();
  t.pointers.clear();
}

/** While recording, the keyboard is a piano: no shortcuts run (Space and Esc stop). */
function onKeyDown(e: KeyboardEvent): void {
  const t = take;
  if (!t) return;
  e.stopImmediatePropagation();
  if (e.key === ' ' || e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'f')) {
    e.preventDefault();
    finishRecording();
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (key === 'z' || key === 'x') {
    e.preventDefault();
    if (!e.repeat) setView({ qwertyC: Math.max(QWERTY_LOW_C, Math.min(QWERTY_HIGH_C, view.qwertyC + (key === 'z' ? -12 : 12))) });
    return;
  }
  const note = qwertyNote(key, view.qwertyC);
  if (note === null) return;
  e.preventDefault();
  if (e.repeat || t.keys.has(key)) return;
  t.keys.set(key, note);
  recordNoteOn(note, 90, stampOf(e));
}

function onKeyUp(e: KeyboardEvent): void {
  const t = take;
  if (!t) return;
  const key = e.key.toLowerCase();
  const note = t.keys.get(key);
  if (note === undefined) return;
  e.stopImmediatePropagation();
  t.keys.delete(key);
  recordNoteOff(note, stampOf(e));
}

/** When an input event happened, on the performance.now() clock (it may be handled a little later). */
function stampOf(e: Event): number | undefined {
  const t = e.timeStamp;
  return t > 0 && Math.abs(t - performance.now()) < 1000 ? t : undefined;
}
