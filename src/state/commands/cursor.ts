/** Moving the cursor, selecting passages, and going to a bar. */
import { stepBar, stepPart, stepSelection } from '../../model/cursor';
import { capacityAt, firstSelection, locate } from '../../model/score';
import { voiceEvents } from '../../model/voices';
import { mainOf } from '../../model/grace';
import type { Selection } from '../../model/types';
import { store } from '../store';
import { rangeEnds, rangeFrom, wholeRange, type Range } from '../../model/range';
import { NO_RANGE, nudgeFreeText, nudgeItem, partIndex, select, setRange, visiblePartIds } from './shared';

// --- Cursor ------------------------------------------------------------------------------------

function ensureSelection(): Selection | null {
  const s = store.get();
  if (s.selection) return s.selection;
  select(firstSelection(s.score, partIndex(s.score, visiblePartIds(s)[0])));
  return null;
}

export function move(dir: 1 | -1): void {
  if (store.get().freeText) return nudgeFreeText(dir * 0.5, 0);
  // Drag items: ← → move a selected mark a quarter of a space.
  if (store.get().item) return nudgeItem(dir * 0.25, 0);
  const sel = ensureSelection();
  if (!sel) return;
  const next = stepSelection(store.get().score, sel, dir);
  if (next) select(next);
}

/** Marks go on notes. When the cursor waits on a rest just after a note, as it does after entry, step back onto that note. */
export function moveBar(dir: 1 | -1): void {
  // Drag items: Ctrl + ← → move a selected mark two spaces.
  if (store.get().item) return nudgeItem(dir * 2, 0);
  const sel = ensureSelection();
  if (!sel) return;
  const next = stepBar(store.get().score, sel, dir);
  if (next) select(next);
}

export function moveStaff(dir: 1 | -1): void {
  const sel = ensureSelection();
  if (!sel) return;
  const s = store.get();
  const next = stepPart(s.score, sel, dir, visiblePartIds(s));
  if (next) select(next);
}

// --- Range selection: stretching the passage --------------------------------------------------

/** Shift + click (or a tap while a range is showing on touch): stretch the range to this note. */
export function extendRangeTo(target: Selection): void {
  const s = store.get();
  const main = mainOf(target);
  const anchor = s.rangeEnds?.anchor ?? (s.selection ? mainOf(s.selection) : null);
  if (!anchor) {
    select(main);
    return;
  }
  const range = rangeFrom(s.score, anchor, main, visiblePartIds(s));
  setRange(range, { anchor, focus: main }, main);
}

/** Long press on touch: start a range on this note. */
export function startRange(target: Selection): void {
  const main = mainOf(target);
  select(main);
  setRange(rangeFrom(store.get().score, main, main), { anchor: main, focus: main }, main);
}

export function clearRange(): void {
  store.set({ ...NO_RANGE });
}

function rangeFocus(): Selection | null {
  const s = store.get();
  const focus = s.rangeEnds?.focus ?? s.selection;
  return focus ? mainOf(focus) : null;
}

/** Shift + ← →: move the far end of the range by a note. */
export function extendRange(dir: 1 | -1): void {
  const focus = rangeFocus();
  const next = focus && stepSelection(store.get().score, focus, dir);
  if (next) extendRangeTo(mainOf(next));
}

/** Ctrl + Shift + ← →: move the far end to the end (or start) of the next (or previous) bar. */
export function extendRangeBar(dir: 1 | -1): void {
  const focus = rangeFocus();
  const { score } = store.get();
  const loc = focus && locate(score, focus);
  if (!focus || !loc) return;
  const m = loc.measureIdx + dir;
  if (m < 0 || m >= score.bars.length) return;
  const measure = score.parts[loc.partIdx].measures[m];
  const events = voiceEvents(measure, loc.voice) ?? measure.events;
  extendRangeTo({ partId: focus.partId, eventId: events[dir === 1 ? events.length - 1 : 0].id });
}

/** Shift + Alt + ↑ ↓: take in the staff above or below. */
export function extendRangeStaff(dir: 1 | -1): void {
  const focus = rangeFocus();
  const s = store.get();
  const next = focus && stepPart(s.score, focus, dir, visiblePartIds(s));
  if (next) extendRangeTo(next);
}

/** Ctrl + A: every bar of every staff on screen. */
export function selectAll(): void {
  const s = store.get();
  const range = wholeRange(s.score, visiblePartIds(s));
  const ends = rangeEnds(s.score, range);
  setRange(range, ends, ends?.anchor ?? null);
}

// Review hooks (see history.ts): the timeline and Go to bar move the cursor with these.

/** Put the cursor at the start of a bar, on a staff (or the staff already selected, or the first on screen). */
export function goToBar(bar: number, partId?: string): void {
  const s = store.get();
  const m = Math.max(0, Math.min(bar, s.score.bars.length - 1));
  const shown = visiblePartIds(s);
  const id = partId && shown.includes(partId) ? partId : s.selection && shown.includes(s.selection.partId) ? s.selection.partId : shown[0];
  select(firstSelection(s.score, partIndex(s.score, id), m));
}

/** Go to bar (Ctrl + Alt + G): the dialog that asks for a bar number or rehearsal mark (src/ui/GoToBarDialog.tsx). */
export function openGoToBar(): void {
  store.set({ goToBarDialog: true });
}

export function closeGoToBar(): void {
  store.set({ goToBarDialog: false });
}

/** Select bars `from` to `to` (in either order) on every staff on screen, as a passage. */
export function selectBars(from: number, to: number): void {
  const s = store.get();
  const last = s.score.bars.length - 1;
  const a = Math.max(0, Math.min(Math.min(from, to), last));
  const b = Math.max(0, Math.min(Math.max(from, to), last));
  const range: Range = { fromBar: a, fromTick: 0, toBar: b, toTick: capacityAt(s.score, b), partIds: visiblePartIds(s) };
  const ends = rangeEnds(s.score, range);
  setRange(range, ends, ends?.anchor ?? null);
}
