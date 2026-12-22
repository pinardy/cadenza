/**
 * Keeping the score library in a folder: what to do, decided here; doing it is in folderSyncRun.ts.
 * Pure: the library's records, the folder's listing and what the last sync saw go in, a list of
 * actions comes out. No files, no browser, no clock.
 *
 * The folder holds one file per score, in the app's own file format (the score as JSON) with one
 * extra field, `library`: the score's library id and the edit time of the record it was written
 * from. The id is how another device finds the same score; `parseNative` drops the field.
 *
 * What the last sync saw is kept per score (`SyncEntry`): its file's name and modified time, and the
 * record's edit time. A side "changed" when it no longer matches that.
 *  - changed in the browser only: the file is written (under a new name when the title changed).
 *  - changed in the folder only: the record takes the file's score.
 *  - changed on both sides, and not to the same thing: both are kept. The record takes the
 *    folder's score (so every device agrees with the file) and the browser's version becomes a
 *    new score, "… (conflicted copy 2026-12-20)", with a file of its own.
 *  - a new title: the file is written under its new name (saying inside which file it replaces)
 *    and the old file is removed. Another device that sees both for a moment takes the new one
 *    and ignores the old ("retired") until it goes.
 *  - gone on one side: nothing is deleted on the other, and nothing is put back either, unless the
 *    side that is left changes afterwards (then it is written, or brought in, again).
 */
import { parseNative } from '../io/files';
import { stamped } from '../model/format';
import type { Score } from '../model/types';

/** What the last sync saw of one score. */
export interface SyncEntry {
  id: string;
  /** The score's file in the folder. */
  file: string;
  /** That file's modified time at the last sync. */
  fileModified: number;
  /** The record's edit time (`updatedAt`) at the last sync. */
  rev: number;
}

/** A file left behind by a new title, ignored for as long as it stays as it is. */
export interface RetiredFile {
  file: string;
  fileModified: number;
}

export interface SyncState {
  entries: SyncEntry[];
  retired?: RetiredFile[];
  /** Files that could not be read as a score: not read again while they stay as they are. */
  unreadable?: RetiredFile[];
}

/** A score file as read from the folder. */
export interface FolderScore {
  /** The library id written in the file (none in a file saved with Save file, or by hand). */
  id?: string;
  /** The edit time of the record the file was written from. */
  rev?: number;
  /** The file this one took over from, when it was written for a new title. */
  replaces?: string;
  score: Score;
}

export interface FolderFile {
  name: string;
  lastModified: number;
  /**
   * What the file holds; null when it could not be read as a score. Left out for a file that is
   * as the last sync saw it (same name and modified time), which is not read again.
   */
  read?: FolderScore | null;
}

/** The part of a library record the plan looks at. */
export interface LocalScore {
  id: string;
  title: string;
  updatedAt: number;
  score: Score;
}

export type SyncAction =
  /** Write the record to `file`; then remove `remove`, the file it had under its old title. */
  | { type: 'write'; id: string; file: string; remove?: string }
  /** The record takes the score in `file`. `expected` is the record's edit time (none: a new record). */
  | { type: 'import'; id: string; file: string; expected?: number }
  /** Both changed: the browser's version is kept as a new score `copyId`, written to `copyFile`; then as import. */
  | { type: 'conflict'; id: string; file: string; expected: number; copyId: string; copyTitle: string; copyFile: string };

export interface SyncPlan {
  actions: SyncAction[];
  /** What the next sync should remember of the scores no action touches. */
  entries: SyncEntry[];
  /** Files to go on ignoring. */
  retired: RetiredFile[];
  /** Files that could not be read as a score. */
  unreadable: number;
}

// --- Files ---------------------------------------------------------------------------------------

export const FOLDER_FILE_END = '.cadenza.json';

/** Score files the sync looks at: .json, but not backups of the whole library, nor hidden files. */
export function isFolderScoreFile(name: string): boolean {
  return /\.json$/i.test(name) && !/\.cadenza-library\.json$/i.test(name) && !name.startsWith('.');
}

/** The text of a score's file in the folder. */
export function folderFileText(record: { id: string; updatedAt: number; score: Score }, replaces?: string): string {
  return JSON.stringify({ ...stamped(record.score), library: { id: record.id, rev: record.updatedAt, ...(replaces ? { replaces } : {}) } });
}

/** Read a file from the folder: untrusted, so checked like any file the app opens. Throws on a bad one. */
export function readFolderFile(source: string): FolderScore {
  let stamp: { id?: unknown; rev?: unknown; replaces?: unknown } | undefined;
  try {
    stamp = (JSON.parse(source) as { library?: typeof stamp } | null)?.library;
  } catch {
    // parseNative says what is wrong.
  }
  const score = parseNative(source);
  const out: FolderScore = { score };
  if (stamp && typeof stamp === 'object') {
    if (typeof stamp.id === 'string' && stamp.id && stamp.id.length <= 100) out.id = stamp.id;
    if (typeof stamp.rev === 'number' && Number.isFinite(stamp.rev)) out.rev = stamp.rev;
    if (typeof stamp.replaces === 'string' && stamp.replaces && stamp.replaces.length <= 300) out.replaces = stamp.replaces;
  }
  return out;
}

/** Names Windows keeps for devices: no file may be called these, whatever follows the dot. */
const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const MAX_STEM = 80;

/** A title as the start of a file name every system takes: letters, digits, spaces, _ and -. */
export function safeStem(title: string): string {
  let stem = title
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} _-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (stem.length > MAX_STEM) stem = stem.slice(0, MAX_STEM).trim();
  if (!stem || RESERVED.test(stem)) return stem ? `${stem} score` : 'Untitled score';
  return stem;
}

const key = (name: string) => name.normalize('NFC').toLowerCase();

/** "Title.cadenza.json", or "Title 2.cadenza.json"… when taken (names differing only in case count as taken). */
export function uniqueFileName(title: string, taken: Set<string>): string {
  const stem = safeStem(title);
  for (let n = 1; ; n++) {
    const name = `${stem}${n > 1 ? ` ${n}` : ''}${FOLDER_FILE_END}`;
    if (!taken.has(key(name))) return name;
  }
}

/** True when `file` is a name uniqueFileName gives for `title`: the file needs no renaming. */
export function fileNameFits(file: string, title: string): boolean {
  const stem = key(safeStem(title));
  const k = key(file);
  if (!k.endsWith(FOLDER_FILE_END) || !k.startsWith(stem)) return false;
  return /^( [0-9]+)?$/.test(k.slice(stem.length, -FOLDER_FILE_END.length));
}

/** "Title (conflicted copy 2026-12-20)". */
export function conflictTitle(title: string, now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${title.trim() || 'Untitled score'} (conflicted copy ${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())})`;
}

// --- The plan ------------------------------------------------------------------------------------

const same = (a: Score, b: Score) => JSON.stringify(a) === JSON.stringify(b);

export interface PlanOptions {
  /** A new library id. */
  newId: () => string;
  /** Today, for the name of a conflicted copy. */
  now: Date;
}

export function planSync(records: LocalScore[], listing: FolderFile[], state: SyncState, { newId, now }: PlanOptions): SyncPlan {
  const actions: SyncAction[] = [];
  const entries: SyncEntry[] = [];
  let unreadable = 0;

  // Files left behind by a new title are not looked at while they stay as they are.
  const isRetired = (f: { name: string; lastModified: number }) => (state.retired ?? []).some((x) => x.file === f.name && x.fileModified === f.lastModified);
  const retired: RetiredFile[] = listing.filter(isRetired).map((f) => ({ file: f.name, fileModified: f.lastModified }));
  const files = listing.filter((f) => !isRetired(f));

  const recordOf = new Map(records.map((r) => [r.id, r]));
  const entryOf = new Map(state.entries.map((e) => [e.id, e]));
  const entryOfFile = new Map(state.entries.map((e) => [e.file, e]));
  /** Names in use, so a new file never lands on another. */
  const taken = new Set(listing.map((f) => key(f.name)));
  const claim = (title: string): string => {
    const name = uniqueFileName(title, taken);
    taken.add(key(name));
    return name;
  };

  // --- Which score each file is ---
  // A file the last sync knew is that score, whatever it says inside. Another file is the score it
  // names, unless that score already has a file here (a copy made in the folder): then it is new.
  // The exception is a file written for a new title while the old file is still here (another
  // device's rename, half arrived): it takes over, and the old file is ignored from now on.
  const fileOf = new Map<string, FolderFile>();
  for (const f of files) {
    const e = entryOfFile.get(f.name);
    if (e) fileOf.set(e.id, f);
  }
  const strangers: FolderFile[] = [];
  for (const f of files) {
    if (entryOfFile.has(f.name)) continue;
    // Not read (it should have been: the last sync did not know it), or not a score.
    if (!f.read) {
      unreadable++;
      continue;
    }
    const id = f.read.id;
    const had = id ? fileOf.get(id) : undefined;
    const e = id ? entryOf.get(id) : undefined;
    if (id && !had) fileOf.set(id, f);
    else if (id && had && e && had.name === e.file && had.lastModified === e.fileModified && f.read.replaces !== undefined && key(f.read.replaces) === key(e.file)) {
      fileOf.set(id, f);
      retired.push({ file: had.name, fileModified: had.lastModified });
    } else strangers.push(f);
  }

  // --- Each score the library, the folder or the last sync knows ---
  const ids = new Set([...entryOf.keys(), ...recordOf.keys(), ...fileOf.keys()]);
  for (const id of ids) {
    const r = recordOf.get(id);
    const f = fileOf.get(id);
    const e = entryOf.get(id);
    const linked = (file: FolderFile, record: LocalScore): SyncEntry => ({ id, file: file.name, fileModified: file.lastModified, rev: record.updatedAt });

    if (!r && !f) continue; // Gone on both sides: forgotten.

    if (!e) {
      if (r && !f) actions.push({ type: 'write', id, file: claim(r.title) });
      else if (!r && f) actions.push({ type: 'import', id, file: f.name });
      else if (r && f) {
        // Both sides have it and no sync has seen them together: the same score, or two to keep.
        if (f.read && same(f.read.score, r.score)) entries.push(linked(f, r));
        else if (!f.read) unreadable++;
        else actions.push(conflict(id, f, r));
      }
      continue;
    }

    // A file found under another name (renamed in the folder, or by another device for a new
    // title) changed if it was written from another version of the record.
    const moved = !!f && f.name !== e.file;
    let fileChanged = !!f && (moved ? f.read?.rev !== e.rev : f.lastModified !== e.fileModified);
    if (f && f.read === null) {
      // The file changed into something unreadable: left alone, and looked at again next time.
      unreadable++;
      entries.push(e);
      continue;
    }
    const recordChanged = !!r && r.updatedAt !== e.rev;

    if (r && f) {
      // Changed, but to what the record already holds (the same edit made twice, a file touched): in step.
      if (fileChanged && f.read && same(f.read.score, r.score)) {
        entries.push(linked(f, r));
        continue;
      }
      if (fileChanged && !f.read) fileChanged = false; // Not read: nothing to bring in.
      if (!recordChanged && !fileChanged) entries.push(moved ? linked(f, r) : e);
      else if (recordChanged && !fileChanged) {
        // The title changed: the file follows it, and the old one goes once the new one is written.
        if (fileNameFits(f.name, r.title)) actions.push({ type: 'write', id, file: f.name });
        else actions.push({ type: 'write', id, file: claim(r.title), remove: f.name });
      } else if (!recordChanged) actions.push({ type: 'import', id, file: f.name, expected: r.updatedAt });
      else actions.push(conflict(id, f, r));
    } else if (r) {
      // The file is gone (deleted, or moved out of the folder). The score stays; it is written
      // again only once it changes.
      if (recordChanged) actions.push({ type: 'write', id, file: claim(r.title) });
      else entries.push(e);
    } else if (f) {
      // The score was deleted here. Its file stays; it comes back only if the file changes.
      if (fileChanged && f.read) actions.push({ type: 'import', id, file: f.name });
      else entries.push(moved ? { ...e, file: f.name, fileModified: f.lastModified } : e);
    }
  }

  // --- Files that are scores of their own ---
  for (const f of strangers) actions.push({ type: 'import', id: newId(), file: f.name });

  return { actions, entries, retired, unreadable };

  function conflict(id: string, f: FolderFile, r: LocalScore): SyncAction {
    const copyTitle = conflictTitle(r.title, now);
    return { type: 'conflict', id, file: f.name, expected: r.updatedAt, copyId: newId(), copyTitle, copyFile: claim(copyTitle) };
  }
}

/** True when a file must be read before planning: the last sync did not see it as it is now. */
export function needsReading(file: { name: string; lastModified: number }, state: SyncState): boolean {
  if (state.retired?.some((x) => x.file === file.name && x.fileModified === file.lastModified)) return false;
  const e = state.entries.find((x) => x.file === file.name);
  return !e || e.fileModified !== file.lastModified;
}
