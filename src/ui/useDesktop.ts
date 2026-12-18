import { useSyncExternalStore } from 'react';

/** The desktop layout: a wide screen with a mouse (menu bar, docked side panel, status bar, Properties). */
export const DESKTOP_QUERY = '(min-width: 1100px) and (hover: hover) and (pointer: fine)';

const query = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(DESKTOP_QUERY) : null;

export function useDesktop(): boolean {
  return useSyncExternalStore(
    (on) => {
      query?.addEventListener('change', on);
      return () => query?.removeEventListener('change', on);
    },
    () => !!query?.matches,
    () => false,
  );
}
