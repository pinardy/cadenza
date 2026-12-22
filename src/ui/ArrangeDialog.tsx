/**
 * Arrange: Explode, Reduce and the transformations of a selected passage (Invert, Retrograde,
 * Double, Halve, diatonic steps), and Harmonise, which also works on the whole melody with nothing
 * selected. The menu items appear in the File menu and in the range bar;
 * the tools that need choices open a small dialog. The open dialog is kept here (not in App), so
 * any menu can open one with openArrange().
 */
import { lazy, Suspense, useState, useSyncExternalStore, type ReactNode } from 'react';
import { diatonicPassage, scalePassage } from '../state/commands';
import { useEditor } from '../state/store';
import { hintFor, useBindings } from './keymapStore';

// The dialogs themselves: src/ui/ArrangeDialogs.tsx.
const ArrangeDialogs = lazy(() => import('./ArrangeDialogs'));
const HarmoniseDialog = lazy(() => import('./HarmoniseDialog'));

export type ArrangeDialogKind = 'explode' | 'reduce' | 'harmonise' | 'invert' | 'retrograde';

let open: ArrangeDialogKind | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Open one of the Arrange dialogs (or close it with null). */
export function openArrange(kind: ArrangeDialogKind | null): void {
  open = kind;
  listeners.forEach((fn) => fn());
}

/** The menu entries, for the File menu and the range bar's Arrange menu. */
export function ArrangeItems({ item }: { item: (label: string, action: () => void, hint?: string) => ReactNode }) {
  const [transform, setTransform] = useState(false);
  const bindings = useBindings();
  return (
    <>
      {item('Explode…', () => openArrange('explode'))}
      {item('Reduce…', () => openArrange('reduce'))}
      {item('Harmonise…', () => openArrange('harmonise'))}
      <button type="button" role="menuitem" tabIndex={-1} className="menu-item menu-sub" aria-expanded={transform} onClick={() => setTransform(!transform)}>
        <span>Transform</span>
        <span className="menu-hint" aria-hidden="true">
          {transform ? '▾' : '▸'}
        </span>
      </button>
      {transform && (
        <div className="menu-group" role="group" aria-label="Transform">
          {item('Invert…', () => openArrange('invert'))}
          {item('Retrograde…', () => openArrange('retrograde'))}
          {item('Double note values', () => void scalePassage(2))}
          {item('Halve note values', () => void scalePassage(0.5))}
          {item('Up a step in the key', () => void diatonicPassage(1), hintFor(bindings, 'stepUp'))}
          {item('Down a step in the key', () => void diatonicPassage(-1), hintFor(bindings, 'stepDown'))}
        </div>
      )}
    </>
  );
}

/** Mount once: shows whichever Arrange dialog is open (the dialogs load when one first opens). */
export function ArrangeHost() {
  const kind = useSyncExternalStore(subscribe, () => open);
  const range = useEditor((s) => s.range);
  const score = useEditor((s) => s.score);
  if (kind === 'harmonise') {
    return (
      <Suspense fallback={null}>
        <HarmoniseDialog score={score} range={range} onClose={() => openArrange(null)} />
      </Suspense>
    );
  }
  if (!kind || !range) return null;
  return (
    <Suspense fallback={null}>
      <ArrangeDialogs kind={kind} score={score} range={range} onClose={() => openArrange(null)} />
    </Suspense>
  );
}
