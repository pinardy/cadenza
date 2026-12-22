/** Capo and number charts: how the view on screen shows its chord symbols. The chords themselves stay as typed. */
import { capoParts, chordFromNumber, chordLook, lookText, tidyChordView, type ChordView } from '../../model/chordView';
import { parseChord } from '../../model/chords';
import { layoutKeyOf, setLayoutChords } from '../../model/layouts';
import { keyAt, locate } from '../../model/score';
import type { Score, Selection } from '../../model/types';
import { store, type EditorState } from '../store';
import { apply, visiblePartIds } from './shared';

type Shown = Pick<EditorState, 'score' | 'view'>;

/** How the view on screen shows chords, or null when as typed. */
export function shownChordView(s: Shown = store.get()): ChordView | null {
  return tidyChordView(s.score.layouts?.[layoutKeyOf(s.score, s.view)]?.chords);
}

/** Change how the view on screen shows its chords (an undefined field goes back to its default). One undo step. */
export function setChordView(patch: { [K in keyof ChordView]?: ChordView[K] | undefined }): void {
  const s = store.get();
  const score = setLayoutChords(s.score, layoutKeyOf(s.score, s.view), tidyChordView({ ...shownChordView(s), ...patch }));
  if (score) apply({ score, selection: s.selection });
}

/** The capo on a staff in the view on screen, 0 for none. */
export function capoOnStaff(s: Pick<EditorState, 'score' | 'view' | 'concertPitch'>, partId: string | undefined): number {
  const capo = shownChordView(s)?.capo;
  if (!capo) return 0;
  return capoParts(s.score, visiblePartIds(s), s.concertPitch).some((p) => p.id === partId) ? capo : 0;
}

/** What was typed in the chord box, as the chord to keep: where chords show as numbers, a number typed is turned into its chord. */
export function chordTyped(score: Score, sel: Selection, text: string, s: Shown = store.get()): string {
  const view = shownChordView(s);
  const loc = view?.as ? locate(score, sel) : null;
  if (!view || !loc || parseChord(text)) return text;
  return chordFromNumber(text, keyAt(score, loc.measureIdx), view) ?? text;
}

/** For the chord box, where chords don't show as typed: which chord it holds, and how it will show. Null where they do. */
export function chordEntryNote(s: Pick<EditorState, 'score' | 'view' | 'selection' | 'textEntry' | 'concertPitch'>): string | null {
  const view = shownChordView(s);
  const loc = locate(s.score, s.selection);
  if (!view || !loc || !s.selection || s.textEntry?.kind !== 'chord') return null;
  // With no chords on the guitar yet, the first one typed on this staff would bring the capo with it.
  const capo = view.capo && (capoOnStaff(s, s.selection.partId) || !capoParts(s.score, visiblePartIds(s), s.concertPitch).length) ? view.capo : 0;
  if (!view.as && !capo) return null;
  const draft = s.textEntry.draft.trim();
  const real = chordTyped(s.score, s.selection, draft, s);
  if (parseChord(real)) {
    const shown = lookText(chordLook(real, view.as ? view : { capo }, keyAt(s.score, loc.measureIdx), capo));
    if (view.as) return real === draft ? `Real chord. Shows as ${shown}` : `Number for ${lookText(chordLook(real, null, 0, 0))}`;
    return `Real chord. Capo ${capo} shape: ${shown}`;
  }
  return view.as ? 'Type the real chord, or its number' : 'Type the real chord, not the shape';
}
