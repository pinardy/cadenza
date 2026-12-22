/**
 * The keymap: every keyboard shortcut as data.
 *
 * Each command has an id, a plain-English label, a group, its default key bindings and a run()
 * that calls the command layer (src/state/commands.ts in the app, a stub in tests). The Help
 * dialog, the Keyboard shortcuts dialog and the keypad's key hints all read this table, so a
 * user's rebinding shows up everywhere.
 *
 * To add a shortcut: add one entry to COMMANDS below (in the group it belongs to). If run() needs
 * a command that the layer doesn't have yet, add its name to LayerFns. Use `family` to fold a set of
 * commands into one row of the Help dialog (A–G, 1–6...). Defaults must not collide with another
 * command's defaults (a test checks this).
 *
 * Matching rules (dispatch):
 *  - Ctrl matches Ctrl or ⌘ (Mac); Alt and Ctrl must match exactly.
 *  - Letters match either case; Shift must match exactly (Shift + A is a different command).
 *  - Other printed characters ('.', '/', '?', '1') match the character typed, whatever Shift is,
 *    because Shift is part of how the character is typed on many layouts.
 *  - Named keys (arrows, Space, Delete, Escape) need Shift to match exactly.
 *  - Extra modifiers don't block a key: when nothing is bound to the combination pressed, a
 *    press with Shift runs the command for the same press without Shift (Shift + T ties, Ctrl +
 *    Shift + V pastes), unless that command is `strict`. Alt + ← → move like ← → (so Alt + ← never
 *    sends the browser back a page).
 *  - A binding with `code` matches the physical key (e.code). Alt combos use it, because on a Mac
 *    Alt changes the character typed (Alt + 2 types ™).
 *  - Nothing fires while typing in a field or while a dialog is open.
 */
import type * as Commands from '../state/commands';
import type * as Review from '../state/review';
import type * as PencilMarks from '../state/pencilMarks';

export interface Binding {
  /** KeyboardEvent.key: a lower-case letter, a character ('.', '?') or a key name ('ArrowUp', ' '). */
  key?: string;
  /** KeyboardEvent.code, for Alt combos: 'Digit1', 'Slash', 'KeyA'. */
  code?: string;
  /** Ctrl, or ⌘ on a Mac. */
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
  /**
   * Two-key sequence: the second press, made after this one (Ctrl + J, then T). A combination that
   * starts a sequence is never a shortcut on its own as well (see sequenceProblem).
   */
  then?: Binding;
}

/** The commands the keymap calls. */
type LayerFns = Pick<
  typeof Commands,
  | 'enterLetter'
  | 'chooseBase'
  | 'toggleDot'
  | 'enterRest'
  | 'accidental'
  | 'quarterTone'
  | 'tie'
  | 'slur'
  | 'slurShorter'
  | 'tuplet'
  | 'zoomIn'
  | 'zoomOut'
  | 'resetZoom'
  | 'openGoToBar'
  | 'nestTuplet'
  | 'hairpin'
  | 'gliss'
  | 'addGrace'
  | 'startText'
  | 'rehearsalMark'
  | 'pedal'
  | 'togglePencil'
  // Re-input pitches
  | 'toggleReinput'
  | 'stopReinput'
  | 'setVoice'
  | 'deleteSelected'
  | 'repeatSelection'
  | 'nudge'
  | 'move'
  | 'moveBar'
  | 'moveStaff'
  | 'extendRange'
  | 'extendRangeBar'
  | 'extendRangeStaff'
  | 'rangeSemitone'
  | 'selectAll'
  | 'copySelection'
  | 'cutSelection'
  | 'paste'
  | 'togglePlayback'
  | 'stopPlayback'
  | 'clearRange'
  | 'select'
  | 'undo'
  | 'redo'
  | 'saveFile'
  | 'saveFileAs'
  | 'openFile'
  // Direct PDF export
  | 'exportPdfView'
  | 'addBarAtEnd'
  // Text leftovers
  | 'startFreeText'
  | 'twoNoteTremolo'
  // Guitar and rhythm section
  | 'slashes'
  | 'barRepeat'
  // Theory tools
  | 'respell'
  | 'respellToKey'
  // Courtesy accidentals
  | 'courtesyAccidental'
  // Staves
  | 'crossStaff'
  | 'pasteAsCue'
  // Filters
  | 'openFilter'
  // Find and replace
  | 'openFindReplace'
  // Percussion
  | 'drumSound'
  // Lines and ornaments
  | 'octaveLine'
  | 'trillLine'
  | 'ornament'
  | 'breathMark'
  | 'jazzMark'
  | 'arpeggio'
  // Guitar techniques
  | 'guitarTech'
  // Drag items
  | 'resetPosition'
  // Interval entry and articulation keys
  | 'addInterval'
  | 'articulation'
  // Stems and beams
  | 'flipStem'
  | 'beam'
> &
  // Review: versions, comments, timeline (src/state/review.ts)
  Pick<typeof Review, 'saveVersionPrompt' | 'addCommentHere' | 'toggleTimeline'> &
  // Pencil marks (src/state/pencilMarks.ts)
  Pick<typeof PencilMarks, 'togglePencilMarks'>;

/** What run() gets: the commands, a peek at editor state, and app-level actions. */
export interface CommandLayer extends LayerFns {
  /** Live recording: start a take, or stop the one running (src/state/recorder.ts). */
  toggleRecording(): void;
  /** Microphone input: start listening in the mode chosen, or stop (src/state/micInput.ts). */
  toggleMic(): void;
  state(): { playing: boolean; range: unknown; pencil: boolean; reinput?: unknown };
  help(): void;
  /** Performance mode: the score full screen for reading on a stand (src/state/performance.ts). */
  perform(): void;
  /** Command search: find any command by name and run it (src/ui/commandSearch.ts). */
  commandSearch(): void;
  /** Running inside another page's frame: no file saving. */
  embedded: boolean;
}

export type Group = 'Notes' | 'Marks' | 'Text' | 'Navigation' | 'Selection' | 'Playback' | 'Edit' | 'File' | 'Help';

export const GROUPS: Group[] = ['Notes', 'Marks', 'Text', 'Navigation', 'Selection', 'Playback', 'Edit', 'File', 'Help'];

export interface KeyCommand {
  id: string;
  /** Plain English, as in the Help dialog. */
  label: string;
  group: Group;
  /** Commands of one family share a row in the Help dialog, under the family's label. */
  family?: string;
  keys: Binding[];
  /** Don't run when Shift is added to the key (Shift + R, Ctrl + Shift + K are left free). */
  strict?: boolean;
  run(c: CommandLayer): void;
}

/** Help-dialog wording for rows that fold several commands together. */
export const FAMILIES: Record<string, string> = {
  notes: 'Write that note at the cursor and move on',
  chordNotes: 'Add that note to the selected chord',
  values: '32nd, 16th, eighth, quarter, half, whole',
  accidentals: 'Natural, sharp, flat',
  voices: 'Write in voice 1, 2, 3 or 4 (more lines of notes on the same staff)',
  tuplets: 'Tuplet at the cursor: 2 to 9 notes in the time of the next lower count. Inside a tuplet of another size it nests; the same size removes it',
  hairpins: 'Crescendo or diminuendo hairpin to the next note; again to stretch it',
  gliss: 'Glissando to the next note: straight or wavy; again to remove it',
  step: 'Move the note (or a passage, in its key) by a step',
  octave: 'Move the note by an octave',
  zoom: 'Zoom in, zoom out, or back to 100% (Ctrl + scroll wheel zooms too)',
  noteNav: 'Previous or next note',
  barNav: 'Previous or next bar',
  staffNav: 'Staff above or below',
  extend: 'Select a passage from the selected note, or stretch it by a note',
  extendBar: 'Stretch the passage by a bar',
  extendStaff: 'Stretch the passage to the staff above or below',
  semitone: 'Move every note of the passage a semitone (no passage: the note a step)',
  quarterTone: 'Move the note, or every note of the passage, by a quarter-tone (half sharps and flats)',
  clipboard: 'Copy or cut the passage (or the selected note)',
  slashes: 'Show the bar or passage as beat slashes or rhythm slashes (again for notes); they play silent',
  barRepeats: 'Repeat sign (%) on the bar, or on every bar of the passage: repeats the bar before, or the two bars before; again to remove it',
  // Lines and ornaments
  octaveLines: 'Octave line from the note to the next (over a passage when one is selected): 8va, 8vb, 15ma, 15mb. Again to remove it',
  mordents: 'Mordent or inverted mordent on the note; again to remove it',
  turns: 'Turn or inverted turn on the note; again to remove it',
  // Stems and beams
  beams: 'Start a new beam at the note, join it to the beam before, or no beam (on a passage: beam it as one group, or unbeam it); again for automatic',
  // Staves
  crossStaff: 'Move the note or passage to the other staff of a piano, or back to its own',
  drums: 'Drum staff: write that sound of the drum map (1 bass drum, 2 snare, 3 hi-hat, 4 open hi-hat, 5 crash, 6 ride, 7 to 9 toms, 0 hi-hat pedal)',
  // Interval entry
  intervals: 'Add a note a 2nd to a 9th (8: an octave) above the top note, in the key: on the note just written, the selected chord, or every note of a passage',
  intervalsBelow: 'Add a note a 2nd to a 9th (8: an octave) below the bottom note, in the key',
};

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'] as const;
const VALUES = [
  ['1', '32', '32nd note'],
  ['2', '16', '16th note'],
  ['3', '8', 'Eighth note'],
  ['4', 'q', 'Quarter note'],
  ['5', 'h', 'Half note'],
  ['6', 'w', 'Whole note'],
] as const;
const INTERVAL_NAMES: Record<number, string> = { 2: '2nd', 3: '3rd', 4: '4th', 5: '5th', 6: '6th', 7: '7th', 8: 'octave', 9: '9th' };
const TUPLET_NAMES: Record<number, string> = { 2: 'Duplet', 3: 'Triplet', 4: 'Quadruplet', 5: 'Quintuplet', 6: 'Sextuplet', 7: 'Septuplet', 9: 'Nonuplet' };

/**
 * Every shortcut, in the order the Help dialog lists them within a group.
 * Ids are stored in users' preferences: don't rename them.
 */
export const COMMANDS: KeyCommand[] = [
  // --- Notes -------------------------------------------------------------------------------
  ...LETTERS.map(
    (L): KeyCommand => ({ id: `note.${L.toLowerCase()}`, label: `Write ${L}`, group: 'Notes', family: 'notes', keys: [{ key: L.toLowerCase() }], run: (c) => c.enterLetter(L, false) }),
  ),
  ...LETTERS.map(
    (L): KeyCommand => ({
      id: `chord.${L.toLowerCase()}`,
      label: `Add ${L} to the chord`,
      group: 'Notes',
      family: 'chordNotes',
      keys: [{ key: L.toLowerCase(), shift: true }],
      run: (c) => c.enterLetter(L, true),
    }),
  ),
  ...VALUES.map(([k, base, label]): KeyCommand => ({ id: `value.${base}`, label, group: 'Notes', family: 'values', keys: [{ key: k }], run: (c) => c.chooseBase(base) })),
  // 64th notes: the key left of 1 (one shorter than the 32nd), so 1 to 6 stay as they were.
  { id: 'value.64', label: '64th note', group: 'Notes', keys: [{ code: 'Backquote' }], run: (c) => c.chooseBase('64') },
  { id: 'dot', label: 'Dotted', group: 'Notes', keys: [{ key: '.' }], run: (c) => c.toggleDot() },
  { id: 'rest', label: 'Rest', group: 'Notes', keys: [{ key: '0' }], run: (c) => c.enterRest() },
  { id: 'natural', label: 'Natural', group: 'Notes', family: 'accidentals', keys: [{ key: '7' }], run: (c) => c.accidental(0) },
  { id: 'sharp', label: 'Sharp', group: 'Notes', family: 'accidentals', keys: [{ key: '8' }], run: (c) => c.accidental(1) },
  { id: 'flat', label: 'Flat', group: 'Notes', family: 'accidentals', keys: [{ key: '9' }], run: (c) => c.accidental(-1) },
  // Courtesy accidentals: Alt + 7, beside the accidental keys (Alt + 8 and 9 are octave lines).
  { id: 'courtesyAccidental', label: 'Courtesy accidental: always show the note\'s accidental, then show it in brackets, then only where needed', group: 'Notes', keys: [{ code: 'Digit7', alt: true }], strict: true, run: (c) => c.courtesyAccidental() },
  { id: 'voice1', label: 'Write in voice 1', group: 'Notes', family: 'voices', keys: [{ code: 'Digit1', alt: true }], run: (c) => c.setVoice(1) },
  { id: 'voice2', label: 'Write in voice 2 (a second line on the same staff)', group: 'Notes', family: 'voices', keys: [{ code: 'Digit2', alt: true }], run: (c) => c.setVoice(2) },
  { id: 'voice3', label: 'Write in voice 3 (stems up, beside voice 1)', group: 'Notes', family: 'voices', keys: [{ code: 'Digit3', alt: true }], run: (c) => c.setVoice(3) },
  { id: 'voice4', label: 'Write in voice 4 (stems down, beside voice 2)', group: 'Notes', family: 'voices', keys: [{ code: 'Digit4', alt: true }], run: (c) => c.setVoice(4) },
  { id: 'grace', label: 'Grace note before the note (again for another). Type a letter to set its pitch', group: 'Notes', keys: [{ key: '/' }], run: (c) => c.addGrace(true) },
  { id: 'appoggiatura', label: 'Appoggiatura: a grace note without a slash', group: 'Notes', keys: [{ code: 'Slash', alt: true }], run: (c) => c.addGrace(false) },
  { id: 'delete', label: 'Turn the note into a rest (or remove the grace note)', group: 'Notes', keys: [{ key: 'Delete' }, { key: 'Backspace' }], run: (c) => c.deleteSelected() },
  { id: 'pencil', label: 'Write mode: click the staff to place notes', group: 'Notes', keys: [{ key: 'n' }], run: (c) => c.togglePencil() },
  // Interval entry: Ctrl + Alt + 2 … 9 (⌥⌘ on a Mac) add a 2nd … 9th above, with Shift below. Plain, Shift, Ctrl and Alt + digits are taken.
  ...[2, 3, 4, 5, 6, 7, 8, 9].map(
    (n): KeyCommand => ({
      id: `interval.${n}`,
      label: `Add ${n === 8 ? 'an' : 'a'} ${INTERVAL_NAMES[n]} above the note (the top note of a chord, or every note of a passage)`,
      group: 'Notes',
      family: 'intervals',
      keys: [{ code: `Digit${n}`, ctrl: true, alt: true }],
      strict: true,
      run: (c) => c.addInterval(n, 1),
    }),
  ),
  ...[2, 3, 4, 5, 6, 7, 8, 9].map(
    (n): KeyCommand => ({
      id: `intervalBelow.${n}`,
      label: `Add ${n === 8 ? 'an' : 'a'} ${INTERVAL_NAMES[n]} below the note (the bottom note of a chord, or every note of a passage)`,
      group: 'Notes',
      family: 'intervalsBelow',
      keys: [{ code: `Digit${n}`, ctrl: true, alt: true, shift: true }],
      run: (c) => c.addInterval(n, -1),
    }),
  ),
  // Re-input pitches: Ctrl + Shift + I, as in Sibelius (the page takes it before the browser's developer tools).
  { id: 'reinput', label: 'Re-input pitches: keep the rhythm and type new pitches over the notes, from the selected note or passage. Esc stops', group: 'Notes', keys: [{ key: 'i', ctrl: true, shift: true }], run: (c) => c.toggleReinput() },
  // --- Percussion: Shift + 1 … Shift + 0 write the drum map's sounds in turn (the physical keys, whatever Shift types).
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(
    (n): KeyCommand => ({
      id: `drumSound.${n}`,
      label: `Drum sound ${n} of the staff's drum map`,
      group: 'Notes',
      family: 'drums',
      keys: [{ code: `Digit${n % 10}`, shift: true }],
      run: (c) => c.drumSound(n - 1),
    }),
  ),

  // --- Marks -------------------------------------------------------------------------------
  { id: 'tie', label: 'Tie to the next note', group: 'Marks', keys: [{ key: 't' }], run: (c) => c.tie() },
  { id: 'slur', label: 'Slur to the next note; again to stretch it. On its first note: remove it', group: 'Marks', keys: [{ key: 's' }], run: (c) => c.slur() },
  { id: 'slurShorter', label: 'Shorten the slur by a note', group: 'Marks', keys: [{ key: 's', shift: true }], run: (c) => c.slurShorter() },
  { id: 'triplet', label: 'Triplet at the cursor; again to remove it', group: 'Marks', keys: [{ key: 'p' }], run: (c) => c.tuplet(3) },
  // Nested tuplets: a triplet inside the tuplet at the cursor, even inside a triplet.
  { id: 'nestTriplet', label: 'Triplet inside the tuplet at the cursor (even inside a triplet)', group: 'Marks', keys: [{ key: 'p', shift: true }], run: (c) => c.nestTuplet(3) },
  ...[2, 3, 4, 5, 6, 7, 9].map(
    (n): KeyCommand => ({ id: `tuplet.${n}`, label: `${TUPLET_NAMES[n]}`, group: 'Marks', family: 'tuplets', keys: [{ key: String(n), ctrl: true }], run: (c) => c.tuplet(n) }),
  ),
  { id: 'cresc', label: 'Crescendo hairpin to the next note; again to stretch it', group: 'Marks', family: 'hairpins', keys: [{ key: 'h' }], run: (c) => c.hairpin('cresc') },
  { id: 'dim', label: 'Diminuendo hairpin to the next note; again to stretch it', group: 'Marks', family: 'hairpins', keys: [{ key: 'h', shift: true }], run: (c) => c.hairpin('dim') },
  // Pedalling
  { id: 'pedal', label: 'Sustain pedal: Ped., then *, then * Ped. (change), then none; on a passage, pedal over it', group: 'Marks', keys: [{ code: 'KeyP', alt: true }], strict: true, run: (c) => c.pedal() },
  { id: 'gliss', label: 'Glissando to the next note; again to remove it', group: 'Marks', family: 'gliss', keys: [{ key: 'l' }], run: (c) => c.gliss('straight') },
  { id: 'glissWavy', label: 'Wavy glissando to the next note; again to remove it', group: 'Marks', family: 'gliss', keys: [{ key: 'l', shift: true }], run: (c) => c.gliss('wavy') },
  // Text leftovers: two-note tremolo (Alt+T, as Ctrl+T is the browser's).
  { id: 'twoNoteTremolo', label: 'Two-note tremolo: the note alternates with the next one (again for 2 and 3 beams, then off)', group: 'Marks', keys: [{ code: 'KeyT', alt: true }], strict: true, run: (c) => c.twoNoteTremolo() },
  // Guitar and rhythm section: slash notation over the bar or passage (Alt+S; Alt+Shift+S keeps the rhythm).
  { id: 'beatSlashes', label: 'Beat slashes: show the bar or passage as one slash a beat (again for notes)', group: 'Notes', family: 'slashes', keys: [{ code: 'KeyS', alt: true }], strict: true, run: (c) => c.slashes('beat') },
  { id: 'rhythmSlashes', label: 'Rhythm slashes: show the bar or passage as its rhythm with slash heads (again for notes)', group: 'Notes', family: 'slashes', keys: [{ code: 'KeyS', alt: true, shift: true }], strict: true, run: (c) => c.slashes('rhythm') },
  { id: 'barRepeat1', label: 'One-bar repeat (%): the bar or passage repeats the bar before (again to remove it)', group: 'Notes', family: 'barRepeats', keys: [{ code: 'Digit5', alt: true }], strict: true, run: (c) => c.barRepeat(1) },
  { id: 'barRepeat2', label: 'Two-bar repeat: two bars repeat the two before (again to remove it)', group: 'Notes', family: 'barRepeats', keys: [{ code: 'Digit5', alt: true, shift: true }], strict: true, run: (c) => c.barRepeat(2) },
  // --- Articulations: Alt + the key that carries the mark's shape: . staccato, > (Shift + .) accent, - tenuto, ^ (6) marcato.
  { id: 'staccato', label: 'Staccato on the note (or every note of the passage); again to remove it', group: 'Marks', keys: [{ code: 'Period', alt: true }], strict: true, run: (c) => c.articulation('staccato') },
  { id: 'accent', label: 'Accent on the note (or every note of the passage); again to remove it', group: 'Marks', keys: [{ code: 'Period', alt: true, shift: true }], run: (c) => c.articulation('accent') },
  { id: 'tenuto', label: 'Tenuto on the note (or every note of the passage); again to remove it', group: 'Marks', keys: [{ code: 'Minus', alt: true }], strict: true, run: (c) => c.articulation('tenuto') },
  { id: 'marcato', label: 'Marcato on the note (or every note of the passage); again to remove it', group: 'Marks', keys: [{ code: 'Digit6', alt: true }], strict: true, run: (c) => c.articulation('marcato') },
  // --- Stems and beams: X flips the stem (as in Sibelius); Alt + K starts a beam (Shift joins it), Alt + N takes it off.
  { id: 'flipStem', label: 'Flip the stem: the other way from how it is drawn (with its beam); again for automatic. On a passage, every note flips', group: 'Notes', keys: [{ key: 'x' }], run: (c) => c.flipStem() },
  { id: 'beamStart', label: 'Start a new beam at the note (on a passage: at its start); again for automatic beaming', group: 'Notes', family: 'beams', keys: [{ code: 'KeyK', alt: true }], strict: true, run: (c) => c.beam('break') },
  { id: 'beamJoin', label: 'Join the note to the beam before it (on a passage: beam it as one group); again for automatic beaming', group: 'Notes', family: 'beams', keys: [{ code: 'KeyK', alt: true, shift: true }], run: (c) => c.beam('join') },
  { id: 'beamNone', label: 'No beam: the note (or every note of the passage) gets its own flag; again for automatic beaming', group: 'Notes', family: 'beams', keys: [{ code: 'KeyN', alt: true }], strict: true, run: (c) => c.beam('none') },
  // --- Lines and ornaments: octave lines on Alt + 8 and 9 (Shift for below), ornaments on Alt + letters.
  { id: 'octave8va', label: '8va: an octave line from the note to the next (or over the passage)', group: 'Marks', family: 'octaveLines', keys: [{ code: 'Digit8', alt: true }], strict: true, run: (c) => c.octaveLine('8va') },
  { id: 'octave8vb', label: '8vb: an octave-lower line from the note to the next (or over the passage)', group: 'Marks', family: 'octaveLines', keys: [{ code: 'Digit8', alt: true, shift: true }], run: (c) => c.octaveLine('8vb') },
  { id: 'octave15ma', label: '15ma: a two-octave line from the note to the next (or over the passage)', group: 'Marks', family: 'octaveLines', keys: [{ code: 'Digit9', alt: true }], strict: true, run: (c) => c.octaveLine('15ma') },
  { id: 'octave15mb', label: '15mb: a two-octave-lower line from the note to the next (or over the passage)', group: 'Marks', family: 'octaveLines', keys: [{ code: 'Digit9', alt: true, shift: true }], run: (c) => c.octaveLine('15mb') },
  { id: 'trillLine', label: 'Trill line: tr with a wavy line over the note (over the passage when one is selected); again to remove it', group: 'Marks', keys: [{ code: 'KeyT', alt: true, shift: true }], run: (c) => c.trillLine() },
  { id: 'mordent', label: 'Mordent on the note; again to remove it', group: 'Marks', family: 'mordents', keys: [{ code: 'KeyM', alt: true }], strict: true, run: (c) => c.ornament('mordent') },
  { id: 'invMordent', label: 'Inverted mordent on the note; again to remove it', group: 'Marks', family: 'mordents', keys: [{ code: 'KeyM', alt: true, shift: true }], run: (c) => c.ornament('invmordent') },
  { id: 'turn', label: 'Turn on the note; again to remove it', group: 'Marks', family: 'turns', keys: [{ code: 'KeyG', alt: true }], strict: true, run: (c) => c.ornament('turn') },
  { id: 'invTurn', label: 'Inverted turn on the note; again to remove it', group: 'Marks', family: 'turns', keys: [{ code: 'KeyG', alt: true, shift: true }], run: (c) => c.ornament('invturn') },
  { id: 'breathMark', label: 'Breath mark after the note, then a caesura, then none', group: 'Marks', keys: [{ code: 'Comma', alt: true }], strict: true, run: (c) => c.breathMark() },
  { id: 'arpeggio', label: 'Arpeggio line before the chord: plain, arrow up, arrow down, then none (a passage over both piano staves rolls as one)', group: 'Marks', keys: [{ code: 'KeyA', alt: true }], strict: true, run: (c) => c.arpeggio() },
  { id: 'jazzMark', label: 'Jazz mark: fall, then doit, scoop, plop, then none', group: 'Marks', keys: [{ code: 'KeyJ', alt: true }], strict: true, run: (c) => c.jazzMark() },
  // --- Guitar techniques (on a guitar or bass guitar; Alt + letters, Shift for the second kind).
  { id: 'gtrBend', label: 'Guitar bend: ½, then full, 1½, 2, then none', group: 'Marks', keys: [{ code: 'KeyB', alt: true }], strict: true, run: (c) => c.guitarTech('bend') },
  { id: 'gtrRelease', label: 'Bend and release, then pre-bend, then pre-bend and release', group: 'Marks', keys: [{ code: 'KeyB', alt: true, shift: true }], run: (c) => c.guitarTech('release') },
  { id: 'gtrHopo', label: 'Hammer-on or pull-off to the next note; again to remove it', group: 'Marks', keys: [{ code: 'KeyH', alt: true }], strict: true, run: (c) => c.guitarTech('hopo') },
  { id: 'gtrSlide', label: 'Guitar slide to the next note, then a legato slide, then none', group: 'Marks', keys: [{ code: 'KeyL', alt: true }], strict: true, run: (c) => c.guitarTech('slide') },
  { id: 'gtrSlideInOut', label: 'Slide in from below, from above, slide out down, up, then none', group: 'Marks', keys: [{ code: 'KeyL', alt: true, shift: true }], run: (c) => c.guitarTech('slideInOut') },
  { id: 'gtrVibrato', label: 'Vibrato over the note, then wide vibrato, then none', group: 'Marks', keys: [{ code: 'KeyV', alt: true }], strict: true, run: (c) => c.guitarTech('vibrato') },
  { id: 'gtrPalmMute', label: 'Palm mute (P.M.) over the note or passage; again to remove it', group: 'Marks', keys: [{ code: 'KeyU', alt: true }], strict: true, run: (c) => c.guitarTech('pm') },
  { id: 'gtrLetRing', label: 'Let ring over the note or passage; again to remove it', group: 'Marks', keys: [{ code: 'KeyU', alt: true, shift: true }], run: (c) => c.guitarTech('ring') },

  // --- Text --------------------------------------------------------------------------------
  { id: 'lyrics', label: 'Lyrics: type a syllable under the note. Space moves on, - adds a hyphen, Enter finishes', group: 'Text', keys: [{ key: 'l', ctrl: true }], strict: true, run: (c) => c.startText('lyric') },
  // Text and string markings (Ctrl+R reloads the page, so rehearsal marks use Alt+R).
  { id: 'lyricsVerse2', label: 'Lyrics, verse 2: a second line of words under verse 1', group: 'Text', keys: [{ code: 'KeyL', ctrl: true, alt: true }], strict: true, run: (c) => c.startText('lyric2') },
  { id: 'tempoText', label: 'Tempo text above the staff (Allegro, rit., a tempo; "♩ = 132" sets the tempo)', group: 'Text', keys: [{ code: 'KeyT', ctrl: true, alt: true }], strict: true, run: (c) => c.startText('tempo') },
  { id: 'expressionText', label: 'Expression text below the staff (dolce, espressivo, sul tasto)', group: 'Text', keys: [{ key: 'e', ctrl: true }], strict: true, run: (c) => c.startText('expr') },
  { id: 'fingering', label: 'Fingering above the note: 0 to 4, one per note of a chord', group: 'Text', keys: [{ code: 'KeyF', ctrl: true, alt: true }], strict: true, run: (c) => c.startText('finger') },
  { id: 'rehearsalMark', label: 'Rehearsal mark (the next letter) over the bar; again to remove it', group: 'Text', keys: [{ code: 'KeyR', alt: true }], strict: true, run: (c) => c.rehearsalMark() },
  // Text leftovers: staff and system text (Ctrl+T, Sibelius's technique text, is the browser's).
  { id: 'staffText', label: 'Staff text at the note, above or below the staff (style and place in the box). Drag to move it', group: 'Text', keys: [{ key: 'x', ctrl: true, shift: true }], strict: true, run: (c) => c.startFreeText('above') },
  { id: 'systemText', label: 'System text over the top of the system ("Slowly, with feeling")', group: 'Text', keys: [{ code: 'KeyX', ctrl: true, alt: true }], strict: true, run: (c) => c.startFreeText('system') },
  { id: 'chordSymbol', label: 'Chord symbol above the note or rest (Am7, F#m7b5, Bb/D). Space moves on, Enter finishes', group: 'Text', keys: [{ key: 'k', ctrl: true }], strict: true, run: (c) => c.startText('chord') },
  // Theory tools: figured bass and Roman numerals (Ctrl+Alt+B, Ctrl+Alt+R); respelling as Sibelius's keypad Return, or Alt+Enter.
  { id: 'figuredBass', label: 'Figured bass under the note: / stacks figures (6/4), - adds another stack (4-3), # b n for accidentals. Space moves on', group: 'Text', keys: [{ code: 'KeyB', ctrl: true, alt: true }], strict: true, run: (c) => c.startText('figured') },
  { id: 'romanNumeral', label: 'Roman numeral under the staff (V7/V, ii6, viio7, Cad64, N6, Ger+6). Space moves on', group: 'Text', keys: [{ code: 'KeyR', ctrl: true, alt: true }], strict: true, run: (c) => c.startText('roman') },

  // --- Navigation --------------------------------------------------------------------------
  // Zoom: Ctrl + = or + (with or without Shift), Ctrl + -, Ctrl + 0, in place of the browser's page zoom.
  { id: 'zoomIn', label: 'Zoom in', group: 'Navigation', family: 'zoom', keys: [{ key: '=', ctrl: true }, { key: '+', ctrl: true }], run: (c) => c.zoomIn() },
  { id: 'zoomOut', label: 'Zoom out', group: 'Navigation', family: 'zoom', keys: [{ key: '-', ctrl: true }], run: (c) => c.zoomOut() },
  { id: 'resetZoom', label: 'Zoom to 100%', group: 'Navigation', family: 'zoom', keys: [{ key: '0', ctrl: true }], run: (c) => c.resetZoom() },
  { id: 'stepUp', label: 'Move the note (or a passage, in its key) up a step', group: 'Navigation', family: 'step', keys: [{ key: 'ArrowUp' }], run: (c) => c.nudge(1) },
  { id: 'stepDown', label: 'Move the note (or a passage, in its key) down a step', group: 'Navigation', family: 'step', keys: [{ key: 'ArrowDown' }], run: (c) => c.nudge(-1) },
  { id: 'octaveUp', label: 'Move the note up an octave', group: 'Navigation', family: 'octave', keys: [{ key: 'ArrowUp', ctrl: true }], run: (c) => c.nudge(7) },
  { id: 'octaveDown', label: 'Move the note down an octave', group: 'Navigation', family: 'octave', keys: [{ key: 'ArrowDown', ctrl: true }], run: (c) => c.nudge(-7) },
  { id: 'prevNote', label: 'Previous note', group: 'Navigation', family: 'noteNav', keys: [{ key: 'ArrowLeft' }], run: (c) => c.move(-1) },
  { id: 'nextNote', label: 'Next note', group: 'Navigation', family: 'noteNav', keys: [{ key: 'ArrowRight' }], run: (c) => c.move(1) },
  { id: 'prevBar', label: 'Previous bar', group: 'Navigation', family: 'barNav', keys: [{ key: 'ArrowLeft', ctrl: true }], run: (c) => c.moveBar(-1) },
  { id: 'nextBar', label: 'Next bar', group: 'Navigation', family: 'barNav', keys: [{ key: 'ArrowRight', ctrl: true }], run: (c) => c.moveBar(1) },
  { id: 'staffUp', label: 'Staff above', group: 'Navigation', family: 'staffNav', keys: [{ key: 'ArrowUp', alt: true }], run: (c) => c.moveStaff(-1) },
  { id: 'staffDown', label: 'Staff below', group: 'Navigation', family: 'staffNav', keys: [{ key: 'ArrowDown', alt: true }], run: (c) => c.moveStaff(1) },
  // Go to bar: Ctrl + Alt + G, as in Sibelius (Ctrl + G is the browser's Find next).
  { id: 'goToBar', label: 'Go to bar: type a bar number (as printed) or a rehearsal mark', group: 'Navigation', keys: [{ code: 'KeyG', ctrl: true, alt: true }], strict: true, run: (c) => c.openGoToBar() },

  // --- Selection ---------------------------------------------------------------------------
  { id: 'extendLeft', label: 'Select or stretch the passage a note to the left', group: 'Selection', family: 'extend', keys: [{ key: 'ArrowLeft', shift: true }], run: (c) => c.extendRange(-1) },
  { id: 'extendRight', label: 'Select or stretch the passage a note to the right', group: 'Selection', family: 'extend', keys: [{ key: 'ArrowRight', shift: true }], run: (c) => c.extendRange(1) },
  { id: 'extendBarLeft', label: 'Stretch the passage a bar to the left', group: 'Selection', family: 'extendBar', keys: [{ key: 'ArrowLeft', ctrl: true, shift: true }], run: (c) => c.extendRangeBar(-1) },
  { id: 'extendBarRight', label: 'Stretch the passage a bar to the right', group: 'Selection', family: 'extendBar', keys: [{ key: 'ArrowRight', ctrl: true, shift: true }], run: (c) => c.extendRangeBar(1) },
  { id: 'extendStaffUp', label: 'Stretch the passage to the staff above', group: 'Selection', family: 'extendStaff', keys: [{ key: 'ArrowUp', shift: true, alt: true }], run: (c) => c.extendRangeStaff(-1) },
  { id: 'extendStaffDown', label: 'Stretch the passage to the staff below', group: 'Selection', family: 'extendStaff', keys: [{ key: 'ArrowDown', shift: true, alt: true }], run: (c) => c.extendRangeStaff(1) },
  {
    id: 'semitoneUp',
    label: 'Move the passage up a semitone (no passage: the note up a step)',
    group: 'Selection',
    family: 'semitone',
    keys: [{ key: 'ArrowUp', shift: true }],
    run: (c) => (c.state().range ? c.rangeSemitone(1) : c.nudge(1)),
  },
  {
    id: 'semitoneDown',
    label: 'Move the passage down a semitone (no passage: the note down a step)',
    group: 'Selection',
    family: 'semitone',
    keys: [{ key: 'ArrowDown', shift: true }],
    run: (c) => (c.state().range ? c.rangeSemitone(-1) : c.nudge(-1)),
  },
  // Quarter-tones
  { id: 'quarterUp', label: 'Move the note (or passage) up a quarter-tone', group: 'Selection', family: 'quarterTone', keys: [{ key: 'ArrowUp', ctrl: true, alt: true }], run: (c) => c.quarterTone(1) },
  { id: 'quarterDown', label: 'Move the note (or passage) down a quarter-tone', group: 'Selection', family: 'quarterTone', keys: [{ key: 'ArrowDown', ctrl: true, alt: true }], run: (c) => c.quarterTone(-1) },
  { id: 'selectAll', label: 'Select every bar of every staff', group: 'Selection', keys: [{ key: 'a', ctrl: true }], run: (c) => c.selectAll() },
  { id: 'copy', label: 'Copy the passage (or the selected note)', group: 'Selection', family: 'clipboard', keys: [{ key: 'c', ctrl: true }], run: (c) => void c.copySelection() },
  { id: 'cut', label: 'Cut the passage (or the selected note)', group: 'Selection', family: 'clipboard', keys: [{ key: 'x', ctrl: true }], run: (c) => c.cutSelection() },
  { id: 'paste', label: 'Paste at the selected note, over what is there', group: 'Selection', keys: [{ key: 'v', ctrl: true }], run: (c) => void c.paste() },
  { id: 'repeat', label: 'Repeat the note or passage straight after itself', group: 'Selection', keys: [{ key: 'r' }], strict: true, run: (c) => c.repeatSelection() },
  // Staves: cross-staff notes (as in Sibelius) and Paste as cue (Sibelius: Ctrl + Shift + Alt + V).
  { id: 'crossStaffUp', label: 'Move the note (or passage) to the staff above: a piano\'s other hand', group: 'Selection', family: 'crossStaff', keys: [{ key: 'ArrowUp', ctrl: true, shift: true }], run: (c) => c.crossStaff(-1) },
  { id: 'crossStaffDown', label: 'Move the note (or passage) to the staff below: a piano\'s other hand', group: 'Selection', family: 'crossStaff', keys: [{ key: 'ArrowDown', ctrl: true, shift: true }], run: (c) => c.crossStaff(1) },
  { id: 'pasteAsCue', label: 'Paste as cue: the copied passage in small, silent notes in a spare voice, labelled with its instrument', group: 'Selection', keys: [{ code: 'KeyV', ctrl: true, shift: true, alt: true }], strict: true, run: (c) => c.pasteAsCue() },
  // Filters (Edit > Filter), as Sibelius's Advanced Filter.
  { id: 'filter', label: 'Filter: select only the dynamics, top notes, a voice... of the passage (or the whole score)', group: 'Selection', keys: [{ code: 'KeyF', ctrl: true, shift: true, alt: true }], strict: true, run: (c) => c.openFilter() },

  // --- Playback ----------------------------------------------------------------------------
  { id: 'play', label: 'Play or pause (Play again carries on from where it paused)', group: 'Playback', keys: [{ key: ' ' }], run: (c) => c.togglePlayback() },
  // Live recording (Flexi-time), as in Sibelius.
  // Performance mode
  { id: 'perform', label: 'Performance mode: the score full screen for reading on a stand; arrow keys, Space or a page-turner pedal turn pages, Esc leaves', group: 'Playback', keys: [{ code: 'KeyP', ctrl: true, alt: true, shift: true }], strict: true, run: (c) => c.perform() },
  { id: 'record', label: 'Record from the selected bar: play along with the click (Space or Esc stops)', group: 'Playback', keys: [{ key: 'f', ctrl: true, shift: true }], run: (c) => c.toggleRecording() },
  // Microphone input: sing or play a line (step entry, a real-time take or the tuner).
  { id: 'microphone', label: 'Microphone: sing or play notes in, in the mode chosen under Practice (again or Esc stops)', group: 'Playback', keys: [{ code: 'KeyI', alt: true }], strict: true, run: (c) => c.toggleMic() },
  {
    id: 'escape',
    label: 'Stop, clear the passage, leave re-input or Write mode, or clear the selection',
    group: 'Playback',
    keys: [{ key: 'Escape' }],
    run: (c) => {
      const s = c.state();
      if (s.playing) c.stopPlayback();
      else if (s.range) c.clearRange();
      else if (s.reinput) c.stopReinput();
      else if (s.pencil) c.togglePencil();
      else c.select(null);
    },
  },

  // --- Edit --------------------------------------------------------------------------------
  { id: 'undo', label: 'Undo', group: 'Edit', keys: [{ key: 'z', ctrl: true }], run: (c) => c.undo() },
  // Drag items: Sibelius's Reset Position.
  {
    id: 'resetPosition',
    label: 'Reset position: a dragged mark (or every mark of the selected notes) goes back where it would sit',
    group: 'Edit',
    keys: [{ key: 'p', ctrl: true, shift: true }],
    strict: true,
    run: (c) => c.resetPosition(),
  },
  { id: 'redo', label: 'Redo', group: 'Edit', keys: [{ key: 'y', ctrl: true }, { key: 'z', ctrl: true, shift: true }], run: (c) => c.redo() },
  // Find and replace: Ctrl + H as in most editors; Ctrl + F too (on a Mac ⌘H hides the window, and the browser's own find cannot read a score).
  { id: 'findReplace', label: 'Find and replace text: lyrics, chord symbols, text and titles', group: 'Edit', keys: [{ key: 'h', ctrl: true }, { key: 'f', ctrl: true }], strict: true, run: (c) => c.openFindReplace() },
  { id: 'addBar', label: 'Add a bar at the end', group: 'Edit', keys: [{ key: 'b', ctrl: true }], run: (c) => c.addBarAtEnd() },
  // Theory tools
  { id: 'respell', label: 'Respell: the selected notes (or passage) to their other spelling, C♯ to D♭', group: 'Edit', keys: [{ key: 'Enter', alt: true }, { code: 'NumpadEnter' }], strict: true, run: (c) => c.respell() },
  { id: 'respellForKey', label: 'Respell for key: the passage (or the note) spelled to suit the key signature', group: 'Edit', keys: [{ key: 'Enter', alt: true, shift: true }], strict: true, run: (c) => c.respellToKey() },
  // Review: comments
  // Pencil marks: freehand annotations over the score.
  { id: 'pencilMarks', label: 'Pencil marks: draw on the score (Esc leaves)', group: 'Edit', keys: [{ code: 'KeyP', ctrl: true, alt: true }], strict: true, run: (c) => c.togglePencilMarks() },
  { id: 'addComment', label: 'Comment: a sticky note on the bar of the selected note', group: 'Edit', keys: [{ code: 'KeyC', alt: true }], strict: true, run: (c) => c.addCommentHere() },

  // --- File --------------------------------------------------------------------------------
  {
    id: 'save',
    label: 'Save score file',
    group: 'File',
    keys: [{ key: 's', ctrl: true }],
    run: (c) => {
      if (!c.embedded) void c.saveFile();
    },
  },
  {
    id: 'saveAs',
    label: 'Save the score to a file chosen now (Save as)',
    group: 'File',
    keys: [{ key: 's', ctrl: true, shift: true }],
    run: (c) => {
      if (!c.embedded) void c.saveFileAs();
    },
  },
  { id: 'open', label: 'Open file', group: 'File', keys: [{ key: 'o', ctrl: true }], run: (c) => void c.openFile() },
  // Direct PDF export (no print dialog)
  {
    id: 'exportPdf',
    label: 'Export the score or the part shown as a PDF',
    group: 'File',
    keys: [{ code: 'KeyE', ctrl: true, alt: true }],
    strict: true,
    run: (c) => {
      if (!c.embedded) c.exportPdfView();
    },
  },
  // Review: versions and the timeline
  { id: 'saveVersion', label: 'Save a named version of the score (to compare with or go back to)', group: 'File', keys: [{ code: 'KeyS', ctrl: true, alt: true }], strict: true, run: (c) => c.saveVersionPrompt() },
  { id: 'timeline', label: 'Show or hide the timeline', group: 'File', keys: [{ code: 'KeyM', ctrl: true, alt: true }], strict: true, run: (c) => c.toggleTimeline() },

  // --- Help --------------------------------------------------------------------------------
  { id: 'help', label: 'Help and shortcuts', group: 'Help', keys: [{ key: '?' }], run: (c) => c.help() },
  // Command search: Ctrl + / (⌘/). Ctrl + Shift + P opens a private window in Firefox, Ctrl + K writes chord symbols here.
  { id: 'commandSearch', label: 'Search commands: find any command by name and run it', group: 'Help', keys: [{ key: '/', ctrl: true }], run: (c) => c.commandSearch() },
];

export const COMMAND_BY_ID: Map<string, KeyCommand> = new Map(COMMANDS.map((c) => [c.id, c]));

// --- Bindings ----------------------------------------------------------------------------------

/** The fields of a KeyboardEvent the keymap reads. */
export interface KeyEventLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'OS', 'CapsLock', 'NumLock', 'ScrollLock', 'Fn', 'Hyper', 'Super']);
/** Physical keys that type the same character (numeric keypad). */
const CODE_ALIASES: Record<string, string> = { NumpadDivide: 'Slash', NumpadDecimal: 'Period', NumpadSubtract: 'Minus', NumpadAdd: 'Equal' };

const normCode = (code: string): string => CODE_ALIASES[code] ?? (/^Numpad\d$/.test(code) ? `Digit${code.slice(6)}` : code);
const isLetter = (k: string): boolean => /^[a-z]$/i.test(k);
/** A printed character other than a letter or space: Shift is part of typing it. */
const isSymbol = (k: string): boolean => k.length === 1 && !isLetter(k) && k !== ' ';

/** True when the press is this binding (a sequence never matches one press: see Sequencer). */
export function matches(b: Binding, e: KeyEventLike): boolean {
  return !b.then && matchesPress(b, e);
}

/** True when the press is this binding's (first) key combination. */
export function matchesPress(b: Binding, e: KeyEventLike): boolean {
  if (!!b.ctrl !== (e.ctrlKey || e.metaKey) || !!b.alt !== e.altKey) return false;
  if (b.code) return !!b.shift === e.shiftKey && normCode(e.code) === b.code;
  if (!b.key) return false;
  if (isLetter(b.key)) return !!b.shift === e.shiftKey && e.key.toLowerCase() === b.key;
  if (isSymbol(b.key)) return e.key === b.key;
  return !!b.shift === e.shiftKey && e.key === b.key;
}

/** The binding a key press stands for, as the Change button records it; null for a bare modifier. */
export function bindingFromEvent(e: KeyEventLike): Binding | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const mods: Binding = {};
  if (e.ctrlKey || e.metaKey) mods.ctrl = true;
  if (e.altKey) mods.alt = true;
  const typed = e.key && e.key !== 'Dead' && e.key !== 'Unidentified';
  // Alt changes the character typed on a Mac, so Alt combos (and dead keys) record the physical key.
  if (e.altKey || !typed) {
    if (!e.code) return null;
    return { code: normCode(e.code), ...mods, ...(e.shiftKey ? { shift: true } : {}) };
  }
  if (isLetter(e.key)) return { key: e.key.toLowerCase(), ...mods, ...(e.shiftKey ? { shift: true } : {}) };
  if (isSymbol(e.key)) return { key: e.key, ...mods };
  return { key: e.key, ...mods, ...(e.shiftKey ? { shift: true } : {}) };
}

/** A canonical string for a binding: equal strings are the same key combination (or sequence). */
export function comboId(b: Binding): string {
  const mods = `${b.ctrl ? 'C' : ''}${b.alt ? 'A' : ''}${b.shift && !(b.key && isSymbol(b.key)) ? 'S' : ''}`;
  const key = b.code ? `#${b.code}` : b.key && isLetter(b.key) ? b.key.toLowerCase() : (b.key ?? '');
  return `${mods}:${key}${b.then ? ` ${comboId(firstPress(b.then))}` : ''}`;
}

/** The first key combination of a binding (the binding itself when it is one press). */
export function firstPress(b: Binding): Binding {
  if (!b.then) return b;
  const { then: _then, ...first } = b;
  void _then;
  return first;
}

/** Make a two-key sequence: `first`, then `second`. */
export function sequence(first: Binding, second: Binding): Binding {
  return { ...firstPress(first), then: firstPress(second) };
}

/** Why a combination can't be taken, or null. Browsers keep these for themselves. */
export function reservedReason(b: Binding, opts: LabelOptions = { mac: false }): string | null {
  if (b.then) return reservedReason(firstPress(b), opts) ?? reservedReason(b.then, opts);
  const k = (b.key ?? '').toLowerCase();
  if (b.ctrl && !b.alt && ['n', 't', 'w'].includes(k)) {
    const what = k === 'n' ? 'opens a new window' : k === 't' ? 'opens a new tab' : 'closes the tab';
    return `The browser keeps ${formatBinding(b, opts)} (it ${what}). Choose another key.`;
  }
  if (b.key === 'Tab' || b.code === 'Tab') return b.ctrl ? `The browser keeps ${formatBinding(b, opts)} for switching tabs. Choose another key.` : 'Tab moves between buttons and fields. Choose another key.';
  return null;
}

// --- Overrides ---------------------------------------------------------------------------------

/** The user's changes: command id → its bindings (an empty list turns the shortcut off). */
export type Overrides = Record<string, Binding[]>;
/** Command id → the bindings in force. */
export type Bindings = Record<string, Binding[]>;

export function defaultBindings(commands: KeyCommand[] = COMMANDS): Bindings {
  return Object.fromEntries(commands.map((c) => [c.id, c.keys]));
}

/**
 * Defaults with the user's overrides on top. Overrides for commands that no longer exist are
 * ignored; a new default that collides with a key the user has taken gives way to the user's.
 */
export function mergeBindings(overrides: Overrides, commands: KeyCommand[] = COMMANDS): Bindings {
  const taken = new Set<string>();
  // Sequences: a default can't be a press that starts one of the user's sequences, or start with one of the user's single keys.
  const starts = new Set<string>();
  const singles = new Set<string>();
  for (const c of commands) {
    for (const b of overrides[c.id] ?? []) {
      taken.add(comboId(b));
      if (b.then) starts.add(comboId(firstPress(b)));
      else singles.add(comboId(b));
    }
  }
  const free = (b: Binding) => !taken.has(comboId(b)) && (b.then ? !singles.has(comboId(firstPress(b))) : !starts.has(comboId(b)));
  return Object.fromEntries(commands.map((c) => [c.id, overrides[c.id] ?? c.keys.filter(free)]));
}

/** Read stored overrides, dropping anything malformed. */
export function parseOverrides(raw: string | null): Overrides {
  if (!raw) return {};
  try {
    const data = JSON.parse(raw) as unknown;
    if (!data || typeof data !== 'object') return {};
    const out: Overrides = {};
    for (const [id, list] of Object.entries(data as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue;
      out[id] = list.map((b) => cleanBinding(b)).filter((b): b is Binding => !!b);
    }
    return out;
  } catch {
    return {};
  }
}

const isPress = (b: unknown): b is Binding => !!b && typeof b === 'object' && (typeof (b as Binding).key === 'string' || typeof (b as Binding).code === 'string');

/** A stored binding with only the fields the keymap knows, or null when it is malformed. */
export function cleanBinding(raw: unknown, depth = 0): Binding | null {
  if (!isPress(raw)) return null;
  const b = raw;
  const out: Binding = {
    ...(b.key !== undefined ? { key: b.key } : { code: b.code }),
    ...(b.ctrl ? { ctrl: true } : {}),
    ...(b.shift ? { shift: true } : {}),
    ...(b.alt ? { alt: true } : {}),
  };
  if (b.then !== undefined) {
    // Two presses at most.
    const then = depth === 0 ? cleanBinding(b.then, 1) : null;
    if (!then) return null;
    out.then = then;
  }
  return out;
}

const sameList = (a: Binding[], b: Binding[]): boolean => a.length === b.length && a.every((x, i) => comboId(x) === comboId(b[i]));

/** Store only what differs from the defaults, so new default commands keep appearing. */
export function setOverride(overrides: Overrides, id: string, keys: Binding[], commands: KeyCommand[] = COMMANDS): Overrides {
  const next = { ...overrides };
  const cmd = commands.find((c) => c.id === id);
  if (cmd && sameList(cmd.keys, keys) && !Object.entries(next).some(([other, list]) => other !== id && list.some((b) => cmd.keys.some((k) => comboId(k) === comboId(b))))) delete next[id];
  else next[id] = keys;
  return next;
}

/** The command that already uses this combination (other than `except`), if any. */
export function findConflict(bindings: Bindings, b: Binding, except?: string): string | null {
  const id = comboId(b);
  for (const [cmd, list] of Object.entries(bindings)) if (cmd !== except && list.some((x) => comboId(x) === id)) return cmd;
  return null;
}

// --- Two-key sequences: a combination starts sequences, or is a shortcut of its own, never both ---

export interface SequenceClash {
  /** The command whose binding stands in the way. */
  other: string;
  /** Its binding. */
  binding: Binding;
  /** 'bound': the first press of the new sequence is a shortcut of its own; 'starts': the new single press starts a sequence. */
  kind: 'bound' | 'starts';
}

/**
 * Would giving a command `b` break the sequence rule? Commands in `except` are not looked at (the
 * command whose keys are being replaced).
 */
export function sequenceClash(bindings: Bindings, b: Binding, except?: string): SequenceClash | null {
  const first = comboId(firstPress(b));
  for (const [cmd, list] of Object.entries(bindings)) {
    if (cmd === except) continue;
    for (const x of list) {
      if (b.then && !x.then && comboId(x) === first) return { other: cmd, binding: x, kind: 'bound' };
      if (!b.then && x.then && comboId(firstPress(x)) === first) return { other: cmd, binding: x, kind: 'starts' };
    }
  }
  return null;
}

const shortLabel = (id: string, commands: KeyCommand[]) => (commands.find((c) => c.id === id)?.label ?? id).split(/[:;.(]/)[0].trim();

/** The sentence the Keyboard shortcuts dialog shows for a clash, or null. */
export function sequenceProblem(bindings: Bindings, b: Binding, except: string | undefined, opts: LabelOptions, commands: KeyCommand[] = COMMANDS): string | null {
  const clash = sequenceClash(bindings, b, except);
  if (!clash) return null;
  const name = shortLabel(clash.other, commands);
  if (clash.kind === 'bound') {
    const first = formatBinding(firstPress(b), opts);
    return `${first} is already a shortcut of its own (${name}), so a sequence can't start with it. Start with another key, or change that shortcut first.`;
  }
  return `${formatBinding(b, opts)} starts the sequence ${formatBinding(clash.binding, opts)} (${name}), so it can't also be a shortcut of its own. Choose another key, or change that sequence first.`;
}

export type Resolution = 'replace' | 'swap';

/**
 * Give `id` the binding `b`: in place of binding number `slot` of its list (or added when slot is
 * past the end). When another command has it: 'replace' takes it from that command; 'swap' gives
 * that command the binding `id` had in that slot.
 */
export function assignBinding(overrides: Overrides, id: string, b: Binding, slot: number, resolution: Resolution = 'replace', commands: KeyCommand[] = COMMANDS): Overrides {
  const bindings = mergeBindings(overrides, commands);
  const mine = [...(bindings[id] ?? [])];
  const old = mine[slot];
  if (slot < mine.length) mine[slot] = b;
  else mine.push(b);
  let next = setOverride(overrides, id, dedupe(mine), commands);
  const other = findConflict(bindings, b, id);
  if (other) {
    const theirs = bindings[other].filter((x) => comboId(x) !== comboId(b));
    if (resolution === 'swap' && old && !findConflict(mergeBindings(next, commands), old, id)) theirs.push(old);
    next = setOverride(next, other, theirs, commands);
  }
  return next;
}

function dedupe(list: Binding[]): Binding[] {
  const seen = new Set<string>();
  return list.filter((b) => {
    const id = comboId(b);
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function removeBinding(overrides: Overrides, id: string, slot: number, commands: KeyCommand[] = COMMANDS): Overrides {
  const list = [...(mergeBindings(overrides, commands)[id] ?? [])];
  list.splice(slot, 1);
  return setOverride(overrides, id, list, commands);
}

export function resetCommand(overrides: Overrides, id: string, commands: KeyCommand[] = COMMANDS): Overrides {
  const next = { ...overrides };
  delete next[id];
  // Taking the defaults back may take a key from another command: that command loses it.
  const cmd = commands.find((c) => c.id === id);
  for (const b of cmd?.keys ?? []) {
    for (const [other, list] of Object.entries(next)) {
      if (list.some((x) => comboId(x) === comboId(b))) next[other] = list.filter((x) => comboId(x) !== comboId(b));
      // A sequence that starts with a default key taken back goes too.
      if (!b.then && next[other].some((x) => x.then && comboId(firstPress(x)) === comboId(b))) next[other] = next[other].filter((x) => !(x.then && comboId(firstPress(x)) === comboId(b)));
    }
  }
  return next;
}

// --- Dispatch ----------------------------------------------------------------------------------

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable;
}

/** Keys go to the field being typed in, and to any open dialog, not to the score. */
export function ignoreKey(e: KeyEventLike & { target: EventTarget | null }): boolean {
  return isTyping(e.target) || (typeof document !== 'undefined' && !!document.querySelector('dialog[open]'));
}

/** The press with extra modifiers taken off, in the order they're tried when nothing matches. */
function looser(e: KeyEventLike): KeyEventLike[] {
  const out: KeyEventLike[] = [];
  if (e.shiftKey) out.push({ ...pick(e), shiftKey: false });
  if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
    if (e.shiftKey) out.push({ ...pick(e), shiftKey: false, altKey: false });
    out.push({ ...pick(e), altKey: false });
  }
  return out;
}

const pick = (e: KeyEventLike): KeyEventLike => ({ key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey });

/** The command bound to this key press, if any (see the matching rules at the top). */
export function commandFor(e: KeyEventLike, bindings: Bindings, commands: KeyCommand[] = COMMANDS): KeyCommand | null {
  for (const c of commands) if ((bindings[c.id] ?? []).some((b) => matches(b, e))) return c;
  for (const loose of looser(e)) {
    for (const c of commands) if (!(c.strict && loose.shiftKey !== e.shiftKey) && (bindings[c.id] ?? []).some((b) => matches(b, loose))) return c;
  }
  return null;
}

/** Run the command for a key press. True (and the browser's default stopped) when one ran. */
export function dispatch(e: KeyboardEvent, layer: CommandLayer, bindings: Bindings, commands: KeyCommand[] = COMMANDS, sequencer?: Sequencer): boolean {
  if (ignoreKey(e)) return false;
  if (sequencer) {
    const took = sequencer.handle(e, layer, bindings, commands);
    if (took !== null) return took;
  }
  const cmd = commandFor(e, bindings, commands);
  if (!cmd) return false;
  cmd.run(layer);
  e.preventDefault();
  return true;
}

// --- Two-key sequences: dispatch ------------------------------------------------------------------

/** How long the first press of a sequence waits for the second. */
export const SEQUENCE_TIMEOUT = 1500;

/** The first press of a bound sequence that this press is (exact match, no loosening), if any. */
export function sequenceStart(e: KeyEventLike, bindings: Bindings): Binding | null {
  for (const list of Object.values(bindings)) for (const b of list) if (b.then && matchesPress(firstPress(b), e)) return firstPress(b);
  return null;
}

/** The command whose sequence is `first` then this press. */
export function sequenceCommand(first: Binding, e: KeyEventLike, bindings: Bindings, commands: KeyCommand[] = COMMANDS): KeyCommand | null {
  const id = comboId(first);
  for (const c of commands) if ((bindings[c.id] ?? []).some((b) => b.then && comboId(firstPress(b)) === id && matchesPress(b.then, e))) return c;
  return null;
}

/**
 * Remembers the first press of a sequence until the second comes (or SEQUENCE_TIMEOUT passes).
 * `onPending` hears the waiting press (null when the wait ends) so the guide line can show it;
 * `onMiss` hears a second press that completes no sequence.
 */
export class Sequencer {
  private pending: { first: Binding; at: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private onPending: (first: Binding | null) => void = () => undefined,
    private onMiss: (first: Binding, second: Binding | null) => void = () => undefined,
    private now: () => number = Date.now,
  ) {}

  /** The press waiting for its second key, if any. */
  waiting(): Binding | null {
    if (this.pending && this.now() - this.pending.at > SEQUENCE_TIMEOUT) this.clear();
    return this.pending?.first ?? null;
  }

  clear(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    if (this.pending) {
      this.pending = null;
      this.onPending(null);
    }
  }

  /** True: the press was taken (first or second key of a sequence). Null: not a sequence key; dispatch as usual. */
  handle(e: KeyEventLike & { preventDefault?: () => void }, layer: CommandLayer, bindings: Bindings, commands: KeyCommand[] = COMMANDS): boolean | null {
    if (MODIFIER_KEYS.has(e.key)) return null;
    const first = this.waiting();
    if (first) {
      this.clear();
      e.preventDefault?.();
      const cmd = sequenceCommand(first, e, bindings, commands);
      if (cmd) cmd.run(layer);
      else if (e.key !== 'Escape') this.onMiss(first, bindingFromEvent(e));
      return true;
    }
    const start = sequenceStart(e, bindings);
    if (!start) return null;
    e.preventDefault?.();
    this.pending = { first: start, at: this.now() };
    this.onPending(start);
    if (typeof setTimeout !== 'undefined') this.timer = setTimeout(() => this.clear(), SEQUENCE_TIMEOUT);
    return true;
  }
}

// --- Sharing shortcut sets as a file -----------------------------------------------------------------

export const SHORTCUTS_FORMAT = 'cadenza-shortcuts';

export interface ShortcutsFile {
  format: typeof SHORTCUTS_FORMAT;
  /** The app version that wrote it. */
  app: string;
  overrides: Overrides;
}

export function exportShortcuts(overrides: Overrides, app: string): ShortcutsFile {
  return { format: SHORTCUTS_FORMAT, app, overrides: JSON.parse(JSON.stringify(overrides)) as Overrides };
}

export interface ShortcutChange {
  id: string;
  label: string;
  before: string;
  after: string;
}

export interface ShortcutImport {
  overrides: Overrides;
  /** Commands whose keys would change, in Help order. */
  changes: ShortcutChange[];
  /** Plain-English notes on what was left out. */
  notes: string[];
  app: string;
}

/**
 * Read a shortcuts file and say what it would change. Unknown commands, malformed keys, keys the
 * browser keeps, and keys that break the sequence rule are left out (and listed in `notes`).
 * Throws when the file is not a shortcuts file at all.
 */
export function readShortcutsFile(source: string, current: Overrides, opts: LabelOptions, commands: KeyCommand[] = COMMANDS): ShortcutImport {
  let data: unknown;
  try {
    data = JSON.parse(source);
  } catch {
    throw new Error('This file is not a shortcuts file (it is not valid JSON).');
  }
  const d = data as Partial<ShortcutsFile> | null;
  if (!d || d.format !== SHORTCUTS_FORMAT || !d.overrides || typeof d.overrides !== 'object' || Array.isArray(d.overrides)) {
    throw new Error('This file is not a Cadenza shortcuts file.');
  }
  const notes: string[] = [];
  const known = new Set(commands.map((c) => c.id));
  const raw = d.overrides as Record<string, unknown>;
  const unknown = Object.keys(raw).filter((id) => !known.has(id));
  if (unknown.length) notes.push(`${unknown.length} shortcut${unknown.length === 1 ? ' is' : 's are'} for commands this version doesn't have, and ${unknown.length === 1 ? 'was' : 'were'} left out.`);
  const overrides: Overrides = {};
  let dropped = 0;
  for (const c of commands) {
    const list = raw[c.id];
    if (list === undefined) continue;
    if (!Array.isArray(list)) {
      dropped++;
      continue;
    }
    const clean = list.map((b) => cleanBinding(b)).filter((b): b is Binding => !!b && !reservedReason(b, opts));
    dropped += list.length - clean.length;
    overrides[c.id] = clean;
  }
  // The same key on two commands: the first (in Help order) keeps it.
  const seen = new Set<string>();
  for (const c of commands) {
    if (!overrides[c.id]) continue;
    overrides[c.id] = overrides[c.id].filter((b) => {
      const id = comboId(b);
      if (seen.has(id)) {
        dropped++;
        return false;
      }
      seen.add(id);
      return true;
    });
  }
  // A key that is both a shortcut and the start of a sequence: the sequence goes.
  // (Checked against the single keys in force, so a default single key wins over an incoming sequence.)
  const singlesOnly = Object.fromEntries(Object.entries(overrides).map(([id, list]) => [id, list.filter((b) => !b.then)]));
  const merged = mergeBindings(singlesOnly, commands);
  for (const c of commands) {
    if (!overrides[c.id]) continue;
    overrides[c.id] = overrides[c.id].filter((b) => {
      if (!b.then || !sequenceClash(merged, b, undefined)) return true;
      dropped++;
      return false;
    });
  }
  if (dropped) notes.push(`${dropped} key${dropped === 1 ? '' : 's'} could not be used (damaged, kept by the browser, or clashing) and ${dropped === 1 ? 'was' : 'were'} left out.`);

  const before = mergeBindings(current, commands);
  const after = mergeBindings(overrides, commands);
  const changes: ShortcutChange[] = [];
  for (const c of commands) {
    const a = before[c.id] ?? [];
    const b = after[c.id] ?? [];
    if (a.length === b.length && a.every((x, i) => comboId(x) === comboId(b[i]))) continue;
    changes.push({ id: c.id, label: c.label, before: a.length ? formatBindings(a, opts) : 'Not set', after: b.length ? formatBindings(b, opts) : 'Not set' });
  }
  return { overrides, changes, notes, app: typeof d.app === 'string' ? d.app : 'an unknown version' };
}

// --- Labels ------------------------------------------------------------------------------------

export function detectMac(nav: { platform?: string; userAgentData?: { platform?: string } } | undefined = typeof navigator !== 'undefined' ? (navigator as never) : undefined): boolean {
  const p = nav?.userAgentData?.platform || nav?.platform || '';
  return /mac|iphone|ipad|ipod/i.test(p);
}

const KEY_NAMES: Record<string, [full: string, compact: string]> = {
  ' ': ['Space', 'Space'],
  ArrowUp: ['↑', '↑'],
  ArrowDown: ['↓', '↓'],
  ArrowLeft: ['←', '←'],
  ArrowRight: ['→', '→'],
  Delete: ['Delete', 'Del'],
  Backspace: ['Backspace', '⌫'],
  Escape: ['Esc', 'Esc'],
  Enter: ['Enter', '↵'],
  Tab: ['Tab', 'Tab'],
  PageUp: ['Page Up', 'PgUp'],
  PageDown: ['Page Down', 'PgDn'],
  Home: ['Home', 'Home'],
  End: ['End', 'End'],
  Insert: ['Insert', 'Ins'],
};
const CODE_NAMES: Record<string, string> = {
  Slash: '/',
  Period: '.',
  Comma: ',',
  Minus: '-',
  Equal: '=',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Backquote: '`',
  Space: 'Space',
  // Theory tools
  NumpadEnter: 'Keypad Enter',
};

/** The name printed on the key. */
export function keyName(b: Binding, compact = false): string {
  if (b.code) {
    const m = /^(?:Key|Digit)(.)$/.exec(b.code);
    if (m) return m[1];
    return CODE_NAMES[b.code] ?? KEY_NAMES[b.code]?.[compact ? 1 : 0] ?? b.code;
  }
  const k = b.key ?? '';
  if (KEY_NAMES[k]) return KEY_NAMES[k][compact ? 1 : 0];
  return k.length === 1 ? k.toUpperCase() : k;
}

export interface LabelOptions {
  mac: boolean;
  /** Short form for key hints: Ctrl+L, ⇧H, Alt+/. */
  compact?: boolean;
}

function prefix(b: Binding, { mac, compact }: LabelOptions): string {
  const shift = !!b.shift && !(b.key && isSymbol(b.key));
  if (mac) return `${b.alt ? '⌥' : ''}${shift ? '⇧' : ''}${b.ctrl ? '⌘' : ''}`;
  if (compact) return `${b.ctrl ? 'Ctrl+' : ''}${b.alt ? 'Alt+' : ''}${shift ? '⇧' : ''}`;
  return [b.ctrl && 'Ctrl', shift && 'Shift', b.alt && 'Alt'].filter(Boolean).map((m) => `${m} + `).join('');
}

/** 'Ctrl + Shift + Z' (Windows, Linux), '⇧⌘Z' (Mac); compact: 'Ctrl+⇧Z'. A sequence: 'Ctrl + J then T' (compact 'Ctrl+J T'). */
export function formatBinding(b: Binding, opts: LabelOptions): string {
  const one = prefix(b, opts) + keyName(b, opts.compact);
  return b.then ? `${one}${opts.compact ? ' ' : ' then '}${formatBinding(firstPress(b.then), opts)}` : one;
}

/** A binding as aria-keyshortcuts wants it ('Control+Shift+Z', 'Alt+2', 'Space'); none for sequences. */
export function ariaShortcut(b: Binding, mac: boolean): string | undefined {
  if (b.then) return undefined;
  const key = b.code ? keyName(b) : b.key === ' ' ? 'Space' : b.key && b.key.length === 1 ? b.key.toUpperCase() : b.key;
  if (!key) return undefined;
  const shift = b.shift && !(b.key && isSymbol(b.key));
  return [b.ctrl && (mac ? 'Meta' : 'Control'), b.alt && 'Alt', shift && 'Shift', key].filter(Boolean).join('+');
}

/** All of a command's bindings, for a table cell. */
export function formatBindings(list: Binding[], opts: LabelOptions): string {
  return list.map((b) => formatBinding(b, opts)).join(', ');
}

const RUNS = ['ABCDEFGHIJKLMNOPQRSTUVWXYZ', '0123456789'];

/** One Help-dialog cell for a family of commands: 'Shift + A – G', '1 – 6', 'Ctrl + 2 3 4 5 6 7 9', '↑ ↓'. */
export function formatFamily(lists: Binding[][], opts: LabelOptions): string {
  if (lists.some((l) => l.length !== 1 || !!l[0].then)) return lists.filter((l) => l.length).map((l) => formatBindings(l, opts)).join(', ');
  const bs = lists.map((l) => l[0]);
  const pre = prefix(bs[0], opts);
  if (!bs.every((b) => prefix(b, opts) === pre)) return bs.map((b) => formatBinding(b, opts)).join(', ');
  const names = bs.map((b) => keyName(b, opts.compact));
  const joined = names.join('');
  if (names.length >= 3 && names.every((n) => n.length === 1) && RUNS.some((r) => r.includes(joined))) return `${pre}${names[0]} – ${names[names.length - 1]}`;
  return pre + names.join(' ');
}

export interface HelpRow {
  /** A command id, or 'family:<name>'. */
  id: string;
  keys: string;
  label: string;
}

/** The Help dialog's table for one group, families folded into one row. */
export function helpRows(group: Group, bindings: Bindings, opts: LabelOptions, commands: KeyCommand[] = COMMANDS): HelpRow[] {
  const rows: HelpRow[] = [];
  const seen = new Set<string>();
  for (const c of commands) {
    if (c.group !== group) continue;
    if (c.family) {
      if (seen.has(c.family)) continue;
      seen.add(c.family);
      const members = commands.filter((m) => m.family === c.family);
      const lists = members.map((m) => bindings[m.id] ?? []);
      rows.push({ id: `family:${c.family}`, keys: lists.some((l) => l.length) ? formatFamily(lists, opts) : 'Not set', label: FAMILIES[c.family] ?? c.label });
    } else {
      const list = bindings[c.id] ?? [];
      rows.push({ id: c.id, keys: list.length ? formatBindings(list, opts) : 'Not set', label: c.label });
    }
  }
  return rows;
}
