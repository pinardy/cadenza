/**
 * Export: one file per part. Builds the contents of the "all parts" zip: each instrument's MusicXML,
 * MIDI and SVG pages (laid out with that part's own layout), plus the full score's. Pure apart from
 * the SVG pages, which the caller engraves and hands in.
 */
import { strToU8, zipSync } from 'fflate';
import { layoutKeyOf, SCORE_LAYOUT, viewLayout } from '../model/layouts';
import { instrumentBlocks } from '../model/score';
import type { Score } from '../model/types';
import { exportName, pageNames, uniqueLabels } from './exportNames';
import { toMidi } from './midi';
import { toMusicXml } from './musicxmlExport';

export interface PartsZipOptions {
  musicxml: boolean;
  midi: boolean;
  svg: boolean;
  /** Also the full score's files. */
  full: boolean;
}

/** One instrument in the zip: its label in file names and its staves (a piano has two). */
export interface ZipInstrument {
  label: string;
  ids: string[];
}

/** The instruments of a score, each once, with labels made unique ("Violin", "Violin 2"). */
export function zipInstruments(score: Score): ZipInstrument[] {
  const blocks = instrumentBlocks(score.parts);
  const labels = uniqueLabels(blocks.map((b) => b[0].name || 'Part'));
  return blocks.map((b, i) => ({ label: labels[i], ids: b.map((p) => p.id) }));
}

/** A score of one instrument's staves only, carrying that part's layout as its own (so MusicXML writes its breaks). */
export function partScore(score: Score, ids: string[]): Score {
  const parts = score.parts.filter((p) => ids.includes(p.id));
  const layout = viewLayout(score, layoutKeyOf(score, ids[0]));
  return { ...score, parts, layouts: { ...score.layouts, [SCORE_LAYOUT]: layout } };
}

/**
 * The files of the parts zip, by name. `pages(ids)` gives a view's SVG pages: the instrument's staves,
 * or null for the full score.
 */
export function partsZipFiles(score: Score, opts: PartsZipOptions, pages: (ids: string[] | null) => string[]): Record<string, Uint8Array> {
  const files: Record<string, Uint8Array> = {};
  const add = (pieces: string[], one: Score, ids: string[] | null) => {
    if (opts.musicxml) files[exportName(score.title, pieces, 'musicxml')] = strToU8(toMusicXml(one));
    if (opts.midi) files[exportName(score.title, pieces, 'mid')] = toMidi(one);
    if (opts.svg) {
      const svgs = pages(ids);
      pageNames(score.title, pieces, 'svg', svgs.length).forEach((name, i) => (files[name] = strToU8(svgs[i])));
    }
  };
  if (opts.full) add(['Full score'], score, null);
  for (const inst of zipInstruments(score)) add([inst.label], partScore(score, inst.ids), inst.ids);
  return files;
}

/** Zip files (stored names as given). Already-compressed formats would gain little, but SVG and XML shrink a lot. */
export function zipFiles(files: Record<string, Uint8Array>): Uint8Array {
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, data]) => [name, [data, { level: 6 }]])));
}

/** A compressed MusicXML file (.mxl): the score plus the container file that points to it. */
export function toMxl(xml: string, name = 'score.musicxml'): Uint8Array {
  const container = `<?xml version="1.0" encoding="UTF-8"?>
<container><rootfiles><rootfile full-path="${name}" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>`;
  return zipSync({
    // The MIME type entry goes first and uncompressed, as the format asks.
    mimetype: [strToU8('application/vnd.recordare.musicxml'), { level: 0 }],
    'META-INF/container.xml': strToU8(container),
    [name]: strToU8(xml),
  });
}
