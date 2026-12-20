/**
 * A folder on the computer, for keeping the score library in (src/state/folderLink.ts), with the
 * File System Access API: Chrome and Edge on a computer. Elsewhere `canUseFolder()` is false and
 * nothing of this shows.
 *
 * `ScoreFolder` is the little the sync needs of a folder, so tests run against one in memory.
 * The chosen folder's handle is kept in IndexedDB ('cadenza-folder') with what the last sync saw.
 */

type Permission = 'granted' | 'denied' | 'prompt';

/** The files directly in a folder (never its subfolders). */
export interface ScoreFolder {
  list(): Promise<{ name: string; lastModified: number; size: number }[]>;
  read(name: string): Promise<string>;
  /** Write a file (replacing it); its new modified time comes back. */
  write(name: string, text: string): Promise<number>;
  /** A file's modified time, or null when it is not there. */
  modified(name: string): Promise<number | null>;
  remove(name: string): Promise<void>;
}

interface FileHandle {
  readonly kind: 'file';
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: string): Promise<void>; close(): Promise<void>; abort?(): Promise<void> }>;
}

/** A directory handle, with the methods Chrome has but lib.dom does not all list yet. */
export interface FolderHandle {
  readonly kind: 'directory';
  readonly name: string;
  values(): AsyncIterable<FileHandle | { readonly kind: 'directory'; readonly name: string }>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>;
  removeEntry(name: string): Promise<void>;
  queryPermission?(d: { mode: 'readwrite' }): Promise<Permission>;
  requestPermission?(d: { mode: 'readwrite' }): Promise<Permission>;
}

interface Picker {
  showDirectoryPicker?(o: { id?: string; mode?: 'readwrite' }): Promise<FolderHandle>;
}

const picker = (): Picker => globalThis as unknown as Picker;

/** True where a folder can be chosen and written to (not in a frame: browsers refuse the picker there). */
export function canUseFolder(): boolean {
  try {
    return typeof picker().showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined' && window.self === window.top;
  } catch {
    return false;
  }
}

/** Ask for a folder. Null when the person cancels. */
export async function pickFolder(): Promise<FolderHandle | null> {
  try {
    return await picker().showDirectoryPicker!({ id: 'cadenza-library', mode: 'readwrite' });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') return null;
    throw err;
  }
}

/** Whether the folder can be read and written now ('prompt': only after asking, which takes a click). */
export async function folderPermission(handle: FolderHandle): Promise<Permission> {
  try {
    return handle.queryPermission ? await handle.queryPermission({ mode: 'readwrite' }) : 'granted';
  } catch {
    return 'denied';
  }
}

/** Ask to read and write the folder (call from a click or key press). */
export async function askFolderPermission(handle: FolderHandle): Promise<boolean> {
  try {
    return !handle.requestPermission || (await handle.requestPermission({ mode: 'readwrite' })) === 'granted';
  } catch {
    return false;
  }
}

const isMissing = (err: unknown) => err instanceof DOMException && err.name === 'NotFoundError';

/** The folder behind a directory handle. */
export function folderOf(handle: FolderHandle): ScoreFolder {
  const modified = async (name: string): Promise<number | null> => {
    try {
      return (await (await handle.getFileHandle(name)).getFile()).lastModified;
    } catch (err) {
      if (isMissing(err)) return null;
      throw err;
    }
  };
  return {
    list: async () => {
      const out: { name: string; lastModified: number; size: number }[] = [];
      for await (const entry of handle.values()) {
        if (entry.kind !== 'file') continue;
        try {
          const file = await entry.getFile();
          out.push({ name: entry.name, lastModified: file.lastModified, size: file.size });
        } catch (err) {
          // Deleted between listing and reading: not there.
          if (!isMissing(err)) throw err;
        }
      }
      return out;
    },
    read: async (name) => (await (await handle.getFileHandle(name)).getFile()).text(),
    write: async (name, text) => {
      const file = await handle.getFileHandle(name, { create: true });
      const out = await file.createWritable();
      try {
        await out.write(text);
        await out.close();
      } catch (err) {
        await out.abort?.().catch(() => undefined);
        throw err;
      }
      return (await file.getFile()).lastModified;
    },
    modified,
    remove: async (name) => {
      try {
        await handle.removeEntry(name);
      } catch (err) {
        if (!isMissing(err)) throw err;
      }
    },
  };
}

// --- Kept across visits: the folder's handle, and what the last sync saw ---------------------------

const DB = 'cadenza-folder';
const STORE = 'kept';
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
      const tx = d.transaction(STORE, mode);
      const req = body(tx.objectStore(STORE));
      let result: T | undefined;
      req.onsuccess = () => (result = req.result as T);
      // Resolved once written, so the next reader (this tab or another) finds it.
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

/** Read something kept for the folder ('handle', 'state'). */
export function keptForFolder<T>(key: string): Promise<T | undefined> {
  return run<T>('readonly', (s) => s.get(key));
}

/** Keep (or, with undefined, forget) something for the folder. */
export async function keepForFolder(key: string, value: unknown): Promise<void> {
  await run('readwrite', (s) => (value === undefined ? s.delete(key) : s.put(value, key)));
}
