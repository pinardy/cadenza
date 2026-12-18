/**
 * Free text: staff text and system text, placed at a moment of a bar rather than on a note. Staff
 * text sits above or below one staff ("sul pont.", "solo", "con sord."); system text sits over the
 * top of the system ("Slowly, with feeling", performance notes). Each can be dragged off its spot by
 * an offset in staff spaces. Stored in BarAttrs.texts, so old scores without it load unchanged.
 */
import { clone, uid } from './score';
import type { FreeText, Score } from './types';

export type FreeTextPlace = FreeText['place'];
export type FreeTextStyle = FreeText['style'];

export const FREE_TEXT_PLACES: FreeTextPlace[] = ['above', 'below', 'system'];
export const FREE_TEXT_STYLES: FreeTextStyle[] = ['plain', 'italic', 'bold', 'boxed'];

/** How new text looks where it goes: plain above a staff, italic below it, bold over the system. */
export const DEFAULT_STYLE: Record<FreeTextPlace, FreeTextStyle> = { above: 'plain', below: 'italic', system: 'bold' };

/** Where a piece of free text is: its bar and the text itself. */
export interface FoundText {
  measureIdx: number;
  text: FreeText;
}

export function findFreeText(score: Score, id: string | null | undefined): FoundText | null {
  if (!id) return null;
  for (let m = 0; m < score.bars.length; m++) {
    const text = score.bars[m].texts?.find((t) => t.id === id);
    if (text) return { measureIdx: m, text };
  }
  return null;
}

/** Every piece of free text, bar by bar. */
export function allFreeTexts(score: Score): FoundText[] {
  return score.bars.flatMap((bar, measureIdx) => (bar.texts ?? []).map((text) => ({ measureIdx, text })));
}

export interface NewFreeText {
  measureIdx: number;
  tick: number;
  partId?: string;
  place: FreeTextPlace;
  style?: FreeTextStyle;
  text: string;
  offset?: { dx: number; dy: number };
}

function clean(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Add text at a moment. Returns the new score and the text's id, or null for empty text or a bar that is not there. */
export function addFreeText(src: Score, item: NewFreeText): { score: Score; id: string } | null {
  const text = clean(item.text);
  if (!text || item.measureIdx < 0 || item.measureIdx >= src.bars.length) return null;
  const score = clone(src);
  const id = uid();
  const out: FreeText = { id, text, tick: Math.max(0, Math.round(item.tick)), place: item.place, style: item.style ?? DEFAULT_STYLE[item.place] };
  // System text belongs to no one staff.
  if (item.place !== 'system' && item.partId) out.partId = item.partId;
  if (item.offset && (item.offset.dx || item.offset.dy)) out.offset = { ...item.offset };
  const bar = score.bars[item.measureIdx];
  bar.texts = [...(bar.texts ?? []), out];
  return { score, id };
}

function editText(src: Score, id: string, change: (t: FreeText, list: FreeText[]) => FreeText[] | void): Score | null {
  const found = findFreeText(src, id);
  if (!found) return null;
  const score = clone(src);
  const bar = score.bars[found.measureIdx];
  const list = bar.texts ?? [];
  const t = list.find((x) => x.id === id) as FreeText;
  const before = JSON.stringify(list);
  const next = change(t, list) ?? list;
  if (next.length) bar.texts = next;
  else delete bar.texts;
  return JSON.stringify(next) === before ? null : score;
}

/** Change the words, place or style. Empty words remove the text. */
export function updateFreeText(src: Score, id: string, patch: { text?: string; place?: FreeTextPlace; style?: FreeTextStyle; partId?: string }): Score | null {
  return editText(src, id, (t, list) => {
    if (patch.text !== undefined) {
      const text = clean(patch.text);
      if (!text) return list.filter((x) => x !== t);
      t.text = text;
    }
    if (patch.place) t.place = patch.place;
    if (patch.style) t.style = patch.style;
    if (t.place === 'system') delete t.partId;
    else if (patch.partId) t.partId = patch.partId;
  });
}

/** Set the dragged offset, in staff spaces (rounded to a tenth of a space). */
export function moveFreeText(src: Score, id: string, offset: { dx: number; dy: number }): Score | null {
  const dx = Math.round(offset.dx * 10) / 10;
  const dy = Math.round(offset.dy * 10) / 10;
  return editText(src, id, (t) => {
    if (dx || dy) t.offset = { dx, dy };
    else delete t.offset;
  });
}

export function removeFreeText(src: Score, id: string): Score | null {
  return editText(src, id, (t, list) => list.filter((x) => x !== t));
}

/** Free text of bars first to last that a layout shows: system text, and staff text of the staves shown. */
export function shownFreeTexts(score: Score, first: number, last: number, partIds: string[]): FoundText[] {
  const out: FoundText[] = [];
  for (let m = first; m <= last; m++) {
    for (const text of score.bars[m]?.texts ?? []) {
      if (text.place === 'system' || (text.partId && partIds.includes(text.partId))) out.push({ measureIdx: m, text });
    }
  }
  return out;
}
