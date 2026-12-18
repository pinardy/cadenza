/**
 * Media Session: lock-screen, headset and keyboard media keys play, pause and stop, step a bar
 * (seek) or a rehearsal mark (previous / next track), and the system's media controls show the
 * score's title and composer. Active from Play until playback stops; a pause keeps it, so Play
 * there carries on. Opening another score ends it. Does nothing where the API is missing.
 *
 * Browsers build the session from media elements, not Web Audio, so a silent looping <audio>
 * element plays alongside. It is its own output: the AudioContext (and recording timing) never waits on it.
 */
import { locate } from '../model/score';
import type { Score } from '../model/types';
import { goToBar, isPaused, stopPlayback, togglePlayback } from './commands';
import { store } from './store';

type State = 'none' | 'playing' | 'paused';

const ICONS = [
  { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
  { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
];

/** A silent WAV (8 kHz, 8-bit mono, 6 s: Android wants 5 s or more before it shows controls), made here so it works offline. */
function silentWav(): Blob {
  const rate = 8000;
  const n = rate * 6;
  const b = new DataView(new ArrayBuffer(44 + n));
  const text = (at: number, t: string) => [...t].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  b.setUint32(4, 36 + n, true);
  text(8, 'WAVEfmt ');
  b.setUint32(16, 16, true);
  b.setUint16(20, 1, true); // PCM
  b.setUint16(22, 1, true); // mono
  b.setUint32(24, rate, true);
  b.setUint32(28, rate, true);
  b.setUint16(32, 1, true);
  b.setUint16(34, 8, true);
  text(36, 'data');
  b.setUint32(40, n, true);
  for (let i = 0; i < n; i++) b.setUint8(44 + i, 128); // 8-bit silence
  return new Blob([b.buffer], { type: 'audio/wav' });
}

/** The bar that is playing, or the cursor's bar. */
function currentBar(): number {
  const s = store.get();
  return s.playing && s.playhead ? s.playhead.measureIdx : (locate(s.score, s.selection)?.measureIdx ?? 0);
}

/** Put the cursor at a bar; while playing, carry on playing from there. */
function jump(bar: number): void {
  const playing = store.get().playing;
  if (playing) stopPlayback();
  goToBar(bar);
  if (playing) togglePlayback();
}

/** The start of the score and every bar with a rehearsal mark: the "tracks". */
function sections(score: Score): number[] {
  return [0, ...score.bars.flatMap((b, i) => (i > 0 && b.rehearsal !== undefined ? [i] : []))];
}

export function startMediaSession(): () => void {
  if (typeof navigator === 'undefined' || !navigator.mediaSession) return () => {};
  const session = navigator.mediaSession;
  let state: State = 'none';
  /** The score the session is for, and the title and composer shown. */
  let scoreKey = '';
  let shown = '';
  let queued = false;
  /** The silent element, while the session is active. Never muted: browsers skip muted elements. */
  let audio: HTMLAudioElement | null = null;

  /** Play, pause or release the silent element; the playback state is set once it has changed. */
  function follow(next: State): void {
    if (next === 'playing') {
      try {
        audio ??= Object.assign(new Audio(URL.createObjectURL(silentWav())), { loop: true });
      } catch {
        // No element here: the session still gets its state and handlers.
      }
      const started = audio ? Promise.resolve(audio.play()).catch(() => {}) : Promise.resolve();
      void started.then(() => {
        if (state === 'playing') session.playbackState = 'playing';
      });
      return;
    }
    if (audio) {
      audio.pause();
      if (next === 'none') {
        // Emptying it (not just dropping it) is what makes the browser let go of the session.
        URL.revokeObjectURL(audio.src);
        audio.removeAttribute('src');
        audio.load();
        audio = null;
      }
    }
    session.playbackState = next;
  }

  const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
    ['play', () => !store.get().playing && togglePlayback()],
    ['pause', () => store.get().playing && togglePlayback()],
    [
      'stop',
      () => {
        if (store.get().playing) stopPlayback();
        show('none');
      },
    ],
    ['previoustrack', () => jump(sections(store.get().score).findLast((b) => b < currentBar()) ?? 0)],
    [
      'nexttrack',
      () => {
        const next = sections(store.get().score).find((b) => b > currentBar());
        if (next !== undefined) jump(next);
      },
    ],
    ['seekbackward', () => jump(Math.max(0, currentBar() - 1))],
    ['seekforward', () => jump(Math.min(store.get().score.bars.length - 1, currentBar() + 1))],
  ];

  const setHandlers = (on: boolean) => {
    for (const [action, run] of handlers) {
      try {
        session.setActionHandler(action, on ? run : null);
      } catch {
        // An action this browser does not support.
      }
    }
  };

  function show(next: State): void {
    if (next === 'none') {
      if (state === 'none') return;
      setHandlers(false);
      session.metadata = null;
      follow('none');
      shown = '';
    } else {
      if (state === 'none') setHandlers(true);
      const { title, composer } = store.get().score;
      if (shown !== `${title}\n${composer}` && typeof MediaMetadata !== 'undefined') {
        shown = `${title}\n${composer}`;
        const artwork = ICONS.map((i) => ({ ...i, src: new URL(i.src, document.baseURI).href }));
        session.metadata = new MediaMetadata({ title: title || 'Untitled score', artist: composer, album: 'Cadenza', artwork });
      }
      if (next !== state) follow(next);
    }
    state = next;
  }

  // Wait for a command to finish (a pause stops, then puts the cursor where it paused) before looking.
  const sync = () => {
    queued = false;
    const s = store.get();
    const key = `${s.scoreId}:${s.score.id}`;
    if (s.playing) scoreKey = key;
    show(s.playing ? 'playing' : state !== 'none' && key === scoreKey && isPaused() ? 'paused' : 'none');
  };
  const unsubscribe = store.subscribe(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(sync);
  });
  return () => {
    unsubscribe();
    show('none');
  };
}
