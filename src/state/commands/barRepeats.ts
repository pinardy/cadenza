/** Bar repeat signs (%): the commands behind the menu, the shortcuts and the bar settings. */
import { clearBarRepeats, repeatWords, signAt, writeOutRepeats } from '../../model/barRepeats';
import { setBarRepeat, type RepeatProblem } from '../../model/barRepeatEdits';
import { barNumber, locate } from '../../model/score';
import type { BarRepeat, Score } from '../../model/types';
import { store } from '../store';
import { apply, applyRange, notify } from './shared';

type Span = BarRepeat['span'];

/** The staves and bars a command is for: the passage, or the bar of the selected note. */
function chosenBars(): { partIds: string[]; from: number; to: number } | null {
  const { score, range: r, selection } = store.get();
  // A passage that ends right at the start of a bar does not take that bar.
  if (r) return { partIds: r.partIds, from: r.fromBar, to: r.toTick > 0 || r.toBar === r.fromBar ? r.toBar : r.toBar - 1 };
  const loc = locate(score, selection);
  return loc && { partIds: [score.parts[loc.partIdx].id], from: loc.measureIdx, to: loc.measureIdx };
}

/** Commit, keeping the passage, or the cursor in its bar. */
function commit(score: Score): boolean {
  const { range, selection, score: before } = store.get();
  if (range) return applyRange(score, range);
  const loc = locate(before, selection);
  const ev = loc && score.parts[loc.partIdx].measures[loc.measureIdx].events[0];
  return apply({ score, selection: loc && ev ? { partId: score.parts[loc.partIdx].id, eventId: ev.id } : selection });
}

const COUNT: Record<Span, string> = { 1: 'one', 2: 'two', 4: 'four' };

function whyNot(problem: RepeatProblem, span: Span): string {
  if (problem === 'time') return 'A repeat sign needs bars of the same length before it, and the bar length changes here.';
  if (problem === 'room') return `This sign takes ${COUNT[span]} bars. Add more bars after this one first.`;
  return span === 1 ? 'There is no bar before this one to repeat.' : `There are not ${COUNT[span]} bars before this one to repeat.`;
}

/** Put a repeat sign of 1, 2 or 4 bars on the selected bar, or signs on every bar of the passage. Again to take them off. */
export function barRepeat(span: Span): void {
  const bars = chosenBars();
  if (!bars) return notify('Select a bar or passage to make a repeat.');
  const { score: src } = store.get();
  if (bars.partIds.some((id) => src.parts.find((p) => p.id === id)?.ossiaOf)) return notify('Repeat signs go on a staff, not on an ossia over it.');
  const res = setBarRepeat(src, bars.partIds, bars.from, bars.to, span);
  if ('problem' in res) return notify(whyNot(res.problem, span));
  if (!commit(res.score)) return;
  if (res.removed) return notify(res.removed > 1 ? 'Repeat signs removed: the bars are empty.' : 'Repeat sign removed: the bar is empty.');
  const { score } = store.get();
  const part = score.parts.find((p) => p.id === bars.partIds[0]);
  const words = part && res.made === span ? repeatWords(score, part, bars.from) : null;
  notify(words ? `${words}.` : 'Repeat signs added.');
}

/** The bar settings: the sign of the selected bar or passage, or none. */
export function setBarRepeatAtSelection(span: Span | null): void {
  if (span) return barRepeat(span);
  const bars = chosenBars();
  if (!bars) return;
  const res = clearBarRepeats(store.get().score, bars.partIds, bars.from, bars.to);
  if (res.removed) commit(res.score);
}

/** "Write out the repeats": the signs of the selected bar or passage become the notes they play. */
export function writeOutBarRepeats(): void {
  const bars = chosenBars();
  const { score } = store.get();
  const res = bars && writeOutRepeats(score, bars.partIds, bars.from, bars.to);
  if (!bars || !res?.removed) return notify('Select a repeat sign, or a passage with repeat signs, to write out.');
  const part = score.parts.find((p) => p.id === bars.partIds[0]);
  const sign = res.removed === 1 && part ? signAt(part, bars.from) : null;
  if (commit(res.score)) notify(sign ? `Bar ${barNumber(score, sign.first)} is written out.` : `${res.removed} bars are written out.`);
}
