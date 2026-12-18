/** Everything the UI can ask the editor to do. Buttons, shortcuts and taps all come through here. */
import { chordPlayOn, chordPlaySettings, withChordPlay, type ChordPlay } from '../model/chordplay';
import { player } from '../audio/player';
import { clampSpeed, loopRange, type PracticeSettings } from '../audio/practice';
import { download, fileStem, readScoreFile } from '../io/files';
import type { ScoreFileHandle } from '../io/fileAccess';
import { forgetUnlistedFile, linkOpenedFile, pickScoreFile, saveScoreFile } from './saveFile';
import { barTicks, durTicks, type NoteValue } from '../model/durations';
import { markTarget, referencePitch, stepBar, stepPart, stepSelection } from '../model/cursor';
import * as edit from '../model/edit';
import type { EditResult } from '../model/edit';
import { exampleScore } from '../model/example';
import { fromDiatonic, nearestStep, spellMidi } from '../model/pitch';
import { capacityAt, eventAtTick, firstSelection, instrumentParts, keyAt, locate, newScore, pruneVoices, timeAt, type NewScoreOptions } from '../model/score';
import { voiceEvents } from '../model/voices';
import { addGrace as addGraceNote, deleteGrace, locateGrace, mainOf, setGraceAccidental, setGracePitch, setGraceSlash, setGraceValue, transposeGrace } from '../model/grace';
import { normalizeSpans, shortenSlur, toggleHairpin, toggleSlur } from '../model/spans';
import { nextAfter, normalizeGliss, toggleGliss } from '../model/gliss';
import * as structure from '../model/structure';
import { MAX_VERSES, setChordSymbol, setLyric, setTextMark, textAt, textStep, textTarget, verseKind, verseNo, type TextKind, type TextMarkKind } from '../model/text';
import { addFreeText, DEFAULT_STYLE, findFreeText, moveFreeText, removeFreeText, updateFreeText, type FreeTextPlace, type FreeTextStyle } from '../model/freetext';
import { cycleTremoloPair } from '../model/tremolo';
// Drag items: marks moved by hand.
import { GROUP_KINDS, moveItem, parseItemKey, pruneOffsets, removeItem, resetItem, resetOffsets, verticalOnly } from '../model/offsets';
// Properties panel
import { findOwner, setOffset, type ItemGroup } from '../model/offsets';
import type { Offset, OffsetKind } from '../model/types';
import { voicesOf } from '../model/voices';
import { rangeContains } from '../model/range';
import { eventTicks } from '../model/durations';
import { cyclePizz, cycleStringNo, cycleTremolo, nextTremolo, toggleHarmonic, toggleRehearsal } from '../model/textmarks';
import type { Articulation, BarMarker, Clef, DurationBase, Dynamic, GlissStyle, HairpinKind, Pitch, Score, Selection, Step, TimeSig, VoiceNo } from '../model/types';
import { clampPanelWidth, store, type EditorState, type Snapshot } from './store';
import { openInLibrary } from './scores';
// Bundle size: MusicXML, MIDI and ABC (export, and reading other apps' music on the clipboard) are
// chunks of their own, fetched when first used (see also readScoreFile).
import type { AbcResult } from '../io/abc';
import {
  clearPassage,
  clipOfScore,
  clipScore,
  copyRange,
  noteRange,
  normalizeRange,
  pasteClip,
  rangeArticulation,
  rangeDynamic,
  rangeEnds,
  rangeFrom,
  rangeLabel,
  rangeSemitones,
  rangeSpan,
  rangeSteps,
  rangeEach,
  repeatRange,
  wholeRange,
  type Clip,
  type Range,
} from '../model/range';
import { transposeScore, type Interval } from '../model/transpose';
import { displayScore, editShown, partShift, toConcert, toWritten as toWrittenFn, writtenKey } from '../model/written';
import type { PageSettings, StaffSizeId } from '../model/pages';
import * as layouts from '../model/layouts';
import { instrumentBlocks } from '../model/score';
// Nested tuplets
import { tupletStack, unsupportedNestings } from '../model/durations';
import type { HouseStyleId, SpacingId, TupletRef } from '../model/types';
import { cyclePedal, pedalOverRange } from '../model/pedal';
import { setGuitarOptions, setSlashes, type GuitarOptions } from '../model/guitar';
// Guitar techniques
import { isFretted, tuningOf } from '../model/guitar';
import { hasTech, stepPosition, techOnAll, toggleTech, type GuitarKey } from '../model/guitarTech';
import type { SlashKind } from '../model/types';
// Theory tools
import * as theory from '../model/theory';
import type { NoteNamesMode } from './store';
// Lines and ornaments
import * as lines from '../model/lines';
import { normalizeLines } from '../model/lines';
import type { OctaveLine } from '../model/types';
import { applyHead, drumEntry, drumKit, fitDrumNotes, gmSound, hasHead, setNotehead, soundPitch, type DrumKit } from '../model/percussion';
import type { NoteHead } from '../model/types';
import { withChannel, withMix, type ChannelMix, type ScoreMix } from '../model/mix';
import * as movements from '../model/movements';
// Arrange: explode, reduce, transformations (a chunk of its own, fetched when first used)
import type * as Arrange from '../model/arrange';
// Staves: cross-staff notes, cue notes and ossias.
import * as staves from '../model/staves';
import { dropOrphanOssias, isOssia, realParts } from '../model/staves';

// Score templates and filters
import { scoreFromTemplate, type ScoreTemplate, type TemplateChoices } from '../model/templates';
import * as filters from '../model/filters';

const HISTORY_LIMIT = 200;

/** The parts on screen: all of them, or the staves of the one instrument being viewed. */
export function visiblePartIds({ score, view }: Pick<EditorState, 'score' | 'view'>): string[] {
  const shown = instrumentParts(score.parts, view);
  // Staves: ossias are drawn over their staff, not as staves of their own.
  return realParts(shown.length ? shown : score.parts).map((p) => p.id);
}

function validSelection(score: Score, sel: Selection | null): Selection | null {
  if (!sel || !locate(score, sel)) return null;
  // A grace note that is gone (deleted, or undone) leaves its main note selected.
  return sel.grace && !locateGrace(score, sel) ? mainOf(sel) : sel;
}

/** Index of a part, or of the first part when it is not found. */
function partIndex(score: Score, partId: string | undefined): number {
  return Math.max(0, score.parts.findIndex((p) => p.id === partId));
}

/** Commit an edit: record an undo step, stop playback, keep the cursor somewhere sensible. */
// --- Performance mode: no edits while performing ------------------------------------------------
let editsLocked = false;
/** Performance mode locks the score: every edit is refused until it is unlocked. */
export function lockEdits(on: boolean): void {
  editsLocked = on;
}

function apply(result: EditResult | null, coalesce: string | null = null): boolean {
  if (!result || editsLocked) return false;
  const s = store.get();
  if (s.playing) stopPlayback();
  const merge = coalesce !== null && s.coalesce === coalesce;
  const past = merge ? s.past : [...s.past, { score: s.score, selection: s.selection }].slice(-HISTORY_LIMIT);
  // An edit may have removed one end of a slur or hairpin; drop the other end too.
  // Drag items: hand offsets of marks that have gone go too.
  const spanned = pruneOffsets(normalizeLines(normalizeSpans(result.score)));
  const selection = validSelection(spanned, result.selection) ?? validSelection(spanned, s.selection) ?? firstSelection(spanned);
  // A glissando whose next note became a rest goes too, unless it waits on the rest at the cursor.
  const score = pruneVoices(normalizeGliss(spanned, selection), selection);
  const view = s.view === 'all' || score.parts.some((p) => p.id === s.view) ? s.view : 'all';
  store.set({ score, selection, past, future: [], coalesce, view, ...NO_RANGE });
  return true;
}

function notify(text: string, kind: 'info' | 'error' = 'info'): void {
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
  store.set({ item: null, selection, score: pruneVoices(store.get().score, selection), coalesce: null, ...NO_RANGE, freeText: null });
}

/** Go back to an earlier (or forward to a later) snapshot; the history lists are already updated. */
function restore(snap: Snapshot, past: Snapshot[], future: Snapshot[]): void {
  if (editsLocked) return;
  if (store.get().playing) stopPlayback();
  const selection = validSelection(snap.score, snap.selection) ?? firstSelection(snap.score);
  // Playback mix: the mixer is a setting, not an edit, so undo keeps the current one.
  const mix = store.get().score.mix;
  const score = snap.score.mix === mix ? snap.score : { ...snap.score, mix };
  store.set({ score, selection, past, future, coalesce: null, ...NO_RANGE });
}

export function undo(): void {
  const s = store.get();
  const last = s.past[s.past.length - 1];
  if (last) restore(last, s.past.slice(0, -1), [{ score: s.score, selection: s.selection }, ...s.future]);
}

export function redo(): void {
  const s = store.get();
  const next = s.future[0];
  if (next) restore(next, [...s.past, { score: s.score, selection: s.selection }], s.future.slice(1));
}

// --- Notes -------------------------------------------------------------------------------------

function audition(pitches: Pitch[]): void {
  const { score, selection } = store.get();
  const part = score.parts.find((p) => p.id === selection?.partId);
  if (part) player.audition(pitches, part.instrument);
}

/** Play the selected note, so a changed pitch is heard. */
function auditionSelected(): void {
  const { score, selection } = store.get();
  const loc = locate(score, selection);
  const grace = locateGrace(score, selection);
  // Percussion: a notehead set on the whole note picks the drum sound too.
  if (loc) audition(grace ? grace.grace.pitches : loc.event.pitches.map((p) => (loc.event.head && !p.head ? { ...p, head: loc.event.head } : p)));
}

/** Commit an edit of the selected note or rest, if there is one. */
function editSelected(change: (score: Score, sel: Selection) => EditResult | null, coalesce?: string): boolean {
  const { score, selection } = store.get();
  return !!selection && apply(change(score, selection), coalesce);
}

/** Enter a pitch as it is shown on the staff (written pitch for a transposing part). */
function enterPitch(written: Pitch, forceChord = false, silent = false): void {
  const s = store.get();
  const sel = s.selection;
  if (!sel) return;
  // Percussion: the notehead (and so the sound) comes from the staff's drum map.
  const kit = kitOf(s.score, sel.partId);
  const pitch = kit ? drumEntry(kit, written) : written;
  const result = editShown(s.score, sel.partId, s.concertPitch, (score) =>
    sel.grace
      ? setGracePitch(score, sel, pitch)
      : s.chord || forceChord
        ? edit.toggleChordPitch(score, sel, pitch, s.value)
        : edit.enterNote(score, sel, [pitch], s.value),
  );
  if (apply(result) && !silent) audition(soundingAtSelection(s.score, sel, [pitch]));
}

/** Letter-name entry: the octave closest to the previous note, with the key signature's accidental. */
export function enterLetter(step: Step, addToChord = false): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection) return;
  // Measured on the staff as shown (an empty staff starts from its middle line, whatever it sounds).
  const near = referencePitch(displayScore(s.score, s.concertPitch), s.selection);
  enterPitch(nearestStep(step, near, shownKeyAt(s.score, s.selection.partId, loc.measureIdx)), addToChord);
}

/** A piano key or MIDI key: on a transposing part it means the written note, as in Sibelius. */
export function enterMidi(note: number): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection) return;
  // Percussion: on a drum staff a MIDI key is a General MIDI drum sound, where the kit has it.
  const kit = kitOf(s.score, s.selection.partId);
  const sound = kit && gmSound(kit, note);
  // Lines and ornaments: under an 8va the key played is the pitch that sounds, so it is written an octave lower.
  const shift = lines.octaveShiftAt(s.score, s.selection) * 12;
  enterPitch(sound ? soundPitch(sound) : spellMidi(note - shift, shownKeyAt(s.score, s.selection.partId, loc.measureIdx)));
}

// --- Microphone input: a sung or played note at the cursor -------------------------------------

/**
 * A note heard through the microphone (sounding pitch) written at the cursor with the note value
 * chosen, like typing a letter. Not auditioned: the microphone would hear it. A transposing part
 * shown at written pitch gets the written note; under an 8va the note is written an octave lower,
 * as for a MIDI key. Returns false when there is nowhere to write it.
 */
export function enterHeardPitch(sounding: number): boolean {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection || s.selection.grace) return false;
  const shift = partShift(s.score, s.selection.partId, s.concertPitch)?.semitones ?? 0;
  const octave = lines.octaveShiftAt(s.score, s.selection) * 12;
  const shown = sounding - shift - octave;
  enterPitch(spellMidi(shown, shownKeyAt(s.score, s.selection.partId, loc.measureIdx)), false, true);
  return true;
}

// --- Transposing instruments: what is shown is written pitch, what is stored is sounding pitch ---

/** The key signature shown on a part's staff in a bar. */
function shownKeyAt(score: Score, partId: string, measureIdx: number): number {
  // Percussion: no key signature, so letters write plain notes.
  if (kitOf(score, partId)) return 0;
  return writtenKey(keyAt(score, measureIdx), partShift(score, partId, store.get().concertPitch)).key;
}

function soundingAtSelection(score: Score, sel: Selection, pitches: Pitch[]): Pitch[] {
  const t = partShift(score, sel.partId, store.get().concertPitch);
  const key = keyAt(score, locate(score, sel)?.measureIdx ?? 0);
  // Lines and ornaments: a note entered under an octave line sounds an octave (or two) away.
  const octaves = lines.octaveShiftAt(score, sel);
  return pitches.map((p) => toConcert(p, t, key)).map((p) => (octaves ? { ...p, octave: p.octave + octaves } : p));
}

/** Like editSelected, with the change made on the pitch shown (written pitch for a transposing part). */
function editSelectedShown(change: (score: Score, sel: Selection) => EditResult | null, coalesce?: string): boolean {
  const { score, selection, concertPitch } = store.get();
  return !!selection && apply(editShown(score, selection.partId, concertPitch, (shown) => change(shown, selection)), coalesce);
}

/** Show the score at sounding pitch, or transposing parts at written pitch. */
export function toggleConcertPitch(): void {
  store.set({ concertPitch: !store.get().concertPitch });
}

export function enterRest(): void {
  const { value, selection } = store.get();
  if (selection?.grace) return;
  editSelected((score, sel) => edit.enterRest(score, sel, value));
}

export function deleteSelected(): void {
  // Text leftovers: a selected staff or system text goes first.
  const freeId = store.get().freeText;
  if (freeId) return deleteFreeText(freeId);
  // Drag items: a selected mark goes before the note.
  if (store.get().item) return deleteItem();
  if (store.get().range) return deleteRange();
  // Filters: Delete removes just what the filter picked.
  if (store.get().filtered) return deleteFilteredSelection();
  editSelected((score, sel) => (sel.grace ? deleteGrace(score, sel) : edit.deleteEvent(score, sel)));
}

/** Pick a note value. It applies to the selected note straight away and to notes entered next. */
export function chooseBase(base: DurationBase): void {
  const value: NoteValue = { base, dots: 0 };
  if (store.get().selection?.grace) {
    // On a grace note the value keys change the grace note only, not what gets written next.
    editSelected((score, sel) => setGraceValue(score, sel, base));
    return;
  }
  store.set({ value });
  editSelected((score, sel) => edit.setValue(score, sel, value));
}

export function toggleDot(): void {
  const s = store.get();
  if (s.selection?.grace) return;
  const loc = locate(s.score, s.selection);
  if (loc && s.selection && loc.event.pitches.length) {
    const value: NoteValue = { base: loc.event.base, dots: loc.event.dots ? 0 : 1 };
    store.set({ value });
    apply(edit.setValue(s.score, s.selection, value));
  } else {
    store.set({ value: { base: s.value.base, dots: s.value.dots ? 0 : 1 } });
  }
}

export function accidental(alter: number): void {
  const { score, selection } = store.get();
  if (selection && kitOf(score, selection.partId)) {
    notify('Notes on a percussion staff have no sharps or flats.');
    return;
  }
  if (editSelectedShown((score, sel) => (sel.grace ? setGraceAccidental(score, sel, alter) : edit.setAccidental(score, sel, alter)))) auditionSelected();
}

export function tie(): void {
  editSelected(edit.toggleTie);
}

/** Slur key: start a slur, stretch it by a note, or (on its first note) remove it. */
export function slur(): void {
  if (store.get().range) return spanOverRange('slur');
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection) return;
  if (!loc.event.pitches.length) {
    notify('Select the note where the slur should start.');
    return;
  }
  if (!apply(toggleSlur(s.score, s.selection))) notify('There is no later note in this part to slur to.');
}

export function slurShorter(): void {
  editSelected(shortenSlur);
}

/**
 * Tuplet keys: make a tuplet of that many notes at the cursor. On a note in a tuplet of the same
 * size, that tuplet is removed; in a tuplet of another size, the new one goes inside it (nested).
 * `nest` always nests, so a triplet can go inside a triplet.
 */
export function tuplet(actual = 3, nest = false): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection) return;
  const stack = tupletStack(loc.event);
  const removing = !nest && stack.some((r) => r.actual === actual);
  const base = loc.event.pitches.length ? loc.event.base : s.value.base;
  const run = nest ? edit.nestTuplet : edit.toggleTuplet;
  if (!apply(run(s.score, s.selection, s.value, actual))) {
    notify(tupletMessage(edit.tupletProblem(s.score, s.selection, s.value, actual, nest), actual, stack));
    return;
  }
  // The next notes typed should fill the tuplet's slots.
  if (!removing) store.set({ value: { base, dots: 0 } });
}

/** Shift + P: a triplet inside the tuplet at the cursor, even inside a triplet. */
export function nestTuplet(actual = 3): void {
  tuplet(actual, true);
}

// --- Nested tuplets: why a tuplet key did nothing ---
function tupletMessage(problem: edit.TupletProblem | null, actual: number, stack: TupletRef[]): string {
  if (problem === 'deep') return 'Tuplets nest two deep at most. Press a tuplet key again on a note to remove its tuplet.';
  if (problem === 'ratio') {
    const pairs = unsupportedNestings().map(([outer, inner]) => `${inner} in ${outer}`);
    return `A ${actual} cannot go inside a ${stack[stack.length - 1]?.actual ?? actual}: its notes would not land on exact ticks. Pairs that cannot nest: ${pairs.join(', ')}.`;
  }
  if (stack.length) return 'A tuplet of this note value does not fit in the rest of the tuplet. Choose a shorter value or an earlier note.';
  return 'A tuplet of this note value does not fit in the rest of the bar. Choose a shorter value or an earlier beat.';
}

/** Like editSelected, for marks: on a rest it explains that `what` goes on a note instead. Null when nothing is selected. */
/** Marks go on the selected note, or the note just written when the cursor has moved on to a rest. */
function markSelected(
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

export function articulation(mark: Articulation): void {
  if (store.get().range) return editRange((score, r) => rangeArticulation(score, r, mark));
  if (store.get().filtered) return articulateFilteredSelection(mark);
  markSelected('an articulation', (score, sel) => edit.toggleArticulation(score, sel, mark));
}

export function dynamic(level: Dynamic): void {
  if (store.get().range) return editRange((score, r) => rangeDynamic(score, r, level));
  markSelected('a dynamic', (score, sel) => edit.setDynamic(score, sel, level));
}

/** Hairpin keys work like the slur key: start, stretch note by note, or remove from the first note. */
export function hairpin(kind: HairpinKind): void {
  if (store.get().range) return spanOverRange('hairpin', kind);
  if (markSelected('a hairpin', (score, sel) => toggleHairpin(score, sel, kind), false) === false) {
    notify('There is no later note in this part for the hairpin to reach.');
  }
}

// --- Glissando ---
/** Glissando keys: a line to the next note; again to remove it, or the other key to switch style. */
export function gliss(style: GlissStyle = 'straight'): void {
  const { score, selection } = store.get();
  const next = nextAfter(score, markTarget(score, selection));
  // It may wait on the rest at the cursor for the next note to be written, but not on any other rest.
  if (next && !next.pitches.length && next.id !== selection?.eventId) {
    notify('A glissando goes to the very next note, but a rest comes next. Write a note there first.');
    return;
  }
  if (markSelected('a glissando', (s, sel) => toggleGliss(s, sel, style)) === false) {
    notify('A glissando needs a next note in this voice to go to.');
  }
}

/** Put the cursor in voice 1 to 4 at the same moment (Alt+1 to Alt+4 in Sibelius). */
export function setVoice(voice: VoiceNo): void {
  const s = store.get();
  const result = s.selection && edit.setVoice(s.score, s.selection, voice);
  // Opening an empty voice only gives the cursor somewhere to be, so it is not an undo step.
  if (result) store.set({ score: result.score, selection: result.selection, coalesce: null });
}

export function nudge(steps: number): void {
  // Text leftovers: ↑ ↓ move a selected staff or system text half a space (Ctrl: two spaces).
  if (store.get().freeText) return nudgeFreeText(0, steps > 0 ? (steps > 1 ? -2 : -0.5) : steps < -1 ? 2 : 0.5);
  // Drag items: ↑ ↓ move a selected mark a quarter of a space (Ctrl: two spaces).
  if (store.get().item) return nudgeItem(0, steps > 0 ? (steps > 1 ? -2 : -0.25) : steps < -1 ? 2 : 0.25);
  // Percussion: notes moved on a drum staff take the notehead of the sound they land on.
  const fit = (score: Score | null, ids: string[]) => (score ? fitDrumNotes(score, ids) : null);
  if (store.get().range) return editRange((score, r) => fit(rangeSteps(score, r, steps), r.partIds), 'range-nudge');
  // Filters: ↑ ↓ move only the filtered notes.
  if (store.get().filtered) return nudgeFiltered(steps);
  const { selection } = store.get();
  if (!selection) return;
  const change = (score: Score, sel: Selection) => {
    const result = sel.grace ? transposeGrace(score, sel, steps) : edit.transpose(score, sel, steps);
    return result && { ...result, score: fitDrumNotes(result.score, [sel.partId]) };
  };
  if (editSelectedShown(change, `nudge:${selection.grace ?? selection.eventId}`)) auditionSelected();
}

// --- Grace notes -------------------------------------------------------------------------------

/**
 * Grace keys: add a grace note before the selected note (or the note just written) and select it,
 * so a letter or piano key sets its pitch. Again adds the next one of a run. On a grace note of the
 * other kind, the key switches the group between acciaccatura (slashed) and appoggiatura.
 */
export function addGrace(slash: boolean): void {
  const { score, selection } = store.get();
  const graced = locateGrace(score, selection);
  if (graced && selection && !!graced.loc.event.graces?.[0].slash !== slash) {
    apply(setGraceSlash(score, selection, slash));
    return;
  }
  const target = graced ? selection : markTarget(score, selection);
  if (!target) {
    notify('Select a note to put a grace note before.');
    return;
  }
  if (apply(addGraceNote(score, target, slash))) auditionSelected();
}

// --- Cursor ------------------------------------------------------------------------------------

function ensureSelection(): Selection | null {
  const s = store.get();
  if (s.selection) return s.selection;
  select(firstSelection(s.score, partIndex(s.score, visiblePartIds(s)[0])));
  return null;
}

export function move(dir: 1 | -1): void {
  if (store.get().freeText) return nudgeFreeText(dir * 0.5, 0);
  // Drag items: ← → move a selected mark a quarter of a space.
  if (store.get().item) return nudgeItem(dir * 0.25, 0);
  const sel = ensureSelection();
  if (!sel) return;
  const next = stepSelection(store.get().score, sel, dir);
  if (next) select(next);
}

/** Marks go on notes. When the cursor waits on a rest just after a note, as it does after entry, step back onto that note. */
export function moveBar(dir: 1 | -1): void {
  // Drag items: Ctrl + ← → move a selected mark two spaces.
  if (store.get().item) return nudgeItem(dir * 2, 0);
  const sel = ensureSelection();
  if (!sel) return;
  const next = stepBar(store.get().score, sel, dir);
  if (next) select(next);
}

export function moveStaff(dir: 1 | -1): void {
  const sel = ensureSelection();
  if (!sel) return;
  const s = store.get();
  const next = stepPart(s.score, sel, dir, visiblePartIds(s));
  if (next) select(next);
}

export interface ScoreTap {
  partId: string;
  measureIdx: number;
  eventId: string;
  /** Staff position tapped, as a diatonic index (see pitch.ts). */
  diatonic: number;
  /** How far across the bar's note area the tap landed, 0 to 1. */
  across: number;
  /** The grace note tapped, if any. */
  grace?: string;
}

/** A tap on the score selects; in Write mode a tap on a rest places a note there and keeps it selected. */
export function tapScore(tap: ScoreTap): void {
  const s = store.get();
  const selection: Selection = { partId: tap.partId, eventId: tap.eventId, ...(tap.grace ? { grace: tap.grace } : {}) };
  const loc = locate(s.score, selection);
  if (!loc) return;
  if (!s.pencil || loc.event.pitches.length) {
    select(selection);
    return;
  }
  // The tap is on the staff as shown: written pitch for a transposing part.
  const key = shownKeyAt(s.score, tap.partId, tap.measureIdx);
  const tapKit = kitOf(s.score, tap.partId);
  const pitch = tapKit ? drumEntry(tapKit, fromDiatonic(tap.diatonic, 0)) : fromDiatonic(tap.diatonic, key);
  if (pitch.octave < 0 || pitch.octave > 8) return;
  let tick = loc.tick;
  if (loc.event.measureRest) {
    // An empty bar has one target, so use where the tap fell to choose the beat.
    const time = timeAt(s.score, tap.measureIdx);
    const beat = barTicks(time) / time.beats;
    // A pickup bar is shorter: its beats are counted from where it ends.
    const cap = capacityAt(s.score, tap.measureIdx);
    const shift = (barTicks(time) - cap) % beat;
    const latest = Math.max(0, cap - durTicks(s.value.base, s.value.dots));
    const onBeat = (t: number) => Math.max(0, Math.floor((t + shift) / beat) * beat - shift);
    tick = Math.min(onBeat(tap.across * cap), onBeat(latest));
  }
  const result = editShown(s.score, tap.partId, s.concertPitch, (score) =>
    edit.enterNoteAt(score, tap.partId, tap.measureIdx, tick, [pitch], s.value, false, loc.voice),
  );
  if (apply(result)) audition(soundingAtSelection(s.score, selection, [pitch]));
}

export function togglePencil(): void {
  store.set({ pencil: !store.get().pencil });
}

export function toggleChord(): void {
  store.set({ chord: !store.get().chord });
}

export function togglePiano(): void {
  store.set({ showPiano: !store.get().showPiano });
}

// --- Desktop layout: the docked side panel (View > Keypad panel) ---
/** Show or hide the side panel with the keypad (and Properties) on desktop. */
export function toggleSidePanel(): void {
  store.set({ sidePanel: !store.get().sidePanel });
}

/** The side panel's width, dragged at its edge (kept between SIDE_PANEL_MIN and SIDE_PANEL_MAX). */
export function setSidePanelWidth(width: number): void {
  store.set({ sidePanelWidth: clampPanelWidth(width) });
}

export function setView(view: string): void {
  const s = store.get();
  const ids = visiblePartIds({ score: s.score, view });
  const selection = s.selection && ids.includes(s.selection.partId) ? s.selection : firstSelection(s.score, partIndex(s.score, ids[0]));
  store.set({ view, selection, ...NO_RANGE });
}

export function setZoom(zoom: number): void {
  store.set({ zoom: Math.max(0.5, Math.min(2, Math.round(zoom * 20) / 20)) });
}

/** Ctrl + = / Ctrl + - / Ctrl + 0: the same steps as the zoom buttons, and back to 100%. */
export function zoomIn(): void {
  setZoom(store.get().zoom + 0.1);
}
export function zoomOut(): void {
  setZoom(store.get().zoom - 0.1);
}
export function resetZoom(): void {
  setZoom(1);
}

// --- Score details, bars, parts ----------------------------------------------------------------

export function setMeta(patch: Partial<Pick<Score, 'title' | 'composer' | 'tempo'>>): void {
  const s = store.get();
  const score = { ...s.score, ...patch };
  if (patch.tempo !== undefined) score.tempo = Math.max(20, Math.min(300, Math.round(patch.tempo) || 96));
  apply({ score, selection: s.selection }, `meta:${Object.keys(patch).join()}`);
}

function selectedBar(): number {
  const s = store.get();
  return locate(s.score, s.selection)?.measureIdx ?? 0;
}

export function addBarAtEnd(): void {
  apply(edit.appendBars(store.get().score, 1));
}

export function insertBarBefore(): void {
  apply(edit.insertBar(store.get().score, selectedBar()));
}

export function deleteSelectedBar(): void {
  const s = store.get();
  const bar = selectedBar();
  const result = edit.deleteBar(s.score, bar);
  if (!result) return;
  result.selection = firstSelection(result.score, partIndex(s.score, s.selection?.partId), Math.min(bar, result.score.bars.length - 1));
  apply(result);
}

export function setTimeAtSelection(time: TimeSig): void {
  apply(edit.setTime(store.get().score, selectedBar(), time));
}

export function setKeyAtSelection(key: number): void {
  apply(edit.setKey(store.get().score, selectedBar(), key));
}

export function addInstrument(id: string): void {
  apply(edit.addInstrument(store.get().score, id));
}

export function removePart(partId: string): void {
  const res = edit.removePart(store.get().score, partId);
  // Staves: an ossia goes with its staff, and doesn't count as an instrument.
  const kept = res && dropOrphanOssias(res.score);
  if (!res || !kept || !realParts(kept.parts).length || !apply({ score: kept, selection: firstSelection(kept) })) notify('A score needs at least one instrument.');
}

export function renamePart(partId: string, name: string): void {
  apply(edit.renamePart(store.get().score, partId, name), `rename:${partId}`);
}

export function movePart(partId: string, dir: 1 | -1): void {
  apply(edit.movePart(store.get().score, partId, dir));
}

export function setClef(partId: string, clef: Clef): void {
  apply(edit.setClef(store.get().score, partId, clef));
}

export function toggleMute(partId: string): void {
  apply(edit.toggleMute(store.get().score, partId));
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

// --- Pause and resume: Space stops where the music is and the next Space carries on from there ---
/** Where a pause left off: the note the cursor was put on, and the exact bar and tick reached. */
let resumeAt: { selection: Selection; measureIdx: number; tick: number } | null = null;

/** Paused rather than stopped: the last playback ended with a pause (Media Session shows "paused"). */
export function isPaused(): boolean {
  return resumeAt !== null && !store.get().playing;
}

function startPlayback(fromStart = false): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  const r = resumeAt;
  resumeAt = null;
  // Still on the note a pause put the cursor on: carry on from the very beat reached.
  const resuming = !fromStart && r && loc && s.selection?.eventId === r.selection.eventId && s.selection.partId === r.selection.partId && !s.selection.grace && loc.measureIdx === r.measureIdx;
  if (resuming) startPlaybackAt(r.measureIdx, r.tick);
  else startPlaybackAt(fromStart ? 0 : (loc?.measureIdx ?? 0));
}

/** Pause: stop, and put the cursor on the note sounding at the playhead so Play carries on from there. */
export function pausePlayback(): void {
  const s = store.get();
  const head = s.playhead;
  stopPlayback();
  const now = store.get();
  // A recording take writes its own score and cursor when it stops; leave those alone.
  if (!head || now.score !== s.score || !s.score.bars[head.measureIdx]) return;
  const visible = visiblePartIds(s);
  const partId = s.selection && visible.includes(s.selection.partId) ? s.selection.partId : visible[0];
  const partIdx = partIndex(s.score, partId);
  const voice = locate(s.score, s.selection)?.voice ?? 1;
  const ev = eventAtTick(s.score, partIdx, head.measureIdx, head.tick, voice) ?? eventAtTick(s.score, partIdx, head.measureIdx, head.tick);
  if (!ev) return;
  const selection = { partId: s.score.parts[partIdx].id, eventId: ev.id };
  select(selection);
  resumeAt = { selection, measureIdx: head.measureIdx, tick: head.tick };
}

/** Space and Play: pause while playing, otherwise play (resuming where a pause left off). */
export function togglePlayback(): void {
  if (store.get().playing) pausePlayback();
  else startPlayback();
}

export function rewind(): void {
  const s = store.get();
  const wasPlaying = s.playing;
  if (wasPlaying) stopPlayback();
  // Movements: back to the start of the movement (from its first bar, to the start of the score).
  const bar = locate(s.score, s.selection)?.measureIdx ?? 0;
  const mv = movements.movementAt(s.score, bar);
  const to = bar > mv.first ? mv.first : 0;
  select(firstSelection(s.score, partIndex(s.score, s.selection?.partId ?? visiblePartIds(s)[0]), to));
  if (wasPlaying) startPlaybackAt(to);
}

// --- Practice: speed, loop, metronome, count-in, solo -----------------------------------------

let practiceRestart: number | null = null;

/** Change practice settings. While playing, playback picks them up from the bar it is in. */
export function setPractice(patch: Partial<PracticeSettings>): void {
  const s = store.get();
  const next = { ...s.practice, ...patch };
  if (patch.speed !== undefined) next.speed = clampSpeed(patch.speed);
  store.set({ practice: next });
  if (!s.playing) return;
  // Wait for a slider to settle before restarting, so dragging does not stutter.
  if (practiceRestart !== null) window.clearTimeout(practiceRestart);
  practiceRestart = window.setTimeout(() => {
    practiceRestart = null;
    const now = store.get();
    if (!now.playing) return;
    const bar = now.playhead?.measureIdx ?? 0;
    player.stop();
    startPlaybackAt(bar);
  }, 250);
}

/** Start playback at a bar (a loop starts at its own first bar), or, resuming a pause, at `tick` of the bar. */
function startPlaybackAt(bar: number, tick?: number): void {
  const s = store.get();
  const loop = s.practice.loop ? loopRange(s.score, s.practice.loopFrom, s.practice.loopTo) : null;
  const resume = tick !== undefined && (!loop || (bar >= loop.from && bar <= loop.to));
  const startBar = loop && !resume ? loop.from : bar;
  store.set({ playing: true, playhead: { time: 0, measureIdx: startBar, tick: resume ? tick : 0 } });
  player.play(
    s.score,
    bar,
    (playhead) => store.set({ playhead }),
    () => store.set({ playing: false, playhead: null }),
    s.practice,
    resume ? tick : undefined,
  );
}

/** Loop bars `from` to `to` (0-based), and turn the loop on. */
export function setLoopBars(from: number, to: number): void {
  const range = loopRange(store.get().score, from, to);
  setPractice({ loop: true, loopFrom: range.from, loopTo: range.to });
}

/** Hear an instrument alone (with others already soloed), or take it out of the solo. */
export function toggleSolo(partId: string): void {
  const { solo } = store.get().practice;
  setPractice({ solo: solo.includes(partId) ? solo.filter((id) => id !== partId) : [...solo, partId] });
}

// --- Files -------------------------------------------------------------------------------------

/** Add a score to the library and open it. With the library off, replace the open score (it stays one undo away). */
function openScore(score: Score, message?: string): void {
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

export function createScore(opts: NewScoreOptions): void {
  openScore(newScore(opts));
}

// --- Score templates ---
/** A new score from a template (src/model/templates.ts), with the New score dialog's choices on top. */
export function createFromTemplate(template: ScoreTemplate, choices: TemplateChoices): void {
  openScore(scoreFromTemplate(template, choices));
}

export function openExample(): void {
  openScore(exampleScore());
}

export async function openFile(): Promise<void> {
  const picked = await pickScoreFile('.musicxml,.xml,.mxl,.mid,.midi,.json,.abc,.pdf,application/pdf,audio/midi,audio/x-midi,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml,application/json,text/vnd.abc');
  if (!picked) return;
  await openScoreFile(picked.file, picked.handle);
}

/**
 * Open a score file (picked, dropped on the window, or opened from the system) as a new score in the
 * library. With its handle, a Cadenza file is then saved back to with Ctrl+S (src/state/saveFile.ts).
 */
export async function openScoreFile(file: File, handle?: ScoreFileHandle): Promise<void> {
  // A PDF is read page by page: the notice shows how far it has got, with Cancel.
  const abort = new AbortController();
  let pdf: Parameters<typeof readScoreFile>[1];
  // MusicXML is read in a worker too: the same notice shows if it takes more than a moment (a long score).
  let busy: number | undefined;
  if (/\.(mxl|musicxml|xml)$/i.test(file.name)) {
    pdf = { signal: abort.signal };
    busy = window.setTimeout(() => store.set({ notice: { text: `Reading ${file.name}…`, kind: 'info', actions: [{ label: 'Cancel', run: () => abort.abort() }] } }), 400);
  } else if (/\.pdf$/i.test(file.name)) {
    const actions = [{ label: 'Cancel', run: () => abort.abort() }];
    let shown: EditorState['notice'] = { text: `Reading ${file.name}…`, kind: 'info', actions };
    store.set({ notice: shown });
    pdf = {
      signal: abort.signal,
      onProgress: (done, of) => {
        if (store.get().notice !== shown) return;
        shown = { text: `Reading ${file.name}… page ${done} of ${of}`, kind: 'info', actions };
        store.set({ notice: shown });
      },
    };
  }
  try {
    const { score, warnings } = await readScoreFile(file, pdf);
    openScore(score, warnings.length ? `Opened with changes: ${warnings.join(' ')}` : `Opened ${file.name}.`);
    linkOpenedFile(file, handle);
  } catch (err) {
    if (abort.signal.aborted) notify(`Stopped reading ${file.name}.`);
    else notify(err instanceof Error ? err.message : 'This file could not be opened.', 'error');
  } finally {
    window.clearTimeout(busy);
  }
}

/** Save the score as a Cadenza file: back to its own file where the browser allows that, else a download. */
export function saveFile(): Promise<void> {
  return saveScoreFile(false);
}

/** Save the score to a file chosen now (where the browser can write files; elsewhere the same as saveFile). */
export function saveFileAs(): Promise<void> {
  return saveScoreFile(true);
}

/** Render the whole score to a WAV file with the playback instruments (with progress and Cancel; see exportCommands.ts). */
export async function exportAudio(): Promise<void> {
  const { exportAudioAs } = await import('./exportCommands');
  await exportAudioAs({ format: 'wav', kbps: 0 });
}

export async function exportMusicXml(): Promise<void> {
  const { score } = store.get();
  const { toMusicXml } = await import('../io/musicxmlExport');
  download(`${fileStem(score)}.musicxml`, toMusicXml(score), 'application/vnd.recordare.musicxml+xml');
  // Staves: MusicXML has no ossia staves.
  if (score.parts.some(isOssia)) notify('Exported MusicXML. Ossia staves are left out: MusicXML has no way to show them.');
}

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
  apply(textEdit(s.score, sel, entry.kind, entry.draft, hyphen));
  const now = store.get();
  const next = move && now.selection ? textStep(now.score, now.selection, entry.kind, move) : null;
  if (!next) {
    store.set({ textEntry: null });
    return;
  }
  select(next);
  store.set({ textEntry: { kind: entry.kind, draft: textAt(now.score, next, entry.kind) } });
}

/** Set the text of one kind (a lyric, chord symbol, tempo text...) at a note or rest; empty text removes it. */
function textEdit(score: Score, sel: Selection, kind: TextKind, text: string, hyphen = false): EditResult | null {
  if (kind === 'lyric') return setLyric(score, sel, text, hyphen);
  if (kind === 'chord') return setChordSymbol(score, sel, text);
  if (kind === 'figured' || kind === 'roman') return theory.setTheoryText(score, sel, kind, text);
  return setTextMark(score, sel, kind, text, hyphen);
}

// --- Text and string markings --------------------------------------------------------------------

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

/** The note to mark, or for pizz./arco the rest under the cursor when there is no note to take it. */
function stringTarget(allowRest: boolean): Selection | null {
  const { score, selection } = store.get();
  return markTarget(score, selection) ?? (allowRest && locate(score, selection) ? selection : null);
}

function markString(what: string, change: (score: Score, sel: Selection) => EditResult | null, allowRest = false): void {
  const { score, selection } = store.get();
  const target = stringTarget(allowRest);
  if (!target) {
    notify(`Select a note to put ${what} on.`);
    return;
  }
  const result = change(score, target);
  if (result && target !== selection) result.selection = selection;
  apply(result);
}

/** Pizz./arco key: pizz., then arco, then neither. */
export function pizzArco(): void {
  const r = store.get().range;
  if (r) {
    const score = store.get().score;
    const partIdx = score.parts.findIndex((p) => p.id === r.partIds[0]);
    if (partIdx < 0) return;
    const first = eventAtTick(score, partIdx, r.fromBar, r.fromTick);
    applyRange(cyclePizz(score, { partId: r.partIds[0], eventId: first.id })?.score ?? null, r);
    return;
  }
  markString('pizz. or arco', cyclePizz, true);
}

// --- Pedalling ---

/**
 * Pedal key: on a note or rest, steps its mark through Ped., *, * Ped. (change) and none. On a
 * passage, presses the pedal at its start and lets it go where it ends (again to take them off),
 * on the passage's lowest staff (the left hand of a piano).
 */
export function pedal(): void {
  const r = store.get().range;
  if (r) {
    const score = store.get().score;
    const partIdx = score.parts.findIndex((p) => p.id === r.partIds[r.partIds.length - 1]);
    if (partIdx < 0) return;
    applyRange(pedalOverRange(score, partIdx, r.fromBar, r.fromTick, r.toBar, r.toTick), r);
    return;
  }
  markString('a pedal mark', cyclePedal, true);
}

export function harmonic(): void {
  if (store.get().range) {
    return editRange((score, r) =>
      rangeEach(score, r, (events) => {
        const off = events.every((e) => e.harmonic);
        for (const e of events) {
          if (off) delete e.harmonic;
          else e.harmonic = true;
        }
      }),
    );
  }
  markString('a harmonic', toggleHarmonic);
}

/** Tremolo key: one, two, three slashes, then none. */
export function tremolo(): void {
  if (store.get().range) {
    return editRange((score, r) =>
      rangeEach(score, r, (events) => {
        const next = nextTremolo(events[0]?.tremolo);
        for (const e of events) {
          if (next) e.tremolo = next;
          else delete e.tremolo;
        }
      }),
    );
  }
  markString('a tremolo', cycleTremolo);
}

/** String number key: strings 1 to 4, circled, then none. */
export function stringNumber(): void {
  markString('a string number', cycleStringNo);
}

/** Rehearsal mark at the selected bar (Alt+R): the next letter, or off again. */
export function rehearsalMark(): void {
  const s = store.get();
  const bar = s.range ? s.range.fromBar : locate(s.score, s.selection)?.measureIdx;
  if (bar === undefined) {
    notify('Select a note or bar for the rehearsal mark.');
    return;
  }
  const result = toggleRehearsal(s.score, bar);
  if (s.range) applyRange(result?.score ?? null, s.range);
  else if (result) apply({ ...result, selection: s.selection });
}

// --- MIDI ----------------------------------------------------------------------------------------

export async function exportMidi(): Promise<void> {
  const { score } = store.get();
  const { toMidi } = await import('../io/midi');
  download(`${fileStem(score)}.mid`, toMidi(score), 'audio/midi');
}

/**
 * Keys played on a MIDI keyboard: one key writes that note at the cursor, like a piano-key tap;
 * keys pressed together write a chord (one undo step) and move on.
 */
export function enterMidiChord(notes: number[]): void {
  const s = store.get();
  if (!notes.length || s.textEntry) return;
  // A grace note, or chord mode, takes one pitch at a time.
  if (notes.length === 1 || s.selection?.grace || s.chord) {
    for (const n of notes) enterMidi(n);
    return;
  }
  const loc = locate(s.score, s.selection);
  if (!loc || !s.selection) return;
  const sel = s.selection;
  const key = shownKeyAt(s.score, sel.partId, loc.measureIdx);
  const pitches = [...new Set(notes)].sort((a, b) => a - b).map((n) => spellMidi(n, key));
  if (apply(editShown(s.score, sel.partId, s.concertPitch, (score) => edit.enterNote(score, sel, pitches, s.value)))) {
    audition(soundingAtSelection(s.score, sel, pitches));
  }
}

// --- Bar structure: repeats, endings, markers, clef changes, pickup ---------------------------------

export function setBarlineAtSelection(kind: structure.BarlineKind): void {
  apply(structure.setBarline(store.get().score, selectedBar(), kind));
}

export function setRepeatTimesAtSelection(times: number): void {
  apply(structure.setRepeatTimes(store.get().score, selectedBar(), times), `repeat-times:${selectedBar()}`);
}

export function setEndingAtSelection(numbers: number[], length: number): void {
  apply(structure.setEnding(store.get().score, selectedBar(), numbers, length));
}

export function setMarkerAtSelection(marker: BarMarker | null): void {
  apply(structure.setMarker(store.get().score, selectedBar(), marker));
}

/**
 * The selected staff changes clef from the selected note onwards: at the start of its bar when the
 * note is the first in the bar, otherwise in the middle of the bar, just before the note.
 */
export function setClefAtSelection(partId: string, clef: Clef): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  const tick = loc && s.score.parts[loc.partIdx]?.id === partId ? loc.tick : 0;
  apply(structure.setClefFrom(s.score, partId, selectedBar(), clef, tick));
}

/** Take the mid-bar clef change at the selected note off its staff. */
export function removeClefChangeAtSelection(): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc) return;
  apply(structure.removeClefChange(s.score, s.score.parts[loc.partIdx].id, loc.measureIdx, loc.tick));
}

/** Add a jump or marker to the selected bar (a bar may hold several). */
export function addMarkerAtSelection(marker: BarMarker): void {
  apply(structure.addMarker(store.get().score, selectedBar(), marker));
}

export function removeMarkerAtSelection(marker: BarMarker): void {
  apply(structure.removeMarker(store.get().score, selectedBar(), marker));
}

export function setPickup(ticks: number): void {
  apply(edit.setPickup(store.get().score, ticks));
}

// --- Range selection, clipboard, transpose -----------------------------------------------------

/** Spread into a store update to drop the range (any ordinary edit or cursor move does). */
const NO_RANGE = { range: null, rangeEnds: null, filtered: null } as const;

/** Show a range and put the cursor on one of its ends. */
function setRange(range: Range | null, ends: { anchor: Selection; focus: Selection } | null, selection: Selection | null): void {
  if (!range || !ends) return;
  store.set({ range, rangeEnds: ends, selection, coalesce: null, filtered: null, item: null });
}

/** Commit an edit made over a range and keep the (possibly moved) range selected. */
function applyRange(score: Score | null, range: Range | null, coalesce: string | null = null): boolean {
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

function editRange(change: (score: Score, r: Range) => Score | null, coalesce: string | null = null): void {
  const { score, range } = store.get();
  if (range && !applyRange(change(score, range), range, coalesce)) notify('There are no notes in the selection to change.');
}

function spanOverRange(kind: 'slur' | 'hairpin', hairpinKind?: HairpinKind): void {
  const { score, range } = store.get();
  if (range && !applyRange(rangeSpan(score, range, kind, hairpinKind), range)) notify(`A ${kind} needs at least two notes in the selection.`);
}

/** Shift + click (or a tap while a range is showing on touch): stretch the range to this note. */
export function extendRangeTo(target: Selection): void {
  const s = store.get();
  const main = mainOf(target);
  const anchor = s.rangeEnds?.anchor ?? (s.selection ? mainOf(s.selection) : null);
  if (!anchor) {
    select(main);
    return;
  }
  const range = rangeFrom(s.score, anchor, main, visiblePartIds(s));
  setRange(range, { anchor, focus: main }, main);
}

/** Long press on touch: start a range on this note. */
export function startRange(target: Selection): void {
  const main = mainOf(target);
  select(main);
  setRange(rangeFrom(store.get().score, main, main), { anchor: main, focus: main }, main);
}

export function clearRange(): void {
  store.set({ ...NO_RANGE });
}

function rangeFocus(): Selection | null {
  const s = store.get();
  const focus = s.rangeEnds?.focus ?? s.selection;
  return focus ? mainOf(focus) : null;
}

/** Shift + ← →: move the far end of the range by a note. */
export function extendRange(dir: 1 | -1): void {
  const focus = rangeFocus();
  const next = focus && stepSelection(store.get().score, focus, dir);
  if (next) extendRangeTo(mainOf(next));
}

/** Ctrl + Shift + ← →: move the far end to the end (or start) of the next (or previous) bar. */
export function extendRangeBar(dir: 1 | -1): void {
  const focus = rangeFocus();
  const { score } = store.get();
  const loc = focus && locate(score, focus);
  if (!focus || !loc) return;
  const m = loc.measureIdx + dir;
  if (m < 0 || m >= score.bars.length) return;
  const measure = score.parts[loc.partIdx].measures[m];
  const events = voiceEvents(measure, loc.voice) ?? measure.events;
  extendRangeTo({ partId: focus.partId, eventId: events[dir === 1 ? events.length - 1 : 0].id });
}

/** Shift + Alt + ↑ ↓: take in the staff above or below. */
export function extendRangeStaff(dir: 1 | -1): void {
  const focus = rangeFocus();
  const s = store.get();
  const next = focus && stepPart(s.score, focus, dir, visiblePartIds(s));
  if (next) extendRangeTo(next);
}

/** Ctrl + A: every bar of every staff on screen. */
export function selectAll(): void {
  const s = store.get();
  const range = wholeRange(s.score, visiblePartIds(s));
  const ends = rangeEnds(s.score, range);
  setRange(range, ends, ends?.anchor ?? null);
}

/** The range, or the selected note on its own (in its voice) when there is no range. */
function currentRange(): Range | null {
  const { score, range, selection } = store.get();
  return range ?? (selection ? noteRange(score, mainOf(selection)) : null);
}

// --- Interop: the system clipboard (MusicXML and ABC from other apps) ---
/** The MusicXML this app last put on the system clipboard, and whether that worked. */
let lastWritten: string | null = null;
let writeFailed = false;

/** The MusicXML writer, once loaded (it is fetched while the app is idle after start). */
let musicXmlWriter: typeof import('../io/musicxmlExport') | null = null;

function loadMusicXmlWriter(): Promise<typeof import('../io/musicxmlExport')> {
  return import('../io/musicxmlExport').then((m) => (musicXmlWriter = m));
}

// A copy writes the clipboard inside the key press (some browsers allow no later), so the writer is
// fetched ahead; a copy made before it has arrived writes the clipboard when it does.
if (typeof window !== 'undefined') {
  const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1000));
  idle(() => void loadMusicXmlWriter().catch(() => undefined));
}

function writeSystemClipboard(clip: Clip): void {
  if (musicXmlWriter) writeClipboardXml(musicXmlWriter, clip);
  else
    void loadMusicXmlWriter().then(
      (m) => writeClipboardXml(m, clip),
      () => {
        writeFailed = true;
      },
    );
}

function writeClipboardXml({ toMusicXml }: typeof import('../io/musicxmlExport'), clip: Clip): void {
  try {
    const xml = toMusicXml(clipScore(clip));
    lastWritten = xml;
    writeFailed = !navigator.clipboard;
    void navigator.clipboard?.writeText(xml).catch(() => {
      writeFailed = true;
    });
  } catch {
    // The copy inside the app still works.
    writeFailed = true;
  }
}

async function readSystemText(): Promise<string | null> {
  try {
    return (await navigator.clipboard?.readText()) ?? null;
  } catch {
    return null;
  }
}

/** Music on the system clipboard from another app: MusicXML or ABC. */
interface Foreign {
  clip: Clip;
  /** A whole ABC tune: it can open as a score of its own. */
  tune?: AbcResult;
  warnings: string[];
}

async function readForeign(text: string | null): Promise<Foreign | null> {
  if (!text?.trim()) return null;
  // What this app copied comes back from its own clipboard, with nothing lost.
  if (lastWritten !== null && text.trim() === lastWritten.trim()) return null;
  try {
    if (/<score-partwise/.test(text)) {
      const { fromMusicXml } = await import('../io/musicxmlImport');
      const { score, warnings } = fromMusicXml(text);
      return { clip: clipOfScore(score), warnings };
    }
    const { fromAbc, looksLikeAbc } = await import('../io/abc');
    if (looksLikeAbc(text)) {
      // Notes copied without the tune's K: line are read in the key at the cursor.
      const s = store.get();
      const loc = locate(s.score, s.selection);
      const bar = s.range?.fromBar ?? loc?.measureIdx ?? 0;
      const tune = fromAbc(text, { defaultKey: keyAt(s.score, bar) });
      return { clip: clipOfScore(tune.score), tune, warnings: tune.warnings };
    }
  } catch {
    return null;
  }
  return null;
}

/** Ctrl + V with the text given (tests, and the browser checks): see paste(). */
export async function pasteText(text: string | null): Promise<void> {
  // A copy made in the app wins when the system clipboard could not take it.
  const foreign = store.get().clipboard && writeFailed ? null : await readForeign(text);
  const s = store.get();
  if (foreign?.tune?.whole && !s.selection && !s.range) {
    const tune = foreign.tune;
    const name = tune.title ? `“${tune.title}”` : 'an ABC tune';
    store.set({
      notice: {
        text: `The clipboard holds ${name}. Select a note to paste it there, or open it as a score of its own.`,
        kind: 'info',
        actions: [{ label: 'Open as a new score', run: () => openScore(tune.score, abcMessage(tune)) }],
      },
    });
    return;
  }
  const clip = foreign?.clip ?? s.clipboard;
  if (!clip) {
    notify('Nothing to paste yet. Select some notes and copy them first.');
    return;
  }
  pasteClipAtCursor(clip, foreign ? foreign.warnings : [], foreign?.tune ? 'Pasted the ABC notes.' : null);
}

function abcMessage(tune: AbcResult): string {
  return tune.warnings.length ? `Opened the ABC tune with changes: ${tune.warnings.join(' ')}` : `Opened ${tune.title ? `“${tune.title}”` : 'the ABC tune'}.`;
}

/** Ctrl + C: keep the range (or the selected note) to paste later. Also puts MusicXML on the system clipboard. */
export function copySelection(): boolean {
  // Filters: the filtered top or bottom notes (or one voice) are copied as a line.
  if (store.get().filtered) return copyFilteredLine();
  const r = currentRange();
  if (!r) {
    notify('Select some notes to copy.');
    return false;
  }
  const clip = copyRange(store.get().score, r);
  store.set({ clipboard: clip });
  writeSystemClipboard(clip);
  notify(store.get().range ? `Copied ${rangeLabel(r, store.get().score).toLowerCase()}. Select where it goes and paste.` : 'Copied the note. Select where it goes and paste.');
  return true;
}

/** Ctrl + X: copy, then turn the music into rests. */
export function cutSelection(): void {
  // Filters: cut the filtered notes as a line (when they make one), then delete what was filtered.
  if (store.get().filtered) {
    if (filters.copiesAsLine(store.get().filtered!.spec)) copyFilteredLine();
    return deleteFilteredSelection();
  }
  const r = currentRange();
  if (!r || !copySelection()) return;
  const res = clearPassage(store.get().score, r);
  if (store.get().range) applyRange(res?.score ?? null, res?.range ?? null);
  else if (res) apply({ score: res.score, selection: store.get().selection });
}

/**
 * Ctrl + V: write the copied music at the cursor (or the start of the range), over what is there.
 * Music copied in another app (MusicXML, or ABC text) wins over the app's own copy; the app's own
 * MusicXML coming back from the system clipboard pastes the app's copy.
 */
export async function paste(): Promise<void> {
  await pasteText(await readSystemText());
}

function pasteClipAtCursor(clip: Clip, warnings: string[], done: string | null = null): void {
  const s = store.get();
  const visible = visiblePartIds(s);
  let at: { bar: number; tick: number };
  let partId: string;
  let voice: VoiceNo | undefined;
  if (s.range) {
    at = { bar: s.range.fromBar, tick: s.range.fromTick };
    partId = s.range.partIds[0];
  } else {
    const loc = locate(s.score, s.selection);
    if (!loc || !s.selection) {
      notify('Select a note or rest to paste at.');
      return;
    }
    at = { bar: loc.measureIdx, tick: loc.tick };
    partId = s.selection.partId;
    voice = loc.voice;
  }
  const res = pasteClip(s.score, clip, visible.slice(Math.max(0, visible.indexOf(partId))), at, voice);
  if (!res) return;
  if (s.notice?.text.startsWith('Copied')) dismissNotice();
  if (warnings.length) notify(`Pasted with changes: ${warnings.join(' ')}`);
  else if (done) notify(done);
  if (clip.voice) {
    // A single note pastes like typing it: the cursor goes on to what follows.
    const ends = rangeEnds(res.score, res.range);
    apply({ score: res.score, selection: ends?.anchor ?? s.selection });
  } else applyRange(res.score, res.range);
}

/** Delete on a range: everything in it becomes rests. */
export function deleteRange(): void {
  const { score, range } = store.get();
  const res = range && clearPassage(score, range);
  if (res) applyRange(res.score, res.range);
}

/** R: repeat the range (or the selected note) straight after itself, and select the copy. */
export function repeatSelection(): void {
  const s = store.get();
  const r = currentRange();
  if (!r) return;
  const res = repeatRange(s.score, r);
  if (!res) return;
  if (s.range) {
    applyRange(res.score, res.range);
    return;
  }
  const ends = rangeEnds(res.score, res.range);
  if (apply({ score: res.score, selection: ends?.anchor ?? s.selection })) auditionSelected();
}

/** Shift + ↑ ↓ on a range: by a semitone. */
export function rangeSemitone(dir: 1 | -1): void {
  if (store.get().filtered && !store.get().range) return nudgeFiltered(dir);
  editRange((score, r) => rangeSemitones(score, r, dir), 'range-nudge');
}

/** The Transpose dialog: the range (when there is one) or the whole score, by an interval. */
export function transposeBy(interval: Interval, up: boolean, scope: 'range' | 'score'): boolean {
  const s = store.get();
  const range = scope === 'range' ? s.range : null;
  const score = transposeScore(s.score, range, interval, up);
  if (!score) {
    notify('Some notes would go too high or too low. Try a smaller interval or the other direction.', 'error');
    return false;
  }
  // A selected passage stays selected, whichever was transposed.
  if (s.range) return applyRange(score, s.range);
  return apply({ score, selection: s.selection });
}

// --- Page layout: view settings, breaks, printing ----------------------------------------------

export function setPageSettings(patch: Partial<PageSettings>): void {
  store.set({ page: { ...store.get().page, ...patch } });
}

/** A new system or page after the selected bar, or none, in the layout of the view on screen (the score or this part). */
export function setBreakAtSelection(kind: 'system' | 'page' | null): void {
  editLayout((score, key) => layouts.setLayoutBreak(score, key, selectedBar(), kind));
}

// --- Layout: one layout per view (the score, each part), and hand adjustments -------------------

/** The layout key of the view on screen: 'score', or the shown instrument's first part. */
export function currentLayoutKey(): string {
  const s = store.get();
  return layouts.layoutKeyOf(s.score, s.view);
}

/** One undo step for a change to the layout on screen. The selection stays where it is. */
function editLayout(change: (score: Score, key: string) => Score | null): boolean {
  const s = store.get();
  const score = change(s.score, layouts.layoutKeyOf(s.score, s.view));
  return score ? apply({ score, selection: s.selection }) : false;
}

/**
 * A system dragged up or down: the room above the system starting at `firstBar` becomes `gap`. `others`
 * holds gaps for the other systems of its page, which keep their places when a spread-out page stops spreading.
 */
export function setSystemGapAt(firstBar: number, gap: number, others: Record<number, number> = {}): void {
  editLayout((score, key) => layouts.setSystemGaps(score, key, { ...others, [firstBar]: gap }));
}

/** A staff dragged up or down: extra room above it on every system of the layout on screen. */
export function setStaffGapAt(partId: string, gap: number): void {
  editLayout((score, key) => layouts.setStaffGap(score, key, partId, gap));
}

/** This view's own staff size, or back to the default (null). */
export function setViewStaffSize(size: StaffSizeId | null): void {
  editLayout((score, key) => layouts.setLayoutStaffSize(score, key, size));
}

/** Put the moved systems and staves of the view on screen back. */
export function resetViewLayout(): void {
  if (!editLayout((score, key) => layouts.resetLayout(score, key))) notify('Nothing has been moved in this layout.');
}

/** Take away every system and page break of the view on screen. */
export function clearViewBreaks(): void {
  if (!editLayout((score, key) => layouts.clearLayoutBreaks(score, key))) notify('This layout has no breaks.');
}

/** What engraving needs to draw one view: its layout and staff size. */
export function layoutForView(score: Score, view: string, appStaff: StaffSizeId): { layout: layouts.ViewLayout; staff: StaffSizeId } {
  const key = layouts.layoutKeyOf(score, view);
  const layout = layouts.viewLayout(score, key);
  return { layout, staff: layouts.layoutStaffSize(layout, key, appStaff) };
}

/** What the next print shows: what is on screen (the score or the part shown), or every part in turn. */
let printKind: 'view' | 'parts' = 'view';

export function currentPrintKind(): 'view' | 'parts' {
  return printKind;
}

/** After printing (the browser may ask for the print copy more than once while its dialog is open). */
export function printFinished(): void {
  printKind = 'view';
}

export function printScore(kind: 'view' | 'parts' = 'view'): void {
  printKind = kind;
  window.print();
}

/** One instrument per entry (a piano's two staves count once): the part ids of each, in score order. */
export function instrumentPartIds(score: Score): { name: string; ids: string[] }[] {
  return instrumentBlocks(score.parts).map((block) => ({ name: block[0].name, ids: block.map((p) => p.id) }));
}

// --- Text leftovers: free text (staff and system text) and two-note tremolos ----------------------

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

/** Move the selected text a little (arrow keys). Presses in a row share one undo step. */
function nudgeFreeText(dx: number, dy: number): void {
  const s = store.get();
  const found = findFreeText(s.score, s.freeText);
  if (!found) return;
  const now = found.text.offset ?? { dx: 0, dy: 0 };
  const score = moveFreeText(s.score, found.text.id, { dx: now.dx + dx, dy: now.dy + dy });
  if (score) apply({ score, selection: s.selection }, `free-nudge:${found.text.id}`);
  store.set({ freeText: found.text.id });
}

export function deleteFreeText(id: string): void {
  const s = store.get();
  const score = removeFreeText(s.score, id);
  if (score) apply({ score, selection: s.selection });
  store.set({ freeText: null, freeEntry: null });
}

/**
 * Two-note tremolo key: the selected note and the next one alternate, written as two notes of
 * double the value with beams between them (enter them at half the value first, as in Sibelius).
 * Again for two and three beams, then the pair goes back to plain notes.
 */
export function twoNoteTremolo(): void {
  const { score, selection } = store.get();
  const target = markTarget(score, selection) ?? selection;
  if (!target) {
    notify('Select the first of two notes for a two-note tremolo.');
    return;
  }
  const res = cycleTremoloPair(score, target);
  if (typeof res === 'string') {
    notify(res);
    return;
  }
  if (res && apply(res)) {
    notify(res.beams ? `Two-note tremolo, ${res.beams} beam${res.beams > 1 ? 's' : ''}.` : 'Two-note tremolo removed.');
  }
}

// --- Layout quality: hide empty staves, house style and note spacing --------------------------------

/** Hide empty staves in the full score (and whether the first system hides them too). */
export function setHideEmptyStaves(change: { hideEmpty?: boolean; hideEmptyFirst?: boolean }): void {
  const s = store.get();
  const score = layouts.setHideEmpty(s.score, layouts.SCORE_LAYOUT, change);
  if (score) apply({ score, selection: s.selection });
}

/** Always show one instrument's staves (or stop) on the full-score system that holds the selected bar. */
export function setStaffShownAtSelection(partId: string, shown: boolean): void {
  const s = store.get();
  const score = layouts.setStaffShownAt(s.score, layouts.SCORE_LAYOUT, selectedBar(), partId, shown);
  if (score) apply({ score, selection: s.selection });
}

/** The score's house style (fonts) and note spacing. Classic and Normal are the defaults and are not stored. */
export function setEngraving(change: { house?: HouseStyleId; spacing?: SpacingId }): void {
  const s = store.get();
  const now = s.score.engraving ?? {};
  const next = { ...now, ...change };
  if (next.house === 'classic') delete next.house;
  if (next.spacing === 'normal') delete next.spacing;
  if ((now.house ?? 'classic') === (next.house ?? 'classic') && (now.spacing ?? 'normal') === (next.spacing ?? 'normal')) return;
  const score = { ...s.score };
  if (Object.keys(next).length) score.engraving = next;
  else delete score.engraving;
  apply({ score, selection: s.selection });
}
// --- Guitar and rhythm section: slashes, tablature, chord diagrams ---

/**
 * Slashes key: show the selected passage (or the bar of the selected note) as beat slashes or
 * rhythm slashes, as in rhythm-section charts. Again on bars that already show them: back to notes.
 * The notes stay underneath; slash bars play silent.
 */
export function slashes(kind: SlashKind): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  const r = s.range;
  const partIds = r ? r.partIds : loc ? [s.score.parts[loc.partIdx].id] : [];
  const from = r ? r.fromBar : loc?.measureIdx;
  // A passage that ends right at the start of a bar does not take that bar.
  const to = r ? (r.toTick > 0 || r.toBar === r.fromBar ? r.toBar : r.toBar - 1) : loc?.measureIdx;
  if (!partIds.length || from === undefined || to === undefined) {
    notify('Select a bar or passage to show as slashes.');
    return;
  }
  const score = setSlashes(s.score, partIds, from, to, kind);
  if (!score) return;
  const off = score.parts.find((p) => p.id === partIds[0])?.measures[from]?.slash !== kind;
  if (r ? applyRange(score, r) : apply({ score, selection: s.selection })) {
    notify(off ? 'Back to notes.' : kind === 'beat' ? 'Beat slashes: they play silent.' : 'Rhythm slashes: they play silent.');
  }
}

/** Score setup: tablature, tuning and chord diagrams for a part. */
export function setGuitarOption(partId: string, patch: GuitarOptions): void {
  const score = setGuitarOptions(store.get().score, partId, patch);
  if (score) apply({ score, selection: store.get().selection });
}

// --- Theory tools: figured bass, Roman numerals, note names, checking, respelling ------------------

/** Show letter names on the notes: off, inside the noteheads or beside them. */
export function setNoteNames(mode: NoteNamesMode): void {
  store.set({ noteNames: mode });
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

// --- Lines and ornaments ---------------------------------------------------------------------------

/**
 * Octave line keys (8va, 8vb, 15ma, 15mb): from the selected note or rest to the next one; on a
 * passage, over the passage. Under a line of the same kind the line goes; of another kind it changes.
 */
export function octaveLine(kind: OctaveLine): void {
  const s = store.get();
  if (s.range) {
    if (!applyRange(lines.octaveOverRange(s.score, s.range, kind), s.range)) notify('There is nothing in the selection to put an octave line over.');
    return;
  }
  if (!s.selection || !locate(s.score, s.selection)) {
    notify('Select a note for the octave line to start at.');
    return;
  }
  if (!apply(lines.toggleOctaveLine(s.score, s.selection, kind))) notify('Octave lines are for pitched staves, not drum staves.');
}

/** Trill line key: tr with a wavy line over the note (over a passage when one is selected); again to remove it. */
export function trillLine(): void {
  const s = store.get();
  if (s.range) {
    if (!applyRange(lines.trillOverRange(s.score, s.range), s.range)) notify('A trill line needs a note in the selection.');
    return;
  }
  markSelected('a trill line', lines.toggleTrillLine);
}

/** Trill accidental key: sharp, flat, natural, then none over the tr. */
export function trillAccidental(): void {
  markSelected('a trill', lines.cycleTrillAlter);
}

/** Ornament, breath and jazz keys: on the note (every note of a passage); again to take it off. */
export function ornament(mark: Articulation): void {
  if (store.get().range) return editRange((score, r) => rangeEach(score, r, (events) => lines.ornamentAll(events, mark)));
  markSelected('an ornament', (score, sel) => lines.toggleOrnament(score, sel, mark));
}

/** Breath key: a breath mark after the note, then a caesura, then none. */
export function breathMark(): void {
  if (store.get().range) return editRange((score, r) => rangeEach(score, r, (events) => lines.ornamentAll(events, 'breath')));
  markSelected('a breath mark', lines.cycleBreath);
}

/** Jazz key: fall, doit, scoop, plop, then none. */
export function jazzMark(): void {
  markSelected('a jazz mark', lines.cycleJazz);
}

/** Arpeggio key: a plain arpeggio line, then with an arrow up, then down, then none. On a passage, every chord in it (across both piano staves). */
export function arpeggio(): void {
  if (store.get().range) {
    return editRange((score, r) =>
      rangeEach(score, r, (events) => {
        const chords = events.filter((e) => e.pitches.length > 1);
        if (!chords.length) return false;
        lines.arpeggioAll(chords);
      }),
    );
  }
  markSelected('an arpeggio', lines.cycleArpeggio);
}

/** Setup: draw pedal marks as bracket lines instead of Ped. and *. */
export function setPedalLines(on: boolean): void {
  const { score, selection } = store.get();
  if (!!score.pedalLines === on) return;
  const next = { ...score };
  if (on) next.pedalLines = true;
  else delete next.pedalLines;
  apply({ score: next, selection });
}

// --- Percussion: drum sounds and noteheads ---------------------------------------------------------

/** The drum map of a staff, or null for a pitched one. */
function kitOf(score: Score, partId: string | undefined): DrumKit | null {
  return drumKit(score.parts.find((p) => p.id === partId)?.instrument);
}

/**
 * Write the nth sound of the selected staff's drum map at the cursor (Shift + 1 … Shift + 0 and the
 * Drums keys): its place on the staff and its notehead. With Chord on it joins the selected note.
 */
export function drumSound(index: number, addToChord = false): void {
  const { score, selection } = store.get();
  const kit = kitOf(score, selection?.partId);
  if (!kit) {
    notify('Drum sounds are for percussion staves. Add a drum kit in Setup.');
    return;
  }
  const sound = kit.sounds[index];
  if (!sound) return;
  enterPitch(soundPitch(sound), addToChord);
}

/** Notehead keys: x, circled x, diamond, slash, triangle (null: normal) on the selected note, or on every note of a passage. */
export function notehead(head: NoteHead | null): void {
  const range = store.get().range;
  if (range) {
    // Drum staves keep a notehead per note (see applyHead); a passage over several staves takes the first one's way.
    const perNote = !!kitOf(store.get().score, range.partIds[0]);
    return editRange((score, r) =>
      rangeEach(score, r, (events) => {
        // One press sets the head everywhere; when every note has it already, it comes off them all.
        const all = events.every((e) => hasHead(e, head));
        for (const e of events) {
          applyHead(e, null);
          if (!all && head) applyHead(e, head, perNote);
        }
      }),
    );
  }
  const { selection } = store.get();
  if (selection?.grace) return;
  if (!editSelected((score, sel) => setNotehead(score, sel, head))) {
    notify('Select a note to change its notehead.');
    return;
  }
  auditionSelected();
}

// --- Playback mix: mixer, swing and feel --------------------------------------------------------
// Mixer settings are saved with the score but are not undo steps (like Sibelius), and they never
// stop playback: faders, pan and reverb change live; swing, feel, mute and solo restart from the bar.

let mixRestart: number | null = null;

/** Restart playback from the bar it is in, once a run of changes settles. */
function restartPlaybackSoon(): void {
  if (!store.get().playing) return;
  if (mixRestart !== null) window.clearTimeout(mixRestart);
  mixRestart = window.setTimeout(() => {
    mixRestart = null;
    const now = store.get();
    if (!now.playing) return;
    const bar = now.playhead?.measureIdx ?? 0;
    player.stop();
    startPlaybackAt(bar);
  }, 250);
}

/** Change one instrument's channel strip (keyed by its first part id). */
export function setChannelMix(key: string, patch: ChannelMix): void {
  const score = withChannel(store.get().score, key, patch);
  store.set({ score });
  player.updateMix(score);
}

/** Change the master fader, room reverb, swing or feel. */
export function setScoreMix(patch: Omit<ScoreMix, 'channels'>): void {
  const score = withMix(store.get().score, patch);
  store.set({ score });
  player.updateMix(score);
  if (patch.swing !== undefined || patch.swingUnit !== undefined || patch.feel !== undefined) restartPlaybackSoon();
}

/** Put every fader, pan and send back where it started (swing and feel stay). */
export function resetMixer(): void {
  const { score } = store.get();
  if (!score.mix) return;
  const { channels: _channels, master: _master, reverb: _reverb, ...style } = score.mix;
  const next = { ...score, mix: style };
  store.set({ score: next });
  player.updateMix(next);
}

/** Mute from the mixer: an undo step like the Setup panel's, but playback carries on. */
export function toggleMuteLive(partId: string): void {
  const s = store.get();
  const res = edit.toggleMute(s.score, partId);
  if (!res) return;
  store.set({ score: res.score, past: [...s.past, { score: s.score, selection: s.selection }].slice(-HISTORY_LIMIT), future: [], coalesce: null });
  restartPlaybackSoon();
}

// --- Chord playback: chord symbols as an accompaniment ------------------------------------------
// Saved with the score like the mixer (not an undo step); playback restarts from the bar it is in.

/** Change the chord playback style, instrument, bass or mute. */
export function setChordPlay(patch: ChordPlay): void {
  const score = withChordPlay(store.get().score, patch);
  store.set({ score });
  restartPlaybackSoon();
}

/** Turn chord playback on or off (the practice panel's switch and the mixer's mute): off mutes it; on unmutes, picking piano comping if no style is set. */
export function toggleChordPlay(on?: boolean): void {
  const score = store.get().score;
  const now = chordPlayOn(score);
  const want = on ?? !now;
  if (want === now) return;
  if (!want) setChordPlay({ muted: true });
  else setChordPlay({ muted: false, ...(chordPlaySettings(score).style === 'off' ? { style: 'piano' as const } : {}) });
}

// --- Movements (Dorico "flows") ----------------------------------------------------------------

/** The movement the cursor is in. */
export function currentMovement(): movements.MovementInfo {
  const s = store.get();
  return movements.movementAt(s.score, selectedBar());
}

/** A new movement after the selected bar (or 4 new bars at the end, when that is the last bar). */
export function addMovementAfterSelection(): void {
  const s = store.get();
  const bar = selectedBar();
  if (movements.isMovementStart(s.score, bar + 1)) {
    notify('A movement already starts after this bar.');
    return;
  }
  const count = movements.movementList(s.score).length;
  if (apply(movements.addMovement(s.score, bar))) notify(`Movement ${count + 1} starts here. Give it a title in Score setup.`);
}

/** A new movement of 4 empty bars at the end of the score. */
export function addMovementAtEnd(): void {
  const s = store.get();
  const count = movements.movementList(s.score).length;
  if (apply(movements.addMovement(s.score, s.score.bars.length - 1))) notify(`Movement ${count + 1} added at the end.`);
}

export function renameMovement(index: number, title: string): void {
  apply(movements.renameMovement(store.get().score, index, title), `movement-title:${index}`);
}

/** Delete a movement's start: its bars join the movement before. */
export function deleteMovement(index: number): void {
  if (apply(movements.deleteMovement(store.get().score, index))) notify('Movement merged into the one before.');
}

export function moveMovement(index: number, dir: 1 | -1): void {
  const s = store.get();
  if (!apply(movements.moveMovement(s.score, index, dir))) {
    if (s.score.bars[0].pickup && Math.min(index, index + dir) === 0) notify('The first movement starts with a pickup bar, so it stays first.');
  }
}

/** Put the cursor at the start of a movement. */
export function goToMovement(index: number): void {
  const s = store.get();
  const mv = movements.movementList(s.score)[index];
  if (!mv) return;
  if (s.playing) stopPlayback();
  select(firstSelection(s.score, partIndex(s.score, s.selection?.partId ?? visiblePartIds(s)[0]), mv.first));
}

/** Play the movement the cursor is in from its first bar. */
export function playMovement(index = currentMovement().index): void {
  goToMovement(index);
  const mv = movements.movementList(store.get().score)[index];
  if (mv) startPlaybackAt(mv.first);
}

export function setMovementsOnNewPage(on: boolean): void {
  const s = store.get();
  const score = { ...s.score };
  if (on) score.movementsOnNewPage = true;
  else delete score.movementsOnNewPage;
  apply({ score, selection: s.selection });
}

/** Play every movement in turn instead of only the one playback starts in. */
export function setWholeScorePlayback(on: boolean): void {
  setPractice({ wholeScore: on });
}

/** The tempo text at the start of a movement (on the top staff), as typed. */
export function movementTempoText(score: Score, index: number): string {
  const mv = movements.movementList(score)[index];
  return (mv && score.parts[0]?.measures[mv.first]?.events[0]?.tempoText) ?? '';
}

/** Set the tempo text that opens a movement ("Andante q=76"); empty removes it. */
export function setMovementTempo(index: number, text: string): void {
  const s = store.get();
  const mv = movements.movementList(s.score)[index];
  const first = mv && s.score.parts[0]?.measures[mv.first]?.events[0];
  if (!first) return;
  apply(setTextMark(s.score, { partId: s.score.parts[0].id, eventId: first.id }, 'tempo', text), `movement-tempo:${index}`);
}

/** Export just the movement the cursor is in, as a MusicXML file of its own. */
export async function exportMovementMusicXml(): Promise<void> {
  const { score } = store.get();
  const mv = currentMovement();
  const one = movements.movementScore(score, mv.index);
  if (!one) return;
  const { toMusicXml } = await import('../io/musicxmlExport');
  const stem = `${fileStem(score)}-${mv.index + 1}`;
  download(`${stem}.musicxml`, toMusicXml(one, { number: mv.index + 1, title: mv.title }), 'application/vnd.recordare.musicxml+xml');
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
    arrange = await import('../model/arrange');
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

// --- Review: versions, comments, timeline ------------------------------------------------------
// Hooks for src/state/review.ts (the versions sheet, comments and the timeline).

/** Commit a whole-score change (a comment added or edited) as one undo step, keeping the selection. */
export function applyScore(score: Score | null, coalesce: string | null = null): boolean {
  return !!score && apply({ score, selection: store.get().selection }, coalesce);
}

/** Replace the open score with another (a restored version), as one undo step. */
export function replaceScore(score: Score, message?: string): void {
  const s = store.get();
  if (s.playing) stopPlayback();
  const next: Score = { ...score, id: s.score.id };
  const past = [...s.past, { score: s.score, selection: s.selection }].slice(-HISTORY_LIMIT);
  const selection = validSelection(next, s.selection) ?? firstSelection(next);
  const view = s.view === 'all' || next.parts.some((p) => p.id === s.view) ? s.view : 'all';
  store.set({ score: next, selection, past, future: [], coalesce: null, view, ...NO_RANGE, freeText: null, notice: message ? { text: message, kind: 'info' } : s.notice });
}

/** Put the cursor at the start of a bar, on a staff (or the staff already selected, or the first on screen). */
export function goToBar(bar: number, partId?: string): void {
  const s = store.get();
  const m = Math.max(0, Math.min(bar, s.score.bars.length - 1));
  const shown = visiblePartIds(s);
  const id = partId && shown.includes(partId) ? partId : s.selection && shown.includes(s.selection.partId) ? s.selection.partId : shown[0];
  select(firstSelection(s.score, partIndex(s.score, id), m));
}

/** Go to bar (Ctrl + Alt + G): the dialog that asks for a bar number or rehearsal mark (src/ui/GoToBarDialog.tsx). */
export function openGoToBar(): void {
  store.set({ goToBarDialog: true });
}

export function closeGoToBar(): void {
  store.set({ goToBarDialog: false });
}

/** Select bars `from` to `to` (in either order) on every staff on screen, as a passage. */
export function selectBars(from: number, to: number): void {
  const s = store.get();
  const last = s.score.bars.length - 1;
  const a = Math.max(0, Math.min(Math.min(from, to), last));
  const b = Math.max(0, Math.min(Math.max(from, to), last));
  const range: Range = { fromBar: a, fromTick: 0, toBar: b, toTick: capacityAt(s.score, b), partIds: visiblePartIds(s) };
  const ends = rangeEnds(s.score, range);
  setRange(range, ends, ends?.anchor ?? null);
}

// --- Staves: cross-staff notes, cue notes and ossias --------------------------------------------------

/**
 * Ctrl + Shift + ↑ ↓: move the selected note (or every note of the passage) to the staff above or
 * below of its instrument (a piano's other hand), or back to its own. It keeps its voice, beam and sound.
 */
export function crossStaff(dir: -1 | 1): void {
  const { score, selection, range } = store.get();
  const target = range ? null : selection && mainOf(selection);
  const partId = range?.partIds[0] ?? target?.partId;
  if (!partId) {
    notify('Select a note to move it to the other staff.');
    return;
  }
  if (!(range?.partIds ?? [partId]).some((id) => staves.canCross(score, id))) {
    notify('Only an instrument with two staves (a piano) can have notes on its other staff.');
    return;
  }
  const next = staves.crossStaff(score, target, range, dir);
  if (!next) {
    notify(dir < 0 ? 'There is no staff above for this note.' : 'There is no staff below for this note.');
    return;
  }
  if (range) applyRange(next, range);
  else apply({ score: next, selection });
}

/**
 * Paste as cue (Ctrl + Shift + Alt + V): the copied passage goes in small, silent notes into a spare
 * voice at the cursor, labelled with the instrument it came from. Cues show in parts, and in the
 * score when Score setup says so.
 */
export function pasteAsCue(): void {
  const s = store.get();
  if (!s.clipboard) {
    notify('Copy a passage of another instrument first, then select where the cue goes.');
    return;
  }
  const loc = locate(s.score, s.selection);
  const at = s.range ? { bar: s.range.fromBar, tick: s.range.fromTick } : loc ? { bar: loc.measureIdx, tick: loc.tick } : null;
  const partId = s.range?.partIds[0] ?? s.selection?.partId;
  if (!at || !partId) {
    notify('Select a note or rest to paste the cue at.');
    return;
  }
  if (s.score.parts.find((p) => p.id === partId)?.ossiaOf) {
    notify('Cues go on a staff, not on an ossia.');
    return;
  }
  const res = staves.pasteAsCue(s.score, s.clipboard, partId, at);
  if ('error' in res) {
    notify(res.error);
    return;
  }
  applyRange(res.score, res.range);
  const hidden = s.view === 'all' && !s.score.cuesInScore;
  notify(hidden ? `Pasted a cue in voice ${res.voice}. Cues show in parts; turn on Cues in the full score in Score setup to see it here.` : `Pasted a cue in voice ${res.voice}.`);
}

/** Show cue notes in the full score too, or only in parts. */
export function toggleCuesInScore(): void {
  const { score } = store.get();
  apply({ score: { ...score, cuesInScore: !score.cuesInScore }, selection: store.get().selection });
}

/** The bars and staff of the passage, or of the selected note. */
function barsHere(): { partId: string; from: number; to: number } | null {
  const s = store.get();
  if (s.range) return { partId: s.range.partIds[0], from: s.range.fromBar, to: s.range.toBar };
  const loc = locate(s.score, s.selection);
  return loc && s.selection ? { partId: s.selection.partId, from: loc.measureIdx, to: loc.measureIdx } : null;
}

/**
 * Ossia: a small staff above the bars of the passage (or the selected note's bar), showing another
 * way to play them. `copy` starts it as a copy of those bars, to change; otherwise it starts empty.
 * The cursor goes into the ossia, so notes typed next go there.
 */
export function addOssia(copy = true): void {
  const here = barsHere();
  if (!here) {
    notify('Select a passage (or a note) to put an ossia over.');
    return;
  }
  const { score } = store.get();
  const part = score.parts.find((p) => p.id === here.partId);
  const res = staves.addOssia(score, part?.ossiaOf ?? here.partId, here.from, here.to, copy);
  if (!res) {
    notify('These bars already have an ossia.');
    return;
  }
  if (apply(res)) {
    const bars = here.from === here.to ? `bar ${here.from + 1}` : `bars ${here.from + 1}–${here.to + 1}`;
    notify(`Added an ossia over ${bars}. Select its notes to change them, as on any staff.`);
  }
}

/** Take away the ossia over the bars of the passage (or the selected note's bar), from its staff or the ossia itself. */
export function removeOssia(): void {
  const here = barsHere();
  const { score } = store.get();
  const next = here && staves.removeOssia(score, here.partId, here.from, here.to);
  if (!here || !next) {
    notify('There is no ossia over these bars.');
    return;
  }
  const host = score.parts.find((p) => p.id === here.partId)?.ossiaOf ?? here.partId;
  apply({ score: next, selection: firstSelection(next, partIndex(next, host), here.from) });
}

// --- Drag items: marks moved by hand (Sibelius-style manual offsets) --------------------------------

/** Select a mark for dragging and nudging (null: none). The note selection stays where it is. */
export function selectItem(key: string | null): void {
  const s = store.get();
  if (s.freeEntry) commitFreeText();
  if (s.textEntry) store.set({ textEntry: null });
  store.set({ item: key, freeText: null, ...NO_RANGE });
}

/**
 * Drop a dragged mark: `kind` is the part moved (the whole mark, or one end of a hairpin or slur,
 * or a slur's arch), `delta` how far it moved, in staff spaces. One undo step.
 */
export function dragItem(key: string, kind: OffsetKind, delta: Offset): void {
  const item = parseItemKey(key);
  if (!item || !GROUP_KINDS[item.group].includes(kind)) return;
  const s = store.get();
  const score = moveItem(s.score, kind, item.owner, verticalOnly(kind) ? { dx: 0, dy: delta.dy } : delta);
  if (score) apply({ score, selection: s.selection });
  store.set({ item: key });
}

/** Move the selected mark a little (arrow keys). Presses in a row share one undo step. */
function nudgeItem(dx: number, dy: number): void {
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
function deleteItem(): void {
  const s = store.get();
  const item = parseItemKey(s.item);
  if (!item) return;
  const score = removeItem(s.score, item.group, item.owner);
  if (score) apply({ score, selection: s.selection });
  store.set({ item: null });
}

/**
 * Reset position (Ctrl + Shift + P, as in Sibelius): the selected mark goes back where it would
 * sit; with no mark selected, every mark of the selected passage or note does.
 */
export function resetPosition(): void {
  const s = store.get();
  const item = parseItemKey(s.item);
  if (item) {
    const score = resetItem(s.score, item.group, item.owner);
    if (score) apply({ score, selection: s.selection });
    else notify('The mark is already where it would sit.');
    store.set({ item: s.item });
    return;
  }
  if (s.freeText) {
    const score = moveFreeText(s.score, s.freeText, { dx: 0, dy: 0 });
    if (score) apply({ score, selection: s.selection });
    store.set({ freeText: s.freeText });
    return;
  }
  const ids = new Set<string>();
  const bars: number[] = [];
  if (s.range) {
    const r = s.range;
    for (const part of s.score.parts) {
      if (!r.partIds.includes(part.id)) continue;
      for (let m = r.fromBar; m <= r.toBar; m++) {
        const cap = capacityAt(s.score, m);
        const measure = part.measures[m];
        if (!measure) continue;
        for (const v of voicesOf(measure)) {
          let tick = 0;
          for (const ev of v.events) {
            if (rangeContains(r, part.id, m, tick, v.voice)) ids.add(ev.id);
            tick += eventTicks(ev, cap);
          }
        }
      }
    }
    for (let m = r.fromBar; m <= r.toBar; m++) bars.push(m);
  } else if (s.selection) {
    ids.add(s.selection.eventId);
    const loc = locate(s.score, s.selection);
    if (loc && loc.tick === 0) bars.push(loc.measureIdx);
  }
  const score = ids.size || bars.length ? resetOffsets(s.score, ids, bars) : null;
  if (score) applyRange(score, s.range);
  else notify('Nothing here has been moved by hand.');
}

// --- Direct PDF export ---------------------------------------------------------------------------

/** Save the view on screen (the score or the part shown) as a PDF, without the print dialog (Ctrl+Alt+E). */
export function exportPdfView(): void {
  void import('./exportCommands').then((m) => m.exportPdf({ what: 'view' }));
}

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

// --- Guitar techniques: bends, slides, hammer-ons, palm mutes and the rest (see model/guitarTech.ts) ---

const GUITAR_NAMES: Record<GuitarKey, string> = {
  bend: 'a bend',
  release: 'a bend release',
  slide: 'a slide',
  slideInOut: 'a slide in or out',
  hopo: 'a hammer-on or pull-off',
  tap: 'tapping',
  vibrato: 'vibrato',
  harmonic: 'a harmonic',
  pm: 'palm mute',
  ring: 'let ring',
  dead: 'a dead note',
  ghost: 'a ghost note',
  position: 'another fingering',
};

/**
 * A guitar technique key: steps the selected note (or every note of a passage) through the
 * technique's states. Slides and hammer-ons reach the next note in the voice.
 */
export function guitarTech(key: GuitarKey): void {
  if (store.get().range) {
    return editRange((score, r) => {
      const parts = score.parts.filter((p) => r.partIds.includes(p.id));
      return rangeEach(score, r, (events) => {
        if (key === 'position') {
          const part = parts[0];
          if (!part || !isFretted(part.instrument)) return false;
          for (const e of events) if (e.pitches.length) stepPosition(e, tuningOf(part));
        } else techOnAll(events, key);
      });
    });
  }
  const { score, selection } = store.get();
  const target = markTarget(score, selection);
  if (!target) {
    notify(`Select a note to put ${GUITAR_NAMES[key]} on.`);
    return;
  }
  if ((key === 'slide' || key === 'hopo') && !hasTech(locate(score, target)?.event, key)) {
    const next = nextAfter(score, target);
    if (!next?.pitches.length && next?.id !== selection?.eventId) {
      notify(`${key === 'slide' ? 'A slide' : 'A hammer-on or pull-off'} goes to the next note in the voice. Write a note there first.`);
    }
  }
  const result = toggleTech(score, target, key);
  if (!result) {
    if (key === 'position') notify('This note or chord has no other place on the neck.');
    return;
  }
  if (target !== selection) result.selection = selection;
  apply(result);
}

// --- Properties panel: the selection's properties, edited beside the score (desktop) ----------------
//
// Most controls of the panel call the commands above. These are the few edits only the panel makes:
// the text, level or offset of a selected mark, a selected staff or system text, and a bar's tempo.

/** Show or hide the Properties panel (View → Properties). */
export function toggleProperties(on?: boolean): void {
  store.set({ properties: on ?? !store.get().properties });
}

/** Text kinds of the marks that are text, by item group. */
export const ITEM_TEXT_KINDS: Partial<Record<ItemGroup, TextKind>> = {
  expr: 'expr',
  tempo: 'tempo',
  chord: 'chord',
  fingering: 'finger',
  lyric: 'lyric',
  lyric2: 'lyric2',
  lyric3: 'lyric3',
  lyric4: 'lyric4',
  lyric5: 'lyric5',
  figured: 'figured',
  roman: 'roman',
};

/** A mark (the selected one by default) and the note or rest it belongs to. */
function itemOwner(key: string | null = store.get().item): { key: string; group: ItemGroup; sel: Selection } | null {
  const s = store.get();
  const item = parseItemKey(key);
  const owner = item && findOwner(s.score, item.owner);
  if (!item || !owner || owner.kind !== 'event' || !key) return null;
  return { key, group: item.group, sel: { partId: owner.partId, eventId: owner.ev.id } };
}

/**
 * Change the words of a text mark (a lyric, chord symbol, tempo or expression text...); empty
 * removes it. `key` names the mark (the selected one by default), so a field left by clicking
 * elsewhere in the score still changes the mark it was showing.
 */
export function setItemText(text: string, key: string | null = store.get().item): void {
  const found = itemOwner(key);
  const kind = found && ITEM_TEXT_KINDS[found.group];
  if (!found || !kind) return;
  const s = store.get();
  const hyphen = kind === 'lyric' && !!locate(s.score, found.sel)?.event.lyric?.hyphen;
  const result = textEdit(s.score, found.sel, kind, text, hyphen);
  if (result) apply({ score: result.score, selection: s.selection });
  if (store.get().item === found.key && !text.trim()) store.set({ item: null });
}

/** Change the level of the selected dynamic (null takes it off). */
export function setItemDynamic(level: Dynamic | null): void {
  const found = itemOwner();
  if (!found || found.group !== 'dynamic') return;
  const s = store.get();
  const now = locate(s.score, found.sel)?.event.dynamic;
  if (!now || now === level) return;
  // setDynamic takes the mark off when it is given the level it has.
  const result = edit.setDynamic(s.score, found.sel, level ?? now);
  if (result) apply({ score: result.score, selection: s.selection });
  store.set({ item: level ? found.key : null });
}

/** Put the selected mark at this offset from where it would sit, in staff spaces. Changes in a row share one undo step. */
export function setItemOffset(offset: Offset): void {
  const s = store.get();
  const item = parseItemKey(s.item);
  if (!item) return;
  const score = setOffset(s.score, GROUP_KINDS[item.group][0], item.owner, offset);
  if (score) apply({ score, selection: s.selection }, `item-offset:${s.item}`);
  store.set({ item: s.item });
}

/** Put the selected staff or system text at this offset from where it would sit. Changes in a row share one undo step. */
export function setFreeTextOffset(offset: Offset): void {
  const s = store.get();
  const found = findFreeText(s.score, s.freeText);
  if (!found) return;
  const score = moveFreeText(s.score, found.text.id, offset);
  if (score) apply({ score, selection: s.selection }, `free-offset:${found.text.id}`);
  store.set({ freeText: found.text.id });
}

/** Change the words, place or style of a staff or system text (the selected one by default). Empty words remove it. */
export function setFreeTextProps(patch: { text?: string; place?: FreeTextPlace; style?: FreeTextStyle }, id: string | null = store.get().freeText): void {
  const s = store.get();
  const found = findFreeText(s.score, id);
  if (!found) return;
  if (patch.text !== undefined && !patch.text.trim()) return deleteFreeText(found.text.id);
  const score = updateFreeText(s.score, found.text.id, patch);
  if (score) apply({ score, selection: s.selection });
}

/** The note or rest at the start of a bar that carries its tempo text: the highest staff's that has one, else the top staff's. */
function barTempoOwner(score: Score, bar: number): Selection | null {
  const first = (p: Score['parts'][number]) => p.measures[bar]?.events[0];
  const part = score.parts.find((p) => first(p)?.tempoText) ?? score.parts[0];
  const ev = part && first(part);
  return ev ? { partId: part.id, eventId: ev.id } : null;
}

/** The tempo text at the start of a bar ("Allegro", "♩ = 120"), or "". */
export function barTempoText(score: Score, bar: number): string {
  const owner = barTempoOwner(score, bar);
  return (owner && locate(score, owner)?.event.tempoText) ?? '';
}

/** Set the tempo text at the start of a bar (the selected one by default); empty removes it. */
export function setTempoAtBar(text: string, bar = selectedBar()): void {
  const s = store.get();
  const owner = barTempoOwner(s.score, bar);
  const result = owner && setTextMark(s.score, owner, 'tempo', text);
  if (result) apply({ score: result.score, selection: s.selection });
}
