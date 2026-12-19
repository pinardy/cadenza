import { useSyncExternalStore } from 'react';
import { DESKTOP_QUERY } from './useDesktop';

/**
 * The app's layout:
 * - 'desktop': a wide screen with a mouse. Menu bar, docked side panel, status bar, Properties.
 * - 'wide': a wide landscape screen with any pointer, such as an iPad held sideways. The keypad
 *   is docked in the side panel and the piano runs under the score, but the touch top bar stays.
 * - 'phone': everything else (phones, tablets held upright). The keypad sits in the dock at the foot.
 */
export type Layout = 'phone' | 'wide' | 'desktop';

/** The wide layout: at least 1000 px across, in landscape. Keep in step with the side panel's media query in src/styles/side-panel.css. */
export const WIDE_QUERY = '(min-width: 1000px) and (orientation: landscape)';

/** The layout for a screen, given a test of a media query (window.matchMedia's `matches`). */
export function layoutFor(matches: (query: string) => boolean): Layout {
  if (matches(DESKTOP_QUERY)) return 'desktop';
  if (matches(WIDE_QUERY)) return 'wide';
  return 'phone';
}

const lists = typeof window !== 'undefined' && window.matchMedia ? new Map([DESKTOP_QUERY, WIDE_QUERY].map((q) => [q, window.matchMedia(q)])) : null;
const queries = lists ? [...lists.values()] : [];

export function useLayout(): Layout {
  return useSyncExternalStore(
    (on) => {
      for (const q of queries) q.addEventListener('change', on);
      return () => {
        for (const q of queries) q.removeEventListener('change', on);
      };
    },
    () => layoutFor((query) => !!lists?.get(query)?.matches),
    () => 'phone',
  );
}
