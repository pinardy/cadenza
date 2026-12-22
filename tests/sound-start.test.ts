import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { player, SOUND_FAILED } from '../src/audio/player';
import { firstSelection, newScore } from '../src/model/score';
import { togglePlayback } from '../src/state/commands';
import { startPlayAlong } from '../src/state/playAlong';
import { alongView, setAlongSettings } from '../src/state/playAlongView';
import { finishRecording, isRecording, loadRecording, recordNoteOn, startRecording } from '../src/state/recorder';
import { store } from '../src/state/store';
import { FakeAudioContext, resetFakeAudio } from './fakeAudio';

// When the audio clock never starts (Firefox with no sound device), playing stops and says so.

beforeEach(async () => {
  await loadRecording();
  resetFakeAudio();
  vi.stubGlobal('AudioContext', FakeAudioContext);
  vi.useFakeTimers();
  const score = newScore({ instruments: ['flute'], bars: 4 });
  store.set({ score, selection: firstSelection(score), notice: null, playing: false, playhead: null, range: null, past: [] });
});

afterEach(() => {
  if (isRecording()) finishRecording();
  player.stop();
  vi.advanceTimersByTime(300);
  // The next test gets a context of its own.
  Object.assign(player, { ctx: null, retryRate: null });
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const contexts = () => FakeAudioContext.made;
const failed = { text: SOUND_FAILED, kind: 'error' };

describe('sound that does not start', () => {
  it('stops playing and says so, and the next Play works once there is a device', () => {
    FakeAudioContext.device = false;
    togglePlayback();
    vi.advanceTimersByTime(3900);
    expect(store.get()).toMatchObject({ playing: true, notice: null });
    vi.advanceTimersByTime(200);
    expect(store.get()).toMatchObject({ playing: false, playhead: null, notice: failed });
    expect(contexts()[0].state).toBe('closed');

    FakeAudioContext.device = true;
    store.set({ notice: null });
    togglePlayback();
    expect(contexts()).toHaveLength(2);
    // At another sample rate: Firefox would go on failing at the same one.
    expect(contexts()[1].sampleRate).not.toBe(contexts()[0].sampleRate);
    for (let i = 0; i < 50; i++) {
      contexts()[1].run(0.1);
      vi.advanceTimersByTime(100);
    }
    expect(store.get()).toMatchObject({ playing: true, notice: null });
  });

  it('gives a slow device its time, and does not count while the page is hidden', () => {
    togglePlayback();
    vi.advanceTimersByTime(3000);
    contexts()[0].run(0.1);
    vi.advanceTimersByTime(3000);
    expect(store.get()).toMatchObject({ playing: true, notice: null });
    player.stop();

    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    togglePlayback();
    togglePlayback();
    vi.advanceTimersByTime(20_000);
    expect(store.get()).toMatchObject({ playing: true, notice: null });
    hidden.mockReturnValue(false);
    vi.advanceTimersByTime(4100);
    expect(store.get()).toMatchObject({ playing: false, notice: failed });
    hidden.mockRestore();
  });

  it('says so too when the browser has no audio at all, unless stopped first', () => {
    FakeAudioContext.refuse = true;
    togglePlayback();
    expect(store.get().playing).toBe(true);
    togglePlayback();
    vi.advanceTimersByTime(100);
    expect(store.get()).toMatchObject({ playing: false, notice: null });
    togglePlayback();
    vi.advanceTimersByTime(100);
    expect(store.get()).toMatchObject({ playing: false, notice: failed });
  });

  it('ends a recording without writing anything', () => {
    FakeAudioContext.device = false;
    const { score } = store.get();
    startRecording();
    recordNoteOn(60);
    vi.advanceTimersByTime(4200);
    expect(isRecording()).toBe(false);
    expect(store.get()).toMatchObject({ playing: false, notice: failed, past: [] });
    expect(store.get().score).toBe(score);
  });

  it('closes timed play-along instead of summing up', async () => {
    FakeAudioContext.device = false;
    const { score } = store.get();
    const part = score.parts[0];
    const measures = part.measures.map((m, i) => (i ? m : { events: [{ id: 'n', base: 'w' as const, dots: 0 as const, pitches: [{ step: 'C' as const, alter: 0 as const, octave: 5 }] }] }));
    store.set({ score: { ...score, parts: [{ ...part, measures }] } });
    localStorage.clear();
    setAlongSettings({ mode: 'time', input: 'keys' });
    expect(await startPlayAlong({ partIds: [part.id], place: { from: 0, to: null } })).toBeNull();
    expect(alongView().phase).toBe('counting');
    vi.advanceTimersByTime(4200);
    expect(alongView().phase).toBe('off');
    expect(store.get()).toMatchObject({ playing: false, notice: failed });
  });
});
