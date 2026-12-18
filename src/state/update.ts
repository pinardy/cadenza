/**
 * App updates. A new version (every deploy) is downloaded by the service worker in the background
 * and then waits: a notice says it is ready, and the page reloads only when Reload is chosen, never
 * by itself and never while playing, recording or listening to the microphone. If another notice
 * takes its place or it is dismissed, it comes back once the person has been idle for a while.
 */
import type { RegisterSWOptions } from 'virtual:pwa-register';
import { store, type EditorState } from './store';

type Notice = NonNullable<EditorState['notice']>;
type Register = (options: RegisterSWOptions) => (reloadPage?: boolean) => Promise<void>;

export interface UpdateOptions {
  /** True while reloading would cut something off: playback, a recording, the microphone. */
  busy: () => boolean;
  reload?: () => void;
  /** Where controller changes are heard (navigator.serviceWorker). */
  container?: EventTarget;
}

/** How long with no notice and nothing happening before the update notice shows again. */
export const IDLE_MS = 30_000;
/** How often an open tab asks whether there is a new version (it also asks at every start). */
const CHECK_MS = 60 * 60_000;

const READY = 'A new version of Cadenza is ready.';
const TAKEN = 'Cadenza was updated in another tab. Reload this tab to use the new version.';
const BUSY = 'Stop playback or recording first, then reload to use the new version of Cadenza.';

/** Register the service worker, asking before a new version takes over. */
export function watchUpdates(register: Register, { busy, reload = () => window.location.reload(), container = navigator.serviceWorker }: UpdateOptions): void {
  /** 'waiting': a new version is ready; 'active': it already runs (another tab chose Reload). */
  let phase: 'none' | 'waiting' | 'active' = 'none';
  let reloading = false;
  let shown: Notice | null = null;
  let timer: number | undefined;

  const showing = () => shown !== null && store.get().notice === shown;
  /** Nothing else on screen (the update notice itself may be). */
  const free = () => (showing() || !store.get().notice) && !busy();
  const show = (text: string) => {
    shown = { text, kind: 'info', actions: [{ label: 'Reload', run: apply }] };
    store.set({ notice: shown });
  };

  function apply(): void {
    if (busy()) return show(BUSY);
    if (phase === 'active') return reload();
    reloading = true;
    void updateSW(true);
  }

  /** Show the notice again once nothing else is shown and nothing has happened for IDLE_MS. */
  const wait = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (showing()) return;
      if (free()) show(phase === 'active' ? TAKEN : READY);
      else wait();
    }, IDLE_MS);
  };

  store.subscribe(() => {
    if (phase !== 'none' && !showing()) wait();
  });

  // The new version has taken over: this tab chose Reload, or another tab did (then ask here too).
  // (The first service worker taking over, at the first visit, is not an update: phase is 'none'.)
  container?.addEventListener('controllerchange', () => {
    if (phase === 'none') return;
    if (reloading) return reload();
    phase = 'active';
    if (free()) show(TAKEN);
    else wait();
  });

  const updateSW = register({
    immediate: true,
    onNeedRefresh() {
      phase = 'waiting';
      if (free()) show(READY);
      else wait();
    },
    // Instead of reloading at once when the new version takes over (see below).
    onNeedReload() {},
    onRegisteredSW(_url, registration) {
      if (!registration) return;
      window.setInterval(() => {
        if (navigator.onLine && document.visibilityState === 'visible') void registration.update().catch(() => undefined);
      }, CHECK_MS);
    },
  });
}
