/**
 * The score library: every score kept in this browser, one record per score, in IndexedDB.
 * The storage backend is injectable, so tests run against an in-memory one.
 * No React and no editor state here; src/state/scores.ts connects the library to the editor.
 */
import { isGroupEnd } from '../model/score';
import { titleDetails } from '../model/titlePage';
import type { Score } from '../model/types';
import { NewerFormatError, stamped } from '../model/format';
import { cleanVersions, mergeVersions, type ScoreVersion } from '../model/versions';
// Performance: setlists live beside the scores and travel in backups.
import { cleanSetlist, setlistVerdict, sortSetlists, type Setlist } from '../model/setlists';

export interface ScoreRecord {
  id: string;
  title: string;
  composer: string;
  /** Milliseconds since 1970. */
  createdAt: number;
  updatedAt: number;
  score: Score;
  /** Review: named versions of the score, oldest first. They travel with the record (and in backups). */
  versions?: ScoreVersion[];
}

/** Where records live: IndexedDB in the app, a Map in tests. */
export interface LibraryBackend {
  all(): Promise<ScoreRecord[]>;
  get(id: string): Promise<ScoreRecord | undefined>;
  put(record: ScoreRecord): Promise<void>;
  delete(id: string): Promise<void>;
}

/** The small slice of localStorage the library uses (also injectable). */
export type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/**
 * The open score, as the editor always saved it: a quick, synchronous copy in localStorage. With the
 * library working it is written when the page is hidden or closed and when another score is opened
 * (not at every edit: see Store.scheduleSave); with no library it is the only copy, written at every save.
 */
export const LEGACY_KEY = 'cadenza:score:v1';
/** The library id of the open score. Its absence means the library has never run in this browser. */
export const CURRENT_KEY = 'cadenza:library:current';

export function newId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c?.randomUUID) return c.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function cloneScore(score: Score): Score {
  return JSON.parse(JSON.stringify(score)) as Score;
}

// --- Backends ----------------------------------------------------------------------------------

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function memoryBackend(seed: ScoreRecord[] = []): LibraryBackend {
  const map = new Map(seed.map((r) => [r.id, copy(r)]));
  return {
    all: async () => [...map.values()].map((r) => copy(r)),
    get: async (id) => {
      const r = map.get(id);
      return r && copy(r);
    },
    put: async (record) => {
      map.set(record.id, copy(record));
    },
    delete: async (id) => {
      map.delete(id);
    },
  };
}

const DB_NAME = 'cadenza';
const STORE = 'scores';

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** Open the IndexedDB library. Rejects when IndexedDB is missing or blocked (some private windows, some frames). */
export async function indexedDbBackend(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<LibraryBackend> {
  if (!factory) throw new Error('IndexedDB is not available.');
  const open = factory.open(DB_NAME, 1);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(STORE)) open.result.createObjectStore(STORE, { keyPath: 'id' });
  };
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('IndexedDB is blocked.'));
  });
  const run = <T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    request(body(db.transaction(STORE, mode).objectStore(STORE)));
  return {
    all: () => run('readonly', (s) => s.getAll() as IDBRequest<ScoreRecord[]>),
    get: (id) => run('readonly', (s) => s.get(id) as IDBRequest<ScoreRecord | undefined>),
    put: async (record) => {
      // Performance: copying a long score into the database takes a while: in a task of its own, not in the one that opened or edited it.
      // Not when the page is hidden or closing: timers are held back there, and the write must start while it still can.
      if (globalThis.document?.visibilityState !== 'hidden') await new Promise((resolve) => setTimeout(resolve, 0));
      const tx = db.transaction(STORE, 'readwrite');
      const done = request(tx.objectStore(STORE).put(record));
      // Commit at once rather than at the end of the task: a write made as the page goes away still lands.
      tx.commit?.();
      await done;
    },
    delete: async (id) => {
      await run('readwrite', (s) => s.delete(id));
    },
  };
}

// --- Performance: where setlists live ---------------------------------------------------------------
//
// A database of their own ('cadenza-setlists'), so the scores database keeps its version and stores.

export interface SetlistBackend {
  all(): Promise<Setlist[]>;
  put(list: Setlist): Promise<void>;
  delete(id: string): Promise<void>;
}

export function memorySetlists(seed: Setlist[] = []): SetlistBackend {
  const map = new Map(seed.map((l) => [l.id, copy(l)]));
  return {
    all: async () => [...map.values()].map((l) => copy(l)),
    put: async (list) => {
      map.set(list.id, copy(list));
    },
    delete: async (id) => {
      map.delete(id);
    },
  };
}

const SETLIST_DB = 'cadenza-setlists';
const SETLIST_STORE = 'setlists';

/** Open the IndexedDB setlists. Rejects where IndexedDB is missing or blocked. */
export async function indexedDbSetlists(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<SetlistBackend> {
  if (!factory) throw new Error('IndexedDB is not available.');
  const open = factory.open(SETLIST_DB, 1);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(SETLIST_STORE)) open.result.createObjectStore(SETLIST_STORE, { keyPath: 'id' });
  };
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('IndexedDB is blocked.'));
  });
  const run = <T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    request(body(db.transaction(SETLIST_STORE, mode).objectStore(SETLIST_STORE)));
  return {
    all: () => run('readonly', (s) => s.getAll() as IDBRequest<Setlist[]>),
    put: async (list) => {
      await run('readwrite', (s) => s.put(list));
    },
    delete: async (id) => {
      await run('readwrite', (s) => s.delete(id));
    },
  };
}

// --- The library -------------------------------------------------------------------------------

export class Library {
  /** Every operation waits for the one before, so a save and a delete of the same score never cross. */
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private backend: LibraryBackend,
    private now: () => number = Date.now,
    /** Performance: where setlists are kept (in memory unless the app passes IndexedDB's). */
    private setlistBackend: SetlistBackend = memorySetlists(),
  ) {}

  private run<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async write(id: string, score: Score, createdAt?: number, previous?: number, versions?: ScoreVersion[]): Promise<ScoreRecord> {
    // Edit times only go forward, so "is this the version I last saw?" is a plain comparison.
    const t = previous !== undefined ? Math.max(this.now(), previous + 1) : this.now();
    const record: ScoreRecord = { id, title: score.title, composer: score.composer, createdAt: createdAt ?? t, updatedAt: t, score };
    if (versions?.length) record.versions = versions;
    await this.backend.put(record);
    this.seen.set(id, t);
    this.announce({ type: 'saved', id, updatedAt: t });
    return record;
  }

  /** The edit time of each record as this tab last wrote or opened it (see saveChecked). */
  private seen = new Map<string, number>();

  /** This tab now shows this version of the record (opened it, or reloaded it after another tab's save). */
  adopt(record: Pick<ScoreRecord, 'id' | 'updatedAt'>): void {
    this.seen.set(record.id, record.updatedAt);
  }

  /** The version of a record this tab last wrote or opened. */
  seenVersion(id: string): number | undefined {
    return this.seen.get(id);
  }

  // --- Sync between tabs ---

  private channel: ChannelLike | null = null;
  private listeners = new Set<(change: LibraryChange) => void>();
  /** Tells messages from this library apart from other tabs' (a channel never hears itself, a fake one might). */
  readonly tab = newId();

  /** Announce changes on `channel` and hear other tabs' (see connectChannel). */
  attach(channel: ChannelLike | null): this {
    this.channel?.close?.();
    this.channel = channel;
    if (channel) {
      channel.onmessage = (e) => {
        const change = parseChange(e.data);
        if (change && change.tab !== this.tab) this.listeners.forEach((l) => l(change));
      };
    }
    return this;
  }

  /** Hear changes made by other tabs. */
  onRemoteChange(listener: (change: LibraryChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private announce(change: Omit<SavedChange, 'tab'> | Omit<DeletedChange, 'tab'> | Omit<SetlistsChange, 'tab'>): void {
    if (change.type !== 'setlists') this.localListeners.forEach((l) => l());
    try {
      this.channel?.postMessage({ ...change, tab: this.tab, source: CHANNEL_NAME });
    } catch {
      // A closed channel: other tabs find out at their next save.
    }
  }

  /** Every record, most recently edited first. */
  list(): Promise<ScoreRecord[]> {
    return this.run(async () => sortRecords(await this.backend.all()));
  }

  get(id: string): Promise<ScoreRecord | undefined> {
    return this.run(() => this.backend.get(id));
  }

  /** Add a score as a new record. */
  create(score: Score, id = newId()): Promise<ScoreRecord> {
    return this.run(() => this.write(id, score));
  }

  /** Write a score into its record (creating the record if it is not there yet). */
  save(id: string, score: Score): Promise<ScoreRecord> {
    return this.run(async () => {
      const old = await this.backend.get(id);
      return this.write(id, score, old?.createdAt, old?.updatedAt, old?.versions);
    });
  }

  /**
   * Save only if the record is still the version this tab last wrote or opened (see adopt). When
   * another tab saved in between, nothing is written and the other tab's record comes back as the
   * conflict. A record that is gone (deleted in another tab) is written again.
   */
  saveChecked(id: string, score: Score): Promise<{ record: ScoreRecord } | { conflict: ScoreRecord }> {
    return this.run(async () => {
      const old = await this.backend.get(id);
      if (old && old.updatedAt !== this.seen.get(id)) return { conflict: old };
      return { record: await this.write(id, score, old?.createdAt, old?.updatedAt, old?.versions) };
    });
  }

  /** Change a score's title (in the record and in the score it holds). */
  rename(id: string, title: string): Promise<ScoreRecord | undefined> {
    return this.run(async () => {
      const old = await this.backend.get(id);
      return old && this.write(id, { ...old.score, title }, old.createdAt, old.updatedAt, old.versions);
    });
  }

  /** Copy a score into a new record, titled "… (copy)". */
  duplicate(id: string): Promise<ScoreRecord | undefined> {
    return this.run(async () => {
      const old = await this.backend.get(id);
      return old && this.write(newId(), { ...cloneScore(old.score), title: copyTitle(old.title) });
    });
  }

  /** Remove a record and hand it back, so it can be restored. */
  remove(id: string): Promise<ScoreRecord | undefined> {
    return this.run(async () => {
      const old = await this.backend.get(id);
      if (old) {
        await this.backend.delete(id);
        this.seen.delete(id);
        this.announce({ type: 'deleted', id });
      }
      return old;
    });
  }

  /** Put a removed record back as it was. */
  restore(record: ScoreRecord): Promise<void> {
    return this.run(async () => {
      await this.backend.put(record);
      this.seen.set(record.id, record.updatedAt);
      this.announce({ type: 'saved', id: record.id, updatedAt: record.updatedAt });
    });
  }

  // --- Folder sync (folderSyncRun.ts) ---

  /**
   * Take a score read from the library's folder into record `id`, but only while the record is
   * still at `expected` (its edit time; undefined: there is no record yet). Otherwise nothing is
   * written and null comes back. With `keep`, the score the record held is first kept as a new
   * record of that id and title (a conflict: both versions stay).
   * Like another tab's save, this does not move the version this tab has seen: a tab showing the
   * score reloads it, or asks when it has edits of its own.
   */
  takeOutside(id: string, score: Score, expected: number | undefined, keep?: { id: string; title: string }): Promise<{ record: ScoreRecord; kept?: ScoreRecord } | null> {
    return this.run(async () => {
      const old = await this.backend.get(id);
      if (old?.updatedAt !== expected) return null;
      const kept = old && keep ? await this.write(keep.id, { ...cloneScore(old.score), title: keep.title }) : undefined;
      const t = old ? Math.max(this.now(), old.updatedAt + 1) : this.now();
      const record: ScoreRecord = { id, title: score.title, composer: score.composer, createdAt: old?.createdAt ?? t, updatedAt: t, score };
      if (old?.versions?.length) record.versions = old.versions;
      await this.backend.put(record);
      this.announce({ type: 'saved', id, updatedAt: t });
      return { record, ...(kept ? { kept } : {}) };
    });
  }

  private localListeners = new Set<() => void>();

  /** Hear every change this tab makes to a score (a save, a rename, a delete), to write it to the folder. */
  onLocalChange(listener: () => void): () => void {
    this.localListeners.add(listener);
    return () => this.localListeners.delete(listener);
  }

  // --- Review: versions -----------------------------------------------------------------------
  //
  // Versions live on the score's record. Changing them leaves the edit time alone, so the open
  // score in this and other tabs is not treated as changed (other tabs only refresh their lists).

  /** The versions of a score, oldest first. */
  versions(id: string): Promise<ScoreVersion[]> {
    return this.run(async () => (await this.backend.get(id))?.versions ?? []);
  }

  /** Keep a version of a score. `current` makes the record when the score has none yet. */
  addVersion(id: string, version: ScoreVersion, current?: Score): Promise<ScoreVersion[]> {
    return this.run(async () => {
      const old = await this.backend.get(id);
      if (!old) {
        if (!current) return [];
        return (await this.write(id, current, undefined, undefined, [version])).versions ?? [];
      }
      const versions = [...(old.versions ?? []), version];
      await this.backend.put({ ...old, versions });
      this.announce({ type: 'saved', id, updatedAt: old.updatedAt });
      return versions;
    });
  }

  /** Remove a version; it is handed back so it can be put back. */
  removeVersion(id: string, versionId: string): Promise<ScoreVersion | undefined> {
    return this.run(async () => {
      const old = await this.backend.get(id);
      const gone = old?.versions?.find((v) => v.id === versionId);
      if (!old || !gone) return undefined;
      const versions = old.versions!.filter((v) => v.id !== versionId);
      const next: ScoreRecord = { ...old, versions };
      if (!versions.length) delete next.versions;
      await this.backend.put(next);
      this.announce({ type: 'saved', id, updatedAt: old.updatedAt });
      return gone;
    });
  }

  /** Rename a version. */
  renameVersion(id: string, versionId: string, name: string): Promise<void> {
    return this.run(async () => {
      const old = await this.backend.get(id);
      if (!old?.versions?.some((v) => v.id === versionId)) return;
      await this.backend.put({ ...old, versions: old.versions.map((v) => (v.id === versionId ? { ...v, name } : v)) });
      this.announce({ type: 'saved', id, updatedAt: old.updatedAt });
    });
  }

  // --- Performance: setlists -------------------------------------------------------------------

  /** Every setlist, by name. */
  setlists(): Promise<Setlist[]> {
    return this.run(async () => sortSetlists(await this.setlistBackend.all()));
  }

  /** Keep a setlist (new or changed). */
  saveSetlist(list: Setlist): Promise<Setlist> {
    return this.run(async () => {
      await this.setlistBackend.put(list);
      this.announce({ type: 'setlists', id: list.id });
      return list;
    });
  }

  /** Remove a setlist; it is handed back so it can be put back. */
  removeSetlist(id: string): Promise<Setlist | undefined> {
    return this.run(async () => {
      const old = (await this.setlistBackend.all()).find((l) => l.id === id);
      if (old) {
        await this.setlistBackend.delete(id);
        this.announce({ type: 'setlists', id });
      }
      return old;
    });
  }

  // --- Backup ---

  /** Every record, for a backup file (with the setlists). */
  backup(): Promise<LibraryBackup> {
    return this.run(async () => makeBackup(sortRecords(await this.backend.all()), this.now(), sortSetlists(await this.setlistBackend.all())));
  }

  /**
   * Add the scores of a backup. A score already here (same id) is replaced only when the backup's
   * copy was edited more recently; an identical or older copy is skipped. Nothing else is touched.
   */
  restoreBackup(backup: LibraryBackup): Promise<RestoreReport> {
    return this.run(async () => {
      const report: RestoreReport = { added: [], replaced: [], skipped: [] };
      for (const record of backup.scores) {
        const old = await this.backend.get(record.id);
        const verdict = mergeVerdict(old, record);
        // Review: versions from both sides are kept, whichever copy of the score wins.
        const versions = mergeVersions(old?.versions, record.versions);
        if (verdict === 'skip') {
          if (old && versions.length !== (old.versions?.length ?? 0)) {
            await this.backend.put({ ...old, versions });
            this.announce({ type: 'saved', id: old.id, updatedAt: old.updatedAt });
          }
          report.skipped.push(record.id);
          continue;
        }
        const merged = { ...record };
        if (versions.length) merged.versions = versions;
        else delete merged.versions;
        await this.backend.put(merged);
        this.announce({ type: 'saved', id: record.id, updatedAt: record.updatedAt });
        (verdict === 'add' ? report.added : report.replaced).push(record.id);
      }
      // Performance: setlists in the backup, newer copy wins (as scores do).
      if (backup.setlists?.length) {
        const here = new Map((await this.setlistBackend.all()).map((l) => [l.id, l]));
        report.setlists = 0;
        for (const list of backup.setlists) {
          if (setlistVerdict(here.get(list.id), list) === 'skip') continue;
          await this.setlistBackend.put(list);
          report.setlists++;
        }
        if (report.setlists) this.announce({ type: 'setlists', id: '*' });
      }
      return report;
    });
  }
}

// --- Sync between tabs: messages on a BroadcastChannel ------------------------------------------

export const CHANNEL_NAME = 'cadenza-library';

/** The part of BroadcastChannel the library uses (a fake one in tests). */
export interface ChannelLike {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: unknown }) => void) | null;
  close?(): void;
}

interface SavedChange {
  type: 'saved';
  id: string;
  /** The record's edit time after the save. */
  updatedAt: number;
  tab: string;
}

interface DeletedChange {
  type: 'deleted';
  id: string;
  tab: string;
}

/** Performance: a setlist was added, changed or deleted ('*' for several, after a restore). */
interface SetlistsChange {
  type: 'setlists';
  id: string;
  tab: string;
}

export type LibraryChange = SavedChange | DeletedChange | SetlistsChange;

function parseChange(data: unknown): LibraryChange | null {
  const d = data as { type?: string; id?: unknown; tab?: unknown; updatedAt?: unknown; source?: string } | null;
  if (!d || typeof d !== 'object' || d.source !== CHANNEL_NAME || typeof d.id !== 'string' || typeof d.tab !== 'string') return null;
  if (d.type === 'saved' && typeof d.updatedAt === 'number') return { type: 'saved', id: d.id, updatedAt: d.updatedAt, tab: d.tab };
  if (d.type === 'deleted') return { type: 'deleted', id: d.id, tab: d.tab };
  if (d.type === 'setlists') return { type: 'setlists', id: d.id, tab: d.tab };
  return null;
}

/** The real channel, or null where BroadcastChannel is missing (tabs then don't hear each other live). */
export function openChannel(): ChannelLike | null {
  try {
    return typeof BroadcastChannel === 'undefined' ? null : (new BroadcastChannel(CHANNEL_NAME) as unknown as ChannelLike);
  } catch {
    return null;
  }
}

// --- Backup files --------------------------------------------------------------------------------

export const BACKUP_FORMAT = 'cadenza-library';

export interface LibraryBackup {
  format: typeof BACKUP_FORMAT;
  version: 1;
  /** Milliseconds since 1970. */
  exportedAt: number;
  scores: ScoreRecord[];
  /** Performance: setlists (left out when there are none; older backups have none). */
  setlists?: Setlist[];
}

export interface RestoreReport {
  added: string[];
  replaced: string[];
  skipped: string[];
  /** Performance: setlists added or replaced (absent when the backup has none). */
  setlists?: number;
}

/** A record as it goes into a backup, each score saying the version of the app it needs. */
function forFile(record: ScoreRecord): ScoreRecord {
  const out = copy(record);
  const stamp = (of: { score: Score }) => {
    try {
      of.score = stamped(of.score);
    } catch {
      // Damaged: it goes in as it is, so that it does not stop the backup of the others.
    }
  };
  stamp(out);
  out.versions?.forEach(stamp);
  return out;
}

export function makeBackup(records: ScoreRecord[], now: number = Date.now(), setlists: Setlist[] = []): LibraryBackup {
  const backup: LibraryBackup = { format: BACKUP_FORMAT, version: 1, exportedAt: now, scores: records.map(forFile) };
  if (setlists.length) backup.setlists = setlists.map((l) => copy(l));
  return backup;
}

/** What restoring `incoming` does next to the record already here: newer edit wins, ties are skipped. */
export function mergeVerdict(existing: ScoreRecord | undefined, incoming: ScoreRecord): 'add' | 'replace' | 'skip' {
  if (!existing) return 'add';
  return incoming.updatedAt > existing.updatedAt ? 'replace' : 'skip';
}

/**
 * Read a backup file. Damaged scores are left out (and counted), so one bad score doesn't block the rest.
 * `check` validates a score and may give it back mended (parseNative in the app); it throws on a bad one.
 */
export function parseBackup(source: string, check: (score: Score) => Score | void): { backup: LibraryBackup; damaged: number; newer: number } {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('This file is not a Cadenza backup (it is not valid JSON).');
  }
  const d = data as Partial<LibraryBackup>;
  if (!d || d.format !== BACKUP_FORMAT || !Array.isArray(d.scores)) throw new Error('This file is not a Cadenza backup.');
  if (d.version !== 1) throw new Error('This backup was made by a newer version of Cadenza. Update the app, then try again.');
  const scores: ScoreRecord[] = [];
  let damaged = 0;
  let newer = 0;
  for (const r of d.scores as Partial<ScoreRecord>[]) {
    try {
      if (!r || typeof r.id !== 'string' || !r.id || !r.score) throw new Error('No score.');
      const score = check(r.score) ?? r.score;
      const updatedAt = Number(r.updatedAt) || 0;
      // Review: versions travel in the backup; a damaged one is left out on its own.
      const versions = cleanVersions(r.versions, check);
      scores.push({
        ...(versions.length ? { versions } : {}),
        id: r.id,
        title: typeof r.title === 'string' ? r.title : score.title,
        composer: typeof r.composer === 'string' ? r.composer : score.composer,
        createdAt: Number(r.createdAt) || updatedAt,
        updatedAt,
        score,
      });
    } catch (err) {
      if (err instanceof NewerFormatError) newer++;
      else damaged++;
    }
  }
  const backup: LibraryBackup = { format: BACKUP_FORMAT, version: 1, exportedAt: Number(d.exportedAt) || 0, scores };
  // Performance: setlists; a damaged one is left out on its own.
  const setlists = (Array.isArray(d.setlists) ? d.setlists : []).map(cleanSetlist).filter((l): l is Setlist => !!l);
  if (setlists.length) backup.setlists = setlists;
  return { backup, damaged, newer };
}

export function copyTitle(title: string): string {
  return `${title.trim() || 'Untitled score'} (copy)`;
}

// --- Start-up and migration ---------------------------------------------------------------------

export interface Opening {
  /** The library id of the score to open. */
  id: string;
  score: Score;
  /** False for a fresh, untouched score that has no record yet (it gets one at its first edit). */
  stored: boolean;
}

/** Where the quick copy came from: the score it belongs to and when it was written (when known). */
export interface QuickOrigin {
  id: string | null;
  at: number | null;
}

/**
 * Decide which score to open at start-up, moving the single autosaved score into the library on first run.
 * `quick` is the score the editor already opened from the localStorage copy (if any); `parse` checks stored JSON.
 *
 * Each tab remembers its own open score in sessionStorage (`session`, under TAB_KEY), so two tabs
 * reloading don't swap scores; a new tab opens the score last open in any tab (CURRENT_KEY).
 * `origin` says which score the quick copy belongs to: it is only used for that score, and only
 * when it is newer than the record (another tab may have saved since).
 */
export async function startLibrary(
  library: Library,
  storage: KeyValue,
  quick: Score | null,
  fresh: () => Score,
  session: KeyValue | null = null,
  origin?: QuickOrigin,
): Promise<Opening> {
  const sharedId = storage.getItem(CURRENT_KEY);
  const currentId = readTab(session) ?? sharedId;
  const quickId = origin ? origin.id : sharedId;
  const mine = quick && quickId === currentId ? quick : null;
  if (currentId) {
    const record = await library.get(currentId);
    if (record) {
      // The quick copy is written synchronously, so it can be newer than the record.
      const newer = origin?.at == null || origin.at > record.updatedAt;
      if (mine && newer && JSON.stringify(mine) !== JSON.stringify(record.score)) {
        await library.save(currentId, mine);
        return { id: currentId, score: mine, stored: true };
      }
      library.adopt(record);
      return { id: currentId, score: record.score, stored: true };
    }
    // The record is gone (deleted in another tab, or storage was cleared): keep what is on screen.
    if (mine) {
      await library.save(currentId, mine);
      return { id: currentId, score: mine, stored: true };
    }
  } else if (quick) {
    // First run with the library: the score autosaved by earlier versions becomes its first record.
    const record = await library.create(quick);
    storage.setItem(CURRENT_KEY, record.id);
    return { id: record.id, score: quick, stored: true };
  }
  const [latest] = await library.list();
  if (latest) {
    library.adopt(latest);
    return { id: latest.id, score: latest.score, stored: true };
  }
  return { id: newId(), score: fresh(), stored: false };
}

/** This tab's open score, kept in sessionStorage: { id, at, score } (the tab's own quick copy). */
export const TAB_KEY = 'cadenza:tab:open';

export interface TabCopy {
  id: string;
  /** When it was written. */
  at: number;
  score: Score;
}

function readTab(session: KeyValue | null): string | null {
  return readTabCopy(session)?.id ?? null;
}

export function readTabCopy(session: KeyValue | null): TabCopy | null {
  try {
    const raw = session?.getItem(TAB_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as Partial<TabCopy>;
    return typeof data.id === 'string' && data.score && typeof data.at === 'number' ? (data as TabCopy) : null;
  } catch {
    return null;
  }
}

// --- Display helpers ----------------------------------------------------------------------------

export function sortRecords(records: ScoreRecord[]): ScoreRecord[] {
  return [...records].sort((a, b) => b.updatedAt - a.updatedAt || a.title.localeCompare(b.title));
}

/** How the Scores sheet orders its list. */
export type ScoreSort = 'recent' | 'title' | 'composer';

export const SCORE_SORTS: { value: ScoreSort; label: string }[] = [
  { value: 'recent', label: 'Recently edited' },
  { value: 'title', label: 'Title A–Z' },
  { value: 'composer', label: 'Composer A–Z' },
];

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

/** Untitled scores and scores without a composer sort after the named ones. */
function byText(a: string, b: string): number {
  const x = a.trim();
  const y = b.trim();
  if (!x || !y) return Number(!x) - Number(!y);
  return collator.compare(x, y);
}

/** Records in the chosen order; ties fall back to title, then to the most recent edit. */
export function orderRecords(records: ScoreRecord[], sort: ScoreSort): ScoreRecord[] {
  if (sort === 'recent') return sortRecords(records);
  return [...records].sort(
    (a, b) =>
      (sort === 'composer' ? byText(a.composer, b.composer) : 0) || byText(a.title, b.title) || b.updatedAt - a.updatedAt,
  );
}

/** Instrument names, a piano's two staves counted once: "Violin, Cello and Piano", or "Violin, Viola and 3 more". */
export function instrumentSummary(score: Score, max = 3): string {
  const names = score.parts.filter((_, i) => !isGroupEnd(score.parts, i)).map((p) => p.name || 'Instrument');
  if (names.length <= max) return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : (names[0] ?? '');
  return `${names.slice(0, max - 1).join(', ')} and ${names.length - (max - 1)} more`;
}

/** Records whose title, composer, other title-page lines or instruments contain every word of the query. */
export function searchRecords(records: ScoreRecord[], query: string): ScoreRecord[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return records;
  return records.filter((r) => {
    const text = `${r.title} ${r.composer} ${Object.values(titleDetails(r.score)).join(' ')} ${r.score.parts.map((p) => p.name).join(' ')}`.toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Edited just now", "Edited 5 minutes ago", "Edited yesterday", "Edited 4 Dec 2026". */
export function editedAgo(time: number, now: number = Date.now()): string {
  const minutes = Math.floor((now - time) / 60000);
  if (minutes < 1) return 'Edited just now';
  if (minutes < 60) return `Edited ${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Edited ${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Edited yesterday';
  if (days < 7) return `Edited ${days} days ago`;
  const d = new Date(time);
  return `Edited ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}
