/**
 * Range (passage) selection: a rectangle of staves × time, as in Sibelius. It runs from a moment in
 * one bar to a moment in a later (or the same) bar, across one or more consecutive staves.
 *
 * The range is positional, so it stays meaningful when the notes inside it are rewritten (pasting
 * or deleting gives new event ids). Copy, cut, paste, delete, repeat and marks over a range live
 * here; they keep every bar exactly full like every other edit.
 */
import { GRID, barTicks, eventTicks } from './durations';
import { canRepeat, hasBarRepeats, playedRepeats, signAt } from './barRepeats';
import {
  applyMarks,
  applyMoment,
  hasMoment,
  momentOf,
  barItems,
  clearRange,
  collapseIfEmpty,
  ensureBars,
  marksOf,
  noteSegs,
  rebuild,
  restSegs,
  share,
  type NoteMarks,
  type Seg,
} from './edit';
import { diatonic, fromDiatonic, keyAlter, midi, samePitch, spellMidi, spellQuarter } from './pitch';
import { barCapacities, barNumber, capacityAt, clone, eventAtTick, keyAt, lane, locate, measureRest, timeAt, uid } from './score';
import type { Articulation, BarRepeat, Clef, Dots, DurationBase, Dynamic, HairpinKind, Measure, NoteEvent, Part, Pitch, Score, Selection, TimeSig, TupletRef, VoiceNo } from './types';
import { hasVoice, setVoiceEvents, VOICES, voiceEvents } from './voices';

export interface Range {
  fromBar: number;
  /** Start, in ticks from the start of `fromBar`. */
  fromTick: number;
  toBar: number;
  /** End (exclusive), in ticks from the start of `toBar`; up to the bar's length. */
  toTick: number;
  /** Consecutive staves, in score order. */
  partIds: string[];
  /** Only this voice. Set when the range is one note (copying or repeating a single note). */
  voice?: VoiceNo;
}

export interface Pos {
  bar: number;
  tick: number;
}


// --- Positions ---------------------------------------------------------------------------------

/** Ticks from the start of the score. Bars past the end count with the last bar's length. */
export function absTick(score: Score, bar: number, tick: number): number {
  const caps = barCapacities(score);
  let t = 0;
  for (let i = 0; i < bar; i++) t += caps[i] ?? capacityAt(score, i);
  return t + tick;
}

/** The bar and tick of an absolute position. A position on a barline is the start of the later bar. */
export function posAt(score: Score, abs: number): Pos {
  let bar = 0;
  let rest = Math.max(0, abs);
  const caps = barCapacities(score);
  for (let cap = caps[0] ?? capacityAt(score, 0); rest >= cap; cap = caps[bar] ?? capacityAt(score, bar)) {
    rest -= cap;
    bar += 1;
  }
  return { bar, tick: rest };
}

/** Like posAt, but a position on a barline is the end of the earlier bar (for range ends). */
export function endAt(score: Score, abs: number): Pos {
  const p = posAt(score, abs);
  return p.tick === 0 && p.bar > 0 ? { bar: p.bar - 1, tick: capacityAt(score, p.bar - 1) } : p;
}

function scoreLength(score: Score): number {
  return absTick(score, score.bars.length, 0);
}

export const rangeStart = (score: Score, r: Range) => absTick(score, r.fromBar, r.fromTick);
export const rangeEnd = (score: Score, r: Range) => absTick(score, r.toBar, r.toTick);

/** Does an event starting at (bar, tick) of `partId` lie in the range? */
export function rangeContains(r: Range, partId: string, bar: number, tick: number, voice?: VoiceNo): boolean {
  if (!r.partIds.includes(partId)) return false;
  if (r.voice && voice && r.voice !== voice) return false;
  const afterStart = bar > r.fromBar || (bar === r.fromBar && tick >= r.fromTick);
  const beforeEnd = bar < r.toBar || (bar === r.toBar && tick < r.toTick);
  return afterStart && beforeEnd;
}

/**
 * Make a range well formed: known staves in score order, start before end, inside the score.
 * Returns null when nothing is left.
 */
export function normalizeRange(score: Score, r: Range): Range | null {
  const partIds = score.parts.filter((p) => r.partIds.includes(p.id)).map((p) => p.id);
  if (!partIds.length) return null;
  const total = scoreLength(score);
  let a = Math.max(0, Math.min(total, absTick(score, Math.max(0, r.fromBar), r.fromTick)));
  let b = Math.max(0, Math.min(total, absTick(score, Math.max(0, r.toBar), r.toTick)));
  if (b < a) [a, b] = [b, a];
  if (b === a) return null;
  const from = posAt(score, a);
  const to = endAt(score, b);
  return { fromBar: from.bar, fromTick: from.tick, toBar: to.bar, toTick: to.tick, partIds, ...(r.voice ? { voice: r.voice } : {}) };
}

/** Where an event starts and ends in its bar. A note in a tuplet stands for its whole group. */
function eventSpan(score: Score, sel: Selection): { partIdx: number; bar: number; start: number; end: number; voice: VoiceNo } | null {
  const loc = locate(score, sel);
  if (!loc) return null;
  const cap = capacityAt(score, loc.measureIdx);
  let start = loc.tick;
  let end = loc.tick + eventTicks(loc.event, cap);
  const id = loc.event.tuplet?.id;
  if (id) {
    let t = 0;
    start = Infinity;
    end = 0;
    for (const ev of lane(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)) {
      const len = eventTicks(ev, cap);
      if (ev.tuplet?.id === id) {
        start = Math.min(start, t);
        end = Math.max(end, t + len);
      }
      t += len;
    }
  }
  return { partIdx: loc.partIdx, bar: loc.measureIdx, start, end, voice: loc.voice };
}

/**
 * The passage from one note to another (in either order): from the earlier one's start to the
 * later one's end, over every staff between the two. `visible` limits the staves to those on screen.
 */
export function rangeFrom(score: Score, a: Selection, b: Selection, visible?: string[]): Range | null {
  const sa = eventSpan(score, a);
  const sb = eventSpan(score, b);
  if (!sa || !sb) return null;
  const order = visible?.length ? score.parts.filter((p) => visible.includes(p.id)).map((p) => p.id) : score.parts.map((p) => p.id);
  const ia = order.indexOf(a.partId);
  const ib = order.indexOf(b.partId);
  if (ia < 0 || ib < 0) return null;
  const startA = absTick(score, sa.bar, sa.start);
  const startB = absTick(score, sb.bar, sb.start);
  const endA = absTick(score, sa.bar, sa.end);
  const endB = absTick(score, sb.bar, sb.end);
  const from = posAt(score, Math.min(startA, startB));
  const to = endAt(score, Math.max(endA, endB));
  return normalizeRange(score, {
    fromBar: from.bar,
    fromTick: from.tick,
    toBar: to.bar,
    toTick: to.tick,
    partIds: order.slice(Math.min(ia, ib), Math.max(ia, ib) + 1),
  });
}

/** One note (or its tuplet group) in its own voice: what Copy and Repeat use with no range selected. */
export function noteRange(score: Score, sel: Selection): Range | null {
  const span = eventSpan(score, sel);
  if (!span) return null;
  const r = normalizeRange(score, { fromBar: span.bar, fromTick: span.start, toBar: span.bar, toTick: span.end, partIds: [sel.partId] });
  return r && { ...r, voice: span.voice };
}

/** Every bar of the given staves (all staves when none are given). */
export function wholeRange(score: Score, partIds?: string[]): Range {
  const last = score.bars.length - 1;
  return {
    fromBar: 0,
    fromTick: 0,
    toBar: last,
    toTick: capacityAt(score, last),
    partIds: partIds?.length ? score.parts.filter((p) => partIds.includes(p.id)).map((p) => p.id) : score.parts.map((p) => p.id),
  };
}

/** True when the range is the whole score: every staff, from the first bar to the last. */
export function coversScore(score: Score, r: Range): boolean {
  return !r.voice && r.fromBar === 0 && r.fromTick === 0 && rangeEnd(score, r) >= scoreLength(score) && score.parts.every((p) => r.partIds.includes(p.id));
}

/** "Bar 3" or "Bars 2–4". */
export function rangeLabel(r: Range, score?: Pick<Score, 'bars'>): string {
  // Movements: with the score, bars are numbered as printed (from 1 in each movement).
  const no = (m: number) => (score && score.bars.some((b, i) => i > 0 && b.movement) ? barNumber(score, m) : m + 1);
  return r.fromBar === r.toBar ? `Bar ${no(r.fromBar)}` : `Bars ${no(r.fromBar)}–${no(r.toBar)}`;
}

export interface RangeEvent {
  partIdx: number;
  measureIdx: number;
  voice: VoiceNo;
  tick: number;
  event: NoteEvent;
}

/** The events that start inside the range, staff by staff, then voice by voice, in time order. */
export function rangeEvents(score: Score, r: Range): RangeEvent[] {
  const out: RangeEvent[] = [];
  score.parts.forEach((part, partIdx) => {
    if (!r.partIds.includes(part.id)) return;
    for (const voice of VOICES) {
      if (r.voice && r.voice !== voice) continue;
      for (let m = r.fromBar; m <= r.toBar && m < part.measures.length; m++) {
        const measure = part.measures[m];
        if (!hasVoice(measure, voice)) continue;
        const cap = capacityAt(score, m);
        let tick = 0;
        for (const event of lane(measure, voice)) {
          if (rangeContains(r, part.id, m, tick)) out.push({ partIdx, measureIdx: m, voice, tick, event });
          tick += eventTicks(event, cap);
        }
      }
    }
  });
  return out;
}

/** The notes (not rests) in the range. */
export function rangeNotes(score: Score, r: Range): RangeEvent[] {
  return rangeEvents(score, r).filter((e) => e.event.pitches.length > 0);
}

/** The first and last events of the range, for moving its ends with Shift + arrows. */
export function rangeEnds(score: Score, r: Range): { anchor: Selection; focus: Selection } | null {
  const first = score.parts.find((p) => p.id === r.partIds[0]);
  const lastIdx = score.parts.findIndex((p) => p.id === r.partIds[r.partIds.length - 1]);
  if (!first || lastIdx < 0) return null;
  const firstIdx = score.parts.indexOf(first);
  const voice = r.voice ?? 1;
  const a = eventAtTick(score, firstIdx, r.fromBar, r.fromTick, voice);
  const b = eventAtTick(score, lastIdx, r.toBar, Math.max(0, r.toTick - 1), voice);
  if (!a || !b) return null;
  return { anchor: { partId: first.id, eventId: a.id }, focus: { partId: score.parts[lastIdx].id, eventId: b.id } };
}

// --- Clipboard ---------------------------------------------------------------------------------

/** A note or rest of a copied tuplet. `inner`: the nested tuplets it is in (ids are renewed on paste). */
type ClipMember = NoteMarks & { base: DurationBase; dots: Dots; pitches: Pitch[]; tie?: boolean; inner?: TupletRef[] };

/** A note, a rest carrying a chord symbol, or a whole tuplet group, at a distance from the clip's start. */
export interface ClipNote extends NoteMarks {
  at: number;
  len: number;
  pitches: Pitch[];
  tie?: boolean;
  tuplet?: { actual: number; normal: number; members: ClipMember[] };
}

export interface ClipStaff {
  clef: Clef;
  instrument: string;
  name: string;
  lanes: { voice: VoiceNo; notes: ClipNote[] }[];
  /** Bar repeats: the repeat signs copied whole, and where each starts. The lanes hold the notes they play. */
  signs?: { at: number; bars: Measure[]; lengths: number[] }[];
}

/** What Copy keeps: the music of a range, independent of bars, so it can be pasted at any beat. */
export interface Clip {
  length: number;
  staves: ClipStaff[];
  /** Set when one voice was copied: it pastes into the voice at the cursor. */
  voice?: VoiceNo;
  /** Where the clip came from, for writing it out as MusicXML. */
  time: TimeSig;
  key: number;
  offset: number;
}

/**
 * Copy the music of a range. Notes that run past its end are cut there. A tuplet only partly in the
 * range is copied whole with its notes outside the range turned to rests, and the clip widens to take
 * it in, so it pastes as a complete tuplet in its place.
 */
export function copyRange(stored: Score, r: Range): Clip {
  // Bar repeats: a sign is copied as the notes it plays (see copyWithSigns for the sign itself).
  const score = playedRepeats(stored);
  const { start: from, end: to } = { start: rangeStart(score, r), end: rangeEnd(score, r) };
  const { start, end } = widenToTuplets(score, r, from, to);
  const staves = score.parts
    .filter((p) => r.partIds.includes(p.id))
    .map((part): ClipStaff => ({
      clef: part.clef,
      instrument: part.instrument,
      name: part.name,
      lanes: VOICES.filter((v) => !r.voice || r.voice === v).map((voice) => ({ voice, notes: copyLane(score, part, voice, r, from, to, start) })),
    }));
  const first = posAt(score, start);
  return { length: end - start, staves, ...(r.voice ? { voice: r.voice } : {}), time: timeAt(score, first.bar), key: keyAt(score, first.bar), offset: first.tick };
}

/**
 * Copy and paste of bar repeats: copyRange, with the repeat signs inside the range kept as signs. They
 * paste as signs onto whole bars that have bars before them to repeat, and as notes anywhere else.
 */
export function copyWithSigns(score: Score, r: Range): Clip {
  const clip = copyRange(score, r);
  if (!hasBarRepeats(score)) return clip;
  const start = rangeStart(score, r);
  const end = rangeEnd(score, r);
  score.parts
    .filter((p) => r.partIds.includes(p.id))
    .forEach((part, i) => {
      for (let m = r.fromBar; m <= r.toBar; m++) {
        const sign = signAt(part, m);
        if (sign?.first !== m || absTick(score, m, 0) < start || absTick(score, m + sign.span, 0) > end) continue;
        const bars = part.measures.slice(m, m + sign.span);
        (clip.staves[i].signs ??= []).push({ at: absTick(score, m, 0) - start, bars, lengths: bars.map((_, k) => capacityAt(score, m + k)) });
      }
    });
  return clip;
}

/** The repeat signs of a copied staff, over the notes just pasted for them. */
function pasteSigns(score: Score, partIdx: number, staff: ClipStaff, startAbs: number): void {
  const part = score.parts[partIdx];
  for (const { at, bars, lengths } of staff.signs ?? []) {
    const { bar, tick } = posAt(score, startAbs + at);
    if (tick || lengths.some((len, i) => len !== capacityAt(score, bar + i)) || !canRepeat(score, bar, bars.length)) continue;
    bars.forEach((from, i) => {
      const { clef, clefChanges, ossia, pencil } = part.measures[bar + i];
      part.measures[bar + i] = {
        events: from.events.map((e) => ({ ...clone(e), id: uid() })),
        barRepeat: { span: bars.length as BarRepeat['span'], at: i },
        ...(clef && { clef }),
        ...(clefChanges && { clefChanges }),
        ...(ossia && { ossia }),
        ...(pencil && { pencil }),
      };
    });
  }
}

/** Partly copied tuplets: the span of a range widened to the whole of every tuplet it cuts through. */
function widenToTuplets(score: Score, r: Range, from: number, to: number): { start: number; end: number } {
  let start = from;
  let end = to;
  for (const part of score.parts) {
    if (!r.partIds.includes(part.id)) continue;
    for (const voice of VOICES) {
      if (r.voice && r.voice !== voice) continue;
      let barStart = absTick(score, r.fromBar, 0);
      for (let m = r.fromBar; m <= r.toBar && m < part.measures.length; m++) {
        const cap = capacityAt(score, m);
        for (const item of barItems({ events: lane(part.measures[m], voice) }, cap)) {
          const at = barStart + item.start;
          if (!item.tuplet || at + item.len <= from || at >= to) continue;
          start = Math.min(start, at);
          end = Math.max(end, at + item.len);
        }
        barStart += cap;
      }
    }
  }
  return { start, end };
}

/** Copy one voice of [start, end); positions in the clip count from `origin` (the start, or earlier when a tuplet widens the clip). */
function copyLane(score: Score, part: Part, voice: VoiceNo, r: Range, start: number, end: number, origin = start): ClipNote[] {
  const notes: ClipNote[] = [];
  let barStart = absTick(score, r.fromBar, 0);
  for (let m = r.fromBar; m <= r.toBar; m++) {
    const cap = capacityAt(score, m);
    const measure = part.measures[m];
    if (hasVoice(measure, voice)) {
      for (const item of barItems({ events: lane(measure, voice) }, cap)) {
        const at = barStart + item.start;
        const ev = item.events[0];
        if (item.tuplet) {
          if (at + item.len <= start || at >= end) continue;
          // Partly copied tuplets: the notes outside the range become rests, so the tuplet stays whole.
          let t = at;
          const members = item.events.map((e): ClipMember => {
            const len = eventTicks(e, cap);
            const inside = t >= start && t < end;
            const nextAt = t + len;
            t = nextAt;
            const inner = e.innerTuplets?.length ? { inner: clone(e.innerTuplets) } : {};
            if (!inside) return { base: e.base, dots: e.dots, pitches: [], ...inner };
            // A tie only survives when the note it leads to was copied too.
            const tie = !!e.tie && nextAt < end;
            return clone({ base: e.base, dots: e.dots, pitches: e.pitches, ...(tie ? { tie } : {}), ...marksOf(e), ...inner });
          });
          notes.push({ at: at - origin, len: item.len, pitches: [], tuplet: { actual: item.tuplet.actual, normal: item.tuplet.normal, members } });
          continue;
        }
        if (at < start || at >= end) continue;
        const len = Math.min(item.len, end - at);
        if (!ev.pitches.length) {
          if (hasMoment(ev)) notes.push({ at: at - origin, len, pitches: [], ...momentOf(ev) });
          continue;
        }
        const note: ClipNote = { at: at - origin, len, pitches: clone(ev.pitches), ...clone(marksOf(ev)) };
        // A tie only survives when the note it leads to was copied too.
        if (ev.tie && at + item.len < end) note.tie = true;
        notes.push(note);
      }
    }
    barStart += cap;
  }
  return notes;
}

/**
 * Write a clip over the music at `at`, onto the given staves (as many as the clip has). What was
 * there is replaced; bars are added at the end when the clip runs past it. Notes that cross a
 * barline are tied over it; a tuplet that would cross one is left out.
 * `voice` chooses the voice for a one-voice clip (the cursor's voice).
 */
export function pasteClip(src: Score, clip: Clip, partIds: string[], at: Pos, voice?: VoiceNo): { score: Score; range: Range } | null {
  const targets = partIds.map((id) => src.parts.findIndex((p) => p.id === id)).filter((i) => i >= 0).slice(0, clip.staves.length);
  if (!targets.length || clip.length <= 0) return null;
  const score = clone(src);
  const startAbs = absTick(score, at.bar, Math.floor(at.tick / GRID) * GRID);
  const endAbs = startAbs + clip.length;
  while (scoreLength(score) < endAbs) ensureBars(score, score.bars.length + 1);
  targets.forEach((partIdx, i) => {
    for (const ln of clip.staves[i].lanes) {
      writeLane(score, score.parts[partIdx], clip.voice ? (voice ?? ln.voice) : ln.voice, ln.notes, startAbs, endAbs);
    }
  });
  targets.forEach((partIdx, i) => pasteSigns(score, partIdx, clip.staves[i], startAbs));
  const from = posAt(score, startAbs);
  const to = endAt(score, endAbs);
  const range = normalizeRange(score, {
    fromBar: from.bar,
    fromTick: from.tick,
    toBar: to.bar,
    toTick: to.tick,
    partIds: targets.map((i) => score.parts[i].id),
    ...(clip.voice ? { voice: voice ?? clip.voice } : {}),
  });
  return range ? { score, range } : null;
}

function writeLane(score: Score, part: Part, voice: VoiceNo, notes: ClipNote[], startAbs: number, endAbs: number): void {
  const added = new Map<number, Seg[]>();
  const add = (bar: number, segs: Seg[]) => added.set(bar, [...(added.get(bar) ?? []), ...segs]);
  for (const n of notes) {
    let abs = startAbs + n.at;
    if (n.tuplet) {
      const p = posAt(score, abs);
      if (p.tick + n.len > capacityAt(score, p.bar)) continue;
      const { actual, normal, members } = n.tuplet;
      const ref = { id: uid(), actual, normal };
      // Nested tuplets get new ids too, one per nested group.
      const renamed = new Map<string, string>();
      const rename = (id: string) => renamed.get(id) ?? (renamed.set(id, uid()), renamed.get(id) as string);
      let t = p.tick;
      add(
        p.bar,
        members.map((m) => {
          const ev: NoteEvent = { id: uid(), base: m.base, dots: m.dots, pitches: clone(m.pitches), tuplet: { ...ref } };
          if (m.inner?.length) ev.innerTuplets = m.inner.map((r) => ({ ...r, id: rename(r.id) }));
          if (m.pitches.length) {
            if (m.tie) ev.tie = true;
            applyMarks(ev, m, true, true);
          } else applyMoment(ev, m);
          const seg = { start: t, ev };
          t += eventTicks(ev, 0);
          return seg;
        }),
      );
      continue;
    }
    let remaining = n.len;
    let first = true;
    while (remaining > 0) {
      const p = posAt(score, abs);
      const here = Math.min(remaining, capacityAt(score, p.bar) - p.tick);
      const last = here === remaining;
      if (n.pitches.length) {
        add(p.bar, noteSegs(p.tick, here, n.pitches, !last || !!n.tie, undefined, share(n, first, last)));
      } else {
        const rests = restSegs(p.tick, here, timeAt(score, p.bar), true);
        if (first) applyMoment(rests[0].ev, n);
        add(p.bar, rests);
      }
      abs += here;
      remaining -= here;
      first = false;
    }
  }
  const s = posAt(score, startAbs);
  const e = endAt(score, endAbs);
  for (let bar = s.bar; bar <= e.bar; bar++) {
    const time = timeAt(score, bar);
    const cap = capacityAt(score, bar);
    const from = bar === s.bar ? s.tick : 0;
    const to = bar === e.bar ? e.tick : cap;
    const measure = part.measures[bar];
    // Bar repeats: written over (or cleared), a sign is a normal bar again.
    if (measure.barRepeat && to > from) delete measure.barRepeat;
    const segs = added.get(bar) ?? [];
    const events = voiceEvents(measure, voice) ?? (segs.length ? [measureRest()] : null);
    if (!events) continue;
    const holder = { events: rebuild([...clearRange({ events }, time, from, to - from), ...segs], time) };
    collapseIfEmpty(holder);
    setVoiceEvents(measure, voice, holder.events);
  }
  dropStaleTies(part, voice, Math.max(0, s.bar - 1), e.bar);
}

/**
 * Pasting (or clearing) can replace the note a tie led to, or a whole tuplet partly outside the
 * passage. A tie whose next note no longer shares a pitch with it goes, from the bar before the
 * passage to its last bar.
 */
function dropStaleTies(part: Part, voice: VoiceNo, fromBar: number, toBar: number): void {
  for (let m = fromBar; m <= toBar && m < part.measures.length; m++) {
    const events = voiceEvents(part.measures[m], voice);
    if (!events) continue;
    events.forEach((ev, i) => {
      if (!ev.tie) return;
      const next = i + 1 < events.length ? events[i + 1] : voiceEvents(part.measures[m + 1] ?? { events: [] }, voice)?.[0];
      const held = !!next && ev.pitches.some((p) => next.pitches.some((q) => samePitch(p, q)));
      if (!held) delete ev.tie;
    });
  }
}

/** Turn everything in the range into rests. Emptied bars become whole-bar rests. */
export function clearPassage(src: Score, r: Range): { score: Score; range: Range } | null {
  const empty: Clip = {
    length: rangeEnd(src, r) - rangeStart(src, r),
    staves: r.partIds.map(() => ({ clef: 'treble', instrument: '', name: '', lanes: VOICES.filter((v) => !r.voice || r.voice === v).map((voice) => ({ voice, notes: [] })) })),
    ...(r.voice ? { voice: r.voice } : {}),
    time: timeAt(src, r.fromBar),
    key: keyAt(src, r.fromBar),
    offset: r.fromTick,
  };
  return pasteClip(src, empty, r.partIds, { bar: r.fromBar, tick: r.fromTick }, r.voice);
}

/** Repeat (R): copy the range and paste it straight after itself. The result's range is the new copy. */
export function repeatRange(src: Score, r: Range): { score: Score; range: Range } | null {
  return pasteClip(src, copyWithSigns(src, r), r.partIds, posAt(src, rangeEnd(src, r)), r.voice);
}

/** A score that holds just the clip, on the staves it came from: for writing it out as MusicXML. */
export function clipScore(clip: Clip): Score {
  const bars = Math.max(1, Math.ceil((clip.offset + clip.length) / barTicks(clip.time)));
  const score: Score = {
    version: 1,
    id: uid(),
    title: '',
    composer: '',
    tempo: 96,
    bars: Array.from({ length: bars }, (_, i) => (i === 0 ? { time: clip.time, key: clip.key } : {})),
    parts: clip.staves.map((s) => ({ id: uid(), name: s.name, instrument: s.instrument || 'violin', clef: s.clef, measures: Array.from({ length: bars }, () => ({ events: [measureRest()] })) })),
  };
  const res = pasteClip(score, { ...clip, voice: undefined }, score.parts.map((p) => p.id), { bar: 0, tick: clip.offset });
  return res?.score ?? score;
}

/** The whole of a score as a clip (for pasting MusicXML from the system clipboard). */
export function clipOfScore(score: Score): Clip {
  return copyRange(score, wholeRange(score));
}

// --- Edits over a range ------------------------------------------------------------------------

/** Run `change` on a copy of the score's notes in the range. Returns null when nothing changed or `change` refused. */
function editNotes(src: Score, r: Range, change: (notes: RangeEvent[], score: Score) => boolean | void): Score | null {
  const score = clone(src);
  const notes = rangeNotes(score, r);
  if (!notes.length) return null;
  return change(notes, score) === false ? null : score;
}

const inOctaves = (p: Pitch) => p.octave >= 0 && p.octave <= 8;

/** Move every note (and grace note) by scale steps in its bar's key; 7 is an octave and keeps accidentals. */
export function rangeSteps(src: Score, r: Range, steps: number): Score | null {
  return editNotes(src, r, (notes, score) => {
    for (const n of notes) {
      const key = keyAt(score, n.measureIdx);
      const move = (p: Pitch): Pitch => {
        const moved = fromDiatonic(diatonic(p) + steps, key);
        return steps % 7 === 0 ? { ...moved, alter: p.alter } : moved;
      };
      n.event.pitches = n.event.pitches.map(move);
      for (const g of n.event.graces ?? []) g.pitches = g.pitches.map(move);
    }
    return notes.every((n) => n.event.pitches.every(inOctaves) && (n.event.graces ?? []).every((g) => g.pitches.every(inOctaves)));
  });
}

/**
 * Spell a note reached by a chromatic move: as the key signature has it if it can, else natural,
 * else sharp going up and flat going down (E up a semitone in D major is F, not E sharp).
 */
export function spellChromatic(note: number, key: number, dir: number): Pitch {
  if (!Number.isInteger(note)) return spellQuarter(note, dir);
  const options: Pitch[] = [];
  for (const alter of [0, 1, -1]) {
    for (const step of ['C', 'D', 'E', 'F', 'G', 'A', 'B'] as const) {
      const natural = midi({ step, alter: 0, octave: 0 });
      const diff = note - alter - natural;
      if (diff % 12 === 0) options.push({ step, alter, octave: diff / 12 });
    }
  }
  const pick =
    options.find((p) => p.alter === keyAlter(p.step, key)) ??
    options.find((p) => p.alter === 0) ??
    options.find((p) => p.alter === (dir < 0 ? -1 : 1)) ??
    spellMidi(note, key);
  return pick;
}

/** Move every note by semitones, spelled the way the key signature prefers. */
export function rangeSemitones(src: Score, r: Range, semitones: number): Score | null {
  return editNotes(src, r, (notes, score) => {
    for (const n of notes) {
      const key = keyAt(score, n.measureIdx);
      const move = (p: Pitch) => spellChromatic(midi(p) + semitones, key, semitones);
      n.event.pitches = n.event.pitches.map(move);
      for (const g of n.event.graces ?? []) g.pitches = g.pitches.map(move);
    }
    return notes.every((n) => n.event.pitches.every(inOctaves));
  });
}

/** An articulation on every note of the range; if they all have it already, it comes off them all. */
export function rangeArticulation(src: Score, r: Range, mark: Articulation): Score | null {
  return editNotes(src, r, (notes) => {
    const remove = notes.every((n) => n.event.artics?.includes(mark));
    const opposite: Partial<Record<Articulation, Articulation>> = { upbow: 'downbow', downbow: 'upbow' };
    for (const { event } of notes) {
      const had = (event.artics ?? []).filter((a) => a !== mark && a !== opposite[mark]);
      const next = remove ? had : [...had, mark];
      if (next.length) event.artics = next;
      else delete event.artics;
    }
  });
}

/** The first note of each staff in the range (the lower voice number first at the same moment). */
function firstNotes(notes: RangeEvent[]): RangeEvent[] {
  const byPart = new Map<number, RangeEvent>();
  for (const n of notes) {
    const best = byPart.get(n.partIdx);
    const earlier = !best || n.measureIdx < best.measureIdx || (n.measureIdx === best.measureIdx && n.tick < best.tick);
    if (earlier) byPart.set(n.partIdx, n);
  }
  return [...byPart.values()];
}

/** A dynamic goes on the first note of each staff in the range; the same one again takes it off. */
export function rangeDynamic(src: Score, r: Range, dynamic: Dynamic): Score | null {
  return editNotes(src, r, (notes) => {
    const firsts = firstNotes(notes);
    const remove = firsts.every((n) => n.event.dynamic === dynamic);
    for (const { event } of firsts) {
      if (remove) delete event.dynamic;
      else event.dynamic = dynamic;
    }
  });
}

/**
 * A slur or hairpin over the range: from the first to the last note of each staff and voice.
 * Marks of the same kind inside the range are replaced. Needs two notes.
 */
export function rangeSpan(src: Score, r: Range, kind: 'slur' | 'hairpin', hairpin: HairpinKind = 'cresc'): Score | null {
  return editNotes(src, r, (notes) => {
    let made = false;
    const lanes = new Map<string, RangeEvent[]>();
    for (const n of notes) lanes.set(`${n.partIdx}:${n.voice}`, [...(lanes.get(`${n.partIdx}:${n.voice}`) ?? []), n]);
    for (const group of lanes.values()) {
      if (group.length < 2) continue;
      const first = group[0].event;
      const last = group[group.length - 1].event;
      // The same span again takes it off.
      const had = kind === 'slur' ? first.slurStart && last.slurEnd : first.hairpinStart === hairpin && last.hairpinEnd;
      for (const { event } of group) {
        if (kind === 'slur') {
          delete event.slurStart;
          delete event.slurEnd;
        } else {
          delete event.hairpinStart;
          delete event.hairpinEnd;
        }
      }
      made = true;
      if (had) continue;
      if (kind === 'slur') {
        first.slurStart = true;
        last.slurEnd = true;
      } else {
        first.hairpinStart = hairpin;
        last.hairpinEnd = true;
      }
    }
    return made;
  });
}

// --- Text and string markings ---
/** Change every note in a passage at once (harmonics, tremolos). */
export function rangeEach(src: Score, r: Range, change: (events: NoteEvent[]) => boolean | void): Score | null {
  return editNotes(src, r, (notes) => change(notes.map((n) => n.event)));
}

// --- Arrange: where a copied passage really starts and ends ---
/** The span copyRange takes: the range widened to the whole of every tuplet it cuts through (absolute ticks). */
export function clipSpan(score: Score, r: Range): { start: number; end: number } {
  return widenToTuplets(score, r, rangeStart(score, r), rangeEnd(score, r));
}
