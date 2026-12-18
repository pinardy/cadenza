import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newScore } from '../src/model/score';
import { saveFile, saveFileAs } from '../src/state/commands';
import { forgetUnlistedFile, saveCopy } from '../src/state/saveFile';
import { store } from '../src/state/store';

type Permission = 'granted' | 'prompt' | 'denied';
const g = globalThis as { showSaveFilePicker?: unknown; showOpenFilePicker?: unknown };

/** A file handle as Chrome gives it, writing to `writes`. */
function fakeHandle(name: string, content = '', permission: Permission = 'granted') {
  const writes: string[] = [];
  return {
    kind: 'file' as const,
    name,
    writes,
    queryPermission: vi.fn(async () => permission),
    requestPermission: vi.fn(async (): Promise<Permission> => 'granted'),
    getFile: async () => new File([content], name),
    createWritable: async () => {
      let text = '';
      return { write: async (t: string) => void (text += t), close: async () => void writes.push(text) };
    },
  };
}

beforeEach(() => {
  forgetUnlistedFile();
  store.set({ score: { ...newScore(), title: 'Etude' }, scoreId: null, notice: null });
});
afterEach(() => {
  delete g.showSaveFilePicker;
  delete g.showOpenFilePicker;
  vi.restoreAllMocks();
});

describe('save in place', () => {
  it('downloads a copy where the browser cannot write files', async () => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      expect(this.download).toBe('Etude.cadenza.json');
    });
    await saveFile();
    expect(click).toHaveBeenCalledOnce();
  });

  it('asks once, then writes back to the same file; Save as asks again', async () => {
    const first = fakeHandle('Etude.cadenza.json');
    const second = fakeHandle('Etude 2.cadenza.json');
    const picker = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(second);
    g.showSaveFilePicker = picker;

    await saveFile();
    await saveFile();
    expect(picker).toHaveBeenCalledOnce();
    expect(picker.mock.calls[0][0]).toMatchObject({ suggestedName: 'Etude.cadenza.json' });
    expect(first.writes).toHaveLength(2);
    expect(JSON.parse(first.writes[1]).title).toBe('Etude');
    expect(store.get().notice?.text).toBe('Saved to Etude.cadenza.json.');

    await saveFileAs();
    expect(picker).toHaveBeenCalledTimes(2);
    expect(picker.mock.calls[1][0]).toMatchObject({ startIn: first });
    await saveFile();
    expect(second.writes).toHaveLength(2);
    expect(first.writes).toHaveLength(2);

    // Save a copy (Export, the error screen) leaves the score with its own file.
    const copy = fakeHandle('Copy.cadenza.json');
    picker.mockResolvedValueOnce(copy);
    await saveCopy();
    await saveFile();
    expect(copy.writes).toHaveLength(1);
    expect(second.writes).toHaveLength(3);
  });

  it('cancelling the picker saves nothing', async () => {
    g.showSaveFilePicker = vi.fn().mockRejectedValue(new DOMException('Cancelled', 'AbortError'));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    await saveFile();
    expect(click).not.toHaveBeenCalled();
    expect(store.get().notice).toBeNull();
  });
});
