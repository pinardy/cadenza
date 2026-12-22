import { checkScore } from '../model/checkScore';
import { FORMAT_VERSION, NewerFormatError } from '../model/format';
import { validate } from '../model/score';
import { migrateLayouts } from '../model/layouts';
import type { Score } from '../model/types';
// Bundle size: the readers for other apps' files (MusicXML, MIDI, ABC, PDF, and the unzipper for
// .mxl) are chunks of their own, fetched when a file of that kind is first opened.
import type { ImportResult } from './musicxmlImport';
export { unpackMxl } from './mxl';

export function fileStem(score: Score): string {
  const stem = score.title.trim().replace(/[^\p{L}\p{N} _-]+/gu, '').trim();
  return stem || 'Untitled score';
}

export function download(filename: string, content: string | Uint8Array | Blob, mime: string): void {
  const blob = content instanceof Blob ? content : new Blob([content as BlobPart], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // A big file takes a while to be copied out.
  window.setTimeout(() => URL.revokeObjectURL(url), blob.size > 100e6 ? 120_000 : 1000);
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/** Read the text of a score file. Throws, in plain words, when it cannot be opened (a NewerFormatError when a newer app wrote it). */
export function parseNative(source: string): Score {
  return readNative(source).score;
}

/** As parseNative, with what to tell the user about marks and settings that had to be left out. */
export function readNative(source: string): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('This file is not a Cadenza score (it is not valid JSON).');
  }
  const score = data as Score;
  if (!score || typeof score !== 'object' || !Number.isInteger(score.version) || score.version < 1 || !Array.isArray(score.parts) || !Array.isArray(score.bars) || !score.parts.length) {
    throw new Error('This file is not a Cadenza score.');
  }
  if (score.version > FORMAT_VERSION) throw new NewerFormatError();
  const { problem, leftOut } = checkScore(score);
  const wrong = problem ?? validate(score)[0];
  if (wrong) throw new Error(`This score file is damaged (${wrong}).`);
  score.version = 1;
  // A file from the library's folder says which score of the library it is (src/state/folderSync.ts): not part of the score.
  delete (score as { library?: unknown }).library;
  // Layout: breaks kept on the bars by older versions move into the full score's layout.
  return { score: migrateLayouts(score), warnings: leftOut ? [`${leftOut} ${leftOut === 1 ? 'mark or setting' : 'marks or settings'} in this file could not be read and ${leftOut === 1 ? 'was' : 'were'} left out.`] : [] };
}

/**
 * Read any supported file: .musicxml / .xml / .mxl, .mid / .midi, .abc, .pdf, or this app's own .json.
 * A PDF reports its progress page by page; PDF and MusicXML are read in workers and can be cancelled (`pdf.signal`).
 */
export async function readScoreFile(file: File, pdf?: import('./pdf').PdfOpenOptions): Promise<ImportResult> {
  const name = file.name.toLowerCase();
  // --- PDF (from notation software; the reader is loaded only now) ---
  if (name.endsWith('.pdf')) {
    const [{ fromPdf, isPdf }, bytes] = await Promise.all([import('./pdf'), file.arrayBuffer().then((b) => new Uint8Array(b))]);
    if (!isPdf(bytes)) throw new Error('This is not a PDF file, or it is damaged.');
    return fromPdf(bytes, pdf);
  }
  // --- MIDI ---
  if (/\.midi?$/.test(name)) {
    const [{ fromMidi, isMidi }, bytes] = await Promise.all([import('./midi'), file.arrayBuffer().then((b) => new Uint8Array(b))]);
    if (isMidi(bytes)) return fromMidi(bytes);
    throw new Error('This is not a MIDI file, or it is damaged.');
  }
  // --- MusicXML (read in a worker, so a long score does not freeze the page) ---
  if (/\.(mxl|musicxml|xml)$/.test(name)) {
    const [{ fromMusicXmlFile }, data] = await Promise.all([import('./musicxmlOpen'), file.arrayBuffer().then((b) => new Uint8Array(b))]);
    return fromMusicXmlFile({ data, zipped: name.endsWith('.mxl') }, pdf?.signal);
  }
  const source = await file.text();
  if (name.endsWith('.abc')) {
    const { fromAbc } = await import('./abc');
    const { score, warnings } = fromAbc(source);
    return { score, warnings };
  }
  if (name.endsWith('.json') || source.trimStart().startsWith('{')) return readNative(source);
  const { fromMusicXml } = await import('./musicxmlImport');
  return fromMusicXml(source);
}
