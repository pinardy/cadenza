/**
 * Keeping the score library in a folder on the computer (say one inside Dropbox or iCloud Drive,
 * which then carries the scores to other devices). Chosen in the Scores sheet's footer; only where
 * the browser can write to folders (src/io/folderAccess.ts).
 *
 * The folder and the library are brought in step (folderSyncRun.ts) when the folder is chosen, when
 * the app opens, when the window comes back to the front, a moment after a score is saved, and on
 * Sync now. After a reload the browser may want to be asked again before the folder can be used:
 * that takes a click, so the footer then shows Reconnect folder and nothing is asked unprompted.
 */
import { useSyncExternalStore } from 'react';
import { askFolderPermission, canUseFolder, folderOf, folderPermission, keepForFolder, keptForFolder, pickFolder, type FolderHandle } from '../io/folderAccess';
import type { SyncState } from './folderSync';
import { syncMessage, syncOnce } from './folderSyncRun';
import { newId } from './library';
import { afterFolderSync, openLibrary } from './scores';
import { store } from './store';

export interface FolderStatus {
  /** False where the browser cannot keep scores in a folder: nothing about folders is shown. */
  supported: boolean;
  /** The chosen folder's name, or null when none is. */
  folder: string | null;
  /** The browser wants to be asked again before the folder can be used. */
  needsPermission: boolean;
  busy: boolean;
  /** What the last sync did, or what went wrong. */
  note: { text: string; error?: boolean } | null;
}

let status: FolderStatus = { supported: canUseFolder(), folder: null, needsPermission: false, busy: false, note: null };
const listeners = new Set<() => void>();

function set(patch: Partial<FolderStatus>): void {
  status = { ...status, ...patch };
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function folderStatus(): FolderStatus {
  return status;
}

export function useFolderStatus(): FolderStatus {
  return useSyncExternalStore(subscribe, folderStatus, folderStatus);
}

let handle: FolderHandle | null = null;
/** A sync was asked for while one ran: run once more after it. */
let again = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastRun = 0;

/** After a save, wait for the typing to pause before writing the file. */
const SAVE_DELAY = 2000;
/** Coming back to the window does not sync more often than this. */
const FOCUS_GAP = 5000;

/** One tab syncs at a time (two would both bring in the same new file). */
async function alone<T>(task: () => Promise<T>): Promise<T> {
  const locks = (globalThis.navigator as { locks?: { request<R>(name: string, run: () => Promise<R>): Promise<R> } } | undefined)?.locks;
  return locks ? locks.request('cadenza-folder-sync', task) : task();
}

function problem(err: unknown, name: string): string {
  if (err instanceof DOMException && err.name === 'NotFoundError') return `The folder “${name}” could not be found (moved, renamed or deleted?). Choose the folder again to go on.`;
  return `The folder “${name}” could not be brought in step${err instanceof Error && err.message ? `: ${err.message}` : '.'}`;
}

/**
 * Bring the folder and the library in step. `quiet` (not asked for by a click): says something only
 * when something happened.
 */
async function sync(quiet: boolean): Promise<void> {
  const folder = handle;
  const library = openLibrary();
  if (!folder || !library || status.needsPermission) return;
  if (status.busy) {
    again = true;
    return;
  }
  if (timer !== null) clearTimeout(timer);
  timer = null;
  set({ busy: true });
  try {
    if ((await folderPermission(folder)) !== 'granted') {
      set({ needsPermission: true, note: null });
      return;
    }
    // The open score's latest edits are in its record before the records are compared.
    store.saveNow();
    const report = await alone(async () => {
      // Another tab stopped using the folder: so does this one.
      if (!(await keptForFolder<FolderHandle>('handle'))) return null;
      const state = (await keptForFolder<SyncState>('state')) ?? { entries: [] };
      const done = await syncOnce(folderOf(folder), library, state, { newId });
      await keepForFolder('state', done.state);
      return done.report;
    });
    if (!report) {
      handle = null;
      set({ folder: null, needsPermission: false, note: null });
      return;
    }
    lastRun = Date.now();
    await afterFolderSync(report.changed);
    const text = syncMessage(report);
    if (text) set({ note: { text, error: report.failed > 0 } });
    else if (!quiet) set({ note: { text: `The folder “${folder.name}” and your scores are in step.` } });
    else if (status.note?.error) set({ note: null });
    // A conflict found in the background shows over the score too, not only in the Scores sheet.
    if (quiet && report.conflicts.length) store.set({ notice: { text: syncMessage({ ...report, written: 0, added: 0, updated: 0, unreadable: 0, newer: 0, failed: 0 }), kind: 'info' } });
  } catch (err) {
    if (err instanceof DOMException && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) set({ needsPermission: true, note: null });
    else set({ note: { text: problem(err, folder.name), error: true } });
  } finally {
    set({ busy: false });
    if (again) {
      again = false;
      later(SAVE_DELAY);
    }
  }
}

function later(delay: number): void {
  if (!handle || status.needsPermission) return;
  if (timer !== null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void sync(true);
  }, delay);
}

let started: Promise<void> | null = null;

/** At start-up: use the folder chosen on an earlier visit, if the browser still allows it without asking. */
export function startFolderSync(): Promise<void> {
  started ??= (async () => {
    if (!status.supported) return;
    const library = openLibrary();
    if (!library) return;
    // A score saved, renamed or deleted here: its file follows once the typing pauses. The sync's own changes do not count.
    library.onLocalChange(() => {
      if (!status.busy) later(SAVE_DELAY);
    });
    // Back at the window: another device (or the person) may have changed the folder meanwhile.
    const back = () => {
      if (document.visibilityState !== 'visible' || Date.now() - lastRun < FOCUS_GAP) return;
      // A folder chosen in another tab meanwhile is used here too.
      if (handle) void sync(true);
      else void adopt();
    };
    window.addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    await adopt();
  })();
  return started;
}

/** Use the folder kept from an earlier visit (or chosen in another tab), if there is one. */
async function adopt(): Promise<void> {
  lastRun = Date.now();
  const kept = await keptForFolder<FolderHandle>('handle');
  if (!kept || handle) return;
  handle = kept;
  const allowed = (await folderPermission(kept)) === 'granted';
  set({ folder: kept.name, needsPermission: !allowed, note: null });
  if (allowed) await sync(true);
}

/** Keep scores in a folder…: choose the folder (from a click), then bring it and the library in step. */
export async function linkFolder(): Promise<void> {
  await startFolderSync();
  let picked: FolderHandle | null;
  try {
    picked = await pickFolder();
  } catch (err) {
    set({ note: { text: `The folder could not be opened${err instanceof Error && err.message ? `: ${err.message}` : '.'}`, error: true } });
    return;
  }
  if (!picked) return;
  if (!(await askFolderPermission(picked))) {
    set({ note: { text: `Cadenza was not allowed to change files in “${picked.name}”, so scores are not kept there.`, error: true } });
    return;
  }
  handle = picked;
  await keepForFolder('state', undefined);
  await keepForFolder('handle', picked);
  set({ folder: picked.name, needsPermission: false, note: null });
  await sync(false);
}

/** Reconnect folder: ask the browser again (from a click), then sync. */
export async function reconnectFolder(): Promise<void> {
  if (!handle) return;
  if (!(await askFolderPermission(handle))) {
    set({ note: { text: `Cadenza was not allowed to use the folder “${handle.name}”. Scores stay in this browser; reconnect to try again.`, error: true } });
    return;
  }
  set({ needsPermission: false, note: null });
  await sync(false);
}

export function syncFolderNow(): Promise<void> {
  return sync(false);
}

/** Stop using the folder: its files stay, and so do the scores here. */
export async function unlinkFolder(): Promise<void> {
  const name = handle?.name ?? status.folder;
  handle = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  await keepForFolder('handle', undefined);
  await keepForFolder('state', undefined);
  set({ folder: null, needsPermission: false, note: { text: `Stopped using the folder${name ? ` “${name}”` : ''}. Its files stay where they are, and your scores stay in this browser.` } });
}
