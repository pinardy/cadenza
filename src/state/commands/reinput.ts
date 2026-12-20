/**
 * Re-input pitches (Sibelius: Ctrl + Shift + I): keep the rhythm, type new pitches over it. Letters,
 * piano keys, a MIDI keyboard and the microphone all reach it through note entry (notes.ts), which
 * hands each pitch here while the mode is on.
 */
import type { EditResult } from '../../model/edit';
import { referencePitch } from '../../model/cursor';
import { mainOf } from '../../model/grace';
import { locate } from '../../model/score';
import { editChain, nextNote, noteFrom, passageStart, reinputNote, reinputReference } from '../../model/reinput';
import type { Pitch, Score, Selection } from '../../model/types';
import { displayScore, editShown } from '../../model/written';
import { store, type EditorState } from '../store';
import { NO_RANGE, apply, audition, kitOf, notify, soundingAtSelection } from './shared';

/** Start re-input at the selected note, or at the first note of the selected passage (stopping at its end). */
export function startReinput(): void {
  const s = store.get();
  const passage = s.range;
  const start = passage ? passageStart(s.score, passage) : s.selection && noteFrom(s.score, s.selection);
  if (!start) {
    notify(passage ? 'There are no notes in the passage to re-input.' : s.selection ? 'There are no notes after the cursor to re-input.' : 'Select a note (or a passage) to re-input its pitches.');
    return;
  }
  store.set({ reinput: { passage, last: null }, selection: start, pencil: false, chord: false, coalesce: null, item: null, freeText: null, ...NO_RANGE });
}

/** Leave re-input (Esc). */
export function stopReinput(): void {
  if (store.get().reinput) store.set({ reinput: null });
}

export function toggleReinput(): void {
  if (store.get().reinput) stopReinput();
  else startReinput();
}

/**
 * The note just re-input, while the cursor still waits on the note after it. Null before the first
 * pitch, or once the cursor has gone elsewhere (an undo): keys then act on the selected note as usual.
 */
export function lastReinput(s: Pick<EditorState, 'score' | 'selection' | 'reinput'> = store.get()): Selection | null {
  const last = s.reinput?.last;
  if (!last || !s.selection) return null;
  return nextNote(s.score, last, s.reinput?.passage ?? null)?.eventId === s.selection.eventId ? last : null;
}

/** The pitch a letter is measured against: the note before the one about to change (as shown). */
export function reinputNear(s: EditorState, sel: Selection, addToChord: boolean): Pitch {
  const shown = displayScore(s.score, s.concertPitch);
  // A chord note is measured from the top of the note it joins, as in normal entry.
  if (addToChord) return referencePitch(shown, lastReinput(s) ?? sel);
  return reinputReference(shown, mainOf(sel));
}

/** Pitches (as shown on the staff) for the note at the cursor; the cursor moves on to the next note. */
export function reinputPitches(written: Pitch[], silent = false): void {
  const s = store.get();
  const r = s.reinput;
  if (!r || !s.selection || !written.length) return;
  const target = mainOf(s.selection);
  const keepHead = !kitOf(s.score, target.partId);
  let next: Selection | null = null;
  const result = editShown(s.score, target.partId, s.concertPitch, (score) => {
    const res = reinputNote(score, target, written, r.passage, keepHead);
    next = res?.next ?? null;
    return res;
  });
  if (!apply(result)) return;
  // At the end of the passage (or staff) the mode ends, with the cursor on the last note.
  store.set({ reinput: next ? { ...r, last: target } : null });
  if (!next) notify(r.passage ? 'Re-input reached the end of the passage.' : 'Re-input reached the end of the staff.');
  if (!silent) audition(soundingAtSelection(s.score, target, written));
}

/**
 * Change the note just re-input (and its ties) with an edit made on the pitch shown, leaving the
 * cursor where it waits. False when there is no such note, so the key acts as usual.
 */
export function editLastReinput(change: (score: Score, sel: Selection) => EditResult | null, coalesce?: string): boolean {
  const s = store.get();
  const last = lastReinput(s);
  if (!last) return false;
  const result = editShown(s.score, last.partId, s.concertPitch, (score) => editChain(score, last, change));
  if (result && apply({ score: result.score, selection: s.selection }, coalesce ?? null)) {
    const ev = locate(store.get().score, last)?.event;
    if (ev) audition(ev.pitches);
  }
  return true;
}
