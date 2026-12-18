/**
 * Opening a MusicXML file (.musicxml, .xml, or compressed .mxl) in a worker, so a long score does not
 * freeze the page: the file is unzipped, decoded, read with the small XML reader (xml.ts) and turned
 * into a score here; the page gets the score (plain data) back. Started by musicxmlOpen.ts.
 *
 * Bundle size: a chunk of its own, with the importer and the model code it needs, and fflate (loaded
 * only for .mxl). It must not pull in the PDF reader or VexFlow.
 */
import type { ImportResult } from './musicxmlImport';
import { musicXmlToScore, type MusicXmlBytes } from './musicxmlFile';
import { parseXml } from './xml';

/** Sent back: the score and warnings, or why it failed. */
export type MusicXmlReply = ({ type: 'done' } & ImportResult) | { type: 'error'; message: string };

const scope = self as unknown as {
  addEventListener(type: 'message', listener: (e: MessageEvent<MusicXmlBytes>) => void): void;
  postMessage(message: MusicXmlReply): void;
};

scope.addEventListener('message', async (e) => {
  try {
    const { score, warnings } = await musicXmlToScore(e.data, parseXml);
    scope.postMessage({ type: 'done', score, warnings });
  } catch (err) {
    scope.postMessage({ type: 'error', message: err instanceof Error ? err.message : 'This file could not be read.' });
  }
});
