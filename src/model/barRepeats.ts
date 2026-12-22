/**
 * Bar repeat signs (the percent sign, "simile"): a bar of a staff that repeats the bar before it, or
 * a group of two or four bars that repeats the two or four before it.
 *
 * A sign holds no notes. Its bars keep rests, which may carry marks of their own (chord symbols
 * above a repeated bar are common), and what is played is read from the bars before, so editing those
 * changes the repeats too. "Before" always means the bars as written, whatever repeats, endings or
 * jumps do in playback. Making signs is in barRepeatEdits.ts.
 */
import { barCapacities, barNumber, capacityAt, clone, fork, ownPart, remembered, uid } from './score';
import type { BarRepeat, Measure, NoteEvent, Part, Score, TupletRef } from './types';
import { allEvents, EXTRA_VOICES, setVoiceEvents, voiceEvents, voicesOf } from './voices';
import { eventTicks } from './durations';

/** The lengths a sign can have, in bars. */
export const REPEAT_SPANS: readonly BarRepeat['span'][] = [1, 2, 4];

/** A bar written as (part of) a repeat sign. A flag left on a bar that holds notes counts for nothing. */
export const isRepeatBar = remembered((m: Measure) => !!m.barRepeat && allEvents(m).every((e) => !e.pitches.length && !e.tuplet));

const partHasRepeats = remembered((p: Part) => p.measures.some(isRepeatBar));

export function hasBarRepeats(score: Pick<Score, 'parts'>): boolean {
  return score.parts.some(partHasRepeats);
}

export interface RepeatSign {
  span: BarRepeat['span'];
  /** The first bar of the sign. */
  first: number;
}

/** The repeat sign bar `m` of a staff belongs to; null when there is none, or not all of its bars are there. */
export function signAt(part: Pick<Part, 'measures'>, m: number): RepeatSign | null {
  const mark = part.measures[m]?.barRepeat;
  if (!mark) return null;
  const { span } = mark;
  const first = m - mark.at;
  for (let i = 0; i < span; i++) {
    const bar = part.measures[first + i];
    if (!bar || !isRepeatBar(bar) || bar.barRepeat?.span !== span || bar.barRepeat.at !== i) return null;
  }
  return { span, first };
}

/** Whether a sign of `span` bars at bar `first` has bars before it to repeat: as many, in the same movement, of the same lengths. */
export function canRepeat(score: Pick<Score, 'bars'>, first: number, span: number): boolean {
  if (first - span < 0 || first + span > score.bars.length) return false;
  for (let m = first - span + 1; m < first + span; m++) if (score.bars[m].movement) return false;
  const caps = barCapacities(score);
  for (let m = first; m < first + span; m++) if (caps[m] !== caps[m - span]) return false;
  return true;
}

/** The bar whose notes bar `m` plays: a chain of signs leads back to the bar with the notes. Null when `m` is no sign, or has nothing to repeat. */
export function sourceBar(score: Pick<Score, 'bars'>, part: Pick<Part, 'measures'>, m: number): number | null {
  let at = m;
  for (;;) {
    const sign = signAt(part, at);
    if (!sign) return at === m ? null : at;
    if (!canRepeat(score, sign.first, sign.span)) return null;
    at -= sign.span;
  }
}

/** A bar of a sign as it is drawn: the sign, and the number over it (0 for none). */
export interface SignLook extends RepeatSign {
  number: number;
}

/**
 * The signs of a staff, by bar (nothing where there is none). Signs of two and four bars carry their
 * length; in a run of one-bar signs every fourth bar carries a count, the bar with the notes being 1.
 */
export function signLooks(part: Part): (SignLook | undefined)[] {
  if (!partHasRepeats(part)) return [];
  const out: (SignLook | undefined)[] = [];
  let count = 1;
  part.measures.forEach((_, m) => {
    const sign = signAt(part, m);
    count = sign?.span === 1 ? count + 1 : 1;
    if (sign) out[m] = { ...sign, number: sign.span > 1 ? sign.span : count % 4 ? 0 : count };
  });
  return out;
}

/** What a sign says, for the status line and screen readers: "Repeat of bar 1". Null when bar `m` is no sign. */
export function repeatWords(score: Pick<Score, 'bars'>, part: Pick<Part, 'measures'>, m: number): string | null {
  const sign = signAt(part, m);
  if (!sign) return null;
  const from = sourceBar(score, part, sign.first);
  const to = sourceBar(score, part, sign.first + sign.span - 1);
  if (from === null || to === null) return 'Repeat sign with nothing to repeat';
  return from === to ? `Repeat of bar ${barNumber(score, from)}` : `Repeat of bars ${barNumber(score, from)} to ${barNumber(score, to)}`;
}

// --- What a sign plays --------------------------------------------------------------------------

/** Dynamics that set a level, which stays until the next one (not accents such as sfz). */
const LEVELS = new Set(['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff']);
/** Marks said once, not at every repeat. */
const ONCE = ['tempoText', 'exprText', 'lyric', 'lyric2', 'lyric3', 'lyric4', 'lyric5', 'cueLabel'] as const;
/** Marks of a sign's own rests that win over the same marks of the bar repeated. */
const OWN = ['chordSymbol', 'tempoText', 'exprText', 'pizz', 'pedal', 'roman'] as const;
/** Lines that must begin and end inside what is repeated. */
const LINES = [
  ['slurStart', 'slurEnd'],
  ['hairpinStart', 'hairpinEnd'],
  ['octave', 'octaveEnd'],
  ['trillStart', 'trillEnd'],
] as const;

/** The same events with ids of their own, always the same ones for a bar, so nothing downstream sees a repeat change by itself. */
function copyEvents(events: NoteEvent[], m: number): NoteEvent[] {
  const re = (id: string) => `${id.split('~')[0]}~${m}`;
  const tuplet = (t: TupletRef): TupletRef => ({ ...t, id: re(t.id) });
  return events.map((ev) => {
    const out: NoteEvent = { ...ev, id: re(ev.id), pitches: ev.pitches.map((p) => ({ ...p })) };
    if (ev.tuplet) out.tuplet = tuplet(ev.tuplet);
    if (ev.innerTuplets) out.innerTuplets = ev.innerTuplets.map(tuplet);
    if (ev.graces) out.graces = ev.graces.map((g) => ({ ...g, id: re(g.id) }));
    for (const k of ONCE) delete out[k];
    return out;
  });
}

/** Take off the ends of lines whose other end is not in these events (one voice of the bars repeated, in order). */
function dropHalfLines(events: NoteEvent[]): void {
  for (const [start, end] of LINES) {
    let open: NoteEvent | null = null;
    for (const ev of events) {
      if (ev[end] && !open && !(ev[start] && start !== 'slurStart' && start !== 'hairpinStart')) delete ev[end];
      if (ev[end] && open) open = null;
      if (ev[start]) {
        if (open) delete open[start];
        // An octave or trill line may start and end on the same note.
        open = ev[end] && (start === 'octave' || start === 'trillStart') ? null : ev;
      }
    }
    if (open) delete open[start];
  }
}

/** The bars a sign plays. `before` are the bars repeated, `own` the sign's own bars, `first` the index of its first bar. */
function repeated(before: Measure[], own: Measure[], first: number, caps: readonly number[], runsOn: boolean, ownMarksOnly: boolean): Measure[] {
  const out = before.map((src, i): Measure => {
    const bar: Measure = { events: copyEvents(src.events, first + i) };
    for (const v of EXTRA_VOICES) {
      const events = voiceEvents(src, v);
      if (events) setVoiceEvents(bar, v, copyEvents(events, first + i));
    }
    if (src.slash) bar.slash = src.slash;
    const { clef, clefChanges, ossia, pencil } = own[i];
    Object.assign(bar, clef && { clef }, clefChanges && { clefChanges }, ossia && { ossia }, pencil && { pencil });
    return bar;
  });
  const all = out.flatMap(allEvents);
  if (ownMarksOnly) for (const ev of all) for (const k of ['chordSymbol', 'roman', 'pizz'] as const) delete ev[k];
  // A level or a pizz. set once in the bars repeated is still in force: only marks that change on the way are said again.
  const levels = all.filter((e) => e.dynamic);
  if (levels.length === 1 && LEVELS.has(levels[0].dynamic as string) && !all.some((e) => e.hairpinStart)) delete levels[0].dynamic;
  const plucked = all.filter((e) => e.pizz);
  if (plucked.length === 1) delete plucked[0].pizz;
  for (const v of [1, ...EXTRA_VOICES] as const) {
    const lane = out.flatMap((bar) => voiceEvents(bar, v) ?? []);
    dropHalfLines(lane);
    const last = lane[lane.length - 1];
    if (last && !runsOn) {
      delete last.tie;
      delete last.gliss;
      if (last.gtr?.slide || last.gtr?.hopo) {
        last.gtr = { ...last.gtr };
        delete last.gtr.slide;
        delete last.gtr.hopo;
      }
    }
  }
  out.forEach((bar, i) => addOwnMarks(bar, own[i], caps[first + i]));
  return out;
}

/** Ends the ids of the rests that carry a sign's own marks in a spare voice. */
export const OWN_REST = '~own';

/** Put the marks on a sign's own rests over the bar it plays. */
function addOwnMarks(bar: Measure, own: Measure, cap: number): void {
  const marks: { tick: number; ev: NoteEvent }[] = [];
  for (const { events } of voicesOf(own)) {
    let tick = 0;
    for (const ev of events) {
      if (OWN.some((k) => ev[k])) marks.push({ tick, ev });
      tick += eventTicks(ev, cap);
    }
  }
  if (!marks.length) return;
  // Chords written over the sign replace the chords repeated, all of them: they are the chords of this bar.
  for (const k of ['chordSymbol', 'roman', 'pedal'] as const) {
    if (marks.some((mk) => mk.ev[k])) for (const ev of allEvents(bar)) delete ev[k];
  }
  const homeless: typeof marks = [];
  for (const mark of marks) {
    let home: NoteEvent | undefined;
    for (const { events } of voicesOf(bar)) {
      let tick = 0;
      for (const ev of events) {
        if (tick === mark.tick) home ??= ev;
        tick += eventTicks(ev, cap);
      }
    }
    if (home) give(home, mark.ev);
    else homeless.push(mark);
  }
  if (!homeless.length) return;
  // A mark between two notes: it goes on the sign's own rests, in a voice the bar does not use.
  const spare = EXTRA_VOICES.find((v) => !voiceEvents(bar, v));
  if (!spare) return;
  const lost = new Set(homeless.map((h) => h.ev.id));
  setVoiceEvents(
    bar,
    spare,
    own.events.map((ev) => {
      const rest: NoteEvent = { id: `${ev.id}${OWN_REST}`, base: ev.base, dots: ev.dots, pitches: [], ...(ev.measureRest ? { measureRest: true } : {}) };
      if (lost.has(ev.id)) give(rest, ev);
      return rest;
    }),
  );
}

function give(to: NoteEvent, from: NoteEvent): void {
  for (const k of OWN) if (from[k]) Object.assign(to, { [k]: from[k] });
}

/** A staff with every sign that has something to repeat replaced by what it plays. */
export function playedPart(score: Pick<Score, 'bars'>, part: Part, ownMarksOnly = false): Part {
  if (!partHasRepeats(part)) return part;
  const caps = barCapacities(score);
  const measures = [...part.measures];
  for (let m = 0; m < measures.length; m++) {
    const sign = signAt(part, m);
    if (!sign || sign.first !== m) continue;
    const { span } = sign;
    if (!canRepeat(score, m, span)) continue;
    const next = signAt(part, m + span);
    const runsOn = next?.span === span && next.first === m + span && canRepeat(score, m + span, span);
    repeated(measures.slice(m - span, m), part.measures.slice(m, m + span), m, caps, runsOn, ownMarksOnly).forEach((bar, i) => (measures[m + i] = bar));
    m += span - 1;
  }
  return { ...part, measures };
}

/**
 * The score with every repeat sign turned into the notes it stands for: what playback, exports and
 * copying read. The same score when it has no signs. With `ownMarksOnly` the chord symbols and the
 * like over a sign are only those written over it, as they are seen on the page (for files that hold
 * the sign and its notes).
 */
export function playedRepeats(score: Score, ownMarksOnly = false): Score {
  if (!hasBarRepeats(score)) return score;
  return { ...score, parts: score.parts.map((p) => playedPart(score, p, ownMarksOnly)) };
}

// --- Taking signs off, and writing them out -------------------------------------------------------

/** Whether any bar of a staff is marked as a sign, whole or not. */
export const flagged = remembered((p: Part) => p.measures.some((m) => m.barRepeat));

/** Bars `from` to `to`, stretched to whole signs where they begin or end inside one. */
export function wholeSigns(part: Part, from: number, to: number): [number, number] {
  const a = signAt(part, from);
  const b = signAt(part, to);
  return [a ? a.first : from, b ? b.first + b.span - 1 : to];
}

/** Take the signs off bars `from` to `to` of the given staves (whole signs), leaving empty bars with their own marks. */
export function clearBarRepeats(src: Score, partIds: string[], from: number, to: number): { score: Score; removed: number } {
  return changeSigns(src, partIds, from, to, (_, __, measure) => {
    const out = { ...measure };
    delete out.barRepeat;
    return out;
  });
}

/** "Write out the repeats": the signs on bars `from` to `to` of the given staves become the notes they play. */
export function writeOutRepeats(src: Score, partIds: string[], from: number, to: number): { score: Score; removed: number } {
  const played = playedRepeats(src);
  return changeSigns(src, partIds, from, to, (pi, m, measure) => (sourceBar(src, src.parts[pi], m) === null ? measure : written(played.parts[pi].measures[m], measure, capacityAt(src, m))));
}

function changeSigns(src: Score, partIds: string[], from: number, to: number, change: (partIdx: number, m: number, measure: Measure) => Measure): { score: Score; removed: number } {
  const score = fork(src);
  let removed = 0;
  src.parts.forEach((part, pi) => {
    if (!partIds.includes(part.id)) return;
    const [a, b] = wholeSigns(part, from, to);
    for (let m = a; m <= b; m++) {
      const measure = part.measures[m];
      if (!measure?.barRepeat) continue;
      const next = change(pi, m, measure);
      if (next === measure) continue;
      ownPart(score, pi).measures[m] = next;
      removed += 1;
    }
  });
  return { score, removed };
}

/** A bar a sign plays, as a bar of its own: new ids (the first event keeps the sign's, so the cursor stays on the bar). */
export function written(played: Measure, sign: Measure, cap: number): Measure {
  const out = clone(played);
  const ids = new Map<string, string>();
  const fresh = (id: string) => ids.get(id) ?? (ids.set(id, uid()), ids.get(id) as string);
  ids.set(out.events[0].id, sign.events[0].id);
  // Marks of the sign that fall between two notes go to the note sounding then: rests alone do not keep a voice.
  const spare = EXTRA_VOICES.find((v) => voiceEvents(out, v)?.every((e) => e.id.endsWith(OWN_REST)));
  if (spare) {
    let tick = 0;
    for (const own of voiceEvents(out, spare) ?? []) {
      let pos = 0;
      const home = out.events.find((e) => (pos += eventTicks(e, cap)) > tick);
      if (home) for (const k of OWN) if (own[k] && !home[k]) Object.assign(home, { [k]: own[k] });
      tick += eventTicks(own, cap);
    }
    setVoiceEvents(out, spare, undefined);
  }
  for (const ev of allEvents(out)) {
    ev.id = fresh(ev.id);
    if (ev.tuplet) ev.tuplet.id = fresh(ev.tuplet.id);
    for (const t of ev.innerTuplets ?? []) t.id = fresh(t.id);
    for (const g of ev.graces ?? []) g.id = fresh(g.id);
  }
  return out;
}

/**
 * Before bars `from` to `to` (not included) change their length: signs in them that repeat bars
 * outside, and signs outside that repeat bars in them, become notes, as they could not follow.
 */
export function unlinkRepeats(src: Score, from: number, to: number): Score {
  const inside = (m: number) => m >= from && m < to;
  let score = src;
  for (const part of src.parts) {
    if (!flagged(part)) continue;
    for (let m = 0; m < part.measures.length; m++) {
      const sign = signAt(part, m);
      if (!sign) continue;
      const bars = Array.from({ length: sign.span * 2 }, (_, i) => sign.first - sign.span + i);
      // Later signs are written out from the score as it was: writing out one changes nothing they play.
      if (bars.some(inside) && !bars.every(inside)) score = writeOutRepeats(score, [part.id], m, m).score;
      m = sign.first + sign.span - 1;
    }
  }
  return score;
}
