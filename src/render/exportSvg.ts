/**
 * Export: turn engraved pages into stand-alone SVG files (fonts embedded) and PNG pictures, and crop a
 * passage out of them. The string helpers are pure; the others need a DOM (jsdom is enough for all
 * but the PNG drawing).
 */
import type { PageGeometry } from '../model/pages';
import type { Stacked } from './exportCrop';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** CSS pixels per millimetre (96 dpi): a 1x PNG is the music at its printed size on screen. */
export const PX_PER_MM = 96 / 25.4;

export type Background = 'white' | 'transparent';

export interface EmbeddedFont {
  family: string;
  /** A data: URI (woff2). */
  src: string;
  weight?: string;
  style?: string;
}

// --- Fonts (pure) -------------------------------------------------------------------------------

/** The @font-face rules for the fonts. */
export function fontFaceCss(fonts: EmbeddedFont[]): string {
  return fonts
    .map((f) => {
      const extra = `${f.weight ? `font-weight:${f.weight};` : ''}${f.style ? `font-style:${f.style};` : ''}`;
      return `@font-face{font-family:"${f.family}";src:url(${f.src}) format("woff2");${extra}}`;
    })
    .join('\n');
}

/** The fonts the drawing names (in font-family attributes or styles); the rest are left out to keep files small. */
export function usedFonts(svg: string, fonts: EmbeddedFont[]): EmbeddedFont[] {
  const families: string[] = [];
  for (const m of svg.matchAll(/font-family(?:="([^"]*)"|:\s*([^;"]*))/g)) families.push(m[1] ?? m[2] ?? '');
  const named = families.join(',').toLowerCase();
  return fonts.filter((f) => named.includes(f.family.toLowerCase()));
}

/** Put the fonts the drawing uses into it, as a <style> with @font-face data URIs right after the <svg> tag. */
export function embedFonts(svg: string, fonts: EmbeddedFont[]): string {
  const used = usedFonts(svg, fonts);
  if (!used.length) return svg;
  const open = /<svg\b[^>]*>/.exec(svg);
  if (!open) return svg;
  const at = open.index + open[0].length;
  const style = `<defs><style type="text/css"><![CDATA[\n${fontFaceCss(used)}\n]]></style></defs>`;
  return svg.slice(0, at) + style + svg.slice(at);
}

// --- Building the files (DOM) ---------------------------------------------------------------------

function root(widthUnits: number, heightUnits: number, g: PageGeometry, background: Background): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${round(widthUnits)} ${round(heightUnits)}`);
  // Real size, as printed.
  svg.setAttribute('width', `${round(widthUnits * g.mm)}mm`);
  svg.setAttribute('height', `${round(heightUnits * g.mm)}mm`);
  if (background === 'white') {
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('width', '100%');
    rect.setAttribute('height', '100%');
    rect.setAttribute('fill', '#fff');
    svg.appendChild(rect);
  }
  return svg;
}

const round = (n: number) => Math.round(n * 100) / 100;

function serialize(svg: SVGSVGElement, fonts: EmbeddedFont[]): string {
  const text = new XMLSerializer().serializeToString(svg);
  return `<?xml version="1.0" encoding="UTF-8"?>\n${embedFonts(text, fonts)}`;
}

/** A whole engraved page as an SVG file. */
export function pageSvg(page: SVGSVGElement, g: PageGeometry, background: Background, fonts: EmbeddedFont[]): string {
  const svg = root(g.width, g.height, g, background);
  for (const child of Array.from(page.childNodes)) svg.appendChild(child.cloneNode(true));
  return serialize(svg, fonts);
}

/** A passage: each cropped piece of a page, stacked under each other, as one SVG file. */
export function passageSvg(pages: SVGSVGElement[], stacked: Stacked, g: PageGeometry, background: Background, fonts: EmbeddedFont[]): string {
  const svg = root(stacked.width, stacked.height, g, background);
  for (const r of stacked.placed) {
    const page = pages[r.page];
    if (!page) continue;
    // A nested <svg> crops to its viewBox.
    const piece = document.createElementNS(SVG_NS, 'svg');
    piece.setAttribute('x', '0');
    piece.setAttribute('y', String(round(r.dy)));
    piece.setAttribute('width', String(round(r.w)));
    piece.setAttribute('height', String(round(r.h)));
    piece.setAttribute('viewBox', `${round(r.x)} ${round(r.y)} ${round(r.w)} ${round(r.h)}`);
    piece.setAttribute('overflow', 'hidden');
    for (const child of Array.from(page.childNodes)) piece.appendChild(child.cloneNode(true));
    svg.appendChild(piece);
  }
  return serialize(svg, fonts);
}

/** The size in pixels of a drawing `widthUnits` × `heightUnits` at `scale` (1x is 96 dpi). */
export function pixelSize(widthUnits: number, heightUnits: number, g: PageGeometry, scale: number): { width: number; height: number } {
  const k = g.mm * PX_PER_MM * scale;
  return { width: Math.max(1, Math.round(widthUnits * k)), height: Math.max(1, Math.round(heightUnits * k)) };
}

/** The width and height (layout units) of an SVG file made here, read from its viewBox. */
export function svgUnits(svg: string): { width: number; height: number } {
  const m = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg);
  return { width: Number(m?.[1] ?? 0), height: Number(m?.[2] ?? 0) };
}

/** The picture formats drawn on a canvas. JPEG has no transparency, so it always gets a white background. */
export type RasterType = 'image/png' | 'image/jpeg';

/** JPEG quality: sharp notation without large files. */
export const JPEG_QUALITY = 0.92;

/** Draw an SVG file to a PNG (or a JPEG). Needs a browser (an <img> and a canvas). */
export async function svgToPng(svg: string, width: number, height: number, background: Background, type: RasterType = 'image/png'): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  try {
    const img = new Image();
    img.decoding = 'sync';
    img.src = url;
    await img.decode();
    // The embedded fonts may still be settling after decode; one frame is enough for them to apply.
    await new Promise((resolve) => requestAnimationFrame(() => resolve(null)));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot make pictures.');
    if (background === 'white' || type === 'image/jpeg') {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture is too large for this browser. Try a smaller scale.'))), type, type === 'image/jpeg' ? JPEG_QUALITY : undefined),
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
