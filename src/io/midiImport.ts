/**
 * The thinking behind MIDI import, kept apart from the byte reading in midi.ts: laying out bars
 * (with a pickup when the music clearly starts with one), snapping played notes to a grid of 16ths
 * and triplets, sharing overlapping notes out between up to four voices per staff, splitting a
 * piano part between the hands, and turning a performance's tempo curve into a few tempo marks.
 * Pure: notes in, notes out. Times are model ticks (10080 a quarter) from the start of the score.
 */
import { TICKS_PER_QUARTER, barTicks, type BarTime } from '../model/durations';
import type { NoteMarks, RawNote, RawTuplet } from '../model/edit';
import type { BarAttrs, DurationBase, TimeSig, VoiceNo } from '../model/types';

const Q = TICKS_PER_QUARTER;
const SIXTEENTH = Q / 4;
const THIRTY_SECOND = Q / 8;

/** A note read from the file, in model ticks. */
export interface ReadNote {
  start: number;
  end: number;
  note: number;
  vel: number;
}

// ---------------------------------------------------------------------------------------------
// Bars
// ---------------------------------------------------------------------------------------------

export interface BarGrid {
  bars: BarAttrs[];
  starts: number[];
  caps: number[];
  /** Each bar's time signature; bar 0 carries the pickup length when there is one. */
  times: BarTime[];
  /** Where each bar's first tick falls in a full bar (only a pickup bar starts part of the way in). */
  offs: number[];
  /** Time signature changes that fell inside a bar and were moved to the next bar line. */
  offBar: number;
}

function lastTime(bars: BarAttrs[]): TimeSig {
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i].time) return bars[i].time as TimeSig;
  return { beats: 4, beatType: 4 };
}

function lastKey(bars: BarAttrs[]): number {
  for (let i = bars.length - 1; i >= 0; i--) if (bars[i].key !== undefined) return bars[i].key as number;
  return 0;
}

/**
 * Lay out bars from the file's time and key signatures until `until` is covered. With `pickup`,
 * bar 0 is a pickup bar that long and the full bars start after it.
 */
export function layBars(times: { tick: number; time: TimeSig }[], keys: { tick: number; key: number }[], until: number, pickup?: number): BarGrid {
  const grid: BarGrid = { bars: [], starts: [], caps: [], times: [], offs: [], offBar: 0 };
  let time: TimeSig = { beats: 4, beatType: 4 };
  let key = 0;
  let ti = 0;
  let ki = 0;
  let t = 0;
  // Changes within half a 16th of a bar line count as on it.
  const slack = SIXTEENTH / 2;
  while (grid.bars.length === 0 || t < until) {
    const attrs: BarAttrs = {};
    let newTime: TimeSig | null = null;
    while (ti < times.length && times[ti].tick < t + slack) {
      // A time signature that lands inside a bar takes effect at the next bar line.
      if (times[ti].tick < t - slack) grid.offBar++;
      newTime = times[ti++].time;
    }
    if (newTime && (newTime.beats !== time.beats || newTime.beatType !== time.beatType)) time = newTime;
    let newKey: number | null = null;
    while (ki < keys.length && keys[ki].tick < t + slack) newKey = keys[ki++].key;
    if (newKey !== null) key = newKey;
    const first = grid.bars.length === 0;
    if (first) {
      attrs.time = time;
      attrs.key = key;
    } else {
      if (newTime && lastTime(grid.bars) !== time) attrs.time = time;
      if (newKey !== null && lastKey(grid.bars) !== key) attrs.key = key;
    }
    const full = barTicks(time);
    const short = first && pickup && pickup < full ? pickup : undefined;
    if (short) attrs.pickup = short;
    grid.bars.push(attrs);
    grid.starts.push(t);
    grid.caps.push(short ?? full);
    grid.times.push(short ? { ...time, pickup: short } : time);
    grid.offs.push(short ? full - short : 0);
    t += short ?? full;
    if (grid.bars.length >= 5000) break;
  }
  return grid;
}

export function barOf(grid: Pick<BarGrid, 'starts'>, tick: number): number {
  let lo = 0;
  let hi = grid.starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (grid.starts[mid] <= tick) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Round a time to `step`, counted from the start of a full bar (bars may not be a whole number of steps long). */
export function roundIn(grid: BarGrid, tick: number, step: number): { bar: number; rel: number; abs: number } {
  let bar = barOf(grid, tick);
  const off = grid.offs[bar];
  let rel = Math.max(0, Math.round((tick - grid.starts[bar] + off) / step) * step - off);
  if (rel >= grid.caps[bar] && bar + 1 < grid.starts.length) {
    bar += 1;
    rel = 0;
  }
  rel = Math.min(rel, grid.caps[bar]);
  return { bar, rel, abs: grid.starts[bar] + rel };
}

// ---------------------------------------------------------------------------------------------
// Pickup bars
// ---------------------------------------------------------------------------------------------

/** How many notes cross a bar line, with bar lines every `period` ticks from `origin`. */
export function tiesAcross(notes: { start: number; end: number }[], origin: number, period: number): number {
  let n = 0;
  for (const note of notes) {
    const next = origin + (Math.floor((note.start - origin) / period) + 1) * period;
    if (next < note.end) n++;
  }
  return n;
}

export interface Pickup {
  /** Ticks taken off the front of the file: the score starts this far in. */
  shift: number;
  /** Length of the pickup bar. */
  pickup: number;
}

/**
 * A conservative pickup rule. The file must give a time signature at the start, and the pickup
 * may be at most half a bar of whole beats. Then either:
 *  - the first note comes on a later beat of bar 1 with nothing before it (the usual way a pickup
 *    is saved): the bar lines stay where they are and the empty start of bar 1 goes, or
 *  - the music starts on a bar line but moving the bar lines later by the pickup's length makes
 *    at most half as many notes cross a bar line (and at least two fewer): the music was saved
 *    from the pickup's first note.
 * Notes are rounded to 16ths first. Returns null when there is no clear pickup.
 */
export function detectPickup(notes: { start: number; end: number }[], time: TimeSig, opts: { timeGiven: boolean; oneTime: boolean }): Pickup | null {
  if (!opts.timeGiven || !notes.length) return null;
  const full = barTicks(time);
  const beat = (Q * 4) / time.beatType;
  const r16 = (t: number) => Math.round(t / SIXTEENTH) * SIXTEENTH;
  const snapped = notes.map((n) => ({ start: r16(n.start), end: Math.max(r16(n.start) + SIXTEENTH, r16(n.end)) }));
  const first = Math.min(...snapped.map((n) => n.start));
  if (first >= full) return null;
  const before = tiesAcross(snapped, 0, full);
  if (first > 0) {
    // Leading rests up to a beat that is not 1.
    const pickup = full - first;
    if (first % beat !== 0 || pickup > full / 2) return null;
    // Same bar lines either way, so never more ties.
    return tiesAcross(snapped, first + pickup, full) <= before ? { shift: first, pickup } : null;
  }
  if (!opts.oneTime) return null;
  let best: Pickup | null = null;
  let bestTies = Infinity;
  for (let pickup = beat; pickup <= full / 2; pickup += beat) {
    const ties = tiesAcross(snapped, pickup, full);
    if (ties < bestTies) {
      bestTies = ties;
      best = { shift: 0, pickup };
    }
  }
  return best && bestTies * 2 <= before && before - bestTies >= 2 ? best : null;
}

// ---------------------------------------------------------------------------------------------
// Legato overlaps
// ---------------------------------------------------------------------------------------------

/**
 * Legato playing holds each key a moment into the next note. An overlap shorter than a 32nd (or
 * up to a tenth of the note, at most a 16th) is that, not a second line of music: the note is
 * trimmed to end where the next one starts. Returns how many notes were trimmed.
 */
export function trimLegato(notes: ReadNote[]): number {
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  let trimmed = 0;
  sorted.forEach((n, i) => {
    const allow = Math.max(THIRTY_SECOND, Math.min((n.end - n.start) * 0.1, SIXTEENTH));
    for (let j = i + 1; j < sorted.length; j++) {
      const m = sorted[j];
      if (m.start >= n.end) break;
      if (m.start - n.start <= THIRTY_SECOND / 2) continue;
      if (n.end - m.start <= allow) {
        n.end = m.start;
        trimmed++;
        break;
      }
    }
  });
  return trimmed;
}

// ---------------------------------------------------------------------------------------------
// Piano: which hand plays what
// ---------------------------------------------------------------------------------------------

/** Widest stretch of one hand, in semitones (a major tenth), and the most notes it plays at once. */
const HAND_SPAN = 16;
const HAND_NOTES = 5;

function median(values: number[], fallback: number): number {
  if (!values.length) return fallback;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

/**
 * Split a piano part between the hands by where each hand is, rather than at middle C. Notes
 * starting together (within a 32nd) are split at the point that keeps each hand's notes close to
 * where that hand has been playing (its average position and its latest notes, so lines move by
 * step), within a tenth (counting notes it still holds) and five
 * fingers. The hands' positions follow the music, so a melody can dip below middle C and a left
 * hand can reach above it. Ties go to the middle C split.
 */
export function splitHands(notes: ReadNote[]): { upper: ReadNote[]; lower: ReadNote[] } {
  const sorted = [...notes].sort((a, b) => a.start - b.start || a.note - b.note);
  let right = median(sorted.filter((n) => n.note >= 60).map((n) => n.note), 72);
  let left = median(sorted.filter((n) => n.note < 60).map((n) => n.note), 48);
  const upper: ReadNote[] = [];
  const lower: ReadNote[] = [];
  let lastL: number[] = [];
  let activeL: ReadNote[] = [];
  let activeR: ReadNote[] = [];
  let lastR: number[] = [];
  let i = 0;
  while (i < sorted.length) {
    const at = sorted[i].start;
    let j = i;
    while (j < sorted.length && sorted[j].start - at < THIRTY_SECOND) j++;
    const group = sorted.slice(i, j).sort((a, b) => a.note - b.note);
    // Notes each hand still holds (or has only just let go), kept short so long files stay quick.
    activeL = activeL.filter((n) => n.end >= at - THIRTY_SECOND);
    activeR = activeR.filter((n) => n.end >= at - THIRTY_SECOND);
    const heldL = activeL.filter((n) => n.end > at + THIRTY_SECOND).map((n) => n.note);
    const heldR = activeR.filter((n) => n.end > at + THIRTY_SECOND).map((n) => n.note);
    // What each hand has just been playing: its last notes, and notes it holds up to now.
    const recentL = [...lastL, ...activeL.map((n) => n.note)];
    const recentR = [...lastR, ...activeR.map((n) => n.note)];
    /** How far a note is from a hand: half from where the hand sits, half from its nearest recent note (lines move by step). */
    const away = (pitch: number, centre: number, recent: number[]) =>
      recent.length ? (Math.abs(pitch - centre) + Math.min(...recent.map((r) => Math.abs(pitch - r)))) / 2 : Math.abs(pitch - centre);
    const strain = (keys: number[], count: number) => {
      if (!keys.length) return 0;
      const span = Math.max(...keys) - Math.min(...keys);
      return Math.max(0, span - HAND_SPAN) * 8 + Math.max(0, count - HAND_NOTES) * 20;
    };
    let best = 0;
    let bestCost = Infinity;
    for (let k = 0; k <= group.length; k++) {
      const l = group.slice(0, k).map((n) => n.note);
      const r = group.slice(k).map((n) => n.note);
      let cost = l.reduce((s, p) => s + away(p, left, recentL), 0) + r.reduce((s, p) => s + away(p, right, recentR), 0);
      cost += strain([...l, ...heldL], l.length) + strain([...r, ...heldR], r.length);
      // Hands do not cross: the left hand's new notes stay under what the right hand holds, and the other way round.
      if (l.length && heldR.length && Math.max(...l) > Math.min(...heldR)) cost += 12;
      if (r.length && heldL.length && Math.min(...r) < Math.max(...heldL)) cost += 12;
      // A whisker towards the middle C split, so even choices fall the usual way.
      const boundary = k === 0 ? group[0].note - 0.5 : k === group.length ? group[k - 1].note + 0.5 : (group[k - 1].note + group[k].note) / 2;
      cost += Math.abs(boundary - 59.5) * 0.01;
      if (cost < bestCost) {
        bestCost = cost;
        best = k;
      }
    }
    const l = group.slice(0, best);
    const r = group.slice(best);
    lower.push(...l);
    upper.push(...r);
    activeL.push(...l);
    activeR.push(...r);
    const mean = (g: ReadNote[]) => g.reduce((s, n) => s + n.note, 0) / g.length;
    if (r.length) right = right * 0.5 + mean(r) * 0.5;
    if (l.length) left = left * 0.5 + mean(l) * 0.5;
    if (r.length) lastR = r.map((n) => n.note);
    if (l.length) lastL = l.map((n) => n.note);
    // Keep the hands at least a fifth apart.
    if (right - left < 7) {
      const mid = (right + left) / 2;
      right = mid + 3.5;
      left = mid - 3.5;
    }
    i = j;
  }
  const byTime = (a: ReadNote, b: ReadNote) => a.start - b.start || a.note - b.note;
  return { upper: upper.sort(byTime), lower: lower.sort(byTime) };
}

// ---------------------------------------------------------------------------------------------
// Tempo
// ---------------------------------------------------------------------------------------------

/** A tempo change smaller than this fraction is left out. */
export const TEMPO_STEP = 0.03;
/** Tempo events this close together (a beat) form a curve when there are at least CURVE_EVENTS of them. */
const CURVE_GAP = Q;
const CURVE_EVENTS = 4;
const CURVE_JUMP = 0.08;

export interface TempoPlan {
  /** The opening tempo, quarter notes per minute. */
  start: number;
  /** Tempo text to write, in time order. */
  marks: { tick: number; text: string }[];
  /** Metronome marks written for steps in the tempo. */
  steps: number;
  /** rit. or accel. written for a gradual change. */
  ramps: number;
  /** Tempo events left out as too small or folded into a curve. */
  smoothed: number;
}

const mark = (bpm: number) => `♩ = ${Math.round(bpm)}`;

/**
 * Turn the file's tempo events into tempo marks. The rule:
 *  - Events closer together than a beat, four or more in a row and none 8% or more from the one
 *    before, are a curve from performance timing. A curve that only slows down (or only speeds up), by 3% or more overall, becomes
 *    "rit." (or "accel.") where it starts, with "poco" when it changes by less than about a
 *    fifth, and a metronome mark where it ends, so playback lands on the tempo the file reaches.
 *    A curve that goes both ways (rubato) becomes one metronome mark at its median tempo.
 *  - Any other event becomes a metronome mark when it is at least 3% away from the tempo
 *    already written; smaller steps are left out.
 */
export function planTempo(events: { tick: number; bpm: number }[]): TempoPlan {
  const byTick = new Map<number, number>();
  for (const e of [...events].sort((a, b) => a.tick - b.tick)) byTick.set(Math.max(0, e.tick), e.bpm);
  const list = [...byTick.entries()].map(([tick, bpm]) => ({ tick, bpm }));
  const plan: TempoPlan = { start: 120, marks: [], steps: 0, ramps: 0, smoothed: 0 };
  if (list.length && list[0].tick === 0) plan.start = (list.shift() as { bpm: number }).bpm;
  let current = plan.start;
  const far = (a: number, b: number) => Math.abs(a - b) / b >= TEMPO_STEP;
  let i = 0;
  while (i < list.length) {
    // A run of close events; a sudden jump (8% or more) is a new tempo, not part of a curve.
    let j = i;
    while (j + 1 < list.length && list[j + 1].tick - list[j].tick <= CURVE_GAP && Math.abs(list[j + 1].bpm / list[j].bpm - 1) < CURVE_JUMP) j++;
    if (j - i + 1 >= CURVE_EVENTS) {
      const run = list.slice(i, j + 1);
      const seq = run.map((e) => e.bpm);
      const tol = 0.005;
      const down = seq.every((b, k) => k === 0 || b <= seq[k - 1] * (1 + tol));
      const up = seq.every((b, k) => k === 0 || b >= seq[k - 1] * (1 - tol));
      const end = run[run.length - 1].bpm;
      if ((down || up) && far(end, current)) {
        const ratio = end / current;
        const poco = down ? ratio > 0.775 : ratio < 1.225;
        plan.marks.push({ tick: run[0].tick, text: `${poco ? 'poco ' : ''}${down ? 'rit.' : 'accel.'}` });
        plan.marks.push({ tick: run[run.length - 1].tick, text: mark(end) });
        plan.ramps++;
        plan.smoothed += run.length - 1;
        current = Math.round(end);
      } else {
        const mid = median(run.map((e) => e.bpm), current);
        if (far(mid, current)) {
          plan.marks.push({ tick: run[0].tick, text: mark(mid) });
          plan.steps++;
          current = Math.round(mid);
          plan.smoothed += run.length - 1;
        } else plan.smoothed += run.length;
      }
      i = j + 1;
      continue;
    }
    const e = list[i];
    if (far(e.bpm, current)) {
      plan.marks.push({ tick: e.tick, text: mark(e.bpm) });
      plan.steps++;
      current = Math.round(e.bpm);
    } else plan.smoothed++;
    i++;
  }
  return plan;
}

// ---------------------------------------------------------------------------------------------
// Snapping to the grid, with triplets
// ---------------------------------------------------------------------------------------------

/** Triplets the import can find: quarters over a half note, eighths over a beat, 16ths over an eighth. */
export const TRIPLET_KINDS = {
  quarter: { span: 2 * Q, base: 'q', twice: 'h' },
  eighth: { span: Q, base: '8', twice: 'q' },
  sixteenth: { span: Q / 2, base: '16', twice: '8' },
} as const satisfies Record<string, { span: number; base: DurationBase; twice: DurationBase }>;
export type TripletKind = keyof typeof TRIPLET_KINDS;

/** A stretch of a bar written as a triplet. */
export interface TripletSpan {
  bar: number;
  /** Start within the bar. */
  rel: number;
  kind: TripletKind;
}

/** A note snapped to the grid: plain (16ths), or in a triplet. `rawStart`/`rawEnd` are as played. */
export interface QNote {
  start: number;
  end: number;
  note: number;
  vel: number;
  rawStart: number;
  rawEnd: number;
  tuplet?: TripletSpan;
}

const tripletKey = (t: TripletSpan) => `${t.bar}:${t.rel}:${t.kind}`;

/**
 * Snap one staff's notes. A note clearly off the 16th grid (its distance to the nearest triplet
 * point is less than half its distance to the nearest 16th) makes its beat a triplet of eighths,
 * or its eighth a triplet of 16ths. Two beats of triplet eighths whose notes all fall on every
 * other triplet point, and last that long, are triplet quarters instead. Everything else is
 * rounded to 16ths.
 */
export function snapNotes(grid: BarGrid, notes: ReadNote[]): { notes: QNote[]; moved: number } {
  const slot = (kind: TripletKind) => TRIPLET_KINDS[kind].span / 3;
  const fits = (bar: number, rel: number, span: number) => rel >= 0 && rel + span <= grid.caps[bar];
  /** The span of `kind` around a position in a bar, when it lies wholly in the bar. */
  const spanAt = (bar: number, rel: number, kind: TripletKind): TripletSpan | null => {
    const span = TRIPLET_KINDS[kind].span;
    const off = grid.offs[bar];
    const start = Math.floor((rel + off) / span) * span - off;
    return fits(bar, start, span) ? { bar, rel: start, kind } : null;
  };
  const err = (tick: number, step: number) => Math.abs(roundIn(grid, tick, step).abs - tick);
  const claimed = new Map<string, TripletSpan>();

  // Triplet eighths, beat by beat: a note clearly on a triplet point claims its beat, unless the
  // beat's notes fit triplet 16ths better (then that is decided below).
  const beatOf = (s: TripletSpan) => grid.starts[s.bar] + s.rel;
  for (const n of notes) {
    const t = roundIn(grid, n.start, slot('eighth'));
    const pos = t.rel + grid.offs[t.bar];
    if (pos % Q === 0 || err(n.start, slot('eighth')) * 2 >= err(n.start, SIXTEENTH)) continue;
    const s = spanAt(t.bar, t.rel, 'eighth');
    if (!s || claimed.has(tripletKey(s))) continue;
    const inBeat = notes.filter((x) => {
      const at = roundIn(grid, x.start, slot('sixteenth')).abs;
      return at >= beatOf(s) && at < beatOf(s) + Q;
    });
    const total = (step: number) => inBeat.reduce((sum, x) => sum + err(x.start, step), 0);
    if (total(slot('eighth')) <= total(slot('sixteenth')) + 1) claimed.set(tripletKey(s), s);
  }
  // Triplet quarters: two beats of triplet eighths that are really three longer notes.
  const halves = new Map<string, TripletSpan>();
  for (const s of claimed.values()) {
    const time = grid.times[s.bar];
    if (time.beatType !== 4 && time.beatType !== 2) continue;
    const h = spanAt(s.bar, s.rel, 'quarter');
    if (h) halves.set(tripletKey(h), h);
  }
  for (const h of halves.values()) {
    const from = grid.starts[h.bar] + h.rel;
    const inside = notes.filter((n) => {
      const t = roundIn(grid, n.start, slot('eighth')).abs;
      return t >= from && t < from + 2 * Q;
    });
    const onSlots = inside.every((n) => (roundIn(grid, n.start, slot('eighth')).abs - from) % slot('quarter') === 0);
    const offBeat = inside.some((n) => {
      const at = roundIn(grid, n.start, slot('quarter')).abs - from;
      return at % Q !== 0 && err(n.start, slot('quarter')) * 2 < err(n.start, SIXTEENTH);
    });
    const long = inside.every((n) => n.end - n.start >= slot('quarter') * 0.7);
    if (!inside.length || !onSlots || !offBeat || !long) continue;
    for (const beat of [h.rel, h.rel + Q]) claimed.delete(tripletKey({ bar: h.bar, rel: beat, kind: 'eighth' }));
    claimed.set(tripletKey(h), h);
  }
  // Triplet 16ths, eighth by eighth, where no longer triplet is.
  const within = (bar: number, abs: number) =>
    [...claimed.values()].some((c) => c.bar === bar && abs >= grid.starts[bar] + c.rel && abs < grid.starts[bar] + c.rel + TRIPLET_KINDS[c.kind].span);
  for (const n of notes) {
    const t = roundIn(grid, n.start, slot('sixteenth'));
    const pos = t.rel + grid.offs[t.bar];
    const k = Math.round(pos / slot('sixteenth'));
    // Only the points that neither 16ths nor triplet eighths have: a sixth and five sixths of a beat.
    if (k % 2 === 0 || pos % (Q / 2) === 0) continue;
    const e6 = err(n.start, slot('sixteenth'));
    if (e6 * 2 >= err(n.start, SIXTEENTH) || e6 * 2 >= err(n.start, slot('eighth'))) continue;
    const s = spanAt(t.bar, t.rel, 'sixteenth');
    if (s && !within(s.bar, grid.starts[s.bar] + s.rel)) claimed.set(tripletKey(s), s);
  }

  const spans = [...claimed.values()].sort((a, b) => grid.starts[a.bar] + a.rel - (grid.starts[b.bar] + b.rel));
  const out: QNote[] = [];
  let moved = 0;
  const spansByBar = new Map<number, TripletSpan[]>();
  for (const s of spans) spansByBar.set(s.bar, [...(spansByBar.get(s.bar) ?? []), s]);
  for (const n of notes) {
    let placed: QNote | null = null;
    const bar = barOf(grid, n.start);
    for (const s of [...(spansByBar.get(bar) ?? []), ...(spansByBar.get(bar + 1) ?? [])]) {
      const step = slot(s.kind);
      const from = grid.starts[s.bar] + s.rel;
      const span = TRIPLET_KINDS[s.kind].span;
      const at = from + Math.round((n.start - from) / step) * step;
      if (at < from || at >= from + span) continue;
      // A note from the start of the span held well past its end is a plain note of another line.
      if (at === from && n.end > from + span + step / 2) continue;
      const end = Math.min(from + span, Math.max(at + step, from + Math.round((n.end - from) / step) * step));
      placed = { start: at, end, note: n.note, vel: n.vel, rawStart: n.start, rawEnd: n.end, tuplet: s };
      break;
    }
    if (!placed) {
      const start = roundIn(grid, n.start, SIXTEENTH).abs;
      const end = Math.max(start + SIXTEENTH, roundIn(grid, n.end, SIXTEENTH).abs);
      placed = { start, end, note: n.note, vel: n.vel, rawStart: n.start, rawEnd: n.end };
    }
    if (Math.abs(placed.start - n.start) > 1 || Math.abs(placed.end - n.end) > 1) moved++;
    out.push(placed);
  }
  // Snapping can turn notes that only touched into notes that overlap: they still only touch.
  const sorted = [...out].sort((a, b) => a.start - b.start);
  sorted.forEach((n, i) => {
    for (let j = i + 1; j < sorted.length && sorted[j].start < n.end; j++) {
      const m = sorted[j];
      if (m.start > n.start && n.rawEnd <= m.rawStart + THIRTY_SECOND / 2) n.end = m.start;
    }
  });
  return { notes: out, moved };
}

// ---------------------------------------------------------------------------------------------
// Voices
// ---------------------------------------------------------------------------------------------

/** Notes that start and end together (a chord), in one voice. */
export interface Item {
  start: number;
  end: number;
  notes: QNote[];
  tuplet?: TripletSpan;
}

const MAX_LANES = 4;

/**
 * Share a staff's notes out into lines ("lanes"), greedily by start time. Notes that start and
 * end together form a chord in one lane. Each chord or note goes to a free lane (one whose last
 * note has ended), the one whose last pitch is nearest, so stepwise lines stay together; a new
 * lane opens only when every lane is still sounding. With four lanes busy, the lane that frees
 * soonest has its note cut short. Returns the lanes and how many notes were cut.
 */
export function allocateLanes(notes: QNote[]): { lanes: Item[][]; cut: number } {
  // Played chords are let go a little unevenly: notes that start together and end within a 16th
  // (or an eighth of their length) of each other end together, at the latest of them.
  const byStart = new Map<string, QNote[]>();
  for (const n of notes) {
    if (n.tuplet) continue;
    const key = String(n.start);
    byStart.set(key, [...(byStart.get(key) ?? []), n]);
  }
  for (const list of byStart.values()) {
    list.sort((a, b) => a.end - b.end);
    let from = 0;
    for (let i = 1; i <= list.length; i++) {
      const head = list[from];
      if (i < list.length && list[i].end - head.end <= Math.max(SIXTEENTH, (head.end - head.start) / 8)) continue;
      const end = list[i - 1].end;
      for (let k = from; k < i; k++) list[k].end = end;
      from = i;
    }
  }
  const groups = new Map<string, Item>();
  for (const n of notes) {
    const key = `${n.start}:${n.end}:${n.tuplet ? tripletKey(n.tuplet) : ''}`;
    const item = groups.get(key) ?? { start: n.start, end: n.end, notes: [], ...(n.tuplet ? { tuplet: n.tuplet } : {}) };
    if (!item.notes.some((x) => x.note === n.note)) item.notes.push(n);
    groups.set(key, item);
  }
  const pitch = (item: Item) => item.notes.reduce((s, n) => s + n.note, 0) / item.notes.length;
  const top = (item: Item) => Math.max(...item.notes.map((n) => n.note));
  const items = [...groups.values()].sort((a, b) => a.start - b.start || top(b) - top(a));
  const lanes: Item[][] = [];
  let cut = 0;
  for (const item of items) {
    const ends = lanes.map((l) => l[l.length - 1].end);
    const free = lanes.map((_, i) => i).filter((i) => ends[i] <= item.start);
    if (free.length) {
      const p = pitch(item);
      const best = free.reduce((a, b) => (Math.abs(pitch(lanes[b][lanes[b].length - 1]) - p) < Math.abs(pitch(lanes[a][lanes[a].length - 1]) - p) ? b : a));
      lanes[best].push(item);
    } else if (lanes.length < MAX_LANES) {
      lanes.push([item]);
    } else {
      const soonest = ends.indexOf(Math.min(...ends));
      const lane = lanes[soonest];
      const last = lane[lane.length - 1];
      cut += item.notes.length;
      if (last.start < item.start && !last.tuplet && !item.tuplet) {
        last.end = item.start;
        lane.push(item);
      } else if (last.start === item.start && !last.tuplet === !item.tuplet) {
        for (const n of item.notes) if (!last.notes.some((x) => x.note === n.note)) last.notes.push(n);
      }
      // Otherwise the note is left out (counted as cut).
    }
  }
  return { lanes, cut };
}

/** Voices for 1 to 4 lines, from the highest line down: upper lines stem up (1, 3), lower ones down (4, 2). */
const RANKS: VoiceNo[][] = [[], [1], [1, 2], [1, 3, 2], [1, 3, 4, 2]];

/**
 * Which voice each lane is in, bar by bar. A bar whose notes never overlap is written in voice 1
 * alone, so extra voices appear only where two lines really sound at once. Otherwise the lanes in
 * the bar are ranked by average pitch, highest in voice 1. A bar carries on the previous bar's
 * voices when a held note runs into it and its lanes are the same, so ties stay in one voice.
 */
export function voicesByBar(grid: BarGrid, lanes: Item[][]): Map<number, VoiceNo>[] {
  const maps: Map<number, VoiceNo>[] = [];
  let prev: Map<number, VoiceNo> | null = null;
  let prevMerged = true;
  for (let m = 0; m < grid.starts.length; m++) {
    const from = grid.starts[m];
    const to = from + grid.caps[m];
    const here = lanes.map((lane) => lane.filter((it) => it.start < to && it.end > from));
    const present = here.map((items, i) => (items.length ? i : -1)).filter((i) => i >= 0);
    const map = new Map<number, VoiceNo>();
    if (present.length <= 1) {
      for (const i of present) map.set(i, 1);
      maps.push(map);
      prev = map;
      prevMerged = true;
      continue;
    }
    const clipped = present.flatMap((i) => here[i].map((it) => [Math.max(from, it.start), Math.min(to, it.end)] as const)).sort((a, b) => a[0] - b[0]);
    let reach = -Infinity;
    let overlap = false;
    for (const [a, b] of clipped) {
      if (a < reach) overlap = true;
      reach = Math.max(reach, b);
    }
    const carried = present.some((i) => here[i].some((it) => it.start < from));
    if (!overlap && !(carried && !prevMerged)) {
      for (const i of present) map.set(i, 1);
      maps.push(map);
      prev = map;
      prevMerged = true;
      continue;
    }
    if (carried && prev && !prevMerged && present.every((i) => prev?.has(i))) {
      for (const i of present) map.set(i, prev.get(i) as VoiceNo);
    } else {
      const weight = (i: number) => {
        let sum = 0;
        let len = 0;
        for (const it of here[i]) {
          const d = Math.min(to, it.end) - Math.max(from, it.start);
          for (const n of it.notes) {
            sum += n.note * d;
            len += d;
          }
        }
        return len ? sum / len : 0;
      };
      const ranked = [...present].sort((a, b) => weight(b) - weight(a));
      ranked.forEach((lane, r) => map.set(lane, RANKS[ranked.length][r]));
    }
    maps.push(map);
    prev = map;
    prevMerged = false;
  }
  return maps;
}

/** Marks (a dynamic) to put on an item where it starts. */
export type ItemMarks = (item: Item, bar: number, voice: VoiceNo) => NoteMarks;

/**
 * Write the lanes into bars: for each bar and voice, plain notes (split at bar lines and tied)
 * and complete triplets. A lane's notes inside one triplet span become that triplet's notes and
 * rests; a single note filling the whole span is written plainly.
 */
export function writeVoices(
  grid: BarGrid,
  lanes: Item[][],
  maps: Map<number, VoiceNo>[],
  spell: (note: number, bar: number) => RawNote['pitches'][number],
  marks: ItemMarks = () => ({}),
): { raw: Record<VoiceNo, RawNote[]>[]; tuplets: Record<VoiceNo, RawTuplet[]>[]; extra: number } {
  const empty = <T>() => ({ 1: [] as T[], 2: [] as T[], 3: [] as T[], 4: [] as T[] });
  const raw = grid.starts.map(() => empty<RawNote>());
  const tuplets = grid.starts.map(() => empty<RawTuplet>());
  const extraNotes = new Set<QNote>();
  lanes.forEach((lane, li) => {
    const inSpan = new Map<string, Item[]>();
    for (const item of lane) {
      if (item.tuplet) {
        const key = tripletKey(item.tuplet);
        inSpan.set(key, [...(inSpan.get(key) ?? []), item]);
        continue;
      }
      let pos = item.start;
      let first = true;
      while (pos < item.end) {
        const m = barOf(grid, pos);
        const voice = maps[m].get(li) ?? 1;
        if (voice !== 1) for (const n of item.notes) extraNotes.add(n);
        const until = Math.min(item.end, grid.starts[m] + grid.caps[m]);
        raw[m][voice].push({
          start: pos - grid.starts[m],
          len: until - pos,
          pitches: item.notes.map((n) => spell(n.note, m)),
          ...(until < item.end ? { tie: true } : {}),
          ...(first ? marks(item, m, voice) : {}),
        });
        first = false;
        pos = until;
        if (m + 1 >= grid.starts.length) break;
      }
    }
    for (const items of inSpan.values()) {
      const span = items[0].tuplet as TripletSpan;
      const kind = TRIPLET_KINDS[span.kind];
      const step = kind.span / 3;
      const from = grid.starts[span.bar] + span.rel;
      const voice = maps[span.bar].get(li) ?? 1;
      if (voice !== 1) for (const it of items) for (const n of it.notes) extraNotes.add(n);
      items.sort((a, b) => a.start - b.start);
      if (items.length === 1 && items[0].start === from && items[0].end === from + kind.span) {
        const it = items[0];
        raw[span.bar][voice].push({ start: span.rel, len: kind.span, pitches: it.notes.map((n) => spell(n.note, span.bar)), ...marks(it, span.bar, voice) });
        continue;
      }
      const members: RawTuplet['members'] = [];
      let at = 0;
      items.forEach((it, k) => {
        const s = Math.round((it.start - from) / step);
        if (s < at) return;
        while (at < s) {
          members.push({ base: kind.base, dots: 0, pitches: [] });
          at++;
        }
        const next = k + 1 < items.length ? Math.round((items[k + 1].start - from) / step) : 3;
        const want = Math.max(1, Math.round((it.end - it.start) / step));
        const slots = Math.max(1, Math.min(want, next - s, 2, 3 - s));
        members.push({ base: slots === 2 ? kind.twice : kind.base, dots: 0, pitches: it.notes.map((n) => spell(n.note, span.bar)), ...marks(it, span.bar, voice) });
        at += slots;
      });
      while (at < 3) {
        members.push({ base: kind.base, dots: 0, pitches: [] });
        at++;
      }
      tuplets[span.bar][voice].push({ start: span.rel, actual: 3, normal: 2, members });
    }
  });
  return { raw, tuplets, extra: extraNotes.size };
}
