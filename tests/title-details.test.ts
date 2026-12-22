import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportName } from '../src/io/exportNames';
import { fromAbc } from '../src/io/abc';
import { fromMidi, parseSmf, toMidi } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { readScoreLink, scoreLink } from '../src/io/shareLink';
import { recognise } from '../src/io/pdf/recognise';
import type { PdfPage } from '../src/io/pdf/types';
import { parseXml } from '../src/io/xml';
import { exampleScore } from '../src/model/example';
import { findText, replaceText } from '../src/model/findReplace';
import { addMovement } from '../src/model/movements';
import { pageGeometry } from '../src/model/pages';
import { checkSharing, newScore, validate } from '../src/model/score';
import { balanceLines, hasTitleDetails, oneLine, signOffer, titleDetails, typedSign, withTitles, wrapLines } from '../src/model/titlePage';
import type { Score } from '../src/model/types';
import { diffScores } from '../src/model/versions';
import { engrave, engravePrint, type Layout } from '../src/render/engrave';
import { titleBlock } from '../src/render/titleBlock';
import { setMeta, setTitlePage, undo } from '../src/state/commands';
import { store } from '../src/state/store';

const FULL = {
  subtitle: 'for string quartet',
  lyricist: 'Words by Emily Dickinson',
  arranger: 'arr. Clara Jones',
  dedication: 'for my teacher',
  copyright: '© 2026 Clara Jones',
};
const filled = (score: Score = newScore({ title: 'Evening', composer: 'A. Smith', bars: 12 })): Score => ({ ...score, ...FULL });

beforeAll(() => {
  checkSharing(true);
  // jsdom has no canvas: text is measured as best it can. Keep its warnings out of the output.
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(() => checkSharing(false));

describe('the title-page lines of a score', () => {
  it('leaves an empty line out of the score and shares the music', () => {
    const plain = newScore({ title: 'Evening', bars: 2 });
    const one = withTitles(plain, { subtitle: 'for flute' });
    expect(one.subtitle).toBe('for flute');
    expect(one.parts).toBe(plain.parts);
    expect(plain).not.toHaveProperty('subtitle');
    expect(withTitles(one, { subtitle: '' })).toEqual(plain);
    expect(validate(filled())).toEqual([]);
  });

  it('counts blank lines as empty', () => {
    expect(hasTitleDetails({ title: 'x', composer: 'y' })).toBe(false);
    expect(hasTitleDetails({ title: 'x', composer: 'y', arranger: '  ' })).toBe(false);
    expect(titleDetails({ title: '', composer: '', arranger: ' arr. me ', subtitle: ' ' })).toEqual({ arranger: 'arr. me' });
  });

  it('keeps line breaks in the copyright line only', () => {
    expect(oneLine('subtitle', 'for\r\nflute')).toBe('for flute');
    expect(oneLine('copyright', '© 2026 A\r\nAll rights reserved')).toBe('© 2026 A\nAll rights reserved');
  });

  it('offers the © sign: (c) as it is typed, and a button', () => {
    expect(typedSign('(c)', 3)).toEqual({ text: '©', caret: 1 });
    expect(typedSign('Music (C) 2026', 9)).toEqual({ text: 'Music © 2026', caret: 7 });
    expect(typedSign('(c) 2026', 8)).toBeNull();
    expect(signOffer('', 2026)).toEqual({ label: 'Add © 2026', text: '© 2026 ' });
    expect(signOffer('2025 A. Smith', 2026)).toEqual({ label: 'Add ©', text: '© 2025 A. Smith' });
    expect(signOffer('© 2025', 2026)).toBeNull();
  });

  it('breaks long lines at spaces', () => {
    const measure = (s: string) => s.length;
    expect(wrapLines('one two three', 7, measure)).toEqual(['one two', 'three']);
    expect(wrapLines('one\ntwo', 7, measure)).toEqual(['one', 'two']);
    expect(wrapLines('unbreakable', 4, measure)).toEqual(['unbreakable']);
    expect(balanceLines('aa bb cc dd ee ff gg', 17, measure)).toEqual(['aa bb cc dd', 'ee ff gg']);
    expect(balanceLines('aa bb', 17, measure)).toEqual(['aa bb']);
  });
});

describe('editing', () => {
  beforeEach(() => store.set({ score: newScore({ title: 'Evening', bars: 2 }), past: [], future: [], coalesce: null }));

  it('undoes typing in one line as one step, as for the title', () => {
    for (const text of ['f', 'fo', 'for']) setMeta({ subtitle: text });
    setMeta({ arranger: 'a' });
    expect(store.get().past).toHaveLength(2);
    undo();
    expect(store.get().score.subtitle).toBe('for');
    expect(store.get().score).not.toHaveProperty('arranger');
    undo();
    expect(store.get().score).not.toHaveProperty('subtitle');
  });

  it('saves the dialog as one step each time', () => {
    setTitlePage(FULL);
    setTitlePage({ ...FULL, subtitle: 'for two' });
    expect(store.get().past).toHaveLength(2);
    undo();
    expect(titleDetails(store.get().score)).toEqual(FULL);
    undo();
    expect(hasTitleDetails(store.get().score)).toBe(false);
  });
});

describe('page 1', () => {
  const page = { size: 'a4', staff: 'medium' } as const;
  const g = pageGeometry('a4', 'medium');
  const draw = (score: Score, opts: object = {}, host = document.createElement('div')): { host: HTMLElement; layout: Layout; texts: Element[] } => {
    const layout = engrave(host, score, { visible: score.parts.map((p) => p.id), width: 0, zoom: 1, page, ...opts });
    return { host, layout, texts: Array.from(host.querySelectorAll('svg.page:first-child > text')) };
  };
  const y = (texts: Element[], text: string) => Number(texts.find((t) => t.textContent === text)?.getAttribute('y') ?? NaN);

  it('lays out a score without them just as before', () => {
    const mmU = (mm: number) => mm / g.mm;
    const block = titleBlock(g, newScore({ title: 'Evening', composer: 'A. Smith' }), 'Violin');
    const titleY = g.margin + mmU(7.5) * 0.8;
    const composerY = titleY + mmU(7.5) * 0.45 + mmU(4);
    expect(block).toMatchObject({ titleY, composerY, headerH: composerY + mmU(4) * 0.6 + mmU(3) - g.margin, footH: 0, details: {} });
    expect(block.texts.map((t) => [t.text, t.x, t.y, t.anchor])).toEqual([
      ['Evening', g.width / 2, titleY, 'middle'],
      ['A. Smith', g.width - g.margin, composerY, 'end'],
      ['Violin', g.margin, composerY, 'start'],
    ]);
  });

  it('draws each line in its place', () => {
    const { texts, layout } = draw(filled());
    expect(y(texts, FULL.dedication)).toBeLessThan(y(texts, 'Evening'));
    expect(y(texts, FULL.subtitle)).toBeGreaterThan(y(texts, 'Evening'));
    expect(y(texts, 'A. Smith')).toBeGreaterThan(y(texts, FULL.subtitle));
    expect(y(texts, FULL.lyricist)).toBe(y(texts, 'A. Smith'));
    expect(y(texts, FULL.arranger)).toBeGreaterThan(y(texts, 'A. Smith'));
    expect(y(texts, FULL.copyright)).toBeGreaterThan(g.height - g.margin);
    expect(y(texts, FULL.copyright)).toBeLessThan(g.height);
    const anchor = (text: string) => texts.find((t) => t.textContent === text)?.getAttribute('text-anchor');
    expect([FULL.dedication, FULL.subtitle, FULL.lyricist, FULL.arranger, FULL.copyright].map(anchor)).toEqual(['middle', 'middle', 'start', 'end', 'middle']);
    // The music starts under the block, and there is a box over each line to type in.
    expect(layout.systems[0].top).toBeGreaterThan(y(texts, FULL.arranger));
    expect(Object.keys(layout.header?.details ?? {}).sort()).toEqual(Object.keys(FULL).sort());
  });

  it('grows only by what is filled in, and one copyright line takes nothing from the music', () => {
    const plain = newScore({ title: 'Evening', composer: 'A. Smith' });
    const height = (patch: Partial<Score>) => titleBlock(g, { ...plain, ...patch }).headerH;
    expect(height({ lyricist: 'Words' })).toBe(height({}));
    for (const k of ['subtitle', 'arranger', 'dedication'] as const) expect(height({ [k]: 'x' })).toBeGreaterThan(height({}));
    expect(titleBlock(g, { ...plain, copyright: '© 2026' })).toMatchObject({ headerH: height({}), footH: 0 });
    expect(titleBlock(g, { ...plain, copyright: '© 2026\nAll rights reserved\nNo copying' }).footH).toBeGreaterThan(0);
  });

  it('keeps the music clear of a long subtitle and of several copyright lines', () => {
    const long = { subtitle: 'being a set of variations '.repeat(8), copyright: '© 2026 A\nAll rights reserved\nPrinted in Leeds\nNot for sale' };
    const { layout, texts } = draw({ ...newScore({ title: 'Evening', bars: 200 }), ...long });
    const subtitle = texts.filter((t) => t.textContent?.includes('variations'));
    expect(subtitle.length).toBeGreaterThan(1);
    expect(layout.systems[0].top).toBeGreaterThan(Math.max(...subtitle.map((t) => Number(t.getAttribute('y')))));
    const first = layout.systems.filter((s) => s.page === 0);
    expect(y(texts, '© 2026 A') - 17).toBeGreaterThan(first.at(-1)!.bottom);
    expect(y(texts, 'Not for sale')).toBeLessThan(g.height);
  });

  it('shows them in a part, with the words under the part name', () => {
    const { texts } = draw(filled(), { partName: 'Violin' });
    expect(y(texts, 'Violin')).toBe(y(texts, 'A. Smith'));
    expect(y(texts, FULL.lyricist)).toBe(y(texts, FULL.arranger));
    expect(y(texts, FULL.lyricist)).toBeGreaterThan(y(texts, 'Violin'));
  });

  it('puts the words a row down when the composer line reaches past the middle', () => {
    const block = titleBlock(g, filled(newScore({ composer: 'Traditional melody from the Isle of Skye, collected by Frances Tolmie in 1870' })));
    const row = (text: string) => block.texts.find((t) => t.text === text)?.y;
    expect(row(FULL.lyricist)).toBe(row(FULL.arranger));
  });

  it('prints them, and draws a kept page again when one changes', () => {
    const host = document.createElement('div');
    const whole = filled();
    engravePrint(host, whole, [{ visible: whole.parts.map((p) => p.id), page }]);
    expect(host.textContent).toContain(FULL.copyright);
    const live = document.createElement('div');
    const score = newScore({ title: 'Evening', bars: 40 });
    draw(score, { incremental: true }, live);
    const { texts } = draw({ ...score, subtitle: 'new' }, { incremental: true }, live);
    expect(texts.map((t) => t.textContent)).toContain('new');
    expect(draw(score, { incremental: true }, live).texts.map((t) => t.textContent)).not.toContain('new');
  });
});

describe('find and replace', () => {
  it('finds them with the titles, top of the page to the bottom', () => {
    const score = { ...filled(), subtitle: 'for Clara', dedication: 'to Clara' };
    const found = findText(score, 'clara', { kinds: ['titles'] });
    expect(found.map((m) => m.field)).toEqual(['dedication', 'subtitle', 'arranger', 'copyright']);
    expect(findText(score, 'clara', { kinds: ['lyrics', 'text'] })).toEqual([]);
    const res = replaceText(score, found, 'Anna');
    expect(res.replaced).toBe(4);
    expect(titleDetails(res.score)).toMatchObject({ dedication: 'to Anna', subtitle: 'for Anna', arranger: 'arr. Anna Jones', copyright: '© 2026 Anna Jones' });
    expect(score.subtitle).toBe('for Clara');
  });

  it('leaves out a line with nothing left, and keeps the line breaks of a copyright notice', () => {
    const score = { ...filled(), copyright: '© 2026 A\nAll rights reserved' };
    expect(replaceText(score, findText(score, FULL.subtitle), '').score).not.toHaveProperty('subtitle');
    expect(replaceText(score, findText(score, '2026'), '2027').score.copyright).toBe('© 2027 A\nAll rights reserved');
  });
});

describe('MusicXML', () => {
  it('writes nothing new for a score without them', () => {
    const xml = toMusicXml(exampleScore());
    expect(xml).not.toMatch(/<credit|<defaults|<rights|lyricist|arranger/);
  });

  it('writes names, rights and credits, and reads them back', () => {
    const score = { ...filled(), copyright: '© 2026 Clara Jones & Co\nAll rights reserved' };
    const xml = toMusicXml(score);
    expect(xml).toContain('<creator type="lyricist">Words by Emily Dickinson</creator>');
    expect(xml).toContain('<creator type="arranger">arr. Clara Jones</creator>');
    expect(xml).toContain('<rights>© 2026 Clara Jones &amp; Co\nAll rights reserved</rights>');
    expect(xml).toContain('<credit-type>subtitle</credit-type>');
    // In the order the format asks for.
    expect(['<identification>', '<rights>', '<encoding>', '<defaults>', '<credit ', '<part-list>'].map((t) => xml.indexOf(t))).toEqual(
      ['<identification>', '<rights>', '<encoding>', '<defaults>', '<credit ', '<part-list>'].map((t) => xml.indexOf(t)).sort((a, b) => a - b),
    );
    const back = fromMusicXml(xml).score;
    expect({ ...titleDetails(back), title: back.title, composer: back.composer }).toEqual({ ...titleDetails(score), title: 'Evening', composer: 'A. Smith' });
    // Without a title to go by, the lines are still told apart.
    expect(titleDetails(fromMusicXml(toMusicXml({ ...score, title: '', composer: '' })).score)).toEqual(titleDetails(score));
    expect(fromMusicXml(toMusicXml({ ...score, title: '' })).score.title).toBe('');
  });

  const file = (head: string) =>
    `<score-partwise version="3.1">${head}<part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes><note><rest/><duration>4</duration></note></measure></part></score-partwise>`;

  it('takes a name as it is printed when a credit shows it, else as the file has it', () => {
    const head =
      '<work><work-title>Song</work-title></work><identification><creator type="composer">A</creator><creator type="poet">Emily Dickinson</creator><creator type="arranger">Clara Jones</creator><rights>© 2020 X</rights><rights>Used by permission</rights></identification>' +
      '<credit page="1"><credit-words default-y="1500">arr. Clara Jones</credit-words></credit>';
    expect(titleDetails(fromMusicXml(file(head)).score)).toEqual({ lyricist: 'Emily Dickinson', arranger: 'arr. Clara Jones', copyright: '© 2020 X\nUsed by permission' });
  });

  it('goes by position where credits have no type', () => {
    const credit = (text: string, at: number, justify = 'center', page = 1) => `<credit page="${page}"><credit-words default-x="600" default-y="${at}" justify="${justify}">${text}</credit-words></credit>`;
    const head =
      '<work><work-title>Song</work-title></work><identification><creator type="composer">A. Smith</creator><rights>© 2020 X</rights></identification><defaults><page-layout><page-height>1700</page-height></page-layout></defaults>' +
      credit('To my friends', 1650) + credit('Song', 1600) + credit('from the opera', 1540) + credit('Flute', 1520, 'left') + credit('A. Smith', 1500, 'right') + credit('© 2020 X', 60) + credit('Page 2 head', 1600, 'center', 2);
    expect(titleDetails(fromMusicXml(file(head)).score)).toEqual({ subtitle: 'from the opera', dedication: 'To my friends', copyright: '© 2020 X' });
  });

  it('prints both names of a piece with a work and a movement title', () => {
    const { score } = fromMusicXml(file('<work><work-title>Winterreise</work-title></work><movement-title>Gute Nacht</movement-title>'));
    expect([score.title, score.subtitle]).toEqual(['Winterreise', 'Gute Nacht']);
    expect(fromMusicXml(file('<movement-title>Gute Nacht</movement-title>')).score).not.toHaveProperty('subtitle');
  });

  it('leaves movement titles to the movements', () => {
    const made = addMovement(newScore({ title: 'Suite', bars: 4 }), 2, 'Minuet');
    expect(made).toBeTruthy();
    const score = { ...made!.score, bars: made!.score.bars.map((b, i) => (i === 0 ? { ...b, movement: { title: 'Prelude' } } : b)) } as Score;
    const back = fromMusicXml(toMusicXml(score)).score;
    expect(back).not.toHaveProperty('subtitle');
    expect(back.bars.map((b) => b.movement?.title).filter(Boolean)).toEqual(['Prelude', 'Minuet']);
    expect(fromMusicXml(toMusicXml({ ...score, subtitle: 'in D' })).score.subtitle).toBe('in D');
  });

  it('reads the same in a worker, which has no DOMParser', () => {
    const xml = toMusicXml(filled());
    expect(titleDetails(fromMusicXml(xml, parseXml).score)).toEqual(FULL);
  });
});

describe('other files', () => {
  it('reads a second title, credits and copyright from ABC', () => {
    const { score } = fromAbc('%%abc-copyright © 2020 X\nX:1\nT:The Plough\nT:a reel\nC:Trad.\nC:arr. Clara Jones\nC:Words by E. D.\nK:C\nCDEF|\nT:Part two\nCDEF|');
    expect([score.title, score.composer]).toEqual(['The Plough', 'Trad.']);
    expect(titleDetails(score)).toEqual({ subtitle: 'a reel', arranger: 'arr. Clara Jones', lyricist: 'Words by E. D.', copyright: '© 2020 X' });
  });

  it('writes the copyright notice first in a MIDI file and reads it back', () => {
    const plain = exampleScore();
    const bytes = toMidi({ ...plain, ...FULL });
    const metas = parseSmf(bytes).tracks[0].flatMap((e) => (e.kind === 'meta' && e.type < 4 ? [[e.type, new TextDecoder().decode(e.data)]] : []));
    expect(metas[0]).toEqual([2, FULL.copyright]);
    expect(metas).toContainEqual([1, FULL.lyricist]);
    expect(fromMidi(bytes).score.copyright).toBe(FULL.copyright);
    expect(fromMidi(toMidi(plain)).score).not.toHaveProperty('copyright');
  });

  it('keeps them in a share link, and says in Versions what changed', () => {
    const score = filled();
    expect(readScoreLink(scoreLink(score, 'https://example.org/').url)).toEqual(score);
    expect(diffScores(score, { ...score, subtitle: 'x' }).notes).toEqual(['Subtitle changed.']);
    expect(exportName(score.title, [], 'pdf')).toContain('Evening');
  });

  /** Page 1 as Cadenza prints it: staves `sp` a space, the first set in by `indent`, and lines of text around them. */
  function printed(sp: number, indent: number, left: string[]): PdfPage {
    const lines: PdfPage['lines'] = [];
    for (const [y, x] of [[200, 42.5 + indent], [400, 42.5]] as const) {
      for (let k = 0; k < 5; k++) lines.push({ x1: x, x2: 552.8, y1: y + k * sp, y2: y + k * sp, width: 0.5 });
      for (const bar of [x, 300, 552.8]) lines.push({ x1: bar, x2: bar, y1: y, y2: y + 4 * sp, width: 0.5 });
    }
    const glyphs: PdfPage['glyphs'] = [];
    const write = (text: string, align: 0 | 0.5 | 1, x: number, y: number, size: number, font = 'EBGaramond') =>
      [...text].forEach((c, i) => glyphs.push({ x: x - text.length * size * 0.4 * align + i * size * 0.4, y, size, font, name: null, unicode: c, width: size * 0.4 }));
    write(FULL.dedication, 0.5, 297.6, 50, 10.5, 'EBGaramond-Italic');
    write('Evening', 0.5, 297.6, 75, 21);
    write('for string quartet, in four', 0.5, 297.6, 96, 13.9);
    write('short movements', 0.5, 297.6, 113, 13.9);
    left.forEach((text, i) => write(text, 0, 42.5, 131 + i * 14.7, 11.3));
    write('A. Smith', 1, 552.8, 131, 11.3);
    write(FULL.arranger, 1, 552.8, 145.7, 11.3);
    write(FULL.copyright, 0.5, 297.6, 800, 8.5);
    return { width: 595, height: 842, glyphs, lines, shapes: [] };
  }

  it.each([
    ['a score whose first system is set in', 4, 34, [FULL.lyricist]],
    ['a part, with larger staves and its name above the lyricist', 6.3, 0, ['Cello', FULL.lyricist]],
  ])('reads them off the page of a PDF: %s', (_, sp, indent, left) => {
    const { musicXml } = recognise([printed(sp, indent, left)]);
    const { score } = fromMusicXml(musicXml, parseXml);
    expect(score.title).toBe('Evening');
    expect(score.composer).toBe('A. Smith');
    expect(titleDetails(score)).toEqual({ ...FULL, subtitle: 'for string quartet, in four short movements' });
  });
});
