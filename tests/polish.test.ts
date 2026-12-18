import { describe, expect, it } from 'vitest';
import type { RenderContext, StaveNote } from '../src/render/vexflow';
import { enterNote } from '../src/model/edit';
import { firstSelection, newScore } from '../src/model/score';
import type { NoteEvent, Part, Pitch } from '../src/model/types';
import { MARK_LINE_STEP, markLineOffset, sharedMarkLine } from '../src/render/markLines';
import { drawSpanners, hairpinFractions, noSpanners, type DrawnNote } from '../src/render/spanners';
import { guideText, type GuideState } from '../src/ui/guide';

// --- Dynamics lines -------------------------------------------------------------------------------

let n = 0;
const ev = (patch: Partial<NoteEvent> = {}): NoteEvent => ({ id: `e${++n}`, base: 'q', dots: 0, pitches: [{ step: 'C', alter: 0, octave: 5 }], ...patch });
const bar = (v1: Partial<NoteEvent>[], v2?: Partial<NoteEvent>[]) => ({ events: v1.map(ev), ...(v2 ? { voice2: v2.map(ev) } : {}) });
const part = (measures: Part['measures']): Part => ({ id: 'p', name: 'Violin', instrument: 'violin', clef: 'treble', measures });

describe('dynamics lines with two voices', () => {
  it('keeps one line for a single voice, or when only one voice has dynamics', () => {
    expect(sharedMarkLine(part([bar([{ dynamic: 'f' }, {}, {}, {}])]), 0, 0)).toBe(false);
    expect(sharedMarkLine(part([bar([{ dynamic: 'f' }, {}, {}, {}], [{}, {}, {}, {}])]), 0, 0)).toBe(false);
    expect(sharedMarkLine(part([bar([{}, {}, {}, {}], [{ dynamic: 'p' }, {}, {}, {}])]), 0, 0)).toBe(false);
  });

  it('gives voice 2 its own line when both voices have dynamics or hairpins on the system', () => {
    const p = part([bar([{ dynamic: 'f' }, {}, {}, {}], [{ dynamic: 'p' }, {}, {}, {}]), bar([{}, {}, {}, {}])]);
    expect(sharedMarkLine(p, 0, 1)).toBe(true);
    // A hairpin counts as much as a dynamic.
    const h = part([bar([{ hairpinStart: 'cresc' }, {}, {}, { hairpinEnd: true }], [{ hairpinStart: 'dim' }, {}, { hairpinEnd: true }, {}])]);
    expect(sharedMarkLine(h, 0, 0)).toBe(true);
    // Only the bars of the system count.
    expect(sharedMarkLine(p, 1, 1)).toBe(false);
  });

  it('counts a voice-2 hairpin carried over from an earlier system', () => {
    const p = part([
      bar([{}, {}, {}, {}], [{ hairpinStart: 'cresc' }, {}, {}, {}]),
      bar([{ dynamic: 'mf' }, {}, {}, {}], [{}, {}, {}, { hairpinEnd: true }]),
    ]);
    expect(sharedMarkLine(p, 1, 1)).toBe(true);
  });

  it('moves only voice 2, one step down', () => {
    expect(markLineOffset(true, 1)).toBe(0);
    expect(markLineOffset(true, 2)).toBe(MARK_LINE_STEP);
    expect(markLineOffset(false, 2)).toBe(0);
  });
});

// --- Hairpins and slurs across systems ------------------------------------------------------------

describe('hairpin pieces', () => {
  it('splits the opening evenly over its pieces', () => {
    expect(hairpinFractions(1)).toEqual([[0, 1]]);
    expect(hairpinFractions(2)).toEqual([
      [0, 0.5],
      [0.5, 1],
    ]);
    const three = hairpinFractions(3);
    expect(three).toHaveLength(3);
    expect(three[1][0]).toBeCloseTo(1 / 3);
    expect(three[1][1]).toBeCloseTo(2 / 3);
  });
});

/** A drawing context that records what is drawn on it. */
function recorder(name: string) {
  const lines: { from: [number, number]; to: [number, number] }[] = [];
  let fills = 0;
  let at: [number, number] = [0, 0];
  const ctx = {
    name,
    save: () => ctx,
    restore: () => ctx,
    setLineWidth: () => ctx,
    setFont: () => ctx,
    measureText: () => ({ width: 10 }),
    fillText: () => ctx,
    beginPath: () => ctx,
    moveTo: (x: number, y: number) => {
      at = [x, y];
      return ctx;
    },
    lineTo: (x: number, y: number) => {
      lines.push({ from: at, to: [x, y] });
      return ctx;
    },
    bezierCurveTo: () => ctx,
    stroke: () => ctx,
    fill: () => {
      fills++;
      return ctx;
    },
  };
  return { ctx: ctx as unknown as RenderContext, lines, fills: () => fills };
}

/** A note standing in for a VexFlow StaveNote: a head at x, on a staff whose top line is at `top`. */
function fakeNote(x: number, top: number): StaveNote {
  return {
    getNoteHeadBeginX: () => x,
    getNoteHeadEndX: () => x + 10,
    getStemDirection: () => 1,
    getYs: () => [top + 20],
    hasStem: () => true,
    getStemExtents: () => ({ topY: top - 15, baseY: top + 20 }),
    checkStave: () => ({ getYForLine: (l: number) => top + l * 10 }),
  } as unknown as StaveNote;
}

const pitch: Pitch = { step: 'C', alter: 0, octave: 5 };

function at(e: Partial<NoteEvent>, systemIdx: number, x: number, ctx: RenderContext): DrawnNote {
  return {
    ev: ev({ pitches: [pitch], ...e }),
    note: fakeNote(x, 100),
    ctx,
    systemIdx,
    voiceNo: 1,
    split: false,
    markY: 160,
    systemNoteStart: 50,
    rightEdge: 500,
  };
}

describe('spanners across system breaks', () => {
  it('draws a hairpin on every system it crosses, the middle ones full width', () => {
    const systems = [recorder('s0'), recorder('s1'), recorder('s2')];
    const open = noSpanners();
    drawSpanners(open, at({ hairpinStart: 'cresc' }, 0, 300, systems[0].ctx));
    drawSpanners(open, at({}, 1, 100, systems[1].ctx));
    drawSpanners(open, at({ pitches: [] }, 1, 300, systems[1].ctx));
    drawSpanners(open, at({ hairpinEnd: true }, 2, 200, systems[2].ctx));
    // Two lines per piece, one piece per system.
    for (const s of systems) expect(s.lines).toHaveLength(2);
    const middle = systems[1].lines;
    expect(Math.min(...middle.map((l) => l.from[0]))).toBe(50);
    expect(Math.max(...middle.map((l) => l.to[0]))).toBe(496);
    // A crescendo opens steadily: the middle piece is part-open at both ends.
    const gape = (l: { from: [number, number]; to: [number, number] }[], end: 'from' | 'to') => Math.abs(l[0][end][1] - l[1][end][1]);
    expect(gape(systems[0].lines, 'from')).toBe(0);
    expect(gape(middle, 'from')).toBeGreaterThan(0);
    expect(gape(middle, 'to')).toBeGreaterThan(gape(middle, 'from'));
    expect(gape(systems[2].lines, 'to')).toBeCloseTo(11);
    expect(open.hairpin).toBeNull();
  });

  it('keeps a hairpin on one system in one piece', () => {
    const s = recorder('s0');
    const open = noSpanners();
    drawSpanners(open, at({ hairpinStart: 'dim' }, 0, 100, s.ctx));
    drawSpanners(open, at({ hairpinEnd: true }, 0, 300, s.ctx));
    expect(s.lines).toHaveLength(2);
    expect(Math.abs(s.lines[0].from[1] - s.lines[1].from[1])).toBeCloseTo(11);
  });

  it('draws a slur on every system it crosses', () => {
    const systems = [recorder('s0'), recorder('s1'), recorder('s2'), recorder('s3')];
    const open = noSpanners();
    drawSpanners(open, at({ slurStart: true }, 0, 300, systems[0].ctx));
    drawSpanners(open, at({}, 1, 100, systems[1].ctx));
    drawSpanners(open, at({ pitches: [] }, 2, 100, systems[2].ctx));
    drawSpanners(open, at({ slurEnd: true }, 3, 200, systems[3].ctx));
    for (const s of systems) expect(s.fills()).toBe(1);
    expect(open.slur).toBeNull();
  });
});

// --- Guide line on touch screens: the action comes first --------------------------------------------

const Q = { base: 'q', dots: 0 } as const;
function state(patch: Partial<GuideState> = {}): GuideState {
  const score = newScore();
  return { score, selection: firstSelection(score), value: Q, pencil: false, playing: false, showPiano: true, tab: 'notes', touch: true, ...patch };
}

describe('guide line on touch', () => {
  it('leads with what to tap and puts the place last', () => {
    expect(guideText(state())).toMatch(/^Tap a piano key/);
    expect(guideText(state({ showPiano: false }))).toBe('Turn on Piano or Write to add a quarter note. Bar 1.');
    expect(guideText(state({ pencil: true }))).toMatch(/^Tap the staff/);
    const s = state();
    const r = enterNote(s.score, s.selection!, [{ step: 'E', alter: 0, octave: 5 }], Q)!;
    const onNote = { ...s, score: r.score, selection: firstSelection(r.score) };
    expect(guideText({ ...onNote, tab: 'marks' })).toBe('Tap a mark to add it to E5. Tap again to remove it.');
    expect(guideText({ ...onNote, tab: 'more' })).toBe('Tap a key to add it to E5. Bar 1, beat 1.');
  });

  it('keeps the common messages short enough for two narrow lines', () => {
    const s = state();
    const r = enterNote(s.score, s.selection!, [{ step: 'E', alter: 0, octave: 5 }], Q)!;
    const onNote = { ...s, score: r.score, selection: firstSelection(r.score) };
    const firstSentence = (t: string) => t.split(/(?<=\.) /)[0];
    for (const g of [state(), state({ tab: 'marks' }), onNote, { ...onNote, tab: 'marks' as const }, { ...onNote, tab: 'more' as const }]) {
      expect(firstSentence(guideText(g)).length).toBeLessThanOrEqual(45);
    }
  });

  it('leaves the keyboard wording as it was', () => {
    expect(guideText(state({ touch: false }))).toBe('Bar 1: rest. Type A to G to write a quarter note here.');
    expect(guideText(state({ touch: false, tab: 'marks' }))).toBe('Marks go on notes. Click a note in the score first.');
  });
});
