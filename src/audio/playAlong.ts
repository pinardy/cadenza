/**
 * Play-along practice, the thinking: what is due to be played, and how what was played compares.
 * Pure: no microphone, no MIDI, no clock. The browser side is in src/state/playAlong.ts.
 *
 *  - duesOf(): the moments of one part (one staff, or both of a piano) at which something is
 *    struck, in playing order (repeats and jumps unrolled), timed by the timeline that is played.
 *    A tied note is struck once; rests, cues and slash bars are not there at all. Grace notes and
 *    ornaments are never asked for, but the notes they may bring are let through (`free`), and the
 *    main note may come a little later for them (`slack`).
 *  - unitsOf(): what is counted. From a keyboard, every note of a chord; from a microphone, which
 *    hears one line, a chord counts once and any of its notes will do.
 *  - WaitFollower: "Wait for me". Stays on a moment until its notes have been played.
 *  - TimedJudge: "In time". Notes come with their times and are lined up with the notes due, in
 *    order, by the cheapest pairing: a slip never knocks everything after it out of step.
 *  - summarise(): the count, and the bars worth another look.
 *
 * Both followers work on onsets (a note starting), never on a pitch that is merely sounding, so a
 * repeated note must be played again to count.
 */
import { eventTicks } from '../model/durations';
import { trillSpans } from '../model/lines';
import { drumKit } from '../model/percussion';
import { capacityAt, lane, readingBars } from '../model/score';
import { soundingScore } from '../model/staves';
import { tremoloPartner, tremoloStart } from '../model/tremolo';
import type { Articulation, NoteEvent, Pitch, Score } from '../model/types';
import { VOICES } from '../model/voices';
import { soundingKey, type PlayPosition, type Timeline } from './timeline';

// --- What is due -------------------------------------------------------------------------------

/** One written note to strike. */
export interface DueNote {
  /** The MIDI key it sounds (a drum's General MIDI key on a percussion staff). A quarter-tone lies between two: 60.5. */
  midi: number;
  partId: string;
  eventId: string;
  /** Which note of the event it is (index in `pitches`). */
  index: number;
}

/** A moment at which one or more notes are struck. */
export interface Due {
  /** Seconds into the timeline. */
  time: number;
  /** When the longest of its notes ends, ties included. */
  end: number;
  measureIdx: number;
  tick: number;
  notes: DueNote[];
  /** Keys that may be heard around this moment without counting as wrong: grace notes, trills, slides. */
  free: Set<number>;
  /** Seconds the notes may come late because something is played first (grace notes, a rolled chord). */
  slack: number;
}

/** One time through one bar. */
interface Pass {
  measureIdx: number;
  /** (tick, time) in order. */
  points: [number, number][];
  end: number;
}

/** The timeline's bars in playing order. A bar starts again when the bar changes or its ticks go back. */
function passesOf(timeline: Pick<Timeline, 'positions' | 'total'>): Pass[] {
  const out: Pass[] = [];
  let last: PlayPosition | null = null;
  for (const p of timeline.positions) {
    if (!last || last.measureIdx !== p.measureIdx || p.tick <= last.tick) {
      if (out.length) out[out.length - 1].end = p.time;
      out.push({ measureIdx: p.measureIdx, points: [[p.tick, p.time]], end: timeline.total });
    } else out[out.length - 1].points.push([p.tick, p.time]);
    last = p;
  }
  return out;
}

/** The time of a tick of a pass, between the ticks the timeline has where it is not one of them. */
function timeIn(pass: Pass, tick: number, capacity: number): number {
  let before = pass.points[0];
  for (const p of pass.points) {
    if (p[0] === tick) return p[1];
    if (p[0] > tick) return before[1] + ((p[1] - before[1]) * (tick - before[0])) / Math.max(1, p[0] - before[0]);
    before = p;
  }
  return capacity <= before[0] ? pass.end : before[1] + ((pass.end - before[1]) * Math.min(1, (tick - before[0]) / (capacity - before[0])));
}

/** Seconds a crushed grace note, or each note of an ornament, may push its main note back. */
const GRACE_SLACK = 0.12;
const ORNAMENT_SLACK = 0.3;
const ORNAMENTS: readonly Articulation[] = ['trill', 'mordent', 'invmordent', 'turn', 'invturn'];
const SLIDES: readonly Articulation[] = ['scoop', 'plop', 'fall', 'doit'];

/** The moments of `partIds` (the staves practised) in a timeline, in playing order. */
export function duesOf(written: Score, partIds: string[], timeline: Pick<Timeline, 'positions' | 'total'>): Due[] {
  // As playback: no cue notes, no ossias.
  const score = soundingScore(written);
  return readingBars(score, () => {
    const passes = passesOf(timeline);
    const dues = new Map<string, Due>();
    for (const part of score.parts) {
      if (!partIds.includes(part.id)) continue;
      const kit = drumKit(part.instrument);
      for (const voice of VOICES) {
        const trilled = new Set(trillSpans(part, voice).flatMap((t) => t.ids));
        /** Notes tied on, by key: the moment each was struck at. */
        let held = new Map<number, Due>();
        /** A glissando on its way to the next note: what it slides from. */
        let sliding: { due: Due; from: number[] } | null = null;
        passes.forEach((pass, k) => {
          const m = pass.measureIdx;
          const measure = part.measures[m];
          const events = measure && !measure.slash ? lane(measure, voice) : [];
          // A tie only carries on into the bar that really follows (not across a repeat or jump).
          if (!events.length || (k > 0 && passes[k - 1].measureIdx !== m - 1)) {
            held = new Map();
            sliding = null;
          }
          const cap = capacityAt(score, m);
          let tick = 0;
          events.forEach((ev, i) => {
            const at = tick;
            tick += eventTicks(ev, cap);
            // The second note of a two-note tremolo is played along with the first.
            const partner = tremoloPartner(events, i);
            if (partner >= 0 && tremoloStart(events, partner)) return;
            const paired = tremoloStart(events, i) ? events[i + 1] : null;
            const next = new Map<number, Due>();
            const start = timeIn(pass, at, cap);
            const end = timeIn(pass, paired ? tick + eventTicks(paired, cap) : tick, cap);
            const keyOf = (p: Pitch) => soundingKey(p, kit, ev);
            const struck: DueNote[] = [];
            ev.pitches.forEach((p, index) => {
              const midi = keyOf(p);
              const from = held.get(midi);
              if (from) from.end = Math.max(from.end, end);
              // A dead (muted) guitar note has no pitch to listen for.
              else if (!ev.gtr?.dead) struck.push({ midi, partId: part.id, eventId: ev.id, index });
            });
            if (sliding && ev.pitches.length) {
              const all = [...sliding.from, ...ev.pitches.map(keyOf)];
              for (let n = Math.min(...all); n <= Math.max(...all); n++) sliding.due.free.add(n);
            }
            sliding = null;
            let due: Due | undefined;
            if (struck.length) {
              const key = `${k}:${at}`;
              due = dues.get(key);
              if (!due) dues.set(key, (due = { time: start, end, measureIdx: m, tick: at, notes: [], free: new Set(), slack: 0 }));
              due.end = Math.max(due.end, end);
              due.notes.push(...struck);
              loosen(due, ev, end - start, trilled.has(ev.id), keyOf);
              if (paired) for (const p of paired.pitches) due.free.add(keyOf(p));
              if (ev.gliss) sliding = { due, from: ev.pitches.map(keyOf) };
            }
            if (ev.tie && !paired) {
              for (const p of ev.pitches) {
                const from = held.get(keyOf(p)) ?? due;
                if (from) next.set(keyOf(p), from);
              }
            }
            held = next;
          });
        });
      }
    }
    return [...dues.values()].sort((a, b) => a.time - b.time);
  });
}

/** Let through what a note's grace notes, ornaments and slides bring with them. */
function loosen(due: Due, ev: NoteEvent, length: number, trilled: boolean, keyOf: (p: Pitch) => number): void {
  const marks = ev.artics ?? [];
  const near = (reach: number) => {
    for (const p of ev.pitches) for (let d = -reach; d <= reach; d++) due.free.add(keyOf(p) + d);
  };
  const graces = (ev.graces ?? []).filter((g) => g.pitches.length);
  if (graces.length) {
    for (const g of graces) for (const p of g.pitches) due.free.add(keyOf(p));
    // An appoggiatura takes half its note or more; crushed grace notes only a moment.
    due.slack = Math.max(due.slack, graces.length === 1 && !graces[0].slash ? (length * 2) / 3 : graces.length * GRACE_SLACK);
  }
  if (trilled || marks.some((a) => ORNAMENTS.includes(a))) {
    near(2);
    due.slack = Math.max(due.slack, ORNAMENT_SLACK);
  }
  if (marks.some((a) => SLIDES.includes(a)) || ev.gtr?.bend || ev.gtr?.slideIn || ev.gtr?.slideOut || ev.gtr?.slide) {
    near(5);
    due.slack = Math.max(due.slack, GRACE_SLACK);
  }
  if (ev.arpeggio) due.slack = Math.max(due.slack, ORNAMENT_SLACK);
  // A tremolo strikes its note over and over.
  if (ev.tremolo || ev.tremolo2) near(0);
}

// --- What is counted ---------------------------------------------------------------------------

export interface HearOptions {
  /** One line is heard (a microphone): a chord counts once, and any of its notes will do. */
  oneLine: boolean;
  /** The right note in another octave counts. */
  anyOctave: boolean;
}

/** One thing to get right. */
export interface Unit {
  /** Index of its moment. */
  due: number;
  /** Any of these keys is right. */
  accept: number[];
  notes: DueNote[];
}

export type Status = 'right' | 'wrong' | 'missed';

export interface UnitMark {
  status: Status;
  /** Right, but this far off the beat. */
  timing?: 'early' | 'late';
  /** The key played instead, when it was wrong. */
  heard?: number;
}

/** The units of each moment, in order. Two staves or voices striking one key together count once. */
export function unitsOf(dues: Due[], opts: Pick<HearOptions, 'oneLine'>): Unit[] {
  return dues.flatMap((d, due): Unit[] => {
    if (opts.oneLine) return [{ due, accept: [...new Set(d.notes.map((n) => n.midi))], notes: d.notes }];
    const byKey = new Map<number, Unit>();
    for (const n of d.notes) {
      const u = byKey.get(n.midi);
      if (u) u.notes.push(n);
      else byKey.set(n.midi, { due, accept: [n.midi], notes: [n] });
    }
    return [...byKey.values()];
  });
}

/** Semitones between two keys, leaving octaves aside where any octave counts. */
const apart = (a: number, b: number, anyOctave: boolean) => {
  const d = Math.abs(a - b);
  return anyOctave ? Math.min(d % 12, 12 - (d % 12)) : d;
};
/** What is heard comes in whole semitones, so a written quarter-tone is right as either of its neighbours. */
const SAME = 0.51;
const samePitch = (a: number, b: number, anyOctave: boolean) => apart(a, b, anyOctave) <= SAME;
const fits = (accept: Iterable<number>, note: number, anyOctave: boolean) => {
  for (const a of accept) if (samePitch(a, note, anyOctave)) return true;
  return false;
};

// --- Wait for me -------------------------------------------------------------------------------

/** A chord's notes need not land together: each counts while held, or for this long after it was struck. */
export const CHORD_REACH = 2;
/** A note of the next chord played this soon before the last note of this one belongs to the next. */
const CARRY = 0.2;
/** From a microphone: a sound this short before the right note is the way into it, not a wrong note... */
const SCOOP = 0.15;
/** ...and the same pitch starting again this soon is one note heard twice. */
const BOUNCE = 0.12;

export type WaitAnswer = 'next' | 'part' | 'wrong' | 'free' | 'done';

/** Follows the player note by note: `index` is the moment waited at. Times are in seconds, on any clock. */
export class WaitFollower {
  readonly units: Unit[];
  readonly marks: (UnitMark | null)[];
  index = 0;
  private first: number[] = [];
  private got = new Map<number, { note: number; time: number }>();
  private held = new Set<number>();
  private strays: { note: number; time: number }[] = [];
  private last: { note: number; time: number } | null = null;

  constructor(
    readonly dues: Due[],
    private readonly opts: HearOptions,
  ) {
    this.units = unitsOf(dues, opts);
    this.marks = this.units.map(() => null);
    for (let i = this.units.length - 1; i >= 0; i--) this.first[this.units[i].due] = i;
    this.first[dues.length] = this.units.length;
  }

  get done(): boolean {
    return this.index >= this.dues.length;
  }

  /** The units of the moment waited at that are still to be played. */
  waitingFor(): Unit[] {
    return this.unitsAt(this.index).filter((i) => !this.got.has(i)).map((i) => this.units[i]);
  }

  private unitsAt(due: number): number[] {
    if (due >= this.dues.length) return [];
    const out: number[] = [];
    for (let i = this.first[due]; i < this.first[due + 1]; i++) out.push(i);
    return out;
  }

  /** A note starts. */
  hit(note: number, time: number): WaitAnswer {
    if (this.done) return 'done';
    this.held.add(note);
    const { oneLine, anyOctave } = this.opts;
    if (oneLine && this.last?.note === note && time - this.last.time < BOUNCE) return 'free';
    this.last = { note, time };
    const here = this.unitsAt(this.index);
    const ok = here.filter((i) => fits(this.units[i].accept, note, anyOctave));
    if (!ok.length) {
      // The tail of the note before (a trill, a turn) may still be coming.
      const loose = [this.dues[this.index], this.dues[this.index - 1]];
      if (loose.some((d) => d && fits(d.free, note, anyOctave))) return 'free';
      this.strays.push({ note, time });
      return 'wrong';
    }
    // Beside a quarter-tone a key can fit two notes of the chord: it is the nearer one's.
    const off = (i: number) => Math.min(...this.units[i].accept.map((a) => apart(a, note, anyOctave)));
    ok.sort((a, b) => off(a) - off(b));
    const unit = ok.find((i) => !this.got.has(i)) ?? ok[0];
    this.got.set(unit, { note, time });
    // Notes let go long ago no longer belong to the chord.
    for (const [i, g] of this.got) if (!this.held.has(g.note) && time - g.time > CHORD_REACH) this.got.delete(i);
    if (this.got.size < here.length) return 'part';
    this.advance(time);
    return this.done ? 'done' : 'next';
  }

  /** A note ends. */
  release(note: number): void {
    this.held.delete(note);
  }

  /** Leave this moment as it is and go on: what was not played counts as missed. */
  skip(): void {
    if (this.done) return;
    for (const i of this.unitsAt(this.index)) this.marks[i] = { status: this.got.has(i) ? 'right' : 'missed' };
    this.go();
    this.strays = [];
  }

  private advance(time: number): void {
    const { oneLine, anyOctave } = this.opts;
    const after = this.unitsAt(this.index + 1);
    const carried = this.strays.filter((s) => time - s.time <= CARRY && after.some((i) => fits(this.units[i].accept, s.note, anyOctave)));
    const wrong = this.strays.filter((s) => !carried.includes(s) && !(oneLine && time - s.time <= SCOOP));
    const here = this.unitsAt(this.index);
    for (const i of here) this.marks[i] = { status: 'right' };
    // Each wrong key counts against the note nearest to it, once.
    for (const s of wrong) {
      let best = -1;
      let distance = Infinity;
      for (const i of here) {
        if (this.marks[i]!.status === 'wrong') continue;
        const d = Math.min(...this.units[i].accept.map((a) => Math.abs(a - s.note)));
        if (d < distance) [best, distance] = [i, d];
      }
      if (best >= 0) this.marks[best] = { status: 'wrong', heard: s.note };
    }
    this.go();
    this.strays = [];
    for (const s of carried) {
      const unit = after.find((i) => !this.got.has(i) && fits(this.units[i].accept, s.note, anyOctave));
      if (unit !== undefined && after.length > 1) this.got.set(unit, s);
    }
  }

  private go(): void {
    this.index++;
    this.got = new Map();
  }
}

// --- In time -----------------------------------------------------------------------------------

/** How far from its beat a note may be and still be that note: most of the way to its neighbours, within these. */
export const NEAR_MIN = 0.15;
export const NEAR_MAX = 0.4;
/** Further from the beat than this is early or late: from a keyboard, and from a microphone, whose onsets are less sharp. */
export const TOLERANCE = 0.09;
export const MIC_TOLERANCE = 0.12;
/**
 * Seconds a note from the microphone is taken to have started before it is heard to: about 20 ms on
 * the way in (the sound card and the browser), and the detector's own reaction, a few more. What a
 * device adds beyond this (Bluetooth headphones add far more) is found from the playing: see bias().
 */
export const MIC_ALLOWANCE = 0.03;
/** The most steady lateness put down to the device, and the notes needed to tell. */
export const MAX_BIAS = 0.2;
const BIAS_NOTES = 5;
/** Pairings are left open this long after a note's time is up, in case a late one fits better. */
const SETTLE = 0.6;

export interface JudgeOptions extends HearOptions {
  /** Seconds taken off the time of every note heard. */
  latency?: number;
}

interface Slot {
  unit: number;
  time: number;
  early: number;
  late: number;
  /** Index of the hit matched, or -1. */
  hit: number;
}

interface Hit {
  note: number;
  time: number;
  /** A grace note, a trill and the like: nothing to count. */
  free: boolean;
  slot: Slot | null;
}

/** Notes that can be mistaken for each other, lined up in order: one per key, or a single one for one line. */
interface Lane {
  slots: Slot[];
  hits: number[];
  fromSlot: number;
  fromHit: number;
}

const MISS = 1;
const EXTRA = 0.02;

/** Judges notes against the clock. Times are seconds into the timeline the dues came from. */
export class TimedJudge {
  readonly units: Unit[];
  private slots: Slot[];
  private lanes = new Map<number, Lane>();
  /** Keys either side of a written quarter-tone share a lane: each points to the one below. */
  private joined = new Map<number, number>();
  private hits: Hit[] = [];
  private tolerance: number;

  constructor(
    readonly dues: Due[],
    private readonly opts: JudgeOptions,
  ) {
    this.units = unitsOf(dues, opts);
    this.tolerance = opts.oneLine ? MIC_TOLERANCE : TOLERANCE;
    this.slots = this.units.map((u, unit) => {
      const d = dues[u.due];
      const gap = Math.min(d.time - (dues[u.due - 1]?.time ?? -Infinity), (dues[u.due + 1]?.time ?? Infinity) - d.time);
      const near = Math.max(NEAR_MIN, Math.min(NEAR_MAX, gap * 0.6));
      return { unit, time: d.time, early: near, late: near + d.slack, hit: -1 };
    });
    if (!opts.oneLine) {
      for (const u of this.units) {
        const [below, above] = [Math.floor(u.accept[0]), Math.ceil(u.accept[0])].map((n) => this.laneKey(n));
        if (below !== above) this.joined.set(above, below);
      }
    }
    for (const s of this.slots) {
      const key = this.laneKey(this.units[s.unit].accept[0]);
      const l = this.lanes.get(key);
      if (l) l.slots.push(s);
      else this.lanes.set(key, { slots: [s], hits: [], fromSlot: 0, fromHit: 0 });
    }
  }

  private laneKey(note: number): number {
    if (this.opts.oneLine) return 0;
    const whole = Math.floor(note);
    let key = this.opts.anyOctave ? ((whole % 12) + 12) % 12 : whole;
    for (let to = this.joined.get(key); to !== undefined; to = this.joined.get(key)) key = to;
    return key;
  }

  /** A note starts, at `time` seconds as heard. */
  hit(note: number, time: number): void {
    const l = this.lanes.get(this.laneKey(note));
    const at = time - (this.opts.latency ?? 0);
    this.hits.push({ note, time: at, free: this.isFree(note, at), slot: null });
    if (!l) return;
    l.hits.push(this.hits.length - 1);
    this.align(l, time);
  }

  /** Notes heard so far. */
  get heard(): number {
    return this.hits.length;
  }

  /**
   * A steady delay found from the playing, seconds. A microphone, and above all wireless headphones,
   * make every note look late by the same amount; the middle offset of the notes matched so far is
   * taken as that amount (never more than MAX_BIAS, and never earliness). A keyboard's notes carry
   * their own times, so there it is 0 and dragging counts as late.
   */
  bias(): number {
    if (!this.opts.oneLine) return 0;
    const offsets = this.slots.filter((s) => s.hit >= 0 && s.late === s.early).map((s) => this.hits[s.hit].time - s.time);
    if (offsets.length < BIAS_NOTES) return 0;
    offsets.sort((a, b) => a - b);
    return Math.max(0, Math.min(MAX_BIAS, offsets[offsets.length >> 1]));
  }

  /** Line the open notes of a lane up with what was played: the cheapest pairing that keeps their order. */
  private align(l: Lane, now: number): void {
    const bias = this.bias();
    const slots: Slot[] = [];
    for (let i = l.fromSlot; i < l.slots.length && l.slots[i].time - l.slots[i].early <= now; i++) slots.push(l.slots[i]);
    const hits = l.hits.slice(l.fromHit);
    for (const s of slots) {
      if (s.hit >= 0) this.hits[s.hit].slot = null;
      s.hit = -1;
    }
    const n = slots.length;
    const w = hits.length;
    const at = (i: number, j: number) => i * (w + 1) + j;
    const cost = new Float64Array((n + 1) * (w + 1));
    const paired = new Uint8Array((n + 1) * (w + 1));
    for (let i = 0; i <= n; i++) {
      for (let j = 0; j <= w; j++) {
        if (!i && !j) continue;
        let best = Infinity;
        if (i) best = cost[at(i - 1, j)] + MISS;
        if (j) best = Math.min(best, cost[at(i, j - 1)] + EXTRA);
        if (i && j) {
          const s = slots[i - 1];
          const h = this.hits[hits[j - 1]];
          const off = h.time - bias - s.time;
          const share = off < 0 ? -off / s.early : off / s.late;
          if (share <= 1 && fits(this.units[s.unit].accept, h.note, this.opts.anyOctave)) {
            const c = cost[at(i - 1, j - 1)] + share * 0.98;
            if (c <= best) {
              best = c;
              paired[at(i, j)] = 1;
            }
          }
        }
        cost[at(i, j)] = best;
      }
    }
    for (let i = n, j = w; i > 0 || j > 0; ) {
      if (paired[at(i, j)]) {
        slots[i - 1].hit = hits[j - 1];
        this.hits[hits[j - 1]].slot = slots[i - 1];
        i--;
        j--;
      } else if (i && cost[at(i, j)] === cost[at(i - 1, j)] + MISS) i--;
      else j--;
    }
    // Close what can no longer change.
    while (l.fromSlot < l.slots.length) {
      const s = l.slots[l.fromSlot];
      if (s.time + s.late + bias + SETTLE >= now) break;
      l.fromSlot++;
      if (s.hit >= 0) l.fromHit = l.hits.indexOf(s.hit, l.fromHit) + 1;
      else while (l.fromHit < l.hits.length && this.hits[l.hits[l.fromHit]].time < s.time) l.fromHit++;
    }
  }

  /**
   * What each unit came to by `now` (seconds into the timeline): null for one still to come, or
   * whose time is not up yet. Infinity judges everything.
   */
  marks(now: number): (UnitMark | null)[] {
    const bias = this.bias();
    // Something else played near a note that never came: wrong rather than missed.
    const instead = new Map<number, number>();
    let from = 0;
    for (const h of this.hits) {
      if (h.slot || h.free) continue;
      const time = h.time - bias;
      while (from < this.slots.length && this.slots[from].time + this.slots[from].late < time) from++;
      let best = -1;
      let distance = Infinity;
      for (let i = from; i < this.slots.length && this.slots[i].time - this.slots[i].early <= time; i++) {
        const s = this.slots[i];
        const d = Math.abs(time - s.time);
        if (s.hit < 0 && !instead.has(i) && time <= s.time + s.late && d < distance) [best, distance] = [i, d];
      }
      if (best >= 0) instead.set(best, h.note);
    }
    return this.slots.map((s, i): UnitMark | null => {
      if (s.hit >= 0) {
        const off = this.hits[s.hit].time - bias - s.time;
        if (off < -Math.min(this.tolerance, s.early * 0.75)) return { status: 'right', timing: 'early' };
        if (off > Math.min(this.tolerance, s.early * 0.75) + s.late - s.early) return { status: 'right', timing: 'late' };
        return { status: 'right' };
      }
      // A note from the microphone is known a moment after it starts.
      if (s.time + s.late + bias + (this.opts.oneLine ? 0.12 : 0) >= now) return null;
      const heard = instead.get(i);
      return heard === undefined ? { status: 'missed' } : { status: 'wrong', heard };
    });
  }

  private isFree(note: number, time: number): boolean {
    for (const d of this.dues) {
      if (d.time - NEAR_MAX > time) break;
      if (d.free.size && time <= d.end + NEAR_MIN && fits(d.free, note, this.opts.anyOctave)) return true;
    }
    return false;
  }
}

// --- Marks in the score, and the summary ---------------------------------------------------------

export type MarkKind = 'right' | 'early' | 'late' | 'wrong' | 'missed';
/** Which mark a note carries when several things happened to it (a chord, or a bar played twice). */
const WORSE: MarkKind[] = ['right', 'early', 'late', 'wrong', 'missed'];

export const eventKey = (partId: string, eventId: string) => `${partId}:${eventId}`;

/**
 * One mark for each written note or chord. A bar played more than once shows the time just played
 * (`latest`, while playing) or else its worst, which is the one to look at.
 */
export function eventMarks(units: Unit[], marks: (UnitMark | null)[], latest: boolean): Map<string, MarkKind> {
  const out = new Map<string, { kind: MarkKind; due: number }>();
  units.forEach((u, i) => {
    const mark = marks[i];
    if (!mark) return;
    const kind: MarkKind = mark.status === 'right' ? (mark.timing ?? 'right') : mark.status;
    for (const n of u.notes) {
      const key = eventKey(n.partId, n.eventId);
      const had = out.get(key);
      if (!had || (latest && had.due !== u.due) || WORSE.indexOf(kind) > WORSE.indexOf(had.kind)) out.set(key, { kind, due: u.due });
    }
  });
  return new Map([...out].map(([key, m]) => [key, m.kind]));
}

/** Neighbouring bars to practise again, 0-based and inclusive. */
export interface Spot {
  from: number;
  to: number;
}

export interface BarCount {
  measureIdx: number;
  right: number;
  early: number;
  late: number;
  wrong: number;
  missed: number;
}

export interface Summary {
  /** Notes with the right pitch, early and late ones among them, out of all that were judged. */
  right: number;
  total: number;
  early: number;
  late: number;
  wrong: number;
  missed: number;
  /** Bars where something went wrong, in score order. */
  bars: BarCount[];
  /** The few bars most worth another look, in score order, neighbours joined. */
  weak: Spot[];
}

/** At most this many bars are picked out: a short list is one that gets practised. */
export const WEAK_BARS = 3;

export function summarise(dues: Due[], units: Unit[], marks: (UnitMark | null)[]): Summary {
  const bars = new Map<number, BarCount>();
  const sum: Summary = { right: 0, total: 0, early: 0, late: 0, wrong: 0, missed: 0, bars: [], weak: [] };
  units.forEach((u, i) => {
    const mark = marks[i];
    if (!mark) return;
    const { measureIdx } = dues[u.due];
    let bar = bars.get(measureIdx);
    if (!bar) bars.set(measureIdx, (bar = { measureIdx, right: 0, early: 0, late: 0, wrong: 0, missed: 0 }));
    sum.total++;
    sum[mark.status]++;
    bar[mark.status]++;
    if (mark.timing) {
      sum[mark.timing]++;
      bar[mark.timing]++;
    }
  });
  sum.bars = [...bars.values()].filter((b) => b.wrong + b.missed + b.early + b.late > 0).sort((a, b) => a.measureIdx - b.measureIdx);
  // A wrong or missing note counts for two that were only early or late; one shaky note is no weak bar.
  const weight = (b: BarCount) => b.wrong + b.missed + (b.early + b.late) / 2;
  const weak = sum.bars
    .filter((b) => weight(b) >= 1)
    .sort((a, b) => weight(b) - weight(a) || a.measureIdx - b.measureIdx)
    .slice(0, WEAK_BARS)
    .map((b) => b.measureIdx)
    .sort((a, b) => a - b);
  for (const m of weak) {
    const last = sum.weak[sum.weak.length - 1];
    if (last && last.to === m - 1) last.to = m;
    else sum.weak.push({ from: m, to: m });
  }
  return sum;
}

/** "5", "5 and 9", "5–6, 9 and 12", with `name` numbering the bars as printed. */
export function spotList(spots: Spot[], name: (measureIdx: number) => number): string {
  const each = spots.map((s) => (s.from === s.to ? `${name(s.from)}` : `${name(s.from)}–${name(s.to)}`));
  return each.length < 2 ? (each[0] ?? '') : `${each.slice(0, -1).join(', ')} and ${each[each.length - 1]}`;
}
