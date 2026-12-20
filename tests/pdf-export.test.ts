import { beforeAll, describe, expect, it, vi } from 'vitest';
import { pdfPlan } from '../src/io/exportPdfPlan';
import { zipInstruments } from '../src/io/exportParts';
import { exampleScore } from '../src/model/example';
import { SCORE_LAYOUT, viewLayout } from '../src/model/layouts';
import { pdfPageSvgs } from '../src/render/exportGraphics';
import { buildPdf, familiesUsed, plainText, prepareSvg, splitRuns, type FontTable } from '../src/render/exportPdf';
import { fetchFontFilesInTests } from './fontFiles';
import { familiesFor, familyNamed, loadFonts, PDF_FAMILIES, readCmap, readBundledFont, type FaceStyle } from '../src/render/pdfFonts';

// Node resolves svg2pdf.js to its UMD build, which wants a global jsPDF; the app (Vite) uses the ES build.
vi.mock('svg2pdf.js', async () => await import('../node_modules/svg2pdf.js/dist/svg2pdf.es.js' as string));

const SVG_NS = 'http://www.w3.org/2000/svg';

beforeAll(() => {
  fetchFontFilesInTests();
  // jsdom has no canvas or SVG layout; svg2pdf measures text with them (only for centred and
  // right-aligned text), so give it a rough measure.
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  (SVGElement.prototype as unknown as { getBBox: () => DOMRect }).getBBox = function (this: SVGElement) {
    return { x: 0, y: 0, width: (this.textContent?.length ?? 0) * 8, height: 10 } as DOMRect;
  };
});

/** The real fonts' character maps, as the export builds them. */
async function fontTable(): Promise<FontTable> {
  const fams = PDF_FAMILIES;
  const fonts = await loadFonts(fams.map((f) => f.faces.normal!));
  return new Map(fams.map((f, i) => [f.name, { styles: new Set(Object.keys(f.faces) as FaceStyle[]), chars: fonts[i].chars }]));
}

function svgOf(body: string): SVGSVGElement {
  const doc = new DOMParser().parseFromString(`<svg xmlns="${SVG_NS}" viewBox="0 0 100 100" width="210mm" height="297mm">${body}</svg>`, 'image/svg+xml');
  return document.importNode(doc.documentElement, true) as unknown as SVGSVGElement;
}

/** A page with one text, in the given family list. */
const page = (family: string, text = 'x') =>
  `<?xml version="1.0"?><svg xmlns="${SVG_NS}" viewBox="0 0 1200 1697"><text x="10" y="20" font-family="${family}">${text}</text></svg>`;

/** Each page's size in points, to 2 decimals. */
const mediaBoxes = (pdf: string) => [...pdf.matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => [Number(Number(m[1]).toFixed(2)), Number(Number(m[2]).toFixed(2))]);

/** Count the page objects in a PDF. */
const pageCount = (pdf: string) => (pdf.match(/\/Type \/Page\b(?!s)/g) ?? []).length;

describe('PDF file plan', () => {
  const score = exampleScore();
  const inst = zipInstruments(score);

  it('names the view, the score and the parts after the title', () => {
    expect(pdfPlan('Ode to Joy', 'view', undefined, inst).files.map((f) => f.name)).toEqual(['Ode to Joy.pdf']);
    expect(pdfPlan('Ode to Joy', 'view', 'Violin', inst).files.map((f) => f.name)).toEqual(['Ode to Joy - Violin.pdf']);
    expect(pdfPlan('Ode/Joy: B♭', 'score', 'Violin', inst).files.map((f) => f.name)).toEqual(['Ode Joy Bb.pdf']);
    const one = pdfPlan('Ode to Joy', 'parts-one', undefined, inst);
    expect(one.files).toHaveLength(1);
    expect(one.files[0].name).toBe('Ode to Joy - Parts.pdf');
    expect(one.files[0].outline).toBe(true);
    expect(one.files[0].views.map((v) => (v.kind === 'part' ? v.label : v.kind))).toEqual(['Soprano', 'Cello']);
    expect(one.zip).toBeUndefined();
  });

  it('puts each part in its own file in a zip, with unique names', () => {
    const plan = pdfPlan('', 'parts-zip', undefined, [
      { label: 'Violin', ids: ['a'] },
      { label: 'violin 2', ids: ['b'] },
      { label: 'Piano', ids: ['c', 'd'] },
    ]);
    expect(plan.zip).toBe('Untitled score - Parts - PDF.zip');
    expect(plan.files.map((f) => f.name)).toEqual(['Untitled score - Violin.pdf', 'Untitled score - violin 2.pdf', 'Untitled score - Piano.pdf']);
    expect(plan.files[2].views).toEqual([{ kind: 'part', ids: ['c', 'd'], label: 'Piano' }]);
  });
});

describe('PDF fonts', () => {
  it('reads the bundled TrueType fonts and their character maps', async () => {
    const [bravura, academico] = await loadFonts(['Bravura', 'Academico']);
    expect(bravura.binary.slice(0, 4)).toBe('\x00\x01\x00\x00');
    // G clef and the Unicode flat in Bravura; letters in Academico but no SMuFL glyphs.
    expect(bravura.chars.has(0xe050)).toBe(true);
    expect(bravura.chars.has(0x266d)).toBe(true);
    expect(academico.chars.has('A'.codePointAt(0)!)).toBe(true);
    expect(academico.chars.has(0xe050)).toBe(false);
  });

  it('names the copies neutrally and keeps the licence', async () => {
    const ttf = await readBundledFont('Bravura');
    const text = new TextDecoder('utf-16be').decode(ttf);
    expect(text).toContain('Cadenza PDF Music');
    expect(text).toContain('Derived from Bravura (SIL OFL 1.1)');
    expect(text).toContain('Steinberg');
  });

  it('reads a font file a server has already unzipped (Content-Encoding: gzip)', async () => {
    const ttf = await readBundledFont('Academico');
    vi.stubGlobal('fetch', async () => new Response(ttf.slice()));
    expect(await readBundledFont('Academico')).toEqual(ttf);
    fetchFontFilesInTests();
  });

  it('has a file for every face of every family', async () => {
    const files = PDF_FAMILIES.flatMap((f) => Object.values(f.faces));
    const bytes = await Promise.all(files.map((f) => readBundledFont(f)));
    for (const b of bytes) expect(readCmap(b).size).toBeGreaterThan(20);
  });

  it('maps CSS font-family lists to the embedded families', () => {
    expect(familiesFor("'EB Garamond Variable', 'Iowan Old Style', Georgia, serif").map((f) => f.name)).toEqual(['EB Garamond Variable']);
    expect(familiesFor('Bravura,Academico').map((f) => f.name)).toEqual(['Bravura', 'Academico']);
    expect(familiesFor("'Petaluma Script', 'Comic Sans MS', cursive").map((f) => f.name)).toEqual(['Petaluma Script']);
    expect(familiesFor('Nope')).toEqual([]);
    expect(familiesUsed([page('Petaluma'), page('&quot;Instrument Sans Variable&quot;, sans-serif')]).map((f) => f.name)).toEqual(['Petaluma', 'Instrument Sans Variable']);
  });

  it('splits text between fonts by which one has each character', async () => {
    const table = await fontTable();
    const aca = familyNamed('Academico')!;
    const brav = familyNamed('Bravura')!;
    const runs = (t: string, f = [aca, brav]) => splitRuns(t, f, table).map((r) => [r.family.name, r.text]);
    // A tempo mark: note glyph from Bravura, the rest in Academico.
    expect(runs('\ue1d5 = 108')).toEqual([
      ['Bravura', '\ue1d5 '],
      ['Academico', '= 108'],
    ]);
    // Music glyphs first in the list win; letters fall back to the text font.
    expect(runs('\ue050', [brav, aca])).toEqual([['Bravura', '\ue050']]);
    // A music glyph in text falls back to Bravura though only Academico is asked for.
    expect(runs('Solo \ue050 x', [aca])).toEqual([
      ['Academico', 'Solo '],
      ['Bravura', '\ue050 '],
      ['Academico', 'x'],
    ]);
  });
});

describe('preparing a page for svg2pdf', () => {
  it('turns point sizes into pixels, drops what is never seen and the page size', async () => {
    const svg = svgOf(
      `<style>@font-face{}</style><svg font-size="30pt" font-family="Bravura,Academico"><rect opacity="0" width="5" height="5"/><g visibility="hidden"><path d="M0 0"/></g><text x="1" y="2">\ue050</text></svg>`,
    );
    prepareSvg(svg, await fontTable());
    expect(svg.querySelector('style')).toBeNull();
    expect(svg.querySelector('rect')).toBeNull();
    expect(svg.querySelector('g')).toBeNull();
    expect(svg.querySelector('svg')!.getAttribute('font-size')).toBe('40');
    expect(svg.hasAttribute('width')).toBe(false);
    const span = svg.querySelector('text tspan')!;
    expect(span.getAttribute('font-family')).toBe('CadenzaPDFMusic');
    expect(span.textContent).toBe('\ue050');
  });

  it('uses real bold and italic faces where the family has them, and makes them up where not', async () => {
    const svg = svgOf(
      [
        `<text x="10" y="20" font-family="Academico" font-weight="bold">Bold</text>`,
        `<text x="10" y="40" font-family="Academico" font-style="italic" transform="scale(2)">dolce</text>`,
        `<text x="10" y="60" font-family="'EB Garamond Variable', serif" font-style="italic" font-weight="700">Title</text>`,
        `<text x="10" y="80" font-family="'Petaluma Script'" font-weight="bold" font-size="12" fill="#123456">Swing</text>`,
      ].join(''),
    );
    prepareSvg(svg, await fontTable());
    const [bold, italic, garamond, script] = Array.from(svg.querySelectorAll('text'));
    const span = (t: Element) => t.querySelector('tspan')!;
    expect(span(bold).getAttribute('font-weight')).toBe('bold');
    expect(span(bold).hasAttribute('stroke')).toBe(false);
    // Academico has no italic: slanted about the text's origin, after its own transform.
    expect(span(italic).getAttribute('font-style')).toBe('normal');
    expect(italic.getAttribute('transform')).toBe('scale(2) translate(10 40) skewX(-12) translate(-10 -40)');
    // EB Garamond has a bold italic.
    expect(span(garamond).getAttribute('font-family')).toBe('CadenzaPDFSerif');
    expect(span(garamond).getAttribute('font-weight')).toBe('bold');
    expect(span(garamond).getAttribute('font-style')).toBe('italic');
    expect(garamond.hasAttribute('transform')).toBe(false);
    // Petaluma Script has no bold: outlined in the text's colour.
    expect(span(script).getAttribute('font-weight')).toBe('normal');
    expect(span(script).getAttribute('stroke')).toBe('#123456');
    expect(Number(span(script).getAttribute('stroke-width'))).toBeCloseTo(0.42);
  });
});

describe('building the PDF', () => {
  const stubDraw = () => {
    const drawn: string[] = [];
    return { drawn, draw: async (el: Element) => void drawn.push(el.querySelector('tspan')?.textContent ?? '') };
  };

  it('has one page per engraved page, at the paper size, with metadata', async () => {
    const { draw, drawn } = stubDraw();
    const bytes = await buildPdf(
      { title: 'Sonata in B♭', composer: 'Anon', size: 'letter', sections: [{ pages: [page('Academico', 'one'), page('Academico', 'two'), page('Academico', 'three')] }] },
      { draw },
    );
    const pdf = new TextDecoder('latin1').decode(bytes);
    expect(pdf.startsWith('%PDF-')).toBe(true);
    expect(drawn).toEqual(['one', 'two', 'three']);
    expect(pageCount(pdf)).toBe(3);
    // Letter: 8.5 × 11 in.
    expect(mediaBoxes(pdf)).toEqual([
      [612, 792],
      [612, 792],
      [612, 792],
    ]);
    expect(pdf).toContain('/Title (Sonata in Bb)');
    expect(pdf).toContain('/Author (Anon)');
    expect(pdf).toContain('/Creator (Cadenza)');
    expect(pdf).not.toContain('/Outlines');
  });

  it('bookmarks each part of a combined PDF at its first page', async () => {
    const { draw } = stubDraw();
    const bytes = await buildPdf(
      {
        title: 'Suite',
        composer: '',
        size: 'a4',
        outline: true,
        sections: [
          { label: 'Flute', pages: [page('Academico'), page('Academico')] },
          { label: 'B♭ Clarinet', pages: [page('Academico')] },
          { label: 'Piano', pages: [page('Academico'), page('Academico')] },
        ],
      },
      { draw },
    );
    const pdf = new TextDecoder('latin1').decode(bytes);
    expect(pageCount(pdf)).toBe(5);
    // A4: 210 × 297 mm.
    expect(mediaBoxes(pdf)[0]).toEqual([595.28, 841.89]);
    expect(pdf).toContain('/Outlines');
    const titles = [...pdf.matchAll(/\/Title \(([^)]*)\)/g)].map((m) => m[1]);
    expect(titles).toEqual(expect.arrayContaining(['Flute', 'Bb Clarinet', 'Piano']));
    // Each bookmark goes to its part's first page (pages 1, 3 and 4).
    const pageRefs = [...pdf.matchAll(/(\d+) 0 obj\s*<<\s*\/Type \/Page\b(?!s)/g)].map((m) => m[1]);
    const dest = (t: string) => new RegExp(`/Title \\(${t}\\)[^>]*?/Dest \\[(\\d+) 0 R`).exec(pdf)?.[1];
    expect([dest('Flute'), dest('Bb Clarinet'), dest('Piano')].map((r) => pageRefs.indexOf(r!) + 1)).toEqual([1, 3, 4]);
  });

  it('puts two pages on each landscape sheet, in reading order or as a booklet', async () => {
    const pages = ['1', '2', '3', '4', '5'].map((n) => page('Academico', n));
    const boxes: Record<string, number[]> = {};
    const sheets: string[][] = [];
    const draw = async (el: Element, doc: { getNumberOfPages(): number }, o: { x: number; y: number; width: number; height: number }) => {
      const n = el.querySelector('tspan')?.textContent ?? '';
      boxes[n] = [o.x, o.y, o.width, o.height].map((v) => Math.round(v * 10) / 10);
      (sheets[doc.getNumberOfPages() - 1] ??= []).push(n);
    };
    const make = async (imposition: { layout: 'two-up' | 'booklet'; sheet: 'double' | 'fit' }) => {
      sheets.length = 0;
      return new TextDecoder('latin1').decode(await buildPdf({ title: 'x', composer: '', size: 'a4', sections: [{ pages }], imposition }, { draw: draw as never }));
    };

    // Side by side at full size: A3 sheets (420 × 297 mm).
    let pdf = await make({ layout: 'two-up', sheet: 'double' });
    expect(pageCount(pdf)).toBe(3);
    expect(mediaBoxes(pdf)).toEqual(Array(3).fill([1190.55, 841.89]));
    expect(sheets).toEqual([['1', '2'], ['3', '4'], ['5']]);
    expect(boxes['1']).toEqual([0, 0, 210, 297]);
    expect(boxes['2']).toEqual([210, 0, 210, 297]);

    // A booklet on the score's own paper: 5 pages pad to 8, on four sides of A4 turned on its side.
    pdf = await make({ layout: 'booklet', sheet: 'fit' });
    expect(pageCount(pdf)).toBe(4);
    expect(mediaBoxes(pdf)).toEqual(Array(4).fill([841.89, 595.28]));
    expect(sheets).toEqual([['1'], ['2'], ['3'], ['4', '5']]);
    // Page 1 is on the right of the first side, page 2 on the left of its back.
    expect(boxes['1']).toEqual([148.5, 0, 148.5, 210]);
    expect(boxes['2']).toEqual([0, 0, 148.5, 210]);
    expect(boxes['5']).toEqual([148.5, 0, 148.5, 210]);
  });

  it('starts each part of an imposed PDF on a sheet of its own, with its bookmark there', async () => {
    const { draw } = stubDraw();
    const bytes = await buildPdf(
      {
        title: 'Suite',
        composer: '',
        size: 'a4',
        outline: true,
        imposition: { layout: 'booklet', sheet: 'fit' },
        sections: [
          { label: 'Flute', pages: [page('Academico'), page('Academico'), page('Academico')] },
          { label: 'Piano', pages: [1, 2, 3, 4, 5].map(() => page('Academico')) },
        ],
      },
      { draw },
    );
    const pdf = new TextDecoder('latin1').decode(bytes);
    // Flute: 3 pages on one sheet (two sides); Piano: 5 pages on two sheets (four sides).
    expect(pageCount(pdf)).toBe(6);
    const pageRefs = [...pdf.matchAll(/(\d+) 0 obj\s*<<\s*\/Type \/Page\b(?!s)/g)].map((m) => m[1]);
    const dest = (t: string) => new RegExp(`/Title \\(${t}\\)[^>]*?/Dest \\[(\\d+) 0 R`).exec(pdf)?.[1];
    expect([dest('Flute'), dest('Piano')].map((r) => pageRefs.indexOf(r!) + 1)).toEqual([1, 3]);
  });

  it('refuses an empty export', async () => {
    await expect(buildPdf({ title: 'x', composer: '', size: 'a4', sections: [] })).rejects.toThrow('nothing to export');
  });

  it('draws an engraved score with svg2pdf and embeds the fonts it uses', async () => {
    const score = exampleScore();
    const pages = pdfPageSvgs(score, { visible: score.parts.map((p) => p.id), layout: viewLayout(score, SCORE_LAYOUT), page: { size: 'a4', staff: 'medium' } });
    expect(pages.length).toBe(1);
    const bytes = await buildPdf({ title: score.title, composer: score.composer, size: 'a4', sections: [{ pages }] });
    const pdf = new TextDecoder('latin1').decode(bytes);
    expect(pageCount(pdf)).toBe(1);
    // The renamed copies: no Reserved Font Name in the PDF.
    for (const font of ['CadenzaPDFMusic', 'CadenzaPDFText', 'CadenzaPDFSerif']) expect(pdf).toContain(`/BaseFont /${font}`);
    expect(pdf).not.toContain('/BaseFont /CadenzaPDFMusicHand');
    expect(pdf).not.toMatch(/\/BaseFont \/(Bravura|Academico|EB|Petaluma)/);
  }, 30000);

  it('keeps bookmark text plain', () => {
    expect(plainText('Horn in F♯ — solo')).toBe('Horn in F# solo');
    expect(plainText('Étude ♮')).toBe('Étude');
  });
});
