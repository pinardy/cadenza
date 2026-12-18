import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RegisterSWOptions } from 'virtual:pwa-register';
import { store } from '../src/state/store';
import { IDLE_MS, watchUpdates } from '../src/state/update';

let sw: RegisterSWOptions;
const updateSW = vi.fn(async () => undefined);
const reload = vi.fn();
let busy = false;
let container: EventTarget;
const takeOver = () => container.dispatchEvent(new Event('controllerchange'));

beforeEach(() => {
  vi.useFakeTimers();
  store.set({ notice: null });
  busy = false;
  // A watcher per test, each with its own service worker container.
  container = new EventTarget();
  watchUpdates((options) => ((sw = options), updateSW), { busy: () => busy, reload, container });
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

const reloadButton = () => store.get().notice?.actions?.find((a) => a.label === 'Reload');

it('asks before updating, never while busy, and comes back after other notices', () => {
  store.set({ notice: { text: 'Saved.', kind: 'info' } });
  sw.onNeedRefresh!();
  expect(store.get().notice?.text).toBe('Saved.');
  store.set({ notice: null });
  vi.advanceTimersByTime(IDLE_MS);
  expect(store.get().notice?.text).toBe('A new version of Cadenza is ready.');

  // Dismissed: shown again once idle.
  store.set({ notice: null });
  vi.advanceTimersByTime(IDLE_MS);
  busy = true;
  reloadButton()!.run();
  expect(updateSW).not.toHaveBeenCalled();
  expect(store.get().notice?.text).toMatch(/^Stop playback/);

  busy = false;
  reloadButton()!.run();
  expect(updateSW).toHaveBeenCalledWith(true);
  takeOver();
  expect(reload).toHaveBeenCalledOnce();
});

it('a version taken over by another tab waits for Reload here', () => {
  sw.onNeedRefresh!();
  takeOver();
  expect(reload).not.toHaveBeenCalled();
  expect(store.get().notice?.text).toMatch(/updated in another tab/);
  reloadButton()!.run();
  expect(reload).toHaveBeenCalledOnce();
  expect(updateSW).not.toHaveBeenCalled();
});
