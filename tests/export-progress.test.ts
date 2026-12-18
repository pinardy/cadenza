import { describe, expect, it } from 'vitest';
import { renderWithProgress } from '../src/audio/exportAudio';

/** Just enough of an OfflineAudioContext: rendering stops at each suspend until resume() is called. */
function fakeContext() {
  const stops: (() => void)[] = [];
  let resumed = () => {};
  return {
    length: 128 * 100,
    sampleRate: 1000,
    suspend: () => new Promise<void>((res) => stops.push(res)),
    resume: () => (resumed(), Promise.resolve()),
    async startRendering() {
      for (const stop of stops) await new Promise<void>((res) => ((resumed = res), stop()));
      return 'buffer';
    },
  } as unknown as OfflineAudioContext;
}

describe('audio export progress', () => {
  it('reports rising progress up to 1', async () => {
    const seen: number[] = [];
    expect(await renderWithProgress(fakeContext(), { onProgress: (f) => seen.push(f) })).toBe('buffer');
    expect(seen.length).toBeGreaterThan(10);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(1);
  });

  it('cancel rejects with an AbortError while rendering', async () => {
    const abort = new AbortController();
    const run = renderWithProgress(fakeContext(), { signal: abort.signal, onProgress: () => abort.abort() });
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  });
});
