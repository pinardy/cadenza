import { beforeEach, describe, expect, it } from 'vitest';
import { firstSelection, newScore } from '../src/model/score';
import { clearViewBreaks, deleteSelectedBar } from '../src/state/commands';
import { store } from '../src/state/store';
import { setupMatches } from '../src/ui/SetupPanel';

describe('Undo beside the notice of a removal', () => {
  beforeEach(() => {
    const score = newScore();
    store.set({ score, selection: firstSelection(score), notice: null, past: [], future: [] });
  });

  it('offers Undo after a bar is deleted, and Undo brings the bar back', () => {
    const bars = store.get().score.bars.length;
    deleteSelectedBar();
    const notice = store.get().notice;
    expect(notice?.text).toBe('Bar 1 deleted.');
    expect(notice?.brief).toBe(true);
    expect(store.get().score.bars.length).toBe(bars - 1);
    notice?.actions?.[0].run();
    expect(store.get().score.bars.length).toBe(bars);
  });

  it('offers nothing when nothing was removed', () => {
    clearViewBreaks();
    expect(store.get().notice?.actions).toBeUndefined();
    expect(store.get().notice?.text).toBe('This layout has no breaks.');
  });
});

describe('searching Score setup', () => {
  it('wants every word, in any case and order', () => {
    expect(setupMatches('Guitar and chord charts Capo Easiest capo', 'capo guitar')).toBe(true);
    expect(setupMatches('Instruments Violin Treble', 'capo')).toBe(false);
    expect(setupMatches('anything', '  ')).toBe(true);
  });
});
