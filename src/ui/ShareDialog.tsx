/**
 * Share… (File menu, phone File drawer, command search): send the score to another app with the
 * system share sheet, or as a link that carries the score. Share… is only offered where this browser
 * can share files (canShareFiles); Copy link… opens the same dialog on Link everywhere. Any menu can
 * open it with openShare(); ShareDialogHost shows it and loads the dialog (src/ui/SharePanel.tsx)
 * on first use.
 */
import { lazy, Suspense, useSyncExternalStore } from 'react';

const SharePanel = lazy(() => import('./SharePanel'));

let open = false;
/** 'link': open on Link, whatever was last chosen. */
let start: 'link' | undefined;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Open (or close) the Share dialog. `first` 'link' opens it on Link; otherwise on the last choice. */
export function openShare(show = true, first?: 'link'): void {
  open = show;
  start = first;
  listeners.forEach((fn) => fn());
}

/** Mount once: shows the Share dialog while it is open. */
export function ShareDialogHost() {
  const shown = useSyncExternalStore(subscribe, () => open);
  if (!shown) return null;
  return (
    <Suspense fallback={null}>
      <SharePanel first={start} onClose={() => openShare(false)} />
    </Suspense>
  );
}
