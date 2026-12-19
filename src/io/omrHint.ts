/**
 * Scans and photos of music: Cadenza reads the drawing inside a PDF, not pictures, so these need an
 * OMR (optical music recognition) program first. One wording for the PDF reader (a scanned PDF) and
 * for files dropped on or shared with the app that are not scores; both load it only when it is shown.
 */
export const OMR_HINT =
  'Scanned or photographed music needs an OMR (music recognition) program to read it first. Audiveris is free: open the scan in it, choose Book \u2192 Transcribe Book, then Book \u2192 Export Book, and open the .mxl file it saves here. MuseScore\u2019s PDF import, PlayScore and SmartScore work too.';

/** Picture files, by name: what a scanner or a phone camera saves. */
const PICTURE_FILE = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic|heif|avif)$/i;

/** One notice for the files dropped on (or shared with) the app that are not scores; pictures get the OMR hint. */
export function skippedMessage(names: readonly string[]): string {
  const pictures = names.filter((name) => PICTURE_FILE.test(name));
  const others = names.filter((name) => !PICTURE_FILE.test(name));
  const said: string[] = [];
  if (others.length) said.push(`${others.join(', ')}: not a score file. Drop MusicXML (.musicxml, .mxl), MIDI (.mid), ABC (.abc), PDF (.pdf) or Cadenza (.json) files.`);
  if (pictures.length) said.push(`${pictures.join(', ')}: a picture cannot be opened as a score. ${OMR_HINT}`);
  return said.join(' ');
}
