/**
 * Filters (Sibelius Edit > Filter): from a passage (or the whole score), pick out one kind of thing —
 * notes of a voice, the top or bottom note of chords, notes in a pitch range or with a notehead,
 * dynamics, hairpins, articulations, lyrics, chord symbols, text, slurs, grace notes, rests — as a
 * "filtered selection". The selection is a set of ids (events, and staff or system texts), kept by
 * the editor beside the score, never in it. The commands here act on it: delete just those things,
 * move the filtered notes, put an articulation on them, or copy them as a single line.
 *
 * Note categories narrow each other (top notes in voice 2 between C4 and C5); mark categories add up.
 */
import { normalizeSpans } from './spans';
import { momentOf } from './edit';
import { diatonic, fromDiatonic, midi } from './pitch';
import { copyRange, rangeContains, rangeEvents, type Clip, type Range } from './range';
import { capacityAt, clone, keyAt, measureRest, pruneVoices } from './score';
import type { Articulation, NoteEvent, NoteHead, Pitch, Score, VoiceNo } from './types';
import { setVoiceEvents, VOICES, voiceEvents } from './voices';
import { eventTicks } from './durations';

export type FilterCategory =
  | 'voice1'
  | 'voice2'
  | 'voice3'
  | 'voice4'
  | 'top'
  | 'bottom'
  | 'pitch'
  | 'notehead'
  | 'dynamics'
  | 'hairpins'
  | 'articulations'
  | 'lyrics'
  | 'chords'
  | 'text'
  | 'slurs'
  | 'graces'
  | 'rests';

export interface FilterSpec {
  categories: FilterCategory[];
  /** Articulations: only this one (any when left out). */
  articulation?: Articulation;
  /** Pitch range, as MIDI note numbers (both ends included). */
  low?: number;
  high?: number;
  /** Notehead filter: notes drawn with this head ('normal' for the plain oval). */
  head?: NoteHead | 'normal';
}

/** How a found item is counted and acted on: a note (some pitches of an event) or a mark. */
export type HitKind = 'notes' | Exclude<FilterCategory, `voice${number}` | 'top' | 'bottom' | 'pitch' | 'notehead'>;

export interface FilterHit {
  kind: HitKind;
  /** The event (or, for free text, the text) the hit is on. */
  id: string;
  partId: string;
  measureIdx: number;
  voice: VoiceNo;
  /** How many things: pitches of a chord, articulations or grace notes of one note. */
  count: number;
}

export const FILTER_GROUPS: { label: string; items: { id: FilterCategory; label: string }[] }[] = [
  {
    label: 'Notes',
    items: [
      { id: 'voice1', label: 'Voice 1' },
      { id: 'voice2', label: 'Voice 2' },
      { id: 'voice3', label: 'Voice 3' },
      { id: 'voice4', label: 'Voice 4' },
      { id: 'top', label: 'Top note of chords' },
      { id: 'bottom', label: 'Bottom note of chords' },
      { id: 'pitch', label: 'Pitch range' },
      { id: 'notehead', label: 'Notehead' },
    ],
  },
  {
    label: 'Marks',
    items: [
      { id: 'dynamics', label: 'Dynamics' },
      { id: 'hairpins', label: 'Hairpins' },
      { id: 'articulations', label: 'Articulations' },
      { id: 'slurs', label: 'Slurs' },
      { id: 'graces', label: 'Grace notes' },
      { id: 'rests', label: 'Rests' },
    ],
  },
  {
    label: 'Text',
    items: [
      { id: 'lyrics', label: 'Lyrics' },
      { id: 'chords', label: 'Chord symbols' },
      { id: 'text', label: 'Text (tempo, expression, staff text)' },
    ],
  },
];

const NOUNS: Record<HitKind, [string, string]> = {
  notes: ['note', 'notes'],
  dynamics: ['dynamic', 'dynamics'],
  hairpins: ['hairpin', 'hairpins'],
  articulations: ['articulation', 'articulations'],
  lyrics: ['lyric', 'lyrics'],
  chords: ['chord symbol', 'chord symbols'],
  text: ['text', 'texts'],
  slurs: ['slur', 'slurs'],
  graces: ['grace note', 'grace notes'],
  rests: ['rest', 'rests'],
};

const VOICE_CATS: Record<VoiceNo, FilterCategory> = { 1: 'voice1', 2: 'voice2', 3: 'voice3', 4: 'voice4' };

/** The voices the filter looks in: those ticked, or all four. */
export function filterVoices(spec: FilterSpec): VoiceNo[] {
  const chosen = VOICES.filter((v) => spec.categories.includes(VOICE_CATS[v]));
  return chosen.length ? chosen : [...VOICES];
}

/** True when the filter picks notes (any note category ticked). */
export function picksNotes(spec: FilterSpec): boolean {
  return spec.categories.some((c) => c.startsWith('voice') || c === 'top' || c === 'bottom' || c === 'pitch' || c === 'notehead');
}

/** Only top or bottom notes (or a single voice): the filtered notes form one line, so they can be copied. */
export function copiesAsLine(spec: FilterSpec): boolean {
  const has = (c: FilterCategory) => spec.categories.includes(c);
  return picksNotes(spec) && (has('top') !== has('bottom') || filterVoices(spec).length === 1);
}

const headOf = (ev: NoteEvent, p: Pitch): NoteHead | 'normal' => p.head ?? ev.head ?? 'normal';

/** Indices of the pitches of an event the note categories pick (none for a rest). */
export function matchingPitches(ev: NoteEvent, spec: FilterSpec): number[] {
  if (!ev.pitches.length || !picksNotes(spec)) return [];
  const has = (c: FilterCategory) => spec.categories.includes(c);
  const notes = ev.pitches.map(midi);
  let idx = ev.pitches.map((_, i) => i);
  if (has('top') || has('bottom')) {
    const top = notes.indexOf(Math.max(...notes));
    const bottom = notes.indexOf(Math.min(...notes));
    idx = idx.filter((i) => (has('top') && i === top) || (has('bottom') && i === bottom));
  }
  if (has('pitch')) idx = idx.filter((i) => notes[i] >= (spec.low ?? 0) && notes[i] <= (spec.high ?? 127));
  if (has('notehead')) idx = idx.filter((i) => headOf(ev, ev.pitches[i]) === (spec.head ?? 'normal'));
  return idx;
}

const LYRIC_KEYS = ['lyric', 'lyric2', 'lyric3', 'lyric4', 'lyric5'] as const;

function textCount(ev: NoteEvent): number {
  return (ev.tempoText ? 1 : 0) + (ev.exprText ? 1 : 0) + (ev.pizz ? 1 : 0);
}

/** The marks of an event the mark categories pick, as hits. */
function markHits(ev: NoteEvent, spec: FilterSpec, at: Omit<FilterHit, 'kind' | 'count' | 'id'>): FilterHit[] {
  const out: FilterHit[] = [];
  const add = (kind: HitKind, count: number) => count > 0 && out.push({ kind, id: ev.id, count, ...at });
  const has = (c: FilterCategory) => spec.categories.includes(c);
  if (has('dynamics')) add('dynamics', ev.dynamic ? 1 : 0);
  if (has('hairpins')) add('hairpins', ev.hairpinStart ? 1 : 0);
  if (has('articulations')) add('articulations', (ev.artics ?? []).filter((a) => !spec.articulation || a === spec.articulation).length);
  if (has('lyrics')) add('lyrics', LYRIC_KEYS.filter((k) => ev[k]).length);
  if (has('chords')) add('chords', ev.chordSymbol ? 1 : 0);
  if (has('text')) add('text', textCount(ev));
  if (has('slurs')) add('slurs', ev.slurStart ? 1 : 0);
  if (has('graces')) add('graces', ev.graces?.length ?? 0);
  if (has('rests')) add('rests', ev.pitches.length ? 0 : 1);
  return out;
}

/** Everything the filter picks out of the range, staff by staff. */
export function filterHits(score: Score, range: Range, spec: FilterSpec): FilterHit[] {
  const voices = filterVoices(spec);
  const hits: FilterHit[] = [];
  for (const e of rangeEvents(score, range)) {
    if (!voices.includes(e.voice)) continue;
    const at = { partId: score.parts[e.partIdx].id, measureIdx: e.measureIdx, voice: e.voice };
    const picked = matchingPitches(e.event, spec).length;
    if (picked) hits.push({ kind: 'notes', id: e.event.id, count: picked, ...at });
    hits.push(...markHits(e.event, spec, at));
  }
  // Text: staff text and system text in the passage too.
  if (spec.categories.includes('text')) {
    for (let m = range.fromBar; m <= range.toBar; m++) {
      for (const t of score.bars[m]?.texts ?? []) {
        // System text belongs to the top staff.
        const partId = t.partId ?? score.parts[0]?.id;
        if (rangeContains(range, partId, m, t.tick)) hits.push({ kind: 'text', id: t.id, partId, measureIdx: m, voice: 1, count: 1 });
      }
    }
  }
  return hits;
}

/** "12 dynamics", or "20 items" when the filter found several kinds. */
export function filterLabel(hits: FilterHit[]): string {
  const total = hits.reduce((n, h) => n + h.count, 0);
  const kinds = new Set(hits.map((h) => h.kind));
  if (kinds.size === 1) {
    const [one, many] = NOUNS[[...kinds][0]];
    return `${total} ${total === 1 ? one : many}`;
  }
  return `${total} ${total === 1 ? 'item' : 'items'}`;
}

// --- Acting on a filtered selection -------------------------------------------------------------

/** Every event of the score with its place, voice by voice (on the score given, for changing it). */
function* allEvents(score: Score): Generator<{ event: NoteEvent; events: NoteEvent[]; measureIdx: number; partIdx: number; voice: VoiceNo }> {
  for (let partIdx = 0; partIdx < score.parts.length; partIdx++) {
    const part = score.parts[partIdx];
    for (let measureIdx = 0; measureIdx < part.measures.length; measureIdx++) {
      for (const voice of VOICES) {
        const events = voiceEvents(part.measures[measureIdx], voice);
        if (events) for (const event of events) yield { event, events, measureIdx, partIdx, voice };
      }
    }
  }
}

/** A note turned into a rest of the same length: it keeps its tuplet and the marks rests can carry. */
function toRest(ev: NoteEvent): NoteEvent {
  const rest: NoteEvent = { id: ev.id, base: ev.base, dots: ev.dots, pitches: [], ...momentOf(ev) };
  if (ev.tuplet) rest.tuplet = ev.tuplet;
  if (ev.innerTuplets) rest.innerTuplets = ev.innerTuplets;
  if (ev.measureRest) rest.measureRest = true;
  return rest;
}

/** Voice 1 bars left with nothing but plain rests become one whole-bar rest. */
function tidyBars(score: Score): void {
  for (const part of score.parts) {
    part.measures.forEach((m, i) => {
      if (m.events.length < 2 || m.events.some((e) => e.pitches.length || e.tuplet || Object.keys(momentOf(e)).length)) return;
      if (m.events.reduce((n, e) => n + eventTicks(e, capacityAt(score, i)), 0) !== capacityAt(score, i)) return;
      m.events = [measureRest()];
    });
  }
}

/** Delete what the filter picked: just those notes (as rests) or just those marks. Null when nothing changed. */
export function deleteFiltered(src: Score, spec: FilterSpec, ids: ReadonlySet<string>): Score | null {
  const score = clone(src);
  let changed = false;
  const has = (c: FilterCategory) => spec.categories.includes(c);
  const voices = filterVoices(spec);
  const restVoices: { partIdx: number; measureIdx: number; voice: VoiceNo }[] = [];
  for (const { event: ev, events, measureIdx, partIdx, voice } of allEvents(score)) {
    if (!ids.has(ev.id) || !voices.includes(voice)) continue;
    const del = <K extends keyof NoteEvent>(key: K) => {
      if (ev[key] !== undefined) {
        delete ev[key];
        changed = true;
      }
    };
    if (has('dynamics')) del('dynamic');
    if (has('hairpins') && ev.hairpinStart) {
      del('hairpinStart');
    }
    if (has('articulations') && ev.artics?.length) {
      const kept = spec.articulation ? ev.artics.filter((a) => a !== spec.articulation) : [];
      if (kept.length !== ev.artics.length) changed = true;
      if (kept.length) ev.artics = kept;
      else delete ev.artics;
    }
    if (has('lyrics')) LYRIC_KEYS.forEach(del);
    if (has('chords')) del('chordSymbol');
    if (has('text')) {
      del('tempoText');
      del('exprText');
      del('pizz');
    }
    if (has('slurs') && ev.slurStart) del('slurStart');
    if (has('graces')) del('graces');
    if (has('rests') && !ev.pitches.length && voice > 1) restVoices.push({ partIdx, measureIdx, voice });
    const picked = matchingPitches(ev, spec);
    if (picked.length) {
      changed = true;
      const left = ev.pitches.filter((_, i) => !picked.includes(i));
      if (left.length) ev.pitches = left;
      else events[events.indexOf(ev)] = toRest(ev);
    }
  }
  // Rests of voices 2 to 4: a bar of that voice with only filtered rests goes; voice 1 always keeps its rests.
  for (const { partIdx, measureIdx, voice } of restVoices) {
    const m = score.parts[partIdx].measures[measureIdx];
    const events = voiceEvents(m, voice);
    if (events && events.every((e) => !e.pitches.length && ids.has(e.id))) {
      setVoiceEvents(m, voice, undefined);
      changed = true;
    }
  }
  // Staff and system text.
  if (has('text')) {
    for (const bar of score.bars) {
      if (!bar.texts?.some((t) => ids.has(t.id))) continue;
      const kept = bar.texts.filter((t) => !ids.has(t.id));
      if (kept.length) bar.texts = kept;
      else delete bar.texts;
      changed = true;
    }
  }
  if (!changed) return null;
  tidyBars(score);
  return pruneVoices(normalizeSpans(score));
}

const inOctaves = (p: Pitch) => p.octave >= 0 && p.octave <= 8;

/** Move the filtered notes (only the picked notes of a chord) by scale steps in their key; 7 is an octave. */
export function transposeFiltered(src: Score, spec: FilterSpec, ids: ReadonlySet<string>, steps: number): Score | null {
  const score = clone(src);
  let changed = false;
  const voices = filterVoices(spec);
  const graces = spec.categories.includes('graces');
  for (const { event: ev, measureIdx, voice } of allEvents(score)) {
    if (!ids.has(ev.id) || !voices.includes(voice)) continue;
    const key = keyAt(score, measureIdx);
    const move = (p: Pitch): Pitch => {
      const moved = fromDiatonic(diatonic(p) + steps, key);
      const out = steps % 7 === 0 ? { ...moved, alter: p.alter } : moved;
      return p.head ? { ...out, head: p.head } : out;
    };
    const picked = matchingPitches(ev, spec);
    if (picked.length) {
      ev.pitches = ev.pitches.map((p, i) => (picked.includes(i) ? move(p) : p));
      if (!ev.pitches.every(inOctaves)) return null;
      changed = true;
    }
    if (graces && ev.graces?.length) {
      for (const g of ev.graces) g.pitches = g.pitches.map(move);
      if (!ev.graces.every((g) => g.pitches.every(inOctaves))) return null;
      changed = true;
    }
  }
  return changed ? score : null;
}

/** An articulation on every filtered note; when they all have it, it comes off them all. */
export function articulateFiltered(src: Score, spec: FilterSpec, ids: ReadonlySet<string>, mark: Articulation): Score | null {
  const score = clone(src);
  const voices = filterVoices(spec);
  const notes = [...allEvents(score)].filter(({ event, voice }) => ids.has(event.id) && voices.includes(voice) && event.pitches.length);
  if (!notes.length) return null;
  const remove = notes.every(({ event }) => event.artics?.includes(mark));
  for (const { event } of notes) {
    const had = (event.artics ?? []).filter((a) => a !== mark);
    const next = remove ? had : [...had, mark];
    if (next.length) event.artics = next;
    else delete event.artics;
  }
  return score;
}

/**
 * Copy the filtered notes as one line (the tune on top of the chords, the bass line under them, or
 * one voice): a copy of the passage holding only those notes, in voice 1, with rests elsewhere.
 */
export function copyFiltered(src: Score, spec: FilterSpec, ids: ReadonlySet<string>, range: Range): Clip | null {
  const score = clone(src);
  const voices = filterVoices(spec);
  let any = false;
  for (const part of score.parts) {
    if (!range.partIds.includes(part.id)) continue;
    for (const m of part.measures) {
      // The line goes in voice 1: the first chosen voice in this bar.
      const source = voices.find((v) => voiceEvents(m, v)) ?? 1;
      const events = (voiceEvents(m, source) ?? [measureRest()]).map((ev) => {
        const picked = ids.has(ev.id) ? matchingPitches(ev, spec) : [];
        if (!picked.length) return toRest(ev);
        any = true;
        return { ...ev, pitches: ev.pitches.filter((_, i) => picked.includes(i)) };
      });
      m.events = events;
      for (const v of VOICES) if (v > 1) setVoiceEvents(m, v, undefined);
    }
  }
  if (!any) return null;
  return copyRange(normalizeSpans(score), { ...range, voice: undefined });
}
