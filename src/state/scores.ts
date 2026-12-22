/**
 * Connects the score library (library.ts) to the editor: start-up, switching scores, and the
 * actions of the Scores sheet. Each score keeps its own undo history, across reloads too (history.ts).
 */
import { download, fileStem, parseNative } from '../io/files';
import { firstSelection, locate, newScore } from '../model/score';
import { scoreText } from '../model/format';
import type { Score } from '../model/types';
import { stopPlayback } from './commands/shared';
import { setMeta } from './commands/structure';
import {
  copyTitle,
  indexedDbBackend,
  indexedDbSetlists,
  Library,
  memorySetlists,
  newId,
  openChannel,
  parseBackup,
  startLibrary,
  type ChannelLike,
  type LibraryBackend,
  type LibraryChange,
  type ScoreRecord,
  type SetlistBackend,
} from './library';
import type { Setlist } from '../model/setlists';
import { savedAtStart, savedAtStartOrigin, store } from './store';
import type { ScoreVersion } from '../model/versions';
import { decodeHistory, encodeHistory, fitHistory, indexedDbHistories, type HistoryBackend, type StoredHistory } from './history';
import type { EditorState } from './store';
import { keepStorage } from './persistence';

let library: Library | null = null;

function storage(): Storage | null {
  try {
    return localStorage;
  } catch {
    return null;
  }
}

function session(): Storage | null {
  try {
    return sessionStorage;
  } catch {
    return null;
  }
}

/** True when `score` is `before` with edits, which share the bars they leave alone; false when another score took its place. */
function madeFrom(score: Score, before: Score): boolean {
  if (score.bars === before.bars) return true;
  const kept = new Set(before.parts.flatMap((p) => p.measures));
  return score.parts.some((p) => p.measures.some((m) => kept.has(m)));
}

/** Start the library. With no IndexedDB the editor keeps one score in localStorage, as before. */
export async function startScores(
  backend: () => Promise<LibraryBackend> = () => indexedDbBackend(),
  channel: () => ChannelLike | null = openChannel,
  // Performance: setlists, in IndexedDB too (kept in memory for this visit if that fails).
  setlists: () => Promise<SetlistBackend> = () => indexedDbSetlists().catch(() => memorySetlists()),
  // Undo history kept across reloads, in IndexedDB too (none kept if that fails).
  undoHistories: () => Promise<HistoryBackend | null> = () => indexedDbHistories().catch(() => null),
): Promise<void> {
  const kv = storage();
  const shown = store.get().score;
  try {
    if (!kv) throw new Error('No localStorage.');
    const lib = new Library(await backend(), Date.now, await setlists());
    histories = await undoHistories().catch(() => null);
    const opening = await startLibrary(lib, kv, savedAtStart, () => newScore(), session(), savedAtStartOrigin);
    library = lib;
    lib.attach(channel());
    lib.onRemoteChange(onRemote);
    store.persist = persist;
    watchHistory();
    const { score } = store.get();
    synced = opening.score;
    if (score !== shown) {
      // Typed while the library was opening: what was typed stays, with its undo history. It is saved as
      // the score it was typed in, if that is the one opened; otherwise as one of its own, beside it.
      const same = !opening.stored || (madeFrom(score, shown) && JSON.stringify(shown) === JSON.stringify(opening.score));
      const id = same ? opening.id : newId();
      store.set({ scoreId: id, library: 'on' });
      persist(id, score);
    } else if (opening.score === score) {
      store.set({ scoreId: opening.id, library: 'on' });
      void loadHistory(opening.id, opening.score);
    } else switchTo(opening.id, opening.score, { library: 'on' });
    // Ask the browser not to clear the library when space runs low (src/state/persistence.ts).
    void keepStorage();
  } catch {
    library = null;
    histories = null;
    store.set({ library: 'off' });
  }
}

// --- Sync between tabs ---------------------------------------------------------------------------
//
// Every save, rename and delete is announced on a BroadcastChannel ('cadenza-library'). Other tabs
// refresh their Scores sheet. A tab showing a score that another tab saved reloads it when it has
// no edits of its own since its last save; otherwise it stops saving and asks: Reload (take the
// other tab's version) or Keep mine (save this tab's version as a copy). Saves are also checked
// against the version this tab last saw, so a missed message still can't overwrite another tab's
// work.

/** The open score as last saved to (or loaded from) its record by this tab. */
let synced: Score | null = null;
const changeListeners = new Set<() => void>();

/** Hear any change to the library made in another tab (or by a restore), to refresh a list. */
export function onLibraryChange(listener: () => void): () => void {
  changeListeners.add(listener);
  return () => changeListeners.delete(listener);
}

function changed(): void {
  changeListeners.forEach((l) => l());
}

function saveFailed(): void {
  // The quick copy (localStorage) is the only copy now: written at once, and at every save until the library works again.
  store.libraryFailed();
  store.set({ notice: { text: 'This score could not be saved in the browser. Save a file to keep it.', kind: 'error' } });
}

function persist(id: string, score: Score): void {
  const lib = library;
  if (!lib) return;
  lib
    .saveChecked(id, score)
    .then((res) => {
      store.libraryWorked();
      if ('conflict' in res) {
        if (id === store.get().scoreId) askAboutConflict(res.conflict);
      } else if (id === store.get().scoreId) synced = score;
    })
    .catch(saveFailed);
}

/** The open score has edits that are not in its record yet (or are being written). */
function hasOwnEdits(): boolean {
  return store.get().score !== synced;
}

function onRemote(change: LibraryChange): void {
  changed();
  const s = store.get();
  if (change.type === 'setlists') return;
  if (!library || change.id !== s.scoreId) return;
  if (change.type === 'deleted') {
    store.set({ notice: { text: 'This score was deleted in another tab. It stays open here and is saved again when you edit it.', kind: 'info' } });
    return;
  }
  if (library.seenVersion(change.id) === change.updatedAt || store.paused) return;
  // Unsaved edits here: saving now finds the other tab's version and asks what to do.
  if (hasOwnEdits()) store.saveNow();
  else void reloadOpen('Updated with changes made in another tab.');
}

/** Show the open score's record as it is now (another tab's version). */
async function reloadOpen(message: string | null): Promise<void> {
  const lib = library;
  const id = store.get().scoreId;
  if (!lib || !id) return;
  const before = store.get().score;
  const record = await lib.get(id);
  // Typed something meanwhile, or switched scores: the next save sorts it out.
  if (!record || store.get().scoreId !== id || (store.get().score !== before && !store.paused)) return;
  lib.adopt(record);
  synced = record.score;
  store.paused = false;
  // This tab's history no longer fits; the history saved with that version (if any) is loaded below.
  resetHistory(id);
  const s = store.get();
  if (s.playing) stopPlayback();
  const keep = s.selection && locate(record.score, s.selection) ? s.selection : firstSelection(record.score);
  store.setSaved({
    score: record.score,
    selection: keep,
    past: [],
    future: [],
    coalesce: null,
    textEntry: null,
    range: null,
    rangeEnds: null,
    notice: message ? { text: message, kind: 'info' } : null,
  });
  void loadHistory(id, record.score);
}

function askAboutConflict(theirs: ScoreRecord): void {
  if (store.paused) return;
  store.paused = true;
  const title = theirs.title.trim() || 'Untitled score';
  store.set({
    notice: {
      text: `“${title}” was changed in another tab. Reload to see that version, or keep yours as a copy.`,
      kind: 'error',
      actions: [
        { label: 'Reload', run: () => void reloadOpen(null) },
        { label: 'Keep mine', run: () => void keepMine() },
      ],
    },
  });
}

/** Keep this tab's version: it becomes a new score, "… (copy)"; the other tab's version stays as it is. */
export async function keepMine(open = true): Promise<ScoreRecord | undefined> {
  const lib = library;
  if (!lib || !store.paused) return undefined;
  const s = store.get();
  const score: Score = { ...s.score, title: copyTitle(s.score.title) };
  const id = newId();
  const record = await lib.create(score, id);
  if (open) {
    // Still paused while switching, so nothing is written to the other tab's record on the way.
    store.set({ scoreId: id, score, notice: { text: `Your version is saved as “${score.title}”. The other tab's version is unchanged.`, kind: 'info' } });
    synced = score;
  }
  store.paused = false;
  store.saveNow();
  changed();
  return record;
}

/** Show another score: fresh undo history, cursor at the start. */
function switchTo(id: string, score: Score, extra: Parameters<typeof store.set>[0] = {}): void {
  // Leaving a score that waits on Reload / Keep mine: keep this tab's version as a copy, so nothing is lost.
  if (store.paused) void keepMine(false);
  if (store.get().playing) stopPlayback();
  synced = score;
  store.set({
    scoreId: id,
    score,
    selection: firstSelection(score),
    past: [],
    future: [],
    coalesce: null,
    view: 'all',
    textEntry: null,
    notice: null,
    // A passage selected in the score being left means nothing in the next one.
    range: null,
    rangeEnds: null,
    ...extra,
  });
  void loadHistory(id, score);
}

/**
 * Add a score to the library and open it (new score, the example, an imported file).
 * Returns false when the library is off, so the caller replaces the open score as before.
 */
export function openInLibrary(score: Score, message?: string): boolean {
  if (!library) return false;
  const id = newId();
  // Write the record first: switching saves the score being left, and both writes queue in order.
  const created = library.create(score, id);
  switchTo(id, score, message ? { notice: { text: message, kind: 'info' } } : {});
  created.catch(() => store.set({ notice: { text: 'This score could not be added to your scores.', kind: 'error' } }));
  return true;
}

/** Every stored score, most recently edited first (the open one with its latest changes saved). */
export async function listScores(): Promise<ScoreRecord[]> {
  if (!library) return [];
  store.saveNow();
  return library.list();
}

export async function openScoreById(id: string): Promise<void> {
  if (!library || id === store.get().scoreId) return;
  const record = await library.get(id);
  if (record) {
    library.adopt(record);
    switchTo(record.id, record.score);
  }
}

export async function renameScore(id: string, title: string): Promise<void> {
  if (!library || id === store.get().scoreId) {
    setMeta({ title });
    store.saveNow();
  } else await library.rename(id, title);
}

export async function duplicateScore(id: string): Promise<ScoreRecord | undefined> {
  if (!library) return undefined;
  store.saveNow();
  return library.duplicate(id);
}

export interface Removed {
  record: ScoreRecord;
  wasOpen: boolean;
  /** Its undo history, put back with it. */
  history?: StoredHistory;
}

/** Delete a score. If it was open, the most recently edited other score opens (or a fresh one). */
export async function deleteScore(id: string): Promise<Removed | undefined> {
  if (!library) return undefined;
  const wasOpen = id === store.get().scoreId;
  if (wasOpen) {
    store.saveNow();
    flushHistory();
  }
  const history = await takeHistory(id);
  const record = await library.remove(id);
  if (!record) return undefined;
  if (wasOpen) {
    const [next] = await library.list();
    if (next) library.adopt(next);
    if (next) switchTo(next.id, next.score);
    else switchTo(newId(), newScore());
  }
  return { record, wasOpen, ...(history ? { history } : {}) };
}

/** Undo a delete: the score comes back as it was, and opens again if it was open. */
export async function restoreScore({ record, wasOpen, history }: Removed): Promise<void> {
  if (!library) return;
  await library.restore(record);
  if (history) await histories?.put(history).catch(() => undefined);
  if (wasOpen) switchTo(record.id, record.score);
}

export async function exportScore(score: Score, kind: 'file' | 'musicxml'): Promise<void> {
  if (kind === 'file') return download(`${fileStem(score)}.cadenza.json`, scoreText(score), 'application/json');
  // MusicXML export is a chunk of its own, fetched when first used.
  const { toMusicXml } = await import('../io/musicxmlExport');
  download(`${fileStem(score)}.musicxml`, toMusicXml(score), 'application/vnd.recordare.musicxml+xml');
}

// --- Folder sync: the library kept in a folder (folderLink.ts) ------------------------------------

/** The library, for the folder sync (null with the library off). */
export function openLibrary(): Library | null {
  return library;
}

/** The folder sync changed these records: lists refresh, and the open score follows (or asks, with edits of its own). */
export async function afterFolderSync(ids: string[]): Promise<void> {
  if (!ids.length) return;
  changed();
  const open = store.get().scoreId;
  if (!open || !ids.includes(open) || store.paused) return;
  if (hasOwnEdits()) store.saveNow();
  else await reloadOpen('Updated from the folder.');
}

// --- Backup: every score in one file, for moving to another device --------------------------------

/** "Cadenza scores 2026-12-18.cadenza-library.json". */
export function backupFileName(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `Cadenza scores ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.cadenza-library.json`;
}

/** Download every score as one file. Returns how many scores it holds. */
export async function backupScores(): Promise<number> {
  if (!library) return 0;
  store.saveNow();
  const backup = await library.backup();
  download(backupFileName(), JSON.stringify(backup), 'application/json');
  return backup.scores.length;
}

export interface RestoreSummary {
  added: number;
  replaced: number;
  skipped: number;
  damaged: number;
  /** Left out as they need a newer version of the app. */
  newer?: number;
  /** Performance: setlists added or replaced. */
  setlists?: number;
}

/** Add the scores of a backup file to the library (see Library.restoreBackup for the rules). */
export async function restoreScores(source: string): Promise<RestoreSummary> {
  if (!library) throw new Error('This browser is not keeping a score library, so a backup cannot be restored here.');
  store.saveNow();
  const { backup, damaged, newer } = parseBackup(source, (score) => parseNative(JSON.stringify(score)));
  const report = await library.restoreBackup(backup);
  changed();
  // The open score came back newer from the backup: show it (or ask, if there are edits here).
  const open = store.get().scoreId;
  if (open && report.replaced.includes(open)) {
    if (hasOwnEdits()) store.saveNow();
    else await reloadOpen(null);
  }
  return { added: report.added.length, replaced: report.replaced.length, skipped: report.skipped.length, damaged, ...(newer ? { newer } : {}), ...(report.setlists ? { setlists: report.setlists } : {}) };
}

/** "Added 3 scores. Replaced 1 with a newer copy. Skipped 2 already here." */
export function restoreMessage(r: RestoreSummary): string {
  const n = (k: number) => `${k} score${k === 1 ? '' : 's'}`;
  const parts: string[] = [];
  if (r.added) parts.push(`Added ${n(r.added)}.`);
  if (r.replaced) parts.push(`Replaced ${n(r.replaced)} with a newer copy from the backup.`);
  if (r.skipped) parts.push(`Skipped ${n(r.skipped)} already here (same or newer).`);
  if (r.damaged) parts.push(`Left out ${n(r.damaged)} that could not be read.`);
  if (r.newer) parts.push(`Left out ${n(r.newer)} made with a newer version of Cadenza: update the app (reload it while online), then restore again.`);
  if (r.setlists) parts.push(`Restored ${r.setlists} setlist${r.setlists === 1 ? '' : 's'}.`);
  return parts.join(' ') || 'The backup has no scores.';
}

// --- Review: versions of the open score ----------------------------------------------------------
//
// Versions are kept on the open score's library record (see Library.addVersion). With the library
// off (no IndexedDB) there is nowhere to keep them.

/** True when versions can be kept (the library is on). */
export function canKeepVersions(): boolean {
  return !!library;
}

/** The open score's versions, oldest first. */
export async function listVersions(): Promise<ScoreVersion[]> {
  const id = store.get().scoreId;
  if (!library || !id) return [];
  return library.versions(id);
}

/** Keep the open score as it is now as a version called `name`. */
export async function saveVersion(name: string, auto = false): Promise<ScoreVersion | null> {
  const lib = library;
  const { scoreId, score } = store.get();
  if (!lib || !scoreId) return null;
  store.saveNow();
  const version: ScoreVersion = { id: newId(), name: name.trim() || 'Version', at: Date.now(), ...(auto ? { auto: true } : {}), score };
  await lib.addVersion(scoreId, version, score);
  changed();
  return version;
}

/** Delete a version of the open score; it comes back so it can be put back. */
export async function deleteVersion(versionId: string): Promise<ScoreVersion | undefined> {
  const id = store.get().scoreId;
  if (!library || !id) return undefined;
  const gone = await library.removeVersion(id, versionId);
  changed();
  return gone;
}

/** Put a deleted version back. */
export async function putBackVersion(version: ScoreVersion): Promise<void> {
  const { scoreId, score } = store.get();
  if (!library || !scoreId) return;
  await library.addVersion(scoreId, version, score);
  changed();
}

export async function renameVersion(versionId: string, name: string): Promise<void> {
  const id = store.get().scoreId;
  if (!library || !id) return;
  await library.renameVersion(id, versionId, name.trim() || 'Version');
  changed();
}

// --- Performance: setlists -------------------------------------------------------------------------

/** True when setlists can be kept (the library is on). */
export function canKeepSetlists(): boolean {
  return !!library;
}

export async function listSetlists(): Promise<Setlist[]> {
  return library ? library.setlists() : [];
}

export async function saveSetlist(list: Setlist): Promise<void> {
  if (!library) return;
  await library.saveSetlist(list);
  changed();
}

export async function deleteSetlist(id: string): Promise<Setlist | undefined> {
  if (!library) return undefined;
  const gone = await library.removeSetlist(id);
  changed();
  return gone;
}

/** The ids of every stored score (to tell which setlist entries can still be opened). */
export async function storedScoreIds(): Promise<Set<string>> {
  if (!library) return new Set();
  store.saveNow();
  return new Set((await library.list()).map((r) => r.id));
}

// --- Undo history across reloads -----------------------------------------------------------------
//
// The open score's undo history is written to its own record (history.ts) a moment after it
// changes, once the score itself is saved (the score saves after 400 ms), when the browser is idle,
// and when the page is hidden. Opening a score (or reloading the page) brings its history back if
// it still fits the score as stored. Nothing is kept with the library off, nor while another tab's
// version waits on Reload / Keep mine. Copies and backups start without history.

let histories: HistoryBackend | null = null;
const HISTORY_DELAY = 800;

/** The history as last written or loaded, by score: unchanged histories are not written again. */
let kept: { id: string | null; score: Score | null; past: EditorState['past']; future: EditorState['future'] } = { id: null, score: null, past: [], future: [] };
/** The state to write, and the timer that writes it. */
let pending: EditorState | null = null;
let historyTimer: ReturnType<typeof setTimeout> | null = null;
let watching = false;

const sameList = (a: unknown[], b: unknown[]) => a === b || (!a.length && !b.length);

function watchHistory(): void {
  if (watching || !histories) return;
  watching = true;
  let last = store.get();
  store.subscribe(() => {
    const s = store.get();
    if (s.scoreId !== last.scoreId) {
      // Leaving a score: its history is written now. The next score's stored history is not known yet.
      flushHistory();
      kept = { id: s.scoreId, score: s.score, past: [], future: [] };
    }
    last = s;
    // A change to the score outside undo (the mixer, an empty extra voice closing) moves the history's present too.
    const moved = s.score !== kept.score && (s.past.length > 0 || s.future.length > 0);
    if (s.scoreId && (moved || !sameList(s.past, kept.past) || !sameList(s.future, kept.future))) {
      pending = s;
      if (historyTimer !== null) clearTimeout(historyTimer);
      historyTimer = setTimeout(whenIdle, HISTORY_DELAY);
    }
  });
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushHistory);
    // A hidden page can be ended without a pagehide (phones): written when it is hidden, too.
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushHistory();
    });
  }
}

function whenIdle(): void {
  const idle = (globalThis as { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(flushHistory, { timeout: 1000 });
  else flushHistory();
}

/** Write the pending history now (if any). */
export function flushHistory(): void {
  if (historyTimer !== null) clearTimeout(historyTimer);
  historyTimer = null;
  const s = pending;
  pending = null;
  const backend = histories;
  if (!s || !s.scoreId || !backend || store.paused) return;
  if (kept.id === s.scoreId) kept = { id: s.scoreId, score: s.score, past: s.past, future: s.future };
  const write = !s.past.length && !s.future.length ? backend.delete(s.scoreId) : backend.put(encodeHistory(s.scoreId, { present: { score: s.score, selection: s.selection }, past: s.past, future: s.future }));
  // Undo history is a convenience: a failed write only means a fresh history after a reload.
  write.catch(() => undefined);
}

/** The open score was replaced by its stored version: forget the pending write, nothing to save. */
function resetHistory(id: string): void {
  if (pending?.scoreId === id) pending = null;
  kept = { id, score: null, past: [], future: [] };
}

/** Bring back a score's stored history, if the score is still as opened and nothing was undone or edited since. */
async function loadHistory(id: string, score: Score): Promise<void> {
  const backend = histories;
  if (!backend) return;
  const stored = await backend.get(id).catch(() => undefined);
  const s = store.get();
  if (!stored || s.scoreId !== id || s.score !== score || s.past.length || s.future.length) return;
  const history = decodeHistory(stored);
  const fit = history && fitHistory(history, score, s.selection);
  // Damaged, or written for another version of the score: dropped (it is overwritten at the next edit).
  if (!fit) return;
  kept = { id, score, past: fit.past, future: fit.future };
  store.set({ past: fit.past, future: fit.future, coalesce: null });
}

/** Remove a score's stored history, handing it back (for undoing a delete). */
async function takeHistory(id: string): Promise<StoredHistory | undefined> {
  const backend = histories;
  if (!backend) return undefined;
  if (pending?.scoreId === id) pending = null;
  const stored = await backend.get(id).catch(() => undefined);
  await backend.delete(id).catch(() => undefined);
  return stored;
}
