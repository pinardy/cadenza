/**
 * Performance mode, kept pure so it can be tested: how many pages fit the screen, where a page turn
 * (whole or half) lands, which page follows playback, and the auto-scroll that follows the tempo in
 * continuous view. No DOM and no React here; src/ui/PerformanceView.tsx draws it.
 */
import { capacityAt } from './score';
import { TempoClock, tempoTextsIn, type TempoMark } from './tempo';
import type { Score } from './types';

// --- Pages on the screen -------------------------------------------------------------------------

/** One page, two side by side, or whichever reads larger (auto). */
export type PageLayoutMode = 'auto' | 'one' | 'two';

/** CSS pixels per page unit when `perView` pages stand side by side in a box `width` × `height`. */
export function fitScale(width: number, height: number, pageW: number, pageH: number, perView: 1 | 2, gap = 0): number {
  if (pageW <= 0 || pageH <= 0) return 1;
  return Math.max(0.01, Math.min((width - gap * (perView - 1)) / (pageW * perView), height / pageH));
}

/**
 * Pages to show at once. Auto shows two when the screen is wide enough that two pages are drawn
 * (almost) as large as one would be: a landscape tablet or a desktop, not a phone held upright.
 */
export function pagesPerView(width: number, height: number, pageW: number, pageH: number, mode: PageLayoutMode = 'auto', total = 2): 1 | 2 {
  if (total < 2 || mode === 'one') return 1;
  if (mode === 'two') return 2;
  const one = fitScale(width, height, pageW, pageH, 1);
  const two = fitScale(width, height, pageW, pageH, 2);
  return two >= one * 0.9 ? 2 : 1;
}

/**
 * Where the reader is. `half` (single-page view with half-page turns on): the top of the screen
 * shows the bottom of `page` and the bottom of the screen the top of the next page, so the next
 * page's first systems are already there while the last ones of this page are played.
 */
export interface PerfPos {
  page: number;
  half: boolean;
}

export interface TurnOptions {
  /** Pages shown at once. */
  perView: 1 | 2;
  /** Turn half a page at a time (single-page view only). */
  halfTurns: boolean;
}

export const START: PerfPos = { page: 0, half: false };

/** The last position of a score with `total` pages (where going back into it from the next score lands). */
export function lastPos(total: number, opts: TurnOptions): PerfPos {
  if (total <= 0) return START;
  if (opts.perView === 2) return { page: Math.max(0, total - 2), half: false };
  return { page: total - 1, half: false };
}

/** Keep a position inside the score, e.g. after the layout or the page count changed. */
export function clampPos(pos: PerfPos, total: number, opts: TurnOptions): PerfPos {
  const last = Math.max(0, total - 1);
  const page = Math.max(0, Math.min(last, Math.floor(pos.page)));
  const half = pos.half && opts.perView === 1 && opts.halfTurns && page < last;
  return { page, half };
}

/**
 * One turn forward (dir 1) or back (dir -1). Null when there is nothing further that way: past the
 * last page or before the first (a setlist then moves on to the next or previous score).
 */
export function turnPage(pos: PerfPos, dir: 1 | -1, total: number, opts: TurnOptions): PerfPos | null {
  if (total <= 0) return null;
  const at = clampPos(pos, total, opts);
  const last = total - 1;
  if (opts.perView === 2) {
    if (dir > 0) return at.page + 2 <= last ? { page: at.page + 2, half: false } : null;
    if (at.page === 0) return null;
    return { page: Math.max(0, at.page - 2), half: false };
  }
  if (opts.halfTurns) {
    if (dir > 0) {
      if (at.half) return { page: at.page + 1, half: false };
      return at.page < last ? { page: at.page, half: true } : null;
    }
    if (at.half) return { page: at.page, half: false };
    return at.page > 0 ? { page: at.page - 1, half: true } : null;
  }
  if (dir > 0) return at.page < last ? { page: at.page + 1, half: false } : null;
  return at.page > 0 ? { page: at.page - 1, half: false } : null;
}

/** The pages on screen at a position, in reading order. */
export function visiblePages(pos: PerfPos, total: number, perView: 1 | 2): number[] {
  if (total <= 0) return [];
  if (pos.half) return [pos.page, pos.page + 1].filter((p) => p < total);
  const out = [pos.page];
  if (perView === 2 && pos.page + 1 < total) out.push(pos.page + 1);
  return out;
}

/** "Page 3 of 8", "Pages 3–4 of 8", "Pages 3–4 of 8" (half turn). */
export function pageLabel(pos: PerfPos, total: number, perView: 1 | 2): string {
  const shown = visiblePages(pos, total, perView);
  if (!shown.length) return 'No pages';
  if (shown.length === 1) return `Page ${shown[0] + 1} of ${total}`;
  return `Pages ${shown[0] + 1}–${shown[shown.length - 1] + 1} of ${total}`;
}

/** A system on a page: its top and bottom as fractions of the page height. */
export interface PageSpan {
  top: number;
  bottom: number;
}

/**
 * Where to cut a page in two for a half turn, as a fraction of its height: in the gap between two
 * systems closest to the middle, so no system is cut through. A page with one system (or none) is
 * cut in the middle.
 */
export function halfSplit(systems: PageSpan[]): number {
  const sorted = [...systems].sort((a, b) => a.top - b.top);
  let best = 0.5;
  let distance = Infinity;
  for (let i = 0; i + 1 < sorted.length; i++) {
    const cut = (sorted[i].bottom + sorted[i + 1].top) / 2;
    const d = Math.abs(cut - 0.5);
    if (d < distance) {
      distance = d;
      best = cut;
    }
  }
  return Math.max(0.2, Math.min(0.8, best));
}

/** A system as the layout placed it, for following playback. */
export interface SystemOnPage {
  page: number;
  firstMeasure: number;
  lastMeasure: number;
}

/** The page bar `bar` is on, or null when no system holds it. */
export function pageOfBar(systems: SystemOnPage[], bar: number): number | null {
  for (const s of systems) if (bar >= s.firstMeasure && bar <= s.lastMeasure) return s.page;
  return null;
}

/**
 * Follow playback: the position to show `page`. A page already on screen stays put; otherwise turn
 * to it (in two-page view, keeping the spreads the reader started from). With half-page turns,
 * playing in the lower half of a page (`lowerHalf`) shows that half with the next page's top.
 */
export function followPage(pos: PerfPos, page: number, total: number, opts: TurnOptions, lowerHalf = false): PerfPos {
  if (opts.perView === 1 && opts.halfTurns) {
    const target = clampPos({ page, half: lowerHalf }, total, opts);
    return target.page === pos.page && target.half === pos.half ? pos : target;
  }
  const shown = visiblePages(pos, total, opts.perView);
  // Half view: the next page's top is on screen, but its bottom is not; a whole turn shows all of it.
  if (shown.includes(page) && !(pos.half && page === pos.page + 1)) return pos;
  if (pos.half && page === pos.page + 1) return { page, half: false };
  if (opts.perView === 2) {
    const base = pos.page % 2;
    const start = page - ((page - base + 2) % 2);
    return clampPos({ page: Math.max(0, start), half: false }, total, opts);
  }
  return clampPos({ page, half: false }, total, opts);
}

// --- Auto-scroll in continuous view ------------------------------------------------------------

/** Seconds from the start of the score to the start of each bar, as written (no repeats), and to its end last. */
export function barStartTimes(score: Score): number[] {
  const marks: TempoMark[] = [];
  const starts: number[] = [];
  let pos = 0;
  score.bars.forEach((_, m) => {
    starts.push(pos);
    for (const mark of tempoTextsIn(score, m)) marks.push({ pos: pos + mark.tick, text: mark.text });
    pos += capacityAt(score, m);
  });
  starts.push(pos);
  const clock = new TempoClock(score.tempo, marks, pos);
  return starts.map((p) => clock.time(p));
}

/** A point the scroll passes through: `y` (layout units, top of the view) at `t` seconds of music. */
export interface ScrollKey {
  t: number;
  y: number;
}

/**
 * The scroll through a continuous view: each system reaches the top of the view (less `lead`, the
 * room left above it) when its first bar starts, and the view moves evenly in between. The last
 * system then scrolls on until the music ends.
 */
export function scrollKeys(systems: { top: number; bottom: number; firstMeasure: number }[], times: number[], lead = 0): ScrollKey[] {
  const end = times[times.length - 1] ?? 0;
  const keys: ScrollKey[] = [];
  for (const s of systems) {
    const t = times[Math.max(0, Math.min(times.length - 1, s.firstMeasure))] ?? 0;
    const y = Math.max(0, s.top - lead);
    const prev = keys[keys.length - 1];
    // Times and places only go forward.
    if (prev && (t <= prev.t || y <= prev.y)) continue;
    keys.push({ t, y });
  }
  const last = systems[systems.length - 1];
  if (last) {
    const y = Math.max(0, last.bottom - lead);
    const prev = keys[keys.length - 1];
    if (!prev || (end > prev.t && y > prev.y)) keys.push({ t: end, y });
  }
  if (!keys.length || keys[0].t > 0) keys.unshift({ t: 0, y: 0 });
  return keys;
}

/** Where the scroll is `t` seconds into the music. */
export function scrollAt(keys: ScrollKey[], t: number): number {
  if (!keys.length) return 0;
  if (t <= keys[0].t) return keys[0].y;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (t <= b.t) return a.y + ((b.y - a.y) * (t - a.t)) / Math.max(1e-9, b.t - a.t);
  }
  return keys[keys.length - 1].y;
}

/** The music time at a scroll position (so a scroll by hand carries on from where it was left). */
export function timeAtScroll(keys: ScrollKey[], y: number): number {
  if (!keys.length) return 0;
  if (y <= keys[0].y) return keys[0].t;
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (y <= b.y) return a.t + ((b.t - a.t) * (y - a.y)) / Math.max(1e-9, b.y - a.y);
  }
  return keys[keys.length - 1].t;
}

/** Auto-scroll speeds offered, as a share of the written tempo. */
export const SCROLL_SPEEDS = { min: 0.25, max: 3, step: 0.05 };

export function clampScrollSpeed(speed: number): number {
  const s = Number.isFinite(speed) ? speed : 1;
  const stepped = Math.round(s / SCROLL_SPEEDS.step) * SCROLL_SPEEDS.step;
  return Math.max(SCROLL_SPEEDS.min, Math.min(SCROLL_SPEEDS.max, Number(stepped.toFixed(2))));
}

/** Music time after `dt` seconds of the clock at `speed` (paused: no change). */
export function advanceScroll(t: number, dt: number, speed: number, paused: boolean, end = Infinity): number {
  if (paused || dt <= 0) return t;
  return Math.min(end, t + dt * clampScrollSpeed(speed));
}

/** Scroll speed in layout units per second at music time `t` and `speed` (for showing how fast it goes). */
export function scrollRate(keys: ScrollKey[], t: number, speed: number): number {
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1];
    const b = keys[i];
    if (t < b.t) return ((b.y - a.y) / Math.max(1e-9, b.t - a.t)) * clampScrollSpeed(speed);
  }
  return 0;
}

/** The music time at a playhead (bar and tick), for following playback in continuous view. */
export function timeAtBar(times: number[], score: Pick<Score, 'bars'>, bar: number, tick = 0): number {
  const m = Math.max(0, Math.min(times.length - 2, bar));
  const a = times[m] ?? 0;
  const b = times[m + 1] ?? a;
  const cap = capacityAt(score, m) || 1;
  return a + (b - a) * Math.max(0, Math.min(1, tick / cap));
}
