/**
 * Pencil marks, drawn: SVG path data for each mark placed against the bar it is kept on, for the
 * overlay on screen (src/ui/PencilLayer.tsx), for printing and for any page export (drawPencilOnPages).
 * Kept free of React; only drawPencilOnPages touches the DOM.
 */
import { fromAnchor, marksForView, markPoints, type PencilColour, type PencilMark, type PencilStamp, type PlacedMark, type Pt } from '../model/pencil';
import type { Score } from '../model/types';
import type { Layout, MeasureBox } from './engrave';

export const PENCIL_COLOURS: Record<PencilColour, string> = { graphite: '#55585e', red: '#c8372d', blue: '#2f5fb3' };
export const HIGHLIGHTER_COLOUR = '#ffd21f';

/** One SVG element of a drawn mark, in layout units (or in staff spaces under `transform`). */
export interface MarkShape {
  d: string;
  /** Filled (a pressure outline, a dot) rather than stroked. */
  fill: boolean;
  /** Stroke width (layout units, or staff spaces under `transform`). */
  width: number;
  transform?: string;
}

export interface DrawnMark {
  id: string;
  partId: string;
  measureIdx: number;
  colour: string;
  opacity: number;
  highlighter: boolean;
  shapes: MarkShape[];
  /** The page the bar is on (page view), for printing. */
  page?: number;
}

const f = (n: number) => (Math.round(n * 100) / 100).toString();

/** A smooth line through the points: quadratic curves through the midpoints. */
export function smoothPath(pts: Pt[]): string {
  if (!pts.length) return '';
  if (pts.length === 1) return `M${f(pts[0].x)} ${f(pts[0].y)}l0 0.01`;
  if (pts.length === 2) return `M${f(pts[0].x)} ${f(pts[0].y)}L${f(pts[1].x)} ${f(pts[1].y)}`;
  let d = `M${f(pts[0].x)} ${f(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    d += `Q${f(pts[i].x)} ${f(pts[i].y)} ${f(mx)} ${f(my)}`;
  }
  const last = pts[pts.length - 1];
  return `${d}L${f(last.x)} ${f(last.y)}`;
}

/** A line whose width follows stylus pressure, as a filled outline with round ends. */
export function pressurePath(pts: Pt[], halfWidths: number[]): string {
  if (pts.length < 2) {
    const r = halfWidths[0] ?? 1;
    const p = pts[0];
    return p ? `M${f(p.x - r)} ${f(p.y)}a${f(r)} ${f(r)} 0 1 0 ${f(2 * r)} 0a${f(r)} ${f(r)} 0 1 0 ${f(-2 * r)} 0Z` : '';
  }
  const left: Pt[] = [];
  const right: Pt[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const r = halfWidths[i];
    left.push({ x: pts[i].x + nx * r, y: pts[i].y + ny * r });
    right.push({ x: pts[i].x - nx * r, y: pts[i].y - ny * r });
  }
  const rEnd = halfWidths[pts.length - 1];
  const rStart = halfWidths[0];
  let d = `M${f(left[0].x)} ${f(left[0].y)}`;
  for (let i = 1; i < left.length; i++) d += `L${f(left[i].x)} ${f(left[i].y)}`;
  const e = right[right.length - 1];
  d += `A${f(rEnd)} ${f(rEnd)} 0 0 1 ${f(e.x)} ${f(e.y)}`;
  for (let i = right.length - 2; i >= 0; i--) d += `L${f(right[i].x)} ${f(right[i].y)}`;
  d += `A${f(rStart)} ${f(rStart)} 0 0 1 ${f(left[0].x)} ${f(left[0].y)}Z`;
  return d;
}

/** Stamp drawings in staff spaces around their centre: [path, filled]. */
const STAMPS: Record<PencilStamp, [string, boolean][]> = {
  circle: [['M1.3 -0.1C1.3 -0.75 0.6 -1.05 -0.05 -1C-0.8 -0.95 -1.35 -0.5 -1.3 0.1C-1.25 0.7 -0.6 1.05 0.1 1C0.8 0.95 1.35 0.45 1.25 -0.25C1.2 -0.55 1 -0.8 0.7 -0.95', false]],
  breath: [
    ['M0.02 -0.62a0.24 0.24 0 1 0 0.01 0Z', true],
    ['M0.2 -0.42C0.3 -0.05 0.15 0.35 -0.2 0.6', false],
  ],
  v: [['M-0.62 -0.7L0 0.62L0.7 -0.82', false]],
  glasses: [
    ['M-0.25 0a0.5 0.45 0 1 0 -1 0a0.5 0.45 0 1 0 1 0', false],
    ['M1.25 0a0.5 0.45 0 1 0 -1 0a0.5 0.45 0 1 0 1 0', false],
    ['M-0.25 -0.05Q0 -0.3 0.25 -0.05M-1.25 -0.1L-1.5 -0.55M1.25 -0.1L1.5 -0.55', false],
  ],
  upbow: [['M-0.42 -0.75L0 0.6L0.42 -0.75', false]],
  downbow: [
    ['M-0.55 0.55L-0.55 -0.45M0.55 0.55L0.55 -0.45', false],
    ['M-0.62 -0.66H0.62V-0.34H-0.62Z', true],
  ],
};

/** A stamp's drawing in staff spaces around its centre (for buttons): path data and whether it is filled. */
export function stampDrawing(kind: PencilStamp): [string, boolean][] {
  return STAMPS[kind];
}

/** The shapes of one mark kept against a bar. */
export function markShapes(box: Pick<MeasureBox, 'x' | 'topLineY' | 'spacing'>, mark: PencilMark): MarkShape[] {
  const s = box.spacing;
  const pts = markPoints(mark).map((p) => fromAnchor(box, p));
  if (mark.stamp) {
    const c = pts[0];
    if (!c) return [];
    const transform = `translate(${f(c.x)} ${f(c.y)}) scale(${f(s)})`;
    return STAMPS[mark.stamp].map(([d, fill]) => ({ d, fill, width: mark.width * 1.15, transform }));
  }
  if (mark.pr && mark.pr.length === pts.length && mark.pen === 'pencil') {
    // Pressure 0.5 draws the chosen width; light touches thinner, firm ones bolder.
    const half = mark.pr.map((p) => (mark.width * s * (0.35 + 1.3 * p)) / 2);
    return [{ d: pressurePath(pts, half), fill: true, width: 0 }];
  }
  return [{ d: smoothPath(pts), fill: false, width: mark.width * s }];
}

/** Every mark of a view placed on the drawn bars (marks on bars that are not drawn, as in a multi-bar rest, are left out). */
export function drawMarks(layout: Layout, placed: PlacedMark[]): DrawnMark[] {
  const boxes = new Map<string, MeasureBox>();
  for (const m of layout.measures) boxes.set(`${m.partId}:${m.measureIdx}`, m);
  const out: DrawnMark[] = [];
  for (const { partId, measureIdx, mark } of placed) {
    const box = boxes.get(`${partId}:${measureIdx}`);
    if (!box) continue;
    const highlighter = mark.pen === 'highlighter';
    out.push({
      id: mark.id,
      partId,
      measureIdx,
      colour: highlighter ? HIGHLIGHTER_COLOUR : PENCIL_COLOURS[mark.colour] ?? PENCIL_COLOURS.graphite,
      opacity: highlighter ? 0.42 : 0.88,
      highlighter,
      shapes: markShapes(box, mark),
      page: layout.systems[box.systemIdx]?.page,
    });
  }
  return out;
}

/** The marks of a view, placed: the score's marks for `view`, plus the parts' in the full score when asked. */
export function drawnMarksForView(layout: Layout, score: Score, view: string, partsInScore = false): DrawnMark[] {
  return drawMarks(layout, marksForView(score, view, partsInScore));
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/** SVG markup of drawn marks (for a page SVG, a PDF, a picture). */
export function marksMarkup(marks: DrawnMark[]): string {
  return marks
    .map((m) => {
      const blend = m.highlighter ? ' style="mix-blend-mode:multiply"' : '';
      const shapes = m.shapes
        .map((s) => {
          const t = s.transform ? ` transform="${esc(s.transform)}"` : '';
          return s.fill
            ? `<path d="${esc(s.d)}" fill="${m.colour}" stroke="none"${t}/>`
            : `<path d="${esc(s.d)}" fill="none" stroke="${m.colour}" stroke-width="${f(s.width)}" stroke-linecap="${m.highlighter ? 'butt' : 'round'}" stroke-linejoin="round"${t}/>`;
        })
        .join('');
      return `<g data-mark="${esc(m.id)}" opacity="${m.opacity}"${blend}>${shapes}</g>`;
    })
    .join('');
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Draw a view's marks onto its engraved pages (one SVG per page, as engrave() makes in page view):
 * for printing and for exports that use the page layout. Pages keep layout units, so each page's
 * marks are moved up by the page's top.
 */
export function drawPencilOnPages(pages: SVGSVGElement[], layout: Layout, score: Score, view: string, partsInScore = false): void {
  if (!layout.pages) return;
  const marks = drawnMarksForView(layout, score, view, partsInScore);
  if (!marks.length) return;
  pages.forEach((svg, pi) => {
    const own = marks.filter((m) => (m.page ?? 0) === pi);
    if (!own.length) return;
    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', 'pencil-marks');
    g.setAttribute('transform', `translate(0 ${f(-(layout.pages?.[pi]?.top ?? 0))})`);
    g.innerHTML = marksMarkup(own);
    svg.appendChild(g);
  });
}
