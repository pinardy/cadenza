/** Keep the screen on while the hands are on an instrument (performance mode, play-along practice). */

type Sentinel = { release(): Promise<void> };

/** Keep the screen awake until the function returned is called. Does nothing where browsers cannot. */
export function keepAwake(): () => void {
  const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } };
  let lock: Sentinel | null = null;
  let live = true;
  const ask = () => {
    if (!nav.wakeLock || document.visibilityState !== 'visible') return;
    nav.wakeLock
      .request('screen')
      .then((l) => {
        if (live) lock = l;
        else void l.release();
      })
      .catch(() => undefined);
  };
  ask();
  // The lock is let go when the tab is hidden; take it again on coming back.
  document.addEventListener('visibilitychange', ask);
  return () => {
    live = false;
    document.removeEventListener('visibilitychange', ask);
    void lock?.release().catch(() => undefined);
  };
}
