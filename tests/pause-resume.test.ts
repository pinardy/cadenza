import { describe, expect, it, vi } from 'vitest';
import { player, resumeOffset } from '../src/audio/player';
import { DEFAULT_PRACTICE, practicePlan } from '../src/audio/practice';
import { exampleScore } from '../src/model/example';
import { firstSelection, locate } from '../src/model/score';
import { togglePlayback } from '../src/state/commands';
import { store } from '../src/state/store';

describe('pause and resume', () => {
  it('Space pauses on the note reached and the next Space carries on from that beat', () => {
    const play = vi.spyOn(player, 'play').mockImplementation(() => {});
    vi.spyOn(player, 'stop').mockImplementation(() => {});
    const score = exampleScore();
    store.set({ score, selection: firstSelection(score), view: 'all', practice: DEFAULT_PRACTICE, range: null, rangeEnds: null });
    togglePlayback();
    expect(play.mock.calls[0][1]).toBe(0);
    store.set({ playhead: { time: 5, measureIdx: 2, tick: 1000 } });
    togglePlayback();
    const s = store.get();
    expect(s.playing).toBe(false);
    expect(locate(s.score, s.selection)?.measureIdx).toBe(2);
    togglePlayback();
    expect(play.mock.calls[1][1]).toBe(2);
    expect(play.mock.calls[1][5]).toBe(1000);
    vi.restoreAllMocks();
  });

  it('finds where a bar reaches a tick in the plan', () => {
    const plan = practicePlan(exampleScore(), 1, DEFAULT_PRACTICE);
    expect(resumeOffset(plan, 1, 0)).toBe(0);
    const later = plan.positions.find((p) => p.measureIdx === 1 && p.tick > 0)!;
    expect(resumeOffset(plan, 1, later.tick)).toBeCloseTo(later.time);
  });
});
