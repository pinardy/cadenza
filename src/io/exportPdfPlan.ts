/**
 * PDF export: which PDF files to make, what goes in each and what they are called. Pure.
 *
 * - The view on screen: the score, or the part shown, with its own layout.
 * - The full score.
 * - Every part as its own PDF, in one zip.
 * - Every part in one PDF, with a bookmark for each instrument.
 */
import { exportName, uniqueNames } from './exportNames';
import type { ZipInstrument } from './exportParts';

export type PdfWhat = 'view' | 'score' | 'parts-zip' | 'parts-one';

/** One view engraved into a PDF: the score, the view on screen, or one instrument's staves. */
export type PdfView = { kind: 'score' } | { kind: 'view' } | { kind: 'part'; ids: string[]; label: string };

export interface PdfFile {
  name: string;
  views: PdfView[];
  /** Bookmarks, one per view. */
  outline: boolean;
}

export interface PdfPlan {
  files: PdfFile[];
  /** Several files come in a zip of this name. */
  zip?: string;
}

/**
 * The files for a PDF export. `viewLabel` is the label of the part on screen (none for the score);
 * `instruments` are the score's instruments with their unique labels.
 */
export function pdfPlan(title: string, what: PdfWhat, viewLabel: string | undefined, instruments: ZipInstrument[]): PdfPlan {
  const part = (i: ZipInstrument): PdfView => ({ kind: 'part', ids: i.ids, label: i.label });
  switch (what) {
    case 'view':
      return { files: [{ name: exportName(title, [viewLabel], 'pdf'), views: [{ kind: 'view' }], outline: false }] };
    case 'score':
      return { files: [{ name: exportName(title, [], 'pdf'), views: [{ kind: 'score' }], outline: false }] };
    case 'parts-one':
      return { files: [{ name: exportName(title, ['Parts'], 'pdf'), views: instruments.map(part), outline: true }] };
    case 'parts-zip': {
      const names = uniqueNames(instruments.map((i) => exportName(title, [i.label], 'pdf')));
      return {
        files: instruments.map((i, k) => ({ name: names[k], views: [part(i)], outline: false })),
        zip: exportName(title, ['Parts', 'PDF'], 'zip'),
      };
    }
  }
}
