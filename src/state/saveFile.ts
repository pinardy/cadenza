/**
 * Saving the score as a Cadenza file (Ctrl+S, Save as…), and picking a file to open. Where the
 * browser can write to files (src/io/fileAccess.ts), Ctrl+S writes back to the score's own file,
 * asking where only the first time; elsewhere it downloads a copy, as it always has.
 */
import { download, fileStem, pickFile } from '../io/files';
import { canSaveInPlace, handleFor, keepHandle, pickOpenHandle, pickSaveHandle, writeText, WriteRefused, type ScoreFileHandle } from '../io/fileAccess';
import { NATIVE_SCORE } from '../io/fileTypes';
import { scoreText } from '../model/format';
import { fileSaved, fileUnlinked } from './fileStatus';
import { keepStorage } from './persistence';
import { store } from './store';

function notify(text: string, kind: 'info' | 'error' = 'info'): void {
  store.set({ notice: { text, kind } });
}

let busy = false;

/**
 * Save the open score to its file, or with `as`, to a file chosen now, which becomes its file
 * unless `copy` (Save a copy: the score keeps the file it had).
 */
export async function saveScoreFile(as: boolean, copy = false): Promise<void> {
  if (busy) return;
  const { score, scoreId } = store.get();
  const id = scoreId ?? '';
  const name = `${fileStem(score)}.cadenza.json`;
  const text = scoreText(score);
  if (!canSaveInPlace()) {
    download(name, text, 'application/json');
    void keepStorage();
    return;
  }
  busy = true;
  let handle: ScoreFileHandle | null = null;
  let known: ScoreFileHandle | null = null;
  try {
    known = await handleFor(id);
    handle = as ? null : known;
    if (!handle) {
      try {
        handle = await pickSaveHandle(name, known ?? undefined);
      } catch {
        // The picker was refused (no click or key press to go on, a policy): download instead.
        download(name, text, 'application/json');
        return;
      }
      if (!handle) return;
    }
    await writeText(handle, text);
    if (!copy) {
      keepHandle(id, handle);
      fileSaved(id, handle.name, score);
    }
    notify(`Saved to ${handle.name}.`);
    void keepStorage();
  } catch (err) {
    const file = handle ? `“${handle.name}”` : 'the file';
    if (err instanceof WriteRefused) notify(`Cadenza was not allowed to change ${file}. Save again to be asked again, or use Save as… to choose another file.`, 'error');
    else if (err instanceof DOMException && err.name === 'NotFoundError') {
      if (handle === known) {
        keepHandle(id, null);
        fileUnlinked(id);
      }
      notify(`${file} is no longer there (moved or deleted?). Save again to choose where to save.`, 'error');
    } else notify(`The score could not be saved to ${file}${err instanceof Error && err.message ? `: ${err.message}` : '.'}`, 'error');
  } finally {
    busy = false;
  }
}

/** Save a copy of the score as a file (chosen now where the browser can write files, else downloaded). */
export function saveCopy(): Promise<void> {
  return saveScoreFile(true, true);
}

/** Pick a file to open; a Cadenza file picked with the open picker keeps its handle, to save back to. */
export async function pickScoreFile(accept: string): Promise<{ file: File; handle?: ScoreFileHandle } | null> {
  const picked = await pickOpenHandle();
  if (picked !== undefined) return picked;
  const file = await pickFile(accept);
  return file && { file };
}

/** After opening `file` as the open score: Ctrl+S writes back to it, if it is a Cadenza file. */
export function linkOpenedFile(file: File, handle: ScoreFileHandle | undefined): void {
  if (!handle || !NATIVE_SCORE.test(file.name)) return;
  const { scoreId, score } = store.get();
  keepHandle(scoreId ?? '', handle);
  fileSaved(scoreId ?? '', handle.name, score);
}

/** A new open score with the library off has no file yet (the '' slot belonged to the score it replaced). */
export function forgetUnlistedFile(): void {
  keepHandle('', null);
  fileUnlinked('');
}
