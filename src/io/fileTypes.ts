/**
 * The score files the app opens, by MIME type, for the open picker (src/io/fileAccess.ts) and the
 * installed app's file handlers and share target (vite.config.ts). No DOM here: the build reads it.
 */
export const SCORE_FILE_TYPES: Record<string, string[]> = {
  'application/vnd.recordare.musicxml+xml': ['.musicxml', '.xml'],
  'application/vnd.recordare.musicxml': ['.mxl'],
  'audio/midi': ['.mid', '.midi'],
  'text/vnd.abc': ['.abc'],
  'application/pdf': ['.pdf'],
  'application/json': ['.json'],
};

/** Other MIME types these files arrive with (MusicXML as plain XML, MIDI's older names). */
export const SCORE_MIME_ALIASES = ['application/xml', 'text/xml', 'audio/x-midi', 'audio/mid'];

/** This app's own score files. */
export const NATIVE_SCORE = /\.json$/i;
