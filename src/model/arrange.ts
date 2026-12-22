/**
 * Arranging and transforming a selected passage, as in Sibelius's Arrange and transformation
 * plug-ins:
 *  - Explode: the chords of one staff spread top-down over several staves.
 *  - Reduce: the notes of several staves combined into chords on one staff (or a piano's two).
 *  - Invert, Retrograde, Double and Halve note values, and diatonic transposition.
 *
 * Everything here is pure. A function takes a score and a range and returns the new score with the
 * range it now covers (and a short report when something had to be approximated), or a sentence
 * saying why it cannot be done. Pitches are concert pitch, as everywhere in the model.
 *
 * The rhythm-changing tools copy the passage as a clip (range.ts), rewrite the clip and paste it
 * back, so bars stay exactly full and notes that now cross a barline are tied over it.
 */
import { BASES, GRID, durTicks, scaleByTuplets } from './durations';
import { deleteBar, insertBar } from './edit';
import { diatonic, fromDiatonic, keyAlter, midi, samePitch, sortPitches, spellMidi } from './pitch';
import {
  absTick,
  clipSpan,
  copyRange,
  endAt,
  pasteClip,
  posAt,
  rangeNotes,
  rangeSteps,
  spellChromatic,
  type Clip,
  type ClipNote,
  type ClipStaff,
  type Range,
} from './range';
import { capacityAt, clone, keyAt } from './score';
import type { DurationBase, GraceNote, HairpinKind, Pitch, Score, VoiceNo } from './types';
import { VOICES, voiceEvents } from './voices';

/** A finished arrangement: the new score, the passage it now fills, and a note on anything approximated. */
export interface ArrangeResult {
  score: Score;
  range: Range;
  report?: string;
}

/** What went wrong, in a sentence for the user. */
export type ArrangeError = string;

type Member = NonNullable<ClipNote['tuplet']>['members'][number];
type Mark = ClipNote | Member;

const NO_NOTES = 'There are no notes in the selection to change.';
const TOO_FAR = 'Some notes would go too high or too low.';

const byPitchDown = (a: Pitch, b: Pitch) => midi(b) - midi(a) || diatonic(b) - diatonic(a);

function union(a: Pitch[], b: Pitch[]): Pitch[] {
  const out = [...a];
  for (const p of b) if (!out.some((q) => samePitch(p, q))) out.push(clone(p));
  return sortPitches(out);
}

const inOctaves = (p: Pitch) => p.octave >= 0 && p.octave <= 8;

/** Copy a passage, with the absolute span the clip covers (wider than the range when it cuts a tuplet). */
function copyAt(score: Score, r: Range): { clip: Clip; start: number; end: number } {
  const { start, end } = clipSpan(score, r);
  return { clip: copyRange(score, r), start, end };
}

const hasPitches = (n: ClipNote) => n.pitches.length > 0 || !!n.tuplet?.members.some((m) => m.pitches.length);

/** Every note (and tuplet member) of a lane, in time order, with where it starts and ends. */
interface Atom {
  mark: Mark;
  start: number;
  end: number;
}

function memberLen(n: ClipNote, m: Member): number {
  const t = n.tuplet as NonNullable<ClipNote['tuplet']>;
  return scaleByTuplets(durTicks(m.base, m.dots), [{ actual: t.actual, normal: t.normal }, ...(m.inner ?? [])]);
}

function atomsOf(notes: ClipNote[]): Atom[] {
  const out: Atom[] = [];
  for (const n of [...notes].sort((a, b) => a.at - b.at)) {
    if (!n.tuplet) {
      out.push({ mark: n, start: n.at, end: n.at + n.len });
      continue;
    }
    let t = n.at;
    for (const m of n.tuplet.members) {
      const len = memberLen(n, m);
      out.push({ mark: m, start: t, end: t + len });
      t += len;
    }
  }
  return out;
}

/** The absolute start of each bar boundary from `start` to `end`, in clip coordinates (0 = start). */
function barBounds(score: Score, start: number, end: number): [number, number][] {
  const out: [number, number][] = [];
  const first = posAt(score, start).bar;
  for (let m = first; ; m++) {
    const a = absTick(score, m, 0);
    if (a >= end) break;
    const b = a + capacityAt(score, m);
    out.push([Math.max(a, start) - start, Math.min(b, end) - start]);
    if (m > score.bars.length + 1000) break;
  }
  return out;
}

/** How many tuplets of a clip would cross a barline if pasted at `start` (pasting leaves those out). */
function tupletsCrossing(score: Score, clip: Clip, start: number): number {
  let count = 0;
  for (const staff of clip.staves) {
    for (const ln of staff.lanes) {
      for (const n of ln.notes) {
        if (!n.tuplet) continue;
        const p = posAt(score, start + n.at);
        if (p.tick + n.len > capacityAt(score, p.bar)) count += 1;
      }
    }
  }
  return count;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A range over staves `ids` (widened to every staff between the first and last of them). */
function spanRange(score: Score, ids: string[], start: number, end: number, voice?: VoiceNo): Range {
  const idx = ids.map((id) => score.parts.findIndex((p) => p.id === id)).filter((i) => i >= 0);
  const lo = Math.min(...idx);
  const hi = Math.max(...idx);
  const from = posAt(score, start);
  const to = endAt(score, end);
  return {
    fromBar: from.bar,
    fromTick: from.tick,
    toBar: to.bar,
    toTick: to.tick,
    partIds: score.parts.slice(lo, hi + 1).map((p) => p.id),
    ...(voice ? { voice } : {}),
  };
}

/**
 * A tie only holds where the next note shares a pitch. After pitches change in place, drop the ties
 * that no longer do, from the bar before the passage to its last bar.
 */
function tidyTies(score: Score, r: Range): void {
  for (const part of score.parts) {
    if (!r.partIds.includes(part.id)) continue;
    for (const voice of VOICES) {
      for (let m = Math.max(0, r.fromBar - 1); m <= r.toBar && m < part.measures.length; m++) {
        const events = voiceEvents(part.measures[m], voice);
        events?.forEach((ev, i) => {
          if (!ev.tie) return;
          const next = i + 1 < events.length ? events[i + 1] : part.measures[m + 1] && voiceEvents(part.measures[m + 1], voice)?.[0];
          if (!next || !ev.pitches.some((p) => next.pitches.some((q) => samePitch(p, q)))) delete ev.tie;
        });
      }
    }
  }
}

// --- Explode -------------------------------------------------------------------------------------

/**
 * Which notes of an n-note chord (counted from the top) go to staff `j` of `k`. With as many notes
 * as staves, one each; with fewer, notes are doubled (2 notes on 4 staves: top, top, bottom,
 * bottom); with more, the extra notes stack as chords on the upper staves.
 */
export function explodeShare(n: number, k: number, j: number): number[] {
  if (n <= 0 || k <= 0) return [];
  if (n <= k) return [Math.floor((j * n) / k)];
  const base = Math.floor(n / k);
  const extra = n % k;
  const from = j * base + Math.min(j, extra);
  const count = base + (j < extra ? 1 : 0);
  return Array.from({ length: count }, (_, i) => from + i);
}

function pick(pitches: Pitch[], k: number, j: number): Pitch[] {
  const sorted = [...pitches].sort(byPitchDown);
  return sortPitches(explodeShare(sorted.length, k, j).map((i) => clone(sorted[i])));
}

/** Marks that belong to the music as a whole, not to each player: kept on the top staff only. */
const TOP_ONLY = ['lyric', 'lyric2', 'lyric3', 'lyric4', 'lyric5', 'chordSymbol', 'tempoText', 'pedal', 'fingering', 'stringNo'] as const;

function stripTopOnly(m: Mark): void {
  for (const key of TOP_ONLY) delete (m as unknown as Record<string, unknown>)[key];
}

function explodeGraces(graces: GraceNote[] | undefined, k: number, j: number): GraceNote[] | undefined {
  return graces?.map((g) => ({ ...g, pitches: pick(g.pitches, k, j) }));
}

function explodeNote(src: ClipNote, k: number, j: number): ClipNote {
  const n = clone(src);
  const apply = (m: Mark) => {
    if (m.pitches.length) m.pitches = pick(m.pitches, k, j);
    if (m.graces) m.graces = explodeGraces(m.graces, k, j);
    if (j > 0) stripTopOnly(m);
  };
  apply(n);
  n.tuplet?.members.forEach(apply);
  return n;
}

/**
 * Explode the chords of the range's top staff onto `targetIds` (which may include that staff):
 * what was on the target staves over the passage is replaced.
 */
export function explode(src: Score, r: Range, targetIds: string[]): ArrangeResult | ArrangeError {
  const sourceId = r.partIds[0];
  const targets = src.parts.filter((p) => targetIds.includes(p.id)).map((p) => p.id);
  if (!targets.length) return 'Choose at least one staff to explode onto.';
  const { clip, start, end } = copyAt(src, { ...r, partIds: [sourceId] });
  const staff = clip.staves[0];
  if (!staff || !staff.lanes.some((l) => l.notes.some(hasPitches))) return NO_NOTES;
  const k = targets.length;
  const lanes = (j: number): ClipStaff['lanes'] =>
    (r.voice ? [r.voice] : VOICES).map((voice) => ({
      voice,
      notes: (staff.lanes.find((l) => l.voice === voice)?.notes ?? []).map((n) => explodeNote(n, k, j)).filter((n) => j === 0 || hasPitches(n)),
    }));
  const out: Clip = { ...clip, staves: targets.map((_, j) => ({ ...staff, lanes: lanes(j) })) };
  const res = pasteClip(src, out, targets, posAt(src, start), r.voice);
  if (!res) return NO_NOTES;
  let most = 0;
  for (const ln of staff.lanes) for (const a of atomsOf(ln.notes)) most = Math.max(most, a.mark.pitches.length);
  const report =
    most > k
      ? `Chords of up to ${most} notes went onto ${plural(k, 'staff', 'staves')}: the extra notes are stacked as chords on the upper staves.`
      : undefined;
  return { score: res.score, range: spanRange(res.score, [sourceId, ...targets], start, end, r.voice), ...(report ? { report } : {}) };
}

// --- Reduce --------------------------------------------------------------------------------------

/** The rhythm of a note or tuplet, to tell whether two can share a chord. */
function shapeKey(n: ClipNote): string {
  if (!n.tuplet) return `n${n.len}`;
  const ids = new Map<string, number>();
  const inner = (m: Member) => (m.inner ?? []).map((i) => `${ids.get(i.id) ?? (ids.set(i.id, ids.size), ids.size - 1)}:${i.actual}/${i.normal}`).join(',');
  return `t${n.tuplet.actual}/${n.tuplet.normal}:${n.tuplet.members.map((m) => `${m.base}${m.dots}[${inner(m)}]`).join(' ')}`;
}

const overlaps = (a: ClipNote, b: ClipNote) => a.at < b.at + b.len && b.at < a.at + a.len;

/** Add one note's pitches (and the marks the chord lacks) to another of the same rhythm. */
function mergeInto(into: Mark, from: Mark): void {
  into.pitches = union(into.pitches, from.pitches);
  if (from.tie && from.pitches.length) into.tie = true;
  if (from.artics?.length) into.artics = [...new Set([...(into.artics ?? []), ...from.artics])];
  if (!into.dynamic && from.dynamic) into.dynamic = from.dynamic;
  if (!into.graces?.length && from.graces?.length) into.graces = clone(from.graces);
}

function mergeNote(into: ClipNote, from: ClipNote): void {
  mergeInto(into, from);
  if (into.tuplet && from.tuplet) into.tuplet.members.forEach((m, i) => mergeInto(m, from.tuplet!.members[i]));
}

/** A layer: notes that can sound as one voice (same rhythm wherever they overlap). */
type Layer = ClipNote[];

function fits(layer: Layer, n: ClipNote): boolean {
  return layer.every((l) => !overlaps(l, n) || (l.at === n.at && l.len === n.len && shapeKey(l) === shapeKey(n)));
}

function addToLayer(layer: Layer, n: ClipNote): void {
  const same = layer.find((l) => l.at === n.at && l.len === n.len);
  if (same) mergeNote(same, n);
  else layer.push(clone(n));
}

/** A note's marks without its rhythm, to rebuild it with another one. */
function withoutRhythm(m: Mark): Omit<ClipNote, 'at' | 'len' | 'pitches'> {
  const out = clone(m) as unknown as Record<string, unknown>;
  for (const key of ['tuplet', 'inner', 'base', 'dots', 'at', 'len', 'pitches']) delete out[key];
  return out as Omit<ClipNote, 'at' | 'len' | 'pitches'>;
}

/** Force a note into the first two layers: into the chord sounding at its start, or into a gap. */
function force(layers: Layer[], n: ClipNote, barEnd: number): 'merged' | 'dropped' {
  const atoms = n.tuplet ? atomsOf([n]).filter((a) => a.mark.pitches.length) : [{ mark: n as Mark, start: n.at, end: n.at + n.len }];
  let dropped = false;
  for (const atom of atoms) {
    let done = false;
    for (const layer of layers.slice(0, 2)) {
      const host = layer.find((l) => l.at <= atom.start && atom.start < l.at + l.len);
      if (!host) continue;
      const target = host.tuplet ? atomsOf([host]).find((a) => a.start <= atom.start && atom.start < a.end)?.mark : host;
      if (!target) continue;
      target.pitches = union(target.pitches, atom.mark.pitches);
      done = true;
      break;
    }
    if (done) continue;
    // Nothing sounds there: put the note in the gap, cut short at the next note.
    for (const layer of layers.slice(0, 2)) {
      const next = Math.min(barEnd, ...layer.filter((l) => l.at > atom.start).map((l) => l.at));
      if (n.tuplet && atom.start === n.at && n.at + n.len <= next && atoms.length === n.tuplet.members.filter((m) => m.pitches.length).length) {
        layer.push(clone(n));
        return 'merged';
      }
      const len = Math.floor((Math.min(atom.end, next) - atom.start) / GRID) * GRID;
      if (len <= 0 || atom.start % GRID !== 0) continue;
      const marks = withoutRhythm(atom.mark);
      layer.push({ ...clone(marks), at: atom.start, len, pitches: clone(atom.mark.pitches) });
      done = true;
      break;
    }
    if (!done) dropped = true;
  }
  return dropped ? 'dropped' : 'merged';
}

const meanPitch = (layer: Layer) => {
  const all = atomsOf(layer).flatMap((a) => a.mark.pitches.map(midi));
  return all.length ? all.reduce((s, x) => s + x, 0) / all.length : 0;
};

/** Keep only the pitches `keep` allows; a note left with none becomes a rest (or goes). */
function filterPitches(notes: ClipNote[], keep: (p: Pitch) => boolean, moments = false): ClipNote[] {
  const out: ClipNote[] = [];
  for (const src of notes) {
    const n = clone(src);
    const f = (m: Mark) => {
      const had = m.pitches.length > 0;
      m.pitches = m.pitches.filter(keep);
      if (had && !m.pitches.length) {
        for (const key of Object.keys(m) as (keyof Mark)[]) {
          if (!['base', 'dots', 'pitches', 'inner', 'at', 'len', 'tuplet'].includes(key)) delete (m as unknown as Record<string, unknown>)[key];
        }
      }
    };
    f(n);
    n.tuplet?.members.forEach(f);
    if (hasPitches(n) || (moments && !hasPitches(src))) out.push(n);
  }
  return out;
}

/**
 * Reduce the staves of the range onto one staff (or two: `targetIds` of a piano, split at middle C).
 * Notes in the same rhythm become chords; different rhythms go in voices 1 and 2. Where more than
 * two rhythms sound at once, the extra notes join the chord sounding at their start (or fill a
 * gap), and the report says how many.
 */
export function reduce(src: Score, r: Range, targetIds: string[]): ArrangeResult | ArrangeError {
  const targets = src.parts.filter((p) => targetIds.includes(p.id)).map((p) => p.id).slice(0, 2);
  if (!targets.length) return 'Choose a staff to reduce onto.';
  const whole: Range = { ...r, voice: undefined };
  const { clip, start, end } = copyAt(src, whole);
  const streams = clip.staves.flatMap((s) => s.lanes.map((l) => l.notes));
  if (!streams.some((s) => s.some(hasPitches))) return NO_NOTES;
  const bars: Layer[][] = [];
  let approximated = 0;
  let dropped = 0;
  for (const [a, b] of barBounds(src, start, end)) {
    const layers: Layer[] = [];
    const moments: ClipNote[] = [];
    const extra: ClipNote[] = [];
    for (const stream of streams) {
      const here = stream.filter((n) => n.at >= a && n.at < b);
      const notes = here.filter(hasPitches);
      moments.push(...here.filter((n) => !hasPitches(n)));
      if (!notes.length) continue;
      const layer = layers.find((l) => notes.every((n) => fits(l, n)));
      if (layer) notes.forEach((n) => addToLayer(layer, n));
      else if (layers.length < 2) layers.push(clone(notes));
      else extra.push(...notes);
    }
    for (const n of extra) {
      if (force(layers, n, b) === 'dropped') dropped += 1;
      else approximated += 1;
    }
    layers.sort((x, y) => meanPitch(y) - meanPitch(x));
    // Chord symbols, tempo text and the like on rests: kept where the top voice is resting.
    for (const m of moments) {
      if (!layers[0]) layers.push([]);
      const same = layers[0].find((l) => l.at === m.at);
      if (same) Object.assign(same, { ...m, ...same, pitches: same.pitches, at: same.at, len: same.len });
      else if (!layers[0].some((l) => overlaps(l, m))) layers[0].push(clone(m));
    }
    bars.push(layers);
  }
  // Each staff, bar by bar: the higher of its two lines in voice 1, and a lone line always in voice 1.
  const staffFor = (keep: (p: Pitch) => boolean, base: ClipStaff, moments: boolean): ClipStaff => {
    const voice1: ClipNote[] = [];
    const voice2: ClipNote[] = [];
    for (const layers of bars) {
      const lines = layers.map((l) => filterPitches(l, keep, moments)).filter((l) => l.length);
      const pitched = lines.filter((l) => l.some(hasPitches));
      const ordered = pitched.length === 2 ? pitched.sort((x, y) => meanPitch(y) - meanPitch(x)) : pitched;
      // Chord symbols and the like over rests stay in voice 1.
      const loose = lines.flatMap((l) => (pitched.includes(l) ? [] : l));
      if (!ordered.length && loose.length) ordered.push(loose);
      else if (loose.length) ordered[0] = [...ordered[0], ...loose.filter((m) => !ordered[0].some((n) => overlaps(n, m)))];
      voice1.push(...(ordered[0] ?? []));
      voice2.push(...(ordered[1] ?? []));
    }
    const sort = (notes: ClipNote[]) => notes.sort((x, y) => x.at - y.at);
    return { ...base, lanes: VOICES.map((voice) => ({ voice, notes: voice === 1 ? sort(voice1) : voice === 2 ? sort(voice2) : [] })) };
  };
  const base = clip.staves[0];
  // Chord symbols, tempo text and the like on rests stay on the upper staff only.
  const staves = targets.length === 2 ? [staffFor((p) => midi(p) >= 60, base, true), staffFor((p) => midi(p) < 60, base, false)] : [staffFor(() => true, base, true)];
  const res = pasteClip(src, { ...clip, voice: undefined, staves }, targets, posAt(src, start));
  if (!res) return NO_NOTES;
  const parts: string[] = [];
  if (approximated) parts.push(`${plural(approximated, 'note')} in a third rhythm joined the chord sounding at their start or filled a rest`);
  if (dropped) parts.push(`${plural(dropped, 'note')} had no room and ${dropped === 1 ? 'was' : 'were'} left out`);
  const report = parts.length ? `${parts.join('; ')}.`.replace(/^./, (c) => c.toUpperCase()) : undefined;
  return { score: res.score, range: spanRange(res.score, targets, start, end), ...(report ? { report } : {}) };
}

// --- Invert --------------------------------------------------------------------------------------

export interface InvertOptions {
  /** The pitch to mirror around: the first note of each staff, or one pitch for all. */
  around: 'first' | Pitch;
  /** Diatonically (by scale steps in the key, mirroring accidentals) or chromatically (by semitones). */
  diatonic: boolean;
}

/** Mirror one pitch around a pivot. */
export function invertPitch(p: Pitch, pivot: Pitch, opts: { diatonic: boolean; key: number; pivotKey: number }): Pitch {
  if (opts.diatonic) {
    const moved = fromDiatonic(2 * diatonic(pivot) - diatonic(p), opts.key);
    const offset = p.alter - keyAlter(p.step, opts.key);
    const pivotOffset = pivot.alter - keyAlter(pivot.step, opts.pivotKey);
    const alter = moved.alter + 2 * pivotOffset - offset;
    // Quarter-tones past a double sharp or flat are respelled, so they stay quarter-tones.
    if (!Number.isInteger(alter) && Math.abs(alter) > 2) return spellMidi(midi({ ...moved, alter }), opts.key);
    return { ...moved, alter: Math.max(-2, Math.min(2, alter)) };
  }
  const note = 2 * midi(pivot) - midi(p);
  return spellChromatic(note, opts.key, note >= midi(pivot) ? 1 : -1);
}

/** Invert every note of the passage (and its grace notes). */
export function invert(src: Score, r: Range, opts: InvertOptions): ArrangeResult | ArrangeError {
  const score = clone(src);
  const notes = rangeNotes(score, r);
  if (!notes.length) return NO_NOTES;
  // The first note of each staff (the lower voice first at the same moment): its top pitch.
  const firsts = new Map<number, { pitch: Pitch; key: number; at: number }>();
  for (const n of notes) {
    const at = absTick(score, n.measureIdx, n.tick);
    const best = firsts.get(n.partIdx);
    if (!best || at < best.at) firsts.set(n.partIdx, { pitch: [...n.event.pitches].sort(byPitchDown)[0], key: keyAt(score, n.measureIdx), at });
  }
  for (const n of notes) {
    const key = keyAt(score, n.measureIdx);
    const first = firsts.get(n.partIdx) as { pitch: Pitch; key: number };
    const pivot = opts.around === 'first' ? first.pitch : opts.around;
    const pivotKey = opts.around === 'first' ? first.key : key;
    const move = (p: Pitch) => invertPitch(p, pivot, { diatonic: opts.diatonic, key, pivotKey });
    n.event.pitches = sortPitches(n.event.pitches.map(move));
    for (const g of n.event.graces ?? []) g.pitches = sortPitches(g.pitches.map(move));
  }
  const ok = notes.every((n) => n.event.pitches.every(inOctaves) && (n.event.graces ?? []).every((g) => g.pitches.every(inOctaves)));
  if (!ok) return TOO_FAR;
  tidyTies(score, r);
  return { score, range: r };
}

// --- Retrograde ----------------------------------------------------------------------------------

/**
 * Retrograde, pitches only: the rhythm stays and the notes take the pitches backwards. A run of tied
 * notes counts as one note.
 */
function retrogradePitches(src: Score, r: Range): ArrangeResult | ArrangeError {
  const score = clone(src);
  const notes = rangeNotes(score, r);
  if (!notes.length) return NO_NOTES;
  const lanes = new Map<string, typeof notes>();
  for (const n of notes) lanes.set(`${n.partIdx}:${n.voice}`, [...(lanes.get(`${n.partIdx}:${n.voice}`) ?? []), n]);
  for (const lane of lanes.values()) {
    const chains: (typeof notes)[] = [];
    lane.forEach((n, i) => {
      const prev = lane[i - 1];
      const tiedIn = !!prev?.event.tie && prev.event.pitches.some((p) => n.event.pitches.some((q) => samePitch(p, q)));
      if (tiedIn) chains[chains.length - 1].push(n);
      else chains.push([n]);
    });
    const pitches = chains.map((c) => clone(c[0].event.pitches)).reverse();
    chains.forEach((c, i) => c.forEach((n) => (n.event.pitches = clone(pitches[i]))));
  }
  tidyTies(score, r);
  return { score, range: r };
}

const FLIP: Record<HairpinKind, HairpinKind> = { cresc: 'dim', dim: 'cresc' };

/** Reverse a lane in time inside a span of `length` ticks: ties, slurs, hairpins and glissandi turn round with it. */
export function reverseLane(notes: ClipNote[], length: number): ClipNote[] {
  const out = clone(notes);
  const atoms = atomsOf(out);
  const next = (i: number) => (atoms[i + 1] && atoms[i + 1].start === atoms[i].end && atoms[i + 1].mark.pitches.length ? atoms[i + 1] : null);
  const ties: number[] = [];
  const glisses: [number, NonNullable<Mark['gliss']>][] = [];
  const hairpins: [number, number, HairpinKind][] = [];
  let open: [number, HairpinKind] | null = null;
  atoms.forEach((a, i) => {
    const m = a.mark;
    if (m.tie && next(i)) ties.push(i);
    if (m.gliss && next(i)) glisses.push([i, m.gliss]);
    if (m.hairpinStart) open = [i, m.hairpinStart];
    if (m.hairpinEnd && open) {
      hairpins.push([open[0], i, open[1]]);
      open = null;
    }
  });
  for (const { mark: m } of atoms) {
    delete m.tie;
    delete m.gliss;
    delete m.hairpinStart;
    delete m.hairpinEnd;
    const { slurStart, slurEnd } = m;
    delete m.slurStart;
    delete m.slurEnd;
    if (slurEnd) m.slurStart = true;
    if (slurStart) m.slurEnd = true;
  }
  for (const i of ties) atoms[i + 1].mark.tie = true;
  for (const [i, style] of glisses) atoms[i + 1].mark.gliss = style;
  for (const [a, b, kind] of hairpins) {
    atoms[b].mark.hairpinStart = FLIP[kind];
    atoms[a].mark.hairpinEnd = true;
  }
  for (const n of out) {
    n.at = length - n.at - n.len;
    if (n.tuplet) {
      const pair = n.tuplet.members[0].tremolo2;
      n.tuplet.members.reverse();
      if (pair) {
        for (const m of n.tuplet.members) delete m.tremolo2;
        n.tuplet.members[0].tremolo2 = pair;
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Retrograde: the passage backwards, pitches only (`rhythm` false) or pitches and rhythm. */
export function retrograde(src: Score, r: Range, rhythm: boolean): ArrangeResult | ArrangeError {
  if (!rhythm) return retrogradePitches(src, r);
  const { clip, start, end } = copyAt(src, r);
  if (!clip.staves.some((s) => s.lanes.some((l) => l.notes.some(hasPitches)))) return NO_NOTES;
  const out: Clip = { ...clip, staves: clip.staves.map((s) => ({ ...s, lanes: s.lanes.map((l) => ({ ...l, notes: reverseLane(l.notes, clip.length) })) })) };
  const lost = tupletsCrossing(src, out, start);
  const res = pasteClip(src, out, r.partIds, posAt(src, start), r.voice);
  if (!res) return NO_NOTES;
  const report = lost ? `${plural(lost, 'tuplet')} would cross a barline backwards and ${lost === 1 ? 'was' : 'were'} left out. Select whole bars to keep them.` : undefined;
  return { score: res.score, range: spanRange(res.score, r.partIds, start, end, r.voice), ...(report ? { report } : {}) };
}

// --- Double and halve note values -----------------------------------------------------------------


function scaleBase(base: DurationBase, factor: 2 | 0.5): DurationBase | null {
  const i = BASES.indexOf(base) + (factor === 2 ? -1 : 1);
  return BASES[i] ?? null;
}

/** Tied notes of the same pitches, one after the other, as one long note (pasting splits it again at barlines). */
function joinTies(notes: ClipNote[]): ClipNote[] {
  const out: ClipNote[] = [];
  for (const n of [...notes].sort((a, b) => a.at - b.at)) {
    const prev = out[out.length - 1];
    const same = (a: Pitch[], b: Pitch[]) => a.length === b.length && a.every((p) => b.some((q) => samePitch(p, q)));
    if (prev && !prev.tuplet && !n.tuplet && prev.tie && prev.at + prev.len === n.at && n.pitches.length && same(prev.pitches, n.pitches)) {
      prev.len += n.len;
      if (n.tie) prev.tie = true;
      else delete prev.tie;
      if (n.slurEnd) prev.slurEnd = true;
      if (n.hairpinEnd) prev.hairpinEnd = true;
      if (n.gliss) prev.gliss = n.gliss;
      continue;
    }
    out.push(clone(n));
  }
  return out;
}

/** Scale one lane's rhythm; null when a value has no note value twice (or half) as long. */
function scaleLane(notes: ClipNote[], factor: 2 | 0.5): ClipNote[] | null {
  const out: ClipNote[] = [];
  for (const src of joinTies(notes)) {
    const n = clone(src);
    n.at *= factor;
    n.len *= factor;
    if (n.tuplet) {
      for (const m of n.tuplet.members) {
        const base = scaleBase(m.base, factor);
        if (!base) return null;
        m.base = base;
        // 64th notes: not in every tuplet (in a quadruplet they would land between ticks).
        if (!Number.isInteger(scaleByTuplets(durTicks(m.base, m.dots), [n.tuplet, ...(m.inner ?? [])]))) return null;
      }
      if (n.at % GRID !== 0 && factor === 0.5) return null;
    } else if (n.at % GRID !== 0 || n.len % GRID !== 0 || n.len <= 0) return null;
    out.push(n);
  }
  return out;
}

/**
 * Double (factor 2) or halve (0.5) every note value of the passage. Doubling inserts bars after the
 * passage to make room; halving removes the bars it empties when the passage spans every staff
 * (otherwise rests are left, so the other staves stay in line). Music after the passage in its last
 * bar moves along with it.
 */
export function scaleValues(src: Score, r: Range, factor: 2 | 0.5): ArrangeResult | ArrangeError {
  const { clip, start, end } = copyAt(src, r);
  if (!clip.staves.some((s) => s.lanes.some((l) => l.notes.some(hasPitches)))) return NO_NOTES;
  const length = clip.length;
  const scaled = clip.staves.map((s) => s.lanes.map((l) => scaleLane(l.notes, factor)));
  if (scaled.some((s) => s.some((l) => !l)) || (factor === 0.5 && (length / 2) % GRID !== 0)) {
    return factor === 2 ? 'Whole notes in a tuplet cannot be doubled.' : 'The passage has 64th notes (or a rhythm on an off-beat 64th), which cannot be halved.';
  }
  const endPos = endAt(src, end);
  const endBar = endPos.bar;
  const barEnd = absTick(src, endBar + 1, 0);
  // The rest of the passage's last bar, on its staves, moves with the music.
  const tail = barEnd > end ? copyRange(src, { fromBar: endBar, fromTick: endPos.tick, toBar: endBar, toTick: capacityAt(src, endBar), partIds: r.partIds, ...(r.voice ? { voice: r.voice } : {}) }) : null;
  const tailLen = barEnd - end;
  let score = src;
  let added = 0;
  let inserted = 0;
  if (factor === 2) {
    for (let idx = endBar + 1; added < length; idx++) {
      score = insertBar(score, idx).score;
      added += capacityAt(score, idx);
      inserted += 1;
    }
  }
  const newLen = length * factor;
  const out: Clip = {
    ...clip,
    length: barEnd + added - start,
    staves: clip.staves.map((s, si) => ({
      ...s,
      lanes: s.lanes.map((l, li) => ({
        voice: l.voice,
        notes: [
          ...(scaled[si][li] as ClipNote[]),
          ...(tail?.staves[si]?.lanes.find((t) => t.voice === l.voice)?.notes ?? []).map((n) => ({ ...clone(n), at: n.at + newLen })),
        ],
      })),
    })),
  };
  const lost = tupletsCrossing(score, out, start);
  const res = pasteClip(score, out, r.partIds, posAt(score, start), r.voice);
  if (!res) return NO_NOTES;
  score = res.score;
  let removed = 0;
  const everyStaff = !r.voice && src.parts.every((p) => r.partIds.includes(p.id));
  if (factor === 0.5 && everyStaff) {
    const emptyFrom = start + newLen + tailLen;
    for (let m = endBar; m >= 0; m--) {
      const a = absTick(score, m, 0);
      if (a < emptyFrom) break;
      if (a + capacityAt(score, m) > barEnd) continue;
      const del = deleteBar(score, m);
      if (!del) break;
      score = del.score;
      removed += 1;
    }
  }
  const notes: string[] = [];
  if (inserted) notes.push(`${plural(inserted, 'bar')} added after the passage`);
  if (removed) notes.push(`${plural(removed, 'bar')} removed`);
  if (factor === 0.5 && !everyStaff && newLen < length) notes.push('the time it freed is left as rests, as other staves carry on');
  if (lost) notes.push(`${plural(lost, 'tuplet')} would cross a barline and ${lost === 1 ? 'was' : 'were'} left out`);
  const report = notes.length ? `${notes.join('; ')}.`.replace(/^./, (c) => c.toUpperCase()) : undefined;
  return { score, range: spanRange(score, r.partIds, start, start + newLen, r.voice), ...(report ? { report } : {}) };
}

// --- Diatonic transposition -------------------------------------------------------------------------

/** Move every note of the passage by scale steps in its bar's key (↑ ↓ on a passage do one step). */
export function transposeDiatonic(src: Score, r: Range, steps: number): ArrangeResult | ArrangeError {
  if (!rangeNotes(src, r).length) return NO_NOTES;
  const score = rangeSteps(src, r, steps);
  if (!score) return TOO_FAR;
  tidyTies(score, r);
  return { score, range: r };
}
