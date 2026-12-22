import type { Page } from '@playwright/test';

// Finding where a page error comes from. WebKit now and then reports "Context is stopped" when a
// test reloads the page, as an unhandled promise rejection with no stack. With `traceRejections`
// the page notes which browser call was refused (storage, the service worker, sound, a download),
// and `withTrace` adds those notes to a failing test's errors, so the CI log names the call.

/** A page error with where it was thrown, when the browser says. */
export function told(e: Error): string {
  const stack = e.stack?.trim();
  return stack && stack !== e.message ? `${e.message}\n${stack}` : e.message;
}

let notes: string[] = [];

/** The errors of a failing test, with what the page noted; nothing is added to a passing one. */
export function withTrace(errors: string[]): string[] {
  const seen = notes;
  notes = [];
  return errors.length ? [...errors, ...seen.slice(-40)] : errors;
}

/** Start noting refused browser calls on this page (before it is opened). */
export async function traceRejections(page: Page): Promise<void> {
  page.on('console', (m) => {
    if (m.text().startsWith('[trace]')) notes.push(m.text());
  });
  await page.addInitScript(() => {
    // What a page notes while it is being left never reaches the test's console, so the notes are also kept
    // in storage and said again by the page that loads next.
    const KEPT = 'e2e-trace';
    const kept = (): string[] => {
      try {
        return JSON.parse(localStorage.getItem(KEPT) ?? '[]') as string[];
      } catch {
        return [];
      }
    };
    for (const line of kept()) console.warn(`${line} (said again after the reload)`);
    try {
      localStorage.removeItem(KEPT);
    } catch {
      // No storage: the console alone.
    }
    const say = (text: string) => {
      const line = `[trace] ${Math.round(performance.now())}ms ${text}`;
      console.warn(line);
      try {
        localStorage.setItem(KEPT, JSON.stringify([...kept(), line].slice(-30)));
      } catch {
        // No storage: the console alone.
      }
    };
    const brief = (r: unknown) => {
      const e = r as { name?: string; message?: string; stack?: string; constructor?: { name?: string } } | null;
      return `${e?.constructor?.name ?? typeof r} ${e?.name ?? ''}: ${e?.message ?? String(r)}${e?.stack ? `\n${e.stack.slice(0, 800)}` : ''}`;
    };
    // Each call that returns a promise: say so when it is refused. Listening does not change what the app gets.
    const watch = (owner: object | undefined | null, method: string, label: string) => {
      const target = owner as Record<string, unknown> | undefined | null;
      const original = target?.[method];
      if (!target || typeof original !== 'function') return;
      target[method] = function (this: unknown, ...args: unknown[]) {
        const at = performance.now();
        const result: unknown = (original as (...a: unknown[]) => unknown).apply(this, args);
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          const what = typeof args[0] === 'string' ? ` ${args[0].slice(0, 80)}` : '';
          (result as Promise<unknown>).then(undefined, (err: unknown) => say(`${label}${what} refused ${Math.round(performance.now() - at)}ms after the call: ${brief(err)}`));
        }
        return result;
      };
    };
    const w = window as unknown as Record<string, { prototype?: object } | undefined>;
    for (const m of ['open', 'match', 'keys', 'has', 'delete']) watch(w.CacheStorage?.prototype, m, `caches.${m}`);
    for (const m of ['match', 'matchAll', 'keys', 'put', 'add', 'addAll', 'delete']) watch(w.Cache?.prototype, m, `cache.${m}`);
    for (const m of ['register', 'getRegistration', 'getRegistrations']) watch(w.ServiceWorkerContainer?.prototype, m, `serviceWorker.${m}`);
    for (const m of ['update', 'unregister']) watch(w.ServiceWorkerRegistration?.prototype, m, `registration.${m}`);
    for (const m of ['request', 'query']) watch(w.LockManager?.prototype, m, `locks.${m}`);
    for (const m of ['persist', 'persisted', 'estimate', 'getDirectory']) watch(w.StorageManager?.prototype, m, `storage.${m}`);
    for (const c of ['BaseAudioContext', 'AudioContext', 'OfflineAudioContext', 'webkitAudioContext', 'webkitOfflineAudioContext'])
      for (const m of ['resume', 'suspend', 'close', 'decodeAudioData', 'startRendering']) watch(w[c]?.prototype, m, `${c}.${m}`);
    watch(w.AudioWorklet?.prototype, 'addModule', 'audioWorklet.addModule');
    watch(w.Worklet?.prototype, 'addModule', 'worklet.addModule');
    for (const m of ['arrayBuffer', 'blob', 'json', 'text']) watch(w.Response?.prototype, m, `response.${m}`);
    watch(w.FontFaceSet?.prototype, 'load', 'fonts.load');
    watch(w.Clipboard?.prototype, 'writeText', 'clipboard.writeText');
    watch(window, 'fetch', 'fetch');
    window.addEventListener('unhandledrejection', (e) => say(`unhandled rejection: ${brief(e.reason)}`));
    window.addEventListener('pagehide', () => say('page hidden (leaving or reloading)'));
    window.addEventListener('error', (e) => say(`error event: ${e.message} at ${e.filename}:${e.lineno}`));
    // Workers have their own errors: say when one starts, and what it reports.
    const NativeWorker = window.Worker;
    if (typeof NativeWorker === 'function') {
      window.Worker = new Proxy(NativeWorker, {
        construct(target, args: ConstructorParameters<typeof Worker>) {
          const worker = new target(...args);
          const url = String(args[0]).slice(-60);
          say(`worker started: ${url}`);
          worker.addEventListener('error', (e) => say(`worker ${url} error: ${e.message}`));
          return worker;
        },
      });
    }
  });
}
