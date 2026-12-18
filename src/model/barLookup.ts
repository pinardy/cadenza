/**
 * Go to bar: the bar a typed reference names, in the numbers printed on the score. "12" is bar 12
 * of the movement the cursor is in (a pickup is bar 0), "2:12" bar 12 of movement 2, and "B" the
 * bar with rehearsal mark B. Pure.
 */
import { hasMovements, movementAt, movementLabel, movementList } from './movements';
import { barNumber } from './score';
import { rehearsalLabels } from './textmarks';
import type { Score } from './types';

/** A bar index (0-based, into score.bars), or why the text names none. */
export type BarLookup = { bar: number } | { error: string };

/** The bar `text` names; plain numbers count in the movement of bar `near`. */
export function findBar(score: Score, text: string, near = 0): BarLookup {
  const t = text.trim();
  if (!t) return { error: 'Type a bar number.' };
  const num = /^(?:(\d+)\s*[:.]\s*)?(\d+)$/.exec(t);
  if (num) {
    const list = movementList(score);
    const mv = num[1] ? list[Number(num[1]) - 1] : movementAt(score, near);
    if (!mv) return { error: `There is no movement ${num[1]}: the score has ${list.length}.` };
    const n = Number(num[2]);
    const first = barNumber(score, mv.first);
    const last = barNumber(score, mv.last);
    const where = hasMovements(score) ? ` in ${movementLabel(mv)}` : '';
    if (n < first || n > last) return { error: `There is no bar ${n}${where}: bars go from ${first} to ${last}.` };
    return { bar: mv.first + n - first };
  }
  for (const [bar, label] of rehearsalLabels(score)) if (label.toLowerCase() === t.toLowerCase()) return { bar };
  return { error: `There is no bar or rehearsal mark "${t}".` };
}
