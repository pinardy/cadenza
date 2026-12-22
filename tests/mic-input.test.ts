import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { player } from '../src/audio/player';
import { midiToFreq } from '../src/audio/pitchDetect';
import { midi } from '../src/model/pitch';
import { firstSelection, newScore } from '../src/model/score';
import { undo } from '../src/state/commands';
import { micRunning, micView, setMicSettings, startMic, stopMic, toggleMic } from '../src/state/micInput';
import { finishRecording, isRecording, loadRecording } from '../src/state/recorder';
import { store } from '../src/state/store';
import { FakeAudioContext, resetFakeAudio } from './fakeAudio';

// The microphone from Start to Stop, sung into with made-up sound. What a sound is heard as is
// tested in pitch-detect.test.ts.

const RATE = 44_100;
const track = { stop: vi.fn(), getSettings: () => ({}) };
const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
const ask = vi.fn();

beforeEach(async () => {
  await loadRecording();
  resetFakeAudio();
  localStorage.clear();
  track.stop.mockClear();
  ask.mockReset().mockResolvedValue(stream);
  vi.stubGlobal('AudioContext', FakeAudioContext);
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: ask } });
  setMicSettings({ mode: 'step', refA: 440 });
  const score = newScore({ instruments: ['flute'], bars: 4, tempo: 120 });
  store.set({ score, selection: firstSelection(score), notice: null, playing: false, playhead: null, range: null, past: [], future: [], concertPitch: false });
  store.set({ value: { ...store.get().value, base: 'q', dots: 0 } });
});

afterEach(() => {
  stopMic();
  if (isRecording()) finishRecording();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  Reflect.deleteProperty(navigator, 'mediaDevices');
});

/** A held note, a little like a voice (a few overtones), or silence. */
const sing = (note: number | null, seconds: number, refA = 440) => {
  const f = note === null ? 0 : midiToFreq(note, refA);
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    const t = (2 * Math.PI * f * i) / RATE;
    return note === null ? 0 : 0.2 * (Math.sin(t) + 0.4 * Math.sin(2 * t) + 0.2 * Math.sin(3 * t));
  });
};
const mic = () => FakeAudioContext.made.at(-1)!;
const written = () => store.get().score.parts[0].measures.flatMap((m) => m.events.map((e) => `${e.pitches.map(midi).join('+') || '-'}${e.base}`));
const press = (key: string) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));

describe('writing from the microphone', () => {
  it('writes each note heard at the cursor, with the note value chosen', async () => {
    await startMic();
    expect(micView()).toMatchObject({ phase: 'listening', running: 'step', error: null });
    for (const n of [72, 74, 76]) {
      mic().hear(sing(n, 0.4));
      mic().hear(sing(null, 0.2));
    }
    expect(written().slice(0, 4)).toEqual(['72q', '74q', '76q', '-q']);
    expect(micView().written).toBe(3);
    press('Escape');
    expect(micRunning()).toBe(false);
    expect(store.get().notice?.text).toBe('Wrote 3 notes from the microphone.');
    expect(track.stop).toHaveBeenCalled();
    expect(mic().state).toBe('closed');
    // Nothing more is taken in.
    mic().hear(sing(79, 0.4));
    expect(written().slice(0, 4)).toEqual(['72q', '74q', '76q', '-q']);
  });

  it('shows the note and how loud it is in the tuner, writing nothing, by the A chosen', async () => {
    const before = store.get().score;
    await startMic('tuner');
    mic().hear(sing(69, 0.3, 430));
    expect(micView().note).toBe(69);
    expect(micView().reading).toBeCloseTo(68.6, 1);
    expect(micView().level).toBeGreaterThan(0.5);
    setMicSettings({ refA: 430 });
    mic().hear(sing(69, 0.3, 430));
    expect(micView().reading).toBeCloseTo(69, 1);
    expect(store.get().score).toBe(before);
    stopMic();
    expect(micView()).toMatchObject({ phase: 'off', running: null, note: null, reading: null, level: 0 });
  });

  it('records a take in time, without the other instruments, and stops with it', async () => {
    vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] });
    vi.advanceTimersByTime(10_000_000);
    const downbeat = performance.now() + 2000;
    const play = vi.spyOn(player, 'play').mockImplementation(() => undefined);
    vi.spyOn(player, 'stop').mockImplementation(() => undefined);
    vi.spyOn(player, 'musicStart').mockReturnValue(downbeat);
    await startMic('take');
    expect(isRecording()).toBe(true);
    expect(play.mock.lastCall![0].parts.every((p) => p.muted)).toBe(true);
    /** Sound and the page's clock, together. */
    const live = (samples: Float32Array) => {
      for (let i = 0; i + 1024 <= samples.length; i += 1024) {
        vi.advanceTimersByTime((1024 / RATE) * 1000);
        mic().hear(samples.slice(i, i + 1024));
      }
    };
    live(sing(null, 2));
    live(sing(72, 1));
    live(sing(76, 1));
    press(' ');
    expect(isRecording()).toBe(false);
    expect(written().slice(0, 2)).toEqual(['72h', '76h']);
    // The microphone notices at the next sound.
    live(sing(null, 0.05));
    expect(micRunning()).toBe(false);
    expect(store.get().past).toHaveLength(1);
    undo();
    expect(written()[0]).toBe('-w');
  });

  it('says what went wrong when there is no microphone to use', async () => {
    const reason = async (name: string) => {
      ask.mockRejectedValueOnce(new DOMException('', name));
      await startMic();
      expect(micRunning()).toBe(false);
      expect(store.get().notice).toEqual({ text: micView().error, kind: 'error' });
      return micView().error;
    };
    expect(await reason('NotAllowedError')).toContain('access was not allowed');
    expect(await reason('NotFoundError')).toContain('No microphone was found');
    expect(await reason('NotReadableError')).toContain('Another app may be using it');
    expect(await reason('Odd')).toBe('The microphone could not be started.');
    FakeAudioContext.refuse = true;
    await startMic();
    expect(micView()).toMatchObject({ phase: 'off', error: 'The microphone could not be started.' });
    expect(track.stop).toHaveBeenCalled();
    Reflect.deleteProperty(navigator, 'mediaDevices');
    await startMic();
    expect(micView().error).toMatch(/cannot use a microphone|secure page/);
  });

  it('gives up when the sound of the device never starts, and lets go of the microphone', async () => {
    vi.useFakeTimers();
    FakeAudioContext.device = false;
    const started = startMic();
    await vi.advanceTimersByTimeAsync(3900);
    expect(micView().phase).toBe('asking');
    await vi.advanceTimersByTimeAsync(200);
    await started;
    expect(micView()).toMatchObject({ phase: 'off', error: expect.stringContaining('Check that speakers or headphones are connected') });
    expect(track.stop).toHaveBeenCalled();
    expect(mic().state).toBe('closed');
  });

  it('can be cancelled while it is asking, and while the sound is starting', async () => {
    let allow: (s: unknown) => void = () => undefined;
    ask.mockReturnValueOnce(new Promise((r) => (allow = r)));
    const first = startMic();
    expect(micView().phase).toBe('asking');
    toggleMic();
    allow(stream);
    await first;
    expect(micView().phase).toBe('off');
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(FakeAudioContext.made).toHaveLength(0);

    vi.useFakeTimers();
    let begin: () => void = () => undefined;
    vi.spyOn(FakeAudioContext.prototype, 'resume').mockImplementation(function (this: FakeAudioContext) {
      return new Promise((r) => (begin = () => ((this.state = 'running'), r())));
    });
    const second = startMic();
    await vi.advanceTimersByTimeAsync(10);
    toggleMic();
    begin();
    await second;
    expect(micRunning()).toBe(false);
    expect(track.stop).toHaveBeenCalledTimes(2);
    expect(mic().state).toBe('closed');
  });

  it('needs somewhere to write, except as a tuner, and not a percussion staff', async () => {
    store.set({ selection: null });
    await startMic();
    expect(store.get().notice?.text).toBe('Select a note or rest to write from first.');
    const drums = newScore({ instruments: ['drum-kit'], bars: 1 });
    store.set({ score: drums, selection: firstSelection(drums) });
    await startMic('take');
    expect(store.get().notice?.text).toContain('not percussion');
    expect(ask).not.toHaveBeenCalled();
    await startMic('tuner');
    expect(micRunning()).toBe(true);
  });
});
