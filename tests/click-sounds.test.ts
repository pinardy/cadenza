import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLICK_SOUNDS, clampClickVolume, clickVoice, scheduleClick } from '../src/audio/clickSounds';

/** Just enough of an audio context to record what a click builds and how loud its envelope peaks. */
function fakeContext() {
  const made: string[] = [];
  const peaks: number[] = [];
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime: (v: number) => void peaks.push(v),
    exponentialRampToValueAtTime() {},
  });
  const node = () => ({ gain: param(), frequency: param(), Q: param(), type: '', buffer: null, connect: (to: unknown) => to, start() {}, stop() {} });
  const ctx: Record<string, unknown> = {
    sampleRate: 8000,
    currentTime: 0,
    createBuffer: (_ch: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  };
  for (const kind of ['createGain', 'createOscillator', 'createBiquadFilter', 'createBufferSource']) {
    ctx[kind] = () => {
      made.push(kind);
      return node();
    };
  }
  return { ctx: ctx as unknown as BaseAudioContext, made, peaks };
}

describe('metronome sounds', () => {
  it('each sound schedules nodes, with a downbeat unlike the beat', () => {
    for (const { id } of CLICK_SOUNDS) {
      const { ctx, made, peaks } = fakeContext();
      scheduleClick(ctx, {} as AudioNode, 0.1, true, id);
      scheduleClick(ctx, {} as AudioNode, 0.5, false, id);
      expect(made.some((k) => k === 'createOscillator' || k === 'createBufferSource'), id).toBe(true);
      const accent = clickVoice(id, true);
      const beat = clickVoice(id, false);
      expect(accent.peak, id).toBeGreaterThan(beat.peak);
      expect(accent.freq, id).not.toBe(beat.freq);
      expect(peaks, id).toEqual([accent.peak, beat.peak]);
    }
  });

  it('scales with the click volume, and is silent at 0', () => {
    const { ctx, made, peaks } = fakeContext();
    scheduleClick(ctx, {} as AudioNode, 0, true, 'beep', 0.5);
    expect(peaks).toEqual([clickVoice('beep', true).peak * 0.5]);
    made.length = 0;
    scheduleClick(ctx, {} as AudioNode, 0, true, 'beep', 0);
    expect(made).toEqual([]);
    expect(clampClickVolume(3)).toBe(1.5);
    expect(clampClickVolume(Number.NaN)).toBe(1);
  });
});

describe('metronome preferences', () => {
  afterEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('are kept with the practice settings and read back (bad values dropped)', async () => {
    localStorage.setItem('cadenza:practice:v1', JSON.stringify({ metronome: true, clickSound: 'cowbell', clickVolume: 0.6 }));
    let { store } = await import('../src/state/store');
    expect(store.get().practice).toMatchObject({ metronome: true, clickSound: 'cowbell', clickVolume: 0.6 });

    const { setClickSound, setClickVolume } = await import('../src/state/commands');
    setClickSound('hihat');
    setClickVolume(9);
    expect(JSON.parse(localStorage.getItem('cadenza:practice:v1')!)).toMatchObject({ clickSound: 'hihat', clickVolume: 1.5 });

    localStorage.setItem('cadenza:practice:v1', JSON.stringify({ clickSound: 'gong' }));
    vi.resetModules();
    ({ store } = await import('../src/state/store'));
    expect(store.get().practice.clickSound).toBeUndefined();
  });
});
