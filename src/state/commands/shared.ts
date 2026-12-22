/**
 * Internal helpers shared by the command modules: the edit pipeline (commit, undo history limit,
 * performance lock), the selection and range helpers, auditioning, and starting and stopping the
 * player. Only a few names here are public; src/state/commands.ts re-exports those by name.
 */
import { player, SOUND_FAILED } from '../../audio/player';
import { loopRange } from '../../audio/practice';
import { markTarget } from '../../model/cursor';
import type { EditResult } from '../../model/edit';
import { firstSelection, instrumentParts, keyAt, locate, pruneVoices } from '../../model/score';
import { locateGrace, mainOf } from '../../model/grace';
import { normalizeSpans } from '../../model/spans';
import { settleBarRepeats } from '../../model/barRepeatEdits';
import { normalizeGliss } from '../../model/gliss';
import { setChordSymbol, setLyric, setTextMark, type TextKind } from '../../model/text';
import { findFreeText, moveFreeText } from '../../model/freetext';
import { GROUP_KINDS, moveItem, parseItemKey, pruneOffsets, removeItem, verticalOnly } from '../../model/offsets';
import type { HairpinKind, Pitch, Score, Selection } from '../../model/types';
import { store, type EditorState } from '../store';
import { noteRange, normalizeRange, rangeEnds, rangeSpan, type Range } from '../../model/range';
import { editShown, partShift, toConcert, writtenKey } from '../../model/written';
import { normalizeLines } from '../../model/lines';
import { drumKit, type DrumKit } from '../../model/percussion';
import { realParts } from '../../model/staves';
import * as theory from '../../model/theory';
import * as lines from '../../model/lines';

export const HISTORY_LIMIT = 200;

/** The parts on screen: all of them, or the staves of the one instrument being viewed. */
export function visiblePartIds({ score, view }: Pick<EditorState, 'score' | 'view'>): string[] {
  const shown = instrumentParts(score.parts, view);
  // Staves: ossias are drawn over their staff, not as staves of their own.
  return realParts(shown.length ? shown : score.parts).map((p) => p.id);
}

export function validSelection(score: Score, sel: Selection | null): Selection | null {
  if (!sel || !locate(score, sel)) return null;
  // A grace note that is gone (deleted, or undone) leaves its main note selected.
  return sel.grace && !locateGrace(score, sel) ? mainOf(sel) : sel;
}

/** Index of a part, or of the first part when it is not found. */
export function partIndex(score: Score, partId: string | undefined): number {
  return Math.max(0, score.parts.findIndex((p) => p.id === partId));
}

// --- Performance mode: no edits while performing ------------------------------------------------
let editsLocked = false;
/** Performance mode locks the score: every edit is refused until it is unlocked. */
export function lockEdits(on: boolean): void {
  editsLocked = on;
}

/** Whether performance mode has locked the score (for the undo and redo commands). */
export function editsAreLocked(): boolean {
  return editsLocked;
}

/** Commit an edit: record an undo step, stop playback, keep the cursor somewhere sensible. */
export function apply(result: EditResult | null, coalesce: string | null = null): boolean {
  if (!result || editsLocked) return false;
  const s = store.get();
  if (s.playing) stopPlayback();
  const merge = coalesce !== null && s.coalesce === coalesce;
  const past = merge ? s.past : [...s.past, { score: s.score, selection: s.selection }].slice(-HISTORY_LIMIT);
  // An edit may have removed one end of a slur or hairpin; drop the other end too.
  // Drag items: hand offsets of marks that have gone go too.
  // Bar repeats: a repeat sign that lost the bars it repeats becomes the notes it played.
  const spanned = pruneOffsets(normalizeLines(normalizeSpans(settleBarRepeats(s.score, result.score))));
  const selection = validSelection(spanned, result.selection) ?? validSelection(spanned, s.selection) ?? firstSelection(spanned);
  // A glissando whose next note became a rest goes too, unless it waits on the rest at the cursor.
  const score = pruneVoices(normalizeGliss(spanned, selection), selection);
  const view = s.view === 'all' || score.parts.some((p) => p.id === s.view) ? s.view : 'all';
  store.set({ score, selection, past, future: [], coalesce, view, ...NO_RANGE });
  return true;
}

export function notify(text: string, kind: 'info' | 'error' = 'info'): void {
  store.set({ notice: { text, kind } });
}

export function dismissNotice(): void {
  store.set({ notice: null });
}

/** Moving the cursor out of an extra voice (2 to 4) that was opened but never written in closes it again. */
export function select(selection: Selection | null): void {
  // Drag items: with a mark selected, "select nothing" (Esc, a click away from the staves) lets go of the mark first.
  if (!selection && store.get().item) {
    store.set({ item: null });
    return;
  }
  // Re-input pitches: selecting anything (a click elsewhere, the arrow keys) ends it.
  store.set({ item: null, selection, score: pruneVoices(store.get().score, selection), coalesce: null, ...NO_RANGE, freeText: null, reinput: null });
}

// --- Notes: auditioning and editing the selection ------------------------------------------------

/**
 * The instrument last made ready to audition. Whenever the selection lands on another one, the
 * player builds its audio graph and decodes that instrument's sounds at an idle moment, so the first
 * note typed does not pay for either.
 */
let warmedInstrument: string | null = null;

store.subscribe(() => {
  const { score, selection } = store.get();
  if (!selection) return;
  const instrument = score.parts.find((p) => p.id === selection.partId)?.instrument;
  if (instrument && instrument !== warmedInstrument && player.warm(instrument)) warmedInstrument = instrument;
});

export function audition(pitches: Pitch[]): void {
  const { score, selection } = store.get();
  const part = score.parts.find((p) => p.id === selection?.partId);
  if (part) player.audition(pitches, part.instrument);
}

/** Play the selected note, so a changed pitch is heard. */
export function auditionSelected(): void {
  const { score, selection } = store.get();
  const loc = locate(score, selection);
  const grace = locateGrace(score, selection);
  // Percussion: a notehead set on the whole note picks the drum sound too.
  if (loc) audition(grace ? grace.grace.pitches : loc.event.pitches.map((p) => (loc.event.head && !p.head ? { ...p, head: loc.event.head } : p)));
}

/** Commit an edit of the selected note or rest, if there is one. */
export function editSelected(change: (score: Score, sel: Selection) => EditResult | null, coalesce?: string): boolean {
  const { score, selection } = store.get();
  return !!selection && apply(change(score, selection), coalesce);
}

// --- Transposing instruments: what is shown is written pitch, what is stored is sounding pitch ---

/** The key signature shown on a part's staff in a bar. */
export function shownKeyAt(score: Score, partId: string, measureIdx: number): number {
  // Percussion: no key signature, so letters write plain notes.
  if (kitOf(score, partId)) return 0;
  return writtenKey(keyAt(score, measureIdx), partShift(score, partId, store.get().concertPitch)).key;
}

export function soundingAtSelection(score: Score, sel: Selection, pitches: Pitch[]): Pitch[] {
  const t = partShift(score, sel.partId, store.get().concertPitch);
  const key = keyAt(score, locate(score, sel)?.measureIdx ?? 0);
  // Lines and ornaments: a note entered under an octave line sounds an octave (or two) away.
  const octaves = lines.octaveShiftAt(score, sel);
  return pitches.map((p) => toConcert(p, t, key)).map((p) => (octaves ? { ...p, octave: p.octave + octaves } : p));
}

/** Like editSelected, with the change made on the pitch shown (written pitch for a transposing part). */
export function editSelectedShown(change: (score: Score, sel: Selection) => EditResult | null, coalesce?: string): boolean {
  const { score, selection, concertPitch } = store.get();
  return !!selection && apply(editShown(score, selection.partId, concertPitch, (shown) => change(shown, selection)), coalesce);
}

// --- Marks and bars: where a mark or bar command acts ---

/** Like editSelected, for marks: on a rest it explains that `what` goes on a note instead. Null when nothing is selected. */
/** Marks go on the selected note, or the note just written when the cursor has moved on to a rest. */
export function markSelected(
  what: string,
  change: (score: Score, sel: Selection) => EditResult | null,
  keepCursor = true,
): boolean | null {
  const { score, selection } = store.get();
  const target = markTarget(score, selection);
  if (!target) {
    notify(`Select a note to put ${what} on.`);
    return null;
  }
  const result = change(score, target);
  // Keep the cursor where it was, so writing carries on from there. A hairpin moves it to its end
  // instead, so pressing again stretches it.
  if (keepCursor && result && target !== selection) result.selection = selection;
  return apply(result);
}

export function selectedBar(): number {
  const s = store.get();
  return locate(s.score, s.selection)?.measureIdx ?? 0;
}

// --- Playback ----------------------------------------------------------------------------------

export function stopPlayback(): void {
  player.stop();
  store.set({ playing: false, playhead: null });
  // Live recording: stopping playback ends the take.
  for (const hook of playbackStopHooks) hook();
}

// --- Live recording -----------------------------------------------------------------------------
/** Called after playback stops by any route (Space, Esc, an edit); the recorder finishes its take here. */
export const playbackStopHooks = new Set<() => void>();

/** Start playback at a bar (a loop starts at its own first bar), or, resuming a pause, at `tick` of the bar. */
export function startPlaybackAt(bar: number, tick?: number): void {
  const s = store.get();
  const loop = s.practice.loop ? loopRange(s.score, s.practice.loopFrom, s.practice.loopTo) : null;
  const resume = tick !== undefined && (!loop || (bar >= loop.from && bar <= loop.to));
  const startBar = loop && !resume ? loop.from : bar;
  store.set({ playing: true, playhead: { time: 0, measureIdx: startBar, tick: resume ? tick : 0 } });
  player.play(
    s.score,
    bar,
    (playhead) => store.set({ playhead }),
    (failed) => {
      store.set({ playing: false, playhead: null });
      if (failed) notify(SOUND_FAILED, 'error');
    },
    s.practice,
    resume ? tick : undefined,
  );
}

// --- Text: lyrics, chord symbols and text marks (text entry and the Properties panel) ---
/** Set the text of one kind (a lyric, chord symbol, tempo text...) at a note or rest; empty text removes it. */
export function textEdit(score: Score, sel: Selection, kind: TextKind, text: string, hyphen = false): EditResult | null {
  if (kind === 'lyric') return setLyric(score, sel, text, hyphen);
  if (kind === 'chord') return setChordSymbol(score, sel, text);
  if (kind === 'figured' || kind === 'roman') return theory.setTheoryText(score, sel, kind, text);
  return setTextMark(score, sel, kind, text, hyphen);
}

// --- Range selection: committing edits over a passage ------------------------------------------

/** Spread into a store update to drop the range (any ordinary edit or cursor move does). */
export const NO_RANGE = { range: null, rangeEnds: null, filtered: null } as const;

/** Show a range and put the cursor on one of its ends. */
export function setRange(range: Range | null, ends: { anchor: Selection; focus: Selection } | null, selection: Selection | null): void {
  if (!range || !ends) return;
  store.set({ range, rangeEnds: ends, selection, coalesce: null, filtered: null, item: null });
}

/** Commit an edit made over a range and keep the (possibly moved) range selected. */
export function applyRange(score: Score | null, range: Range | null, coalesce: string | null = null): boolean {
  if (!score) return false;
  const kept = store.get().range;
  if (!apply({ score, selection: store.get().selection }, coalesce)) return false;
  const now = store.get();
  const r = range ?? kept;
  const next = r && normalizeRange(now.score, r);
  const ends = next && rangeEnds(now.score, next);
  if (next && ends) setRange(next, ends, ends.anchor);
  return true;
}

export function editRange(change: (score: Score, r: Range) => Score | null, coalesce: string | null = null): void {
  const { score, range } = store.get();
  if (range && !applyRange(change(score, range), range, coalesce)) notify('There are no notes in the selection to change.');
}

export function spanOverRange(kind: 'slur' | 'hairpin', hairpinKind?: HairpinKind): void {
  const { score, range } = store.get();
  if (range && !applyRange(rangeSpan(score, range, kind, hairpinKind), range)) notify(`A ${kind} needs at least two notes in the selection.`);
}

/** The range, or the selected note on its own (in its voice) when there is no range. */
export function currentRange(): Range | null {
  const { score, range, selection } = store.get();
  return range ?? (selection ? noteRange(score, mainOf(selection)) : null);
}

// --- Selected texts and marks: the arrow and Delete keys act on these before the note ---

/** Move the selected text a little (arrow keys). Presses in a row share one undo step. */
export function nudgeFreeText(dx: number, dy: number): void {
  const s = store.get();
  const found = findFreeText(s.score, s.freeText);
  if (!found) return;
  const now = found.text.offset ?? { dx: 0, dy: 0 };
  const score = moveFreeText(s.score, found.text.id, { dx: now.dx + dx, dy: now.dy + dy });
  if (score) apply({ score, selection: s.selection }, `free-nudge:${found.text.id}`);
  store.set({ freeText: found.text.id });
}

/** Move the selected mark a little (arrow keys). Presses in a row share one undo step. */
export function nudgeItem(dx: number, dy: number): void {
  const s = store.get();
  const item = parseItemKey(s.item);
  if (!item) return;
  const kind = GROUP_KINDS[item.group][0];
  if (verticalOnly(kind) && !dy) return;
  const score = moveItem(s.score, kind, item.owner, { dx, dy });
  if (score) apply({ score, selection: s.selection }, `item-nudge:${s.item}`);
  store.set({ item: s.item });
}

/** Take the selected mark off its note. */
export function deleteItem(): void {
  const s = store.get();
  const item = parseItemKey(s.item);
  if (!item) return;
  const score = removeItem(s.score, item.group, item.owner);
  if (score) apply({ score, selection: s.selection });
  store.set({ item: null });
}

// --- Percussion ---

/** The drum map of a staff, or null for a pitched one. */
export function kitOf(score: Score, partId: string | undefined): DrumKit | null {
  return drumKit(score.parts.find((p) => p.id === partId)?.instrument);
}
