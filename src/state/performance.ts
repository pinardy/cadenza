/**
 * Performance mode: the score full screen for reading on a stand, with page turns, setlists and
 * auto-scroll. This module holds whether it is on, the setlist being played, and the reader's
 * settings (kept in this browser). The score is locked while performing (see lockEdits).
 * The pure maths is in src/model/performance.ts; src/ui/PerformanceView.tsx draws it.
 */
import { useSyncExternalStore } from 'react';
import { clampScrollSpeed, type PageLayoutMode } from '../model/performance';
import { stepEntry, type Setlist } from '../model/setlists';
import { lockEdits, setView, stopPlayback } from './commands';
import { openScoreById, storedScoreIds } from './scores';
import { store } from './store';
// Pencil marks: no drawing on the stand.
import { getPencil, setPencil } from './pencilMarks';

export interface PerformSettings {
  /** Pages turned one at a time, or one long sheet that scrolls (and can scroll by itself). */
  mode: 'pages' | 'scroll';
  layout: PageLayoutMode;
  halfTurns: boolean;
  /** Auto-scroll speed, as a share of the written tempo. */
  scrollSpeed: number;
  /** Turn pages (or scroll) to keep up with playback. */
  follow: boolean;
}

export interface PerformState {
  on: boolean;
  /** The setlist being performed, and which of its entries is open. */
  setlist: Setlist | null;
  index: number;
  /** Where the score just opened starts: its first page, or its last (going back from the next score). */
  startAt: 'start' | 'end';
  /** Bumped each time a score opens, so the view goes to `startAt` again. */
  opened: number;
  settings: PerformSettings;
}

const SETTINGS_KEY = 'cadenza:perform:v1';
const DEFAULTS: PerformSettings = { mode: 'pages', layout: 'auto', halfTurns: false, scrollSpeed: 1, follow: true };

function loadSettings(): PerformSettings {
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(SETTINGS_KEY) ?? '{}') as Partial<PerformSettings>;
    return {
      mode: raw.mode === 'scroll' ? 'scroll' : 'pages',
      layout: raw.layout === 'one' || raw.layout === 'two' ? raw.layout : 'auto',
      halfTurns: !!raw.halfTurns,
      scrollSpeed: clampScrollSpeed(Number(raw.scrollSpeed ?? 1)),
      follow: raw.follow !== false,
    };
  } catch {
    return { ...DEFAULTS };
  }
}

let state: PerformState = { on: false, setlist: null, index: 0, startAt: 'start', opened: 0, settings: loadSettings() };
const listeners = new Set<() => void>();

function set(patch: Partial<PerformState>): void {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export const performStore = {
  get: (): PerformState => state,
  subscribe: (l: () => void): (() => void) => {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function usePerformance<T>(selector: (s: PerformState) => T): T {
  return useSyncExternalStore(performStore.subscribe, () => selector(state));
}

export function setPerformSettings(patch: Partial<PerformSettings>): void {
  const settings = { ...state.settings, ...patch };
  settings.scrollSpeed = clampScrollSpeed(settings.scrollSpeed);
  set({ settings });
  try {
    globalThis.localStorage?.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Settings are a convenience only.
  }
}

// --- Full screen and keeping the screen awake ------------------------------------------------------

/** Whether this tab asked for full screen (so leaving full screen, e.g. with Esc, ends performing). */
let wentFullscreen = false;

function enterFullscreen(): void {
  wentFullscreen = false;
  const el = typeof document !== 'undefined' ? document.documentElement : null;
  if (!el?.requestFullscreen || document.fullscreenElement) return;
  try {
    el.requestFullscreen({ navigationUI: 'hide' })
      .then(() => {
        wentFullscreen = true;
      })
      .catch(() => {
        // Not allowed (an iPhone, a frame): the app's own chrome is hidden instead.
      });
  } catch {
    // Old browsers throw instead of rejecting.
  }
}

function leaveFullscreen(): void {
  if (wentFullscreen && typeof document !== 'undefined' && document.fullscreenElement) void document.exitFullscreen?.().catch(() => undefined);
  wentFullscreen = false;
}

/** Leaving full screen by the browser's own means (Esc, a swipe) ends performing too. */
export function fullscreenLeft(): void {
  if (wentFullscreen && !document.fullscreenElement && state.on) {
    wentFullscreen = false;
    stopPerformance();
  }
}

// --- Starting and stopping ---------------------------------------------------------------------------

function begin(patch: Partial<PerformState>): void {
  lockEdits(true);
  // Typing boxes and passages mean nothing on the stand.
  store.set({ textEntry: null, freeEntry: null, range: null, rangeEnds: null, pencil: false });
  if (getPencil().on) setPencil({ on: false });
  if (!state.on) enterFullscreen();
  set({ on: true, startAt: 'start', opened: state.opened + 1, ...patch });
}

/** Perform the open score, in the view on screen (full score or a part). */
export function startPerformance(): void {
  begin({ setlist: null, index: 0 });
}

/** Perform a setlist from entry `index`. Returns false when none of its scores can be opened. */
export async function performSetlist(list: Setlist, index = 0): Promise<boolean> {
  const have = await storedScoreIds();
  const has = (id: string) => have.has(id);
  const first = list.entries[index] && has(list.entries[index].scoreId) ? index : stepEntry(list, index - 1, 1, has);
  if (first === null) {
    store.set({ notice: { text: 'None of the scores in this setlist are in your library any more.', kind: 'error' } });
    return false;
  }
  await openEntry(list, first);
  begin({ setlist: list, index: first });
  return true;
}

async function openEntry(list: Setlist, index: number): Promise<void> {
  const entry = list.entries[index];
  if (store.get().playing) stopPlayback();
  await openScoreById(entry.scoreId);
  const s = store.get();
  // A part that is no longer in the score shows the full score.
  if (entry.view && s.score.parts.some((p) => p.id === entry.view)) setView(entry.view);
  else if (s.view !== 'all') setView('all');
}

/**
 * Past the last page (dir 1) or before the first (dir -1) of a setlist's score: open the next or
 * previous one. Returns false when there is none (or no setlist).
 */
export async function stepSetlist(dir: 1 | -1): Promise<boolean> {
  const list = state.setlist;
  if (!list || !state.on) return false;
  const have = await storedScoreIds();
  const next = stepEntry(list, state.index, dir, (id) => have.has(id));
  if (next === null) return false;
  await openEntry(list, next);
  set({ index: next, startAt: dir > 0 ? 'start' : 'end', opened: state.opened + 1 });
  return true;
}

export function stopPerformance(): void {
  if (!state.on) return;
  lockEdits(false);
  leaveFullscreen();
  set({ on: false, setlist: null, index: 0 });
}

export function togglePerformance(): void {
  if (state.on) stopPerformance();
  else startPerformance();
}
