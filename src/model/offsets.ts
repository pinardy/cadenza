/**
 * Drag items: marks moved by hand (Sibelius-style manual offsets).
 *
 * Each mark keeps its automatic place (the skyline placement); a hand offset moves it from there,
 * in staff spaces (to a twentieth), so it survives reflow, zoom and page view. Offsets are stored on the object the
 * mark belongs to: `NoteEvent.offsets` for marks on a note or moment (lines keep theirs on the note
 * they start on), `BarAttrs.offsets` for a bar's rehearsal mark. They are score-wide: every view
 * (the score and each part) shows the same offsets. Parts may get their own later.
 *
 * An item is what is selected and dragged: one mark (a dynamic, a lyric syllable, a hairpin). Some
 * items have more than one handle: a hairpin moves whole or by either end; a slur by either end or
 * by its arch. Items are named by a key, `group:owner` (owner: the event id, or `m<bar>` for a bar).
 */
import { clone, fork, ownBar, ownMeasure } from './score';
import type { BarAttrs, ItemOffsets, NoteEvent, Offset, OffsetKind, Score } from './types';
import { allEvents, voicesOf } from './voices';

export type { ItemOffsets, Offset, OffsetKind } from './types';

/** What can be selected and dragged: a mark, or a whole line with handles. */
export type ItemGroup = Exclude<OffsetKind, 'hairpinStart' | 'hairpinEnd' | 'slurStart' | 'slurEnd' | 'slurCurve'> | 'slur';

export const ITEM_GROUPS: ItemGroup[] = [
  'dynamic',
  'hairpin',
  'slur',
  'expr',
  'tempo',
  'chord',
  'fingering',
  'string',
  'pizz',
  'pedal',
  'lyric',
  'lyric2',
  'lyric3',
  'lyric4',
  'lyric5',
  'figured',
  'roman',
  'tuplet',
  'tuplet2',
  'octave',
  'trill',
  'rehearsal',
];

/** The offsets that make up each item, the one moved when the item is dragged as a whole first. */
export const GROUP_KINDS: Record<ItemGroup, OffsetKind[]> = {
  dynamic: ['dynamic'],
  hairpin: ['hairpin', 'hairpinStart', 'hairpinEnd'],
  slur: ['slurCurve', 'slurStart', 'slurEnd'],
  expr: ['expr'],
  tempo: ['tempo'],
  chord: ['chord'],
  fingering: ['fingering'],
  string: ['string'],
  pizz: ['pizz'],
  pedal: ['pedal'],
  lyric: ['lyric'],
  lyric2: ['lyric2'],
  lyric3: ['lyric3'],
  lyric4: ['lyric4'],
  lyric5: ['lyric5'],
  figured: ['figured'],
  roman: ['roman'],
  tuplet: ['tuplet'],
  tuplet2: ['tuplet2'],
  octave: ['octave'],
  trill: ['trill'],
  rehearsal: ['rehearsal'],
};

/** Marks that only move up and down (lyrics stay under their note; lines stay over theirs). */
const VERTICAL = new Set<OffsetKind>(['lyric', 'lyric2', 'lyric3', 'lyric4', 'lyric5', 'figured', 'roman', 'tuplet', 'tuplet2', 'octave', 'trill', 'slurCurve']);

export function verticalOnly(kind: OffsetKind): boolean {
  return VERTICAL.has(kind);
}

/** Plain names, for the guide line. */
export const ITEM_LABELS: Record<ItemGroup, string> = {
  dynamic: 'Dynamic',
  hairpin: 'Hairpin',
  slur: 'Slur',
  expr: 'Expression text',
  tempo: 'Tempo text',
  chord: 'Chord symbol',
  fingering: 'Fingering',
  string: 'String number',
  pizz: 'Pizz. or arco',
  pedal: 'Pedal mark',
  lyric: 'Lyric',
  lyric2: 'Lyric, verse 2',
  lyric3: 'Lyric, verse 3',
  lyric4: 'Lyric, verse 4',
  lyric5: 'Lyric, verse 5',
  figured: 'Figured bass',
  roman: 'Roman numeral',
  tuplet: 'Tuplet bracket',
  tuplet2: 'Nested tuplet bracket',
  octave: 'Octave line',
  trill: 'Trill line',
  rehearsal: 'Rehearsal mark',
};

/** The group an offset kind belongs to. */
export function groupOf(kind: OffsetKind): ItemGroup {
  if (kind === 'hairpinStart' || kind === 'hairpinEnd') return 'hairpin';
  if (kind === 'slurStart' || kind === 'slurEnd' || kind === 'slurCurve') return 'slur';
  return kind;
}

// --- Keys ------------------------------------------------------------------------------------------

export function itemKey(group: ItemGroup, owner: string): string {
  return `${group}:${owner}`;
}

/** The owner id of a bar's items (its rehearsal mark). */
export function barOwner(measureIdx: number): string {
  return `m${measureIdx}`;
}

export function parseItemKey(key: string | null | undefined): { group: ItemGroup; owner: string } | null {
  if (!key) return null;
  const i = key.indexOf(':');
  if (i < 0) return null;
  const group = key.slice(0, i) as ItemGroup;
  if (!ITEM_GROUPS.includes(group)) return null;
  return { group, owner: key.slice(i + 1) };
}

// --- Finding the owner -------------------------------------------------------------------------------

export type ItemOwner = { kind: 'event'; ev: NoteEvent; partId: string; measureIdx: number } | { kind: 'bar'; bar: BarAttrs; measureIdx: number };

/** The note (or rest) or bar an item belongs to. */
export function findOwner(score: Score, owner: string): ItemOwner | null {
  const bar = /^m(\d+)$/.exec(owner);
  if (bar) {
    const m = Number(bar[1]);
    return score.bars[m] ? { kind: 'bar', bar: score.bars[m], measureIdx: m } : null;
  }
  for (const part of score.parts) {
    for (let m = 0; m < part.measures.length; m++) {
      for (const v of voicesOf(part.measures[m])) {
        const ev = v.events.find((e) => e.id === owner);
        if (ev) return { kind: 'event', ev, partId: part.id, measureIdx: m };
      }
    }
  }
  return null;
}

/** A score to edit (see `fork`) with its own copy of the owner's bar, and the owner in it. */
function ownOwner(src: Score, found: ItemOwner): { score: Score; target: NoteEvent | BarAttrs } {
  const score = fork(src);
  if (found.kind === 'bar') return { score, target: ownBar(score, found.measureIdx) };
  const partIdx = score.parts.findIndex((p) => p.id === found.partId);
  const target = allEvents(ownMeasure(score, partIdx, found.measureIdx)).find((e) => e.id === found.ev.id) as NoteEvent;
  return { score, target };
}

function offsetsOf(o: ItemOwner): ItemOffsets | undefined {
  return o.kind === 'event' ? o.ev.offsets : o.bar.offsets;
}

/** Whether the mark an offset belongs to is there (an offset without its mark is dropped). */
export function hasMark(ev: NoteEvent, kind: OffsetKind): boolean {
  const pitched = ev.pitches.length > 0;
  switch (kind) {
    case 'dynamic':
      return !!ev.dynamic && pitched;
    case 'hairpin':
    case 'hairpinStart':
    case 'hairpinEnd':
      return !!ev.hairpinStart && pitched;
    case 'slurStart':
    case 'slurEnd':
    case 'slurCurve':
      return !!ev.slurStart && pitched;
    case 'expr':
      return !!ev.exprText;
    case 'tempo':
      return !!ev.tempoText;
    case 'chord':
      return !!ev.chordSymbol;
    case 'fingering':
      return !!ev.fingering && pitched;
    case 'string':
      return !!ev.stringNo && pitched;
    case 'pizz':
      return !!ev.pizz;
    case 'pedal':
      return !!ev.pedal;
    case 'lyric':
    case 'lyric2':
    case 'lyric3':
    case 'lyric4':
    case 'lyric5':
      return !!ev[kind] && pitched;
    case 'figured':
      return !!ev.figuredBass && pitched;
    case 'roman':
      return !!ev.roman;
    case 'tuplet':
      return !!ev.tuplet;
    case 'tuplet2':
      return !!ev.innerTuplets?.length;
    case 'octave':
      return !!ev.octave;
    case 'trill':
      return !!ev.trillStart && pitched;
    case 'rehearsal':
      return false;
  }
}

/** The offset of one kind of an item (undefined when it sits where it would). */
export function offsetOf(score: Score, kind: OffsetKind, owner: string): Offset | undefined {
  const o = findOwner(score, owner);
  return o ? offsetsOf(o)?.[kind] : undefined;
}

/** Rounded to a twentieth of a space (so quarter-space nudges add up); lyrics and lines keep dx at 0. */
function tidy(kind: OffsetKind, off: Offset): Offset | null {
  const dx = verticalOnly(kind) ? 0 : Math.round(off.dx * 20) / 20 || 0;
  const dy = Math.round(off.dy * 20) / 20 || 0;
  return dx || dy ? { dx, dy } : null;
}

function writeOffset(holder: { offsets?: ItemOffsets }, kind: OffsetKind, off: Offset | null): void {
  const next: ItemOffsets = { ...(holder.offsets ?? {}) };
  if (off) next[kind] = off;
  else delete next[kind];
  if (Object.keys(next).length) holder.offsets = next;
  else delete holder.offsets;
}

/** Set (or with null clear) one offset. Null when nothing changes or the owner is not there. */
export function setOffset(src: Score, kind: OffsetKind, owner: string, off: Offset | null): Score | null {
  const found = findOwner(src, owner);
  if (!found) return null;
  const next = off ? tidy(kind, off) : null;
  const now = offsetsOf(found)?.[kind];
  if ((!now && !next) || (now && next && now.dx === next.dx && now.dy === next.dy)) return null;
  const { score, target } = ownOwner(src, found);
  writeOffset(target, kind, next);
  return score;
}

/** Move an item by `delta` spaces from where it is now. */
export function moveItem(src: Score, kind: OffsetKind, owner: string, delta: Offset): Score | null {
  const now = offsetOf(src, kind, owner) ?? { dx: 0, dy: 0 };
  return setOffset(src, kind, owner, { dx: now.dx + delta.dx, dy: now.dy + delta.dy });
}

/** Put an item back where it would sit: every offset of its group (a slur's ends and arch too). */
export function resetItem(src: Score, group: ItemGroup, owner: string): Score | null {
  const found = findOwner(src, owner);
  const has = found && GROUP_KINDS[group].some((k) => offsetsOf(found)?.[k]);
  if (!has) return null;
  const { score, target } = ownOwner(src, found as ItemOwner);
  for (const k of GROUP_KINDS[group]) writeOffset(target, k, null);
  return score;
}

/** Put every mark of these notes (and the rehearsal marks of these bars) back where it would sit. */
export function resetOffsets(src: Score, eventIds: Set<string>, bars: number[] = []): Score | null {
  let changed = false;
  const score = clone(src);
  for (const part of score.parts)
    for (const measure of part.measures)
      for (const v of voicesOf(measure))
        for (const ev of v.events)
          if (ev.offsets && eventIds.has(ev.id)) {
            delete ev.offsets;
            changed = true;
          }
  for (const m of bars) {
    if (score.bars[m]?.offsets) {
      delete score.bars[m].offsets;
      changed = true;
    }
  }
  return changed ? score : null;
}

/** Offsets whose mark has gone are dropped, so a mark added again later starts in its own place. Same score when nothing goes. */
export function pruneOffsets(score: Score): Score {
  const stale = (ev: NoteEvent) => !!ev.offsets && (Object.keys(ev.offsets) as OffsetKind[]).some((k) => !hasMark(ev, k));
  const barStale = (b: BarAttrs) => !!b.offsets && (b.rehearsal === undefined || Object.keys(b.offsets).some((k) => k !== 'rehearsal'));
  const any = score.parts.some((p) => p.measures.some((m) => voicesOf(m).some((v) => v.events.some(stale)))) || score.bars.some(barStale);
  if (!any) return score;
  const out = clone(score);
  for (const part of out.parts)
    for (const measure of part.measures)
      for (const v of voicesOf(measure))
        for (const ev of v.events) {
          if (!stale(ev)) continue;
          for (const k of Object.keys(ev.offsets ?? {}) as OffsetKind[]) if (!hasMark(ev, k)) writeOffset(ev, k, null);
        }
  for (const b of out.bars) {
    if (!barStale(b)) continue;
    if (b.rehearsal === undefined) delete b.offsets;
    else b.offsets = b.offsets?.rehearsal ? { rehearsal: b.offsets.rehearsal } : undefined;
    if (!b.offsets) delete b.offsets;
  }
  return out;
}

/** Marks of a moment (chord symbol, tempo and expression text, pizz., pedal, Roman numeral, octave line): their offsets, for a rest or note that takes the moment over. */
const MOMENT_KINDS: OffsetKind[] = ['chord', 'tempo', 'expr', 'pizz', 'pedal', 'roman', 'octave'];

export function momentOffsets(ev: { offsets?: ItemOffsets }): ItemOffsets | undefined {
  if (!ev.offsets) return undefined;
  const out: ItemOffsets = {};
  for (const k of MOMENT_KINDS) if (ev.offsets[k]) out[k] = { ...(ev.offsets[k] as Offset) };
  return Object.keys(out).length ? out : undefined;
}

/** Take a mark off its note (Delete with a mark selected). Null when there is nothing to take off. */
export function removeItem(src: Score, group: ItemGroup, owner: string): Score | null {
  const found = findOwner(src, owner);
  if (!found) return null;
  const score = clone(src);
  const o = findOwner(score, owner) as ItemOwner;
  if (o.kind === 'bar') {
    if (group !== 'rehearsal' || o.bar.rehearsal === undefined) return null;
    delete o.bar.rehearsal;
    delete o.bar.offsets;
    return score;
  }
  const ev = o.ev;
  const fields: Partial<Record<ItemGroup, (keyof NoteEvent)[]>> = {
    dynamic: ['dynamic'],
    hairpin: ['hairpinStart'],
    slur: ['slurStart'],
    expr: ['exprText'],
    tempo: ['tempoText'],
    chord: ['chordSymbol'],
    fingering: ['fingering'],
    string: ['stringNo'],
    pizz: ['pizz'],
    pedal: ['pedal'],
    lyric: ['lyric'],
    lyric2: ['lyric2'],
    lyric3: ['lyric3'],
    lyric4: ['lyric4'],
    lyric5: ['lyric5'],
    figured: ['figuredBass'],
    roman: ['roman'],
    octave: ['octave'],
    trill: ['trillStart', 'trillAlter'],
  };
  const list = fields[group];
  if (!list || !list.some((f) => ev[f] !== undefined)) return null;
  for (const f of list) delete ev[f];
  for (const k of GROUP_KINDS[group]) writeOffset(ev, k, null);
  return score;
}
