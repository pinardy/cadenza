/**
 * One round of keeping the library in a folder: list the folder, read what changed, plan
 * (folderSync.ts), then write files and take scores in. The folder and the library are passed in,
 * so tests run it against a folder in memory.
 *
 * Nothing is ever deleted except a score's own file under its old title, after the file under
 * the new title is written, and only while the old file is still as this sync last wrote it.
 */
import type { ScoreFolder } from '../io/folderAccess';
import { folderFileText, isFolderScoreFile, needsReading, planSync, readFolderFile, type FolderFile, type FolderScore, type RetiredFile, type SyncEntry, type SyncState } from './folderSync';
import { NewerFormatError } from '../model/format';
import type { Library } from './library';

/** Larger files are not read (no score is anywhere near): counted as unreadable. */
const MAX_FILE_BYTES = 64 * 1024 * 1024;

export interface SyncReport {
  /** Scores written to the folder. */
  written: number;
  /** Scores brought in from the folder: new ones, and newer copies. */
  added: number;
  updated: number;
  /** Titles of the copies kept where a score changed on both sides. */
  conflicts: string[];
  /** Files that could not be read as a score. */
  unreadable: number;
  /** Files that need a newer version of the app. */
  newer?: number;
  /** Steps that failed (a file that could not be written): tried again at the next sync. */
  failed: number;
  /** Records the sync changed or added. */
  changed: string[];
}

export interface RunOptions {
  newId: () => string;
  now?: () => Date;
}

export async function syncOnce(folder: ScoreFolder, library: Library, state: SyncState, { newId, now = () => new Date() }: RunOptions): Promise<{ state: SyncState; report: SyncReport }> {
  const report: SyncReport = { written: 0, added: 0, updated: 0, conflicts: [], unreadable: 0, failed: 0, changed: [] };
  const records = await library.list();

  // --- The folder: every score file, read when it is not as the last sync saw it ---
  const files: FolderFile[] = [];
  const newer = new Set<string>();
  for (const f of await folder.list()) {
    if (!isFolderScoreFile(f.name)) continue;
    const file: FolderFile = { name: f.name, lastModified: f.lastModified };
    if (state.unreadable?.some((x) => x.file === f.name && x.fileModified === f.lastModified)) file.read = null;
    else if (needsReading(f, state)) {
      let read: FolderScore | null = null;
      try {
        if (f.size <= MAX_FILE_BYTES) read = readFolderFile(await folder.read(f.name));
      } catch (err) {
        // Not a score, damaged, or unreadable: skipped and counted. A newer app's file is read again each time, as this app may be updated.
        if (err instanceof NewerFormatError) newer.add(f.name);
      }
      file.read = read;
    }
    files.push(file);
  }
  const fileOf = new Map(files.map((f) => [f.name, f]));

  const plan = planSync(records, files, state, { newId, now: now() });
  report.unreadable = plan.unreadable - newer.size;
  if (newer.size) report.newer = newer.size;
  const entries: SyncEntry[] = [...plan.entries];
  const retired: RetiredFile[] = [...plan.retired];
  const before = new Map(state.entries.map((e) => [e.id, e]));
  /** What the last sync saw stays as it was for a score whose step did not happen: tried again next time. */
  const keepOld = (id: string) => {
    const e = before.get(id);
    if (e) entries.push(e);
  };

  const write = async (id: string, file: string, replaces?: string): Promise<boolean> => {
    const record = await library.get(id);
    if (!record) return false;
    const fileModified = await folder.write(file, folderFileText(record, replaces));
    entries.push({ id, file, fileModified, rev: record.updatedAt });
    return true;
  };

  for (const action of plan.actions) {
    try {
      if (action.type === 'write') {
        if (!(await write(action.id, action.file, action.remove))) {
          keepOld(action.id);
          continue;
        }
        report.written++;
        if (action.remove) {
          // The file under the old title goes, if it is still the one this sync knew.
          const old = before.get(action.id);
          const known = old?.file === action.remove ? old.fileModified : undefined;
          const removed = known !== undefined && (await folder.modified(action.remove).catch(() => null)) === known && (await folder.remove(action.remove).then(() => true, () => false));
          if (!removed && known !== undefined) retired.push({ file: action.remove, fileModified: known });
        }
        continue;
      }
      const read = fileOf.get(action.file)?.read;
      const fileModified = fileOf.get(action.file)?.lastModified;
      if (!read || fileModified === undefined) {
        keepOld(action.id);
        continue;
      }
      const keep = action.type === 'conflict' ? { id: action.copyId, title: action.copyTitle } : undefined;
      const took = await library.takeOutside(action.id, read.score, action.expected, keep);
      if (!took) {
        // The record changed since the plan was made (an edit just now): sorted out at the next sync.
        keepOld(action.id);
        continue;
      }
      entries.push({ id: action.id, file: action.file, fileModified, rev: took.record.updatedAt });
      report.changed.push(action.id);
      if (action.expected === undefined) report.added++;
      else if (action.type === 'import') report.updated++;
      if (action.type === 'conflict' && took.kept) {
        report.conflicts.push(took.kept.title);
        report.changed.push(took.kept.id);
        // The copy gets its file now; if that fails it is written at the next sync, as any new score.
        await write(took.kept.id, action.copyFile).catch(() => report.failed++);
      }
    } catch {
      report.failed++;
      keepOld(action.id);
    }
  }

  const unreadable = files.filter((f) => f.read === null && !newer.has(f.name)).map((f) => ({ file: f.name, fileModified: f.lastModified }));
  return { state: { entries, ...(retired.length ? { retired } : {}), ...(unreadable.length ? { unreadable } : {}) }, report };
}

/** "Wrote 2 scores to the folder. Brought in 1 score from the folder." Empty when nothing happened. */
export function syncMessage(r: SyncReport): string {
  const n = (k: number, what = 'score') => `${k} ${what}${k === 1 ? '' : 's'}`;
  const parts: string[] = [];
  if (r.written) parts.push(`Wrote ${n(r.written)} to the folder.`);
  if (r.added) parts.push(`Brought in ${n(r.added)} from the folder.`);
  if (r.updated) parts.push(`Updated ${n(r.updated)} from the folder.`);
  if (r.conflicts.length) {
    parts.push(
      r.conflicts.length === 1
        ? `One score was changed both here and in the folder: your version is kept as “${r.conflicts[0]}”.`
        : `${r.conflicts.length} scores were changed both here and in the folder: your versions are kept as conflicted copies.`,
    );
  }
  if (r.unreadable) parts.push(`Skipped ${n(r.unreadable, 'file')} that could not be read as a score.`);
  if (r.newer) parts.push(`Skipped ${n(r.newer, 'file')} made with a newer version of Cadenza: update the app (reload it while online).`);
  if (r.failed) parts.push(`${n(r.failed, 'change')} could not be made; the next sync tries again.`);
  return parts.join(' ');
}
