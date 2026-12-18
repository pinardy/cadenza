import { strFromU8, unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { encodeMp3, toInt16, type Mp3EncoderCtor } from '../src/audio/encodeAudio';
import { encodeMp3InWorker, Mp3Cancelled } from '../src/audio/mp3Encode';
import { exportName, pageNames, safeName, titleStem, uniqueLabels, uniqueNames } from '../src/io/exportNames';
import { partScore, partsZipFiles, toMxl, zipFiles, zipInstruments } from '../src/io/exportParts';
import { unpackMxl } from '../src/io/files';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { setLayoutBreak } from '../src/model/layouts';
import { newScore } from '../src/model/score';
import { CROP_EDGE_ABOVE, CROP_EDGE_BELOW, CROP_PAD_X, passageRects, stackRects, type CropMeasure } from '../src/render/exportCrop';
import { embedFonts, fontFaceCss, pageSvg, passageSvg, pixelSize, svgUnits, usedFonts, type EmbeddedFont } from '../src/render/exportSvg';
import { pageGeometry } from '../src/model/pages';
import { selectedPassage } from '../src/state/exportCommands';

describe('export file names', () => {
  it('keeps only letters, digits, spaces and . _ -', () => {
    expect(safeName('Sonata: No. 1 / "Spring"?*')).toBe('Sonata No. 1 Spring');
    expect(safeName('Étude in B♭ <draft>')).toBe('Étude in Bb draft');
    expect(safeName('F♯ minor')).toBe('F sharp minor');
    expect(safeName('  ..hidden.. ')).toBe('hidden');
    expect(safeName('a_b-c.d')).toBe('a_b-c.d');
    expect(safeName('Violin I/II')).toBe('Violin I II');
    expect(safeName('x'.repeat(200))).toHaveLength(80);
  });

  it('falls back to Untitled score for empty or reserved titles', () => {
    expect(titleStem('')).toBe('Untitled score');
    expect(titleStem('???')).toBe('Untitled score');
    expect(titleStem('CON')).toBe('Untitled score');
  });

  it('names files "<Title> - <Instrument>.<ext>"', () => {
    expect(exportName('My Song', ['B♭ Clarinet'], 'musicxml')).toBe('My Song - Bb Clarinet.musicxml');
    expect(exportName('My Song', [undefined, ''], 'mid')).toBe('My Song.mid');
    expect(pageNames('Song', ['Violin'], 'svg', 1)).toEqual(['Song - Violin.svg']);
    expect(pageNames('Song', ['Violin'], 'svg', 2)).toEqual(['Song - Violin - page 1.svg', 'Song - Violin - page 2.svg']);
    for (const n of pageNames('A/B: c', ['Horn in F'], 'png', 3)) expect(n).toMatch(/^[\p{L}\p{N} ._-]+$/u);
  });

  it('makes names and labels unique', () => {
    expect(uniqueLabels(['Violin', 'violin', 'Cello', 'Violin'])).toEqual(['Violin', 'violin 2', 'Cello', 'Violin 3']);
    expect(uniqueNames(['a.mid', 'A.mid', 'b.mid', 'a.mid'])).toEqual(['a.mid', 'A 2.mid', 'b.mid', 'a 3.mid']);
  });
});

// --- Cropping maths ---------------------------------------------------------------------------------

/** Two systems of three staves (40 units tall, 80 apart), two bars each; system 1 on page 1 at layout top 1000. */
function fakeLayout() {
  const measures: CropMeasure[] = [];
  const parts = ['a', 'b', 'c'];
  for (let s = 0; s < 2; s++) {
    const top = s === 0 ? 100 : 1000 + 100;
    parts.forEach((partId, pi) => {
      for (let k = 0; k < 2; k++) {
        measures.push({ partId, measureIdx: s * 2 + k, systemIdx: s, x: 50 + k * 200, w: 200, topLineY: top + pi * 80, bottomLineY: top + pi * 80 + 40 });
      }
    });
  }
  return { measures, systems: [{ idx: 0, page: 0 }, { idx: 1, page: 1 }], pages: [{ top: 0 }, { top: 1000 }], events: [] };
}

describe('passage cropping', () => {
  it('crops one bar of a middle staff halfway to its neighbours', () => {
    const rects = passageRects(fakeLayout(), { fromBar: 1, toBar: 1, partIds: ['b'] });
    expect(rects).toEqual([{ page: 0, systemIdx: 0, x: 250 - CROP_PAD_X, y: (140 + 180) / 2, w: 200 + 2 * CROP_PAD_X, h: (260 + 220) / 2 - 160 }]);
  });

  it('gives the outer staves edge room, stretched by notes far from the staff', () => {
    const layout = fakeLayout();
    const [r] = passageRects(layout, { fromBar: 0, toBar: 0, partIds: ['a'] });
    expect(r.y).toBe(100 - CROP_EDGE_ABOVE);
    const [c] = passageRects(layout, { fromBar: 0, toBar: 0, partIds: ['c'] });
    expect(c.y + c.h).toBe(300 + CROP_EDGE_BELOW);
    const high = { ...layout, events: [{ partId: 'a', measureIdx: 0, systemIdx: 0, y: 20, h: 10 }] };
    expect(passageRects(high, { fromBar: 0, toBar: 0, partIds: ['a'] })[0].y).toBe(14);
  });

  it('gives one rectangle per system, in page coordinates, and stacks them', () => {
    const rects = passageRects(fakeLayout(), { fromBar: 1, toBar: 2, partIds: ['a', 'b'] });
    expect(rects.map((r) => [r.page, r.systemIdx])).toEqual([
      [0, 0],
      [1, 1],
    ]);
    // System 2 sits at the same place on page 2 as system 1 on page 1.
    expect(rects[1].y).toBe(rects[0].y);
    expect(rects[0].x).toBe(250 - CROP_PAD_X);
    expect(rects[1].x).toBe(50 - CROP_PAD_X);
    const stacked = stackRects(rects, 10);
    expect(stacked.placed.map((p) => p.dy)).toEqual([0, rects[0].h + 10]);
    expect(stacked.height).toBe(rects[0].h + 10 + rects[1].h);
    expect(stacked.width).toBe(Math.max(rects[0].w, rects[1].w));
  });

  it('is empty when the passage is not drawn', () => {
    expect(passageRects(fakeLayout(), { fromBar: 9, toBar: 9, partIds: ['a'] })).toEqual([]);
    expect(passageRects(fakeLayout(), { fromBar: 0, toBar: 0, partIds: ['z'] })).toEqual([]);
  });

  it('takes the passage from the range, else the selected bar', () => {
    const score = newScore({ bars: 3, instruments: ['violin'] });
    const ev = score.parts[0].measures[1].events[0];
    expect(selectedPassage({ score, range: null, selection: { partId: score.parts[0].id, eventId: ev.id } })).toEqual({ fromBar: 1, toBar: 1, partIds: [score.parts[0].id] });
    const range = { fromBar: 0, fromTick: 0, toBar: 2, toTick: 0, partIds: [score.parts[0].id] };
    expect(selectedPassage({ score, range, selection: null })).toEqual({ fromBar: 0, toBar: 2, partIds: [score.parts[0].id] });
    expect(selectedPassage({ score, range: null, selection: null })).toBeNull();
  });
});

// --- SVG and fonts -----------------------------------------------------------------------------------

const FONTS: EmbeddedFont[] = [
  { family: 'Bravura', src: 'data:font/woff2;base64,QlJBVg==' },
  { family: 'Academico', src: 'data:font/woff2;base64,QUNBRA==' },
  { family: 'Academico', src: 'data:font/woff2;base64,Qk9MRA==', weight: 'bold' },
  { family: 'EB Garamond Variable', src: 'data:font/woff2;base64,R0FS', style: 'italic' },
];

const SVG_NS = 'http://www.w3.org/2000/svg';

function fakePage(): SVGSVGElement {
  const page = document.createElementNS(SVG_NS, 'svg') as SVGSVGElement;
  page.setAttribute('class', 'page');
  const inner = document.createElementNS(SVG_NS, 'svg');
  const text = document.createElementNS(SVG_NS, 'text');
  text.setAttribute('font-family', 'Bravura,Academico');
  text.textContent = '\uE050';
  inner.appendChild(text);
  page.appendChild(inner);
  return page;
}

describe('SVG font embedding', () => {
  it('writes @font-face rules with data URIs', () => {
    const css = fontFaceCss([FONTS[2]]);
    expect(css).toBe('@font-face{font-family:"Academico";src:url(data:font/woff2;base64,Qk9MRA==) format("woff2");font-weight:bold;}');
  });

  it('embeds only the fonts the drawing names', () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text font-family="Bravura,Academico">x</text></svg>';
    expect(usedFonts(svg, FONTS).map((f) => f.family)).toEqual(['Bravura', 'Academico', 'Academico']);
    const out = embedFonts(svg, FONTS);
    expect(out.startsWith('<svg xmlns="http://www.w3.org/2000/svg"><defs><style')).toBe(true);
    expect(out).toContain('font-family:"Bravura";src:url(data:font/woff2;base64,QlJBVg==)');
    expect(out).not.toContain('EB Garamond');
    expect(embedFonts('<svg><rect/></svg>', FONTS)).toBe('<svg><rect/></svg>');
    expect(usedFonts('<svg><text style="font-family: EB Garamond Variable, serif">t</text></svg>', FONTS).map((f) => f.family)).toEqual(['EB Garamond Variable']);
  });

  it('makes a page file at its real size with the music font inside', () => {
    const g = pageGeometry('a4', 'medium');
    const svg = pageSvg(fakePage(), g, 'white', FONTS);
    expect(svg.startsWith('<?xml')).toBe(true);
    expect(svg).toContain('width="210mm"');
    expect(svg).toContain('height="297mm"');
    expect(svg).toContain('@font-face{font-family:"Bravura"');
    expect(svg).toContain('fill="#fff"');
    expect(svgUnits(svg).width).toBeCloseTo(g.width, 1);
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.getElementsByTagName('parsererror')[0]?.textContent ?? '').toBe('');
    expect(pageSvg(fakePage(), g, 'transparent', FONTS)).not.toContain('fill="#fff"');
  });

  it('crops a passage with nested viewBoxes', () => {
    const g = pageGeometry('a4', 'medium');
    const stacked = stackRects([
      { page: 0, systemIdx: 0, x: 10, y: 20, w: 300, h: 100 },
      { page: 1, systemIdx: 1, x: 10, y: 20, w: 200, h: 90 },
    ]);
    const svg = passageSvg([fakePage(), fakePage()], stacked, g, 'transparent', FONTS);
    expect(svg).toContain(`viewBox="0 0 300 ${stacked.height}"`);
    expect(svg).toContain('viewBox="10 20 300 100"');
    expect(svg).toContain(`y="${stacked.placed[1].dy}"`);
    expect(svg).toContain('Bravura');
  });

  it('sizes pictures at 96 dpi times the scale', () => {
    const g = pageGeometry('a4', 'medium');
    expect(pixelSize(g.width, g.height, g, 1)).toEqual({ width: 794, height: 1123 });
    expect(pixelSize(g.width, g.height, g, 4).width).toBe(3175);
  });
});

// --- Parts zip ---------------------------------------------------------------------------------------

describe('parts zip', () => {
  const score = { ...newScore({ bars: 4, instruments: ['violin', 'violin', 'piano'] }), title: 'Trio: No. 2' };

  it('lists each instrument once with unique labels', () => {
    const insts = zipInstruments(score);
    expect(insts.map((i) => i.label)).toEqual(['Violin', 'Violin 2', 'Piano']);
    expect(insts[2].ids).toHaveLength(2);
  });

  it('holds MusicXML, MIDI and SVG pages for every part and the full score', () => {
    const pages = (ids: string[] | null) => (ids && ids.length === 2 ? ['<svg>1</svg>', '<svg>2</svg>'] : ['<svg>one</svg>']);
    const files = partsZipFiles(score, { musicxml: true, midi: true, svg: true, full: true }, pages);
    expect(Object.keys(files).sort()).toEqual(
      [
        'Trio No. 2 - Full score.musicxml',
        'Trio No. 2 - Full score.mid',
        'Trio No. 2 - Full score.svg',
        'Trio No. 2 - Violin.musicxml',
        'Trio No. 2 - Violin.mid',
        'Trio No. 2 - Violin.svg',
        'Trio No. 2 - Violin 2.musicxml',
        'Trio No. 2 - Violin 2.mid',
        'Trio No. 2 - Violin 2.svg',
        'Trio No. 2 - Piano.musicxml',
        'Trio No. 2 - Piano.mid',
        'Trio No. 2 - Piano - page 1.svg',
        'Trio No. 2 - Piano - page 2.svg',
      ].sort(),
    );
    // Round trip through the zip.
    const unzipped = unzipSync(zipFiles(files));
    expect(Object.keys(unzipped)).toHaveLength(13);
    const piano = fromMusicXml(strFromU8(unzipped['Trio No. 2 - Piano.musicxml'])).score;
    expect(piano.parts).toHaveLength(2);
    expect(fromMusicXml(strFromU8(unzipped['Trio No. 2 - Full score.musicxml'])).score.parts).toHaveLength(4);
    expect(strFromU8(unzipped['Trio No. 2 - Violin 2.mid'].slice(0, 4))).toBe('MThd');
    expect(strFromU8(unzipped['Trio No. 2 - Piano - page 2.svg'])).toBe('<svg>2</svg>');
  });

  it('leaves out what is not wanted', () => {
    const files = partsZipFiles(score, { musicxml: false, midi: true, svg: false, full: false }, () => []);
    expect(Object.keys(files)).toEqual(['Trio No. 2 - Violin.mid', 'Trio No. 2 - Violin 2.mid', 'Trio No. 2 - Piano.mid']);
  });

  it('gives a part score its own layout breaks', () => {
    const violin = score.parts[0].id;
    const withBreak = setLayoutBreak(score, violin, 1, "system")!;
    const part = partScore(withBreak, [violin]);
    expect(part.parts.map((p) => p.id)).toEqual([violin]);
    expect(part.layouts?.score?.breaks?.[1]).toBe('system');
  });

  it('writes compressed MusicXML that opens again', async () => {
    const xml = '<?xml version="1.0"?><score-partwise/>';
    const mxl = toMxl(xml);
    expect(await unpackMxl(mxl)).toBe(xml);
    expect(Object.keys(unzipSync(mxl))[0]).toBe('mimetype');
  });
});

// --- MP3 -----------------------------------------------------------------------------------------------

describe('MP3 encoding', () => {
  it('converts samples to 16-bit and feeds the encoder in frames', () => {
    expect(Array.from(toInt16(new Float32Array([0, 1, -1, 2, NaN])))).toEqual([0, 32767, -32768, 32767, 0]);
    const calls: { left: number; right?: number }[] = [];
    let made: number[] = [];
    class Fake {
      constructor(channels: number, rate: number, kbps: number) {
        made = [channels, rate, kbps];
      }
      encodeBuffer(left: Int16Array, right?: Int16Array) {
        calls.push({ left: left.length, right: right?.length });
        return new Uint8Array([1, 2]);
      }
      flush() {
        return new Int8Array([3]);
      }
    }
    const n = 1152 * 25;
    const out = encodeMp3([new Float32Array(n), new Float32Array(n)], 44100, 192, Fake as unknown as Mp3EncoderCtor);
    expect(made).toEqual([2, 44100, 192]);
    expect(calls.map((c) => c.left)).toEqual([11520, 11520, 5760]);
    expect(calls.every((c) => c.right === c.left)).toBe(true);
    expect(Array.from(out)).toEqual([1, 2, 1, 2, 1, 2, 3]);
  });

  it('reports progress after each block', () => {
    class Fake {
      encodeBuffer() {
        return new Uint8Array(0);
      }
      flush() {
        return new Uint8Array(0);
      }
    }
    const seen: number[] = [];
    encodeMp3([new Float32Array(1152 * 25)], 44100, 128, Fake as unknown as Mp3EncoderCtor, (f) => seen.push(f));
    expect(seen).toEqual([0.4, 0.8, 1]);
  });

  it('encodes on this thread with lamejs where there are no workers', async () => {
    expect(typeof Worker).toBe('undefined');
    const n = 44100;
    const tone = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / 44100));
    const seen: number[] = [];
    const out = await encodeMp3InWorker([tone, tone.slice()], 44100, 128, (f) => seen.push(f)).result;
    // An MP3 frame header (sync bits), and about a second of 128 kbit/s audio.
    expect(out[0]).toBe(0xff);
    expect(out[1] & 0xe0).toBe(0xe0);
    expect(out.length).toBeGreaterThan(10000);
    expect(seen.at(-1)).toBe(1);
  });

  it('can be cancelled', async () => {
    const job = encodeMp3InWorker([new Float32Array(1152)], 44100, 128);
    job.cancel();
    await expect(job.result).rejects.toBeInstanceOf(Mp3Cancelled);
  });
});

describe('passage cropping between systems', () => {
  it('stops halfway to the next system on the same page', () => {
    const measures: CropMeasure[] = [
      { partId: 'a', measureIdx: 0, systemIdx: 0, x: 0, w: 100, topLineY: 100, bottomLineY: 140 },
      { partId: 'a', measureIdx: 1, systemIdx: 1, x: 0, w: 100, topLineY: 180, bottomLineY: 220 },
    ];
    const layout = { measures, systems: [{ idx: 0, page: 0 }, { idx: 1, page: 0 }], events: [] };
    const [first] = passageRects(layout, { fromBar: 0, toBar: 0, partIds: ['a'] });
    expect(first.y + first.h).toBe(160);
    const [second] = passageRects(layout, { fromBar: 1, toBar: 1, partIds: ['a'] });
    expect(second.y).toBe(160);
    expect(second.y + second.h).toBe(220 + CROP_EDGE_BELOW);
  });
});
