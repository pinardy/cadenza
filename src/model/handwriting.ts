/**
 * Handwriting: reading notes and rests drawn on a staff with the pencil's "Write notes" tool. Kept
 * pure: strokes in, a reading out. No learning, just the shapes of a few hand-drawn glyphs measured
 * in staff spaces of the bar under them.
 *
 * - filled head (a scribbled blob or a dot) + stem: quarter; + one flag or beam stroke: eighth; + two: 16th
 * - hollow head (a closed loop) + stem: half; a hollow head alone: whole
 * - several heads on one stem: a chord
 * - a flat filled block: a whole rest (hanging under a line) or a half rest (sitting on one)
 * - a zigzag: a quarter rest; a slanted line, upper end to the right: an eighth rest
 * - a small dot on its own: an augmentation dot (the caller looks for the note to its left)
 *
 * Each part of a glyph is drawn as its own stroke (head, then stem, then flags), in any order.
 */
import { CLEF_BOTTOM_LINE } from './pitch';
import type { Clef, Dots, DurationBase } from './types';

export interface InkPt {
  x: number;
  y: number;
}

/** The staff a glyph is drawn on (engrave.ts MeasureBox has these), in the strokes' units. */
export interface InkStaff {
  topLineY: number;
  bottomLineY: number;
  spacing: number;
}

export type Reading =
  | { kind: 'note'; base: DurationBase; dots: Dots; /** Head centres, top to bottom. */ heads: InkPt[]; x: number }
  | { kind: 'rest'; base: DurationBase; x: number }
  | { kind: 'dot'; x: number; y: number }
  | { kind: 'unknown'; reason: string; x: number };

const BASES: DurationBase[] = ['q', '8', '16', '32', '64'];

interface Shape {
  pts: InkPt[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  /** Length of the line drawn. */
  len: number;
  /** Distance from first point to last. */
  gap: number;
}

function measure(pts: InkPt[], sp: number): Shape {
  // Work in staff spaces from here on.
  const p = pts.map((q) => ({ x: q.x / sp, y: q.y / sp }));
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let len = 0;
  p.forEach((q, i) => {
    minX = Math.min(minX, q.x);
    maxX = Math.max(maxX, q.x);
    minY = Math.min(minY, q.y);
    maxY = Math.max(maxY, q.y);
    if (i) len += Math.hypot(q.x - p[i - 1].x, q.y - p[i - 1].y);
  });
  const first = p[0];
  const last = p[p.length - 1];
  return { pts: p, minX, maxX, minY, maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, len, gap: Math.hypot(last.x - first.x, last.y - first.y) };
}

/** How many times the line turns back on itself across (dx) or up and down (dy), ignoring jitter under `min`. */
function reversals(s: Shape, axis: 'x' | 'y', min = 0.25): number {
  let dir = 0;
  let anchor = s.pts[0][axis];
  let count = 0;
  for (const q of s.pts) {
    const d = q[axis] - anchor;
    if (Math.abs(d) < min) continue;
    const sign = Math.sign(d);
    if (dir && sign !== dir) count++;
    dir = sign;
    anchor = q[axis];
  }
  return count;
}

const straightness = (s: Shape) => (s.len ? s.gap / s.len : 1);
const isStem = (s: Shape) => s.h >= 1.6 && s.w <= 0.3 * s.h && straightness(s) > 0.8;
/** Ink per size: a circle is about 1.6, a scribble far more. */
const density = (s: Shape) => s.len / Math.max(0.2, s.w + s.h);
const isDot = (s: Shape) => Math.max(s.w, s.h) < 0.45;
const isFilled = (s: Shape) => isDot(s) || (Math.max(s.w, s.h) <= 2.4 && density(s) >= 2.4);
const isLoop = (s: Shape) => Math.max(s.w, s.h) <= 2.6 && Math.max(s.w, s.h) >= 0.45 && density(s) >= 1.1 && density(s) < 2.4 && s.gap <= Math.max(0.4, 0.35 * Math.max(s.w, s.h));

/** Read one glyph: its strokes (in layout units), on the staff it was drawn on. */
export function readGlyph(strokes: InkPt[][], staff: InkStaff): Reading {
  const sp = staff.spacing;
  const shapes = strokes.filter((s) => s.length > 0).map((s) => measure(s, sp));
  const unknown = (reason: string): Reading => ({ kind: 'unknown', reason, x: (shapes[0]?.cx ?? 0) * sp });
  if (!shapes.length) return unknown('Nothing drawn.');
  const all = measure(strokes.flat(), sp);

  const stems = shapes.filter(isStem);
  const stem = stems.length ? stems.reduce((a, b) => (b.h > a.h ? b : a)) : null;
  const rest = shapes.filter((s) => s !== stem);

  // Rests and dots have no stem.
  if (!stem) {
    if (shapes.length === 1 && isDot(shapes[0])) return { kind: 'dot', x: shapes[0].cx * sp, y: shapes[0].cy * sp };
    // A flat filled block: whole rest under a line, half rest on one.
    if (all.h <= 0.75 && all.w >= 0.6 && all.w >= 1.5 * all.h && shapes.every((s) => isFilled(s) || density(s) >= 1.8)) {
      const fromTop = all.cy - staff.topLineY / sp;
      const line = Math.max(0, Math.min(4, Math.round(fromTop)));
      return { kind: 'rest', base: all.cy > line + staff.topLineY / sp ? 'w' : 'h', x: all.cx * sp };
    }
    // A zigzag down the staff: quarter rest.
    if (shapes.length <= 2 && all.h >= 1.6 && all.h <= 4 && all.w >= 0.4 && all.w <= 2 && shapes.some((s) => s.h >= 1.4 && reversals(s, 'x', 0.2) >= 2)) {
      return { kind: 'rest', base: 'q', x: all.cx * sp };
    }
    // A slanted line whose upper end is to the right (perhaps with a dot or hook at the top): eighth rest.
    const slash = shapes.find((s) => s.h >= 1.2 && s.h <= 3.2 && s.w > 0.3 * s.h && s.w <= 1.2 * s.h && straightness(s) > 0.75);
    if (slash && shapes.every((s) => s === slash || (Math.max(s.w, s.h) < 1 && s.cy < slash.cy))) {
      const top = slash.pts.reduce((a, b) => (b.y < a.y ? b : a));
      const bottom = slash.pts.reduce((a, b) => (b.y > a.y ? b : a));
      if (top.x > bottom.x) return { kind: 'rest', base: '8', x: all.cx * sp };
    }
    // A hollow head alone: whole note.
    const head = shapes.find(isLoop);
    const dotted = shapes.length === 2 && head && shapes.some((s) => s !== head && isDot(s) && s.minX > head.maxX - 0.1 && Math.abs(s.cy - head.cy) < 1);
    if (head && (shapes.length === 1 || dotted)) return { kind: 'note', base: 'w', dots: dotted ? 1 : 0, heads: [{ x: head.cx * sp, y: head.cy * sp }], x: head.cx * sp };
    return unknown("Couldn't read that: draw a notehead with a stem.");
  }

  // Heads sit at one end of the stem, against it.
  const near = (s: Shape) => s.minX - 0.8 <= stem.maxX + 0.4 && s.maxX + 0.4 >= stem.minX - 0.8 && s.maxY >= stem.minY - 1 && s.minY <= stem.maxY + 1 && Math.max(s.w, s.h) <= 2.6;
  const atEnd = (s: Shape) => Math.abs(s.cy - stem.maxY) <= 1.2 || Math.abs(s.cy - stem.minY) <= 1.2;
  // A dot right of the stem, beside a head, is an augmentation dot.
  const right = (s: Shape) => isDot(s) && s.minX > stem.maxX + 0.2;
  const heads = rest.filter((s) => near(s) && !right(s) && (isLoop(s) || (isFilled(s) && (!isDot(s) || atEnd(s)))));
  const dots = rest.filter((s) => right(s) && heads.some((h) => Math.abs(s.cy - h.cy) < 1 && s.minX > h.maxX - 0.1));
  if (!heads.length) return unknown("Couldn't read that: draw a notehead at the end of the stem.");
  const up = heads.reduce((a, h) => a + h.cy, 0) / heads.length > stem.cy;
  const flags = rest.filter((s) => !heads.includes(s) && !dots.includes(s));
  // Flags and beams start at the far end of the stem and go right.
  // (Four flags, a 64th note, reach further down the stem than three.)
  const flagCount = flags.filter((f) => f.maxX >= stem.cx - 0.3 && (up ? f.minY <= stem.minY + 2.6 : f.maxY >= stem.maxY - 2.6)).length;
  if (flagCount !== flags.length) return unknown("Couldn't read that: draw flags at the end of the stem.");
  const hollow = heads.some(isLoop);
  if (hollow && flagCount) return unknown("Couldn't read that: a hollow head has no flags.");
  if (flagCount >= BASES.length) return unknown("Couldn't read that: too many flags.");
  // Strokes over one head (filling it in) count once.
  const centres: InkPt[] = [];
  for (const h of [...heads].sort((a, b) => a.cy - b.cy)) {
    const prev = centres[centres.length - 1];
    if (prev && h.cy - prev.y < 0.5) prev.y = (prev.y + h.cy) / 2;
    else centres.push({ x: h.cx, y: h.cy });
  }
  const base: DurationBase = hollow ? 'h' : BASES[flagCount];
  return { kind: 'note', base, dots: dots.length ? 1 : 0, heads: centres.map((c) => ({ x: c.x * sp, y: c.y * sp })), x: centres[0].x * sp };
}

/** The staff position (diatonic index, see pitch.ts) of a head centred at `y`: the nearest line or space. */
export function diatonicAt(staff: InkStaff, clef: Clef, y: number): number {
  return CLEF_BOTTOM_LINE[clef] + Math.round((staff.bottomLineY - y) / (staff.spacing / 2));
}

/** Gap between strokes that ends a glyph (ms), and how far from the glyph a new stroke starts a new one (staff spaces). */
export const GLYPH_PAUSE = 650;
export const GLYPH_REACH = 2.2;

/** True when a stroke starting at `p` belongs with a glyph whose strokes so far cover `box` (layout units). */
export function joinsGlyph(box: { minX: number; maxX: number; minY: number; maxY: number }, p: InkPt, spacing: number): boolean {
  const r = GLYPH_REACH * spacing;
  return p.x >= box.minX - r && p.x <= box.maxX + r && p.y >= box.minY - r * 1.5 && p.y <= box.maxY + r * 1.5;
}
