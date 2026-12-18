/**
 * Movements (Dorico calls them flows): one score holding several pieces in a row, each with its own
 * title, bars, key, time and tempo, played by the same instruments.
 *
 * A movement starts at a bar that carries `movement` (BarAttrs). The bars stay one list, so every
 * feature that works on bars (playback, parts, layouts, ranges, MusicXML, MIDI) keeps working; the
 * movement only adds a forced system break before it, bar numbers from 1, its title above the system
 * and full instrument names. A score with no movement marks is a single movement, as before.
 *
 * Invariant kept by the edits here (and setTime/setKey/insertBar/deleteBar): the first bar of every
 * movement after the first carries its own time and key, so changing one movement's key or time
 * never runs on into the next.
 */
import { clefAt, clone, emptyMeasure, firstSelection, keyAt, timeAt } from './score';
import { tidyClefs } from './structure';
import type { EditResult } from './edit';
import type { BarAttrs, Score } from './types';

export interface MovementInfo {
  /** 0-based position in the score. */
  index: number;
  /** As typed; may be empty. */
  title: string;
  /** First and last bar (inclusive). */
  first: number;
  last: number;
}

/** True when bar m (> 0) starts a movement. */
export function isMovementStart(score: Pick<Score, 'bars'>, m: number): boolean {
  return m > 0 && m < score.bars.length && !!score.bars[m]?.movement;
}

/** True when bar m is the last bar of a movement that another movement follows. */
export function isMovementEnd(score: Pick<Score, 'bars'>, m: number): boolean {
  return isMovementStart(score, m + 1);
}

/** The score has more than one movement. */
export function hasMovements(score: Pick<Score, 'bars'>): boolean {
  return score.bars.some((b, m) => m > 0 && !!b.movement);
}

/** The movements in order. A score without movement marks has one, covering every bar. */
export function movementList(score: Pick<Score, 'bars'>): MovementInfo[] {
  const out: MovementInfo[] = [];
  score.bars.forEach((bar, m) => {
    if (m === 0 || bar.movement) {
      if (out.length) out[out.length - 1].last = m - 1;
      out.push({ index: out.length, title: bar.movement?.title ?? '', first: m, last: score.bars.length - 1 });
    }
  });
  return out;
}

/** The movement bar m belongs to. */
export function movementAt(score: Pick<Score, 'bars'>, m: number): MovementInfo {
  const list = movementList(score);
  return list.find((mv) => m >= mv.first && m <= mv.last) ?? list[list.length - 1];
}

/** A movement's name for menus: its title, or "Movement 2". */
export function movementLabel(mv: Pick<MovementInfo, 'index' | 'title'>): string {
  return mv.title.trim() || `Movement ${mv.index + 1}`;
}

/** The title printed above a movement's first system, if any (only in scores with movements). */
export function movementTitleAt(score: Pick<Score, 'bars'>, m: number): string {
  if (!hasMovements(score)) return '';
  if (m !== 0 && !isMovementStart(score, m)) return '';
  return score.bars[m]?.movement?.title.trim() ?? '';
}

/**
 * The break a movement forces after bar m: a new system before the next movement, or a new page when
 * the score asks for it. Combine with the view's own break using strongerBreak.
 */
export function movementBreakAfter(score: Pick<Score, 'bars' | 'movementsOnNewPage'>, m: number): 'system' | 'page' | undefined {
  if (!isMovementEnd(score, m)) return undefined;
  return score.movementsOnNewPage ? 'page' : 'system';
}

/** The stronger of two breaks (a page break is also a system break). */
export function strongerBreak<K extends 'system' | 'page'>(a: K | undefined, b: K | undefined): K | undefined {
  if (a === 'page' || b === 'page') return (a === 'page' ? a : b) as K;
  return a ?? b;
}

/** Bar m from a bar number typed for a movement (1 = its first bar), clamped to the movement. */
export function barInMovement(mv: MovementInfo, n: number): number {
  return Math.max(mv.first, Math.min(mv.last, mv.first + Math.round(n) - 1));
}

/** Give bar m its own time and key (the ones already in force there). */
function pin(score: Score, m: number): void {
  if (m <= 0 || m >= score.bars.length) return;
  const bar = score.bars[m];
  if (!bar.time) bar.time = { ...timeAt(score, m) };
  if (bar.key === undefined) bar.key = keyAt(score, m);
}

/** Make every movement start carry its own time and key (see the invariant above). Mutates. */
export function pinMovementStarts(score: Score): void {
  score.bars.forEach((b, m) => {
    if (m > 0 && b.movement) pin(score, m);
  });
}

/**
 * Start a new movement after bar `afterBar` (the end of the score when it is the last bar: `bars`
 * empty bars are added for it). The bars after it until the next movement become the new one.
 */
export function addMovement(src: Score, afterBar: number, title = '', bars = 4): EditResult | null {
  if (afterBar < 0 || afterBar >= src.bars.length) return null;
  const score = clone(src);
  const at = afterBar + 1;
  if (at < score.bars.length && score.bars[at].movement) return null;
  if (at >= score.bars.length) {
    // Pinning first keeps the new bars in the time and key the score ends in.
    for (let i = 0; i < Math.max(1, bars); i++) {
      score.bars.push({});
      for (const part of score.parts) part.measures.push(emptyMeasure());
    }
  }
  pin(score, at);
  score.bars[at].movement = { title };
  // The first movement gets a (blank) mark of its own, so its title can be typed.
  if (!score.bars[0].movement) score.bars[0].movement = { title: '' };
  // Clefs carry on from the bar before.
  return { score, selection: firstSelection(score, 0, at) };
}

export function renameMovement(src: Score, index: number, title: string): EditResult | null {
  const mv = movementList(src)[index];
  if (!mv) return null;
  const score = clone(src);
  score.bars[mv.first].movement = { title };
  return { score, selection: null };
}

/** Delete a movement's start: its bars join the movement before (the first one cannot be merged away). */
export function deleteMovement(src: Score, index: number): EditResult | null {
  const list = movementList(src);
  const mv = list[index];
  if (!mv || index === 0) return null;
  const score = clone(src);
  const bar = score.bars[mv.first];
  delete bar.movement;
  // A time or key the movement only repeated is no longer needed.
  const t = timeAt(score, mv.first - 1);
  if (bar.time && bar.time.beats === t.beats && bar.time.beatType === t.beatType) delete bar.time;
  if (bar.key !== undefined && bar.key === keyAt(score, mv.first - 1)) delete bar.key;
  // Back to one movement: the first bar's blank mark goes too.
  if (!hasMovements(score) && score.bars[0].movement && !score.bars[0].movement.title.trim()) delete score.bars[0].movement;
  return { score, selection: null };
}

/**
 * Move a movement one place earlier (-1) or later (1) by swapping it with its neighbour, bars, notes
 * and layout breaks with it. A score with a pickup bar keeps its first movement first. Ties out of a
 * movement's last bar are cut; clefs, keys and times are kept as each movement had them.
 */
export function moveMovement(src: Score, index: number, dir: 1 | -1): EditResult | null {
  const list = movementList(src);
  const a = Math.min(index, index + dir);
  const b = a + 1;
  if (a < 0 || b >= list.length) return null;
  if (a === 0 && src.bars[0].pickup) return null;
  const score = clone(src);
  // Each movement keeps what is in force at its start.
  for (const mv of list) {
    const bar = score.bars[mv.first];
    if (!bar.time) bar.time = { ...timeAt(src, mv.first) };
    if (bar.key === undefined) bar.key = keyAt(src, mv.first);
    score.parts.forEach((part, pi) => {
      if (!part.measures[mv.first].clef) part.measures[mv.first].clef = clefAt(src.parts[pi], mv.first);
    });
    // Nothing ties over into whatever follows.
    for (const part of score.parts) {
      const measure = part.measures[mv.last];
      for (const lane of [measure.events, measure.voice2, measure.voice3, measure.voice4]) {
        const last = lane?.[lane.length - 1];
        if (last?.tie) delete last.tie;
      }
    }
  }
  // The new bar order: movements a and b swap places.
  const order: number[] = [];
  list.forEach((mv, i) => {
    const take = i === a ? list[b] : i === b ? list[a] : mv;
    for (let m = take.first; m <= take.last; m++) order.push(m);
  });
  const newIndex = new Map(order.map((old, i) => [old, i]));
  const bars: BarAttrs[] = order.map((m) => score.bars[m]);
  score.bars = bars;
  for (const part of score.parts) {
    part.measures = order.map((m) => part.measures[m]);
    // Bar 0's clef lives on the part; changes to the clef already in use go.
    if (part.measures[0].clef) part.clef = part.measures[0].clef;
    tidyClefs(part);
  }
  // The pickup belongs to the first movement; a bar 0 that came from elsewhere has none (guarded above).
  if (!score.bars[0].movement) score.bars[0].movement = { title: '' };
  // Layout breaks and gaps follow their bars.
  for (const layout of Object.values(score.layouts ?? {})) {
    const remap = <V>(rec: Record<string, V> | undefined) => {
      if (!rec) return rec;
      const out: Record<string, V> = {};
      for (const [k, v] of Object.entries(rec)) {
        const to = newIndex.get(Number(k));
        if (to !== undefined) out[to] = v;
      }
      return out;
    };
    layout.breaks = remap(layout.breaks);
    layout.systemGaps = remap(layout.systemGaps);
  }
  const moved = list[index];
  const target = newIndex.get(moved.first) ?? 0;
  return { score, selection: firstSelection(score, 0, target) };
}

/**
 * Just one movement, as a score of its own (for "Export movement as MusicXML"). Its first bar gets
 * the time, key and clefs in force there; its title becomes the movement title.
 */
export function movementScore(src: Score, index: number): Score | null {
  const mv = movementList(src)[index];
  if (!mv) return null;
  const score = clone(src);
  const first: BarAttrs = { ...score.bars[mv.first], time: { ...timeAt(src, mv.first) }, key: keyAt(src, mv.first) };
  delete first.movement;
  if (mv.first > 0) delete first.pickup;
  score.bars = [first, ...score.bars.slice(mv.first + 1, mv.last + 1)];
  for (const bar of score.bars) delete bar.movement;
  score.parts = score.parts.map((part, pi) => {
    const measures = part.measures.slice(mv.first, mv.last + 1);
    const clef = clefAt(src.parts[pi], mv.first);
    if (measures[0]) delete measures[0].clef;
    return { ...part, clef, measures };
  });
  // Layouts are keyed by bar; shift them to the movement's bars.
  for (const layout of Object.values(score.layouts ?? {})) {
    const cut = <V>(rec: Record<string, V> | undefined) => {
      if (!rec) return rec;
      const out: Record<string, V> = {};
      for (const [k, v] of Object.entries(rec)) {
        const m = Number(k);
        if (m >= mv.first && m <= mv.last) out[m - mv.first] = v;
      }
      return out;
    };
    layout.breaks = cut(layout.breaks);
    layout.systemGaps = cut(layout.systemGaps);
  }
  delete score.movementsOnNewPage;
  return score;
}
