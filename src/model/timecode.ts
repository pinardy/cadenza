/**
 * Film scoring: timecode, the score's tempo map in seconds, and hit points.
 *
 * Score time is measured along the bars as written (no repeats, no fermata holds), from the start
 * of the first bar, following the tempo text through the score (tempo.ts). Video time is score
 * time plus the film's offset: the moment in the video where the score starts.
 * Pure: no DOM.
 */
import { capacityAt } from './score';
import { TempoClock, tempoEffect, tempoTextsIn, type TempoMark } from './tempo';
import type { FilmSettings, HitPoint, Score } from './types';
import { voicesOf } from './voices';

export type { FilmSettings, HitPoint } from './types';

/** Frame rates offered for timecode. */
export const FRAME_RATES = [24, 25, 30] as const;
export const DEFAULT_FPS = 25;

export function fpsOf(film: FilmSettings | undefined): number {
  const f = film?.fps;
  return f === 24 || f === 25 || f === 30 ? f : DEFAULT_FPS;
}

// ---------------------------------------------------------------------------------------------
// Timecode text
// ---------------------------------------------------------------------------------------------

const pad = (n: number) => String(n).padStart(2, '0');

/** Seconds as hh:mm:ss:ff at a frame rate (frames rounded down). Negative times get a minus sign. */
export function formatTimecode(seconds: number, fps = DEFAULT_FPS): string {
  const sign = seconds < 0 ? '-' : '';
  // A hair over, so 5.48 at 25 fps reads 12 frames, not 11 (floating point).
  const totalFrames = Math.floor(Math.abs(seconds) * fps + 1e-6);
  const ff = totalFrames % fps;
  const s = Math.floor(totalFrames / fps);
  return `${sign}${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}:${pad(ff)}`;
}

/**
 * Read a time typed by hand: hh:mm:ss:ff (timecode), mm:ss:ff is not accepted as it is ambiguous;
 * hh:mm:ss, mm:ss (with decimals allowed on the seconds), or plain seconds ("5.48").
 * Returns seconds, or null when it cannot be read.
 */
export function parseTimecode(text: string, fps = DEFAULT_FPS): number | null {
  const t = text.trim().replace(/^-/, '');
  const neg = text.trim().startsWith('-') ? -1 : 1;
  if (!t) return null;
  if (/^\d+(\.\d+)?$/.test(t)) return neg * Number(t);
  const parts = t.split(':');
  if (parts.some((p) => !/^\d+(\.\d+)?$/.test(p))) return null;
  const n = parts.map(Number);
  if (parts.length === 4) {
    const [h, m, s, f] = n;
    if (m >= 60 || s >= 60 || f >= fps || !Number.isInteger(f)) return null;
    return neg * (h * 3600 + m * 60 + s + f / fps);
  }
  if (parts.length === 3) {
    const [h, m, s] = n;
    if (m >= 60 || s >= 60) return null;
    return neg * (h * 3600 + m * 60 + s);
  }
  if (parts.length === 2) {
    const [m, s] = n;
    if (s >= 60) return null;
    return neg * (m * 60 + s);
  }
  return null;
}

// ---------------------------------------------------------------------------------------------
// The score's tempo map
// ---------------------------------------------------------------------------------------------

/** A moment in the score: a bar (0-based) and ticks into it. */
export interface ScorePos {
  bar: number;
  tick: number;
}

/**
 * Seconds at any moment of the score, and the moment at any number of seconds. Past the last bar
 * the score carries on in bars like the last one, at the last tempo (so a take or a hit point can
 * run past the end).
 */
export class ScoreClock {
  /** Running tick at the start of each bar. */
  readonly starts: number[] = [];
  readonly end: number;
  private readonly lastCap: number;
  private readonly clock: TempoClock;

  constructor(score: Pick<Score, 'bars' | 'parts' | 'tempo'>) {
    const marks: TempoMark[] = [];
    let pos = 0;
    score.bars.forEach((_, m) => {
      this.starts.push(pos);
      for (const mark of tempoTextsIn(score as Score, m)) marks.push({ pos: pos + mark.tick, text: mark.text });
      pos += capacityAt(score, m);
    });
    this.end = pos;
    this.lastCap = score.bars.length ? capacityAt(score, score.bars.length - 1) : 40320;
    this.clock = new TempoClock(score.tempo, marks, pos);
  }

  /** Running tick at the start of a bar (bars past the end are as long as the last bar). */
  barStart(bar: number): number {
    if (bar < this.starts.length) return this.starts[Math.max(0, bar)] ?? 0;
    return this.end + (bar - this.starts.length) * this.lastCap;
  }

  /** The bar and tick of a running tick. */
  posOf(ticks: number): ScorePos {
    if (ticks >= this.end) {
      const extra = Math.floor((ticks - this.end) / this.lastCap);
      return { bar: this.starts.length + extra, tick: ticks - this.end - extra * this.lastCap };
    }
    let lo = 0;
    let hi = this.starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= ticks) lo = mid;
      else hi = mid - 1;
    }
    return { bar: lo, tick: Math.max(0, ticks - this.starts[lo]) };
  }

  /** Seconds from the start of the score to a running tick. */
  time(ticks: number): number {
    return this.clock.time(Math.max(0, ticks));
  }

  /** Seconds from the start of the score to a bar and tick. */
  secondsAt(bar: number, tick = 0): number {
    return this.time(this.barStart(bar) + tick);
  }

  /** The tempo at a running tick, in quarter notes per minute. */
  bpm(ticks: number): number {
    return this.clock.bpm(ticks);
  }

  /** The running tick reached after `seconds` (0 for times before the start). */
  ticksAt(seconds: number): number {
    if (seconds <= 0) return 0;
    let lo = 0;
    let hi = Math.max(1, this.end);
    while (this.time(hi) < seconds) hi *= 2;
    for (let i = 0; i < 60 && hi - lo > 0.01; i++) {
      const mid = (lo + hi) / 2;
      if (this.time(mid) < seconds) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /** The bar and tick reached after `seconds`. */
  positionAt(seconds: number): ScorePos {
    return this.posOf(Math.round(this.ticksAt(seconds)));
  }
}

// ---------------------------------------------------------------------------------------------
// Video time and hit points
// ---------------------------------------------------------------------------------------------

/** Video time (seconds) at a moment of the score. */
export function videoTimeAt(clock: ScoreClock, film: FilmSettings | undefined, bar: number, tick = 0): number {
  return (film?.offset ?? 0) + clock.secondsAt(bar, tick);
}

/** Where a hit point falls in the score, or null when it comes before the score starts. */
export function hitPosition(clock: ScoreClock, film: FilmSettings | undefined, hit: Pick<HitPoint, 'time'>): ScorePos | null {
  const t = hit.time - (film?.offset ?? 0);
  if (t < -1e-9) return null;
  return clock.positionAt(t);
}

/** Hit points in time order. */
export function sortedHits(film: FilmSettings | undefined): HitPoint[] {
  return [...(film?.hitPoints ?? [])].sort((a, b) => a.time - b.time);
}

/** The film settings with a hit point added (kept in time order). */
export function addHitPoint(film: FilmSettings | undefined, hit: HitPoint): FilmSettings {
  return { ...(film ?? { offset: 0 }), hitPoints: [...(film?.hitPoints ?? []), hit].sort((a, b) => a.time - b.time) };
}

export function updateHitPoint(film: FilmSettings, id: string, patch: Partial<Omit<HitPoint, 'id'>>): FilmSettings {
  return { ...film, hitPoints: (film.hitPoints ?? []).map((h) => (h.id === id ? { ...h, ...patch } : h)).sort((a, b) => a.time - b.time) };
}

export function removeHitPoint(film: FilmSettings, id: string): FilmSettings {
  return { ...film, hitPoints: (film.hitPoints ?? []).filter((h) => h.id !== id) };
}

// ---------------------------------------------------------------------------------------------
// Find tempo
// ---------------------------------------------------------------------------------------------

export interface TempoSuggestion {
  /** The opening tempo to use, quarter notes per minute (one decimal). */
  bpm: number;
  /** How much every metronome mark before the bar is scaled by. */
  factor: number;
  /** Where the bar then lands, in video time, and how far that is from the hit point (seconds). */
  lands: number;
  error: number;
}

/**
 * The tempo that puts the start of `bar` on a hit point. Every tempo up to the bar (the opening
 * tempo and each metronome mark; rit. and accel. follow along) is scaled by one factor, so the
 * music keeps its shape and the bar moves to the hit. Since time is inversely proportional to the
 * scale, the factor is the bar's current time over the time wanted. The result is rounded to a
 * tenth of a beat per minute. Null when the hit point comes at or before the start of the score,
 * or the tempo needed is out of range (10 to 400).
 */
export function findTempo(score: Score, bar: number, hitTime: number): TempoSuggestion | null {
  const film = score.film;
  const want = hitTime - (film?.offset ?? 0);
  const now = new ScoreClock(score).secondsAt(bar);
  if (want <= 0 || now <= 0) return null;
  const factor = now / want;
  const applied = scaleTempi(score, factor, bar);
  const clock = new ScoreClock(applied);
  const bpm = Math.round(clock.bpm(0) * 10) / 10;
  if (bpm < 10 || bpm > 400 || applied.tempo < 10 || applied.tempo > 400) return null;
  const lands = videoTimeAt(clock, film, bar);
  return { bpm, factor, lands, error: lands - hitTime };
}

/** The number in a metronome mark ("♩ = 120"), scaled and written with up to one decimal. */
function scaleMark(text: string, factor: number): string {
  return text.replace(/(=\s*)(\d{2,3}(?:\.\d+)?)/u, (_, eq: string, n: string) => `${eq}${Math.round(Number(n) * factor * 10) / 10}`);
}

/**
 * The score with its opening tempo and every metronome mark before `uptoBar` scaled by `factor`
 * (marks from that bar on stay as they are).
 */
export function scaleTempi(score: Score, factor: number, uptoBar: number): Score {
  const tempo = Math.round(score.tempo * factor * 10) / 10;
  const parts = score.parts.map((part) => {
    let changed = false;
    const measures = part.measures.map((measure, m) => {
      if (m >= uptoBar) return measure;
      let touched = false;
      const out = { ...measure };
      for (const { voice, events } of voicesOf(measure)) {
        if (!events.some((e) => e.tempoText && tempoEffect(e.tempoText)?.bpm)) continue;
        const next = events.map((e) => (e.tempoText && tempoEffect(e.tempoText)?.bpm ? { ...e, tempoText: scaleMark(e.tempoText, factor) } : e));
        if (voice === 1) out.events = next;
        else (out as Record<string, unknown>)[`voice${voice}`] = next;
        touched = true;
      }
      if (touched) changed = true;
      return touched ? out : measure;
    });
    return changed ? { ...part, measures } : part;
  });
  return { ...score, tempo, parts };
}
