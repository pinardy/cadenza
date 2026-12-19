/** Filters (Edit > Filter): picking one kind of thing out of a passage, and editing what was picked. */
import type { Articulation, Score } from '../../model/types';
import { store } from '../store';
import { wholeRange } from '../../model/range';
import { fitDrumNotes } from '../../model/percussion';
import * as filters from '../../model/filters';
import { apply, notify, visiblePartIds } from './shared';
import { writeSystemClipboard } from './systemClipboard';

// --- Filters (Edit > Filter) ---------------------------------------------------------------------
//
// A filter picks one kind of thing out of the passage (or the whole score): notes of a voice, the
// top notes of chords, dynamics... (src/model/filters.ts). The result is a filtered selection in
// editor state, never in the score; Delete, ↑ ↓, articulations and Copy act on it. Any other edit or
// cursor move drops it, as it drops a passage.

export function openFilter(): void {
  store.set({ filterDialog: true });
}

export function closeFilter(): void {
  store.set({ filterDialog: false });
}

/** Run a filter over the passage (or the whole score, or the filtered selection's passage). False when it found nothing. */
export function runFilter(spec: filters.FilterSpec): boolean {
  const s = store.get();
  const range = s.range ?? s.filtered?.range ?? wholeRange(s.score, visiblePartIds(s));
  const hits = filters.filterHits(s.score, range, spec);
  if (!hits.length) {
    notify('Nothing in the selection matches the filter.');
    return false;
  }
  const ids = [...new Set(hits.map((h) => h.id))];
  store.set({ filtered: { spec, range, ids, label: filters.filterLabel(hits) }, filterDialog: false, range: null, rangeEnds: null, notice: null, item: null });
  return true;
}

export function clearFilter(): void {
  store.set({ filtered: null });
}

/** Commit an edit of the filtered things and keep them selected. */
function applyFiltered(score: Score | null, coalesce: string | null = null): boolean {
  const kept = store.get().filtered;
  if (!kept || !apply(score && { score, selection: store.get().selection }, coalesce)) return false;
  store.set({ filtered: kept });
  return true;
}

export function deleteFilteredSelection(): void {
  const f = store.get().filtered;
  if (!f) return;
  const score = filters.deleteFiltered(store.get().score, f.spec, new Set(f.ids));
  if (score && apply({ score, selection: store.get().selection })) notify(`Deleted ${f.label}.`);
  else notify(f.spec.categories.includes('rests') ? 'Rests in voice 1 stay: every bar has to add up.' : 'There was nothing to delete.');
}

/** Move the filtered notes by scale steps (7: an octave). */
export function nudgeFiltered(steps: number): void {
  const f = store.get().filtered;
  if (!f) return;
  if (!filters.picksNotes(f.spec) && !f.spec.categories.includes('graces')) {
    notify('Filter notes to move them.');
    return;
  }
  const score = filters.transposeFiltered(store.get().score, f.spec, new Set(f.ids), steps);
  if (!applyFiltered(score && fitDrumNotes(score, f.range.partIds), 'filter-nudge')) notify('The filtered notes cannot go further.');
}

export function articulateFilteredSelection(mark: Articulation): void {
  const f = store.get().filtered;
  if (!f) return;
  if (!applyFiltered(filters.articulateFiltered(store.get().score, f.spec, new Set(f.ids), mark))) notify('There are no notes in the filtered selection.');
}

/** Copy the filtered notes as one line, to paste on another staff. */
export function copyFilteredLine(): boolean {
  const f = store.get().filtered;
  if (!f) return false;
  const clip = filters.copiesAsLine(f.spec) ? filters.copyFiltered(store.get().score, f.spec, new Set(f.ids), f.range) : null;
  if (!clip) {
    notify('Only top notes, bottom notes or one voice can be copied as a line.');
    return false;
  }
  store.set({ clipboard: clip });
  writeSystemClipboard(clip);
  notify(`Copied ${f.label} as a line. Select where it goes and paste.`);
  return true;
}
