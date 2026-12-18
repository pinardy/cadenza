/**
 * Compressed MusicXML (.mxl). A module of its own so that the MusicXML worker (musicxmlWorker.ts) can
 * use it without files.ts, whose dynamic imports would pull the other readers into the worker.
 */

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
