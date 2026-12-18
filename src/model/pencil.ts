/**
 * Pencil marks: freehand annotations a player adds over the music (a circled note, a breath, "look",
 * bowings), kept apart from the notation. Kept pure.
 *
 * Each mark lives on the bar of the staff it was drawn on (Measure.pencil), so it moves with the
 * music when bars come or go, systems reflow or the zoom changes. Its points are in staff spaces from
 * the bar's top-left corner (the bar's left edge, the staff's top line), so a mark keeps its size
 * relative to the staff. A mark belongs to the view it was drawn in: 'score' (the full score) or a
 * part's layout key (see layouts.ts), so a mark made in the violin part shows in that part only.
 */
import { clone, uid } from './score';
import type { Measure, Score } from './types';

export type PencilColour = 'graphite' | 'red' | 'blue';
export type PencilPen = 'pencil' | 'highlighter';
export type PencilStamp = 'circle' | 'breath' | 'v' | 'glasses' | 'upbow' | 'downbow';

export interface PencilMark {
  id: string;
  /** The view it was drawn in: 'score', or the layout key of a part (layouts.ts layoutKeyOf). */
  view: string;
  pen: PencilPen;
  colour: PencilColour;
  /** Line width in staff spaces. */
  width: number;
  /** Points as x0, y0, x1, y1, ... in staff spaces from the bar's top-left (right and down are positive). A stamp has one point, its centre. */
  pts: number[];
  /** Stylus pressure (0 to 1) at each point, when drawn with a pen that reports it. */
  pr?: number[];
  /** A stamp (a ready-drawn sign) instead of a freehand line. */
  stamp?: PencilStamp;
}

/** Where a bar of a staff is drawn: the minimum anchoring needs (engrave.ts MeasureBox has these). */
export interface AnchorBox {
  partId: string;
  measureIdx: number;
  x: number;
  w: number;
  topLineY: number;
  bottomLineY: number;
  spacing: number;
}

export interface Pt {
  x: number;
  y: number;
}

/** Line widths in staff spaces for each pen, fine to bold. */
export const PENCIL_WIDTHS: Record<PencilPen, [number, number, number]> = {
  pencil: [0.12, 0.2, 0.34],
  highlighter: [1, 1.6, 2.4],
};

/** Stamps, in the order they are offered, with plain names. */
export const PENCIL_STAMPS: { kind: PencilStamp; label: string }[] = [
  { kind: 'circle', label: 'Circle' },
  { kind: 'breath', label: 'Breath' },
  { kind: 'v', label: 'V' },
  { kind: 'glasses', label: 'Look (glasses)' },
  { kind: 'upbow', label: 'Up bow' },
  { kind: 'downbow', label: 'Down bow' },
];

/** Half-size of a stamp in staff spaces: how far from its centre it reaches (for erasing). */
export const STAMP_RADIUS: Record<PencilStamp, number> = { circle: 1.4, breath: 0.8, v: 0.9, glasses: 1.4, upbow: 0.8, downbow: 0.8 };

const round2 = (n: number) => Math.round(n * 100) / 100;

// --- Anchoring ---------------------------------------------------------------------------------

/** The bar a point belongs to: the bar it is over, on the nearest staff; off every bar, the nearest bar. */
export function anchorAt<B extends AnchorBox>(boxes: B[], x: number, y: number): B | null {
  let best: B | null = null;
  let bestD = Infinity;
  for (const b of boxes) {
    const dx = x < b.x ? b.x - x : x > b.x + b.w ? x - (b.x + b.w) : 0;
    const dy = Math.abs(y - (b.topLineY + b.bottomLineY) / 2);
    // Over a bar, height decides; beside it, distance does (a horizontal step counts more).
    const d = dx * 4 + dy;
    if (d < bestD) {
      best = b;
      bestD = d;
    }
  }
  return best;
}

/** A point in layout units as staff spaces from the bar's top-left. */
export function toAnchor(box: Pick<AnchorBox, 'x' | 'topLineY' | 'spacing'>, p: Pt): Pt {
  return { x: (p.x - box.x) / box.spacing, y: (p.y - box.topLineY) / box.spacing };
}

/** A point kept against a bar, back in layout units. */
export function fromAnchor(box: Pick<AnchorBox, 'x' | 'topLineY' | 'spacing'>, p: Pt): Pt {
  return { x: box.x + p.x * box.spacing, y: box.topLineY + p.y * box.spacing };
}

/** The flat point list of a mark as points. */
export function markPoints(mark: Pick<PencilMark, 'pts'>): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i + 1 < mark.pts.length; i += 2) out.push({ x: mark.pts[i], y: mark.pts[i + 1] });
  return out;
}

// --- Simplification (Ramer–Douglas–Peucker) ------------------------------------------------------

/** Distance from p to the segment a–b. */
export function distToSegment(p: Pt, a: Pt, b: Pt): number {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  const t = len2 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * vx), p.y - (a.y + t * vy));
}

/** The indices of the points to keep so the line stays within `tolerance` of the original (first and last always). */
export function simplifyIndices(points: Pt[], tolerance: number): number[] {
  if (points.length <= 2) return points.map((_, i) => i);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let far = -1;
    let farD = tolerance;
    for (let i = a + 1; i < b; i++) {
      const d = distToSegment(points[i], points[a], points[b]);
      if (d > farD) {
        far = i;
        farD = d;
      }
    }
    if (far >= 0) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  const out: number[] = [];
  keep.forEach((k, i) => k && out.push(i));
  return out;
}

/** Ramer–Douglas–Peucker: fewer points, the same line to within `tolerance`. */
export function simplify(points: Pt[], tolerance: number): Pt[] {
  return simplifyIndices(points, tolerance).map((i) => points[i]);
}

// --- Making marks ----------------------------------------------------------------------------------

export interface StrokeInput {
  view: string;
  pen: PencilPen;
  colour: PencilColour;
  /** Width in staff spaces. */
  width: number;
  /** The line as drawn, in layout units. */
  points: Pt[];
  /** Pressure at each point (a stylus), else left out. */
  pressures?: number[];
}

/** Simplification tolerance in staff spaces: well under the width of a pencil line. */
export const SIMPLIFY_TOLERANCE = 0.05;

/** A freehand mark kept against a bar: simplified, rounded to hundredths of a staff space. */
export function makeStroke(box: AnchorBox, input: StrokeInput, id: string = uid()): PencilMark {
  const anchored = input.points.map((p) => toAnchor(box, p));
  // Drop repeated points (a pen held still).
  const idx: number[] = [];
  anchored.forEach((p, i) => {
    const prev = idx.length ? anchored[idx[idx.length - 1]] : null;
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 0.005) idx.push(i);
  });
  const kept = simplifyIndices(
    idx.map((i) => anchored[i]),
    SIMPLIFY_TOLERANCE,
  ).map((k) => idx[k]);
  const pts: number[] = [];
  for (const i of kept) pts.push(round2(anchored[i].x), round2(anchored[i].y));
  const mark: PencilMark = { id, view: input.view, pen: input.pen, colour: input.colour, width: round2(input.width), pts };
  const pr = input.pressures;
  if (pr && pr.length === input.points.length && pr.some((v) => Math.abs(v - pr[0]) > 0.02)) mark.pr = kept.map((i) => round2(Math.max(0, Math.min(1, pr[i]))));
  return mark;
}

/** A stamp kept against a bar, centred at `at` (layout units). */
export function makeStamp(box: AnchorBox, view: string, stamp: PencilStamp, colour: PencilColour, width: number, at: Pt, id: string = uid()): PencilMark {
  const c = toAnchor(box, at);
  return { id, view, pen: 'pencil', colour, width: round2(width), pts: [round2(c.x), round2(c.y)], stamp };
}

// --- Reading and changing the score ------------------------------------------------------------

export interface PlacedMark {
  partId: string;
  measureIdx: number;
  mark: PencilMark;
}

/** Every mark of the score that shows in a view: its own, and (in the full score, when asked) every part's too. */
export function marksForView(score: Score, view: string, partsInScore = false): PlacedMark[] {
  const out: PlacedMark[] = [];
  for (const part of score.parts) {
    part.measures.forEach((m, measureIdx) => {
      for (const mark of m.pencil ?? []) if (mark.view === view || (partsInScore && view === 'score')) out.push({ partId: part.id, measureIdx, mark });
    });
  }
  return out;
}

/** True when the score has any pencil mark in this view (or any at all, without a view). */
export function hasMarks(score: Score, view?: string): boolean {
  return score.parts.some((p) => p.measures.some((m) => (m.pencil ?? []).some((k) => view === undefined || k.view === view)));
}

/** A copy of the score with a mark added to one bar of one staff. Null when that bar is not there. */
export function addMark(score: Score, partId: string, measureIdx: number, mark: PencilMark): Score | null {
  const pi = score.parts.findIndex((p) => p.id === partId);
  if (pi < 0 || !score.parts[pi].measures[measureIdx]) return null;
  const next = { ...score, parts: [...score.parts] };
  const part = { ...next.parts[pi], measures: [...next.parts[pi].measures] };
  const m: Measure = { ...part.measures[measureIdx] };
  m.pencil = [...(m.pencil ?? []), clone(mark)];
  part.measures[measureIdx] = m;
  next.parts[pi] = part;
  return next;
}

/** A copy of the score without the marks chosen. Null when none of them is there. */
export function removeMarks(score: Score, drop: (mark: PencilMark) => boolean): Score | null {
  let changed = false;
  const parts = score.parts.map((part) => {
    if (!part.measures.some((m) => m.pencil?.some(drop))) return part;
    changed = true;
    return {
      ...part,
      measures: part.measures.map((m) => {
        if (!m.pencil?.some(drop)) return m;
        const rest = m.pencil.filter((k) => !drop(k));
        const out: Measure = { ...m, pencil: rest };
        if (!rest.length) delete out.pencil;
        return out;
      }),
    };
  });
  return changed ? { ...score, parts } : null;
}

/** Remove marks by id. */
export function removeMarkIds(score: Score, ids: Iterable<string>): Score | null {
  const set = new Set(ids);
  return set.size ? removeMarks(score, (k) => set.has(k.id)) : null;
}

/** Remove every mark of one view (Clear pencil marks). */
export function clearMarks(score: Score, view: string): Score | null {
  return removeMarks(score, (k) => k.view === view);
}

// --- Erasing: which marks a point touches ---------------------------------------------------------

/** True when a mark (placed in layout units against its bar) passes within `radius` layout units of p. */
export function markHit(box: Pick<AnchorBox, 'x' | 'topLineY' | 'spacing'>, mark: PencilMark, p: Pt, radius: number): boolean {
  const pts = markPoints(mark).map((q) => fromAnchor(box, q));
  if (!pts.length) return false;
  if (mark.stamp) return Math.hypot(p.x - pts[0].x, p.y - pts[0].y) <= STAMP_RADIUS[mark.stamp] * box.spacing + radius;
  const reach = radius + (mark.width * box.spacing) / 2;
  if (pts.length === 1) return Math.hypot(p.x - pts[0].x, p.y - pts[0].y) <= reach;
  for (let i = 1; i < pts.length; i++) if (distToSegment(p, pts[i - 1], pts[i]) <= reach) return true;
  return false;
}

/** The ids of the marks in a view that a point (layout units) touches. */
export function marksAt(placed: PlacedMark[], boxOf: (partId: string, measureIdx: number) => Pick<AnchorBox, 'x' | 'topLineY' | 'spacing'> | undefined, p: Pt, radius: number): string[] {
  const out: string[] = [];
  for (const pm of placed) {
    const box = boxOf(pm.partId, pm.measureIdx);
    if (box && markHit(box, pm.mark, p, radius)) out.push(pm.mark.id);
  }
  return out;
}
