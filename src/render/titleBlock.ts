/**
 * Page 1's title block and the copyright line at its foot: where each line goes and how much room
 * they take from the music. The title, composer and part name keep the places (and the room) they
 * have always had; the other lines (src/model/titlePage.ts) add room only when filled in.
 *
 *            dedication
 *              Title
 *             subtitle
 *   part name          composer
 *   words              arranger
 */
import type { PageGeometry } from '../model/pages';
import { balanceLines, titleDetails, wrapLines, type TitleDetail, type TitleFields } from '../model/titlePage';
import { houseFonts } from './house';

type Anchor = 'start' | 'middle' | 'end';

/** One line of text on page 1. */
export interface TitleText {
  text: string;
  x: number;
  y: number;
  size: number;
  anchor: Anchor;
  italic?: boolean;
}

/** Where a detail is drawn, for the box laid over it on screen (page 1 coordinates). */
export interface DetailBox {
  x: number;
  y: number;
  w: number;
  h: number;
  size: number;
  /** Distance between its lines. */
  lead: number;
  anchor: Anchor;
}

/** Page 1's title block, for the boxes laid over it on screen. */
export interface PageHeader {
  x: number;
  w: number;
  titleY: number;
  titleSize: number;
  composerY: number;
  composerSize: number;
  details: Partial<Record<TitleDetail, DetailBox>>;
}

export interface TitleBlock extends PageHeader {
  /** Room the block takes at the top of page 1. */
  headerH: number;
  /** Room the copyright lines take from the music at the foot of page 1: none for one line, which fits in the margin. */
  footH: number;
  texts: TitleText[];
}

/** Type sizes in millimetres, and the distance between lines of one text. */
const DEDICATION_MM = 3.7;
const SUBTITLE_MM = 4.9;
const COPYRIGHT_MM = 3;
const LEAD = 1.22;
/** The foot of the page: clear of the edge (printers can't reach it) and of the music. */
const EDGE_MM = 6.5;
const FOOT_GAP_MM = 2.5;

let pen: CanvasRenderingContext2D | null | undefined;

/** The width of a line in the title font, in the units of `size`. */
function widthOf(text: string, size: number, italic: boolean): number {
  if (pen === undefined) pen = document.createElement('canvas').getContext('2d');
  // No canvas (tests): go by an average letter.
  if (!pen) return text.length * size * 0.45;
  pen.font = `${italic ? 'italic ' : ''}100px ${houseFonts().title}`;
  // A little over, so a line that only just fits on screen still fits in another program's rendering of the font.
  return (pen.measureText(text).width / 100) * size * 1.02;
}

/** Lay out page 1's title block for the score, or for a part (`partName`). */
export function titleBlock(g: PageGeometry, score: TitleFields, partName?: string): TitleBlock {
  const mmU = (mm: number) => mm / g.mm;
  const left = g.margin;
  const right = g.width - g.margin;
  const w = right - left;
  const centre = g.width / 2;
  const titleSize = mmU(7.5);
  const composerSize = mmU(4);
  const d = titleDetails(score);
  const details: PageHeader['details'] = {};
  const extra: TitleText[] = [];

  /** Put a detail's lines on the page from the first baseline down. Returns the last baseline. */
  const put = (field: TitleDetail, lines: string[], y: number, size: number, anchor: Anchor, room: number, italic = false): number => {
    const lead = size * LEAD;
    const x = anchor === 'start' ? left : anchor === 'end' ? right : centre;
    lines.forEach((text, i) => {
      if (text) extra.push({ text, x, y: y + i * lead, size, anchor, ...(italic ? { italic } : {}) });
    });
    details[field] = {
      x: anchor === 'start' ? left : anchor === 'end' ? right - room : centre - room / 2,
      y: y - size * 0.95,
      w: room,
      h: (lines.length - 1) * lead + size * 1.35,
      size,
      lead,
      anchor,
    };
    return y + (lines.length - 1) * lead;
  };
  const fit = (text: string, size: number, room: number) => wrapLines(text, room, (s) => widthOf(s, size, false));
  const balance = (text: string, size: number, room: number, italic = false) => balanceLines(text, room, (s) => widthOf(s, size, italic));

  // Above the title.
  let top = g.margin;
  if (d.dedication) {
    const size = mmU(DEDICATION_MM);
    top = put('dedication', balance(d.dedication, size, w * 0.8, true), top + size * 0.8, size, 'middle', w * 0.8, true) + size * 0.8;
  }
  // The block keeps its room when empty, so the title can be typed in on screen.
  const titleY = top + titleSize * 0.8;
  let under = titleY + titleSize * 0.45;
  if (d.subtitle) {
    const size = mmU(SUBTITLE_MM);
    under = put('subtitle', balance(d.subtitle, size, w * 0.86), titleY + titleSize * 0.3 + size, size, 'middle', w * 0.86) + size * 0.45;
  }

  // Under the title: the part name and the words at the left, the composer and arranger at the right.
  const composerY = under + composerSize;
  const second = composerY + composerSize * 1.3;
  const half = w * 0.48;
  let last = composerY;
  if (d.lyricist) {
    // One row down when the first is taken: by the part's name, or by a composer line that reaches past the middle.
    const taken = !!partName || widthOf(score.composer, composerSize, false) > half;
    last = put('lyricist', fit(d.lyricist, composerSize, half), taken ? second : composerY, composerSize, 'start', half);
  }
  // Always under the composer, whose place on screen stays there to type in.
  if (d.arranger) last = Math.max(last, put('arranger', fit(d.arranger, composerSize, half), second, composerSize, 'end', half));
  const headerH = last + composerSize * 0.6 + mmU(3) - g.margin;

  // The foot of the page: in the bottom margin, growing up into the music's room when it has to.
  let footH = 0;
  if (d.copyright) {
    const size = mmU(COPYRIGHT_MM);
    const lines = fit(d.copyright, size, w);
    const tall = lines.length * size * LEAD;
    footH = Math.max(0, tall + mmU(EDGE_MM + FOOT_GAP_MM) - g.margin);
    put('copyright', lines, g.height - mmU(EDGE_MM) - tall + size, size, 'middle', w);
  }

  const texts: TitleText[] = [];
  if (score.title) texts.push({ text: score.title, x: centre, y: titleY, size: titleSize, anchor: 'middle' });
  if (score.composer) texts.push({ text: score.composer, x: right, y: composerY, size: composerSize, anchor: 'end' });
  if (partName) texts.push({ text: partName, x: left, y: composerY, size: composerSize, anchor: 'start' });
  return { x: left, w, titleY, titleSize, composerY, composerSize, details, headerH, footH, texts: [...texts, ...extra] };
}
