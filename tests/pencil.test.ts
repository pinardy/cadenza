import { describe, expect, it } from 'vitest';
import { parseNative } from '../src/io/files';
import { toMusicXml } from '../src/io/musicxmlExport';
import {
  addMark,
  anchorAt,
  clearMarks,
  distToSegment,
  fromAnchor,
  makeStamp,
  makeStroke,
  markHit,
  marksAt,
  marksForView,
  removeMarkIds,
  simplify,
  simplifyIndices,
  toAnchor,
  type AnchorBox,
  type PencilMark,
} from '../src/model/pencil';
import { newScore, validate } from '../src/model/score';
import { drawMarks, marksMarkup, pressurePath, smoothPath } from '../src/render/pencil';
import type { Layout, MeasureBox } from '../src/render/engrave';

const box = (partId: string, measureIdx: number, x: number, top: number, w = 200, spacing = 10): AnchorBox & MeasureBox => ({
  partId,
  measureIdx,
  systemIdx: 0,
  clef: 'treble',
  x,
  w,
  noteStartX: x + 10,
  noteEndX: x + w - 10,
  topLineY: top,
  bottomLineY: top + spacing * 4,
  spacing,
});

function scoreWithParts(n = 2) {
  const s = newScore({ bars: 4 });
  s.parts[0].id = 'p1';
  while (s.parts.length < n) s.parts.push({ ...structuredClone(s.parts[0]), id: `p${s.parts.length + 1}`, name: `Part ${s.parts.length + 1}` });
  return s;
}

const mark = (id: string, view: string, pts: number[], extra: Partial<PencilMark> = {}): PencilMark => ({ id, view, pen: 'pencil', colour: 'graphite', width: 0.2, pts, ...extra });

describe('pencil marks: anchoring', () => {
  it('keeps points in staff spaces from the bar top-left, and back', () => {
    const b = box('p1', 2, 100, 50);
    expect(toAnchor(b, { x: 130, y: 70 })).toEqual({ x: 3, y: 2 });
    expect(fromAnchor(b, { x: 3, y: 2 })).toEqual({ x: 130, y: 70 });
  });

  it('follows the bar when it moves or the staff grows (reflow, zoom, staff size)', () => {
    const before = box('p1', 0, 100, 50, 200, 10);
    const m = makeStroke(before, { view: 'score', pen: 'pencil', colour: 'red', width: 0.2, points: [{ x: 120, y: 60 }, { x: 140, y: 80 }] });
    expect(m.pts).toEqual([2, 1, 4, 3]);
    // The bar now starts a new system further down, with a larger staff.
    const after = box('p1', 0, 30, 400, 260, 12.5);
    expect(fromAnchor(after, { x: m.pts[0], y: m.pts[1] })).toEqual({ x: 55, y: 412.5 });
  });

  it('anchors to the bar under the point, on the nearest staff', () => {
    const boxes = [box('p1', 0, 0, 0), box('p1', 1, 200, 0), box('p2', 0, 0, 100), box('p2', 1, 200, 100)];
    expect(anchorAt(boxes, 250, 20)).toMatchObject({ partId: 'p1', measureIdx: 1 });
    expect(anchorAt(boxes, 250, 90)).toMatchObject({ partId: 'p2', measureIdx: 1 });
    expect(anchorAt(boxes, 50, -40)).toMatchObject({ partId: 'p1', measureIdx: 0 });
    // Off the end of the system: the nearest bar.
    expect(anchorAt(boxes, 460, 110)).toMatchObject({ partId: 'p2', measureIdx: 1 });
    expect(anchorAt([], 0, 0)).toBeNull();
  });
});

describe('pencil marks: simplification', () => {
  it('drops points on a straight line, keeps the corners', () => {
    const pts = Array.from({ length: 21 }, (_, i) => ({ x: i, y: i <= 10 ? 0 : i - 10 }));
    expect(simplify(pts, 0.1)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 20, y: 10 }]);
    expect(simplifyIndices(pts.slice(0, 2), 1)).toEqual([0, 1]);
  });

  it('keeps a wobbly line within the tolerance', () => {
    const pts = Array.from({ length: 200 }, (_, i) => ({ x: i / 10, y: Math.sin(i / 15) * 2 }));
    const kept = simplify(pts, 0.05);
    expect(kept.length).toBeLessThan(40);
    for (const p of pts) {
      let d = Infinity;
      for (let i = 1; i < kept.length; i++) d = Math.min(d, distToSegment(p, kept[i - 1], kept[i]));
      expect(d).toBeLessThanOrEqual(0.05 + 1e-9);
    }
  });

  it('stores a long stroke in few points, rounded, with pressure only when it varies', () => {
    const b = box('p1', 0, 0, 0);
    const points = Array.from({ length: 300 }, (_, i) => ({ x: i * 0.5, y: 20 + Math.sin(i / 30) * 8 }));
    const flat = makeStroke(b, { view: 'score', pen: 'pencil', colour: 'graphite', width: 0.2, points, pressures: points.map(() => 0.5) });
    expect(flat.pts.length / 2).toBeLessThan(40);
    expect(flat.pr).toBeUndefined();
    expect(flat.pts.every((n) => Math.round(n * 100) === n * 100 || Math.abs(Math.round(n * 100) - n * 100) < 1e-6)).toBe(true);
    const pressed = makeStroke(b, { view: 'score', pen: 'pencil', colour: 'graphite', width: 0.2, points, pressures: points.map((_, i) => i / 300) });
    expect(pressed.pr?.length).toBe(pressed.pts.length / 2);
    expect(JSON.stringify(pressed).length).toBeLessThan(1200);
  });
});

describe('pencil marks: erasing', () => {
  const b = box('p1', 0, 100, 100);
  it('hits a line near any of its segments, not away from it', () => {
    const m = mark('a', 'score', [0, 0, 10, 0, 10, 5]);
    expect(markHit(b, m, { x: 150, y: 103 }, 2)).toBe(true);
    expect(markHit(b, m, { x: 200, y: 125 }, 2)).toBe(true);
    expect(markHit(b, m, { x: 150, y: 130 }, 2)).toBe(false);
  });

  it('hits a stamp anywhere within its size', () => {
    const m = makeStamp(b, 'score', 'circle', 'red', 0.2, { x: 150, y: 120 });
    expect(markHit(b, m, { x: 160, y: 120 }, 1)).toBe(true);
    expect(markHit(b, m, { x: 180, y: 120 }, 1)).toBe(false);
  });

  it('lists the marks a point touches', () => {
    const placed = [
      { partId: 'p1', measureIdx: 0, mark: mark('a', 'score', [0, 0, 10, 0]) },
      { partId: 'p1', measureIdx: 0, mark: mark('b', 'score', [0, 4, 10, 4]) },
      { partId: 'p1', measureIdx: 3, mark: mark('c', 'score', [0, 0, 10, 0]) },
    ];
    const boxOf = (partId: string, m: number) => (m === 0 && partId === 'p1' ? b : undefined);
    expect(marksAt(placed, boxOf, { x: 140, y: 101 }, 3)).toEqual(['a']);
    expect(marksAt(placed, boxOf, { x: 140, y: 120 }, 25)).toEqual(['a', 'b']);
  });
});

describe('pencil marks in the score', () => {
  it('belong to the view they were drawn in; parts can show in the score', () => {
    let s = scoreWithParts();
    s = addMark(s, 'p1', 1, mark('a', 'score', [1, 1]))!;
    s = addMark(s, 'p2', 2, mark('b', 'p2', [1, 1]))!;
    expect(marksForView(s, 'score').map((m) => m.mark.id)).toEqual(['a']);
    expect(marksForView(s, 'p2').map((m) => m.mark.id)).toEqual(['b']);
    expect(marksForView(s, 'p1')).toEqual([]);
    expect(marksForView(s, 'score', true).map((m) => m.mark.id)).toEqual(['a', 'b']);
    expect(addMark(s, 'nope', 0, mark('x', 'score', [0, 0]))).toBeNull();
    expect(addMark(s, 'p1', 99, mark('x', 'score', [0, 0]))).toBeNull();
  });

  it('remove by id or by view, leaving no empty lists behind', () => {
    let s = scoreWithParts();
    s = addMark(s, 'p1', 0, mark('a', 'score', [1, 1]))!;
    s = addMark(s, 'p1', 0, mark('b', 'p1', [1, 1]))!;
    const noA = removeMarkIds(s, ['a'])!;
    expect(noA.parts[0].measures[0].pencil?.map((m) => m.id)).toEqual(['b']);
    const none = removeMarkIds(noA, ['b'])!;
    expect('pencil' in none.parts[0].measures[0]).toBe(false);
    expect(removeMarkIds(none, ['zzz'])).toBeNull();
    expect(clearMarks(s, 'p1')!.parts[0].measures[0].pencil?.map((m) => m.id)).toEqual(['a']);
    expect(clearMarks(newScore(), 'score')).toBeNull();
  });

  it('save and load with the score; old files load unchanged; MusicXML leaves them out', () => {
    const plain = newScore({ bars: 2 });
    expect(parseNative(JSON.stringify(plain))).toEqual(plain);
    const s = addMark(plain, plain.parts[0].id, 1, mark('a', 'score', [1, 2, 3, 4], { pr: [0.2, 0.8] }))!;
    expect(validate(s)).toEqual([]);
    expect(parseNative(JSON.stringify(s)).parts[0].measures[1].pencil).toEqual(s.parts[0].measures[1].pencil);
    expect(toMusicXml(s)).toBe(toMusicXml(plain));
  });
});

describe('pencil marks: undo and redo', () => {
  it('a mark and an erase are undo steps of their own', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const pencil = await import('../src/state/pencilMarks');
    const s = scoreWithParts(1);
    store.set({ score: s, selection: null, past: [], future: [], view: 'all' });
    expect(pencil.currentMarkView()).toBe('score');
    expect(pencil.commitMark('p1', 0, mark('a', 'score', [1, 1, 2, 2]))).toBe(true);
    expect(pencil.commitMark('p1', 1, mark('b', 'score', [1, 1, 2, 2]))).toBe(true);
    expect(marksForView(store.get().score, 'score')).toHaveLength(2);
    // One sweep of the eraser over both marks undoes in one step.
    pencil.eraseMarks(['a'], 'sweep-1');
    pencil.eraseMarks(['b'], 'sweep-1');
    expect(marksForView(store.get().score, 'score')).toHaveLength(0);
    commands.undo();
    expect(marksForView(store.get().score, 'score')).toHaveLength(2);
    commands.undo();
    expect(marksForView(store.get().score, 'score').map((m) => m.mark.id)).toEqual(['a']);
    commands.redo();
    expect(marksForView(store.get().score, 'score')).toHaveLength(2);
    expect(pencil.viewHasMarks()).toBe(true);
    pencil.clearViewMarks();
    expect(pencil.viewHasMarks()).toBe(false);
    commands.undo();
    expect(pencil.viewHasMarks()).toBe(true);
  });

  it('pencil mode and Write mode take turns; hiding leaves pencil mode', async () => {
    const { store } = await import('../src/state/store');
    const pencil = await import('../src/state/pencilMarks');
    store.set({ pencil: true });
    pencil.togglePencilMarks();
    expect(pencil.getPencil().on).toBe(true);
    expect(store.get().pencil).toBe(false);
    pencil.togglePencilHidden();
    expect(pencil.getPencil()).toMatchObject({ on: false, hidden: true });
    pencil.togglePencilMarks();
    expect(pencil.getPencil()).toMatchObject({ on: true, hidden: false });
    pencil.togglePencilMarks();
  });
});

describe('pencil marks, drawn', () => {
  it('place each mark on its drawn bar, and skip bars that are not drawn', () => {
    const layout = { width: 500, height: 300, zoom: 1, events: [], measures: [box('p1', 0, 100, 100)], systems: [{ idx: 0, x: 0, w: 500, top: 0, bottom: 300, firstMeasure: 0, lastMeasure: 0 }], textLines: [], freeTexts: [] } as unknown as Layout;
    const drawn = drawMarks(layout, [
      { partId: 'p1', measureIdx: 0, mark: mark('a', 'score', [0, 0, 1, 1, 2, 0]) },
      { partId: 'p1', measureIdx: 0, mark: mark('h', 'score', [0, 0, 5, 0], { pen: 'highlighter', width: 1.6 }) },
      { partId: 'p1', measureIdx: 0, mark: makeStamp(box('p1', 0, 100, 100), 'score', 'downbow', 'blue', 0.2, { x: 120, y: 90 }, 's') },
      { partId: 'p1', measureIdx: 5, mark: mark('gone', 'score', [0, 0]) },
    ]);
    expect(drawn.map((d) => d.id)).toEqual(['a', 'h', 's']);
    expect(drawn[0].shapes[0].d.startsWith('M100 100Q110 110')).toBe(true);
    expect(drawn[1]).toMatchObject({ highlighter: true });
    expect(drawn[1].shapes[0].width).toBe(16);
    expect(drawn[2].shapes[0].transform).toBe('translate(120 90) scale(10)');
    const svg = marksMarkup(drawn);
    expect(svg).toContain('data-mark="a"');
    expect(svg).toContain('mix-blend-mode:multiply');
  });

  it('draw pressure as a filled outline', () => {
    const d = pressurePath([{ x: 0, y: 0 }, { x: 10, y: 0 }], [1, 2]);
    expect(d).toMatch(/^M0 1L10 2A2 2 0 0 1 10 -2L0 -1A1 1 0 0 1 0 1Z$/);
    expect(smoothPath([{ x: 0, y: 0 }])).toContain('M0 0');
  });
});
