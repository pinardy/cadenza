/**
 * Opening a score (the open commands and pasting a whole ABC tune). Kept apart from shared.ts
 * because it needs the library (src/state/scores.ts), which itself uses commands: shared.ts must
 * not import the library, or the two would import each other.
 */
import { firstSelection } from '../../model/score';
import type { Score } from '../../model/types';
import { forgetUnlistedFile } from '../saveFile';
import { openInLibrary } from '../scores';
import { store } from '../store';
import { HISTORY_LIMIT, NO_RANGE, stopPlayback } from './shared';

/** Add a score to the library and open it. With the library off, replace the open score (it stays one undo away). */
export function openScore(score: Score, message?: string): void {
  if (openInLibrary(score, message)) return;
  forgetUnlistedFile();
  const s = store.get();
  if (s.playing) stopPlayback();
  store.set({
    score,
    selection: firstSelection(score),
    past: [...s.past, { score: s.score, selection: s.selection }].slice(-HISTORY_LIMIT),
    future: [],
    coalesce: null,
    view: 'all',
    notice: message ? { text: message, kind: 'info' } : null,
    ...NO_RANGE,
  });
}
