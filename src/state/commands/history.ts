/** Undo and redo, and whole-score changes committed from outside the editor (versions, comments). */
import { firstSelection } from '../../model/score';
import type { Score } from '../../model/types';
import { store, type Snapshot } from '../store';
import { HISTORY_LIMIT, NO_RANGE, apply, editsAreLocked, stopPlayback, validSelection } from './shared';

/** Go back to an earlier (or forward to a later) snapshot; the history lists are already updated. */
function restore(snap: Snapshot, past: Snapshot[], future: Snapshot[]): void {
  if (editsAreLocked()) return;
  if (store.get().playing) stopPlayback();
  const selection = validSelection(snap.score, snap.selection) ?? firstSelection(snap.score);
  // Playback mix: the mixer is a setting, not an edit, so undo keeps the current one.
  const mix = store.get().score.mix;
  const score = snap.score.mix === mix ? snap.score : { ...snap.score, mix };
  store.set({ score, selection, past, future, coalesce: null, ...NO_RANGE });
}

export function undo(): void {
  const s = store.get();
  const last = s.past[s.past.length - 1];
  if (last) restore(last, s.past.slice(0, -1), [{ score: s.score, selection: s.selection }, ...s.future]);
}

export function redo(): void {
  const s = store.get();
  const next = s.future[0];
  if (next) restore(next, [...s.past, { score: s.score, selection: s.selection }], s.future.slice(1));
}

// --- Review: versions, comments, timeline ------------------------------------------------------
// Hooks for src/state/review.ts (the versions sheet, comments and the timeline).

/** Commit a whole-score change (a comment added or edited) as one undo step, keeping the selection. */
export function applyScore(score: Score | null, coalesce: string | null = null): boolean {
  return !!score && apply({ score, selection: store.get().selection }, coalesce);
}

/** Replace the open score with another (a restored version), as one undo step. */
export function replaceScore(score: Score, message?: string): void {
  const s = store.get();
  if (s.playing) stopPlayback();
  const next: Score = { ...score, id: s.score.id };
  const past = [...s.past, { score: s.score, selection: s.selection }].slice(-HISTORY_LIMIT);
  const selection = validSelection(next, s.selection) ?? firstSelection(next);
  const view = s.view === 'all' || next.parts.some((p) => p.id === s.view) ? s.view : 'all';
  store.set({ score: next, selection, past, future: [], coalesce: null, view, ...NO_RANGE, freeText: null, notice: message ? { text: message, kind: 'info' } : s.notice });
}

/**
 * After something was taken away (a bar, an instrument, every break): say so, with Undo beside it,
 * so the way back is where the eye already is. Nothing is said when `before` is still the score.
 */
export function offerUndo(text: string, before: Score): void {
  if (store.get().score === before) return;
  store.set({ notice: { text, kind: 'info', brief: true, actions: [{ label: 'Undo', run: undo }] } });
}
