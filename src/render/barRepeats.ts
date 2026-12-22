/** Drawing bar repeat signs: which bars of a system one sign covers, and the sign with the number over it. */
import type { SignLook } from '../model/barRepeats';
import { REPEAT_SIGN_GLYPHS, smallNumber } from './glyphs';
import type { RenderContext } from './vexflow';

/** One em of the music font is a staff's height (four spaces) at this size. */
const SIGN_PT = 30;
const NUMBER_PT = 26;
/** How far the number stands off the staff, and the room it takes with that. */
const NUMBER_GAP = 7;
export const SIGN_NUMBER_ROOM = 24;

export interface SignBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PlacedBar {
  mm: number;
  x: number;
  width: number;
  noteStartX: number;
  noteEndX: number;
}

/**
 * The signs of a staff on a system, each with the bars it covers there and its middle: the middle of
 * a one-bar sign's bar, the barline in the middle of a longer one. A sign cut by the end of the
 * system is drawn on both systems, in the middle of its bars there.
 */
export function signRuns<B extends PlacedBar>(looks: (SignLook | undefined)[], placed: B[]): { look: SignLook; bars: B[]; x: number }[] {
  const out: { look: SignLook; bars: B[]; x: number }[] = [];
  for (const b of placed) {
    const look = looks[b.mm];
    if (!look) continue;
    const last = out[out.length - 1];
    if (last?.look.first === look.first) last.bars.push(b);
    else out.push({ look, bars: [b], x: 0 });
  }
  for (const run of out) {
    const { bars } = run;
    const half = bars.length / 2;
    const first = bars[0];
    const last = bars[bars.length - 1];
    run.x = bars.length === run.look.span && run.look.span > 1 ? bars[half].x : (first.noteStartX + (bars.length > 1 ? last.x + last.width : last.noteEndX)) / 2;
  }
  return out;
}

/**
 * Draw one sign centred on `x`, on each staff given (a guitar's staff and its tab). It is drawn in
 * groups named after the rests it stands for, so that selecting them colours the sign. Returns its box for
 * taps and the cursor, and the ink of its number.
 */
export function drawRepeatSign(ctx: RenderContext, look: SignLook, x: number, staves: { top: number; bottom: number }[], eventIds: string[]): { box: SignBox; ink: SignBox | null } {
  const put = (text: string, pt: number, y: number) => {
    ctx.setFont('Bravura', pt);
    const w = ctx.measureText(text).width;
    ctx.fillText(text, x - w / 2, y);
    return w;
  };
  ctx.save();
  eventIds.forEach((id) => ctx.openGroup('bar-repeat', id));
  let width = 0;
  for (const { top, bottom } of staves) width = put(REPEAT_SIGN_GLYPHS[look.span], SIGN_PT, (top + bottom) / 2);
  const { top } = staves[0];
  const numberW = look.number ? put(smallNumber(look.number), NUMBER_PT, top - NUMBER_GAP) : 0;
  eventIds.forEach(() => ctx.closeGroup());
  ctx.restore();
  const bottom = staves[staves.length - 1].bottom;
  return {
    box: { x: x - width / 2 - 6, y: top - 8, w: width + 12, h: bottom - top + 16 },
    ink: numberW ? { x: x - numberW / 2 - 2, y: top - SIGN_NUMBER_ROOM, w: numberW + 4, h: SIGN_NUMBER_ROOM } : null,
  };
}
