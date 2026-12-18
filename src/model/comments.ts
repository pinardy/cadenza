/**
 * Comments: sticky notes on a bar of one staff (or on one note), kept on the bar (BarAttrs.comments)
 * so they move with it when bars are added or removed before it. They are saved in the native
 * file only (not MusicXML or MIDI). Every function returns a new score. Pure: no DOM, no React.
 */
import type { Score, ScoreComment } from './types';

export interface LocatedComment {
  bar: number;
  comment: ScoreComment;
}

/** Every comment, in score order (by bar, then staff order, then time written). */
export function allComments(score: Score): LocatedComment[] {
  const order = (id: string) => score.parts.findIndex((p) => p.id === id);
  const out: LocatedComment[] = [];
  score.bars.forEach((attrs, bar) => {
    const list = [...(attrs.comments ?? [])].sort((a, b) => order(a.partId) - order(b.partId) || a.at - b.at);
    for (const comment of list) out.push({ bar, comment });
  });
  return out;
}

export function findComment(score: Score, id: string): LocatedComment | null {
  for (let bar = 0; bar < score.bars.length; bar++) {
    const comment = score.bars[bar].comments?.find((c) => c.id === id);
    if (comment) return { bar, comment };
  }
  return null;
}

function withBar(score: Score, bar: number, comments: ScoreComment[]): Score {
  const bars = score.bars.slice();
  const attrs = { ...bars[bar] };
  if (comments.length) attrs.comments = comments;
  else delete attrs.comments;
  bars[bar] = attrs;
  return { ...score, bars };
}

/** Add a comment to a bar. */
export function addComment(score: Score, bar: number, comment: ScoreComment): Score | null {
  if (bar < 0 || bar >= score.bars.length || !score.parts.some((p) => p.id === comment.partId)) return null;
  return withBar(score, bar, [...(score.bars[bar].comments ?? []), comment]);
}

/** Change a comment's text or resolved flag. */
export function updateComment(score: Score, id: string, patch: Partial<Pick<ScoreComment, 'text' | 'resolved'>>): Score | null {
  const found = findComment(score, id);
  if (!found) return null;
  const next = { ...found.comment, ...patch };
  if (!next.resolved) delete next.resolved;
  return withBar(
    score,
    found.bar,
    (score.bars[found.bar].comments ?? []).map((c) => (c.id === id ? next : c)),
  );
}

export function removeComment(score: Score, id: string): Score | null {
  const found = findComment(score, id);
  if (!found) return null;
  return withBar(
    score,
    found.bar,
    (score.bars[found.bar].comments ?? []).filter((c) => c.id !== id),
  );
}

/** Initials from a name: "Pat Smith" → "PS", "pat" → "P", "" → "". Up to three letters. */
export function initials(name: string): string {
  return name
    .trim()
    .split(/[\s\-_.]+/)
    .filter(Boolean)
    .slice(0, 3)
    .map((w) => w[0].toUpperCase())
    .join('');
}

/** "18 Dec 2026, 14:05". */
export function commentTime(at: number): string {
  const d = new Date(at);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
