/**
 * Why the menu command under the focus can't be used now ("Select a note first."), for the status
 * bar to show: a greyed-out command's tooltip only reaches a mouse.
 */
import { useSyncExternalStore } from 'react';

let hint: string | null = null;
const listeners = new Set<() => void>();

export function setMenuHint(next: string | null): void {
  if (next === hint) return;
  hint = next;
  for (const l of listeners) l();
}

export function useMenuHint(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => hint,
  );
}
