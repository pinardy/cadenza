/** Note entry and editing: pitches, rests, note values, ties, slurs, tuplets, voices, grace notes, drum sounds. */
import { barTicks, canWrite, durTicks, type NoteValue, tupletStack, unsupportedNestings } from '../../model/durations';
import { markTarget, referencePitch } from '../../model/cursor';
import { fromDiatonic, nearestStep, spellMidi } from '../../model/pitch';
import { capacityAt, locate, timeAt } from '../../model/score';
import { addGrace as addGraceNote, deleteGrace, locateGrace, setGraceAccidental, setGracePitch, setGraceSlash, setGraceValue, transposeGrace } from '../../model/grace';
import { shortenSlur, toggleSlur } from '../../model/spans';
import type { DurationBase, Pitch, Score, Selection, Step, VoiceNo, TupletRef, NoteHead } from '../../model/types';
import { store } from '../store';
import { rangeSteps, rangeEach } from '../../model/range';
import { displayScore, editShown, partShift } from '../../model/written';
import { applyHead, drumEntry, fitDrumNotes, gmSound, hasHead, setNotehead, soundPitch } from '../../model/percussion';
import * as edit from '../../model/edit';
import * as lines from '../../model/lines';
import * as intervals from '../../model/intervals';
import { cycleCourtesy, cycleCourtesyRange, type CourtesyChoice } from '../../model/accidentals';
import { nudgeQuarter, rangeQuarter } from '../../model/quarterTones';
import { deleteRange } from './clipboard';
import { deleteFilteredSelection, nudgeFiltered } from './filters';
import { apply, applyRange, audition, auditionSelected, deleteItem, editRange, editSelected, editSelectedShown, kitOf, notify, nudgeFreeText, nudgeItem, select, shownKeyAt, soundingAtSelection, spanOverRange } from './shared';
import { deleteFreeText } from './text';
import { editLastReinput, reinputNear, reinputPitches } from './reinput';

// --- Notes -------------------------------------------------------------------------------------

/** Enter a pitch as it is shown on the staff (written pitch for a transposing part). */
function enterPitch(written: Pitch, forceChord = false, silent = false): void {
  const s = store.get();
  const sel = s.selection;
  if (!sel) return;
  // Percussion: the notehead (and so the sound) comes from the staff's drum map.
  const kit = kitOf(s.score, sel.partId);
  const pitch = kit ? drumEntry(kit, written) : written;
  // Re-input pitches: the pitch replaces the note's own and moves on; a chord note joins the note just re-input.
  if (s.reinput && !sel.grace) {
    if (!s.chord && !forceChord) return reinputPitches([pitch], silent);
    // Before the first pitch, a chord note joins the selected note as usual.
    if (editLastReinput((score, at) => edit.toggleChordPitch(score, at, pitch, s.value))) return;
  }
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
  const near = s.reinput && !s.selection.grace ? reinputNear(s, s.selection, addToChord || s.chord) : referencePitch(displayScore(s.score, s.concertPitch), s.selection);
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
  const onNote = !!loc && !!s.selection && loc.event.pitches.length > 0;
  const from = onNote && loc ? loc.event : s.value;
  const value: NoteValue = { base: from.base, dots: from.dots ? 0 : 1 };
  // 64th notes: the dot would be a 128th, shorter than any note there is.
  if (!canWrite(value)) {
    notify('A 64th note cannot be dotted: the dot would be worth a 128th note, and the shortest note is a 64th.');
    return;
  }
  store.set({ value });
  if (onNote && s.selection) apply(edit.setValue(s.score, s.selection, value));
}

export function accidental(alter: number): void {
  const { score, selection } = store.get();
  if (selection && kitOf(score, selection.partId)) {
    notify('Notes on a percussion staff have no sharps or flats.');
    return;
  }
  // Re-input pitches: on the note just re-input.
  if (editLastReinput((score, sel) => edit.setAccidental(score, sel, alter))) return;
  if (editSelectedShown((score, sel) => (sel.grace ? setGraceAccidental(score, sel, alter) : edit.setAccidental(score, sel, alter)))) auditionSelected();
}

// --- Quarter-tones ---
/** Move the selected note, chord or grace note (or every note of a passage) up or down by a quarter-tone. */
export function quarterTone(dir: 1 | -1): void {
  const { score, selection, range } = store.get();
  if (range) return editRange((src, r) => rangeQuarter(src, r, dir), 'range-quarter');
  if (!selection) return;
  if (kitOf(score, selection.partId)) {
    notify('Notes on a percussion staff have no sharps or flats.');
    return;
  }
  const change = (src: Score, sel: Selection) => nudgeQuarter(src, sel, dir);
  if (editLastReinput(change, `quarter:reinput:${selection.eventId}`)) return;
  if (editSelectedShown(change, `quarter:${selection.grace ?? selection.eventId}`)) auditionSelected();
}

// --- Courtesy accidentals ---
const COURTESY_NOTICE = { show: 'The accidental always shows.', bracketed: 'The accidental shows in brackets.', auto: 'The accidental shows only where the key and bar need it.' };

/** Courtesy accidental: the selected note (or passage) cycles auto, show, bracketed, or takes the setting chosen. Display only. */
export function courtesyAccidental(choice?: CourtesyChoice): void {
  const { score, selection, range } = store.get();
  if (range) {
    const result = cycleCourtesyRange(score, range, choice);
    if (!result || !applyRange(result.score, range)) notify('There are no notes in the selection to change.');
    else notify(COURTESY_NOTICE[result.courtesy ?? 'auto']);
    return;
  }
  if (selection && kitOf(score, selection.partId)) {
    notify('Notes on a percussion staff have no sharps or flats.');
    return;
  }
  const result = selection && cycleCourtesy(score, selection, choice);
  if (!result) {
    notify('Select a note to show its accidental.');
    return;
  }
  if (apply(result)) notify(COURTESY_NOTICE[result.courtesy ?? 'auto']);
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
  if (problem === 'short') return `64th notes cannot go in ${stack.length ? 'this tuplet inside the other' : `a tuplet of ${actual}`}: they would not land on exact ticks. Use 32nd notes or longer here.`;
  if (stack.length) return 'A tuplet of this note value does not fit in the rest of the tuplet. Choose a shorter value or an earlier note.';
  return 'A tuplet of this note value does not fit in the rest of the bar. Choose a shorter value or an earlier beat.';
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
  // Re-input pitches: on the note just re-input.
  if (editLastReinput(change, `nudge:reinput:${selection.eventId}`)) return;
  if (editSelectedShown(change, `nudge:${selection.grace ?? selection.eventId}`)) auditionSelected();
}

// --- Interval entry ------------------------------------------------------------------------------

/**
 * Interval keys: add a note a 2nd to a 9th above the top note of the selected note or chord (dir -1:
 * below its bottom note), in the key, as in Sibelius. Straight after writing it goes on the note just
 * written; on a passage, on every note of it. A transposing part counts on the staff as written.
 */
export function addInterval(n: number, dir: 1 | -1 = 1): void {
  const s = store.get();
  if (s.range) return editRange((score, r) => intervals.rangeInterval(score, r, n, dir));
  const sel = s.selection;
  const target = markTarget(s.score, sel);
  if (!sel || !target) {
    notify('Select a note to add an interval to.');
    return;
  }
  if (kitOf(s.score, target.partId)) {
    notify('Intervals are for pitched staves, not drum staves.');
    return;
  }
  const result = editShown(s.score, target.partId, s.concertPitch, (shown) => intervals.addInterval(shown, target, n, dir));
  // The cursor stays put, so writing carries on from there.
  if (result) result.selection = sel;
  if (!apply(result)) {
    notify(`${n === 8 ? 'An' : 'A'} ${intervals.intervalOrdinal(n)} ${dir > 0 ? 'above' : 'below'} would be off the keyboard.`);
    return;
  }
  const chord = locate(store.get().score, target)?.event.pitches;
  if (chord) audition(chord);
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

/** The beat `across` (0 to 1) of the way through a bar, where a note of `value` still fits. */
export function beatAt(score: Score, measureIdx: number, across: number, value: NoteValue): number {
  const time = timeAt(score, measureIdx);
  const beat = barTicks(time) / time.beats;
  // A pickup bar is shorter: its beats are counted from where it ends.
  const cap = capacityAt(score, measureIdx);
  const shift = (barTicks(time) - cap) % beat;
  const latest = Math.max(0, cap - durTicks(value.base, value.dots));
  const onBeat = (t: number) => Math.max(0, Math.floor((t + shift) / beat) * beat - shift);
  return Math.min(onBeat(across * cap), onBeat(latest));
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
  // An empty bar has one target, so use where the tap fell to choose the beat.
  const tick = loc.event.measureRest ? beatAt(s.score, tap.measureIdx, tap.across, s.value) : loc.tick;
  const result = editShown(s.score, tap.partId, s.concertPitch, (score) =>
    edit.enterNoteAt(score, tap.partId, tap.measureIdx, tick, [pitch], s.value, false, loc.voice),
  );
  if (apply(result)) audition(soundingAtSelection(s.score, selection, [pitch]));
}

// --- MIDI ----------------------------------------------------------------------------------------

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
  // Re-input pitches: the chord replaces the note at the cursor.
  if (s.reinput) return reinputPitches(pitches);
  if (apply(editShown(s.score, sel.partId, s.concertPitch, (score) => edit.enterNote(score, sel, pitches, s.value)))) {
    audition(soundingAtSelection(s.score, sel, pitches));
  }
}

// --- Percussion: drum sounds and noteheads ---------------------------------------------------------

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
