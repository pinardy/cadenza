import { afterAll, describe, expect, it, vi } from 'vitest';
import { player } from '../src/audio/player';
import { DEFAULT_PRACTICE } from '../src/audio/practice';
import { exampleScore } from '../src/model/example';
import { firstSelection } from '../src/model/score';
import { togglePlayback } from '../src/state/commands';
import { startMediaSession } from '../src/state/mediaSession';
import { store } from '../src/state/store';

const handlers: Record<string, (() => void) | null> = {};
const session = { metadata: null as unknown, playbackState: 'none', setActionHandler: (a: string, h: (() => void) | null) => (handlers[a] = h) };
Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true });
vi.stubGlobal('MediaMetadata', class { constructor(init: object) { Object.assign(this, init); } });
afterAll(() => vi.unstubAllGlobals());

const settle = () => Promise.resolve();

describe('media session', () => {
  it('shows the score while playing and maps media keys to playback commands', async () => {
    const play = vi.spyOn(player, 'play').mockImplementation(() => {});
    vi.spyOn(player, 'stop').mockImplementation(() => {});
    const score = exampleScore();
    store.set({ score, selection: firstSelection(score), view: 'all', practice: DEFAULT_PRACTICE, range: null, rangeEnds: null });
    const stop = startMediaSession();

    togglePlayback();
    await settle();
    expect(session.metadata).toMatchObject({ title: 'Ode to Joy', artist: 'Ludwig van Beethoven', album: 'Cadenza' });
    expect((session.metadata as MediaMetadata).artwork.at(-1)?.src).toMatch(/pwa-512\.png$/);
    expect(session.playbackState).toBe('playing');

    store.set({ playhead: { time: 5, measureIdx: 2, tick: 0 } });
    handlers.pause!();
    await settle();
    expect(session.playbackState).toBe('paused');
    expect(session.metadata).not.toBeNull();

    handlers.play!();
    expect(play).toHaveBeenLastCalledWith(score, 2, expect.anything(), expect.anything(), expect.anything(), 0);
    handlers.nexttrack!(); // the next rehearsal mark, bar 9
    expect(play.mock.lastCall?.[1]).toBe(8);
    handlers.seekbackward!();
    expect(play.mock.lastCall?.[1]).toBe(7);

    handlers.stop!();
    await settle();
    expect(store.get().playing).toBe(false);
    expect(session.playbackState).toBe('none');
    expect(session.metadata).toBeNull();
    expect(handlers.play).toBeNull();
    stop();
    vi.restoreAllMocks();
  });
});
