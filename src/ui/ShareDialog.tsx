/**
 * Share… (File menu, phone File drawer, command search): send the score to another app with the
 * system share sheet. Only offered where this browser can share files (canShareFiles). Any menu can
 * open it with openShare(); ShareDialogHost shows it and loads the dialog (src/ui/SharePanel.tsx)
 * on first use.
 */
import { lazy, Suspense, useSyncExternalStore } from 'react';

const SharePanel = lazy(() => import('./SharePanel'));

let open = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Open (or close) the Share dialog. */
export function openShare(show = true): void {
  open = show;
  listeners.forEach((fn) => fn());
}

/** Mount once: shows the Share dialog while it is open. */
export function ShareDialogHost() {
  const shown = useSyncExternalStore(subscribe, () => open);
  if (!shown) return null;
  return (
    <Suspense fallback={null}>
      <SharePanel onClose={() => openShare(false)} />
    </Suspense>
  );
}
