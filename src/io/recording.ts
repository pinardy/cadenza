/**
 * Live recording (Flexi-time): turn what was played along with the click into notes.
 *
 * The recorder is a pure function over timestamped note-on and note-off events, so it can be
 * tested with made-up playing. Times are seconds of score time from the start of the bar the take
 * starts in (the click's first downbeat after the count-in); the score's tempo map (tempo text,
 * rit., accel.) turns them into ticks. The notes then go through the same steps as an opened MIDI
 * file (midiImport.ts): legato overlaps trimmed, snapped to the grid (16ths or eighths, with or
 * without triplets), shared out between up to four voices, and a piano split between the hands.
 */
import { TICKS_PER_QUARTER, barTicks, eventTicks, type BarTime } from '../model/durations';
import { appendBars, buildMeasure } from '../model/edit';
import { normalizeGliss } from '../model/gliss';
import { spellMidi } from '../model/pitch';
import { barTimeAt, clone, emptyMeasure, keyAt, timeAt } from '../model/score';
import { normalizeSpans } from '../model/spans';
import { ScoreClock } from '../model/timecode';
import { drumKit, pitchForGm, type DrumKit } from '../model/percussion';
import { realParts } from '../model/staves';
import type { BarAttrs, Measure, NoteEvent, Score } from '../model/types';
import { EXTRA_VOICES, setVoiceEvents } from '../model/voices';
import {
  allocateLanes,
  barOf,
  roundIn,
  snapNotes,
  splitHands,
  trimLegato,
  voicesByBar,
  writeVoices,
  type BarGrid,
  type QNote,
  type ReadNote,
} from './midiImport';

/** A key pressed or let go. `time` is seconds of score time from the start of the take's first bar. */
export interface TakeEvent {
  time: number;
  note: number;
  on: boolean;
  /** Velocity 1 to 127 (note-ons). */
  vel?: number;
}

/** A note as played, in seconds. */
export interface PlayedNote {
  start: number;
  end: number;
  note: number;
  vel: number;
}

/** The smallest note value a take is rounded to, and whether triplets are looked for. */
export interface QuantiseSettings {
  grid: 16 | 8;
  triplets: boolean;
}

export const DEFAULT_QUANTISE: QuantiseSettings = { grid: 16, triplets: true };

export interface TakeOptions {
  /** The staff to write into (for a piano split, either staff of the piano). */
  partId: string;
  /** The bar the take starts at (0-based). */
  fromBar: number;
  quantise: QuantiseSettings;
  /** Record into both staves of a piano, split by hand. */
  split?: boolean;
  /** When the take stopped (seconds, as `TakeEvent.time`): held notes end here, and bars up to here are written. */
  until?: number;
  /** Semitones added to every key (a transposing part shown at written pitch: keys stand for written notes). */
  transpose?: number;
}

export interface TakeResult {
  score: Score;
  /** Notes written (after quantising). */
  notes: number;
  /** Bars written, first and last (0-based); lastBar < firstBar when nothing was covered. */
  firstBar: number;
  lastBar: number;
  /** The staves written into. */
  partIds: string[];
}

const SIXTEENTH_TICKS = TICKS_PER_QUARTER / 4;

/** Notes shorter than this (seconds) are let through as the shortest note anyway. */
const MIN_NOTE = 0.03;
/** Notes started this early (seconds) in the count-in still count, from the first beat. */
const EARLY = 0.25;

/**
 * Pair note-ons with their note-offs. A key pressed again while it sounds ends the note before it.
 * Keys still down at `until` end there (or a quarter second after they started, with no `until`).
 * A note started up to a quarter second before the take moves to its start; earlier ones are dropped.
 */
export function pairEvents(events: TakeEvent[], until?: number): PlayedNote[] {
  const sorted = events.map((e, i) => ({ e, i })).sort((a, b) => a.e.time - b.e.time || a.i - b.i).map((x) => x.e);
  const held = new Map<number, PlayedNote>();
  const out: PlayedNote[] = [];
  const close = (n: PlayedNote, at: number) => {
    n.end = Math.max(at, n.start + MIN_NOTE);
    out.push(n);
  };
  for (const e of sorted) {
    const open = held.get(e.note);
    if (e.on) {
      if (open) close(open, e.time);
      held.set(e.note, { start: e.time, end: e.time, note: e.note, vel: e.vel ?? 80 });
    } else if (open) {
      close(open, e.time);
      held.delete(e.note);
    }
  }
  for (const n of held.values()) close(n, until !== undefined && until > n.start ? until : n.start + 0.25);
  return out
    .filter((n) => n.start >= -EARLY && n.end > 0)
    .map((n) => (n.start < 0 ? { ...n, start: 0 } : n))
    .sort((a, b) => a.start - b.start || a.note - b.note);
}

/** Played notes in ticks from the start of the take's first bar, through the score's tempo map. */
export function takeTicks(clock: ScoreClock, fromBar: number, notes: PlayedNote[]): ReadNote[] {
  const zero = clock.secondsAt(fromBar);
  const base = clock.barStart(fromBar);
  const at = (s: number) => clock.ticksAt(zero + s) - base;
  return notes.map((n) => {
    const start = at(n.start);
    return { start, end: Math.max(start + 1, at(n.end)), note: n.note, vel: n.vel };
  });
}

/** The bars a take is laid on: the score's own bars from `fromBar`, then bars like the last one, until `until` ticks are covered. */
export function takeGrid(score: Pick<Score, 'bars'>, fromBar: number, until: number): BarGrid {
  const grid: BarGrid = { bars: [], starts: [], caps: [], times: [], offs: [], offBar: 0 };
  let t = 0;
  let m = fromBar;
  while (grid.bars.length === 0 || t < until) {
    const inScore = m < score.bars.length;
    const time: BarTime = inScore ? barTimeAt(score, m) : timeAt(score, score.bars.length - 1);
    const cap = time.pickup ?? barTicks(time);
    grid.bars.push(inScore ? score.bars[m] : ({} as BarAttrs));
    grid.starts.push(t);
    grid.caps.push(cap);
    grid.times.push(time);
    grid.offs.push(time.pickup !== undefined ? barTicks(time) - time.pickup : 0);
    t += cap;
    m++;
    if (grid.bars.length >= 2000) break;
  }
  return grid;
}

/**
 * Snap a staff's notes to the grid. Without triplets, every start and end is rounded to the grid
 * first, so none can look like a triplet; with them, triplets are found as for an opened MIDI file
 * and the rest is rounded to the grid (16th triplets give way to eighths on an eighth grid).
 */
export function quantiseTake(grid: BarGrid, notes: ReadNote[], q: QuantiseSettings): QNote[] {
  const step = q.grid === 8 ? SIXTEENTH_TICKS * 2 : SIXTEENTH_TICKS;
  const copy = notes.map((n) => ({ ...n }));
  trimLegato(copy);
  const round = (tick: number) => roundIn(grid, tick, step).abs;
  if (!q.triplets) {
    const pre = copy.map((n) => {
      const start = round(n.start);
      return { ...n, start, end: Math.max(start + step, round(n.end)) };
    });
    return closeGaps(grid, snapNotes(grid, pre).notes);
  }
  const snapped = snapNotes(grid, copy).notes;
  if (q.grid === 16) return closeGaps(grid, snapped);
  return closeGaps(
    grid,
    snapped.map((n) => {
      if (n.tuplet && n.tuplet.kind !== 'sixteenth') return n;
      const start = round(n.rawStart);
      const { tuplet: _drop, ...plain } = n;
      void _drop;
      return { ...plain, start, end: Math.max(start + step, round(n.rawEnd)) };
    }),
  );
}

/**
 * Players let go of keys a little early, which would leave a litter of short rests. A plain note
 * whose rest before the next note (or, with none, before the next beat) is at most a third of the
 * note's length is held on to fill it (so a dotted eighth and a 16th rest become a quarter, while
 * detached eighths keep their rests).
 */
export function closeGaps(grid: BarGrid, notes: QNote[]): QNote[] {
  const onsets = [...new Set(notes.map((n) => n.start))].sort((a, b) => a - b);
  const nextBeat = (tick: number) => {
    const bar = barOf(grid, Math.max(0, tick - 1));
    const time = grid.times[bar];
    const unit = (TICKS_PER_QUARTER * 4) / time.beatType;
    const beat = time.beatType >= 8 && time.beats % 3 === 0 && time.beats > 3 ? unit * 3 : unit;
    const off = grid.offs[bar];
    const rel = tick - grid.starts[bar] + off;
    return Math.min(grid.starts[bar] + grid.caps[bar], grid.starts[bar] + Math.ceil(rel / beat) * beat - off);
  };
  return notes.map((n) => {
    if (n.tuplet) return n;
    const allow = (n.end - n.start) / 3 + 1;
    const next = onsets.find((t) => t > n.start);
    if (next !== undefined && next >= n.end) {
      return next - n.end <= allow ? { ...n, end: next } : n;
    }
    const beat = nextBeat(n.end);
    if (beat > n.end && beat - n.end <= allow && (next === undefined || beat <= next)) return { ...n, end: beat };
    return n;
  });
}

/** One staff's bars of a take: voices, triplets and ties, every bar exactly full. */
export function takeMeasures(grid: BarGrid, notes: QNote[], spell: (note: number, bar: number) => NoteEvent['pitches'][number]): Measure[] {
  const { lanes } = allocateLanes(notes);
  const maps = voicesByBar(grid, lanes);
  const written = writeVoices(grid, lanes, maps, spell);
  return grid.starts.map((_, m) => {
    const time = grid.times[m];
    const main = written.raw[m][1].length || written.tuplets[m][1].length ? buildMeasure(time, written.raw[m][1], written.tuplets[m][1]) : emptyMeasure();
    const out: Measure = { ...main };
    for (const v of EXTRA_VOICES) {
      if (!written.raw[m][v].length && !written.tuplets[m][v].length) continue;
      const extra = buildMeasure(time, written.raw[m][v], written.tuplets[m][v]);
      if (extra.events.some((e) => e.pitches.length)) setVoiceEvents(out, v, extra.events);
    }
    return out;
  });
}

/** Markings that belong to a moment rather than to the notes played: kept when a take writes over a bar. */
const MOMENT_KEYS = ['tempoText', 'exprText', 'chordSymbol', 'pizz', 'pedal'] as const;

/** Put the old bar's moment markings (tempo text and the like) on the new bar's note or rest at (or just before) the same moment. */
function keepMoments(old: Measure, fresh: Measure, cap: number): void {
  const starts: number[] = [];
  let t = 0;
  for (const ev of fresh.events) {
    starts.push(t);
    t += eventLength(ev, cap);
  }
  let tick = 0;
  for (const ev of old.events) {
    const len = eventLength(ev, cap);
    if (MOMENT_KEYS.some((k) => ev[k] !== undefined)) {
      let idx = 0;
      starts.forEach((s, i) => {
        if (s <= tick) idx = i;
      });
      const target = fresh.events[idx];
      if (target) for (const k of MOMENT_KEYS) if (ev[k] !== undefined && target[k] === undefined) (target as unknown as Record<string, unknown>)[k] = ev[k];
    }
    tick += len;
  }
}

const eventLength = (ev: NoteEvent, cap: number) => eventTicks(ev, cap);

/** The staves a take writes into: the part, or both staves of its piano when splitting. */
export function takeStaves(score: Score, partId: string, split?: boolean): string[] {
  const part = score.parts.find((p) => p.id === partId);
  if (!part) return [];
  if (split && part.group && !part.ossiaOf) {
    // Staves: an ossia staff is not one of the piano's hands.
    const group = realParts(score.parts).filter((p) => p.group === part.group);
    if (group.length === 2) return group.map((p) => p.id);
  }
  return [part.id];
}

/**
 * Write a take into the score: the staff (or both piano staves) from `fromBar` through the bar the
 * take stopped in, replacing what was there (clefs and tempo and expression text stay). Bars are
 * added at the end when the take runs past it.
 */
export function recordTake(score: Score, events: TakeEvent[], opts: TakeOptions): TakeResult {
  const staves = takeStaves(score, opts.partId, opts.split);
  const played = pairEvents(events, opts.until).map((n) => ({ ...n, note: n.note + (opts.transpose ?? 0) }));
  const clock = new ScoreClock(score);
  const fromBar = Math.max(0, Math.min(opts.fromBar, score.bars.length - 1));
  const notes = takeTicks(clock, fromBar, played);
  const untilTicks = opts.until !== undefined ? clock.ticksAt(clock.secondsAt(fromBar) + Math.max(0, opts.until)) - clock.barStart(fromBar) : 0;
  const lastEnd = Math.max(0, ...notes.map((n) => n.end));
  // Bars up to the one the take stopped in (a stop right on a bar line ends the bar before).
  const reach = Math.max(untilTicks, lastEnd) - SIXTEENTH_TICKS / 2;
  if (!staves.length || reach <= 0) return { score, notes: 0, firstBar: fromBar, lastBar: fromBar - 1, partIds: staves };
  const grid = takeGrid(score, fromBar, reach);
  const lastBar = fromBar + Math.min(grid.starts.length - 1, barOf(grid, Math.max(0, reach)));
  // Keep the grid to the bars written.
  const count = lastBar - fromBar + 1;
  for (const key of ['bars', 'starts', 'caps', 'times', 'offs'] as const) (grid[key] as unknown[]).length = count;

  let out = clone(score);
  if (out.bars.length < lastBar + 1) out = appendBars(out, lastBar + 1 - out.bars.length).score;
  const spell = (note: number, bar: number) => spellMidi(note, keyAt(out, fromBar + bar));
  // Percussion: keys are General MIDI drum sounds, written where the staff's drum map puts them.
  const drumSpell = (kit: DrumKit) => (note: number) => pitchForGm(kit, note);
  const byStaff: ReadNote[][] =
    staves.length === 2
      ? (() => {
          const { upper, lower } = splitHands(notes);
          return [upper, lower];
        })()
      : [notes];
  let written = 0;
  staves.forEach((id, s) => {
    const part = out.parts.find((p) => p.id === id);
    if (!part) return;
    const q = quantiseTake(grid, byStaff[s], opts.quantise);
    written += q.length;
    const kit = drumKit(part.instrument);
    const measures = takeMeasures(grid, q, kit ? drumSpell(kit) : spell);
    measures.forEach((fresh, i) => {
      const m = fromBar + i;
      const old = part.measures[m];
      if (old) {
        if (old.clef) fresh.clef = old.clef;
        if (old.clefChanges) fresh.clefChanges = old.clefChanges;
        keepMoments(old, fresh, grid.caps[i]);
      }
      part.measures[m] = fresh;
    });
  });
  out = normalizeGliss(normalizeSpans(out), null);
  return { score: out, notes: written, firstBar: fromBar, lastBar, partIds: staves };
}
