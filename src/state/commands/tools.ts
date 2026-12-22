/** Theory tools (figured bass, Roman numerals, note names, checking, respelling) and arranging. */
import { keyAt, locate } from '../../model/score';
import type { Pitch, Score } from '../../model/types';
import { store, type NoteNamesMode } from '../store';
import { normalizeRange, rangeEach, type Range } from '../../model/range';
import { isQuarterTone } from '../../model/quarterTones';
import { partShift, toWritten as toWrittenFn } from '../../model/written';
import * as theory from '../../model/theory';
// Arrange: explode, reduce, transformations (a chunk of its own, fetched when first used)
import type * as Arrange from '../../model/arrange';
import { apply, applyRange, currentRange, notify, select, visiblePartIds } from './shared';
import { setTextDraft } from './text';

// --- Theory tools: figured bass, Roman numerals, note names, checking, respelling ------------------

/** Show letter names on the notes: off, inside the noteheads or beside them. */
export function setNoteNames(mode: NoteNamesMode): void {
  store.set({ noteNames: mode });
}

/** Colour the notes of voices 2 to 4 while editing, or draw them all black. */
export function toggleColourVoices(): void {
  store.set({ colourVoices: !store.get().colourVoices });
}

/** The Roman numeral for the chord sounding at the selected note or rest, in the key there (null if it is not a chord). */
function numeralHere(): string | null {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc) return null;
  return theory.suggestRoman(theory.soundingAt(s.score, loc.measureIdx, loc.tick, visiblePartIds(s)), keyAt(s.score, loc.measureIdx));
}

/** Suggest: name the chord at the cursor. While typing a numeral it fills the box; otherwise it writes the numeral. */
export function suggestNumeral(): void {
  const s = store.get();
  const numeral = numeralHere();
  if (!numeral) {
    const loc = locate(s.score, s.selection);
    if (loc && theory.soundingAt(s.score, loc.measureIdx, loc.tick, visiblePartIds(s)).some(isQuarterTone)) {
      notify('Chords with quarter-tones have no Roman numeral.');
      return;
    }
    notify('There is no chord here to name. Select a note where two or more notes sound together.');
    return;
  }
  if (s.textEntry?.kind === 'roman') {
    setTextDraft(numeral);
    return;
  }
  if (s.selection) apply(theory.setTheoryText(s.score, s.selection, 'roman', numeral));
}

/** Respell: each selected note (or every note of the passage) flips to its other spelling (C♯ ↔ D♭). */
export function respell(): void {
  const s = store.get();
  if (s.range) {
    const score = rangeEach(s.score, s.range, (events) => {
      for (const ev of events) ev.pitches = ev.pitches.map(theory.respellPitch);
    });
    if (!applyRange(score, s.range)) notify('There are no notes in the selection to respell.');
    return;
  }
  if (!s.selection) return;
  const result = theory.respellSelected(s.score, s.selection);
  if (!result) {
    notify('Select a note to respell.');
    return;
  }
  apply(result);
}

/** Respell for key: the passage (or the selected note) spelled to suit the key signature. */
export function respellToKey(): void {
  const s = store.get();
  const r = currentRange();
  if (!r) {
    notify('Select a note or a passage to respell.');
    return;
  }
  const score = theory.respellForKey(s.score, r);
  if (!score) {
    notify('The notes are already spelled for the key.');
    return;
  }
  if (s.range) applyRange(score, s.range);
  else apply({ score, selection: s.selection });
}

/** Note names as lyrics under the passage (the whole score when nothing is selected), in the first free verse. */
export function noteNamesAsLyrics(): void {
  const s = store.get();
  const range = s.range;
  const result = theory.noteNamesAsLyrics(s.score, range, (p, partIdx, measureIdx) => {
    // The name players read: written pitch for a transposing instrument.
    const part = s.score.parts[partIdx];
    return theory.noteName(toWrittenPitch(s.score, part.id, p, measureIdx, s.concertPitch));
  });
  if (!result) {
    notify(range ? 'There are no notes to name in the selection, or every verse is taken.' : 'There are no notes to name, or every verse is taken.');
    return;
  }
  if (range) applyRange(result.score, range);
  else apply({ score: result.score, selection: s.selection });
  notify(`Note names added as lyrics${result.verse > 1 ? `, verse ${result.verse}` : ''}${range ? '' : ' to the whole score'}.`);
}

function toWrittenPitch(score: Score, partId: string, p: Pitch, measureIdx: number, concert: boolean): Pitch {
  const t = partShift(score, partId, concert);
  return t ? toWrittenFn(p, t, keyAt(score, measureIdx)) : p;
}

/**
 * Check the passage (or the whole score as shown) for consecutive fifths and octaves, hidden ones
 * and ranges. `again` checks what was checked last (with new options) rather than the selection now.
 */
export function runCheck(options: theory.CheckOptions = store.get().check?.options ?? theory.DEFAULT_CHECKS, again = false): void {
  const s = store.get();
  const kept = again ? (s.check?.range ?? null) : s.range;
  const r = kept && normalizeRange(s.score, kept);
  const issues = theory.checkPartWriting(s.score, options, r, visiblePartIds(s));
  store.set({ check: { issues, options, scope: r ? 'passage' : 'score', range: r, focus: -1, hidden: false } });
}

/** Close the check: the list and its highlights go. */
export function clearCheck(): void {
  store.set({ check: null });
}

/** Turn the highlights of the last check off or on, keeping the list. */
export function toggleCheckHighlights(): void {
  const check = store.get().check;
  if (check) store.set({ check: { ...check, hidden: !check.hidden } });
}

/** Go to an issue of the check: select its last note and scroll there. */
export function goToIssue(index: number): void {
  const s = store.get();
  const check = s.check;
  const issue = check?.issues[index];
  if (!check || !issue) return;
  const target = [...issue.notes].reverse().find((n) => locate(s.score, n));
  if (target) select(target);
  store.set({ check: { ...check, focus: index, hidden: false } });
}

// --- Arrange: explode, reduce and transformations of a passage ---------------------------------
// Each is one undo step over the selected passage; the passage stays selected (moved to where the
// music now is) and any approximation is reported in a notice.

async function arrangeWith(run: (arrange: typeof Arrange, score: Score, r: Range) => Arrange.ArrangeResult | Arrange.ArrangeError): Promise<boolean> {
  if (!store.get().range) {
    notify('Select a passage first: press and hold a note (Shift + click with a mouse), then pick the last note.');
    return false;
  }
  let arrange: typeof Arrange;
  try {
    arrange = await import('../../model/arrange');
  } catch {
    notify('Arranging could not be loaded. Check the connection and try again.', 'error');
    return false;
  }
  const { score, range } = store.get();
  if (!range) return false;
  const res = run(arrange, score, range);
  if (typeof res === 'string') {
    notify(res, 'error');
    return false;
  }
  if (!applyRange(res.score, res.range)) return false;
  if (res.report) notify(res.report);
  return true;
}

/** Explode the chords of the passage's top staff over `targetIds`. */
export function explodePassage(targetIds: string[]): Promise<boolean> {
  return arrangeWith((arrange, score, r) => arrange.explode(score, r, targetIds));
}

/** Reduce the passage's staves onto one staff, or a piano's two (split at middle C). */
export function reducePassage(targetIds: string[]): Promise<boolean> {
  return arrangeWith((arrange, score, r) => arrange.reduce(score, r, targetIds));
}

export function invertPassage(opts: Arrange.InvertOptions): Promise<boolean> {
  return arrangeWith((arrange, score, r) => arrange.invert(score, r, opts));
}

export function retrogradePassage(rhythm: boolean): Promise<boolean> {
  return arrangeWith((arrange, score, r) => arrange.retrograde(score, r, rhythm));
}

/** Double (2) or halve (0.5) the note values of the passage. */
export function scalePassage(factor: 2 | 0.5): Promise<boolean> {
  return arrangeWith((arrange, score, r) => arrange.scaleValues(score, r, factor));
}

/** Move the passage by scale steps (the same as ↑ ↓ with a passage selected). */
export function diatonicPassage(steps: number): Promise<boolean> {
  return arrangeWith((arrange, score, r) => arrange.transposeDiatonic(score, r, steps));
}
