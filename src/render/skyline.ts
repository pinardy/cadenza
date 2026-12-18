/**
 * Collision avoidance: a skyline per staff. It records, across the width of a system, how high and
 * how low the ink already drawn reaches (notes, stems, beams, articulations, ledger lines, slurs,
 * dynamics...), so text and lines can be put just outside it with a little air.
 *
 * Pure (no VexFlow, no DOM) so the placement rules can be unit tested. y grows downwards, as in SVG.
 */

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A horizontal span, [left, right]. */
export interface Span {
  left: number;
  right: number;
}

export class Skyline {
  /** Highest ink (smallest y) in each column, or +Infinity where there is none. */
  private readonly top: Float64Array;
  /** Lowest ink (largest y) in each column, or -Infinity where there is none. */
  private readonly bottom: Float64Array;

  constructor(
    /** Left edge covered, in layout units. Ink further left lands in the first column. */
    readonly x0: number,
    /** Right edge covered. */
    readonly x1: number,
    /** Column width in layout units. */
    readonly step = 2,
  ) {
    const n = Math.max(1, Math.ceil((x1 - x0) / step) + 1);
    this.top = new Float64Array(n).fill(Infinity);
    this.bottom = new Float64Array(n).fill(-Infinity);
  }

  private col(x: number): number {
    return Math.max(0, Math.min(this.top.length - 1, Math.floor((x - this.x0) / this.step)));
  }

  /** Columns covered by [left, right]. */
  private cols(left: number, right: number): [number, number] {
    const a = this.col(Math.min(left, right));
    const b = this.col(Math.max(left, right));
    return [a, b];
  }

  /** Add ink: a box (ignored when it has no size at all or is not a number). */
  add(box: Box): this {
    if (![box.x, box.y, box.w, box.h].every(Number.isFinite) || (box.w <= 0 && box.h <= 0)) return this;
    const [a, b] = this.cols(box.x, box.x + Math.max(0, box.w));
    const y0 = Math.min(box.y, box.y + box.h);
    const y1 = Math.max(box.y, box.y + box.h);
    for (let i = a; i <= b; i++) {
      if (y0 < this.top[i]) this.top[i] = y0;
      if (y1 > this.bottom[i]) this.bottom[i] = y1;
    }
    return this;
  }

  /** Add ink that only reaches up from a line (`y` and below are taken as filled): for marks under the staff. */
  addSpan(left: number, right: number, y0: number, y1: number): this {
    return this.add({ x: left, y: y0, w: right - left, h: y1 - y0 });
  }

  /** The highest ink over [left, right] (+Infinity when there is none). */
  topOver(left: number, right: number): number {
    const [a, b] = this.cols(left, right);
    let y = Infinity;
    for (let i = a; i <= b; i++) if (this.top[i] < y) y = this.top[i];
    return y;
  }

  /** The lowest ink over [left, right] (-Infinity when there is none). */
  bottomOver(left: number, right: number): number {
    const [a, b] = this.cols(left, right);
    let y = -Infinity;
    for (let i = a; i <= b; i++) if (this.bottom[i] > y) y = this.bottom[i];
    return y;
  }

  /** Highest and lowest ink anywhere on the skyline. */
  extent(): { top: number; bottom: number } {
    return { top: this.topOver(this.x0, this.x1), bottom: this.bottomOver(this.x0, this.x1) };
  }

  /**
   * The baseline for text reaching `descent` below its baseline over [left, right], above the ink with
   * `pad` of air: at `preferred` when that is clear, else just high enough.
   */
  placeAbove(span: Span, descent: number, pad: number, preferred: number): number {
    const ink = this.topOver(span.left, span.right);
    return Math.min(preferred, ink - pad - descent);
  }

  /** The baseline for text `ascent` tall under the ink over [left, right]: at `preferred` when clear, else just low enough. */
  placeBelow(span: Span, ascent: number, pad: number, preferred: number): number {
    const ink = this.bottomOver(span.left, span.right);
    return Math.max(preferred, ink + pad + ascent);
  }

  /** Place text above the ink and add it, so the next item keeps clear of it too. Returns its baseline. */
  claimAbove(span: Span, ascent: number, descent: number, pad: number, preferred: number): number {
    const y = this.placeAbove(span, descent, pad, preferred);
    this.add({ x: span.left, y: y - ascent, w: span.right - span.left, h: ascent + descent });
    return y;
  }

  /** Place text under the ink and add it. Returns its baseline. */
  claimBelow(span: Span, ascent: number, descent: number, pad: number, preferred: number): number {
    const y = this.placeBelow(span, ascent, pad, preferred);
    this.add({ x: span.left, y: y - ascent, w: span.right - span.left, h: ascent + descent });
    return y;
  }
}

// --- Lines of text shared by a whole system ----------------------------------------------------------

/**
 * One baseline for a row of items under the staff (dynamics and hairpins, as engravers align them):
 * no higher than `base`, and low enough that every item clears the ink over its own span.
 * `ascent` is how far the items reach above their baseline.
 */
export function lineBelow(sky: Skyline, spans: Span[], base: number, ascent: number, pad: number): number {
  let y = base;
  for (const s of spans) y = Math.max(y, sky.bottomOver(s.left, s.right) + pad + ascent);
  return y;
}

/** One baseline for a row of items above the staff (chord symbols, tempo text): no lower than `base`. */
export function lineAbove(sky: Skyline, spans: Span[], base: number, descent: number, pad: number): number {
  let y = base;
  for (const s of spans) y = Math.min(y, sky.topOver(s.left, s.right) - pad - descent);
  return y;
}

/**
 * Items along one line, left to right, that must not overlap: each gets the first level (0 on the line,
 * 1 one step further out, ...) where it clears the items already on that level by `gap`.
 */
export function stackLevels(spans: Span[], gap = 4): number[] {
  const placed: (Span & { level: number })[] = [];
  return spans.map((s) => {
    let level = 0;
    while (placed.some((p) => p.level === level && s.left < p.right + gap && s.right > p.left - gap)) level += 1;
    placed.push({ ...s, level });
    return level;
  });
}

/**
 * Items along one line that may slide right (but not left) to keep `gap` from the one before:
 * returns their new left edges. Used for text that should stay on its line rather than stack.
 */
export function slideRight(spans: Span[], gap = 4): number[] {
  let edge = -Infinity;
  return spans.map((s) => {
    const left = Math.max(s.left, edge + gap);
    edge = left + (s.right - s.left);
    return left;
  });
}

/** Whether two boxes overlap (touching edges do not count). */
export function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}

/** How many pairs of boxes overlap: the measure used to compare layouts before and after. */
export function countOverlaps(boxes: Box[]): number {
  let n = 0;
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) if (overlaps(boxes[i], boxes[j])) n += 1;
  return n;
}

// --- Dynamics lines ----------------------------------------------------------------------------------

/** A dynamic, hairpin or expression under the staff: its span. */
export type MarkItem = Span;

/** Its span and the lowest baseline (largest y) that clears the ink over it. */
export interface MarkNeed extends Span {
  need: number;
}

export interface MarkLines {
  /** Runs of marks that touch (a hairpin between two dynamics is one run): each run shares one baseline. */
  groups: (Span & { y: number })[];
  /** The line most runs share. */
  line: number;
  /** The baseline for a mark at x: its run's, or the shared line. */
  at(x: number): number;
}

/**
 * Lines for the dynamics, hairpins and expression text under one staff on one system. Marks that touch
 * (within `join`) form a run, which sits on one baseline clear of all the ink above it. Runs that need
 * to go no more than `tolerance` below `base` are aligned on one shared line, as engravers do; a run
 * pushed further down by very low notes keeps its own line rather than dragging every other one down.
 */
export function alignMarkLines(items: MarkNeed[], base: number, tolerance: number, join = 12): MarkLines {
  const sorted = [...items].sort((a, b) => a.left - b.left);
  const runs: { left: number; right: number; need: number }[] = [];
  for (const it of sorted) {
    const run = runs[runs.length - 1];
    if (run && it.left <= run.right + join) {
      run.right = Math.max(run.right, it.right);
      run.need = Math.max(run.need, it.need);
    } else runs.push({ left: it.left, right: it.right, need: Math.max(base, it.need) });
  }
  let line = base;
  for (const r of runs) if (r.need <= base + tolerance) line = Math.max(line, r.need);
  const groups = runs.map((r) => ({ left: r.left, right: r.right, y: r.need <= base + tolerance ? line : r.need }));
  return {
    groups,
    line,
    at(x: number): number {
      const g = groups.find((r) => x >= r.left - join && x <= r.right + join);
      return g ? g.y : line;
    },
  };
}

/**
 * How far below `upper`'s origin `lower`'s origin must be so that no ink of the two meets: the largest
 * (upper bottom - lower top) over the columns where both have ink. Both skylines must cover the same
 * columns. -Infinity when they share no column.
 */
export function clearance(upper: Skyline, lower: Skyline): number {
  let need = -Infinity;
  for (let x = upper.x0; x <= upper.x1; x += upper.step) {
    const b = upper.bottomOver(x, x);
    const t = lower.topOver(x, x);
    if (Number.isFinite(b) && Number.isFinite(t)) need = Math.max(need, b - t);
  }
  return need;
}
