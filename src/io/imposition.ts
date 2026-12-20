/**
 * PDF export: putting two score pages on each sheet of paper (imposition). Pure.
 *
 * - 'single': one page per sheet, as the pages are.
 * - 'two-up': two pages side by side, in reading order (1|2, 3|4, ...).
 * - 'booklet': saddle stitch. Printed double-sided (flipped on the short edge), the stack of sheets
 *   folds in half into a booklet that reads 1, 2, 3, ... The page count is padded to a multiple of
 *   four with blanks at the end. For 8 pages: sheet 1 front 8|1, back 2|7; sheet 2 front 6|3, back 4|5.
 */
export type Imposition = 'single' | 'two-up' | 'booklet';

/** One side of a sheet: the page numbers (from 1) on its left and right halves; null is a blank. */
export type SheetSide = [left: number | null, right: number | null];

/**
 * The sides to print, in order, for `pageCount` pages. A booklet's sides come in pairs: front, then
 * back, of each sheet from the outside in. 'single' puts each page on the left of a side of its own.
 */
export function impose(pageCount: number, mode: Imposition): SheetSide[] {
  const n = Math.max(0, Math.floor(pageCount));
  const sides: SheetSide[] = [];
  if (mode === 'single') {
    for (let p = 1; p <= n; p++) sides.push([p, null]);
    return sides;
  }
  if (mode === 'two-up') {
    for (let p = 1; p <= n; p += 2) sides.push([p, p + 1 <= n ? p + 1 : null]);
    return sides;
  }
  const padded = Math.ceil(n / 4) * 4;
  const page = (p: number) => (p <= n ? p : null);
  for (let k = 0; k < padded / 4; k++) {
    sides.push([page(padded - 2 * k), page(1 + 2 * k)]);
    sides.push([page(2 + 2 * k), page(padded - 1 - 2 * k)]);
  }
  return sides;
}

/**
 * The paper for two pages side by side:
 * - 'double': twice the score's page, so the pages stay full size (A4 pages on A3);
 * - 'fit': the score's own paper turned on its side, with the pages scaled down (A4 pages at A5 size on A4).
 */
export type SheetSize = 'double' | 'fit';

export interface Slot {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SheetLayout {
  /** The sheet (landscape), in the units of `page`. */
  w: number;
  h: number;
  /** Where the left and right pages go. */
  slots: [Slot, Slot];
  /** The size of the pages on the sheet, as a share of their real size (1 for 'double'). */
  scale: number;
}

/**
 * Where two (portrait) pages of size `page` go on a sheet. Scaled pages keep their shape and are
 * centred in their half of the sheet.
 */
export function sheetLayout(page: { w: number; h: number }, size: SheetSize): SheetLayout {
  if (size === 'double') {
    const slot = (k: number): Slot => ({ x: k * page.w, y: 0, w: page.w, h: page.h });
    return { w: page.w * 2, h: page.h, slots: [slot(0), slot(1)], scale: 1 };
  }
  const w = Math.max(page.w, page.h);
  const h = Math.min(page.w, page.h);
  const half = w / 2;
  const scale = Math.min(half / page.w, h / page.h);
  const pw = page.w * scale;
  const ph = page.h * scale;
  const slot = (k: number): Slot => ({ x: k * half + (half - pw) / 2, y: (h - ph) / 2, w: pw, h: ph });
  return { w, h, slots: [slot(0), slot(1)], scale };
}
