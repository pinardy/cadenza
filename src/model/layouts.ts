/**
 * Separate layouts for the full score and each part (as in Sibelius): system and page breaks, a staff
 * size of its own, and the hand adjustments made by dragging systems and staves. Kept pure.
 *
 * A layout is keyed by view: 'score' for the full score, or the id of an instrument's first part (a
 * piano's two staves share one layout). Breaks are keyed by bar index (a break after that bar), system
 * gaps by the first bar of the system they sit above, staff gaps by part id (extra room above that
 * staff on every system of the layout).
 */
import { clone, instrumentParts } from './score';
import type { StaffSizeId } from './pages';
import type { ChordView } from './chordView';
import type { Score } from './types';

export type BreakKind = 'system' | 'page';

export interface ViewLayout {
  /** A new system or page after these bars (keys are bar indices). */
  breaks?: Record<string, BreakKind>;
  /** This layout's own staff size; without one, the score uses the app's staff size and parts one size larger. */
  staffSize?: StaffSizeId;
  /** Extra room above a system, in layout units (a staff is 40 units tall), keyed by the system's first bar. May be negative. */
  systemGaps?: Record<string, number>;
  /** Extra room above a staff (not the top one), in layout units, keyed by part id. Applies to every system. */
  staffGaps?: Record<string, number>;
  /** Capo and number charts: how chord symbols show in this view (as typed when missing). See chordView.ts. */
  chords?: ChordView;
  // --- Layout quality: hide empty staves (full score) ---
  /** Hide a staff on a system where all its bars are rests (not on the first system unless hideEmptyFirst). */
  hideEmpty?: boolean;
  /** Hide empty staves on the first system too. */
  hideEmptyFirst?: boolean;
  /** Staves always shown on the system that holds a bar, keyed by bar index: part ids. */
  shownStaves?: Record<string, string[]>;
}

export const SCORE_LAYOUT = 'score';

/** Limits for a dragged gap, in layout units. */
export const SYSTEM_GAP_MIN = -60;
export const SYSTEM_GAP_MAX = 900;
export const STAFF_GAP_MIN = -50;
export const STAFF_GAP_MAX = 400;

/**
 * MusicXML: the nominal distances (in tenths, the same as layout units) a dragged gap is written on
 * top of. Only files this app wrote are read back this way.
 */
export const SYSTEM_DISTANCE_BASE = 100;
export const STAFF_DISTANCE_BASE = 66;

/** The layout key of a view: 'score' for the full score ('all'), else the first part of the viewed instrument. */
export function layoutKeyOf(score: Score, view: string): string {
  if (view === 'all') return SCORE_LAYOUT;
  return instrumentParts(score.parts, view)[0]?.id ?? SCORE_LAYOUT;
}

/**
 * The layout of a view as it applies now. The full score also reads breaks still kept on the bars
 * (BarAttrs.breakAfter, from files written before layouts existed); its own entries win.
 */
export function viewLayout(score: Score, key: string): ViewLayout {
  const stored = score.layouts?.[key] ?? {};
  if (key !== SCORE_LAYOUT) return stored;
  let breaks = stored.breaks;
  score.bars.forEach((bar, m) => {
    if (!bar.breakAfter || breaks?.[m] !== undefined) return;
    breaks = { ...breaks, [m]: bar.breakAfter };
  });
  return breaks === stored.breaks ? stored : { ...stored, breaks };
}

/** The break after bar m in a layout, if any. */
export function breakAt(layout: ViewLayout | undefined, m: number): BreakKind | undefined {
  return layout?.breaks?.[m];
}

/** Staff size a view is drawn at: its own, else the app's (the score) or one size larger (parts, as in Sibelius). */
export function layoutStaffSize(layout: ViewLayout | undefined, key: string, appSize: StaffSizeId): StaffSizeId {
  if (layout?.staffSize) return layout.staffSize;
  if (key === SCORE_LAYOUT) return appSize;
  return appSize === 'small' ? 'medium' : 'large';
}

/** A layout with nothing in it is dropped, so a reset leaves the file as it was. */
function tidy(layout: ViewLayout): ViewLayout | null {
  const out: ViewLayout = {};
  if (layout.breaks && Object.keys(layout.breaks).length) out.breaks = layout.breaks;
  if (layout.staffSize) out.staffSize = layout.staffSize;
  if (layout.systemGaps && Object.keys(layout.systemGaps).length) out.systemGaps = layout.systemGaps;
  if (layout.staffGaps && Object.keys(layout.staffGaps).length) out.staffGaps = layout.staffGaps;
  if (layout.chords && Object.keys(layout.chords).length) out.chords = layout.chords;
  if (layout.hideEmpty) out.hideEmpty = true;
  if (layout.hideEmptyFirst) out.hideEmptyFirst = true;
  if (layout.shownStaves && Object.keys(layout.shownStaves).length) out.shownStaves = layout.shownStaves;
  return Object.keys(out).length ? out : null;
}

/** A copy of the score with one layout replaced (the bars' old breakAfter go along into the score layout). */
function withLayout(src: Score, key: string, change: (layout: ViewLayout) => ViewLayout): Score {
  const score = clone(src);
  const current = viewLayout(score, key);
  if (key === SCORE_LAYOUT) for (const bar of score.bars) delete bar.breakAfter;
  const next = tidy(change(clone(current)));
  const layouts = { ...score.layouts };
  if (next) layouts[key] = next;
  else delete layouts[key];
  if (Object.keys(layouts).length) score.layouts = layouts;
  else delete score.layouts;
  return score;
}

/** Move old breaks (BarAttrs.breakAfter) into the score layout. Returns the same score when there are none. */
export function migrateLayouts(score: Score): Score {
  if (!score.bars.some((b) => b.breakAfter)) return score;
  return withLayout(score, SCORE_LAYOUT, (l) => l);
}

/** A break after bar m in one layout, or none (null). Returns null when nothing changes. */
export function setLayoutBreak(src: Score, key: string, m: number, kind: BreakKind | null): Score | null {
  if (m < 0 || m >= src.bars.length) return null;
  if ((breakAt(viewLayout(src, key), m) ?? null) === kind) return null;
  return withLayout(src, key, (l) => {
    const breaks = { ...l.breaks };
    if (kind) breaks[m] = kind;
    else delete breaks[m];
    return { ...l, breaks };
  });
}

/** Extra room above the system that starts at bar `firstBar`. Returns null when nothing changes. */
export function setSystemGap(src: Score, key: string, firstBar: number, gap: number): Score | null {
  const g = Math.round(Math.max(SYSTEM_GAP_MIN, Math.min(SYSTEM_GAP_MAX, gap)));
  if ((viewLayout(src, key).systemGaps?.[firstBar] ?? 0) === g) return null;
  return withLayout(src, key, (l) => {
    const systemGaps = { ...l.systemGaps };
    if (g) systemGaps[firstBar] = g;
    else delete systemGaps[firstBar];
    return { ...l, systemGaps };
  });
}

/** Several system gaps at once (a dragged system on a spread-out page keeps the others where they are). */
export function setSystemGaps(src: Score, key: string, gaps: Record<number, number>): Score | null {
  let score: Score | null = null;
  for (const [bar, gap] of Object.entries(gaps)) score = setSystemGap(score ?? src, key, Number(bar), gap) ?? score;
  return score;
}

/** Extra room above one staff in a layout. Returns null when nothing changes. */
export function setStaffGap(src: Score, key: string, partId: string, gap: number): Score | null {
  const g = Math.round(Math.max(STAFF_GAP_MIN, Math.min(STAFF_GAP_MAX, gap)));
  if ((viewLayout(src, key).staffGaps?.[partId] ?? 0) === g) return null;
  return withLayout(src, key, (l) => {
    const staffGaps = { ...l.staffGaps };
    if (g) staffGaps[partId] = g;
    else delete staffGaps[partId];
    return { ...l, staffGaps };
  });
}

/** This layout's own staff size, or back to the default (null). */
export function setLayoutStaffSize(src: Score, key: string, size: StaffSizeId | null): Score | null {
  if ((src.layouts?.[key]?.staffSize ?? null) === size) return null;
  return withLayout(src, key, (l) => ({ ...l, staffSize: size ?? undefined }));
}

/**
 * How one layout shows its chord symbols (capo, numbers), or as typed (null). Null when nothing
 * changes. Only the list of layouts is new: no bar is touched, so none is copied.
 */
export function setLayoutChords(src: Score, key: string, chords: ChordView | null): Score | null {
  const own = src.layouts?.[key];
  if (JSON.stringify(own?.chords ?? null) === JSON.stringify(chords)) return null;
  const { chords: _before, ...rest } = own ?? {};
  const next = tidy(chords ? { ...rest, chords } : rest);
  const layouts = { ...src.layouts };
  if (next) layouts[key] = next;
  else delete layouts[key];
  const score = { ...src, layouts };
  if (!Object.keys(layouts).length) delete (score as Score).layouts;
  return score;
}

/** Take away the moved systems and staves of one layout (breaks and staff size stay). Null when there are none. */
export function resetLayout(src: Score, key: string): Score | null {
  const l = viewLayout(src, key);
  if (!l.systemGaps && !l.staffGaps) return null;
  return withLayout(src, key, (x) => ({ ...x, systemGaps: undefined, staffGaps: undefined }));
}

/** Take away every break of one layout. Null when there are none. */
export function clearLayoutBreaks(src: Score, key: string): Score | null {
  if (!viewLayout(src, key).breaks) return null;
  return withLayout(src, key, (x) => ({ ...x, breaks: undefined }));
}

/**
 * Keep bar-keyed entries on their bars when bars come or go: `count` bars inserted before bar `at`
 * (count > 0), or bar `at` deleted (count = -1). A break after a deleted bar goes with it; a system
 * gap of a deleted bar passes to the bar that takes its place. Mutates the score.
 */
export function shiftLayouts(score: Score, at: number, count: number): void {
  if (!score.layouts) return;
  const shift = (rec: Record<string, number | string> | undefined, dropDeleted: boolean) => {
    if (!rec) return rec;
    const out: Record<string, number | string> = {};
    for (const [k, v] of Object.entries(rec)) {
      const m = Number(k);
      if (count < 0 && m === at && dropDeleted) continue;
      const to = m > at || (count > 0 && m === at) ? m + count : m;
      if (to >= 0 && out[to] === undefined) out[to] = v;
    }
    return out;
  };
  for (const layout of Object.values(score.layouts)) {
    layout.breaks = shift(layout.breaks, true) as ViewLayout['breaks'];
    layout.systemGaps = shift(layout.systemGaps, false) as ViewLayout['systemGaps'];
    // Layout quality: a staff shown by hand stays with its bar.
    if (layout.shownStaves) {
      layout.shownStaves = shift(layout.shownStaves as unknown as Record<string, string>, true) as unknown as ViewLayout['shownStaves'];
      if (!Object.keys(layout.shownStaves ?? {}).length) delete layout.shownStaves;
    }
    if (layout.breaks && !Object.keys(layout.breaks).length) delete layout.breaks;
    if (layout.systemGaps && !Object.keys(layout.systemGaps).length) delete layout.systemGaps;
  }
}

// --- Layout quality: hide empty staves ------------------------------------------------------------

/** Turn hiding of empty staves on or off (and whether the first system hides them too). Null when nothing changes. */
export function setHideEmpty(src: Score, key: string, change: { hideEmpty?: boolean; hideEmptyFirst?: boolean }): Score | null {
  const now = viewLayout(src, key);
  const hideEmpty = change.hideEmpty ?? !!now.hideEmpty;
  const hideEmptyFirst = change.hideEmptyFirst ?? !!now.hideEmptyFirst;
  if (hideEmpty === !!now.hideEmpty && hideEmptyFirst === !!now.hideEmptyFirst) return null;
  return withLayout(src, key, (l) => ({ ...l, hideEmpty, hideEmptyFirst }));
}

/** Always show (or stop always showing) a staff on the system that holds bar m. Null when nothing changes. */
export function setStaffShownAt(src: Score, key: string, m: number, partId: string, shown: boolean): Score | null {
  if (m < 0 || m >= src.bars.length) return null;
  const list = viewLayout(src, key).shownStaves?.[m] ?? [];
  if (list.includes(partId) === shown) return null;
  return withLayout(src, key, (l) => {
    const shownStaves = { ...l.shownStaves };
    const next = shown ? [...list, partId] : list.filter((id) => id !== partId);
    if (next.length) shownStaves[m] = next;
    else delete shownStaves[m];
    return { ...l, shownStaves };
  });
}

/** Plain words for a view in the Setup panel: "in the full score", "in the Violin part". */
export function layoutLabel(score: Score, key: string): string {
  if (key === SCORE_LAYOUT) return 'in the full score';
  const name = score.parts.find((p) => p.id === key)?.name ?? 'this';
  return `in the ${name} part`;
}
