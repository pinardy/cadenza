/**
 * Making bar repeat signs, and keeping them right through other edits. What a sign is and plays, and
 * taking signs off or writing them out (which edit.ts needs), are in barRepeats.ts.
 */
import { canRepeat, clearBarRepeats, flagged, isRepeatBar, playedPart, signAt, sourceBar, wholeSigns, written } from './barRepeats';
import { eventTicks, GRID } from './durations';
import { applyMoment, hasMoment, rebuild, restSegs, type MomentMarks, type Seg } from './edit';
import { momentOffsets } from './offsets';
import { barCapacities, barTimeAt, capacityAt, fork, measureRest, ownPart } from './score';
import type { BarRepeat, Measure, NoteEvent, Part, Score } from './types';
import { voicesOf } from './voices';

type Span = BarRepeat['span'];

/** What a sign keeps from a bar it is put over: its marks that are not part of the music repeated. */
function keptMarks(ev: NoteEvent): MomentMarks & Pick<NoteEvent, 'offsets'> {
  const { chordSymbol, tempoText, exprText, pizz, roman } = ev;
  const marks: MomentMarks = { chordSymbol, tempoText, exprText, pizz, roman };
  const offsets = hasMoment(marks) ? momentOffsets(ev) : undefined;
  return { ...marks, ...(offsets ? { offsets } : {}) };
}

/**
 * A bar of a sign in place of `measure`: rests, cut where a chord symbol or another mark of the bar
 * needs its place. `chords`, when given, are the bar's chord symbols, over the ones on its notes.
 */
function signBar(score: Score, m: number, measure: Measure, repeat: BarRepeat, chords?: BarChord[]): Measure {
  const cap = capacityAt(score, m);
  const time = barTimeAt(score, m);
  const at = new Map<number, ReturnType<typeof keptMarks>[]>();
  for (const { events } of voicesOf(measure)) {
    let tick = 0;
    for (const ev of events) {
      const marks = keptMarks(ev);
      if (chords) delete marks.chordSymbol;
      const place = Math.floor(tick / GRID) * GRID;
      if (hasMoment(marks)) at.set(place, [...(at.get(place) ?? []), marks]);
      tick += eventTicks(ev, cap);
    }
  }
  for (const { tick, text } of chords ?? []) {
    const place = Math.max(0, Math.min(cap - GRID, Math.floor(tick / GRID) * GRID));
    at.set(place, [...(at.get(place) ?? []), { chordSymbol: text }]);
  }
  const out: Measure = { events: [measureRest()], barRepeat: { ...repeat } };
  const ticks = [...new Set([0, ...at.keys()])].sort((a, b) => a - b);
  if (ticks.length > 1) {
    const segs = ticks.flatMap((t, i): Seg[] => restSegs(t, (ticks[i + 1] ?? cap) - t, time));
    for (const [t, marks] of at) for (const mk of marks.reverse()) mark(segs.find((s) => s.start === t)?.ev, mk);
    out.events = rebuild(segs, time);
  } else for (const mk of (at.get(0) ?? []).reverse()) mark(out.events[0], mk);
  keepBar(out, measure);
  return out;
}

function mark(ev: NoteEvent | undefined, marks: ReturnType<typeof keptMarks>): void {
  if (!ev) return;
  applyMoment(ev, marks);
  if (marks.offsets) ev.offsets = { ...ev.offsets, ...marks.offsets };
}

/** A chord symbol of a bar read from a file. */
export interface BarChord {
  tick: number;
  text: string;
}

/** What belongs to the bar and not to its notes. */
function keepBar(to: Measure, from: Measure): void {
  if (from.clef) to.clef = from.clef;
  if (from.ossia) to.ossia = true;
  if (from.pencil) to.pencil = from.pencil;
}

/** A bar of a sign with other chord symbols over it (its first rest keeps its id, so the cursor stays there). */
export function chordsOverSign(score: Score, m: number, measure: Measure, chords: BarChord[]): Measure {
  const out = signBar(score, m, measure, measure.barRepeat as BarRepeat, chords);
  out.events[0].id = measure.events[0].id;
  return out;
}

/** Put a bar of a sign in place of bar `m` in a staff's list of measures. A clef change in the middle of the bar stays in force after it. */
function putSignBar(score: Score, measures: Measure[], m: number, repeat: BarRepeat, chords?: BarChord[]): void {
  const old = measures[m];
  const change = old.clefChanges?.[old.clefChanges.length - 1];
  measures[m] = signBar(score, m, old, repeat, chords);
  const next = measures[m + 1];
  if (change && next && !next.clef) measures[m + 1] = { ...next, clef: change.clef };
}

/** Why a sign could not go on a bar: nothing before it, bars of another length before it, or too few bars after it. */
export type RepeatProblem = 'first' | 'time' | 'room';

export interface BarRepeatResult {
  score: Score;
  /** Bars that got a sign, and bars that lost one (over all the staves). */
  made: number;
  removed: number;
}

/** The first bar of each sign of `span` bars that fits in bars `from` to `to`. A passage shorter than the sign takes the bars after it too. */
function places(score: Score, from: number, to: number, span: Span): number[] {
  const out: number[] = [];
  const end = Math.max(to, from + span - 1);
  for (let m = from; m + span - 1 <= end; ) {
    if (canRepeat(score, m, span)) {
      out.push(m);
      m += span;
    } else m += 1;
  }
  return out;
}

function problem(score: Score, from: number, to: number, span: Span): RepeatProblem {
  if (Math.max(to, from + span - 1) >= score.bars.length) return 'room';
  const caps = barCapacities(score);
  const start = Math.max(to - span + 1, from);
  if (start - span < 0) return 'first';
  for (let m = start - span + 1; m <= start; m++) if (score.bars[m].movement) return 'first';
  for (let i = 0; i < span; i++) if (caps[start + i] !== caps[start + i - span]) return 'time';
  return 'room';
}

/**
 * The repeat sign command: bars `from` to `to` of the given staves become signs of `span` bars, one
 * after the other. Bars that cannot repeat what is before them (the first bar) are passed over. When
 * every bar that can be such a sign is one already, the signs go and leave empty bars.
 */
export function setBarRepeat(src: Score, partIds: string[], from: number, to: number, span: Span): BarRepeatResult | { problem: RepeatProblem } {
  const chosen = src.parts.flatMap((part, partIdx) => {
    if (!partIds.includes(part.id)) return [];
    const [a, b] = wholeSigns(part, from, to);
    return [{ part, partIdx, a, b, at: places(src, a, b, span) }];
  });
  if (!chosen.some((c) => c.at.length)) return { problem: problem(src, from, to, span) };
  const on = chosen.every(({ part, at }) => at.every((m) => signAt(part, m)?.span === span && signAt(part, m)?.first === m));
  if (on) return { ...clearBarRepeats(src, partIds, from, to), made: 0 };
  const score = fork(src);
  let made = 0;
  for (const { partIdx, at } of chosen) {
    const measures = ownPart(score, partIdx).measures;
    for (const first of at) {
      for (let i = 0; i < span; i++) {
        putSignBar(score, measures, first + i, { span, at: i });
        made += 1;
      }
    }
  }
  return { score, made, removed: 0 };
}

// --- Keeping signs right through other edits -----------------------------------------------------

/** The music of a bar, whatever its ids: to tell whether a sign would still repeat the same notes. */
function music(m: Measure): string {
  return JSON.stringify([m.slash, voicesOf(m)], (k, v) => (k === 'id' || k === 'offsets' ? undefined : v));
}

/**
 * After an edit: signs never quietly turn into something else. Notes written into a sign make it a
 * normal bar; a sign that lost one of its bars, or the bars it repeats (bars deleted, or put in
 * between; a movement starting there), becomes the notes it played. Changing the notes of the bar a
 * sign repeats does change the sign: that is what it is for.
 */
export function settleBarRepeats(before: Score, after: Score): Score {
  if (before === after || !after.parts.some(flagged)) return after;
  const moved = before.bars.length !== after.bars.length;
  let score = after;
  after.parts.forEach((part, pi) => {
    if (!flagged(part)) return;
    const old = before.parts.find((p) => p.id === part.id);
    // Performance: a staff the edit left alone, with its bars, needs no look.
    if (old === part && before.bars === after.bars) return;
    let oldPlayed: Part | null = null;
    const places = new Map<string, number>();
    old?.measures.forEach((m, i) => places.set(m.events[0].id, i));
    const work = { measures: [...part.measures] };
    let changed = false;
    const put = (m: number, measure: Measure) => {
      work.measures[m] = measure;
      changed = true;
    };
    /** Bar `m` as the notes it played before the edit; a plain empty bar when it played none. */
    const writeOut = (m: number) => {
      const measure = work.measures[m];
      const was = places.get(measure.events[0].id);
      if (old && was !== undefined && sourceBar(before, old, was) !== null && capacityAt(before, was) === capacityAt(after, m)) {
        oldPlayed ??= playedPart(before, old);
        put(m, written(oldPlayed.measures[was], measure, capacityAt(after, m)));
      } else {
        const plain = { ...measure };
        delete plain.barRepeat;
        put(m, plain);
      }
    };
    for (let m = 0; m < work.measures.length; m++) {
      const measure = work.measures[m];
      if (!measure.barRepeat) continue;
      if (!isRepeatBar(measure)) {
        const plain = { ...measure };
        delete plain.barRepeat;
        put(m, plain);
        continue;
      }
      const sign = signAt(work, m);
      if (!sign) {
        writeOut(m);
        continue;
      }
      const { first, span } = sign;
      const was = places.get(work.measures[first].events[0].id);
      const oldSource = old && was !== undefined ? sourceBar(before, old, was) : null;
      let keep = true;
      if (!canRepeat(after, first, span)) keep = oldSource === null;
      else if (moved && old && was !== undefined && oldSource !== null) {
        keep = Array.from({ length: span }, (_, i) => i).every((i) => {
          const now = sourceBar(after, work, first + i);
          const then = sourceBar(before, old, was + i);
          return now !== null && then !== null && music(work.measures[now]) === music(old.measures[then]);
        });
      }
      if (!keep) for (let i = 0; i < span; i++) writeOut(first + i);
      m = first + span - 1;
    }
    if (!changed) return;
    if (score === after) score = fork(after);
    ownPart(score, pi).measures = work.measures;
  });
  return score;
}

// --- MusicXML import -----------------------------------------------------------------------------

/**
 * A score just read from a file, changed in place: its repeat signs are flags on bars that hold the
 * notes as well (as MusicXML writes them). The notes go where the sign can be read here, and the
 * flag where it cannot. `chords` are the chord symbols of those bars, which may fall between notes.
 */
export function settleReadRepeats(score: Score, chords: (measure: Measure) => BarChord[] | undefined): void {
  for (const { measures } of score.parts) {
    for (let m = 0; m < measures.length; m++) {
      const { barRepeat } = measures[m];
      if (!barRepeat) continue;
      const { span } = barRepeat;
      const whole = Array.from({ length: span }, (_, i) => measures[m + i]?.barRepeat).every((r, i) => r?.span === span && r.at === i);
      if (whole && canRepeat(score, m, span)) {
        for (let i = 0; i < span; i++) putSignBar(score, measures, m + i, { span, at: i }, chords(measures[m + i]));
        m += span - 1;
      } else delete measures[m].barRepeat;
    }
  }
}
