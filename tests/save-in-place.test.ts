import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exampleScore } from '../src/model/example';
import { newScore } from '../src/model/score';
import { saveFile, saveFileAs } from '../src/state/commands';
import { takeSharedFiles, watchLaunches } from '../src/state/launch';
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

describe('files opened from the system (launchQueue)', () => {
  it('opens each file; a Cadenza file then saves back to itself, after asking for permission', async () => {
    const saved = fakeHandle('Ode.cadenza.json', JSON.stringify({ ...exampleScore(), title: 'Ode' }), 'prompt');
    let consumer: ((p: { files: unknown[] }) => void) | undefined;
    const win = { launchQueue: { setConsumer: (c: typeof consumer) => (consumer = c) }, location: { href: 'https://cadenza.test/' } } as unknown as Window;
    watchLaunches(Promise.resolve(), win);
    consumer!({ files: [saved] });
    await vi.waitFor(() => expect(store.get().score.title).toBe('Ode'));

    const picker = vi.fn();
    g.showSaveFilePicker = picker;
    await saveFile();
    expect(picker).not.toHaveBeenCalled();
    expect(saved.requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
    expect(JSON.parse(saved.writes[0]).title).toBe('Ode');
  });

  it('a MusicXML file opened the same way saves as a new Cadenza file', async () => {
    const xml = fakeHandle('Song.musicxml', '<score-partwise version="4.0"><work><work-title>Song</work-title></work><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes><note><rest/><duration>4</duration></note></measure></part></score-partwise>');
    let consumer: ((p: { files: unknown[] }) => void) | undefined;
    watchLaunches(Promise.resolve(), { launchQueue: { setConsumer: (c: typeof consumer) => (consumer = c) }, location: { href: 'https://cadenza.test/' } } as unknown as Window);
    consumer!({ files: [xml] });
    await vi.waitFor(() => expect(store.get().notice?.text).toMatch(/Song\.musicxml/));

    const target = fakeHandle('Song.cadenza.json');
    g.showSaveFilePicker = vi.fn().mockResolvedValue(target);
    await saveFile();
    expect(g.showSaveFilePicker).toHaveBeenCalledOnce();
    expect(xml.writes).toEqual([]);
    expect(target.writes).toHaveLength(1);
  });
});

it('takes the files a share left in the cache, in order, and clears them', async () => {
  const entries = new Map([
    ['https://cadenza.test/shared/5-10', new Response('b', { headers: { 'X-File-Name': encodeURIComponent('Zweite Stimme.abc') } })],
    ['https://cadenza.test/shared/5-2', new Response('a', { headers: { 'X-File-Name': 'One.mid' } })],
  ]);
  const cache = {
    keys: async () => [...entries.keys()].map((url) => ({ url })),
    match: async (r: { url: string }) => entries.get(r.url),
    delete: async (r: { url: string }) => entries.delete(r.url),
  };
  const files = await takeSharedFiles({ open: async () => cache } as unknown as CacheStorage);
  expect(files.map((f) => f.name)).toEqual(['One.mid', 'Zweite Stimme.abc']);
  expect(entries.size).toBe(0);
});
