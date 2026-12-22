import { useSyncExternalStore } from 'react';
import { screenQuery } from './screenQuery';

/** The desktop layout: a wide screen with a mouse (menu bar, docked side panel, status bar, Properties). */
export const DESKTOP_QUERY = '(min-width: 1100px) and (hover: hover) and (pointer: fine)';

const query = screenQuery(DESKTOP_QUERY);

export function useDesktop(): boolean {
  return useSyncExternalStore(query.subscribe, query.matches, () => false);
}
