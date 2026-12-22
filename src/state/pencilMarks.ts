/**
 * Pencil marks: the on-screen state (pencil mode, the tool in hand, showing and printing marks) and
 * the actions the palette, the menu and the shortcut call. The marks themselves are kept in the
 * score (Measure.pencil, see model/pencil.ts), so adding or erasing one goes through
 * commands.applyScore and is undone like any other edit.
 */
import { useSyncExternalStore } from 'react';
import { layoutKeyOf } from '../model/layouts';
import { addMark, clearMarks, hasMarks, removeMarkIds, type PencilColour, type PencilMark, type PencilStamp } from '../model/pencil';
import { applyScore, offerUndo } from './commands/history';
import { store } from './store';

/** `write`: handwriting, strokes read as notes and rests (state/handwriting.ts), not kept as marks. */
export type PencilTool = 'pencil' | 'highlighter' | 'eraser' | 'stamp' | 'write';
/** Line thickness: fine, medium, bold. */
export type PencilSize = 0 | 1 | 2;

export interface PencilState {
  /** Pencil mode: touches and clicks on the score draw instead of selecting. */
  on: boolean;
  tool: PencilTool;
  colour: PencilColour;
  size: PencilSize;
  stamp: PencilStamp;
  /** Hide every mark (they stay in the score). Kept in this browser. */
  hidden: boolean;
  /** Show the parts' marks in the full score too. Kept in this browser. */
  partsInScore: boolean;
  /** Print (and export) pencil marks. Kept in this browser; on by default. */
  print: boolean;
}

const PREFS_KEY = 'cadenza:pencil:v1';
type Prefs = Partial<Omit<PencilState, 'on'>>;

function loadPrefs(): Prefs {
  try {
    return typeof localStorage === 'undefined' ? {} : (JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Prefs);
  } catch {
    return {};
  }
}

const prefs = loadPrefs();
const TOOLS: PencilTool[] = ['pencil', 'highlighter', 'eraser', 'stamp', 'write'];
const COLOURS: PencilColour[] = ['graphite', 'red', 'blue'];
let state: PencilState = {
  on: false,
  tool: TOOLS.includes(prefs.tool as PencilTool) ? (prefs.tool as PencilTool) : 'pencil',
  colour: COLOURS.includes(prefs.colour as PencilColour) ? (prefs.colour as PencilColour) : 'graphite',
  size: prefs.size === 0 || prefs.size === 2 ? prefs.size : 1,
  stamp: typeof prefs.stamp === 'string' ? prefs.stamp : 'circle',
  hidden: !!prefs.hidden,
  partsInScore: !!prefs.partsInScore,
  print: prefs.print !== false,
};
const listeners = new Set<() => void>();

export function getPencil(): PencilState {
  return state;
}

export function setPencil(patch: Partial<PencilState>): void {
  state = { ...state, ...patch };
  try {
    const { on: _on, ...keep } = state;
    void _on;
    localStorage.setItem(PREFS_KEY, JSON.stringify(keep));
  } catch {
    // Preferences are a convenience only.
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Subscribe a component to one slice of the pencil state (return a stored value, not a new object). */
export function usePencil<T>(selector: (s: PencilState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

// --- Actions ---------------------------------------------------------------------------------------

/** Pencil mode on or off. Turning it on shows hidden marks, and leaves note entry's Write mode. */
export function togglePencilMarks(): void {
  const on = !state.on;
  if (on && store.get().pencil) store.set({ pencil: false });
  setPencil(on ? { on, hidden: false } : { on });
}

export function choosePencilTool(tool: PencilTool): void {
  setPencil({ tool });
}

export function choosePencilStamp(stamp: PencilStamp): void {
  setPencil({ tool: 'stamp', stamp });
}

export function togglePencilHidden(): void {
  setPencil({ hidden: !state.hidden, on: state.hidden ? state.on : false });
}

/** The layout key of the view on screen: marks are drawn into it. */
export function currentMarkView(): string {
  const s = store.get();
  return layoutKeyOf(s.score, s.view);
}

/** Keep a new mark on a bar of a staff, as one undo step. */
export function commitMark(partId: string, measureIdx: number, mark: PencilMark): boolean {
  return applyScore(addMark(store.get().score, partId, measureIdx, mark));
}

/** Erase marks by id. One erasing gesture passes the same `gesture` key, so it undoes in one step. */
export function eraseMarks(ids: string[], gesture: string | null = null): boolean {
  return applyScore(removeMarkIds(store.get().score, ids), gesture);
}

/** Clear every mark of the view on screen. */
export function clearViewMarks(): void {
  const s = store.get();
  const view = layoutKeyOf(s.score, s.view);
  if (!applyScore(clearMarks(s.score, view))) store.set({ notice: { text: 'There are no pencil marks in this view.', kind: 'info' } });
  else offerUndo('Pencil marks cleared.', s.score);
}

/** True when the view on screen has marks of its own. */
export function viewHasMarks(): boolean {
  const s = store.get();
  return hasMarks(s.score, layoutKeyOf(s.score, s.view));
}
