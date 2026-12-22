/** Text entry: lyrics, chord symbols and other text at a note, and free staff and system text. */
import { locate } from '../../model/score';
import { MAX_VERSES, setLyric, setTextMark, textAt, textStep, textTarget, verseKind, verseNo, type TextKind, type TextMarkKind } from '../../model/text';
import { addFreeText, DEFAULT_STYLE, findFreeText, moveFreeText, removeFreeText, updateFreeText, type FreeTextPlace, type FreeTextStyle } from '../../model/freetext';
import { store } from '../store';
import { chordTyped } from './chordView';
import { NO_RANGE, apply, notify, select, stopPlayback, textEdit } from './shared';

// --- Lyrics and chord symbols ------------------------------------------------------------------

/** Open the lyric or chord symbol box at the selected note (Ctrl+L, Ctrl+K). */
export function startText(kind: TextKind): void {
  const s = store.get();
  if (s.playing) stopPlayback();
  const target = textTarget(s.score, s.selection, kind);
  if (!target) {
    notify(TEXT_HINTS[kind]);
    return;
  }
  select(target);
  store.set({ pencil: false, textEntry: { kind, draft: textAt(s.score, target, kind) } });
}

export function setTextDraft(draft: string): void {
  const entry = store.get().textEntry;
  if (entry) store.set({ textEntry: { ...entry, draft } });
}

/**
 * Save what is in the box (one undo step), then move on to the next note (1) or back (-1) and keep
 * typing, or finish (0). `hyphen` joins this syllable to the next.
 */
export function commitText(move: 1 | -1 | 0, hyphen = false): void {
  const s = store.get();
  const entry = s.textEntry;
  const sel = s.selection;
  if (!entry || !sel) {
    store.set({ textEntry: null });
    return;
  }
  // Capo and number charts: a number typed for a chord is kept as the chord.
  const draft = entry.kind === 'chord' ? chordTyped(s.score, sel, entry.draft) : entry.draft;
  apply(textEdit(s.score, sel, entry.kind, draft, hyphen));
  const now = store.get();
  const next = move && now.selection ? textStep(now.score, now.selection, entry.kind, move) : null;
  if (!next) {
    store.set({ textEntry: null });
    return;
  }
  select(next);
  store.set({ textEntry: { kind: entry.kind, draft: textAt(now.score, next, entry.kind) } });
}

// --- The text box: hints and quick choices -------------------------------------------------------

const TEXT_HINTS: Record<TextKind, string> = {
  lyric: 'Select a note to add lyrics to.',
  lyric2: 'Select a note to add lyrics to.',
  lyric3: 'Select a note to add lyrics to.',
  lyric4: 'Select a note to add lyrics to.',
  lyric5: 'Select a note to add lyrics to.',
  chord: 'Select a note or rest for the chord symbol.',
  tempo: 'Select a note or rest for the tempo text.',
  expr: 'Select a note or rest for the expression text.',
  finger: 'Select a note to add fingering to.',
  // Theory tools
  figured: 'Select a bass note for the figures.',
  roman: 'Select a note or rest for the Roman numeral.',
};

/** A quick choice in the text box: put that text in and finish. */
export function chooseText(text: string): void {
  if (!store.get().textEntry) return;
  setTextDraft(text);
  commitText(0);
}

/** Lyrics: keep what is typed, and carry on typing in verse `to` (1–5) at the same note, or in the next verse (5 wraps to 1). */
export function switchVerse(to?: number): void {
  const s = store.get();
  const entry = s.textEntry;
  const from = entry ? verseNo(entry.kind) : 0;
  if (!entry || !from || !s.selection) return;
  const kind = verseKind(to ?? (from % MAX_VERSES) + 1);
  if (kind === entry.kind) return;
  apply(entry.kind === 'lyric' ? setLyric(s.score, s.selection, entry.draft) : setTextMark(s.score, s.selection, entry.kind as TextMarkKind, entry.draft));
  const now = store.get();
  store.set({ textEntry: { kind, draft: textAt(now.score, now.selection, kind) } });
}

// --- Text leftovers: free text (staff and system text) ---------------------------------------------

/**
 * Open the box for new staff text (above or below the staff) or system text at the selected note's
 * moment (Ctrl+Shift+X, Ctrl+Alt+X). Place and style can be changed in the box.
 */
export function startFreeText(place: FreeTextPlace = 'above'): void {
  const s = store.get();
  if (s.playing) stopPlayback();
  if (s.textEntry) commitText(0);
  const sel = store.get().selection;
  const loc = locate(store.get().score, sel);
  if (!loc || !sel) {
    notify('Select a note or rest where the text should go.');
    return;
  }
  store.set({
    pencil: false,
    freeText: null,
    freeEntry: { id: null, measureIdx: loc.measureIdx, tick: loc.tick, partId: sel.partId, place, style: DEFAULT_STYLE[place], draft: '' },
  });
}

/** Open the box on a staff or system text that is already there (double-click or double-tap it). */
export function editFreeText(id: string): void {
  const s = store.get();
  const found = findFreeText(s.score, id);
  if (!found) return;
  if (s.playing) stopPlayback();
  if (s.textEntry) commitText(0);
  const { text, measureIdx } = found;
  store.set({
    freeText: id,
    freeEntry: { id, measureIdx, tick: text.tick, partId: text.partId ?? s.selection?.partId ?? s.score.parts[0].id, place: text.place, style: text.style, draft: text.text },
  });
}

export function setFreeDraft(draft: string): void {
  const entry = store.get().freeEntry;
  if (entry) store.set({ freeEntry: { ...entry, draft } });
}

/** Change where the text in the box goes; the style follows unless it was changed by hand. */
export function setFreeEntryPlace(place: FreeTextPlace): void {
  const entry = store.get().freeEntry;
  if (!entry || entry.place === place) return;
  const style = entry.style === DEFAULT_STYLE[entry.place] ? DEFAULT_STYLE[place] : entry.style;
  store.set({ freeEntry: { ...entry, place, style } });
}

export function setFreeEntryStyle(style: FreeTextStyle): void {
  const entry = store.get().freeEntry;
  if (entry) store.set({ freeEntry: { ...entry, style } });
}

/** Save the box (one undo step) and close it. Empty words remove the text. The text stays selected. */
export function commitFreeText(): void {
  const s = store.get();
  const entry = s.freeEntry;
  if (!entry) return;
  store.set({ freeEntry: null });
  if (entry.id) {
    const score = updateFreeText(s.score, entry.id, { text: entry.draft, place: entry.place, style: entry.style, partId: entry.partId });
    if (score) apply({ score, selection: s.selection });
    store.set({ freeText: findFreeText(store.get().score, entry.id) ? entry.id : null });
    return;
  }
  const added = addFreeText(s.score, { measureIdx: entry.measureIdx, tick: entry.tick, partId: entry.partId, place: entry.place, style: entry.style, text: entry.draft });
  if (added && apply({ score: added.score, selection: s.selection })) store.set({ freeText: added.id });
}

/** Close the box without saving. */
export function cancelFreeText(): void {
  store.set({ freeEntry: null });
}

/** Select a staff or system text (null: none). */
export function selectFreeText(id: string | null): void {
  if (store.get().freeEntry) commitFreeText();
  store.set({ freeText: id, item: null, ...NO_RANGE });
}

/** Drop a dragged text at its new offset from where it would sit, in staff spaces. One undo step. */
export function dragFreeText(id: string, offset: { dx: number; dy: number }): void {
  const s = store.get();
  const score = moveFreeText(s.score, id, offset);
  if (score) apply({ score, selection: s.selection });
  store.set({ freeText: id });
}

export function deleteFreeText(id: string): void {
  const s = store.get();
  const score = removeFreeText(s.score, id);
  if (score) apply({ score, selection: s.selection });
  store.set({ freeText: null, freeEntry: null });
}
