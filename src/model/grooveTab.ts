/** Reads the small drum tab that grooves are written in (see grooves.ts) into strokes at moments of a bar. */
import { TICKS_PER_QUARTER, isCompound } from './durations';
import type { TimeSig } from './types';

/** One stroke: its moment in ticks from the start of the bar (or fill), and the drum map's sound (percussion.ts). */
export interface Stroke {
  at: number;
  sound: string;
  accent?: boolean;
  ghost?: boolean;
  /** A grace note leads into it. */
  flam?: boolean;
}

/** What each mark plays, row by row. */
const ROWS: Record<string, Record<string, string>> = {
  C: { x: 'crash' },
  H: { x: 'hihat', o: 'hihat-open' },
  R: { x: 'ride' },
  B: { o: 'cowbell' },
  S: { o: 'snare', x: 'cross-stick', g: 'snare', f: 'snare' },
  T: { o: 'tom-high' },
  M: { o: 'tom-mid' },
  F: { o: 'tom-floor' },
  K: { o: 'kick' },
  P: { x: 'hihat-pedal' },
};

/** A beat of the time signature in ticks: a quarter, or a dotted quarter in 6/8, 9/8 and 12/8. */
export function beatTicks(time: TimeSig): number {
  return isCompound(time) ? TICKS_PER_QUARTER * 1.5 : TICKS_PER_QUARTER;
}

/**
 * The bars of a tab, each `beats` beats of `beat` ticks long. Throws on a mark it does not know or a
 * row that does not share out the bar evenly (a test reads every tab there is).
 */
export function readTab(tab: string, beats: number, beat: number): Stroke[][] {
  const bars: Stroke[][] = [];
  const steps = beat % TICKS_PER_QUARTER ? [1, 3, 6] : [1, 2, 3, 4];
  const rows = tab
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const count = rows[0]?.split('|').length ?? 0;
  for (const row of rows) {
    const marks = ROWS[row[0]];
    const cells = row
      .slice(1)
      .replace(/\s+/g, '')
      .split('|');
    if (!marks || cells.length !== count) throw new Error(`Drum tab row not understood: ${row}`);
    cells.forEach((bar, b) => {
      if (!steps.includes(bar.length / beats)) throw new Error(`Drum tab row does not fill ${beats} beats: ${row}`);
      const step = (beat * beats) / bar.length;
      bars[b] ??= [];
      [...bar].forEach((c, i) => {
        if (c === '.') return;
        const mark = c.toLowerCase();
        const sound = marks[mark];
        if (!sound) throw new Error(`Drum tab mark not understood: ${c} in ${row}`);
        bars[b].push({ at: i * step, sound, ...(c !== mark ? { accent: true } : {}), ...(c === 'g' ? { ghost: true } : {}), ...(c === 'f' ? { flam: true } : {}) });
      });
    });
  }
  return bars;
}
