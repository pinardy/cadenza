/** Files: new scores, opening (with progress for PDF and MusicXML), saving and exports. */
// Bundle size: MusicXML and MIDI export are chunks of their own, fetched when first used (see also readScoreFile).
import { download, fileStem, readScoreFile } from '../../io/files';
import type { ScoreFileHandle } from '../../io/fileAccess';
import { linkOpenedFile, pickScoreFile, saveScoreFile } from '../saveFile';
import { exampleScore } from '../../model/example';
import { newScore, type NewScoreOptions } from '../../model/score';
import { store, type EditorState } from '../store';
import { isOssia } from '../../model/staves';
import { scoreFromTemplate, type ScoreTemplate, type TemplateChoices } from '../../model/templates';
import { notify } from './shared';
import { openScore } from './open';

// --- Files -------------------------------------------------------------------------------------

export function createScore(opts: NewScoreOptions): void {
  openScore(newScore(opts));
}

// --- Score templates ---
/** A new score from a template (src/model/templates.ts), with the New score dialog's choices on top. */
export function createFromTemplate(template: ScoreTemplate, choices: TemplateChoices): void {
  openScore(scoreFromTemplate(template, choices));
}

export function openExample(): void {
  openScore(exampleScore());
}

export async function openFile(): Promise<void> {
  const picked = await pickScoreFile('.musicxml,.xml,.mxl,.mid,.midi,.json,.abc,.pdf,application/pdf,audio/midi,audio/x-midi,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml,application/json,text/vnd.abc');
  if (!picked) return;
  await openScoreFile(picked.file, picked.handle);
}

/**
 * Open a score file (picked, dropped on the window, or opened from the system) as a new score in the
 * library. With its handle, a Cadenza file is then saved back to with Ctrl+S (src/state/saveFile.ts).
 */
export async function openScoreFile(file: File, handle?: ScoreFileHandle): Promise<void> {
  // A PDF is read page by page: the notice shows how far it has got, with Cancel.
  const abort = new AbortController();
  let pdf: Parameters<typeof readScoreFile>[1];
  // MusicXML is read in a worker too: the same notice shows if it takes more than a moment (a long score).
  let busy: number | undefined;
  if (/\.(mxl|musicxml|xml)$/i.test(file.name)) {
    pdf = { signal: abort.signal };
    busy = window.setTimeout(() => store.set({ notice: { text: `Reading ${file.name}…`, kind: 'info', actions: [{ label: 'Cancel', run: () => abort.abort() }] } }), 400);
  } else if (/\.pdf$/i.test(file.name)) {
    const actions = [{ label: 'Cancel', run: () => abort.abort() }];
    let shown: EditorState['notice'] = { text: `Reading ${file.name}…`, kind: 'info', actions };
    store.set({ notice: shown });
    pdf = {
      signal: abort.signal,
      onProgress: (done, of) => {
        if (store.get().notice !== shown) return;
        shown = { text: `Reading ${file.name}… page ${done} of ${of}`, kind: 'info', actions };
        store.set({ notice: shown });
      },
    };
  }
  try {
    const { score, warnings } = await readScoreFile(file, pdf);
    openScore(score, warnings.length ? `Opened with changes: ${warnings.join(' ')}` : `Opened ${file.name}.`);
    linkOpenedFile(file, handle);
  } catch (err) {
    if (abort.signal.aborted) notify(`Stopped reading ${file.name}.`);
    else notify(err instanceof Error ? err.message : 'This file could not be opened.', 'error');
  } finally {
    window.clearTimeout(busy);
  }
}

/** Save the score as a Cadenza file: back to its own file where the browser allows that, else a download. */
export function saveFile(): Promise<void> {
  return saveScoreFile(false);
}

/** Save the score to a file chosen now (where the browser can write files; elsewhere the same as saveFile). */
export function saveFileAs(): Promise<void> {
  return saveScoreFile(true);
}

/** Render the whole score to a WAV file with the playback instruments (with progress and Cancel; see exportCommands.ts). */
export async function exportAudio(): Promise<void> {
  const { exportAudioAs } = await import('../exportCommands');
  await exportAudioAs({ format: 'wav', kbps: 0 });
}

export async function exportMusicXml(): Promise<void> {
  const { score } = store.get();
  const { toMusicXml } = await import('../../io/musicxmlExport');
  download(`${fileStem(score)}.musicxml`, toMusicXml(score), 'application/vnd.recordare.musicxml+xml');
  // Staves: MusicXML has no ossia staves.
  if (score.parts.some(isOssia)) notify('Exported MusicXML. Ossia staves are left out: MusicXML has no way to show them.');
}

// --- MIDI ----------------------------------------------------------------------------------------

export async function exportMidi(): Promise<void> {
  const { score } = store.get();
  const { toMidi } = await import('../../io/midi');
  download(`${fileStem(score)}.mid`, toMidi(score), 'audio/midi');
}

// --- Direct PDF export ---------------------------------------------------------------------------

/** Save the view on screen (the score or the part shown) as a PDF, without the print dialog (Ctrl+Alt+E). */
export function exportPdfView(): void {
  void import('../exportCommands').then((m) => m.exportPdf({ what: 'view' }));
}
