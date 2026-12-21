/**
 * Files handed to the installed app by the system:
 * - "Open with Cadenza" on a computer (manifest file_handlers) arrives through window.launchQueue;
 * - "Share" to Cadenza on Android (manifest share_target) is a POST that the service worker
 *   (public/share-target.js) keeps in the 'cadenza-shared' cache before opening ./?shared=1.
 * Each opens like a dropped file (src/io/drop.ts): scores open in the library, a backup restores.
 *
 * A link that carries a score in its fragment (`#score=…`, made by Share → Link; src/io/shareLink.ts)
 * opens the same way, as a new score, whether the app starts with it or it arrives while the app is open.
 */
import { openDropped } from '../io/drop';
import type { ScoreFileHandle } from '../io/fileAccess';
import { openScoreFile } from './commands';
import { openScore } from './commands/open';
import { restoreMessage, restoreScores } from './scores';
import { store } from './store';

interface LaunchParams {
  readonly files?: readonly ScoreFileHandle[];
}

interface LaunchQueue {
  setConsumer(consumer: (params: LaunchParams) => void): void;
}

export const SHARED_CACHE = 'cadenza-shared';

/** Open files one after another, once the library has started (so it does not switch away from them). */
async function openAll(files: File[], handles: Map<File, ScoreFileHandle>, ready: Promise<unknown>): Promise<void> {
  if (!files.length) return;
  await ready.catch(() => undefined);
  await openDropped(files, {
    openScore: (file) => openScoreFile(file, handles.get(file)),
    restore: async (text) => restoreMessage(await restoreScores(text)),
    notify: (text, kind = 'info') => store.set({ notice: { text, kind } }),
  });
}

/** Files the system opened the app with: their handles are kept, so a Cadenza file saves back to itself. */
export async function openLaunched(params: LaunchParams, ready: Promise<unknown>): Promise<void> {
  const handles = new Map<File, ScoreFileHandle>();
  for (const handle of params.files ?? []) {
    if (handle.kind !== 'file') continue;
    try {
      handles.set(await handle.getFile(), handle);
    } catch {
      store.set({ notice: { text: `${handle.name} could not be read.`, kind: 'error' } });
    }
  }
  await openAll([...handles.keys()], handles, ready);
}

/** Take the files the service worker kept from a share (and clear them). */
export async function takeSharedFiles(cacheStorage: CacheStorage | undefined = globalThis.caches): Promise<File[]> {
  if (!cacheStorage) return [];
  const cache = await cacheStorage.open(SHARED_CACHE);
  const requests = [...(await cache.keys())].sort((a, b) => a.url.localeCompare(b.url, undefined, { numeric: true }));
  const files: File[] = [];
  for (const req of requests) {
    const res = await cache.match(req);
    await cache.delete(req);
    if (!res) continue;
    const name = decodeURIComponent(res.headers.get('X-File-Name') ?? '') || 'Shared file';
    files.push(new File([await res.blob()], name, { type: res.headers.get('Content-Type') ?? '' }));
  }
  return files;
}

// --- A score in the link (#score=…) ---

/** The fragment carries a score (the same test as hasScoreLink, kept here so the reader loads only when needed). */
const SCORE_LINK = /(?:^#|&)score=/;

/**
 * Open the score in the page's link, if it has one, as a new score: nothing in the library is
 * replaced. The fragment is taken off the address first, so reloading does not open it again (nor
 * does a damaged link complain twice). A link that cannot be read says why and changes nothing.
 */
export async function openLinked(ready: Promise<unknown>, win: Window = window): Promise<void> {
  const hash = win.location.hash ?? '';
  if (!SCORE_LINK.test(hash)) return;
  const url = new URL(win.location.href);
  win.history.replaceState(win.history.state, '', url.pathname + url.search);
  await ready.catch(() => undefined);
  try {
    // Bundle size: the link reader (with the unpacker) is a chunk of its own.
    const { readScoreLink } = await import('../io/shareLink');
    const score = readScoreLink(hash);
    openScore(score, `Opened ${score.title.trim() ? `“${score.title.trim()}”` : 'a score'} from a link. It is a copy of your own.`);
  } catch (err) {
    const text = err instanceof Error && err.name === 'ShareLinkError' ? err.message : 'The score in this link could not be opened.';
    store.set({ notice: { text, kind: 'error' } });
  }
}

/** At start-up: take launches from the system and shared files. `ready` settles once the library has started. */
export function watchLaunches(ready: Promise<unknown>, win: Window = window): void {
  const queue = (win as Window & { launchQueue?: LaunchQueue }).launchQueue;
  queue?.setConsumer((params) => void openLaunched(params, ready));
  // A score link: the one the app was opened with, and any followed (or pasted in the address bar) later.
  void openLinked(ready, win);
  win.addEventListener?.('hashchange', () => void openLinked(ready, win));
  const url = new URL(win.location.href);
  if (!url.searchParams.has('shared')) return;
  // Reloading must not open the files again.
  url.searchParams.delete('shared');
  win.history.replaceState(win.history.state, '', url.pathname + url.search + url.hash);
  void takeSharedFiles()
    .then((files) => {
      if (!files.length) store.set({ notice: { text: 'Nothing was shared that Cadenza can open.', kind: 'error' } });
      return openAll(files, new Map(), ready);
    })
    .catch(() => store.set({ notice: { text: 'The shared files could not be opened.', kind: 'error' } }));
}
