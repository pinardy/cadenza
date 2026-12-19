/**
 * Small bar dialogs (desktop menu bar, command search): Key signature…, Time signature…, Clef…,
 * Repeat ending… and Insert bars…. Each sets one thing from the selected bar onwards (or over the
 * selected bars, for an ending; Insert bars… adds empty bars) and applies it as one undo step. The open dialog is kept here (not in App), so any menu
 * can open one with openBarDialog(); BarDialogHost shows it and loads the dialogs on first use.
 */
import { lazy, Suspense, useSyncExternalStore } from 'react';
import { store } from '../state/store';
import { barTarget, type BarDialogKind, type BarTarget } from './barChange';

// The dialogs themselves: src/ui/BarDialogs.tsx.
const BarDialogs = lazy(() => import('./BarDialogs'));

export * from './barChange';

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
