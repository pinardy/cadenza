/**
 * The timeline: the score as a strip of bars, each as long as it lasts, with what happens at each
 * (rehearsal marks, key, time and tempo changes, repeats, endings, jumps, comments). Pure.
 */
import { barNumber, capacityAt, readingBars } from './score';
import { barMarkers } from './structure';
import { tempoTextsIn } from './tempo';
import { rehearsalLabels } from './textmarks';
import type { BarMarker, Score } from './types';

export interface TimelineBar {
  bar: number;
  /** The number printed for it (a pickup is bar 0). */
  number: number;
  /** How long it lasts, in ticks. */
  ticks: number;
  rehearsal?: string;
  /** A key change here (bar 0 included): the major key, "G major", "E♭ major". */
  key?: string;
  /** A time change here (bar 0 included): "3/4". */
  time?: string;
  tempo: string[];
  repeatStart?: boolean;
  repeatEnd?: boolean;
  /** "1." or "1., 2." for the first bar of an ending. */
  ending?: string;
  markers: string[];
  /** Comments on the bar, and how many of them are still open. */
  comments: number;
  openComments: number;
}

const MAJOR = ['C♭', 'G♭', 'D♭', 'A♭', 'E♭', 'B♭', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F♯', 'C♯'];
const MARKER_NAMES: Record<BarMarker, string> = {
  segno: 'Segno',
  coda: 'Coda',
  fine: 'Fine',
  tocoda: 'To Coda',
  dc: 'D.C.',
  dcalfine: 'D.C. al Fine',
  dcalcoda: 'D.C. al Coda',
  ds: 'D.S.',
  dsalfine: 'D.S. al Fine',
  dsalcoda: 'D.S. al Coda',
};

export function keyName(fifths: number): string {
  return `${MAJOR[Math.max(-7, Math.min(7, fifths)) + 7]} major`;
}

export function timelineBars(score: Score): TimelineBar[] {
  // Performance: what is in force at each bar is found once.
  return readingBars(score, () => barsOf(score));
}

function barsOf(score: Score): TimelineBar[] {
  const rehearsal = rehearsalLabels(score);
  let key: number | undefined;
  let time = '';
  return score.bars.map((attrs, m) => {
    const out: TimelineBar = {
      bar: m,
      number: barNumber(score, m),
      ticks: capacityAt(score, m),
      tempo: tempoTextsIn(score, m).map((t) => t.text),
      markers: barMarkers(attrs).map((k) => MARKER_NAMES[k]),
      comments: attrs.comments?.length ?? 0,
      openComments: attrs.comments?.filter((c) => !c.resolved).length ?? 0,
    };
    if (rehearsal.has(m)) out.rehearsal = rehearsal.get(m);
    if (attrs.key !== undefined && attrs.key !== key) {
      out.key = keyName(attrs.key);
      key = attrs.key;
    }
    if (attrs.time) {
      const t = `${attrs.time.beats}/${attrs.time.beatType}`;
      if (t !== time) out.time = t;
      time = t;
    }
    if (attrs.repeatStart) out.repeatStart = true;
    if (attrs.repeatEnd) out.repeatEnd = true;
    const prevEnding = m > 0 ? score.bars[m - 1].ending?.numbers.join(',') : undefined;
    if (attrs.ending && attrs.ending.numbers.join(',') !== prevEnding) out.ending = attrs.ending.numbers.map((n) => `${n}.`).join(', ');
    return out;
  });
}

/** Where each bar starts along the strip, and the strip's length, at `perQuarter` pixels per quarter note (at least `min` per bar). */
export function timelineOffsets(bars: Pick<TimelineBar, 'ticks'>[], perQuarter: number, min = 12): { starts: number[]; widths: number[]; total: number } {
  const starts: number[] = [];
  const widths: number[] = [];
  let x = 0;
  for (const b of bars) {
    const w = Math.max(min, (b.ticks / 10080) * perQuarter);
    starts.push(x);
    widths.push(w);
    x += w;
  }
  return { starts, widths, total: x };
}

/** The bar at a distance along the strip (clamped to the first and last bar). */
export function barAtOffset(starts: number[], x: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= x) lo = mid;
    else hi = mid - 1;
  }
  return Math.max(0, lo);
}
