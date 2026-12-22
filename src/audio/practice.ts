/**
 * Practice tools on top of the playback timeline: speed, looping a run of bars, a metronome click
 * and a count-in. Everything here is pure: it takes a timeline and returns a new one.
 */
import { TICKS_PER_QUARTER, barTicks } from '../model/durations';
import { capacityAt, timeAt } from '../model/score';
import type { Score, TimeSig } from '../model/types';
import { applyFeel, buildTimeline, type PlayNote, type PlayPosition, type Timeline } from './timeline';
import { playFeel } from '../model/mix';
import { hasMovements, movementAt } from '../model/movements';
import type { ClickSound } from './clickSounds';

export interface PracticeSettings {
  /** Playback speed as a fraction of the written tempo: 0.5 to 1.5. */
  speed: number;
  loop: boolean;
  /** Bars to loop, 0-based and inclusive. */
  loopFrom: number;
  loopTo: number;
  /** Play the loop's bars once and stop (play-along practice). */
  once?: boolean;
  metronome: boolean;
  /** Bars of clicks before the music starts: 0 or 1. */
  countIn: number;
  /** Part ids to hear alone. Empty means everyone plays. */
  solo: string[];
  /** The metronome's sound (clickSounds.ts); the plain click when unset. */
  clickSound?: ClickSound;
  /** The metronome's volume, 0 to 1.5; 1 when unset. */
  clickVolume?: number;
  /** Movements: play on through every movement instead of stopping at the end of the one playback starts in. */
  wholeScore?: boolean;
}

export const DEFAULT_PRACTICE: PracticeSettings = {
  speed: 1,
  loop: false,
  loopFrom: 0,
  loopTo: 0,
  metronome: false,
  countIn: 0,
  solo: [],
};

export const MIN_SPEED = 0.5;
export const MAX_SPEED = 1.5;

export function clampSpeed(speed: number): number {
  if (!Number.isFinite(speed)) return 1;
  return Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(speed * 100) / 100));
}

/** One metronome click. */
export interface Click {
  time: number;
  /** The first beat of a bar. */
  accent: boolean;
}

/** Everything the player needs to play a score, practice settings applied. */
export interface PlayPlan {
  notes: PlayNote[];
  clicks: Click[];
  positions: PlayPosition[];
  /** Length of one pass (the loop length when looping), after the count-in. */
  total: number;
  /** Count-in clicks, before time 0 of the music. */
  countIn: Click[];
  /** Seconds of count-in before the music starts. */
  preroll: number;
  loop: boolean;
}

/** Play the timeline faster or slower. 1 = as written. */
export function scaleTimeline(timeline: Timeline, speed: number): Timeline {
  const k = 1 / (speed > 0 ? speed : 1);
  return {
    notes: timeline.notes.map((n) => ({
      ...n,
      time: n.time * k,
      dur: n.dur * k,
      ...(n.glide ? { glide: { ...n.glide, start: n.glide.start * k } } : {}),
    })),
    positions: timeline.positions.map((p) => ({ ...p, time: p.time * k, ...(p.beat !== undefined ? { beat: p.beat * k } : {}) })),
    total: timeline.total * k,
  };
}

/**
 * The beats of a bar: simple time counts each written beat; compound time (6/8, 9/8, 12/8)
 * counts dotted beats of three eighths. Returns the beat length in ticks and the number of beats.
 */
export function beatsOf(time: TimeSig): { ticks: number; count: number } {
  const unit = (TICKS_PER_QUARTER * 4) / time.beatType;
  if (time.beatType >= 8 && time.beats % 3 === 0 && time.beats > 3) return { ticks: unit * 3, count: time.beats / 3 };
  return { ticks: unit, count: time.beats };
}

/** One pass through a bar in the timeline: when it starts and ends, and its known tick times. */
export interface BarSpan {
  measureIdx: number;
  start: number;
  end: number;
  /** (tick, time) pairs in order, starting at tick 0 and ending at the bar's full length. */
  points: [number, number][];
}

/**
 * Split the timeline into bars, in playing order. A new bar starts when the bar number changes or
 * the tick goes back (a bar played again), so it also works when bars repeat.
 */
export function barSpans(score: Score, timeline: Timeline): BarSpan[] {
  const spans: BarSpan[] = [];
  let lastTick = -1;
  for (const p of timeline.positions) {
    const cur = spans[spans.length - 1];
    // Swing: the bar's beats keep their unswung times.
    const time = p.beat ?? p.time;
    if (!cur || cur.measureIdx !== p.measureIdx || p.tick <= lastTick) {
      if (cur) cur.end = time;
      spans.push({ measureIdx: p.measureIdx, start: time, end: timeline.total, points: [[p.tick, time]] });
    } else cur.points.push([p.tick, time]);
    lastTick = p.tick;
  }
  for (const span of spans) span.points.push([capacityAt(score, span.measureIdx), span.end]);
  return spans;
}

/** Time of a tick in a bar, by straight-line steps between the ticks the timeline knows. */
function timeInSpan(span: BarSpan, tick: number): number {
  const pts = span.points;
  for (let i = 1; i < pts.length; i++) {
    const [t0, s0] = pts[i - 1];
    const [t1, s1] = pts[i];
    if (tick <= t1) return t1 === t0 ? s0 : s0 + ((s1 - s0) * (tick - t0)) / (t1 - t0);
  }
  return span.end;
}

/** Metronome clicks for every bar of the timeline, accented on each downbeat. */
export function metronomeClicks(score: Score, timeline: Timeline): Click[] {
  const clicks: Click[] = [];
  for (const span of barSpans(score, timeline)) {
    const { ticks, count } = beatsOf(timeAt(score, span.measureIdx));
    for (let b = 0; b < count; b++) {
      const tick = b * ticks;
      if (tick >= capacityAt(score, span.measureIdx)) break;
      clicks.push({ time: timeInSpan(span, tick), accent: b === 0 });
    }
  }
  return clicks;
}

/** One bar of clicks before the music, in the time signature of the first bar played. */
export function countInClicks(score: Score, measureIdx: number, speed: number): { clicks: Click[]; length: number } {
  const time = timeAt(score, measureIdx);
  const secPerTick = 60 / score.tempo / TICKS_PER_QUARTER / (speed > 0 ? speed : 1);
  const { ticks, count } = beatsOf(time);
  const clicks: Click[] = [];
  for (let b = 0; b < count; b++) clicks.push({ time: b * ticks * secPerTick, accent: b === 0 });
  return { clicks, length: barTicks(time) * secPerTick };
}

/** Clamp a loop to the score and put its ends in order. */
export function loopRange(score: Score, from: number, to: number): { from: number; to: number } {
  const last = score.bars.length - 1;
  const a = Math.max(0, Math.min(last, Math.round(from) || 0));
  const b = Math.max(0, Math.min(last, Math.round(to) || 0));
  return { from: Math.min(a, b), to: Math.max(a, b) };
}

/**
 * Keep only the part of a timeline (built from bar `from`) that lies in bars `from` to `to`.
 * Notes still sounding at the end of the range are cut there, so the loop wraps cleanly.
 */
export function sliceTimeline(score: Score, timeline: Timeline, from: number, to: number): Timeline {
  const spans = barSpans(score, timeline);
  const outside = spans.find((s) => s.measureIdx < from || s.measureIdx > to);
  const end = outside ? outside.start : timeline.total;
  const eps = 1e-9;
  return {
    notes: timeline.notes
      .filter((n) => n.time < end - eps)
      .map((n) => (n.time + n.dur > end ? { ...n, dur: end - n.time, ...(n.glide ? { glide: { ...n.glide } } : {}) } : n)),
    positions: timeline.positions.filter((p) => p.time < end - eps),
    total: end,
  };
}

/** Parts that play: with any solo on, only soloed instruments (both staves of a piano). */
export function soloScore(score: Score, solo: string[]): Score {
  const live = new Set(solo.filter((id) => score.parts.some((p) => p.id === id)));
  if (!live.size) return score;
  const groups = new Set(score.parts.filter((p) => live.has(p.id) && p.group).map((p) => p.group));
  return {
    ...score,
    parts: score.parts.map((p) => (live.has(p.id) || (p.group && groups.has(p.group)) ? p : { ...p, muted: true })),
  };
}

/** Build what to play from a bar, with the practice settings applied. */
export function practicePlan(score: Score, fromMeasure: number, settings: PracticeSettings): PlayPlan {
  const speed = clampSpeed(settings.speed);
  const playing = soloScore(score, settings.solo);
  let from = Math.max(0, Math.min(score.bars.length - 1, fromMeasure));
  let timeline = buildTimeline(playing, from);
  if (settings.loop) {
    const range = loopRange(score, settings.loopFrom, settings.loopTo);
    from = range.from;
    timeline = sliceTimeline(score, buildTimeline(playing, from), range.from, range.to);
  }
  // Movements: playback stays in the movement it starts in, unless the whole score is asked for.
  if (!settings.loop && !settings.wholeScore && hasMovements(score)) {
    const mv = movementAt(score, from);
    timeline = sliceTimeline(score, timeline, mv.first, mv.last);
  }
  timeline = scaleTimeline(timeline, speed);
  // Natural feel after scaling, so its nudges stay a few milliseconds at any speed. Not the metronome.
  timeline = applyFeel(timeline, playFeel(score));
  const clicks = settings.metronome ? metronomeClicks(score, timeline) : [];
  const count = settings.countIn > 0 ? countInClicks(score, from, speed) : { clicks: [], length: 0 };
  return {
    notes: timeline.notes,
    positions: timeline.positions,
    total: timeline.total,
    clicks,
    countIn: count.clicks,
    preroll: count.length,
    loop: settings.loop && !settings.once,
  };
}
