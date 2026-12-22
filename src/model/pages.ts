/**
 * Page layout rules, kept pure so they can be tested: page and staff sizes, breaking systems onto
 * pages, and which empty bars of a part collapse into one multi-bar rest.
 */
import type { BarAttrs, NoteEvent, Part, Score } from './types';
import { allEvents } from './voices';

export type PageSizeId = 'a4' | 'letter';
export type StaffSizeId = 'small' | 'medium' | 'large';

/** How the score is laid out: View settings, kept in this browser. */
export interface PageSettings {
  /** Page view: systems laid onto fixed pages. Off: one long sheet that reflows to the screen width. */
  pageView: boolean;
  pageSize: PageSizeId;
  staffSize: StaffSizeId;
  /** In a part, consecutive empty bars collapse into one multi-bar rest. */
  multiRests: boolean;
}

export const PAGE_SIZES: Record<PageSizeId, { label: string; w: number; h: number; css: string }> = {
  a4: { label: 'A4', w: 210, h: 297, css: 'A4 portrait' },
  letter: { label: 'Letter', w: 215.9, h: 279.4, css: 'letter portrait' },
};

/** Height of a five-line staff in millimetres. */
export const STAFF_SIZES: Record<StaffSizeId, { label: string; mm: number }> = {
  small: { label: 'Small', mm: 5.6 },
  medium: { label: 'Medium', mm: 7 },
  large: { label: 'Large', mm: 8.4 },
};

/** Page margins in millimetres. */
export const PAGE_MARGIN_MM = 15;

/** A staff is 40 layout units tall (VexFlow draws lines 10 units apart). */
const STAFF_UNITS = 40;

export interface PageGeometry {
  /** Millimetres per layout unit. */
  mm: number;
  /** Page size and margin in layout units. */
  width: number;
  height: number;
  margin: number;
}

export function pageGeometry(size: PageSizeId, staff: StaffSizeId): PageGeometry {
  const mm = STAFF_SIZES[staff].mm / STAFF_UNITS;
  const page = PAGE_SIZES[size];
  return { mm, width: page.w / mm, height: page.h / mm, margin: PAGE_MARGIN_MM / mm };
}

// --- Breaking systems onto pages ---------------------------------------------------------------

export interface PagePlan {
  /** Indices of the systems on this page, in order. */
  systems: number[];
  /** Top of each of those systems, from the top of the page's content area. */
  ys: number[];
  /** Room added between each two systems to spread them down the page (0 when not spread). */
  spread?: number;
}

export interface PaginateOptions {
  /** Content height of page 1 (below the title) and of later pages. */
  firstAvail: number;
  avail: number;
  /** The user asked for a new page after this system. */
  pageBreakAfter?: (systemIdx: number) => boolean;
  /** Spread the systems over the page only once it is at least this full (common engraving practice). */
  justifyFrom?: number;
  /** Most extra room added between two systems when spreading them out. */
  maxGap?: number;
  /**
   * Layout: extra room above each system, dragged by hand (may be negative). It counts towards the
   * page's height, and a page with any of it is not spread out, so systems stay where they were put.
   */
  gaps?: number[];
}

/**
 * Fill pages with systems in order: a system goes on the current page while it fits (a system taller
 * than a whole page gets a page to itself). A page that is more than `justifyFrom` full spreads its
 * systems so the last one ends at the bottom margin; a fuller page looks finished, an emptier one would
 * look stretched.
 */
export function paginate(heights: number[], opts: PaginateOptions): PagePlan[] {
  const justifyFrom = opts.justifyFrom ?? 0.7;
  const pages: PagePlan[] = [];
  let page: PagePlan | null = null;
  let used = 0;
  const availOf = (p: number) => (p === 0 ? opts.firstAvail : opts.avail);
  const gapOf = (i: number) => opts.gaps?.[i] ?? 0;
  heights.forEach((h, i) => {
    const g = gapOf(i);
    if (!page || (page.systems.length && used + g + h > availOf(pages.length - 1))) {
      page = { systems: [], ys: [] };
      pages.push(page);
      used = 0;
    }
    page.systems.push(i);
    // A system moved up never goes above the top of the page.
    const y = Math.max(0, used + g);
    page.ys.push(y);
    used = y + h;
    if (opts.pageBreakAfter?.(i) && i < heights.length - 1) page = null;
  });
  pages.forEach((p, pi) => {
    const avail = availOf(pi);
    const total = p.systems.reduce((sum, s) => sum + heights[s], 0);
    if (p.systems.length < 2 || total > avail || total / avail < justifyFrom) return;
    if (p.systems.some((s) => gapOf(s) !== 0)) return;
    let gap = (avail - total) / (p.systems.length - 1);
    if (opts.maxGap !== undefined) gap = Math.min(gap, opts.maxGap);
    p.ys = p.ys.map((y, k) => y + gap * k);
    p.spread = gap;
  });
  return pages;
}

// --- Multi-bar rests ---------------------------------------------------------------------------

/** Fields an event may carry and still be a plain rest. Anything else (a dynamic, a chord symbol, text) keeps the bar on its own. */
const PLAIN_REST_KEYS = new Set(['id', 'base', 'dots', 'pitches', 'measureRest', 'tuplet', 'innerTuplets']);

function plainRest(ev: NoteEvent): boolean {
  return ev.pitches.length === 0 && Object.keys(ev).every((k) => PLAIN_REST_KEYS.has(k) || (ev as unknown as Record<string, unknown>)[k] === undefined);
}

/** A bar with nothing but rests in every voice of every given staff. */
export function isEmptyBar(parts: Part[], m: number): boolean {
  return parts.every((p) => {
    const bar = p.measures[m];
    // Bar repeats: a repeat sign is music, not a rest.
    return !!bar && !bar.barRepeat && allEvents(bar).every(plainRest);
  });
}

/** A bar that may sit inside a multi-bar rest: empty, and with no repeat, ending or marker of its own. */
function quietBar(score: Score, parts: Part[], m: number): boolean {
  const bar: BarAttrs = score.bars[m];
  if (m === 0 && bar.pickup) return false;
  return !bar.repeatStart && !bar.repeatEnd && !bar.ending && !bar.marker && !bar.markers?.length && !parts.some((p) => p.measures[m]?.clefChanges?.length) && isEmptyBar(parts, m);
}

/** Bar m can be joined onto the bar before it: nothing changes or breaks between them. */
function continues(score: Score, parts: Part[], m: number, breakAfter: (m: number) => boolean): boolean {
  const bar = score.bars[m];
  const before = score.bars[m - 1];
  if (bar.time || bar.key !== undefined || breakAfter(m - 1) || before.barline) return false;
  return parts.every((p) => !p.measures[m]?.clef || p.measures[m].clef === p.measures[m - 1]?.clef);
}

/**
 * Runs of two or more consecutive empty bars that collapse into one multi-bar rest, as [first, last]
 * bar indices. A run stops at a change of key, time or clef, at repeat barlines, endings, markers, a
 * double barline, and at a system or page break. The first bar of a run may bring a new key, time or clef.
 */
export function multiRestGroups(
  score: Score,
  parts: Part[],
  /** Layout: the view's own breaks (a part's layout); by default the breaks kept on the bars. */
  breakAfter: (m: number) => boolean = (m) => !!score.bars[m]?.breakAfter,
): [number, number][] {
  const out: [number, number][] = [];
  let start = -1;
  const close = (end: number) => {
    if (start >= 0 && end > start) out.push([start, end]);
    start = -1;
  };
  for (let m = 0; m < score.bars.length; m++) {
    if (!quietBar(score, parts, m)) {
      close(m - 1);
      continue;
    }
    if (start >= 0 && continues(score, parts, m, breakAfter)) continue;
    close(m - 1);
    start = m;
  }
  close(score.bars.length - 1);
  return out;
}
