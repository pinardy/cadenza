/**
 * The guided tour: a few steps over the real app, each done by doing it (write a note, pick a
 * length, add a mark, play, export). This is only where the tour is; src/ui/Tour.tsx shows it.
 */
import { useSyncExternalStore } from 'react';

/** The step being shown (0-based), or null when the tour is off. */
let step: number | null = null;
const listeners = new Set<() => void>();

function set(next: number | null): void {
  if (next === step) return;
  step = next;
  for (const l of listeners) l();
}

export const tourStep = (): number | null => step;
export const startTour = (): void => set(0);
export const endTour = (): void => set(null);
export const goToTourStep = (n: number): void => set(n);

export function useTourStep(): number | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => step,
  );
}
