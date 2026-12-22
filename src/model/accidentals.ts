import { sourceBar } from './barRepeats';
import { eventTicks } from './durations';
import { isPercussion } from './percussion';
import { keyAlter, samePitch } from './pitch';
import { type Range, rangeEach } from './range';
import { capacityAt, clone, locate } from './score';
import type { Courtesy, Measure, NoteEvent, Part, Pitch, Score, Selection } from './types';
import { voiceEvents, voicesOf } from './voices';

type AccidentalName = 'sharp' | 'flat' | 'natural' | 'double-sharp' | 'flat-flat' | 'quarter-sharp' | 'quarter-flat' | 'three-quarters-sharp' | 'three-quarters-flat';

const NAMES: Record<string, AccidentalName> = {
  '-2': 'flat-flat',
  '-1': 'flat',
  '0': 'natural',
  '1': 'sharp',
  '2': 'double-sharp',
  // Quarter-tones
  '0.5': 'quarter-sharp',
  '-0.5': 'quarter-flat',
  '1.5': 'three-quarters-sharp',
  '-1.5': 'three-quarters-flat',
};

/** The MusicXML name of the accidental for an alteration (natural for none). */
export function accidentalName(alter: number): AccidentalName {
  return NAMES[String(alter)] ?? 'natural';
}

/** The alteration of a MusicXML quarter-tone accidental name; undefined for any other name. */
export function quarterAlter(name: string | null | undefined): number | undefined {
  const found = Object.entries(NAMES).find(([alter, n]) => n === name && !Number.isInteger(Number(alter)));
  return found && Number(found[0]);
}

/**
 * Which notes in a bar need a printed accidental: any note that differs from what the key
 * signature and earlier accidentals in the bar imply. Notes tied in from before never repeat theirs.
 * Returns one list per event, with an entry (or null) per pitch.
 */
export function printedAccidentals(events: NoteEvent[], key: number, tiedIn: Pitch[] = []): (AccidentalName | null)[][] {
  const state = new Map<string, number>();
  let carried = tiedIn;
  return events.map((ev) => {
    const row = ev.pitches.map((p) => {
      const slot = `${p.step}${p.octave}`;
      // A tie carries the accidental for the held note only; the next F in the bar must say so again.
      if (carried.some((q) => samePitch(p, q))) return null;
      const current = state.get(slot) ?? keyAlter(p.step, key);
      state.set(slot, p.alter);
      return current === p.alter ? null : NAMES[String(p.alter)];
    });
    carried = ev.tie ? ev.pitches : [];
    return row;
  });
}

// --- Courtesy accidentals: forced, bracketed, and reminders after a bar that altered a note ---------

/** The next setting the courtesy accidental command gives: auto, then show, then bracketed, then auto. */
export function nextCourtesy(c: Courtesy | undefined): Courtesy | undefined {
  return c === undefined ? 'show' : c === 'show' ? 'bracketed' : undefined;
}

/** A pitch with its accidental forced to show (or bracketed), or left to the bar rules (undefined). */
export function withCourtesy(p: Pitch, c: Courtesy | undefined): Pitch {
  const out = { ...p };
  if (c) out.courtesy = c;
  else delete out.courtesy;
  return out;
}

/** What the courtesy accidental command sets: the next in turn (left out), or one setting ('auto' clears it). */
export type CourtesyChoice = Courtesy | 'auto' | undefined;

const pick = (choice: CourtesyChoice, now: Courtesy | undefined): Courtesy | undefined => (choice === undefined ? nextCourtesy(now) : choice === 'auto' ? undefined : choice);

/**
 * Courtesy accidental on the selected note (every note of a chord) or grace note: auto, show,
 * bracketed, then auto again, or the setting chosen. The chord's first note decides the next setting. Null on a rest.
 */
export function cycleCourtesy(src: Score, sel: Selection, choice?: CourtesyChoice): { score: Score; selection: Selection; courtesy: Courtesy | undefined } | null {
  const loc = locate(src, sel);
  if (!loc || isPercussion(src.parts[loc.partIdx].instrument)) return null;
  const score = clone(src);
  const ev = voiceEvents(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)?.[loc.eventIdx];
  const target = sel.grace ? ev?.graces?.find((g) => g.id === sel.grace) : ev;
  if (!target?.pitches.length) return null;
  const courtesy = pick(choice, target.pitches[0].courtesy);
  target.pitches = target.pitches.map((p) => withCourtesy(p, courtesy));
  return { score, selection: sel, courtesy };
}

/** The same over a passage: every note and grace note takes the setting after the first note's (or the one chosen). Null without notes. */
export function cycleCourtesyRange(src: Score, r: Range, choice?: CourtesyChoice): { score: Score; courtesy: Courtesy | undefined } | null {
  let courtesy: Courtesy | undefined;
  let first = true;
  const score = rangeEach(src, r, (events) => {
    for (const ev of events) {
      if (!ev.pitches.length) continue;
      if (first) courtesy = pick(choice, ev.pitches[0].courtesy);
      first = false;
      ev.pitches = ev.pitches.map((p) => withCourtesy(p, courtesy));
      for (const g of ev.graces ?? []) g.pitches = g.pitches.map((p) => withCourtesy(p, courtesy));
    }
    return !first;
  });
  return score ? { score, courtesy } : null;
}

/**
 * Reminders (house style): a note whose letter and octave were altered in the bar before gets a
 * courtesy accidental the first time it comes back, when the bar rules would print none. Returns
 * the notes to mark, as `id:index` of the event (or grace note) and the pitch in it.
 */
export function courtesyReminders(prev: Measure | undefined, cur: Measure, prevKey: number, key: number, cap: number, prevCap = cap): Set<string> {
  const out = new Set<string>();
  if (!prev) return out;
  // The alterations each letter and octave had in the bar before, away from its key signature.
  const altered = new Map<string, Set<number>>();
  const mark = (p: Pitch) => {
    if (p.alter === keyAlter(p.step, prevKey)) return;
    const slot = `${p.step}${p.octave}`;
    altered.set(slot, (altered.get(slot) ?? new Set()).add(p.alter));
  };
  for (const v of voicesOf(prev)) for (const ev of v.events) [...(ev.graces ?? []).flatMap((g) => g.pitches), ...ev.pitches].forEach(mark);
  if (!altered.size) return out;
  // Every voice's notes in time order (grace notes just before their note), each knowing what it is tied from.
  const items: { tick: number; order: number; id: string; pitches: Pitch[]; tiedFrom: Pitch[] }[] = [];
  for (const v of voicesOf(cur)) {
    const before = voiceEvents(prev, v.voice);
    const last = before?.length ? before[before.length - 1] : undefined;
    let tick = 0;
    let carried = last?.tie && eventTicks(last, prevCap) ? last.pitches : [];
    v.events.forEach((ev) => {
      (ev.graces ?? []).forEach((g, gi) => items.push({ tick, order: gi, id: g.id, pitches: g.pitches, tiedFrom: [] }));
      items.push({ tick, order: 99, id: ev.id, pitches: ev.pitches, tiedFrom: carried });
      carried = ev.tie ? ev.pitches : [];
      tick += eventTicks(ev, cap);
    });
  }
  items.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const seen = new Set<string>();
  for (const it of items) {
    it.pitches.forEach((p, i) => {
      const slot = `${p.step}${p.octave}`;
      if (seen.has(slot)) return;
      seen.add(slot);
      // A note held over the barline keeps its own accidental; one the rules print needs no reminder.
      if (it.tiedFrom.some((q) => samePitch(p, q)) || p.alter !== keyAlter(p.step, key)) return;
      const was = altered.get(slot);
      if (was && [...was].some((a) => a !== p.alter)) out.add(`${it.id}:${i}`);
    });
  }
  return out;
}

/** Courtesy reminders for one staff's bar of a score (none in the first bar). */
export function barReminders(score: Score, part: Part, m: number, prevKey: number, key: number): Set<string> {
  if (m === 0 || !part.measures[m] || isPercussion(part.instrument)) return new Set();
  // Bar repeats: after a repeat sign, the bar before is the one it repeats.
  return courtesyReminders(part.measures[sourceBar(score, part, m - 1) ?? m - 1], part.measures[m], prevKey, key, capacityAt(score, m), capacityAt(score, m - 1));
}
