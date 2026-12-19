/**
 * Small bar dialogs (desktop menu bar, command search): Key signature…, Time signature…, Clef…,
 * Repeat ending… and Insert bars…. Each sets one thing from the selected bar onwards (or over the
 * selected bars, for an ending; Insert bars… adds empty bars) and applies it as one undo step. The open dialog is kept here (not in App), so any menu
 * can open one with openBarDialog(); BarDialogHost shows it and loads the dialogs on first use.
 */
import { lazy, Suspense, useSyncExternalStore } from 'react';
import type { EditResult } from '../model/edit';
import { appendBars, insertBar, setKey, setTime } from '../model/edit';
import { locate } from '../model/score';
import { endingRun, setClefFrom, setEnding } from '../model/structure';
import type { Clef, Score, TimeSig } from '../model/types';
import { applyScore } from '../state/commands';
import { store, type EditorState } from '../state/store';

// The dialogs themselves: src/ui/BarDialogs.tsx.
const BarDialogs = lazy(() => import('./BarDialogs'));

export type BarDialogKind = 'key' | 'time' | 'clef' | 'ending' | 'insert';

/** Where Insert bars… puts the new bars: before or after the bar, or after the last bar. */
export type InsertWhere = 'before' | 'after' | 'end';

/** The most bars one Insert bars… adds. */
export const MAX_INSERT = 200;

/** What a dialog works on: the bar it starts at, how many bars are selected, and the staff. */
export interface BarTarget {
  bar: number;
  /** Bars selected from `bar` on (1 without a passage). */
  bars: number;
  partId: string;
  /** A single note or rest is selected (not a passage): where it starts in its bar, in ticks. */
  tick?: number;
}

export type BarChange =
  | { kind: 'time'; time: TimeSig }
  | { kind: 'key'; key: number }
  | { kind: 'clef'; partId: string; clef: Clef; tick?: number }
  | { kind: 'ending'; numbers: number[]; length: number }
  | { kind: 'insert'; count: number; where: InsertWhere };

/** The selected bars (a passage), else the bar at the cursor, else bar 1. */
export function barTarget(s: Pick<EditorState, 'score' | 'selection' | 'range'>): BarTarget {
  const last = s.score.bars.length - 1;
  const loc = locate(s.score, s.selection);
  const partId = (loc && s.score.parts[loc.partIdx]?.id) ?? s.range?.partIds[0] ?? s.score.parts[0].id;
  if (s.range) {
    const bar = Math.min(last, s.range.fromBar);
    // The end is exclusive: a passage that ends at the start of a bar leaves that bar out.
    const to = Math.min(last, s.range.toTick > 0 || s.range.toBar === s.range.fromBar ? s.range.toBar : s.range.toBar - 1);
    return { bar, bars: Math.max(1, to - bar + 1), partId };
  }
  return { bar: Math.max(0, Math.min(last, loc?.measureIdx ?? 0)), bars: 1, partId, tick: loc?.tick };
}

/** The edit a dialog's OK makes, or null when it changes nothing. */
export function barChange(score: Score, bar: number, change: BarChange): EditResult | null {
  switch (change.kind) {
    case 'time':
      return setTime(score, bar, change.time);
    case 'key':
      return setKey(score, bar, change.key);
    case 'clef':
      return setClefFrom(score, change.partId, bar, change.clef, change.tick ?? 0);
    case 'ending':
      return setEnding(score, bar, change.numbers, change.length);
    case 'insert': {
      const count = Math.max(0, Math.min(MAX_INSERT, Math.round(change.count) || 0));
      if (!count) return null;
      if (change.where === 'end') return appendBars(score, count);
      // Each new bar goes in at the same place, so they end up together.
      let next = score;
      for (let i = 0; i < count; i++) next = insertBar(next, change.where === 'after' ? bar + 1 : bar).score;
      return { score: next, selection: null };
    }
  }
}

/** Apply a dialog's change to the open score as one undo step. False when nothing changed. */
export function applyBarChange(bar: number, change: BarChange): boolean {
  const score = store.get().score;
  const next = barChange(score, bar, change)?.score;
  // OK without a change (a key some edits rewrite to the same) adds no undo step.
  return !!next && JSON.stringify(next) !== JSON.stringify(score) && applyScore(next);
}

/** The ending a dialog starts from: the one at the bar (from its first bar), or a new one over the selected bars. */
export function endingStart(score: Score, target: BarTarget): { bar: number; numbers: number[]; length: number } {
  const run = target.bars === 1 ? endingRun(score, target.bar) : null;
  if (run) return { bar: run[0], numbers: score.bars[run[0]].ending?.numbers ?? [], length: run[1] - run[0] + 1 };
  // A new ending after another one takes the next number (2 after 1).
  const before = target.bar > 0 ? score.bars[target.bar - 1].ending?.numbers : undefined;
  return { bar: target.bar, numbers: [before?.length ? Math.max(...before) + 1 : 1], length: target.bars };
}

let open: { kind: BarDialogKind; target: BarTarget } | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Open one of the bar dialogs for the selected bar (or close it with null). */
export function openBarDialog(kind: BarDialogKind | null): void {
  open = kind ? { kind, target: barTarget(store.get()) } : null;
  listeners.forEach((fn) => fn());
}

/** Mount once: shows whichever bar dialog is open. */
export function BarDialogHost() {
  const current = useSyncExternalStore(subscribe, () => open);
  if (!current) return null;
  return (
    <Suspense fallback={null}>
      <BarDialogs kind={current.kind} target={current.target} onClose={() => openBarDialog(null)} />
    </Suspense>
  );
}
