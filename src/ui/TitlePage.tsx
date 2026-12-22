/**
 * Title page… (Layout menu, the phone's File drawer, Score setup, command search): everything
 * printed around the title in one place. Any menu can open it with openTitlePage(); TitlePageHost
 * shows it and loads the dialog (TitlePageDialog.tsx) on first use.
 */
import { lazy, Suspense, useSyncExternalStore } from 'react';

const TitlePageDialog = lazy(() => import('./TitlePageDialog'));

let open = false;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Open (or close) the Title page dialog. */
export function openTitlePage(show = true): void {
  open = show;
  listeners.forEach((fn) => fn());
}

/** Mount once: shows the Title page dialog while it is open. */
export function TitlePageHost() {
  const shown = useSyncExternalStore(subscribe, () => open);
  if (!shown) return null;
  return (
    <Suspense fallback={null}>
      <TitlePageDialog onClose={() => openTitlePage(false)} />
    </Suspense>
  );
}
