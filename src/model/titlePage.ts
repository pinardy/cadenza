/**
 * The title page: what is printed around the title on page 1 besides the title and composer. A
 * dedication above the title, a subtitle under it, who wrote the words at the left, the arranger
 * under the composer, and a copyright line at the foot of the page. Each is a field of the score
 * that is left out when empty, so a score without them is saved and drawn as it always was.
 */
import type { Score } from './types';

export type TitleDetail = 'subtitle' | 'lyricist' | 'arranger' | 'dedication' | 'copyright';

/** Every line but the title and composer, in the order they are filled in. */
export const TITLE_DETAILS: readonly TitleDetail[] = ['subtitle', 'lyricist', 'arranger', 'dedication', 'copyright'];

/** What each is called in the app. */
export const TITLE_DETAIL_LABELS: Record<TitleDetail, string> = {
  subtitle: 'Subtitle',
  lyricist: 'Lyricist',
  arranger: 'Arranger',
  dedication: 'Dedication',
  copyright: 'Copyright',
};

export type TitleFields = Pick<Score, 'title' | 'composer' | TitleDetail>;

/** A score with these title-page lines; an empty one is left out of the score. The rest is shared. */
export function withTitles<T extends TitleFields>(score: T, patch: Partial<NoInfer<T>>): T {
  const out = { ...score, ...patch };
  for (const k of TITLE_DETAILS) if (!out[k]) delete out[k];
  return out;
}

/** The lines filled in, trimmed, for files and for drawing: blank ones are left out. */
export function titleDetails(score: TitleFields): Partial<Record<TitleDetail, string>> {
  const out: Partial<Record<TitleDetail, string>> = {};
  for (const k of TITLE_DETAILS) {
    const text = score[k]?.trim();
    if (text) out[k] = text;
  }
  return out;
}

export function hasTitleDetails(score: TitleFields): boolean {
  return TITLE_DETAILS.some((k) => !!score[k]?.trim());
}

/** What a field keeps of what is typed or pasted: only the copyright line may have line breaks. */
export function oneLine(field: TitleDetail, text: string): string {
  return field === 'copyright' ? text.replace(/\r\n?/g, '\n') : text.replace(/\s*[\r\n]+\s*/g, ' ');
}

// --- The © sign, for keyboards that have none ------------------------------------------------------

/** "(c)" just typed before the cursor becomes ©, as in word processors. Null when there is nothing to change. */
export function typedSign(text: string, caret: number): { text: string; caret: number } | null {
  if (!/\(c\)$/i.test(text.slice(0, caret))) return null;
  return { text: `${text.slice(0, caret - 3)}©${text.slice(caret)}`, caret: caret - 2 };
}

/** What the button beside the copyright field puts in: "© 2026 " in an empty one, the sign before what is there. Null once there is a sign. */
export function signOffer(text: string, year: number): { label: string; text: string } | null {
  if (/[©℗]/.test(text)) return null;
  return text.trim() ? { label: 'Add ©', text: `© ${text.trim()}` } : { label: `Add © ${year}`, text: `© ${year} ` };
}

// --- Fitting lines ---------------------------------------------------------------------------------

/** Break text into lines no wider than `max`, at spaces; a single word wider than that stays whole. */
export function wrapLines(text: string, max: number, measure: (s: string) => number): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    let now = '';
    for (const word of line.trim().split(/\s+/)) {
      const longer = now ? `${now} ${word}` : word;
      if (now && measure(longer) > max) {
        out.push(now);
        now = word;
      } else now = longer;
    }
    out.push(now);
  }
  return out;
}

/** The same number of lines, but of about the same length: no single word left over under a long centred line. */
export function balanceLines(text: string, max: number, measure: (s: string) => number): string[] {
  const lines = wrapLines(text, max, measure);
  if (lines.length < 2) return lines;
  let best = lines;
  for (let tight = 0.95; tight > 0.5; tight -= 0.05) {
    const next = wrapLines(text, max * tight, measure);
    if (next.length > lines.length) break;
    best = next;
  }
  return best;
}
