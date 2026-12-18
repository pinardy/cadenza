/**
 * Review tools: versions, comments and the timeline. Their on-screen state lives here (not in the
 * editor store), with the actions that buttons and shortcuts call. Edits to comments go through
 * commands.applyScore, so they are undoable; versions are kept in the library (scores.ts).
 */
import { useSyncExternalStore } from 'react';
import { addComment, findComment, initials, removeComment, updateComment } from '../model/comments';
import { locate } from '../model/score';
import { diffScores, nextVersionName, type BarChange, type ScoreDiff, type ScoreVersion } from '../model/versions';
import { newId } from './library';
import { applyScore, goToBar, replaceScore, select } from './commands';
import { canKeepVersions, deleteVersion, listVersions, putBackVersion, saveVersion } from './scores';
import { store } from './store';

export type ReviewSheet = 'versions' | 'comments';

/** A comment being written or edited: an existing one (id), or a new one at a bar of a staff. */
export type CommentEdit = { id: string } | { bar: number; partId: string; eventId?: string };

export interface ReviewState {
  /** The Versions sheet is open, on this tab. */
  sheet: ReviewSheet | null;
  /** The "Save version" box is open. */
  naming: boolean;
  /** The timeline strip is showing. Kept in this browser. */
  timeline: boolean;
  /** Comparing the open score with this version: changed bars are tinted. */
  compare: ScoreVersion | null;
  /** A version shown read-only. */
  preview: ScoreVersion | null;
  /** The comment box open in the score. */
  editing: CommentEdit | null;
  /** Your name, for the initials on comments. Kept in this browser. */
  author: string;
  /** Print comments as a list after the music. Kept in this browser. */
  printComments: boolean;
  /** Show resolved comments in the score too. */
  showResolved: boolean;
}

const PREFS_KEY = 'cadenza:review:v1';

function loadPrefs(): Partial<Pick<ReviewState, 'timeline' | 'author' | 'printComments' | 'showResolved'>> {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<ReviewState>;
  } catch {
    return {};
  }
}

const prefs = typeof localStorage === 'undefined' ? {} : loadPrefs();
let state: ReviewState = {
  sheet: null,
  naming: false,
  timeline: !!prefs.timeline,
  compare: null,
  preview: null,
  editing: null,
  author: typeof prefs.author === 'string' ? prefs.author : '',
  printComments: !!prefs.printComments,
  showResolved: !!prefs.showResolved,
};
const listeners = new Set<() => void>();

export function getReview(): ReviewState {
  return state;
}

export function setReview(patch: Partial<ReviewState>): void {
  const prev = state;
  state = { ...state, ...patch };
  if (state.timeline !== prev.timeline || state.author !== prev.author || state.printComments !== prev.printComments || state.showResolved !== prev.showResolved) {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ timeline: state.timeline, author: state.author, printComments: state.printComments, showResolved: state.showResolved }));
    } catch {
      // Preferences are a convenience only.
    }
  }
  listeners.forEach((l) => l());
}

function subscribe(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Subscribe a component to a slice of review state (return stored values, not new objects). */
export function useReview<T>(selector: (s: ReviewState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state));
}

function notify(text: string, kind: 'info' | 'error' = 'info'): void {
  store.set({ notice: { text, kind } });
}

// --- Opening things ---------------------------------------------------------------------------------

export function openReview(sheet: ReviewSheet = 'versions'): void {
  setReview({ sheet, editing: null });
}

export function closeReview(): void {
  setReview({ sheet: null });
}

/** Ctrl + Alt + S: name and keep a version of the score. */
export function saveVersionPrompt(): void {
  if (!canKeepVersions()) {
    notify('This browser is not keeping a score library, so versions cannot be saved here. Save a copy as a file instead.', 'error');
    return;
  }
  setReview({ naming: true });
}

/** Ctrl + Alt + M: show or hide the timeline. */
export function toggleTimeline(): void {
  setReview({ timeline: !state.timeline });
}

// --- Versions ----------------------------------------------------------------------------------------

export async function keepVersion(name: string): Promise<void> {
  setReview({ naming: false });
  try {
    const v = await saveVersion(name);
    if (v) notify(`Saved version “${v.name}”.`);
  } catch {
    notify('This version could not be saved.', 'error');
  }
}

/** A default name for the next version. */
export async function suggestVersionName(): Promise<string> {
  return nextVersionName(await listVersions().catch(() => []));
}

/**
 * Make a version the open score. The score as it was is kept first as an automatic version, and
 * the change is one undo step.
 */
export async function restoreVersion(v: ScoreVersion): Promise<void> {
  try {
    await saveVersion(`Before restoring “${v.name}”`, true);
  } catch {
    notify('The score as it is could not be kept as a version, so nothing was restored.', 'error');
    return;
  }
  setReview({ preview: null, compare: null, sheet: null });
  replaceScore(v.score, `Restored “${v.name}”. The score as it was is kept as a version. Undo puts it back.`);
}

export async function removeVersion(v: ScoreVersion): Promise<void> {
  const gone = await deleteVersion(v.id);
  if (state.compare?.id === v.id) setReview({ compare: null });
  if (gone) {
    store.set({
      notice: { text: `Deleted version “${v.name}”.`, kind: 'info', actions: [{ label: 'Undo', run: () => void putBackVersion(gone) }] },
    });
  }
}

export function compareWith(v: ScoreVersion | null): void {
  setReview({ compare: v, preview: null });
}

/** The comparison of the compared version with the open score, cached per pair of scores. */
let diffCache: { before: unknown; after: unknown; diff: ScoreDiff } | null = null;
export function currentDiff(): ScoreDiff | null {
  const v = state.compare;
  if (!v) return null;
  const after = store.get().score;
  if (diffCache && diffCache.before === v.score && diffCache.after === after) return diffCache.diff;
  diffCache = { before: v.score, after, diff: diffScores(v.score, after) };
  return diffCache.diff;
}

/** Show a change: the cursor goes to its bar, on its staff. */
export function goToChange(change: BarChange): void {
  setReview({ sheet: null });
  goToBar(change.bar, change.partId ?? undefined);
}

// --- Comments ----------------------------------------------------------------------------------------

/** Alt + C: write a comment on the selected note's bar and staff. */
export function addCommentHere(): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection) {
    notify('Select a note or rest first, then add a comment to its bar.');
    return;
  }
  setReview({ editing: { bar: loc.measureIdx, partId: s.selection.partId, eventId: s.selection.eventId }, sheet: null });
}

export function editComment(id: string | null): void {
  setReview({ editing: id ? { id } : null });
}

/** Save the text of the comment being written (a new one is added; empty text on a new one adds nothing). */
export function commitComment(text: string): void {
  const edit = state.editing;
  setReview({ editing: null });
  if (!edit) return;
  const score = store.get().score;
  if ('id' in edit) {
    const found = findComment(score, edit.id);
    if (found && found.comment.text !== text) applyScore(updateComment(score, edit.id, { text }));
    return;
  }
  if (!text.trim()) return;
  applyScore(addComment(score, edit.bar, { id: newId(), partId: edit.partId, ...(edit.eventId ? { eventId: edit.eventId } : {}), text: text.trim(), author: initials(state.author), at: Date.now() }));
}

export function resolveComment(id: string, resolved: boolean): void {
  applyScore(updateComment(store.get().score, id, { resolved }));
}

export function deleteComment(id: string): void {
  if (state.editing && 'id' in state.editing && state.editing.id === id) setReview({ editing: null });
  if (applyScore(removeComment(store.get().score, id))) notify('Comment deleted. Undo brings it back.');
}

/** Go to a comment in the score and open it. */
export function goToComment(id: string): void {
  const found = findComment(store.get().score, id);
  if (!found) return;
  setReview({ sheet: null });
  const event = found.comment.eventId;
  const sel = event ? { partId: found.comment.partId, eventId: event } : null;
  if (sel && locate(store.get().score, sel)) select(sel);
  else goToBar(found.bar, found.comment.partId);
  setReview({ editing: { id } });
}
