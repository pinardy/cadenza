import { validate } from '../model/score';
import { migrateLayouts } from '../model/layouts';
import type { Score } from '../model/types';
// Bundle size: the readers for other apps' files (MusicXML, MIDI, ABC, PDF, and the unzipper for
// .mxl) are chunks of their own, fetched when a file of that kind is first opened.
import type { ImportResult } from './musicxmlImport';

export function fileStem(score: Score): string {
  const stem = score.title.trim().replace(/[^\p{L}\p{N} _-]+/gu, '').trim();
  return stem || 'Untitled score';
}

export function download(filename: string, content: string | Uint8Array, mime: string): void {
  const url = URL.createObjectURL(new Blob([content as BlobPart], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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

/** Pull the score out of a compressed .mxl file (a zip with a pointer to the main XML file). */
export async function unpackMxl(bytes: Uint8Array): Promise<string> {
  const { strFromU8, unzipSync } = await import('fflate');
  const files = unzipSync(bytes);
  let path: string | undefined;
  const container = files['META-INF/container.xml'];
  if (container) {
    const match = /full-path="([^"]+)"/.exec(strFromU8(container));
    if (match && files[match[1]]) path = match[1];
  }
  path ??= Object.keys(files).find((name) => !name.startsWith('META-INF') && /\.(musicxml|xml)$/i.test(name));
  if (!path) throw new Error('This .mxl file has no score inside it.');
  return strFromU8(files[path]);
}

export function parseNative(source: string): Score {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('This file is not a Cadenza score (it is not valid JSON).');
  }
  const score = data as Score;
  if (!score || score.version !== 1 || !Array.isArray(score.parts) || !Array.isArray(score.bars) || !score.parts.length) {
    throw new Error('This file is not a Cadenza score.');
  }
  const problems = validate(score);
  if (problems.length) throw new Error(`This score file is damaged (${problems[0]}).`);
  // Layout: breaks kept on the bars by older versions move into the full score's layout.
  return migrateLayouts(score);
}

/**
 * Read any supported file: .musicxml / .xml / .mxl, .mid / .midi, .abc, .pdf, or this app's own .json.
 * A PDF reports its progress page by page and can be cancelled (`pdf`).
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
  if (name.endsWith('.mxl')) {
    const [{ fromMusicXml }, xml] = await Promise.all([import('./musicxmlImport'), file.arrayBuffer().then((b) => unpackMxl(new Uint8Array(b)))]);
    return fromMusicXml(xml);
  }
  const source = await file.text();
  if (name.endsWith('.abc')) {
    const { fromAbc } = await import('./abc');
    const { score, warnings } = fromAbc(source);
    return { score, warnings };
  }
  if (name.endsWith('.json') || source.trimStart().startsWith('{')) return { score: parseNative(source), warnings: [] };
  const { fromMusicXml } = await import('./musicxmlImport');
  return fromMusicXml(source);
}
