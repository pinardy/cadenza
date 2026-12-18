/**
 * Export: which part of the engraved pages a selected passage covers. Pure maths on the hit boxes that
 * engrave() returns (no DOM), so it can be tested on its own.
 *
 * A passage may cover several systems (and pages); each system gives one rectangle, in the
 * coordinates of its page (layout units), and the rectangles are stacked to make one picture.
 */

export interface CropMeasure {
  partId: string;
  measureIdx: number;
  systemIdx: number;
  x: number;
  w: number;
  topLineY: number;
  bottomLineY: number;
}

export interface CropSystem {
  idx: number;
  page?: number;
}

export interface CropEvent {
  partId: string;
  measureIdx: number;
  systemIdx: number;
  y: number;
  h: number;
}

export interface CropPassage {
  fromBar: number;
  toBar: number;
  partIds: string[];
}

export interface CropRect {
  /** Page index (0 when the layout has no pages). */
  page: number;
  systemIdx: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Room around the music, in layout units (a staff is 40 units tall). */
export const CROP_PAD_X = 6;
/** Room above the top staff and below the bottom staff when no other staff limits it (dynamics, lyrics, tempo text). */
export const CROP_EDGE_ABOVE = 65;
export const CROP_EDGE_BELOW = 55;
/** How far notes far above or below the staff may stretch the edge room. */
export const CROP_REACH = 120;

/**
 * One rectangle per system the passage touches, in page coordinates. Between a selected staff and an
 * unselected one, the edge is halfway between them; at the outside, the room is CROP_EDGE_* or as far
 * as the notes reach (up to CROP_REACH), but never past halfway to the system above or below.
 */
export function passageRects(
  layout: { measures: CropMeasure[]; systems: CropSystem[]; events?: CropEvent[]; pages?: { top: number }[] },
  passage: CropPassage,
): CropRect[] {
  const wanted = new Set(passage.partIds);
  const inBars = (m: number) => m >= passage.fromBar && m <= passage.toBar;
  const bySystem = new Map<number, CropMeasure[]>();
  for (const m of layout.measures) {
    if (!inBars(m.measureIdx) || !wanted.has(m.partId)) continue;
    const list = bySystem.get(m.systemIdx) ?? [];
    list.push(m);
    bySystem.set(m.systemIdx, list);
  }
  const rects: CropRect[] = [];
  for (const [s, sel] of [...bySystem].sort((a, b) => a[0] - b[0])) {
    const x0 = Math.min(...sel.map((m) => m.x)) - CROP_PAD_X;
    const x1 = Math.max(...sel.map((m) => m.x + m.w)) + CROP_PAD_X;
    const staffTop = Math.min(...sel.map((m) => m.topLineY));
    const staffBottom = Math.max(...sel.map((m) => m.bottomLineY));
    // Staves of this system that are not selected limit the picture halfway to them.
    const others = layout.measures.filter((m) => m.systemIdx === s && !wanted.has(m.partId));
    const above = others.filter((m) => m.bottomLineY <= staffTop).map((m) => m.bottomLineY);
    const below = others.filter((m) => m.topLineY >= staffBottom).map((m) => m.topLineY);
    const events = (layout.events ?? []).filter((e) => e.systemIdx === s && wanted.has(e.partId) && inBars(e.measureIdx));
    const reachTop = Math.max(staffTop - CROP_REACH, Math.min(staffTop - CROP_EDGE_ABOVE, ...events.map((e) => e.y - 6)));
    const reachBottom = Math.min(staffBottom + CROP_REACH, Math.max(staffBottom + CROP_EDGE_BELOW, ...events.map((e) => e.y + e.h + 6)));
    // Other systems on the same page limit the edge room halfway to their nearest staff.
    const page = layout.systems[s]?.page ?? 0;
    const near = layout.measures.filter((m) => m.systemIdx !== s && (layout.systems[m.systemIdx]?.page ?? 0) === page);
    const systemAbove = near.filter((m) => m.bottomLineY <= staffTop).map((m) => (m.bottomLineY + staffTop) / 2);
    const systemBelow = near.filter((m) => m.topLineY >= staffBottom).map((m) => (m.topLineY + staffBottom) / 2);
    const top = above.length ? (Math.max(...above) + staffTop) / 2 : Math.max(reachTop, ...systemAbove);
    const bottom = below.length ? (Math.min(...below) + staffBottom) / 2 : Math.min(reachBottom, ...systemBelow);
    const pageTop = layout.pages?.[page]?.top ?? 0;
    rects.push({ page, systemIdx: s, x: x0, y: top - pageTop, w: x1 - x0, h: bottom - top });
  }
  return rects;
}

export interface Stacked {
  width: number;
  height: number;
  /** Each rectangle with where it goes in the picture (left-aligned, top to bottom). */
  placed: (CropRect & { dy: number })[];
}

/** Stack the rectangles of a passage under each other with `gap` between them. */
export function stackRects(rects: CropRect[], gap = 16): Stacked {
  let y = 0;
  const placed = rects.map((r, i) => {
    const dy = y + (i > 0 ? gap : 0);
    y = dy + r.h;
    return { ...r, dy };
  });
  return { width: Math.max(0, ...rects.map((r) => r.w)), height: y, placed };
}
