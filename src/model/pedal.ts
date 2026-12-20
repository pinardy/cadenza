/**
 * Pedalling: sustain pedal marks under the staff. Each mark sits on a note or rest and acts at the
 * start of it: 'down' presses the pedal (Ped.), 'up' lets it go (*), 'change' lets it go and
 * presses it again straight away. On a piano the marks usually go on the left-hand staff; the
 * pedal holds the notes of every staff of the instrument.
 */
import type { EditResult } from './edit';
import { eventTicks } from './durations';
import { capacityAt, clone, lane, locate, fork, ownMeasure } from './score';
import type { NoteEvent, PedalMark, Score, Selection } from './types';

/** The pedal key's cycle: none, Ped., *, * Ped. (change), none. */
export function nextPedal(p: PedalMark | undefined): PedalMark | undefined {
  return p === undefined ? 'down' : p === 'down' ? 'up' : p === 'up' ? 'change' : undefined;
}

/** Step the selected note's (or rest's) pedal mark through the cycle. */
export function cyclePedal(src: Score, sel: Selection): EditResult | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  const score = fork(src);
  const ev = lane(ownMeasure(score, loc.partIdx, loc.measureIdx), loc.voice)[loc.eventIdx];
  const next = nextPedal(ev.pedal);
  if (next) ev.pedal = next;
  else delete ev.pedal;
  return { score, selection: sel };
}

/** The voice-1 event of a staff that starts at or covers `tick` of a bar, with its start. */
function eventAt(score: Score, partIdx: number, m: number, tick: number): { ev: NoteEvent; start: number } | null {
  const measure = score.parts[partIdx]?.measures[m];
  if (!measure) return null;
  const cap = capacityAt(score, m);
  let pos = 0;
  for (const ev of measure.events) {
    const len = eventTicks(ev, cap);
    if (tick < pos + len) return { ev, start: pos };
    pos += len;
  }
  return null;
}

/**
 * Pedal over a passage of one staff: pressed at its start, let go where it ends (at the event
 * after the passage; held to the end when the passage reaches the end of the score). When the
 * passage already starts with Ped., the marks are taken off instead.
 */
export function pedalOverRange(src: Score, partIdx: number, fromBar: number, fromTick: number, toBar: number, toTick: number): Score | null {
  const score = clone(src);
  const first = eventAt(score, partIdx, fromBar, fromTick);
  if (!first) return null;
  let endBar = toBar;
  let endTick = toTick;
  if (endTick >= capacityAt(score, endBar)) {
    endBar += 1;
    endTick = 0;
  }
  const last = endBar < score.bars.length ? eventAt(score, partIdx, endBar, endTick) : null;
  if (first.ev.pedal === 'down' && (!last || last.ev.pedal === 'up' || last.ev.pedal === 'change')) {
    delete first.ev.pedal;
    if (last?.ev.pedal === 'up') delete last.ev.pedal;
    else if (last?.ev.pedal === 'change') last.ev.pedal = 'down';
    return score;
  }
  first.ev.pedal = first.ev.pedal === 'up' ? 'change' : 'down';
  if (last && last.ev !== first.ev) last.ev.pedal = last.ev.pedal === 'down' ? 'change' : 'up';
  return score;
}

/** A sustain pedal mark at a moment of the piece, in some running count of time. */
export interface PedalPoint {
  at: number;
  mark: PedalMark;
}

/**
 * Stretches of time the pedal is down, from marks in any order: each press lasts until the next
 * release (or change); a press never released lasts until `end`.
 */
export function pedalSpans(points: PedalPoint[], end: number): [number, number][] {
  const sorted = [...points].sort((a, b) => a.at - b.at);
  const spans: [number, number][] = [];
  let down: number | null = null;
  for (const p of sorted) {
    if ((p.mark === 'up' || p.mark === 'change') && down !== null) {
      if (p.at > down) spans.push([down, p.at]);
      down = null;
    }
    if (p.mark === 'down' || p.mark === 'change') down ??= p.at;
  }
  if (down !== null && end > down) spans.push([down, end]);
  return spans;
}

/**
 * Hold notes with the pedal: a note let go while the pedal is down keeps sounding until the pedal
 * comes up, but never past the next time the same key is played. `time`/`dur`/`midi` as in playback.
 */
export function sustainNotes<N extends { time: number; dur: number; midi: number }>(notes: N[], spans: [number, number][]): void {
  if (!spans.length) return;
  const byKey = new Map<number, N[]>();
  for (const n of notes) {
    const list = byKey.get(n.midi) ?? [];
    list.push(n);
    byKey.set(n.midi, list);
  }
  for (const list of byKey.values()) {
    list.sort((a, b) => a.time - b.time);
    list.forEach((n, i) => {
      const end = n.time + n.dur;
      // A key let go just as the pedal goes down (or changes) is not caught.
      const span = spans.find(([a, b]) => end > a + 1e-9 && end < b);
      if (!span) return;
      const next = list[i + 1]?.time ?? Infinity;
      const until = Math.min(span[1], next);
      if (until > end) n.dur = until - n.time;
    });
  }
}
