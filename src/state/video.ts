/**
 * Film scoring in the app: the attached video and edits to the score's film settings.
 *
 * The video file stays out of the score (scores are small JSON kept in localStorage and IndexedDB,
 * and a film can be gigabytes). It is held in memory for this tab only, as an object URL: after a
 * reload, attach it again (the score remembers its name to ask for it). The offset, frame rate and
 * hit points are part of the score (Score.film), so they save, sync and undo like any edit.
 */
import { useSyncExternalStore } from 'react';
import { clone, uid } from '../model/score';
import { addHitPoint, findTempo, removeHitPoint, scaleTempi, updateHitPoint, type TempoSuggestion } from '../model/timecode';
import type { FilmSettings, HitPoint, Score } from '../model/types';
import { store } from './store';

export interface VideoState {
  /** Object URL of the attached file, or null. */
  url: string | null;
  name: string;
  /** Loudness of the video's own sound, 0 to 1. */
  volume: number;
  /** The floating video panel is showing. */
  shown: boolean;
}

let state: VideoState = { url: null, name: '', volume: 0.8, shown: false };
const listeners = new Set<() => void>();

function set(patch: Partial<VideoState>): void {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export function useVideo(): VideoState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

export function videoState(): VideoState {
  return state;
}

/** The <video> element of the panel, when it is showing (for reading the current time). */
let element: HTMLVideoElement | null = null;

export function registerVideoElement(el: HTMLVideoElement | null): void {
  element = el;
}

/** The video's current time in seconds, or null with no video showing. */
export function currentVideoTime(): number | null {
  return element && state.url ? element.currentTime : null;
}

export function attachVideo(file: File): void {
  if (state.url) URL.revokeObjectURL(state.url);
  set({ url: URL.createObjectURL(file), name: file.name, shown: true });
  const film = store.get().score.film;
  if (film?.videoName !== file.name) setFilm({ videoName: file.name }, 'film-video');
}

export function removeVideo(): void {
  if (state.url) URL.revokeObjectURL(state.url);
  set({ url: null, name: '', shown: false });
}

export function showVideo(shown: boolean): void {
  set({ shown: shown && !!state.url });
}

export function setVideoVolume(volume: number): void {
  set({ volume: Math.max(0, Math.min(1, volume)) });
}

// --- Film settings: undoable edits of the score ----------------------------------------------

const HISTORY_LIMIT = 200;

/** Put a changed score in place as one undo step (typing into one field merges into one step). */
function commit(score: Score, coalesce: string | null = null): void {
  const s = store.get();
  const merge = coalesce !== null && s.coalesce === coalesce;
  const past = merge ? s.past : [...s.past, { score: s.score, selection: s.selection }].slice(-HISTORY_LIMIT);
  store.set({ score, past, future: [], coalesce });
}

export function filmOf(score: Score): FilmSettings {
  return score.film ?? { offset: 0 };
}

export function setFilm(patch: Partial<FilmSettings>, coalesce: string | null = null): void {
  const score = store.get().score;
  commit({ ...score, film: { ...filmOf(score), ...patch } }, coalesce);
}

/** Add a hit point (at the video's current time, or the time given). Returns its id. */
export function addHit(time?: number, name?: string): string {
  const score = store.get().score;
  const film = filmOf(score);
  const id = uid();
  const at = Math.max(0, time ?? currentVideoTime() ?? film.offset);
  const n = (film.hitPoints?.length ?? 0) + 1;
  commit({ ...score, film: addHitPoint(film, { id, name: name ?? `Hit point ${n}`, time: at }) });
  return id;
}

export function updateHit(id: string, patch: Partial<Omit<HitPoint, 'id'>>, coalesce: string | null = null): void {
  const score = store.get().score;
  commit({ ...score, film: updateHitPoint(filmOf(score), id, patch) }, coalesce);
}

export function removeHit(id: string): void {
  const score = store.get().score;
  commit({ ...score, film: removeHitPoint(filmOf(score), id) });
}

/** The tempo that puts `bar` on a hit point (see findTempo). */
export function suggestTempo(bar: number, hitTime: number): TempoSuggestion | null {
  return findTempo(store.get().score, bar, hitTime);
}

/** Use a suggested tempo: the opening tempo and the metronome marks before the bar are scaled. */
export function applyTempo(bar: number, suggestion: TempoSuggestion): void {
  const score = store.get().score;
  commit(scaleTempi(clone(score), suggestion.factor, bar));
  store.set({ notice: { text: `Tempo set to ♩ = ${suggestion.bpm}.`, kind: 'info' } });
}
