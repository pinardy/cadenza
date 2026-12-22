import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { player } from '../src/audio/player';
import { firstSelection, newScore } from '../src/model/score';
import { midi } from '../src/model/pitch';
import type { Score } from '../src/model/types';
import { stopPlayback, undo } from '../src/state/commands';
import { finishRecording, isRecording, loadRecording, pianoDown, pianoUp, recordHeard, setRecordSettings, startRecording, toggleRecording } from '../src/state/recorder';
import { store } from '../src/state/store';

// Live recording from Record to Stop: the keys, the count-in, the bars as they fill and the one undo
// step. What the notes played become is tested in recording.test.ts.

/** When the click's first downbeat falls, on the page's clock: one bar of 4/4 at 120 after Record. */
let downbeat = 0;
const play = vi.spyOn(player, 'play');
const live = vi.spyOn(player, 'liveNote');

function open(score: Score): void {
  store.set({ score, selection: firstSelection(score), notice: null, playing: false, playhead: null, range: null, past: [], future: [], concertPitch: false });
}
const fresh = (instrument = 'flute', bars = 4) => newScore({ instruments: [instrument], bars, tempo: 120 });

beforeEach(async () => {
  await loadRecording();
  localStorage.clear();
  vi.useFakeTimers();
  // Past the page's real age, so that an event's own time stamp (which is real) is not taken for one on this clock.
  vi.advanceTimersByTime(10_000_000);
  play.mockReset().mockImplementation(() => void (downbeat = performance.now() + 2000));
  live.mockReset();
  vi.spyOn(player, 'stop').mockImplementation(() => undefined);
  vi.spyOn(player, 'musicStart').mockImplementation(() => downbeat);
  setRecordSettings({ grid: 16, triplets: true, playAlong: true, split: true });
  open(fresh());
});

afterEach(() => {
  if (isRecording()) finishRecording();
  vi.useRealTimers();
});

/** Go to a beat after the first downbeat (0 is the downbeat itself). */
const toBeat = (beat: number) => vi.advanceTimersByTime(Math.max(0, downbeat + beat * 500 - performance.now()));
const key = (type: 'keydown' | 'keyup', k: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent(type, { key: k, bubbles: true, cancelable: true, ...more });
  document.body.dispatchEvent(e);
  return e;
};
/** Hold a key from one beat to another. */
const hold = (k: string, from: number, to: number) => {
  toBeat(from);
  key('keydown', k);
  toBeat(to);
  key('keyup', k);
};
/** The notes of a part's first voice: MIDI number and value, rests as "-". */
const written = (part = 0) =>
  store
    .get()
    .score.parts[part].measures.map((m) => m.events.map((e) => `${e.pitches.map(midi).join('+') || '-'}${e.base}${'.'.repeat(e.dots)}`).join(' '))
    .join(' | ');

describe('recording live', () => {
  it('writes the letters played along with the click, as one undo step', () => {
    const before = store.get().score;
    startRecording();
    expect(isRecording()).toBe(true);
    expect(store.get().playing).toBe(true);
    hold('a', 0, 1);
    hold('w', 1, 2);
    hold('k', 2, 4);
    key('keydown', ' ');
    expect(isRecording()).toBe(false);
    expect(written()).toBe('60q 61q 72h | -w | -w | -w');
    expect(live.mock.calls.map((c) => c.slice(0, 2))).toEqual([[60, 'flute'], [61, 'flute'], [72, 'flute']]);
    expect(store.get()).toMatchObject({ playing: false, notice: { text: 'Recorded 3 notes into bar 1. Undo takes back the whole take.' } });
    expect(store.get().past).toHaveLength(1);
    undo();
    expect(store.get().score).toEqual(before);
  });

  it('plays the click with a bar of count-in, the staff recorded silent, and the others only if wanted', () => {
    open(newScore({ instruments: ['flute', 'cello'], bars: 4 }));
    startRecording();
    const [heard, from, , , practice] = play.mock.lastCall!;
    expect(from).toBe(0);
    expect(practice).toMatchObject({ metronome: true, countIn: 1, loop: false });
    expect(heard.parts.map((p) => !!p.muted)).toEqual([true, false]);
    // Room to run on past the end.
    expect(heard.bars.length).toBeGreaterThan(50);
    finishRecording();
    startRecording({ playAlong: false });
    expect(play.mock.lastCall![0].parts.map((p) => !!p.muted)).toEqual([true, true]);
  });

  it('shows the bars as they fill, and adds bars when the take runs past the end', () => {
    open(fresh('flute', 1));
    startRecording();
    hold('a', 0, 4);
    toBeat(4.4);
    expect(written()).toMatch(/^60w/);
    expect(store.get().past).toHaveLength(0);
    hold('d', 6, 7);
    toBeat(8);
    key('keydown', 'Escape');
    expect(written()).toBe('60w | -h 64q -q');
    expect(store.get().score.bars).toHaveLength(2);
  });

  it('writes nothing, and leaves no undo step, when nothing was played', () => {
    const before = store.get().score;
    startRecording();
    toBeat(9);
    toggleRecording();
    expect(store.get()).toMatchObject({ score: before, past: [], notice: { text: 'Nothing was played, so nothing was written.' } });
  });

  it('keeps shortcuts out, repeats and held keys to one note, and Z and X for octaves', () => {
    startRecording();
    toBeat(0);
    const shortcut = vi.fn();
    window.addEventListener('keydown', shortcut);
    key('keydown', 'x');
    key('keydown', 'x', { repeat: true });
    key('keydown', 'a');
    key('keydown', 'a', { repeat: true });
    key('keydown', 'q');
    expect(key('keydown', 's', { ctrlKey: true }).defaultPrevented).toBe(false);
    window.removeEventListener('keydown', shortcut);
    expect(shortcut).not.toHaveBeenCalled();
    toBeat(2);
    key('keyup', 'a');
    key('keydown', 'z');
    hold('a', 2, 4);
    finishRecording();
    expect(written()).toMatch(/^72h 60h/);
  });

  it('lets go of every key when the window loses the keyboard', () => {
    startRecording();
    toBeat(0);
    key('keydown', 'a');
    pianoDown(1, 64);
    toBeat(1);
    window.dispatchEvent(new Event('blur'));
    toBeat(4);
    finishRecording();
    expect(written()).toMatch(/^60\+64q -/);
  });

  it('takes the on-screen piano, each finger letting go of its own key', () => {
    pianoDown(9, 60);
    startRecording();
    toBeat(0);
    pianoDown(1, 60);
    pianoDown(2, 67);
    toBeat(2);
    pianoUp(1);
    pianoUp(2);
    pianoUp(3);
    toBeat(4);
    finishRecording();
    expect(written()).toMatch(/^60\+67h/);
  });

  it('writes keys as the written notes of a transposing instrument, and heard notes as they sound', () => {
    open(fresh('clarinet'));
    startRecording();
    // The key C is a written C: a B♭ clarinet sounds B♭.
    hold('a', 0, 2);
    toBeat(2);
    recordHeard(58, true);
    toBeat(4);
    recordHeard(58, false);
    finishRecording();
    expect(written()).toMatch(/^58h 58h/);
  });

  it('records a piano into both staves', () => {
    open(newScore({ instruments: ['piano'], bars: 2, tempo: 120 }));
    startRecording();
    toBeat(0);
    pianoDown(1, 72);
    pianoDown(2, 41);
    toBeat(4);
    pianoUp(1);
    pianoUp(2);
    finishRecording();
    expect(written(0)).toMatch(/^72w/);
    expect(written(1)).toMatch(/^41w/);
  });

  it('ends when playback is stopped some other way', () => {
    startRecording();
    hold('a', 0, 4);
    stopPlayback();
    expect(isRecording()).toBe(false);
    expect(written()).toMatch(/^60w/);
  });

  it('asks for a place to record into', () => {
    store.set({ selection: null });
    startRecording();
    expect(isRecording()).toBe(false);
    expect(store.get().notice?.text).toContain('Select a bar to record into first');
  });
});
