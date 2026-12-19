import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/instrument-sans';
import '@fontsource-variable/eb-garamond';
// The music fonts (embedded in the bundle, so they work offline).
import './render/musicFonts';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { embedded } from './env';
import { AppBoundary } from './ui/ErrorBoundary';
import { startScores } from './state/scores';
import { startMediaSession } from './state/mediaSession';
import { watchLaunches } from './state/launch';
import { isRecording } from './state/recorder';
import { micRunning } from './state/micInput';
import { store } from './state/store';
import { watchUpdates } from './state/update';
import { preloadDesktop } from './ui/desktopParts';
import { preloadOnIdle } from './ui/lazyParts';
import { DESKTOP_QUERY } from './ui/useDesktop';
import { WIDE_QUERY } from './ui/useLayout';
import './styles/index.css';

// The service worker caches the app so it opens with no connection. A new version waits for Reload.
if (!embedded) watchUpdates(registerSW, { busy: () => store.get().playing || isRecording() || micRunning() });

// Open the score library (IndexedDB) while the fonts load.
const libraryReady = startScores();
// The installed app: files opened with it, or shared to it, open once the library is ready.
if (!embedded) watchLaunches(libraryReady);
// Media keys and the system's media controls follow playback.
startMediaSession();

/** Notation is measured with the music font, so wait for it before the first draw. */
async function fontsReady(): Promise<void> {
  const wanted = ['30px Bravura', '12px Academico', 'italic 12px Academico'].map((f) => document.fonts.load(f));
  const timeout = new Promise((resolve) => window.setTimeout(resolve, 3000));
  await Promise.race([Promise.allSettled(wanted), timeout]);
}

// Bundle size: the desktop layout's menu bar, side panel and status bar are a chunk of their own;
// fetch it alongside the fonts so they show on the first paint. Wide tablets dock the side panel too;
// phones and upright tablets never fetch it.
const docked = [DESKTOP_QUERY, WIDE_QUERY].some((q) => window.matchMedia?.(q).matches);
const desktopReady = docked ? preloadDesktop().catch(() => undefined) : undefined;

void Promise.all([fontsReady(), desktopReady]).then(() => {
  createRoot(document.getElementById('root') as HTMLElement).render(
    <StrictMode>
      <AppBoundary>
        <App />
      </AppBoundary>
    </StrictMode>,
  );
  // Parts shown only once opened (the check, the filter, ...): fetched once the page is idle.
  preloadOnIdle();
});
