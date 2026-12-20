/**
 * Sampled sounds in the browser: the shared sample bank, the "sampled or built-in synth" setting,
 * and the offline cache. Packs download the first time a score needs them, are kept in Cache
 * Storage (the service worker caches the same files, see vite.config.ts), and work offline after.
 */
import rawManifest from 'virtual:cadenza-sounds';
import type { Score } from '../model/types';
import type { PlayNote } from './timeline';
import { BASS_INSTRUMENT, chordPlayInstruments } from '../model/chordplay';
import { PIZZ_PACK, SampleBank, packFor, packsForInstrument, packsForInstruments, parseManifest, type BankIO, type PackKind, type Recording } from './samples';

/** Cache Storage name shared with the service worker's runtime caching rule. */
export const SOUND_CACHE = 'cadenza-sounds';

export const manifest = parseManifest(rawManifest);

// --- Setting: sampled or built-in --------------------------------------------------------------

export type SoundMode = 'sampled' | 'synth';
const MODE_KEY = 'cadenza.sound';
const modeListeners = new Set<() => void>();

function readMode(): SoundMode {
  try {
    return localStorage.getItem(MODE_KEY) === 'synth' ? 'synth' : 'sampled';
  } catch {
    return 'sampled';
  }
}

let mode: SoundMode = readMode();

export function soundMode(): SoundMode {
  return manifest.packs.length ? mode : 'synth';
}

export function setSoundMode(next: SoundMode): void {
  mode = next;
  try {
    localStorage.setItem(MODE_KEY, next);
  } catch {
    // Private mode: keep it for this visit.
  }
  for (const fn of modeListeners) fn();
}

export function subscribeSoundMode(fn: () => void): () => void {
  modeListeners.add(fn);
  return () => modeListeners.delete(fn);
}

// --- Fetching through the offline cache --------------------------------------------------------

async function cachedFetch(url: string): Promise<ArrayBuffer> {
  const cache = typeof caches !== 'undefined' ? await caches.open(SOUND_CACHE).catch(() => null) : null;
  const hit = cache ? await cache.match(url) : undefined;
  if (hit) return hit.arrayBuffer();
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not download ${url} (${res.status})`);
  // The service worker may have cached it already; putting it again is harmless.
  if (cache) await cache.put(url, res.clone()).catch(() => undefined);
  return res.arrayBuffer();
}

let decoder: BaseAudioContext | null = null;

function decode(data: ArrayBuffer): Promise<AudioBuffer> {
  if (!decoder) {
    const Ctor =
      window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext;
    if (!Ctor) return Promise.reject(new Error('This browser cannot decode audio.'));
    // The recordings are 44.1 kHz; decoding at that rate avoids resampling them twice.
    decoder = new Ctor(1, 1, 44100);
  }
  return decoder.decodeAudioData(data).then(toMono);
}

/** Fold a stereo recording to one channel: half the memory, and the reverb adds the space back. */
export function toMono(buffer: AudioBuffer): AudioBuffer {
  if (buffer.numberOfChannels < 2 || typeof AudioBuffer === 'undefined') return buffer;
  try {
    const mono = new AudioBuffer({ length: buffer.length, numberOfChannels: 1, sampleRate: buffer.sampleRate });
    const out = mono.getChannelData(0);
    const n = buffer.numberOfChannels;
    if (n === 2) {
      // Stereo, the usual case, in one pass. Same arithmetic as the general loop below, so the
      // same samples to the last bit: half the left added to zero and rounded to 32 bits (the
      // zero matters only to the sign of a silent sample), plus half the right.
      const left = buffer.getChannelData(0);
      const right = buffer.getChannelData(1);
      for (let i = 0; i < out.length; i++) out[i] = Math.fround(0 + left[i] * 0.5) + right[i] * 0.5;
      return mono;
    }
    for (let ch = 0; ch < n; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < data.length; i++) out[i] += data[i] / n;
    }
    return mono;
  } catch {
    return buffer;
  }
}

const io: BankIO = {
  fetch: cachedFetch,
  decode,
  url: (path) => new URL(path, document.baseURI).href,
};

export const bank = new SampleBank(manifest, io);

/** Look in the offline cache for packs that are already downloaded (all of them, or just `only`). */
export async function refreshCached(only?: string[]): Promise<void> {
  if (typeof caches === 'undefined') return;
  const cache = await caches.open(SOUND_CACHE).catch(() => null);
  if (!cache) return;
  const keys = new Set((await cache.keys()).map((r) => r.url));
  const packs = only ? manifest.packs.filter((p) => only.includes(p.id)) : manifest.packs;
  const found = packs.filter((p) => p.samples.every((s) => keys.has(io.url(manifest.base + s.file)))).map((p) => p.id);
  bank.markCached(found);
}

// --- What a score needs ------------------------------------------------------------------------

/** The packs a score plays with (instruments that sound; bowed strings also get pizzicato). */
export function packsForScore(score: Score): string[] {
  const own = packsForInstruments(score.parts.filter((p) => !p.muted).map((p) => p.instrument));
  // Chord playback: piano, guitar and the plucked bass (only its pizzicato pack).
  const chords = chordPlayInstruments(score).flatMap((i) => (i === BASS_INSTRUMENT ? [PIZZ_PACK] : packsForInstrument(i)));
  return [...new Set([...own, ...chords])].filter((id) => bank.has(id));
}

/** Start downloading what a score needs, without waiting. */
export function prepareScore(score: Score): void {
  if (soundMode() !== 'sampled') return;
  const ids = packsForScore(score);
  // These stay decoded while other packs come and go (see SampleBank.keep).
  bank.keep(ids);
  bank.ensure(ids, true);
}

/** Start downloading one instrument's sounds (when it is auditioned). */
export function prepareInstrument(instrument: string): void {
  if (soundMode() !== 'sampled') return;
  const id = packFor(instrument);
  if (id) bank.ensure([id]);
}

/**
 * Wait for every pack a score needs (audio export renders offline in one go, so it cannot switch
 * over halfway). Packs that fail are left to the synth.
 */
export async function waitForScore(score: Score, wanted = bank): Promise<void> {
  if (soundMode() !== 'sampled') return;
  const ids = packsForScore(score);
  wanted.keep(ids);
  await wanted.loadAll(ids);
}

/**
 * Get an instrument's sounds decoded ahead of the first note, when that costs no download: only if
 * its pack is already in the offline cache. Otherwise nothing happens, and the pack downloads when
 * the instrument is first heard, as before.
 */
export async function prepareCachedInstrument(instrument: string, source: SampleBank = bank, look: (ids: string[]) => Promise<void> = refreshCached): Promise<void> {
  if (soundMode() !== 'sampled') return;
  const id = packFor(instrument);
  if (!id || !source.has(id) || source.statusOf(id).state !== 'idle') return;
  if (!source.statusOf(id).cached) await look([id]);
  if (source.statusOf(id).cached) source.ensure([id]);
}

// --- The sampler the synth asks --------------------------------------------------------------

export interface SampleVoice {
  recording: Recording;
  rate: number;
  kind: PackKind;
}

export interface Sampler {
  /** A recording to play the note with, or null to use the built-in synth. */
  voice(note: PlayNote): SampleVoice | null;
}

/**
 * The sampler for playback: uses a pack once it is ready and starts loading it otherwise, so the
 * synth covers for it until it arrives.
 */
export function liveSampler(source: SampleBank = bank, current: () => SoundMode = soundMode): Sampler {
  return {
    voice(note) {
      if (current() !== 'sampled') return null;
      const id = packFor(note.instrument, note.pizz);
      if (!id || !source.has(id)) return null;
      if (!source.isReady(id)) {
        source.ensure([id]);
        return null;
      }
      return source.voice(id, note.midi);
    },
  };
}
