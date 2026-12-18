/**
 * Save in place with the File System Access API (Chrome and Edge on a computer): the file a score was
 * opened from or first saved to is remembered, per score, so Ctrl+S writes back to it. Elsewhere
 * (Firefox, Safari, phones) none of this exists and saving downloads a file, as before.
 *
 * Handles are kept in memory and in IndexedDB ('cadenza-files'), so they outlast a reload; the
 * browser asks again for permission to write when a remembered handle is used after one.
 */
import { SCORE_FILE_TYPES } from './fileTypes';

type Permission = 'granted' | 'denied' | 'prompt';

/** A file handle, with the permission methods Chrome has but lib.dom does not list yet. */
export interface ScoreFileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
  queryPermission?(d: { mode: 'readwrite' }): Promise<Permission>;
  requestPermission?(d: { mode: 'readwrite' }): Promise<Permission>;
}

interface PickerType {
  description: string;
  accept: Record<string, string[]>;
}

interface Pickers {
  showSaveFilePicker?(o: { suggestedName?: string; types?: PickerType[]; id?: string; startIn?: ScoreFileHandle }): Promise<ScoreFileHandle>;
  showOpenFilePicker?(o: { types?: PickerType[]; id?: string; multiple?: boolean }): Promise<ScoreFileHandle[]>;
}

/** Both pickers start in the folder last used with either. */
const PICKER_ID = 'cadenza-scores';
const NATIVE_TYPE: PickerType = { description: 'Cadenza score', accept: { 'application/json': ['.json'] } };
const OPEN_TYPE: PickerType = { description: 'Scores', accept: SCORE_FILE_TYPES };

function pickers(): Pickers {
  return globalThis as unknown as Pickers;
}

/** True where Ctrl+S can write back to a file (not in a frame: browsers refuse the pickers there). */
export function canSaveInPlace(): boolean {
  try {
    return typeof pickers().showSaveFilePicker === 'function' && window.self === window.top;
  } catch {
    return false;
  }
}

function canOpenWithHandle(): boolean {
  return canSaveInPlace() && typeof pickers().showOpenFilePicker === 'function';
}

function isAbort(err: unknown): boolean {
  return err instanceof DOMException && err.name === 'AbortError';
}

/** Ask where to save. Null when the person cancels. */
export async function pickSaveHandle(suggestedName: string, startIn?: ScoreFileHandle): Promise<ScoreFileHandle | null> {
  try {
    return await pickers().showSaveFilePicker!({ suggestedName, types: [NATIVE_TYPE], id: PICKER_ID, ...(startIn ? { startIn } : {}) });
  } catch (err) {
    if (isAbort(err)) return null;
    throw err;
  }
}

/**
 * Pick a score file with the open picker, keeping its handle; undefined where there is no such
 * picker (or it fails), so the caller falls back to an <input type=file>. Null when cancelled.
 */
export async function pickOpenHandle(): Promise<{ file: File; handle: ScoreFileHandle } | null | undefined> {
  if (!canOpenWithHandle()) return undefined;
  try {
    const [handle] = await pickers().showOpenFilePicker!({ types: [OPEN_TYPE], id: PICKER_ID });
    return handle ? { file: await handle.getFile(), handle } : null;
  } catch (err) {
    return isAbort(err) ? null : undefined;
  }
}

export class WriteRefused extends Error {}

/** Write the file, asking for permission first when the browser wants it (always after a reload). */
export async function writeText(handle: ScoreFileHandle, text: string): Promise<void> {
  if (handle.queryPermission && (await handle.queryPermission({ mode: 'readwrite' })) !== 'granted') {
    const answer = handle.requestPermission ? await handle.requestPermission({ mode: 'readwrite' }) : 'denied';
    if (answer !== 'granted') throw new WriteRefused(`Not allowed to write ${handle.name}.`);
  }
  const out = await handle.createWritable();
  try {
    await out.write(text);
    await out.close();
  } catch (err) {
    await out.abort?.().catch(() => undefined);
    throw err;
  }
}

// --- Handles per score: in memory, and in IndexedDB across reloads --------------------------------

const DB = 'cadenza-files';
const STORE = 'handles';
const memory = new Map<string, ScoreFileHandle | null>();
let db: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  db ??= new Promise<IDBDatabase | null>((resolve) => {
    try {
      const open = globalThis.indexedDB.open(DB, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onsuccess = () => resolve(open.result);
      open.onerror = open.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return db;
}

async function run<T>(mode: IDBTransactionMode, body: (s: IDBObjectStore) => IDBRequest): Promise<T | undefined> {
  const d = await openDb();
  if (!d) return undefined;
  return new Promise<T | undefined>((resolve) => {
    try {
      const req = body(d.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result as T);
      req.onerror = () => resolve(undefined);
    } catch {
      // A browser that cannot store a handle (none with the pickers, today) keeps it in memory only.
      resolve(undefined);
    }
  });
}

/** The file a score saves to, if it has one. `id` is the library id ('' with the library off: memory only). */
export async function handleFor(id: string): Promise<ScoreFileHandle | null> {
  if (memory.has(id)) return memory.get(id) ?? null;
  if (!id || !canSaveInPlace()) return null;
  const stored = (await run<ScoreFileHandle>('readonly', (s) => s.get(id))) ?? null;
  if (!memory.has(id)) memory.set(id, stored);
  return memory.get(id) ?? null;
}

/** Remember (or, with null, forget) the file a score saves to. */
export function keepHandle(id: string, handle: ScoreFileHandle | null): void {
  memory.set(id, handle);
  if (!id || !canSaveInPlace()) return;
  void run('readwrite', (s) => (handle ? s.put(handle, id) : s.delete(id)));
}
