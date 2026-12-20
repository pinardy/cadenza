import type { Dots, DurationBase, NoteEvent, TimeSig, TupletRef } from './types';

/**
 * Time is counted in ticks. 10080 per quarter note makes a 32nd note 1260 ticks, which divides
 * evenly by 2, 3, 4, 5, 6, 7 and 9, so every note of every tuplet lands on a whole tick.
 *
 * A 64th note is 630 = 2 · 3² · 5 · 7 ticks: still whole, as are its triplets, quintuplets,
 * sextuplets, septuplets and nonuplets, so 64ths needed no finer resolution and saved scores read
 * as they are. Only a 64th in a quadruplet (4 in 3) or in a few nested tuplets lands on a half or
 * quarter tick. Those are binary fractions, which arithmetic keeps exact, so bars still add up.
 */
export const TICKS_PER_QUARTER = 10080;
/** Smallest step everything outside a tuplet snaps to: a 64th note. */
export const GRID = TICKS_PER_QUARTER / 16;
/** The shortest note value there is. */
export const SHORTEST: DurationBase = '64';

export const BASE_TICKS: Record<DurationBase, number> = {
  w: TICKS_PER_QUARTER * 4,
  h: TICKS_PER_QUARTER * 2,
  q: TICKS_PER_QUARTER,
  '8': TICKS_PER_QUARTER / 2,
  '16': TICKS_PER_QUARTER / 4,
  '32': TICKS_PER_QUARTER / 8,
  '64': TICKS_PER_QUARTER / 16,
};

/** Tuplets on offer: how many notes, and how many ordinary notes' worth of time they take. */
export const TUPLET_RATIOS: Record<number, number> = { 2: 3, 3: 2, 4: 3, 5: 4, 6: 4, 7: 4, 9: 8 };

/** Every note value, longest first. */
export const BASES: readonly DurationBase[] = ['w', 'h', 'q', '8', '16', '32', '64'];

export interface NoteValue {
  base: DurationBase;
  dots: Dots;
}

export function durTicks(base: DurationBase, dots: Dots = 0): number {
  const t = BASE_TICKS[base];
  return dots === 2 ? t * 1.75 : dots === 1 ? t * 1.5 : t;
}

/** Same time signature, symbol included. */
export function sameTime(a: TimeSig, b: TimeSig): boolean {
  return a.beats === b.beats && a.beatType === b.beatType && a.symbol === b.symbol;
}

/** A time signature as one word: '3/4', or 'C' and '¢' for common and cut time. */
export function timeId(t: TimeSig): string {
  return t.symbol === 'common' ? 'C' : t.symbol === 'cut' ? '¢' : `${t.beats}/${t.beatType}`;
}

/** Back from timeId; null for anything else. Beats 1 to 32 over 1, 2, 4, 8, 16 or 32. */
export function parseTimeId(id: string): TimeSig | null {
  if (id === 'C') return { beats: 4, beatType: 4, symbol: 'common' };
  if (id === '¢') return { beats: 2, beatType: 2, symbol: 'cut' };
  const [beats, beatType] = id.split('/').map(Number);
  if (!Number.isInteger(beats) || beats < 1 || beats > 32 || ![1, 2, 4, 8, 16, 32].includes(beatType)) return null;
  return { beats, beatType };
}

export function barTicks(time: TimeSig): number {
  return (time.beats * BASE_TICKS.w) / time.beatType;
}

/** The value as written on the page, ignoring any tuplet. */
export function writtenTicks(ev: NoteEvent): number {
  return durTicks(ev.base, ev.dots);
}

/** How long the event actually lasts. A triplet eighth is written as an eighth but lasts two thirds of one. */
export function eventTicks(ev: NoteEvent, capacity: number): number {
  if (ev.measureRest) return capacity;
  return scaleByTuplets(durTicks(ev.base, ev.dots), tupletStack(ev));
}

// --- Nested tuplets ----------------------------------------------------------------------------

/** Tuplets nest at most this deep (a triplet inside a quintuplet, but nothing inside that triplet). */
export const MAX_TUPLET_DEPTH = 2;

/** Every tuplet an event is in, outermost first. Old scores (one `tuplet`) give a stack of one. */
export function tupletStack(ev: Pick<NoteEvent, 'tuplet' | 'innerTuplets'>): TupletRef[] {
  return ev.tuplet ? [ev.tuplet, ...(ev.innerTuplets ?? [])] : [];
}

/** Put an event into a stack of tuplets (or out of all of them with an empty stack). */
export function setTupletStack(ev: NoteEvent, stack: TupletRef[]): void {
  delete ev.tuplet;
  delete ev.innerTuplets;
  if (stack[0]) ev.tuplet = { ...stack[0] };
  if (stack.length > 1) ev.innerTuplets = stack.slice(1).map((r) => ({ ...r }));
}

/** A length under a stack of tuplet ratios: multiply out first, divide once, so whole ticks stay whole. */
export function scaleByTuplets(ticks: number, stack: readonly Pick<TupletRef, 'actual' | 'normal'>[]): number {
  let normal = 1;
  let actual = 1;
  for (const r of stack) {
    normal *= r.normal;
    actual *= r.actual;
  }
  return (ticks * normal) / actual;
}

/**
 * Whether notes under this stack of tuplets land on whole ticks. 10080 ticks a quarter make a 32nd
 * note 1260 = 2² · 3² · 5 · 7 ticks, which covers one tuplet of any size on offer and most pairs; a
 * pair whose counts need more factors than that (5 in 5, 7 in 7, 9 with 3) is refused.
 *
 * That is asked of 32nd notes, so the answer is the same for every longer value. A 64th note has
 * one factor of 2 fewer: pass `base` '64' to ask whether 64ths fit too (not in a quadruplet, 4 in 3).
 */
export function tupletsFit(stack: readonly Pick<TupletRef, 'actual' | 'normal'>[], base: DurationBase = '32'): boolean {
  const unit = Math.min(BASE_TICKS[base], BASE_TICKS['32']);
  return stack.length <= MAX_TUPLET_DEPTH && Number.isInteger(scaleByTuplets(unit, stack));
}

/** The shortest value that can be written inside this stack of tuplets, in ticks as written: a 64th where 64ths fit, else a 32nd. */
export function tupletGrid(stack: readonly Pick<TupletRef, 'actual' | 'normal'>[]): number {
  return Number.isInteger(scaleByTuplets(GRID, stack)) ? GRID : BASE_TICKS['32'];
}

/** Whether a value can be written: it has to land on the 64th grid, so a 64th takes no dot (the dot is a 128th). */
export function canWrite(value: NoteValue): boolean {
  return durTicks(value.base, value.dots) % GRID === 0;
}

/** The pairs (outer, inner) of offered tuplets that cannot nest, for the message that refuses them. */
export function unsupportedNestings(): [number, number][] {
  const sizes = Object.keys(TUPLET_RATIOS).map(Number);
  return sizes.flatMap((o) => sizes.filter((i) => !tupletsFit([ratio(o), ratio(i)])).map((i): [number, number] => [o, i]));
}

function ratio(actual: number): Pick<TupletRef, 'actual' | 'normal'> {
  return { actual, normal: TUPLET_RATIOS[actual] };
}

export function snap(ticks: number): number {
  return Math.round(ticks / GRID) * GRID;
}

/** Every value that lands on the 64th grid, longest first (so no dotted 64th: its dot is a 128th). */
const VALUES: (NoteValue & { ticks: number })[] = BASES.flatMap((base) =>
  ([0, 1, 2] as Dots[])
    .map((dots) => ({ base, dots, ticks: durTicks(base, dots) }))
    .filter((v) => v.ticks % GRID === 0),
).sort((a, b) => b.ticks - a.ticks);

export function valueForTicks(ticks: number): NoteValue | undefined {
  const v = VALUES.find((x) => x.ticks === ticks);
  return v && { base: v.base, dots: v.dots };
}

/** Break a note length into tied values. Prefers a single value, then longest-first without double dots. */
export function splitNote(len: number): NoteValue[] {
  const exact = valueForTicks(len);
  if (exact) return [exact];
  const out: NoteValue[] = [];
  let rest = len;
  while (rest >= GRID) {
    const v = VALUES.find((x) => x.dots < 2 && x.ticks <= rest);
    if (!v) break;
    out.push({ base: v.base, dots: v.dots });
    rest -= v.ticks;
  }
  return out;
}

export function isCompound(time: TimeSig): boolean {
  return time.beatType === 8 && time.beats % 3 === 0 && time.beats > 3;
}

/**
 * Fill a gap with rests that sit on the beat: each rest is the longest value that both fits
 * and starts on a multiple of its own length (dotted values are allowed in compound time).
 */
export function fillRests(start: number, len: number, time: TimeSig): NoteValue[] {
  const out: NoteValue[] = [];
  const compound = isCompound(time);
  let pos = start;
  let rest = len;
  while (rest >= GRID) {
    let chosen: (NoteValue & { ticks: number }) | undefined;
    for (const v of VALUES) {
      if (v.dots === 2 || v.ticks > rest) continue;
      if (v.dots === 1 && !compound) continue;
      if (pos % v.ticks !== 0) continue;
      chosen = v;
      break;
    }
    if (!chosen) chosen = { base: SHORTEST, dots: 0, ticks: GRID };
    out.push({ base: chosen.base, dots: chosen.dots });
    pos += chosen.ticks;
    rest -= chosen.ticks;
  }
  return out;
}

// --- Bar structure: pickup bars ---

/** A bar's time signature, plus its real length when it is a pickup bar. Worked out, never stored. */
export interface BarTime extends TimeSig {
  pickup?: number;
}

/** How long a bar lasts: a pickup bar its own length, any other bar a full bar of its time signature. */
export function barCapacity(time: BarTime): number {
  return time.pickup ?? barTicks(time);
}

/** Where a bar's first tick falls in a full bar: a pickup bar starts part of the way in, so its beats line up. */
export function barOffset(time: BarTime): number {
  return time.pickup !== undefined ? barTicks(time) - time.pickup : 0;
}
