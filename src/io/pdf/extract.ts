/**
 * Read a PDF page's glyphs, lines and shapes with pdf.js (loaded only when a PDF is opened).
 * Walks the page's operator list, keeping the transform and text state, so every glyph lands where
 * it is drawn. Nothing is rendered.
 */
import type { PdfGlyph, PdfLine, PdfPage, PdfShape } from './types';
import { glyphNames } from './sfnt';

type Matrix = [number, number, number, number, number, number];

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** m1 × m2: apply m2 first, then m1 (as pdf.js Util.transform). */
function mul(m1: Matrix, m2: Matrix): Matrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}
function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}
function scaleOf(m: Matrix): number {
  return Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
}

/** The parts of pdf.js this needs (the browser and the Node builds both fit). */
export interface PdfJs {
  OPS: Record<string, number>;
  getDocument(src: { data: Uint8Array; fontExtraProperties?: boolean; disableFontFace?: boolean; isEvalSupported?: boolean; verbosity?: number }): { promise: Promise<PdfDoc>; destroy(): Promise<void> };
}
interface PdfDoc {
  numPages: number;
  getPage(n: number): Promise<PdfPageProxy>;
}
interface PdfPageProxy {
  getViewport(o: { scale: number }): { width: number; height: number; transform: number[] };
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
  commonObjs: { has(id: string): boolean; get(id: string): unknown };
}
interface FontObj {
  name?: string;
  data?: Uint8Array;
  fontMatrix?: number[];
  vertical?: boolean;
}
interface Glyph {
  fontChar: string;
  unicode: string;
  width: number;
  isSpace?: boolean;
}

/** Path draw ops inside constructPath data (pdf.js DrawOPS). */
const MOVE = 0;
const LINE = 1;
const CURVE = 2;
const QUAD = 3;
const CLOSE = 4;

/** Below this thickness a filled box is a line (staff line, stem, barline), in points. */
const THIN = 1.6;

export interface ReadOptions {
  /** Pages past this many are not read (default 60). */
  maxPages?: number;
  /** Called as each page is read: how many are done, of how many to read. */
  onPage?: (done: number, of: number) => void;
  /** Stops reading at the next page; the read then rejects with an AbortError. */
  signal?: AbortSignal;
}

/** The pages read, and how many the PDF has (more than were read when it is over the limit). */
export async function readPdf(pdfjs: PdfJs, data: Uint8Array, opts: ReadOptions = {}): Promise<{ pages: PdfPage[]; total: number }> {
  // No font faces: the glyphs are read, not drawn (and a worker has no document to add fonts to).
  const task = pdfjs.getDocument({ data, fontExtraProperties: true, disableFontFace: true, isEvalSupported: false, verbosity: 0 });
  const doc = await task.promise;
  try {
    const pages: PdfPage[] = [];
    const count = Math.min(doc.numPages, opts.maxPages ?? 60);
    for (let n = 1; n <= count; n++) {
      opts.signal?.throwIfAborted();
      pages.push(await readPage(pdfjs.OPS, await doc.getPage(n)));
      opts.onPage?.(n, count);
    }
    return { pages, total: doc.numPages };
  } finally {
    void task.destroy();
  }
}

async function readPage(OPS: Record<string, number>, page: PdfPageProxy): Promise<PdfPage> {
  const vp = page.getViewport({ scale: 1 });
  const ops = await page.getOperatorList();
  const glyphs: PdfGlyph[] = [];
  const lines: PdfLine[] = [];
  const shapes: PdfShape[] = [];
  const namesCache = new Map<string, { font: string; names: Map<number, string>; matrix: number[] }>();

  let ctm: Matrix = vp.transform.slice(0, 6) as Matrix;
  let lineWidth = 1;
  const stack: { ctm: Matrix; lineWidth: number }[] = [];
  // Text state
  let tm: Matrix = IDENTITY;
  let lm: Matrix = IDENTITY;
  let fontId = '';
  let fontSize = 1;
  let charSpacing = 0;
  let wordSpacing = 0;
  let hScale = 1;
  let leading = 0;
  let rise = 0;

  const fontInfo = (id: string) => {
    let info = namesCache.get(id);
    if (!info) {
      const f = (page.commonObjs.has(id) ? page.commonObjs.get(id) : null) as FontObj | null;
      info = { font: (f?.name ?? '').replace(/^[A-Z]{6}\+/, ''), names: f?.data ? glyphNames(f.data) : new Map(), matrix: f?.fontMatrix ?? [0.001, 0, 0, 0.001, 0, 0] };
      namesCache.set(id, info);
    }
    return info;
  };

  const show = (items: unknown[]) => {
    const info = fontInfo(fontId);
    const adv = fontSize * info.matrix[0];
    let x = 0;
    const trm = mul(ctm, mul(tm, [fontSize * hScale, 0, 0, fontSize, 0, rise]));
    const size = scaleOf(mul(ctm, tm)) * fontSize;
    for (const item of items) {
      if (typeof item === 'number') {
        x += (-item * fontSize) / 1000;
        continue;
      }
      const g = item as Glyph | null;
      if (!g) continue;
      const [gx, gy] = apply(mul(ctm, tm), x * hScale, rise);
      void trm;
      const code = g.fontChar ? g.fontChar.codePointAt(0) ?? 0 : 0;
      const width = (g.width * adv + charSpacing + (g.isSpace ? wordSpacing : 0)) * hScale;
      if (!g.isSpace || info.names.get(code)) {
        glyphs.push({ x: gx, y: gy, size, font: info.font, name: info.names.get(code) ?? null, unicode: g.unicode ?? '', width: width * scaleOf(mul(ctm, tm)) });
      }
      x += width / hScale;
    }
    tm = mul(tm, [1, 0, 0, 1, x * hScale, 0]);
  };

  const path = (paint: number, data: ArrayLike<number>) => {
    const stroke = paint === OPS.stroke || paint === OPS.closeStroke;
    const fill = paint === OPS.fill || paint === OPS.eoFill || paint === OPS.fillStroke || paint === OPS.eoFillStroke || paint === OPS.closeFillStroke || paint === OPS.closeEOFillStroke;
    if (!stroke && !fill) return;
    const width = lineWidth * scaleOf(ctm);
    // Split into subpaths.
    type Sub = { pts: [number, number][]; curved: boolean; closed: boolean };
    const subs: Sub[] = [];
    let cur: Sub | null = null;
    for (let i = 0; i < data.length; ) {
      const op = data[i++];
      if (op === MOVE) {
        cur = { pts: [apply(ctm, data[i], data[i + 1])], curved: false, closed: false };
        subs.push(cur);
        i += 2;
      } else if (op === LINE) {
        cur?.pts.push(apply(ctm, data[i], data[i + 1]));
        i += 2;
      } else if (op === CURVE) {
        if (cur) {
          cur.pts.push(apply(ctm, data[i + 4], data[i + 5]));
          cur.curved = true;
        }
        i += 6;
      } else if (op === QUAD) {
        if (cur) {
          cur.pts.push(apply(ctm, data[i + 2], data[i + 3]));
          cur.curved = true;
        }
        i += 4;
      } else if (op === CLOSE) {
        if (cur) cur.closed = true;
      } else break;
    }
    for (const s of subs) {
      if (s.pts.length < 2) continue;
      const xs = s.pts.map((p) => p[0]);
      const ys = s.pts.map((p) => p[1]);
      const x0 = Math.min(...xs);
      const x1 = Math.max(...xs);
      const y0 = Math.min(...ys);
      const y1 = Math.max(...ys);
      const w = x1 - x0;
      const h = y1 - y0;
      if (stroke && !s.curved && s.closed && Math.min(w, h) <= THIN && Math.max(w, h) > THIN * 2) {
        // A thin outlined box (LilyPond draws some stems this way): a line along its long side.
        if (w >= h) lines.push({ x1: x0, y1: (y0 + y1) / 2, x2: x1, y2: (y0 + y1) / 2, width: h + width });
        else lines.push({ x1: (x0 + x1) / 2, y1: y0, x2: (x0 + x1) / 2, y2: y1, width: w + width });
        continue;
      }
      if (stroke && !s.curved && !s.closed) {
        for (let k = 1; k < s.pts.length; k++) lines.push({ x1: s.pts[k - 1][0], y1: s.pts[k - 1][1], x2: s.pts[k][0], y2: s.pts[k][1], width });
        continue;
      }
      if (fill && Math.min(w, h) <= THIN && Math.max(w, h) > Math.min(w, h) * 2) {
        // A thin filled box (possibly with rounded ends): a line along its long side.
        if (w >= h) lines.push({ x1: x0, y1: (y0 + y1) / 2, x2: x1, y2: (y0 + y1) / 2, width: h });
        else lines.push({ x1: (x0 + x1) / 2, y1: y0, x2: (x0 + x1) / 2, y2: y1, width: w });
        continue;
      }
      shapes.push({ x: x0, y: y0, w, h, filled: fill, curved: s.curved, points: s.pts });
    }
  };

  const { fnArray, argsArray } = ops;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const a = argsArray[i] as unknown[];
    switch (fn) {
      case OPS.save:
        stack.push({ ctm, lineWidth });
        break;
      case OPS.restore: {
        const s = stack.pop();
        if (s) ({ ctm, lineWidth } = s);
        break;
      }
      case OPS.transform:
        ctm = mul(ctm, a as Matrix);
        break;
      case OPS.setLineWidth:
        lineWidth = a[0] as number;
        break;
      case OPS.beginText:
        tm = IDENTITY;
        lm = IDENTITY;
        break;
      case OPS.setFont:
        fontId = a[0] as string;
        fontSize = a[1] as number;
        break;
      case OPS.setTextMatrix:
        tm = lm = Array.from((Array.isArray(a[0]) || ArrayBuffer.isView(a[0]) ? a[0] : a) as ArrayLike<number>).slice(0, 6) as Matrix;
        break;
      case OPS.moveText:
        tm = lm = mul(lm, [1, 0, 0, 1, a[0] as number, a[1] as number]);
        break;
      case OPS.setLeadingMoveText:
        leading = -(a[1] as number);
        tm = lm = mul(lm, [1, 0, 0, 1, a[0] as number, a[1] as number]);
        break;
      case OPS.nextLine:
        tm = lm = mul(lm, [1, 0, 0, 1, 0, -leading]);
        break;
      case OPS.setLeading:
        leading = a[0] as number;
        break;
      case OPS.setCharSpacing:
        charSpacing = a[0] as number;
        break;
      case OPS.setWordSpacing:
        wordSpacing = a[0] as number;
        break;
      case OPS.setHScale:
        hScale = (a[0] as number) / 100;
        break;
      case OPS.setTextRise:
        rise = a[0] as number;
        break;
      case OPS.showText:
      case OPS.showSpacedText:
        show(a[0] as unknown[]);
        break;
      case OPS.nextLineShowText:
        tm = lm = mul(lm, [1, 0, 0, 1, 0, -leading]);
        show(a[0] as unknown[]);
        break;
      case OPS.nextLineSetSpacingShowText:
        wordSpacing = a[0] as number;
        charSpacing = a[1] as number;
        tm = lm = mul(lm, [1, 0, 0, 1, 0, -leading]);
        show(a[2] as unknown[]);
        break;
      case OPS.constructPath:
        path(a[0] as number, ((a[1] as unknown[])?.[0] ?? []) as ArrayLike<number>);
        break;
      case OPS.paintFormXObjectBegin:
        stack.push({ ctm, lineWidth });
        if (a[0] && (a[0] as ArrayLike<number>).length === 6) ctm = mul(ctm, Array.from(a[0] as ArrayLike<number>) as Matrix);
        break;
      case OPS.paintFormXObjectEnd: {
        const s = stack.pop();
        if (s) ({ ctm, lineWidth } = s);
        break;
      }
    }
  }
  return { width: vp.width, height: vp.height, glyphs, lines, shapes };
}
