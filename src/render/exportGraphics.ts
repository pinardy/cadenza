/**
 * Export: engrave a view (the score or a part) on pages, off screen, and make SVG, PNG or JPEG files of a
 * passage, one page or every page. Uses the same page layout as printing.
 */
import { pageGeometry, type PageGeometry } from '../model/pages';
import type { Score, Selection } from '../model/types';
import { engrave, type EngraveOptions, type Layout } from './engrave';
import { passageRects, stackRects, type CropPassage } from './exportCrop';
import { exportFonts } from './exportFonts';
import { houseOf } from './house';
// Drag items: exported pages carry no handle boxes.
import { stripItemMarkers } from './items';
import { pageSvg, passageSvg, pixelSize, svgToPng, svgUnits, type Background, type EmbeddedFont } from './exportSvg';

/** What to engrave: as for printing, a view with its own layout and page settings. */
export type ExportJob = Omit<EngraveOptions, 'width' | 'zoom' | 'page'> & { page: NonNullable<EngraveOptions['page']> };


export interface Engraved {
  pages: SVGSVGElement[];
  layout: Layout;
  geometry: PageGeometry;
}

/** Engrave a view on pages in a hidden host (text is measured, so it must be in the document), then remove it. */
export function withEngraved<T>(score: Score, job: ExportJob, use: (e: Engraved) => T): T {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;pointer-events:none';
  document.body.appendChild(host);
  try {
    const layout = engrave(host, score, { ...job, width: 0, zoom: 1 });
    // Drag items: no handle boxes or item markers in exported pages.
    stripItemMarkers(host);
    const pages = Array.from(host.querySelectorAll<SVGSVGElement>(':scope > svg.page'));
    return use({ pages, layout, geometry: pageGeometry(job.page.size, job.page.staff) });
  } finally {
    host.remove();
  }
}

export type GraphicsWhat = 'passage' | 'page' | 'all';

export interface GraphicsOptions {
  what: GraphicsWhat;
  /** JPEG pictures always have a white background. */
  format: 'svg' | 'png' | 'jpg';
  scale: 1 | 2 | 4;
  background: Background;
}

export interface Picture {
  /** SVG text, or a PNG or JPEG. */
  data: string | Blob;
  /** Page number (from 1) for page pictures. */
  page?: number;
}

/** The page (from 0) that shows the selected note, or the first page. */
export function pageOfSelection(layout: Layout, selection: Selection | null): number {
  if (!selection) return 0;
  const box = layout.events.find((e) => e.partId === selection.partId && e.eventId === selection.eventId);
  return box ? (layout.systems[box.systemIdx]?.page ?? 0) : 0;
}

/** Every page of a view as SVG text (fonts embedded). */
export async function pageSvgs(score: Score, job: ExportJob, background: Background = 'white'): Promise<string[]> {
  const fonts = await exportFonts(houseOf(score.engraving) === 'jazz');
  return withEngraved(score, job, ({ pages, geometry }) => pages.map((p) => pageSvg(p, geometry, background, fonts)));
}

/**
 * PDF export: every page of a view as SVG text for the PDF maker, which embeds its own fonts (so none
 * are put in here). The same pageSvg as the SVG export, so the PDF shows what the pages show;
 * `decorate` draws on the engraved pages first, as printing does (pencil marks).
 */
export function pdfPageSvgs(score: Score, job: ExportJob, decorate?: (pages: SVGSVGElement[], layout: Layout) => void): string[] {
  return withEngraved(score, job, ({ pages, layout, geometry }) => {
    // What printing adds to the pages (pencil marks) goes on before they are written out.
    decorate?.(pages, layout);
    return pages.map((p) => pageSvg(p, geometry, 'transparent', []));
  });
}

/** SVG files for the passage, the selected note's page, or every page. Empty when the passage is not shown. */
export function graphicSvgs(e: Engraved, what: GraphicsWhat, passage: CropPassage | null, selection: Selection | null, background: Background, fonts: EmbeddedFont[]): { svg: string; page?: number }[] {
  if (what === 'passage') {
    if (!passage) return [];
    const rects = passageRects(e.layout, passage);
    if (!rects.length) return [];
    return [{ svg: passageSvg(e.pages, stackRects(rects), e.geometry, background, fonts) }];
  }
  const indices = what === 'page' ? [pageOfSelection(e.layout, selection)] : e.pages.map((_, i) => i);
  return indices.filter((i) => e.pages[i]).map((i) => ({ svg: pageSvg(e.pages[i], e.geometry, background, fonts), page: i + 1 }));
}

/** Make the pictures asked for, as SVG text or PNG or JPEG blobs. */
export async function makeGraphics(score: Score, job: ExportJob, opts: GraphicsOptions, passage: CropPassage | null, selection: Selection | null): Promise<Picture[]> {
  const fonts = await exportFonts(houseOf(score.engraving) === 'jazz');
  const { files, g } = withEngraved(score, job, (e) => ({ files: graphicSvgs(e, opts.what, passage, selection, opts.background, fonts), g: e.geometry }));
  if (opts.format === 'svg') return files.map((f) => ({ data: f.svg, page: f.page }));
  const out: Picture[] = [];
  for (const f of files) {
    const units = svgUnits(f.svg);
    const px = pixelSize(units.width, units.height, g, opts.scale);
    out.push({ data: await svgToPng(f.svg, px.width, px.height, opts.background, opts.format === 'jpg' ? 'image/jpeg' : 'image/png'), page: f.page });
  }
  return out;
}
