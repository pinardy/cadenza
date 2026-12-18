/**
 * Whether the open score has changes its own file does not have yet (the "edited" dot after the
 * title). Only scores linked to a file count: saved to one with Ctrl+S, or opened from a Cadenza
 * file with its handle (src/state/saveFile.ts). The library keeps every change anyway, so this is
 * about the file alone.
 *
 * Scores are never changed in place, so "changed" is "not the score last saved or opened": undoing
 * back to it clears the dot. The ids of scores left with changes are kept in localStorage, so the
 * dot is still there after a reload or after switching to another score and back.
 */
import { useSyncExternalStore } from 'react';
import { handleFor } from '../io/fileAccess';
import type { Score } from '../model/types';
import { store } from './store';

export interface FileStatus {
  /** The file's name (e.g. "Etude.cadenza.json"). */
  name: string;
  /** The score has changed since it was last saved to, or opened from, this file. */
  edited: boolean;
}

const EDITED_KEY = 'cadenza:file-edited';

interface Link {
  id: string;
  name: string;
  /** The score as last saved or opened. */
  saved: Score;
  /** Changes made before this visit (or before switching away), which `saved` cannot tell. */
  earlier: boolean;
}

let link: Link | null = null;
/** Library id of the score being watched ('' with the library off). */
let watching: string | null = null;
let status: FileStatus | null = null;
const listeners = new Set<() => void>();

function editedIds(): Set<string> {
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(EDITED_KEY) ?? '[]');
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function keepEdited(id: string, edited: boolean): void {
  if (!id) return;
  try {
    const ids = editedIds();
    if (ids.has(id) === edited) return;
    if (edited) ids.add(id);
    else ids.delete(id);
    localStorage.setItem(EDITED_KEY, JSON.stringify([...ids]));
  } catch {
    // Without storage the dot lasts for this visit only.
  }
}

function update(): void {
  const next: FileStatus | null = link && { name: link.name, edited: link.earlier || store.get().score !== link.saved };
  if (next?.name === status?.name && next?.edited === status?.edited) return;
  if (link && next) keepEdited(link.id, next.edited);
  status = next;
  for (const l of listeners) l();
}

/** Follow the open score: a score switched to finds its file (if any) and whether it was left edited. */
function follow(): void {
  const { scoreId, score } = store.get();
  const id = scoreId ?? '';
  if (id !== watching) {
    watching = id;
    link = null;
    update();
    void handleFor(id).then((handle) => {
      if (handle && watching === id && !link) {
        link = { id, name: handle.name, saved: score, earlier: editedIds().has(id) };
        update();
      }
    });
    return;
  }
  update();
}

/** The score with library id `id` was just saved to, or opened from, the file `name`: as `score`. */
export function fileSaved(id: string, name: string, score: Score): void {
  if (id !== (store.get().scoreId ?? '')) {
    // Switched away while the file was being written: the score left is no longer marked.
    keepEdited(id, false);
    return;
  }
  link = { id, name, saved: score, earlier: false };
  update();
}

/** The score no longer has a file (it was moved or deleted, or a new score took the slot). */
export function fileUnlinked(id: string): void {
  keepEdited(id, false);
  if (link?.id !== id) return;
  link = null;
  update();
}

/** The open score's file and whether it has unsaved changes; null when it has no file. */
export function fileStatus(): FileStatus | null {
  return status;
}

export function useFileStatus(): FileStatus | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    fileStatus,
  );
}

store.subscribe(follow);
follow();
