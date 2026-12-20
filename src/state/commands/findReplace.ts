/** Find and replace (Edit > Find and replace): showing a match in the score, and replacing. */
import { replaceText, type FindMatch, type ReplaceResult } from '../../model/findReplace';
import { barOwner, itemKey, type ItemGroup } from '../../model/offsets';
import { VERSE_KINDS } from '../../model/text';
import { store } from '../store';
import { goToBar } from './cursor';
import { apply, select, visiblePartIds } from './shared';

// The panel (src/ui/FindReplacePanel.tsx) sits beside the score and never blocks it: the score can
// be edited while it is open, and its matches are found again whenever the score changes.

export function openFindReplace(): void {
  store.set({ findReplace: true });
}

export function closeFindReplace(): void {
  store.set({ findReplace: false });
}

/** The mark on a note that holds a match's text, as the score's selectable marks name it. */
function markOf(match: FindMatch): ItemGroup | null {
  switch (match.field) {
    case 'lyric':
      return VERSE_KINDS[(match.verse ?? 1) - 1];
    case 'chord':
    case 'tempo':
    case 'expr':
    case 'figured':
    case 'roman':
      return match.field;
    default:
      return null;
  }
}

/** Show a match: put the cursor on its note (or bar) and select the text itself, so the score scrolls to it. */
export function showMatch(match: FindMatch): void {
  // A match on a staff that the part view hides: back to the full score.
  if (match.partId && !visiblePartIds(store.get()).includes(match.partId)) {
    const s = store.get();
    store.set({ view: 'all', range: null, rangeEnds: null, filtered: null, selection: s.selection });
  }
  if (match.partId && match.eventId && match.field !== 'freeText') {
    select({ partId: match.partId, eventId: match.eventId });
    const mark = markOf(match);
    if (mark) store.set({ item: itemKey(mark, match.eventId) });
    return;
  }
  goToBar(match.measureIdx, match.partId);
  if (match.field === 'freeText' && match.textId) store.set({ freeText: match.textId });
  else if (match.field === 'rehearsal') store.set({ item: itemKey('rehearsal', barOwner(match.measureIdx)) });
}

/** Replace matches in one edit (one undo step). Null when the score is locked (performance mode). */
export function replaceMatches(matches: readonly FindMatch[], replacement: string): ReplaceResult | null {
  const s = store.get();
  const result = replaceText(s.score, matches, replacement);
  if (!result.replaced) return result;
  return apply({ score: result.score, selection: s.selection }) ? result : null;
}
