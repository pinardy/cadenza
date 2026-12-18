import { describe, expect, it } from 'vitest';
import { enterNote } from '../src/model/edit';
import { firstSelection, newScore } from '../src/model/score';
import { guideText, type GuideState } from '../src/ui/guide';

const Q = { base: 'q', dots: 0 } as const;

function state(patch: Partial<GuideState> = {}): GuideState {
  const score = newScore();
  return { score, selection: firstSelection(score), value: Q, pencil: false, playing: false, showPiano: true, tab: 'notes', touch: true, ...patch };
}

describe('guide line', () => {
  it('tells a newcomer what the next tap does', () => {
    expect(guideText(state())).toBe('Tap a piano key to write a quarter note. Bar 1.');
    expect(guideText(state({ touch: false }))).toBe('Bar 1: rest. Type A to G to write a quarter note here.');
    expect(guideText(state({ pencil: true, value: { base: 'h', dots: 1 } }))).toBe('Tap the staff to place a dotted half note. Write is on.');
  });

  it('names the selected note and its place', () => {
    const s = state();
    const r = enterNote(s.score, s.selection!, [{ step: 'E', alter: 0, octave: 5 }], Q)!;
    const onNote = { ...s, score: r.score, selection: firstSelection(r.score) };
    expect(guideText(onNote)).toBe('E5 quarter note: use the keys to change it. Bar 1, beat 1.');
    expect(guideText({ ...onNote, tab: 'marks' })).toMatch(/^Tap a mark to add it to E5\./);
    // Straight after typing, the cursor is on the next rest and marks go on the note just written.
    expect(guideText({ ...s, score: r.score, selection: r.selection, tab: 'marks' })).toBe('Tap a mark to add it to the E5 you just wrote.');
    expect(guideText({ ...s, tab: 'marks' })).toBe('Tap a note first: marks go on notes.');
  });
});
