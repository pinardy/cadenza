/**
 * Theory tools on the page: figured bass and Roman numerals under the staff, and note names on
 * (or beside) the noteheads. Called from text.ts (lines under the staff) and engrave.ts.
 */
import type { RenderContext, StaveNote } from 'vexflow/bravura';
import { parseFigures, parseRoman, slashed, type Figure, type FigureSign, type RomanParts } from '../model/theory';
import type { NoteEvent, Part } from '../model/types';
import { voicesOf } from '../model/voices';

/** Font sizes in points, as VexFlow takes them. */
const FIG_PT = 10.5;
const ROMAN_PT = 13;
const ROMAN_SMALL_PT = 8.5;
/** Distance between stacked figures, and from the last figure to the numeral line. */
export const FIG_ROW = 11;
export const ROMAN_HEIGHT = 18;
/** Columns of figures over one bass note (4-3) stand this far apart. */
const COLUMN_STEP = 15;

/** Bravura chord-symbol signs: the same ones chord symbols use. */
const SIGN_GLYPHS: Partial<Record<FigureSign, string>> = {
  flat: '\uED60',
  natural: '\uED61',
  sharp: '\uED62',
  'double-sharp': '\uED63',
  'flat-flat': '\uED64',
};

// --- Room ----------------------------------------------------------------------------------------

/** How many rows of figures, and whether Roman numerals, a staff has on bars first to last. */
export function theoryNeeds(part: Part, first: number, last: number): { rows: number; roman: boolean } {
  let rows = 0;
  let roman = false;
  for (let m = first; m <= last; m++) {
    const measure = part.measures[m];
    if (!measure) continue;
    for (const { events } of voicesOf(measure)) {
      for (const ev of events) {
        if (ev.figuredBass && ev.pitches.length) rows = Math.max(rows, ...parseFigures(ev.figuredBass).map((c) => c.length));
        roman ||= !!ev.roman;
      }
    }
  }
  return { rows, roman };
}

/** Height the figures and numerals take under their first line. */
export function theoryHeight(rows: number, roman: boolean): number {
  return rows * FIG_ROW + (roman ? ROMAN_HEIGHT : 0);
}

// --- Figured bass --------------------------------------------------------------------------------

function drawSign(ctx: RenderContext, sign: FigureSign, x: number, y: number, pt: number): number {
  const glyph = SIGN_GLYPHS[sign];
  if (glyph) {
    ctx.setFont('Bravura', pt * 1.15);
    ctx.fillText(glyph, x, y);
    return x + ctx.measureText(glyph).width + 0.5;
  }
  if (sign === 'plus') {
    ctx.setFont('Academico', pt);
    ctx.fillText('+', x, y);
    return x + ctx.measureText('+').width;
  }
  return x;
}

function drawFigure(ctx: RenderContext, f: Figure, x: number, y: number): void {
  let at = x;
  if (f.prefix) at = drawSign(ctx, f.prefix, at, y, FIG_PT);
  if (f.number) {
    ctx.setFont('Academico', FIG_PT);
    const w = ctx.measureText(f.number).width;
    ctx.fillText(f.number, at, y);
    // A raised figure: a stroke through the number.
    if (slashed(f)) {
      const back = f.suffix === 'back-slash';
      ctx.beginPath();
      ctx.moveTo(at - 1, back ? y - 9 : y + 1);
      ctx.lineTo(at + w + 1, back ? y + 1 : y - 9);
      ctx.setLineWidth(1.1);
      ctx.stroke();
    }
    at += w;
  }
  if (f.suffix && !slashed(f)) drawSign(ctx, f.suffix, at + 0.5, y, FIG_PT);
}

/** Draw a note's figures: stacks left to right, each read top to bottom from `y`. */
export function drawFigures(ctx: RenderContext, text: string, x: number, y: number): void {
  const columns = parseFigures(text);
  ctx.save();
  columns.forEach((col, ci) => {
    col.forEach((f, ri) => drawFigure(ctx, f, x + ci * COLUMN_STEP, y + ri * FIG_ROW));
  });
  ctx.restore();
}

// --- Roman numerals ------------------------------------------------------------------------------

const QUALITY_GLYPHS: Record<string, string> = { '°': '\uE870', ø: '\uE871' };

/** Draw one numeral (and what it is borrowed from) from x on baseline y. Returns the new x. */
function drawNumeral(ctx: RenderContext, r: RomanParts, x: number, y: number): number {
  let at = x;
  if (r.accidental) at = drawSign(ctx, r.accidental === '♭' ? 'flat' : 'sharp', at, y, ROMAN_PT * 0.9);
  ctx.setFont('Academico', ROMAN_PT);
  ctx.fillText(r.numeral, at, y);
  at += ctx.measureText(r.numeral).width + 0.5;
  // Quality and figures sit raised and smaller; two or three figures stack (6 over 5).
  let sup = at;
  for (const ch of r.quality) {
    const glyph = QUALITY_GLYPHS[ch];
    if (glyph) {
      ctx.setFont('Bravura', ROMAN_SMALL_PT * 0.9);
      ctx.fillText(glyph, sup, y - 5);
      sup += ctx.measureText(glyph).width + 0.5;
    } else {
      ctx.setFont('Academico', ROMAN_SMALL_PT);
      ctx.fillText(ch, sup, y - 6);
      sup += ctx.measureText(ch).width;
    }
  }
  ctx.setFont('Academico', ROMAN_SMALL_PT);
  if (r.figures.length === 1) {
    ctx.fillText(r.figures[0], sup, y - 6);
    sup += ctx.measureText(r.figures[0]).width;
  } else if (r.figures.length > 1) {
    let widest = 0;
    r.figures.forEach((f, i) => {
      ctx.fillText(f, sup, y - 7 + i * 8);
      widest = Math.max(widest, ctx.measureText(f).width);
    });
    sup += widest;
  }
  at = Math.max(at, sup + 0.5);
  if (r.of) {
    ctx.setFont('Academico', ROMAN_PT);
    ctx.fillText('/', at, y);
    at += ctx.measureText('/').width;
    at = drawNumeral(ctx, r.of, at, y);
  }
  return at;
}

/** Draw a Roman numeral from x on baseline y, set with raised and stacked figures; other text as typed. */
export function drawRoman(ctx: RenderContext, text: string, x: number, y: number): void {
  ctx.save();
  const r = parseRoman(text);
  if (r) drawNumeral(ctx, r, x, y);
  else {
    ctx.setFont('Academico', ROMAN_PT);
    ctx.fillText(text, x, y);
  }
  ctx.restore();
}

// --- Note names on the notes ---------------------------------------------------------------------

const ACC: Record<string, string> = { '#': '♯', b: '♭', '##': '𝄪', bb: '𝄫', n: '' };

/**
 * Letter names on a note's heads, for beginners: in a round head of their own (white letters on a
 * filled note, ink on a half or whole note) or just to the right of the head. Reads the drawn keys,
 * so a transposing part shows its written notes. Drawn into the note's own group, so selection and
 * check colours reach them.
 */
export function drawNoteNames(ctx: RenderContext, note: StaveNote, ev: NoteEvent, mode: 'inside' | 'beside'): void {
  if (!ev.pitches.length) return;
  const keys = note.getKeys();
  const ys = note.getYs();
  const heads = note.noteHeads;
  const open = ev.base === 'h' || ev.base === 'w';
  const space = note.getStave()?.getSpacingBetweenLines() ?? 10;
  ctx.save();
  const group = ctx.openGroup() as SVGElement | undefined;
  group?.setAttribute?.('class', mode === 'inside' ? `note-name ${open ? 'is-open' : 'is-filled'}` : 'note-name is-beside');
  keys.forEach((key, i) => {
    const head = heads[i];
    const y = ys[i];
    if (!head || y === undefined) return;
    const [name] = key.split('/');
    const letter = name[0].toUpperCase();
    const x = head.getAbsoluteX();
    const w = head.getWidth();
    if (mode === 'inside') {
      const r = space * 0.66;
      ctx.beginPath();
      ctx.arc(x + w / 2, y, r, 0, Math.PI * 2, false);
      ctx.closePath();
      ctx.setFillStyle(open ? '#ffffff' : '#000000');
      ctx.setStrokeStyle('#000000');
      ctx.setLineWidth(open ? 1.3 : 0.5);
      ctx.fill();
      ctx.stroke();
      ctx.setFont('Instrument Sans Variable, Arial, sans-serif', space * 0.85, 'bold');
      ctx.setFillStyle(open ? '#000000' : '#ffffff');
      const tw = ctx.measureText(letter).width;
      ctx.fillText(letter, x + w / 2 - tw / 2, y + space * 0.31);
    } else {
      ctx.setFont('Instrument Sans Variable, Arial, sans-serif', space * 0.85, 'bold');
      ctx.setFillStyle('#535e72');
      ctx.fillText(letter + (ACC[name.slice(1).toLowerCase()] ?? ''), x + w + 3, y + space * 0.3);
    }
  });
  ctx.closeGroup();
  ctx.restore();
  // Inside the note's group, so it takes the note's colours (selected, in a passage, a checked fault).
  const own = note.getSVGElement?.();
  if (group && own && group.parentNode !== own) own.appendChild(group);
}
