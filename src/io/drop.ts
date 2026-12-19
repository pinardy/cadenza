/**
 * Files dropped on the window: scores open in the library, a library backup is restored.
 * No React here; src/ui/DropOverlay.tsx shows the "Drop to open" overlay and calls openDropped.
 */

export type DropKind = 'score' | 'backup' | 'other';

const SCORE_FILE = /\.(musicxml|xml|mxl|midi?|abc|pdf|json)$/i;

/** What a dropped file is, by its name (a .json file may still turn out to be a backup: see openDropped). */
export function dropKind(name: string): DropKind {
  if (/\.cadenza-library\.json$/i.test(name)) return 'backup';
  return SCORE_FILE.test(name) ? 'score' : 'other';
}

/** True while files (not text or a link) are dragged over the page. */
export function carriesFiles(types: readonly string[] | DOMStringList | null | undefined): boolean {
  if (!types) return false;
  return Array.from(types as ArrayLike<string>).includes('Files');
}

export interface DropActions {
  openScore(file: File): Promise<void>;
  /** Restore a backup; returns the message to show. */
  restore(text: string): Promise<string>;
  notify(text: string, kind?: 'info' | 'error'): void;
}

/** Open every dropped score (each becomes a score in the library; the last one stays open). */
export async function openDropped(files: readonly File[], act: DropActions): Promise<{ opened: number; restored: number; skipped: string[] }> {
  const out = { opened: 0, restored: 0, skipped: [] as string[] };
  for (const file of files) {
    let kind = dropKind(file.name);
    let text: string | null = null;
    if (kind === 'score' && /\.json$/i.test(file.name)) {
      text = await file.text();
      if (/"format"\s*:\s*"cadenza-library"/.test(text.slice(0, 200))) kind = 'backup';
    }
    if (kind === 'backup') {
      try {
        act.notify(await act.restore(text ?? (await file.text())));
        out.restored++;
      } catch (err) {
        act.notify(err instanceof Error ? err.message : 'This backup could not be read.', 'error');
      }
    } else if (kind === 'score') {
      await act.openScore(file);
      out.opened++;
    } else out.skipped.push(file.name);
  }
  // What was skipped and why (for a picture of music, the way to turn it into a score): the wording is loaded only now.
  if (out.skipped.length) act.notify((await import('./omrHint')).skippedMessage(out.skipped), 'error');
  return out;
}
