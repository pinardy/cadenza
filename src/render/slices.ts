/**
 * Performance: drawing the rest of a big score in slices, so the page never stops answering.
 * While nothing waits for it, a slice runs when the browser is idle. When something does (the bar
 * gone to, the place scrolled to, the bar being played), slices run one after another, each a task
 * of its own, so typing, scrolling and painting get their turn between them.
 */
import type { DrawTarget, EngraveJob, Layout } from './engrave';

/** How long one slice draws when hurrying (ms). */
export const SLICE_MS = 32;
/**
 * What the slices draw is put into the page this often (ms). Each time costs the browser a pass over the whole
 * score, so not after every slice; and it costs by how much is put in, so not much less often either.
 */
export const PLACE_EVERY_MS = 300;
/** While nothing waits, the overlays over the score (which cost time growing with the score) are shown again this often (ms). */
export const SHOW_EVERY_MS = 2500;

export interface SliceTimers {
  now: () => number;
  /** Run when the browser is idle; `remaining` is how long the slice may take. */
  idle: (run: (remaining: number) => void) => () => void;
  /** Run as the next task. */
  soon: (run: () => void) => () => void;
}

export interface SliceDriver {
  /** Draw to `target` without waiting for the browser to be idle. */
  hurry(target: DrawTarget): void;
  stop(): void;
}

export interface SliceEvents {
  /** A slice drew something: the layout so far (cheap: every slice). */
  drawn: (layout: Layout) => void;
  /** Show the layout: when all is drawn, when what was hurried to is, and now and then meanwhile. */
  show: (layout: Layout) => void;
  fail: (err: unknown) => void;
}

/** Draw the rest of `job` in slices. */
export function drawInSlices(job: EngraveJob, events: SliceEvents, timers: SliceTimers = browserTimers()): SliceDriver {
  let wanted: DrawTarget | null = null;
  let shownAt = timers.now();
  let placedAt = timers.now();
  let placed = job.layout;
  let cancel: (() => void) | null = null;
  let stopped = false;
  const slice = (ms: number) => {
    cancel = null;
    if (stopped || job.done) return;
    const end = timers.now() + ms;
    let layout: Layout;
    try {
      layout = job.run(() => timers.now() < end, timers.now() - placedAt < PLACE_EVERY_MS ? { unless: wanted ?? undefined } : undefined);
    } catch (err) {
      stopped = true;
      job.cancel();
      events.fail(err);
      return;
    }
    if (layout === placed) {
      // Drawn, but not in the page yet: nothing new to tell.
      schedule();
      return;
    }
    placed = layout;
    placedAt = timers.now();
    const arrived = !!wanted && job.reached(wanted);
    if (arrived) wanted = null;
    if (job.done || arrived || (!wanted && timers.now() - shownAt > SHOW_EVERY_MS)) {
      shownAt = timers.now();
      events.show(layout);
    } else events.drawn(layout);
    if (!job.done) schedule();
  };
  const schedule = () => {
    cancel = wanted ? timers.soon(() => slice(SLICE_MS)) : timers.idle((remaining) => slice(Math.max(12, remaining)));
  };
  if (!job.done) schedule();
  return {
    hurry(target) {
      if (stopped || job.done || job.reached(target)) return;
      // The farthest of what is waited for.
      wanted = wanted ? { y: maxOf(wanted.y, target.y), bar: maxOf(wanted.bar, target.bar) } : { y: target.y, bar: target.bar };
      cancel?.();
      schedule();
    },
    stop() {
      stopped = true;
      cancel?.();
      cancel = null;
    },
  };
}

const maxOf = (a: number | undefined, b: number | undefined) => (a === undefined ? b : b === undefined ? a : Math.max(a, b));

function browserTimers(): SliceTimers {
  const idle = window.requestIdleCallback ?? ((cb: IdleRequestCallback) => window.setTimeout(() => cb({ didTimeout: false, timeRemaining: () => 12 }), 1));
  const cancelIdle = window.cancelIdleCallback ?? window.clearTimeout;
  return {
    now: () => performance.now(),
    idle: (run) => {
      const id = idle((deadline) => run(deadline.timeRemaining()), { timeout: 1000 });
      return () => cancelIdle(id);
    },
    // A message is a task of its own, and (unlike a timer) is not held back when many follow one another.
    soon: (run) => {
      if (typeof MessageChannel === 'undefined') {
        const id = window.setTimeout(run, 0);
        return () => window.clearTimeout(id);
      }
      let live = true;
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        if (live) run();
      };
      channel.port2.postMessage(null);
      return () => {
        live = false;
        channel.port1.close();
      };
    },
  };
}
