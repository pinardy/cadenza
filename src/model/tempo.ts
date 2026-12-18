/**
 * Tempo text and how playback hears it. A tempo word with a metronome mark ("Allegro ♩ = 132")
 * sets the tempo; rit. and accel. glide from the tempo they start at to 70% or 130% of it by the
 * next tempo text (or the end); "a tempo" goes back to the tempo before the glide, "Tempo I" to the
 * score's opening tempo. Words without a number leave the tempo as it is.
 */
import { TICKS_PER_QUARTER, eventTicks } from './durations';
import { capacityAt } from './score';
import type { Score } from './types';
import { voicesOf } from './voices';

export interface TempoEffect {
  /** Quarter notes per minute. */
  bpm?: number;
  /** A gradual change to this fraction of the tempo it starts at. */
  ramp?: number;
  /** Back to the tempo before the last rit./accel. ('atempo'), or to the opening tempo ('primo'). */
  reset?: 'atempo' | 'primo';
}

/** Common tempo words, offered as quick choices when typing tempo text. */
export const TEMPO_WORDS = ['Allegro', 'Andante', 'Moderato', 'Adagio', 'Presto', 'Largo', 'rit.', 'accel.', 'a tempo', 'Tempo I'];
/** Common expression words, offered as quick choices when typing expression text. */
export const EXPRESSION_WORDS = ['dolce', 'espressivo', 'cantabile', 'cresc.', 'dim.', 'sul tasto', 'sul ponticello', 'legato', 'sempre', 'molto'];

/** How many quarter notes each metronome unit is worth. */
const UNITS: Record<string, number> = { '♩': 1, q: 1, '𝅘𝅥': 1, '♪': 0.5, e: 0.5, '𝅘𝅥𝅮': 0.5, '𝅗𝅥': 2, h: 2 };

/** What a tempo text does to playback, or null when it changes nothing. */
export function tempoEffect(text: string): TempoEffect | null {
  const t = text.trim().toLowerCase();
  if (!t) return null;
  const mm = /(♩|𝅘𝅥𝅮|𝅘𝅥|♪|𝅗𝅥|\bq|\bh|\be)?\s*(\.)?\s*=\s*(\d{2,3}(?:\.\d+)?)/u.exec(t);
  if (mm) {
    const unit = UNITS[mm[1] ?? '♩'] ?? 1;
    const bpm = Number(mm[3]) * unit * (mm[2] ? 1.5 : 1);
    if (bpm >= 10 && bpm <= 400) return { bpm };
  }
  const poco = /\bpoco\b/.test(t);
  if (/\b(rit|ritard|ritardando|riten|ritenuto|rall|rallentando|allarg|allargando|slentando|morendo)\b/.test(t)) return { ramp: poco ? 0.85 : 0.7 };
  if (/\b(accel|accelerando|stringendo|string)\b/.test(t)) return { ramp: poco ? 1.15 : 1.3 };
  if (/\btempo\s*(i|1|primo)\b/.test(t)) return { reset: 'primo' };
  if (/\ba\s+tempo\b/.test(t)) return { reset: 'atempo' };
  return null;
}

/** The first number in a tempo text, as the metronome mark it writes (for MusicXML <sound tempo>). */
export function tempoBpm(text: string): number | null {
  return tempoEffect(text)?.bpm ?? null;
}

/** Tempo texts in a bar, from every staff, one per moment (the higher staff wins), by tick. */
export function tempoTextsIn(score: Score, m: number): { tick: number; text: string }[] {
  const cap = capacityAt(score, m);
  const out = new Map<number, string>();
  for (const part of score.parts) {
    const measure = part.measures[m];
    if (!measure) continue;
    for (const { events } of voicesOf(measure)) {
      let tick = 0;
      for (const ev of events) {
        if (ev.tempoText && !out.has(tick)) out.set(tick, ev.tempoText);
        tick += eventTicks(ev, cap);
      }
    }
  }
  // Movements: a movement with no tempo text of its own starts again at the score's tempo.
  if (m > 0 && score.bars[m]?.movement && !out.has(0)) out.set(0, 'Tempo I');
  return [...out.entries()].sort((a, b) => a[0] - b[0]).map(([tick, text]) => ({ tick, text }));
}

/** A tempo text placed along some running count of ticks. */
export interface TempoMark {
  pos: number;
  text: string;
}

interface Segment {
  from: number;
  to: number;
  /** Tempo at `from` and at `to`, in quarter notes per minute (equal when steady). */
  b0: number;
  b1: number;
  /** Seconds at `from`. */
  t0: number;
}

const SEC_PER_MINUTE_TICK = 60 / TICKS_PER_QUARTER;

function span(seg: Segment, pos: number): number {
  const d = Math.min(seg.to, Math.max(seg.from, pos)) - seg.from;
  if (d <= 0) return 0;
  if (Math.abs(seg.b1 - seg.b0) < 1e-9 || seg.to === seg.from) return (d * SEC_PER_MINUTE_TICK) / seg.b0;
  // Tempo changes in a straight line with position, so time is a logarithm of it.
  const k = (seg.b1 - seg.b0) / (seg.to - seg.from);
  return (SEC_PER_MINUTE_TICK * Math.log((seg.b0 + k * d) / seg.b0)) / k;
}

/** Seconds at any position, and the tempo there, for a run of tempo marks. */
export class TempoClock {
  readonly segments: Segment[] = [];

  constructor(start: number, marks: TempoMark[], end: number, primo = start) {
    const sorted = [...marks].sort((a, b) => a.pos - b.pos);
    let bpm = start;
    let base = start;
    let pos = 0;
    let t = 0;
    const push = (to: number, b1: number) => {
      const seg: Segment = { from: pos, to: Math.max(pos, to), b0: bpm, b1, t0: t };
      t += span(seg, seg.to);
      this.segments.push(seg);
      pos = seg.to;
      bpm = b1;
    };
    sorted.forEach((mark, i) => {
      push(mark.pos, bpm);
      const next = Math.max(mark.pos, sorted[i + 1]?.pos ?? end);
      const effect = tempoEffect(mark.text);
      if (effect?.bpm) bpm = base = effect.bpm;
      else if (effect?.reset === 'atempo') bpm = base;
      else if (effect?.reset === 'primo') bpm = base = primo;
      else if (effect?.ramp && next > mark.pos) push(next, Math.max(10, Math.min(400, bpm * effect.ramp)));
    });
    push(Math.max(pos, end), bpm);
  }

  private find(pos: number): Segment {
    const segs = this.segments;
    let lo = 0;
    let hi = segs.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segs[mid].from <= pos) lo = mid;
      else hi = mid - 1;
    }
    return segs[lo];
  }

  /** Seconds from position 0 to `pos`. Past the end the last tempo carries on. */
  time(pos: number): number {
    const seg = this.find(pos);
    if (pos > seg.to) return seg.t0 + span(seg, seg.to) + ((pos - seg.to) * SEC_PER_MINUTE_TICK) / seg.b1;
    return seg.t0 + span(seg, pos);
  }

  /** The tempo at `pos`, in quarter notes per minute. */
  bpm(pos: number): number {
    const seg = this.find(pos);
    if (pos >= seg.to || seg.to === seg.from) return seg.b1;
    return seg.b0 + ((seg.b1 - seg.b0) * (pos - seg.from)) / (seg.to - seg.from);
  }
}

/**
 * The tempo through the score as written (no repeats), as steps a MIDI file can hold: a change at
 * each tempo text, and a step every beat through a rit. or accel. Positions are ticks from the start.
 */
export function tempoSteps(score: Score): { pos: number; bpm: number }[] {
  const marks: TempoMark[] = [];
  let pos = 0;
  score.bars.forEach((_, m) => {
    for (const mark of tempoTextsIn(score, m)) marks.push({ pos: pos + mark.tick, text: mark.text });
    pos += capacityAt(score, m);
  });
  if (!marks.length) return [];
  const clock = new TempoClock(score.tempo, marks, pos);
  const out: { pos: number; bpm: number }[] = [];
  const add = (at: number, bpm: number) => {
    const last = out[out.length - 1];
    if (last && Math.abs(last.bpm - bpm) < 0.01) return;
    if (last && last.pos === at) last.bpm = bpm;
    else out.push({ pos: at, bpm });
  };
  for (const seg of clock.segments) {
    if (seg.b0 === seg.b1 || seg.to === seg.from) add(seg.from, seg.b1);
    else {
      // The tempo in the middle of each beat stands for that beat.
      for (let at = seg.from; at < seg.to; at += TICKS_PER_QUARTER) add(at, clock.bpm(Math.min(seg.to, at + TICKS_PER_QUARTER / 2)));
    }
  }
  return out.filter((s, i) => i > 0 || s.pos > 0 || Math.abs(s.bpm - score.tempo) > 0.01);
}
