/**
 * The guided tour: a few steps over the real app, each done by doing it (write a note, pick a
 * length, add a mark, play, export). This is only where the tour is; src/ui/Tour.tsx shows it.
 */
import { useSyncExternalStore } from 'react';

/** Which tour is on and the step being shown (0-based), or null when no tour is on. */
export interface TourAt {
  id: string;
  step: number;
}

let at: TourAt | null = null;
const listeners = new Set<() => void>();

function set(next: TourAt | null): void {
  if (next?.id === at?.id && next?.step === at?.step) return;
  at = next;
  for (const l of listeners) l();
}

export const tourAt = (): TourAt | null => at;
/** Start a tour: the core one, or one of the short ones by its id (src/ui/tourSteps.ts). */
export const startTour = (id = 'core'): void => set({ id, step: 0 });
export const endTour = (): void => set(null);
export const goToTourStep = (n: number): void => {
  if (at) set({ id: at.id, step: n });
};

export function useTourAt(): TourAt | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => at,
  );
}
