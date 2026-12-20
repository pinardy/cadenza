import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TICKS_PER_QUARTER } from '../src/model/durations';
import {
  deleteEvent,
  enterNote,
  enterNoteAt,
  setAccidental,
  setDynamic,
  setValue,
  setVoice,
  toggleArticulation,
  toggleChordPitch,
  toggleTie,
  transpose,
  type EditResult,
} from '../src/model/edit';
import { toggleOctaveLine } from '../src/model/lines';
import { setOffset } from '../src/model/offsets';
import { fitDrumNotes } from '../src/model/percussion';
import { checkSharing, clone, fork, locate, newScore, ownBar, ownMeasure, ownPart, validate } from '../src/model/score';
import { setChordSymbol, setLyric } from '../src/model/text';
import { displayScore, editShown } from '../src/model/written';
import type { Pitch, Score, Selection } from '../src/model/types';
import { engrave, type EngraveOptions } from '../src/render/engrave';
import { nudge, redo, undo } from '../src/state/commands';
import { store } from '../src/state/store';

// Performance: an edit copies only the bars it changes. These tests hold the two halves of that
// bargain: the score an edit starts from is never changed (undo keeps it), and every bar the edit
// did not touch is the very same object in the new score (so drawing and saving can skip it).

const Q = { base: 'q', dots: 0 } as const;
const W = { base: 'w', dots: 0 } as const;
const p = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const STEPS: Pitch['step'][] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
const BARS = 12;

/** Violin, B flat clarinet (transposing) and cello: every bar four quarter notes. Nothing in it is shared with another score. */
function trio(): Score {
  let score = newScore({ bars: BARS, key: 1, instruments: ['violin', 'clarinet', 'cello'] });
  score.parts.forEach((part, pi) => {
    for (let m = 0; m < BARS; m++) {
      for (let beat = 0; beat < 4; beat++) {
        score = enterNoteAt(score, part.id, m, beat * TICKS_PER_QUARTER, [p(STEPS[(m + beat + pi) % 7], pi === 2 ? 3 : 4)], Q, false)!.score;
      }
    }
  });
  expect(score.bars).toHaveLength(BARS);
  return clone(score);
}

/** The selection of note `i` of a bar of a part (voice 1). */
const at = (score: Score, partIdx: number, bar: number, i = 0): Selection => ({
  partId: score.parts[partIdx].id,
  eventId: score.parts[partIdx].measures[bar].events[i].id,
});

/** The bars of `next` that are not the very objects of `prev`, as "part:bar". */
function changedBars(prev: Score, next: Score): string[] {
  const out: string[] = [];
  next.parts.forEach((part, pi) =>
    part.measures.forEach((m, mi) => {
      if (m !== prev.parts[pi]?.measures[mi]) out.push(`${pi}:${mi}`);
    }),
  );
  return out;
}

/**
 * Run an edit on `src` and check that `src` is left exactly as it was, that the result is a valid
 * score, and that the only bars copied are `touched`.
 */
function shares(src: Score, run: (score: Score) => EditResult | null, touched: string[]): Score {
  const before = JSON.stringify(src);
  const result = run(src);
  expect(result).not.toBeNull();
  const out = (result as EditResult).score;
  expect(JSON.stringify(src)).toBe(before);
  expect(out).not.toBe(src);
  expect(validate(out)).toEqual([]);
  expect(changedBars(src, out)).toEqual(touched);
  return out;
}

beforeAll(() => checkSharing(true));
afterAll(() => checkSharing(false));

describe('edits share what they do not change', () => {
  it('copies one bar for a change to one note, and leaves the score it started from alone', () => {
    const src = trio();
    const sel = at(src, 0, 5, 1);
    const out = shares(src, (s) => transpose(s, sel, 1), ['0:5']);
    expect(out.bars).toBe(src.bars);
    expect(out.parts[1]).toBe(src.parts[1]);
    expect(out.parts[2]).toBe(src.parts[2]);
    // Bar 6 of the violin goes A B C D: its second note moves up to C.
    expect(locate(out, sel)?.event.pitches).toEqual([p('C', 5)]);
    expect(locate(src, sel)?.event.pitches).toEqual([p('B')]);
    shares(src, (s) => setAccidental(s, sel, 1), ['0:5']);
    shares(src, (s) => toggleArticulation(s, sel, 'staccato'), ['0:5']);
    shares(src, (s) => setDynamic(s, sel, 'mf'), ['0:5']);
    shares(src, (s) => toggleChordPitch(s, sel, p('A'), Q), ['0:5']);
    shares(src, (s) => setLyric(s, sel, 'la'), ['0:5']);
    shares(src, (s) => setChordSymbol(s, sel, 'Am7'), ['0:5']);
    shares(src, (s) => deleteEvent(s, sel), ['0:5']);
    shares(src, (s) => setValue(s, sel, { base: '8', dots: 0 }), ['0:5']);
  });

  it('copies only the bars a note runs into', () => {
    const src = trio();
    // A whole note written on beat 3 of bar 6 runs on into bar 7.
    shares(src, (s) => enterNote(s, at(s, 2, 5, 2), [p('G', 3)], W), ['2:5', '2:6']);
    // A tie into the next bar, to a rest there: the note is written again in that bar.
    const rested = shares(src, (s) => deleteEvent(s, at(s, 0, 4, 0)), ['0:4']);
    shares(rested, (s) => toggleTie(s, at(s, 0, 3, 3)), ['0:3', '0:4']);
    // A note in the last bar that needs a new bar adds one to every staff, and copies nothing else.
    const longer = shares(src, (s) => enterNote(s, at(s, 0, BARS - 1, 3), [p('C', 5)], W), ['0:11', '0:12', '1:12', '2:12']);
    expect(longer.bars).toHaveLength(BARS + 1);
    expect(src.bars).toHaveLength(BARS);
  });

  it('writes in voice 2 without copying the other bars of the staff', () => {
    const src = trio();
    const opened = setVoice(src, at(src, 0, 4), 2) as EditResult;
    expect(changedBars(src, opened.score)).toEqual(['0:4']);
    const written = shares(opened.score, (s) => enterNote(s, opened.selection as Selection, [p('C')], Q), ['0:4']);
    const note = { partId: src.parts[0].id, eventId: written.parts[0].measures[4].voice2![0].id };
    expect(locate(written, note)?.voice).toBe(2);
    const moved = shares(written, (s) => transpose(s, note, 2), ['0:4']);
    expect(moved.parts[0].measures[4].voice2![0].pitches).toEqual([p('E')]);
    // Voice 1 of the bar, and every other bar, is as it was.
    expect(moved.parts[0].measures[4].events).toEqual(src.parts[0].measures[4].events);
    expect(moved.parts[0].measures[3]).toBe(src.parts[0].measures[3]);
    shares(moved, (s) => deleteEvent(s, note), ['0:4']);
  });

  it('edits a transposing staff as written, copying only the edited bar', () => {
    const src = trio();
    const sel = at(src, 1, 7, 2);
    // Concert F in bar 8 of the clarinet is written G (in A major); a step up is written A, which sounds G.
    expect(locate(src, sel)?.event.pitches).toEqual([p('F')]);
    const out = shares(src, (s) => editShown(s, sel.partId, false, (shown) => transpose(shown, sel, 1)), ['1:7']);
    expect(locate(out, sel)?.event.pitches).toEqual([p('G')]);
    // Key signatures come back as the very bars they were.
    out.bars.forEach((bar, i) => expect(bar).toBe(src.bars[i]));
    // The score as shown is made bar by bar too: only the edited bar is turned to written pitch again.
    const shownBefore = displayScore(src, false);
    const shownAfter = displayScore(out, false);
    expect(changedBars(shownBefore, shownAfter)).toEqual(['1:7']);
    expect(shownBefore.parts[1].measures[7].events[2].pitches).toEqual([p('G')]);
    expect(shownAfter.parts[1].measures[7].events[2].pitches).toEqual([p('A')]);
    expect(shownAfter.parts[0]).toBe(out.parts[0]);
  });

  it('copies only the bars under an octave line when a staff has one', () => {
    const base = trio();
    const lined = (toggleOctaveLine(base, at(base, 0, 2, 0), '8va') as EditResult).score;
    const src = clone(lined);
    const sel = at(src, 0, 9, 1);
    // The edit works on the notes as shown: the bars under the line are turned and turned back, the rest are shared.
    const out = shares(src, (s) => editShown(s, sel.partId, false, (shown) => transpose(shown, sel, 1)), ['0:2', '0:9']);
    expect(out.parts[0].measures[2]).toEqual(src.parts[0].measures[2]);
    expect(changedBars(displayScore(src, false), displayScore(out, false))).toEqual(['0:2', '0:9']);
  });

  it('fits drum notes after a move, and moves a mark, in the one bar they are in', () => {
    // A drum staff: every note moved is fitted to the drum map, without touching the bars that already fit.
    let drums = newScore({ bars: 6, instruments: ['drum-kit', 'flute'] });
    for (let m = 0; m < 6; m++) drums = enterNoteAt(drums, drums.parts[0].id, m, 0, [{ ...p('F', 5), head: 'x' }], Q, false)!.score;
    drums = fitDrumNotes(clone(drums), [drums.parts[0].id]);
    const hit = at(drums, 0, 3);
    const fitted = shares(
      drums,
      (s) => {
        const moved = transpose(s, hit, 1);
        return moved && { ...moved, score: fitDrumNotes(moved.score, [hit.partId]) };
      },
      ['0:3'],
    );
    expect(locate(fitted, hit)?.event.pitches).toEqual([{ ...p('G', 5), head: 'x' }]);
    expect(fitDrumNotes(fitted, [hit.partId])).toBe(fitted);
    // A dynamic dragged by hand: its offset is kept on the note, in a copy of that bar alone.
    const src = trio();
    const sel = at(src, 2, 8, 0);
    const marked = shares(src, (s) => setDynamic(s, sel, 'p'), ['2:8']);
    shares(marked, (s) => ({ score: setOffset(s, 'dynamic', sel.eventId, { dx: 1, dy: 2 }) as Score, selection: sel }), ['2:8']);
    expect(locate(marked, sel)?.event.offsets).toBeUndefined();
  });

  it('keeps what a forked score has not taken a copy of, and copies each thing once', () => {
    const src = trio();
    const score = fork(src);
    expect(score.parts[0]).toBe(src.parts[0]);
    const part = ownPart(score, 0);
    expect(part).not.toBe(src.parts[0]);
    expect(ownPart(score, 0)).toBe(part);
    expect(part.measures[3]).toBe(src.parts[0].measures[3]);
    const measure = ownMeasure(score, 0, 3);
    expect(measure).not.toBe(src.parts[0].measures[3]);
    expect(measure).toEqual(src.parts[0].measures[3]);
    expect(ownMeasure(score, 0, 3)).toBe(measure);
    const bar = ownBar(score, 0);
    expect(bar).toEqual(src.bars[0]);
    expect(bar).not.toBe(src.bars[0]);
    expect(score.bars[1]).toBe(src.bars[1]);
    // What is still shared cannot be written to while sharing is checked.
    expect(() => (score.parts[1].measures[0].events[0].pitches = [])).toThrow(TypeError);
    // A score copied whole owns everything: the same calls hand back what is there.
    const whole = clone(src);
    expect(ownMeasure(whole, 0, 3)).toBe(whole.parts[0].measures[3]);
  });
});

describe('undo and redo with shared bars', () => {
  it('goes back to the very score it had, and every score in the history stays as it was', () => {
    const first = trio();
    const selection = at(first, 0, 5, 1);
    store.set({ score: first, selection, past: [], future: [], coalesce: null, range: null, item: null, freeText: null, filtered: null, playing: false });
    const snapshot = JSON.stringify(first);
    nudge(1);
    const second = store.get().score;
    store.set({ coalesce: null });
    nudge(1);
    const third = store.get().score;
    expect(changedBars(first, second)).toEqual(['0:5']);
    expect(changedBars(second, third)).toEqual(['0:5']);
    const later = [JSON.stringify(second), JSON.stringify(third)];
    undo();
    expect(store.get().score).toBe(second);
    undo();
    expect(store.get().score).toBe(first);
    expect(JSON.stringify(first)).toBe(snapshot);
    redo();
    redo();
    expect(store.get().score).toBe(third);
    expect([JSON.stringify(second), JSON.stringify(third)]).toEqual(later);
    expect(locate(third, selection)?.event.pitches).toEqual([p('D', 5)]);
  });
});

describe('the engraver knows an unchanged bar by its object', () => {
  // Every test here draws whole scores in jsdom: slow on small CI runners.
  vi.setConfig({ testTimeout: 30_000 });

  beforeAll(() => {
    // jsdom has no canvas: VexFlow then measures text as best it can. Keep its warning out of the output.
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('writes out only the edited bar when a score is drawn again after an edit', () => {
    const src = trio();
    const opts: EngraveOptions = { width: 900, zoom: 1, selection: null, visible: src.parts.map((part) => part.id), incremental: true } as EngraveOptions;
    const container = document.createElement('div');
    document.body.append(container);
    engrave(container, src, opts);
    const first = container.innerHTML;
    const sel = at(src, 0, 5, 1);
    const edited = (transpose(src, sel, 1) as EditResult).score;
    // Count the bars and measures written out (what the engraver does to give new content an id).
    const stringify = JSON.stringify;
    let written = 0;
    const spy = vi.spyOn(JSON, 'stringify').mockImplementation(((value: unknown, ...rest: []) => {
      if (value && typeof value === 'object' && ('events' in value || src.bars.includes(value as never))) written += 1;
      return stringify(value, ...rest);
    }) as typeof JSON.stringify);
    engrave(container, edited, opts);
    spy.mockRestore();
    expect(written).toBe(1);
    expect(container.innerHTML).not.toBe(first);
    // The drawing is the one a fresh engraving of the same score gives.
    const fresh = document.createElement('div');
    document.body.append(fresh);
    engrave(fresh, clone(edited), opts);
    const ids = (html: string) => html.replace(/id="[^"]*"/g, 'id=""');
    expect(ids(container.innerHTML)).toBe(ids(fresh.innerHTML));
    // Going back to the first score (undo) writes nothing out, and draws what it drew before.
    written = 0;
    const again = vi.spyOn(JSON, 'stringify').mockImplementation(((value: unknown, ...rest: []) => {
      if (value && typeof value === 'object' && 'events' in value) written += 1;
      return stringify(value, ...rest);
    }) as typeof JSON.stringify);
    engrave(container, src, opts);
    again.mockRestore();
    expect(written).toBe(0);
    expect(ids(container.innerHTML)).toBe(ids(first));
    container.remove();
    fresh.remove();
  });
});
