import { describe, expect, it } from 'vitest';
import { clefAt, firstSelection, keyAt, newScore, timeAt } from '../src/model/score';
import { undo } from '../src/state/commands';
import { store } from '../src/state/store';
import { applyBarChange, barTarget, endingStart } from '../src/ui/BarDialog';

function start(bars = 6) {
  const score = newScore({ bars });
  store.set({ score, selection: firstSelection(score), past: [], future: [], range: null });
  return score;
}

describe('bar dialogs', () => {
  it('targets the selected bars, the cursor bar, or bar 1', () => {
    const score = start();
    expect(barTarget({ score, selection: null, range: null })).toMatchObject({ bar: 0, bars: 1 });
    expect(barTarget({ score, selection: firstSelection(score, 0, 3), range: null })).toMatchObject({ bar: 3, bars: 1 });
    const range = { fromBar: 2, fromTick: 0, toBar: 4, toTick: 0, partIds: [score.parts[0].id] };
    expect(barTarget({ score, selection: null, range })).toMatchObject({ bar: 2, bars: 2 });
  });

  it('applies a time or key change from a bar on as one undo step', () => {
    start();
    expect(applyBarChange(2, { kind: 'time', time: { beats: 3, beatType: 4 } })).toBe(true);
    expect(timeAt(store.get().score, 1)).toMatchObject({ beats: 4 });
    expect(timeAt(store.get().score, 5)).toMatchObject({ beats: 3 });
    expect(store.get().past).toHaveLength(1);
    undo();
    expect(timeAt(store.get().score, 5)).toMatchObject({ beats: 4 });

    expect(applyBarChange(1, { kind: 'key', key: 2 })).toBe(true);
    expect(keyAt(store.get().score, 4)).toBe(2);
    // Nothing to change: no undo step.
    expect(applyBarChange(1, { kind: 'key', key: 2 })).toBe(false);
  });

  it('adds a 2nd ending after a 1st, and edits an ending from its first bar', () => {
    start();
    applyBarChange(2, { kind: 'ending', numbers: [1], length: 2 });
    const score = store.get().score;
    expect(endingStart(score, { bar: 4, bars: 1, partId: '' })).toEqual({ bar: 4, numbers: [2], length: 1 });
    expect(endingStart(score, { bar: 3, bars: 1, partId: '' })).toEqual({ bar: 2, numbers: [1], length: 2 });
    applyBarChange(2, { kind: 'ending', numbers: [], length: 1 });
    expect(store.get().score.bars.some((b) => b.ending)).toBe(false);
  });

  it('Insert bars… adds the bars before or after the bar, or at the end, as one undo step', () => {
    const score = start(4);
    const first = score.parts[0].measures.map((m) => m.events[0].id);
    const placed = () => store.get().score.parts[0].measures.map((m) => first.indexOf(m.events[0].id));
    expect(applyBarChange(1, { kind: 'insert', count: 3, where: 'before' })).toBe(true);
    expect(placed()).toEqual([0, -1, -1, -1, 1, 2, 3]);
    expect(store.get().past).toHaveLength(1);
    undo();
    expect(placed()).toEqual([0, 1, 2, 3]);
    applyBarChange(1, { kind: 'insert', count: 2, where: 'after' });
    expect(placed()).toEqual([0, 1, -1, -1, 2, 3]);
    applyBarChange(0, { kind: 'insert', count: 2, where: 'end' });
    expect(placed()).toEqual([0, 1, -1, -1, 2, 3, -1, -1]);
    expect(applyBarChange(0, { kind: 'insert', count: 0, where: 'end' })).toBe(false);
  });

  it('Clef… changes the clef from the selected note, mid-bar, or from the start of the bar', () => {
    const score = start(2);
    const partId = score.parts[0].id;
    expect(barTarget({ score, selection: firstSelection(score, 0, 1), range: null }).tick).toBe(0);
    applyBarChange(1, { kind: 'clef', partId, clef: 'bass', tick: 960 });
    const part = store.get().score.parts[0];
    expect(part.measures[1].clefChanges).toEqual([{ tick: 960, clef: 'bass' }]);
    expect([clefAt(part, 1, 0), clefAt(part, 1, 960)]).toEqual(['treble', 'bass']);
  });
});
