/**
 * PDF export without the print dialog: engraved pages (the same SVG pages the SVG export writes,
 * so whatever a page shows is in the PDF) drawn as vector graphics with svg2pdf into a jsPDF
 * document, with the fonts embedded as real text (subset by jsPDF).
 *
 * This module pulls in jsPDF and svg2pdf, so it is only ever loaded with import() when exporting.
 *
 * Before drawing, each page is tidied for svg2pdf (prepareSvg):
 * - font sizes in points become pixels (svg2pdf reads "30pt" as 0);
 * - every run of text gets exactly one embedded font, picked per character from its font-family
 *   list (VexFlow writes "Bravura,Academico" and relies on the browser to fall back between them),
 *   named by the renamed copy's PDF name (see pdfFonts.ts);
 * - faces a family lacks are made the way browsers make them: italic as a slant, bold as a thin
 *   outline;
 * - invisible hit boxes, hidden staves and the embedded @font-face styles are taken out.
 */
import { jsPDF } from 'jspdf';
import { svg2pdf } from 'svg2pdf.js';
import { impose, sheetLayout, type Imposition, type SheetSize } from '../io/imposition';
import { PAGE_SIZES, type PageSizeId } from '../model/pages';
import type { TitleDetail } from '../model/titlePage';
import { DEFAULT_FAMILY, familiesFor, familyNamed, familyOfPdfName, loadFonts, PDF_FAMILIES, registerForMeasuring, type FaceStyle, type FontReader, type LoadedFont, type PdfFamily } from './pdfFonts';

const SVG_NS = 'http://www.w3.org/2000/svg';
/** The slant browsers give a font without an italic (about 12 degrees). */
const SLANT_DEG = -12;
/** Stroke width, as a share of the font size, for a bold the font does not have. */
const FAUX_BOLD = 0.035;

// --- Tidying a page for svg2pdf (DOM, works in jsdom) -----------------------------------------------

/** What prepareSvg knows about a family: the faces it has and the characters its upright face has. */
export interface FamilyInfo {
  styles: Set<FaceStyle>;
  chars: Set<number>;
}

export type FontTable = Map<string, FamilyInfo>;

/** One run of text in one face. */
interface Run {
  family: PdfFamily;
  text: string;
}

function inherited(el: Element | null, name: string): string | null {
  for (let e = el; e; e = e.parentElement) {
    const v = e.getAttribute(name);
    if (v !== null && v !== 'inherit') return v;
  }
  return null;
}

/** Font sizes in pixels (svg2pdf understands only px, em and plain numbers). */
function pxSize(value: string): string {
  const m = /^\s*([-\d.]+)\s*(pt|px)?\s*$/.exec(value);
  if (!m) return value;
  const n = parseFloat(m[1]) * (m[2] === 'pt' ? 96 / 72 : 1);
  return String(Math.round(n * 1000) / 1000);
}

const isBold = (w: string | null) => !!w && (w === 'bold' || w === 'bolder' || Number(w) >= 600);
const isItalic = (s: string | null) => s === 'italic' || s === 'oblique';

/** Split text into runs, each in the first family of the list (then the fallbacks) that has the character. */
export function splitRuns(text: string, wanted: PdfFamily[], table: FontTable): Run[] {
  const fallbacks = [...wanted, ...PDF_FAMILIES.filter((f) => !wanted.includes(f) && table.has(f.name))];
  const has = (f: PdfFamily, cp: number) => table.get(f.name)?.chars.has(cp) ?? false;
  const first = fallbacks.find((f) => table.has(f.name)) ?? familyNamed(DEFAULT_FAMILY)!;
  const runs: Run[] = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0)!;
    const prev = runs[runs.length - 1];
    // Spaces stay with the run they follow, so no run starts with one (svg2pdf trims those).
    const fam = /\s/.test(ch) && prev ? prev.family : (fallbacks.find((f) => has(f, cp)) ?? first);
    if (prev && prev.family === fam) prev.text += ch;
    else runs.push({ family: fam, text: ch });
  }
  return runs;
}

/** Prepare one text element: its text in runs of embedded fonts, with made-up italic or bold where needed. */
function prepareText(text: SVGElement, table: FontTable): void {
  const doc = text.ownerDocument;
  const leaves: { node: Text; holder: Element }[] = [];
  const walk = (n: Node) => {
    for (const c of Array.from(n.childNodes)) {
      if (c.nodeType === 3) leaves.push({ node: c as Text, holder: n as Element });
      else if (c.nodeType === 1) walk(c);
    }
  };
  walk(text);

  // Plan every leaf first: whether the whole element needs a made-up slant depends on all of them.
  const plans = leaves.map(({ node, holder }) => {
    const wanted = familiesFor(inherited(holder, 'font-family') ?? '').filter((f) => table.has(f.name));
    return {
      node,
      holder,
      runs: splitRuns(node.data, wanted, table),
      bold: isBold(inherited(holder, 'font-weight')),
      italic: isItalic(inherited(holder, 'font-style')),
    };
  });
  const styles = (f: PdfFamily) => table.get(f.name)?.styles ?? new Set<FaceStyle>(['normal']);
  const slant = plans.some((p) => p.italic && p.runs.some((r) => !styles(r.family).has('italic')));

  for (const p of plans) {
    if (!p.node.data.length) continue;
    const frag = doc.createDocumentFragment();
    const fill = inherited(p.holder, 'fill') ?? '#000';
    const size = parseFloat(inherited(p.holder, 'font-size') ?? '16') || 16;
    for (const run of p.runs) {
      const has = styles(run.family);
      const italic = p.italic && !slant;
      const bold = p.bold && has.has(italic ? 'bolditalic' : 'bold');
      const span = doc.createElementNS(SVG_NS, 'tspan');
      span.setAttribute('font-family', run.family.pdfName);
      span.setAttribute('font-weight', bold ? 'bold' : 'normal');
      span.setAttribute('font-style', italic && has.has(bold ? 'bolditalic' : 'italic') ? 'italic' : 'normal');
      // A bold the font does not have: outline the letters in their own colour.
      if (p.bold && !bold && fill !== 'none') {
        span.setAttribute('stroke', fill);
        span.setAttribute('stroke-width', String(Math.round(size * FAUX_BOLD * 1000) / 1000));
        span.setAttribute('stroke-linejoin', 'round');
      }
      span.textContent = run.text;
      frag.appendChild(span);
    }
    p.node.replaceWith(frag);
  }

  if (slant) {
    const x = parseFloat((text.getAttribute('x') ?? '0').split(/[\s,]+/)[0]) || 0;
    const y = parseFloat((text.getAttribute('y') ?? '0').split(/[\s,]+/)[0]) || 0;
    const before = text.getAttribute('transform');
    text.setAttribute('transform', `${before ? `${before} ` : ''}translate(${x} ${y}) skewX(${SLANT_DEG}) translate(${-x} ${-y})`);
  }
}

/** Tidy an engraved page for svg2pdf (see the header). Changes the element in place. */
export function prepareSvg(svg: SVGSVGElement, table: FontTable): void {
  // Nothing that is never seen: hit boxes, hidden staves, embedded font CSS.
  const gone = Array.from(svg.querySelectorAll('*')).filter(
    (el) =>
      el.localName === 'style' ||
      el.getAttribute('opacity') === '0' ||
      el.getAttribute('visibility') === 'hidden' ||
      el.getAttribute('display') === 'none',
  );
  for (const el of gone) el.remove();
  for (const defs of Array.from(svg.querySelectorAll('defs'))) if (!defs.children.length) defs.remove();
  for (const el of [svg, ...Array.from(svg.querySelectorAll('[font-size]'))]) {
    const v = el.getAttribute('font-size');
    if (v) el.setAttribute('font-size', pxSize(v));
  }
  for (const text of Array.from(svg.querySelectorAll('text'))) prepareText(text as SVGElement, table);
  // The page's size comes from the PDF page (svg2pdf would read "210mm" as 0).
  svg.removeAttribute('width');
  svg.removeAttribute('height');
}

/** Every family a page names (in font-family attributes). */
export function familiesUsed(svgs: string[]): PdfFamily[] {
  const out = new Set<PdfFamily>();
  for (const svg of svgs) for (const m of svg.matchAll(/font-family="([^"]*)"/g)) for (const f of familiesFor(m[1].replace(/&quot;|&#39;/g, "'"))) out.add(f);
  return PDF_FAMILIES.filter((f) => out.has(f));
}

// --- Building the PDF ----------------------------------------------------------------------------

/** One view in the PDF: its pages, and its bookmark when the PDF has an outline. */
export interface PdfSection {
  label?: string;
  pages: string[];
}

export interface PdfRequest {
  title: string;
  composer: string;
  /** The other title-page lines, for the PDF's own details. */
  details?: Partial<Record<TitleDetail, string>>;
  size: PageSizeId;
  sections: PdfSection[];
  /** Add a bookmark for each labelled section. */
  outline?: boolean;
  /**
   * Two pages on each (landscape) sheet, side by side or as a booklet (see io/imposition), on paper
   * twice the page or on the score's own paper with the pages scaled down. Each section is imposed
   * on its own, so every part starts on a new sheet. Left out: one page per PDF page.
   */
  imposition?: { layout: Exclude<Imposition, 'single'>; sheet: SheetSize };
}

type Draw = (el: Element, doc: jsPDF, opts: { x: number; y: number; width: number; height: number }) => Promise<unknown>;

export interface PdfDeps {
  read?: FontReader;
  /** svg2pdf, or a stand-in in tests. */
  draw?: Draw;
}

/** Bookmark and metadata text: PDF viewers show plain Latin text best. */
export function plainText(s: string): string {
  return s.replace(/♭/g, 'b').replace(/♯/g, '#').replace(/♮/g, '').replace(/[^\x20-\x7e\xa0-\xff]/g, '').replace(/\s+/g, ' ').trim();
}

/** Make a PDF of the pages. Needs a DOM; the real svg2pdf also needs a browser to measure text. */
export async function buildPdf(req: PdfRequest, deps: PdfDeps = {}): Promise<Uint8Array> {
  const draw: Draw = deps.draw ?? ((el, doc, opts) => svg2pdf(el, doc, opts));
  const all = req.sections.flatMap((s) => s.pages);
  if (!all.length) throw new Error('There is nothing to export.');

  // Fonts, first pass: the upright face of every family the pages name (and the fallbacks for
  // characters missing from them), for their character maps.
  const families = [...new Set([...familiesUsed(all), familyNamed(DEFAULT_FAMILY)!, familyNamed('Bravura')!])];
  const upright = await loadFonts(
    families.map((f) => f.faces.normal!),
    deps.read,
  );
  const table: FontTable = new Map(families.map((f, i) => [f.name, { styles: new Set(Object.keys(f.faces) as FaceStyle[]), chars: upright[i].chars }]));

  // Tidy the pages (in a hidden host: some browsers only style SVG that is in the document).
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-100000px;top:0;width:0;height:0;overflow:hidden;visibility:hidden;pointer-events:none';
  document.body.appendChild(host);
  try {
    const parser = new DOMParser();
    const els = all.map((text) => {
      const parsed = parser.parseFromString(text, 'image/svg+xml').documentElement;
      if (parsed.localName !== 'svg') throw new Error('A page could not be read.');
      const el = document.importNode(parsed, true) as unknown as SVGSVGElement;
      prepareSvg(el, table);
      host.appendChild(el);
      return el;
    });

    // Fonts, second pass: the faces the tidied pages use.
    const faces = new Map<string, { family: PdfFamily; style: FaceStyle }>();
    for (const el of els) {
      for (const span of Array.from(el.querySelectorAll('tspan[font-family]'))) {
        const family = familyOfPdfName(span.getAttribute('font-family') ?? '');
        if (!family) continue;
        const bold = span.getAttribute('font-weight') === 'bold';
        const italic = span.getAttribute('font-style') === 'italic';
        const style: FaceStyle = bold && italic ? 'bolditalic' : bold ? 'bold' : italic ? 'italic' : 'normal';
        const file = family.faces[style];
        if (file) faces.set(file, { family, style });
      }
    }
    const loaded = await loadFonts([...faces.keys()], deps.read);
    await registerForMeasuring(loaded.map((font) => ({ font, ...faces.get(font.file)! })));

    const { w, h } = PAGE_SIZES[req.size];
    // Two pages on each sheet: each page's vector drawing goes into its half, scaled by svg2pdf.
    const sheet = req.imposition ? sheetLayout({ w, h }, req.imposition.sheet) : null;
    const doc = new jsPDF({ unit: 'mm', format: sheet ? [sheet.w, sheet.h] : [w, h], orientation: sheet ? 'landscape' : 'portrait', compress: true, putOnlyUsedFonts: true });
    for (const font of loaded) addFont(doc, font, faces.get(font.file)!);
    const { subtitle, lyricist, arranger, copyright } = req.details ?? {};
    const listed = (...texts: (string | undefined)[]) => texts.map((t) => plainText((t ?? '').replace(/\n/g, ' '))).filter(Boolean);
    doc.setDocumentProperties({
      title: plainText(req.title) || 'Untitled score',
      author: listed(req.composer, lyricist, arranger).join('; '),
      creator: 'Cadenza',
      // A PDF's details have no line of their own for a subtitle or the rights.
      subject: listed('Sheet music', subtitle, copyright).join('. '),
    });
    doc.setCreationDate(new Date());

    let page = 0;
    const starts: number[] = [];
    if (req.imposition && sheet) {
      let first = 0;
      for (const section of req.sections) {
        starts.push(page + 1);
        for (const side of impose(section.pages.length, req.imposition.layout)) {
          if (page > 0) doc.addPage([sheet.w, sheet.h], 'landscape');
          page++;
          for (let k = 0; k < 2; k++) {
            const n = side[k];
            if (n === null) continue;
            const slot = sheet.slots[k];
            const el = els[first + n - 1];
            // Nothing of a page may spill onto its neighbour.
            doc.saveGraphicsState();
            doc.rect(slot.x, slot.y, slot.w, slot.h, null).clip().discardPath();
            await draw(el, doc, { x: slot.x, y: slot.y, width: slot.w, height: slot.h });
            doc.restoreGraphicsState();
            // Each page is drawn once: let go of it, so a long score does not stay in memory twice.
            el.remove();
          }
        }
        first += section.pages.length;
      }
    } else {
      for (const section of req.sections) {
        starts.push(page + 1);
        for (let i = 0; i < section.pages.length; i++) {
          if (page > 0) doc.addPage([w, h], 'portrait');
          await draw(els[page], doc, { x: 0, y: 0, width: w, height: h });
          page++;
        }
      }
    }
    if (req.outline) {
      req.sections.forEach((s, i) => {
        if (s.label && s.pages.length) doc.outline.add(null, plainText(s.label) || `Part ${i + 1}`, { pageNumber: starts[i] });
      });
    }
    return new Uint8Array(doc.output('arraybuffer'));
  } finally {
    host.remove();
  }
}

function addFont(doc: jsPDF, font: LoadedFont, face: { family: PdfFamily; style: FaceStyle }): void {
  const vfsName = `${font.file}.ttf`;
  doc.addFileToVFS(vfsName, font.binary);
  doc.addFont(vfsName, face.family.pdfName, face.style, undefined, 'Identity-H');
}
