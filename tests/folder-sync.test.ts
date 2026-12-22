import { describe, expect, it } from 'vitest';
import { newScore } from '../src/model/score';
import { FORMAT_VERSION } from '../src/model/format';
import type { Score } from '../src/model/types';
import type { ScoreFolder } from '../src/io/folderAccess';
import { parseNative } from '../src/io/files';
import {
  conflictTitle,
  fileNameFits,
  folderFileText,
  isFolderScoreFile,
  planSync,
  readFolderFile,
  safeStem,
  uniqueFileName,
  type FolderFile,
  type LocalScore,
  type SyncState,
} from '../src/state/folderSync';
import { syncMessage, syncOnce } from '../src/state/folderSyncRun';
import { Library, memoryBackend } from '../src/state/library';

const BASE = JSON.stringify(newScore());
const titled = (title: string, tempo = 100): Score => ({ ...(JSON.parse(BASE) as Score), id: 's', title, tempo });
const local = (id: string, title: string, updatedAt: number, tempo = 100): LocalScore => ({ id, title, updatedAt, score: titled(title, tempo) });
const file = (name: string, lastModified: number, read?: FolderFile['read']): FolderFile => ({ name, lastModified, ...(read !== undefined ? { read } : {}) });
const NOW = new Date(2026, 11, 20);

function ids() {
  let n = 0;
  return () => `new-${++n}`;
}
const plan = (records: LocalScore[], files: FolderFile[], state: SyncState = { entries: [] }) => planSync(records, files, state, { newId: ids(), now: NOW });

describe('file names', () => {
  it('makes names every system takes', () => {
    expect(safeStem('  Étude: No. 1 / “Rain”  ')).toBe('Étude No 1 Rain');
    expect(safeStem('')).toBe('Untitled score');
    expect(safeStem('../..')).toBe('Untitled score');
    expect(safeStem('CON')).toBe('CON score');
    expect(safeStem('x'.repeat(200)).length).toBe(80);
  });

  it('never lands on a name in use, whatever its case', () => {
    const taken = new Set(['etude.cadenza.json', 'etude 2.cadenza.json']);
    expect(uniqueFileName('Etude', taken)).toBe('Etude 3.cadenza.json');
    expect(uniqueFileName('Waltz', taken)).toBe('Waltz.cadenza.json');
  });

  it('knows when a file is already named for its title', () => {
    expect(fileNameFits('Etude.cadenza.json', 'Etude')).toBe(true);
    expect(fileNameFits('Etude 2.cadenza.json', 'Etude')).toBe(true);
    expect(fileNameFits('Etude in C.cadenza.json', 'Etude')).toBe(false);
    expect(fileNameFits('Untitled score.cadenza.json', 'Etude')).toBe(false);
  });

  it('looks at score files only', () => {
    expect(isFolderScoreFile('Etude.cadenza.json')).toBe(true);
    expect(isFolderScoreFile('Etude.JSON')).toBe(true);
    expect(isFolderScoreFile('Cadenza scores 2026-12-18.cadenza-library.json')).toBe(false);
    expect(isFolderScoreFile('.hidden.json')).toBe(false);
    expect(isFolderScoreFile('Etude.musicxml')).toBe(false);
  });

  it('names a conflicted copy by date', () => {
    expect(conflictTitle('Etude', NOW)).toBe('Etude (conflicted copy 2026-12-20)');
    expect(conflictTitle(' ', NOW)).toBe('Untitled score (conflicted copy 2026-12-20)');
  });
});

describe('the file in the folder', () => {
  it('is a score file that also says which score of the library it is', () => {
    const text = folderFileText({ id: 'a', updatedAt: 5, score: titled('Etude') });
    // The app's own reader opens it, and the extra field is not part of the score.
    expect(parseNative(text)).toEqual(titled('Etude'));
    expect(readFolderFile(text)).toEqual({ id: 'a', rev: 5, score: titled('Etude') });
    expect(readFolderFile(folderFileText({ id: 'a', updatedAt: 5, score: titled('Etude') }, 'Old.cadenza.json')).replaces).toBe('Old.cadenza.json');
  });

  it('reads a plain score file, and ignores a stamp that is not what it should be', () => {
    expect(readFolderFile(JSON.stringify(titled('Etude')))).toEqual({ score: titled('Etude') });
    const odd = JSON.stringify({ ...titled('Etude'), library: { id: 7, rev: 'x', replaces: {} } });
    expect(readFolderFile(odd)).toEqual({ score: titled('Etude') });
    expect(readFolderFile(JSON.stringify({ ...titled('Etude'), library: 'no' }))).toEqual({ score: titled('Etude') });
  });

  it('refuses what is not a score', () => {
    expect(() => readFolderFile('not json')).toThrow();
    expect(() => readFolderFile('{"version":1}')).toThrow();
    expect(() => readFolderFile(JSON.stringify({ ...titled('Etude'), parts: [{ measures: [] }] }))).toThrow();
  });
});

describe('the plan', () => {
  it('writes a score that is new in the browser', () => {
    expect(plan([local('a', 'Etude', 10)], [])).toEqual({ actions: [{ type: 'write', id: 'a', file: 'Etude.cadenza.json' }], entries: [], retired: [], unreadable: 0 });
  });

  it('gives two scores of one title two files, clear of files already there', () => {
    const p = plan([local('a', 'Etude', 10), local('b', 'etude', 11)], [file('Etude.cadenza.json', 1, { score: titled('Other') })]);
    expect(p.actions).toEqual([
      { type: 'write', id: 'a', file: 'Etude 2.cadenza.json' },
      { type: 'write', id: 'b', file: 'etude 3.cadenza.json' },
      { type: 'import', id: 'new-1', file: 'Etude.cadenza.json' },
    ]);
  });

  it('brings in a file that is new in the folder, under the id it names', () => {
    expect(plan([], [file('Etude.cadenza.json', 7, { id: 'a', rev: 3, score: titled('Etude') })]).actions).toEqual([{ type: 'import', id: 'a', file: 'Etude.cadenza.json' }]);
    // A file with no id (saved with Save file) gets a new one.
    expect(plan([], [file('Etude.cadenza.json', 7, { score: titled('Etude') })]).actions).toEqual([{ type: 'import', id: 'new-1', file: 'Etude.cadenza.json' }]);
  });

  const inStep: SyncState = { entries: [{ id: 'a', file: 'Etude.cadenza.json', fileModified: 7, rev: 10 }] };

  it('does nothing when neither side changed, without reading the file', () => {
    expect(plan([local('a', 'Etude', 10)], [file('Etude.cadenza.json', 7)], inStep)).toEqual({ actions: [], entries: inStep.entries, retired: [], unreadable: 0 });
  });

  it('writes the file when the browser is newer', () => {
    expect(plan([local('a', 'Etude', 12, 90)], [file('Etude.cadenza.json', 7)], inStep).actions).toEqual([{ type: 'write', id: 'a', file: 'Etude.cadenza.json' }]);
  });

  it('takes the file when the folder is newer', () => {
    const p = plan([local('a', 'Etude', 10)], [file('Etude.cadenza.json', 9, { id: 'a', rev: 44, score: titled('Etude', 60) })], inStep);
    expect(p.actions).toEqual([{ type: 'import', id: 'a', file: 'Etude.cadenza.json', expected: 10 }]);
  });

  it('keeps both when both changed', () => {
    const p = plan([local('a', 'Etude', 12, 90)], [file('Etude.cadenza.json', 9, { id: 'a', rev: 44, score: titled('Etude', 60) })], inStep);
    expect(p.actions).toEqual([
      {
        type: 'conflict',
        id: 'a',
        file: 'Etude.cadenza.json',
        expected: 12,
        copyId: 'new-1',
        copyTitle: 'Etude (conflicted copy 2026-12-20)',
        copyFile: 'Etude conflicted copy 2026-12-20.cadenza.json',
      },
    ]);
  });

  it('sees that both changed to the same thing', () => {
    const p = plan([local('a', 'Etude', 12, 90)], [file('Etude.cadenza.json', 9, { id: 'a', rev: 44, score: titled('Etude', 90) })], inStep);
    expect(p.actions).toEqual([]);
    expect(p.entries).toEqual([{ id: 'a', file: 'Etude.cadenza.json', fileModified: 9, rev: 12 }]);
  });

  it('with no sync before: the same score on both sides is linked, different ones are both kept', () => {
    const same = plan([local('a', 'Etude', 12)], [file('Mine.cadenza.json', 9, { id: 'a', rev: 3, score: titled('Etude') })]);
    expect(same).toEqual({ actions: [], entries: [{ id: 'a', file: 'Mine.cadenza.json', fileModified: 9, rev: 12 }], retired: [], unreadable: 0 });
    const differ = plan([local('a', 'Etude', 12)], [file('Mine.cadenza.json', 9, { id: 'a', rev: 3, score: titled('Etude', 60) })]);
    expect(differ.actions.map((a) => a.type)).toEqual(['conflict']);
  });

  it('a new title moves the file instead of adding one', () => {
    const p = plan([local('a', 'Nocturne', 12)], [file('Etude.cadenza.json', 7)], inStep);
    expect(p.actions).toEqual([{ type: 'write', id: 'a', file: 'Nocturne.cadenza.json', remove: 'Etude.cadenza.json' }]);
  });

  it('follows a file renamed in the folder', () => {
    // Renamed by hand: the same version of the record, so only the name is noted.
    const renamed = plan([local('a', 'Etude', 10)], [file('Study.cadenza.json', 7, { id: 'a', rev: 10, score: titled('Etude') })], inStep);
    expect(renamed).toEqual({ actions: [], entries: [{ id: 'a', file: 'Study.cadenza.json', fileModified: 7, rev: 10 }], retired: [], unreadable: 0 });
    // Renamed by another device for a new title: its version comes in, under the same id.
    const moved = plan([local('a', 'Etude', 10)], [file('Nocturne.cadenza.json', 9, { id: 'a', rev: 50, replaces: 'Etude.cadenza.json', score: titled('Nocturne') })], inStep);
    expect(moved.actions).toEqual([{ type: 'import', id: 'a', file: 'Nocturne.cadenza.json', expected: 10 }]);
  });

  it("takes another device's rename while the old file is still there, and ignores the old file from then on", () => {
    const files = [file('Etude.cadenza.json', 7), file('Nocturne.cadenza.json', 9, { id: 'a', rev: 50, replaces: 'Etude.cadenza.json', score: titled('Nocturne') })];
    const p = plan([local('a', 'Etude', 10)], files, inStep);
    expect(p.actions).toEqual([{ type: 'import', id: 'a', file: 'Nocturne.cadenza.json', expected: 10 }]);
    expect(p.retired).toEqual([{ file: 'Etude.cadenza.json', fileModified: 7 }]);
    // Later: the old file is still there, unchanged. Nothing is read or done about it.
    const after: SyncState = { entries: [{ id: 'a', file: 'Nocturne.cadenza.json', fileModified: 9, rev: 60 }], retired: p.retired };
    const next = plan([local('a', 'Nocturne', 60)], [file('Etude.cadenza.json', 7), file('Nocturne.cadenza.json', 9)], after);
    expect(next).toEqual({ actions: [], entries: after.entries, retired: p.retired, unreadable: 0 });
    // Once it goes it is forgotten; if it changes instead, it is a score of its own.
    expect(plan([local('a', 'Nocturne', 60)], [file('Nocturne.cadenza.json', 9)], after).retired).toEqual([]);
    const edited = plan([local('a', 'Nocturne', 60)], [file('Etude.cadenza.json', 8, { id: 'a', rev: 10, score: titled('Etude', 70) }), file('Nocturne.cadenza.json', 9)], after);
    expect(edited.actions).toEqual([{ type: 'import', id: 'new-1', file: 'Etude.cadenza.json' }]);
  });

  it('a copy of a file made in the folder is a score of its own', () => {
    const p = plan([local('a', 'Etude', 10)], [file('Etude.cadenza.json', 7), file('Etude copy.cadenza.json', 8, { id: 'a', rev: 10, score: titled('Etude') })], inStep);
    expect(p.actions).toEqual([{ type: 'import', id: 'new-1', file: 'Etude copy.cadenza.json' }]);
    expect(p.entries).toEqual(inStep.entries);
  });

  it('skips and counts files that cannot be read, new or known', () => {
    const p = plan([local('a', 'Etude', 10)], [file('Etude.cadenza.json', 9, null), file('Junk.json', 3, null)], inStep);
    expect(p).toEqual({ actions: [], entries: inStep.entries, retired: [], unreadable: 2 });
  });

  it('deletes nothing: a file that is gone stays gone until the score changes', () => {
    expect(plan([local('a', 'Etude', 10)], [], inStep)).toEqual({ actions: [], entries: inStep.entries, retired: [], unreadable: 0 });
    expect(plan([local('a', 'Etude', 12)], [], inStep).actions).toEqual([{ type: 'write', id: 'a', file: 'Etude.cadenza.json' }]);
  });

  it('deletes nothing: a score deleted here leaves its file, and comes back only if the file changes', () => {
    expect(plan([], [file('Etude.cadenza.json', 7)], inStep)).toEqual({ actions: [], entries: inStep.entries, retired: [], unreadable: 0 });
    const p = plan([], [file('Etude.cadenza.json', 9, { id: 'a', rev: 44, score: titled('Etude', 60) })], inStep);
    expect(p.actions).toEqual([{ type: 'import', id: 'a', file: 'Etude.cadenza.json' }]);
  });

  it('forgets a score gone on both sides', () => {
    expect(plan([], [], inStep)).toEqual({ actions: [], entries: [], retired: [], unreadable: 0 });
  });
});

// --- A round against a folder in memory ----------------------------------------------------------

function memoryFolder(seed: Record<string, string> = {}) {
  let clock = 1000;
  const files = new Map(Object.entries(seed).map(([name, text]) => [name, { text, lastModified: ++clock }]));
  const log: string[] = [];
  const folder: ScoreFolder = {
    list: async () => [...files].map(([name, f]) => ({ name, lastModified: f.lastModified, size: f.text.length })),
    read: async (name) => {
      log.push(`read ${name}`);
      return files.get(name)!.text;
    },
    write: async (name, text) => {
      log.push(`write ${name}`);
      files.set(name, { text, lastModified: ++clock });
      return clock;
    },
    modified: async (name) => files.get(name)?.lastModified ?? null,
    remove: async (name) => {
      log.push(`remove ${name}`);
      files.delete(name);
    },
  };
  return {
    folder,
    files,
    log,
    names: () => [...files.keys()].sort(),
    /** Change a file as another device (or the person) would. */
    put: (name: string, text: string) => void files.set(name, { text, lastModified: ++clock }),
    json: (name: string) => JSON.parse(files.get(name)!.text) as Score & { library?: { id: string; rev: number } },
  };
}

function device() {
  let t = 1_000_000;
  const library = new Library(memoryBackend(), () => (t += 1000));
  let state: SyncState = { entries: [] };
  const newId = ids();
  return {
    library,
    sync: async (folder: ScoreFolder) => {
      const done = await syncOnce(folder, library, state, { newId, now: () => NOW });
      state = done.state;
      return done.report;
    },
    titles: async () => (await library.list()).map((r) => r.title).sort(),
  };
}

describe('a sync', () => {
  it('writes every score to its own file, then has nothing more to do', async () => {
    const a = device();
    const f = memoryFolder();
    const etude = await a.library.create(titled('Etude'));
    await a.library.create(titled('Etude'));
    await a.library.create(titled(''));
    const report = await a.sync(f.folder);
    expect(report).toMatchObject({ written: 3, added: 0, updated: 0, unreadable: 0, failed: 0 });
    expect(f.names()).toEqual(['Etude 2.cadenza.json', 'Etude.cadenza.json', 'Untitled score.cadenza.json']);
    expect([f.json('Etude.cadenza.json').library?.id, f.json('Etude 2.cadenza.json').library?.id]).toContain(etude.id);
    f.log.length = 0;
    expect(syncMessage(await a.sync(f.folder))).toBe('');
    expect(f.log).toEqual([]);
  });

  it('carries scores and edits between two devices, both ways', async () => {
    const a = device();
    const b = device();
    const f = memoryFolder();
    const etude = await a.library.create(titled('Etude'));
    await a.sync(f.folder);
    expect(await b.sync(f.folder)).toMatchObject({ added: 1, written: 0 });
    expect((await b.library.get(etude.id))?.score).toEqual(titled('Etude'));

    await b.library.save(etude.id, titled('Etude', 72));
    await b.library.create(titled('Waltz'));
    expect(await b.sync(f.folder)).toMatchObject({ written: 2 });
    expect(await a.sync(f.folder)).toMatchObject({ added: 1, updated: 1, written: 0 });
    expect((await a.library.get(etude.id))?.score.tempo).toBe(72);
    expect(await a.titles()).toEqual(['Etude', 'Waltz']);
    // In step now: neither has anything to do.
    expect(syncMessage(await a.sync(f.folder))).toBe('');
    expect(syncMessage(await b.sync(f.folder))).toBe('');
  });

  it('keeps versions and the created time when a newer file comes in', async () => {
    const a = device();
    const f = memoryFolder();
    const etude = await a.library.create(titled('Etude'));
    await a.library.addVersion(etude.id, { id: 'v', name: 'First', at: 1, score: titled('Etude') });
    await a.sync(f.folder);
    f.put('Etude.cadenza.json', JSON.stringify({ ...titled('Etude', 60), library: { id: etude.id, rev: 1 } }));
    await a.sync(f.folder);
    const record = await a.library.get(etude.id);
    expect(record?.score.tempo).toBe(60);
    expect(record?.createdAt).toBe(etude.createdAt);
    expect(record?.versions).toHaveLength(1);
    expect(record!.updatedAt).toBeGreaterThan(etude.updatedAt);
  });

  it('keeps both versions when a score changed on both sides', async () => {
    const a = device();
    const b = device();
    const f = memoryFolder();
    const etude = await a.library.create(titled('Etude'));
    await a.sync(f.folder);
    await b.sync(f.folder);
    await a.library.save(etude.id, titled('Etude', 60));
    await b.library.save(etude.id, titled('Etude', 180));
    await a.sync(f.folder);
    const report = await b.sync(f.folder);
    expect(report.conflicts).toEqual(['Etude (conflicted copy 2026-12-20)']);
    expect(syncMessage(report)).toContain('your version is kept as “Etude (conflicted copy 2026-12-20)”');
    // The folder's version under the score's own id, this device's version as a copy; both have files.
    expect((await b.library.get(etude.id))?.score.tempo).toBe(60);
    const copy = (await b.library.list()).find((r) => r.id !== etude.id)!;
    expect(copy.score).toMatchObject({ title: 'Etude (conflicted copy 2026-12-20)', tempo: 180 });
    expect(f.names()).toEqual(['Etude conflicted copy 2026-12-20.cadenza.json', 'Etude.cadenza.json']);
    expect(f.json('Etude.cadenza.json').tempo).toBe(60);
    expect(f.json('Etude conflicted copy 2026-12-20.cadenza.json')).toMatchObject({ tempo: 180, library: { id: copy.id } });
    // The other device gets the copy as a score; nothing more is in doubt.
    expect(await a.sync(f.folder)).toMatchObject({ added: 1, conflicts: [] });
    expect(await a.titles()).toEqual(['Etude', 'Etude (conflicted copy 2026-12-20)']);
    expect(syncMessage(await b.sync(f.folder))).toBe('');
  });

  it('renames the file with the score, on this device and the next, without a second score', async () => {
    const a = device();
    const b = device();
    const f = memoryFolder();
    const etude = await a.library.create(titled('Etude'));
    await a.sync(f.folder);
    await b.sync(f.folder);
    await a.library.rename(etude.id, 'Nocturne: in E♭');
    expect(await a.sync(f.folder)).toMatchObject({ written: 1 });
    expect(f.names()).toEqual(['Nocturne in E.cadenza.json']);
    expect(await b.sync(f.folder)).toMatchObject({ updated: 1, added: 0 });
    expect(await b.titles()).toEqual(['Nocturne: in E♭']);
    expect(syncMessage(await a.sync(f.folder))).toBe('');
  });

  it('leaves the old file when it changed meanwhile, and treats it as a score of its own', async () => {
    const a = device();
    const f = memoryFolder();
    const etude = await a.library.create(titled('Etude'));
    await a.sync(f.folder);
    await a.library.rename(etude.id, 'Nocturne');
    // Another device's edit lands in the old file after the folder was listed.
    const write = f.folder.write;
    f.folder.write = async (name, text) => {
      f.put('Etude.cadenza.json', JSON.stringify({ ...titled('Etude', 30), library: { id: etude.id, rev: 5 } }));
      return write(name, text);
    };
    await a.sync(f.folder);
    f.folder.write = write;
    expect(f.names()).toEqual(['Etude.cadenza.json', 'Nocturne.cadenza.json']);
    expect(await a.sync(f.folder)).toMatchObject({ added: 1 });
    expect(await a.titles()).toEqual(['Etude', 'Nocturne']);
  });

  it('skips files that are not scores, counts them, and leaves them alone', async () => {
    const a = device();
    const junk = { 'Broken.json': '{"version":1,"parts":', 'Notes.json': '{"hello":"world"}', 'Song.musicxml': '<score-partwise/>', 'All.cadenza-library.json': '{}' };
    const f = memoryFolder({ ...junk, 'Good.json': JSON.stringify(titled('Good')) });
    const report = await a.sync(f.folder);
    expect(report).toMatchObject({ added: 1, unreadable: 2, failed: 0 });
    expect(syncMessage(report)).toBe('Brought in 1 score from the folder. Skipped 2 files that could not be read as a score.');
    expect(await a.titles()).toEqual(['Good']);
    for (const [name, text] of Object.entries(junk)) expect(f.files.get(name)?.text).toBe(text);
    // Still counted at the next sync, but not read again until they change.
    f.log.length = 0;
    expect(await a.sync(f.folder)).toMatchObject({ added: 0, unreadable: 2 });
    expect(f.log).toEqual([]);
    f.put('Notes.json', JSON.stringify(titled('Notes')));
    expect(await a.sync(f.folder)).toMatchObject({ added: 1, unreadable: 1 });
    f.files.delete('Notes.json');
    // The plain score file was not rewritten either.
    expect(f.files.get('Good.json')?.text).toBe(JSON.stringify(titled('Good')));
  });

  it('leaves a file from a newer app alone, says so, and reads it again once the app is updated', async () => {
    const a = device();
    const f = memoryFolder({ 'New.json': JSON.stringify({ ...titled('New'), version: FORMAT_VERSION + 1 }) });
    const etude = await a.library.create(titled('Etude'));
    await a.sync(f.folder);
    const before = f.files.get('New.json')?.text;
    f.log.length = 0;
    const report = await a.sync(f.folder);
    expect(report).toMatchObject({ added: 0, unreadable: 0, newer: 1 });
    expect(syncMessage(report)).toContain('Skipped 1 file made with a newer version of Cadenza: update the app');
    expect(f.log.join()).toContain('New.json');
    expect(f.files.get('New.json')?.text).toBe(before);
    // A score of the library, changed by a newer app on another device: not written over here.
    const newer = JSON.stringify({ ...titled('Etude', 30), version: FORMAT_VERSION + 1, library: { id: etude.id, rev: 5 } });
    f.put('Etude.cadenza.json', newer);
    expect(await a.sync(f.folder)).toMatchObject({ written: 0, updated: 0, newer: 2 });
    expect(f.files.get('Etude.cadenza.json')?.text).toBe(newer);
  });

  it('never deletes: a deleted score keeps its file, a deleted file keeps its score', async () => {
    const a = device();
    const f = memoryFolder();
    const etude = await a.library.create(titled('Etude'));
    const waltz = await a.library.create(titled('Waltz'));
    await a.sync(f.folder);
    const gone = await a.library.remove(etude.id);
    f.files.delete('Waltz.cadenza.json');
    expect(syncMessage(await a.sync(f.folder))).toBe('');
    expect(f.names()).toEqual(['Etude.cadenza.json']);
    expect(await a.titles()).toEqual(['Waltz']);
    // Undoing the delete is back in step with the file; editing the other score writes its file again.
    await a.library.restore(gone!);
    await a.library.save(waltz.id, titled('Waltz', 50));
    expect(await a.sync(f.folder)).toMatchObject({ written: 1, added: 0, updated: 0 });
    expect(f.names()).toEqual(['Etude.cadenza.json', 'Waltz.cadenza.json']);
  });

  it('does not overwrite an edit made while the sync ran', async () => {
    const a = device();
    const f = memoryFolder();
    const etude = await a.library.create(titled('Etude'));
    await a.sync(f.folder);
    f.put('Etude.cadenza.json', JSON.stringify({ ...titled('Etude', 60), library: { id: etude.id, rev: 1 } }));
    // The edit lands after the records were listed, before the file's score is taken.
    const read = f.folder.read;
    f.folder.read = async (name) => {
      await a.library.save(etude.id, titled('Etude', 200));
      return read(name);
    };
    const first = await a.sync(f.folder);
    f.folder.read = read;
    expect(first).toMatchObject({ updated: 0, conflicts: [] });
    expect((await a.library.get(etude.id))?.score.tempo).toBe(200);
    // The next sync sees both changed, and keeps both.
    const second = await a.sync(f.folder);
    expect(second.conflicts).toHaveLength(1);
    expect((await a.library.list()).map((r) => r.score.tempo).sort()).toEqual([200, 60]);
  });

  it('carries on past a file that cannot be written, and tries it again', async () => {
    const a = device();
    const f = memoryFolder();
    await a.library.create(titled('Etude'));
    await a.library.create(titled('Waltz'));
    const write = f.folder.write;
    f.folder.write = async (name, text) => {
      if (name.startsWith('Etude')) throw new Error('disk full');
      return write(name, text);
    };
    const report = await a.sync(f.folder);
    expect(report).toMatchObject({ written: 1, failed: 1 });
    expect(syncMessage(report)).toContain('1 change could not be made');
    f.folder.write = write;
    expect(await a.sync(f.folder)).toMatchObject({ written: 1, failed: 0 });
    expect(f.names()).toEqual(['Etude.cadenza.json', 'Waltz.cadenza.json']);
  });
});

describe('a score taken from outside', () => {
  it('is refused when the record is not the version expected', async () => {
    const library = new Library(memoryBackend());
    const etude = await library.create(titled('Etude'));
    expect(await library.takeOutside(etude.id, titled('Etude', 60), etude.updatedAt - 1)).toBeNull();
    expect(await library.takeOutside(etude.id, titled('Etude', 60), undefined)).toBeNull();
    expect(await library.takeOutside('nobody', titled('Etude', 60), 5)).toBeNull();
    expect((await library.get(etude.id))?.score.tempo).toBe(100);
  });

  it("does not pass for this tab's own save: the open score asks before overwriting it", async () => {
    const library = new Library(memoryBackend());
    const etude = await library.create(titled('Etude'));
    await library.takeOutside(etude.id, titled('Etude', 60), etude.updatedAt);
    const res = await library.saveChecked(etude.id, titled('Etude', 200));
    expect('conflict' in res && res.conflict.score.tempo).toBe(60);
  });

  it('tells the folder sync about local changes, not about its own', async () => {
    const library = new Library(memoryBackend());
    let heard = 0;
    library.onLocalChange(() => heard++);
    const etude = await library.create(titled('Etude'));
    await library.rename(etude.id, 'Study');
    await library.remove(etude.id);
    expect(heard).toBe(3);
  });
});
