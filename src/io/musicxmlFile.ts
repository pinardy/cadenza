/**
 * A MusicXML file's bytes to a score: unzipped (.mxl) or decoded, then read. Runs in the MusicXML
 * worker (musicxmlWorker.ts) with the small XML reader, and on the page with DOMParser where there
 * are no workers (musicxmlOpen.ts); tests call it directly.
 */
import { unpackMxl } from './mxl';
import { fromMusicXml, type ImportResult } from './musicxmlImport';

export interface MusicXmlBytes {
  data: Uint8Array;
  /** A compressed .mxl file (a zip). */
  zipped: boolean;
}

export async function musicXmlToScore({ data, zipped }: MusicXmlBytes, parse?: (xml: string) => Document): Promise<ImportResult> {
  // Decoded like File.text(): UTF-8, without a byte order mark.
  const source = zipped ? await unpackMxl(data) : new TextDecoder().decode(data);
  return fromMusicXml(source, parse);
}
