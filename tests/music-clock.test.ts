import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { player } from '../src/audio/player';

// When the music started on the page's clock, which recorded and played-along notes are timed against.

/** The player as if audio had been running for `seconds`, music starting 2 s in, heard 30 ms late. */
function running(seconds: number, timestamp?: { contextTime: number; performanceTime: number }) {
  const inside = player as unknown as { ctx: unknown; musicT0: number | null };
  inside.ctx = { currentTime: seconds, outputLatency: 0.03, baseLatency: 0.01, ...(timestamp ? { getOutputTimestamp: () => timestamp } : {}) };
  inside.musicT0 = 2;
}

describe('the start of the music', () => {
  const inside = player as unknown as { ctx: unknown; musicT0: number | null };
  const before = { ctx: inside.ctx, musicT0: inside.musicT0 };
  beforeEach(() => void vi.spyOn(performance, 'now').mockReturnValue(10_000));
  afterEach(() => {
    vi.restoreAllMocks();
    Object.assign(inside, before);
  });

  it('is read from the output timestamp, or the audio clock without one', () => {
    // 5 s in, so 3 s of music have played.
    running(5, { contextTime: 4.9, performanceTime: 9_940 });
    expect(player.musicStart()).toBeCloseTo(7_040);
    running(5);
    expect(player.musicStart()).toBeCloseTo(7_030);
  });

  it("is not thrown by WebKit's timestamp, which is out by as long as the audio has run", () => {
    running(5, { contextTime: 4.998, performanceTime: 10_000 + 4_998 });
    expect(player.musicStart()).toBeCloseTo(7_030);
  });
});
