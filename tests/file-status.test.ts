import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { exampleScore } from '../src/model/example';
import { newScore } from '../src/model/score';
import { openScoreFile, saveFile, setMeta, undo } from '../src/state/commands';
import { fileStatus } from '../src/state/fileStatus';
import { forgetUnlistedFile } from '../src/state/saveFile';
import { store } from '../src/state/store';

const g = globalThis as { showSaveFilePicker?: unknown };

function fakeHandle(name: string, content = '') {
  return {
    kind: 'file' as const,
    name,
    getFile: async () => new File([content], name),
    createWritable: async () => ({ write: async () => undefined, close: async () => undefined }),
  };
}

beforeEach(() => {
  forgetUnlistedFile();
  store.set({ score: { ...newScore(), title: 'Etude' }, scoreId: null, notice: null });
});
afterEach(() => {
  delete g.showSaveFilePicker;
});

it('marks a score linked to a file as edited until it is saved again; undo back clears it', async () => {
  expect(fileStatus()).toBeNull();
  g.showSaveFilePicker = vi.fn().mockResolvedValue(fakeHandle('Etude.cadenza.json'));
  await saveFile();
  expect(fileStatus()).toEqual({ name: 'Etude.cadenza.json', edited: false });

  setMeta({ title: 'Etude no. 2' });
  expect(fileStatus()?.edited).toBe(true);
  undo();
  expect(fileStatus()?.edited).toBe(false);

  setMeta({ title: 'Etude no. 3' });
  await saveFile();
  expect(fileStatus()?.edited).toBe(false);

  // A new score has no file.
  forgetUnlistedFile();
  expect(fileStatus()).toBeNull();
});

it('a Cadenza file opened with its handle starts unedited', async () => {
  g.showSaveFilePicker = vi.fn();
  const handle = fakeHandle('Ode.cadenza.json', JSON.stringify({ ...exampleScore(), title: 'Ode' }));
  await openScoreFile(await handle.getFile(), handle);
  expect(fileStatus()).toEqual({ name: 'Ode.cadenza.json', edited: false });
  setMeta({ title: 'Ode to joy' });
  expect(fileStatus()?.edited).toBe(true);
});
