/**
 * The desktop menu bar, as data: File · Edit · View · Notes · Notations · Text · Play · Layout ·
 * Review · Help. MenuBar.tsx draws it; the command search (CommandPalette.tsx) lists the same
 * commands, plus every keymap command that is in no menu.
 *
 * How to add a menu item:
 *  1. A keyboard command (in COMMANDS, src/ui/keymap.ts) needs only a short label here:
 *       k('tie', 'Tie', { disabled: needSel })
 *     It runs the keymap's command and shows the user's shortcut for it.
 *  2. Anything else is an action with a run():
 *       a('layout.reset', 'Reset layout', () => resetViewLayout())
 *  3. Put its id in one of the MENUS below (each id once: a test checks).
 *
 * `disabled` returns why the item can't be used now (shown as its tooltip), or null. `checked`
 * makes a checkbox (or, with `radio`, a radio) item. `terms` are other words the search answers to.
 */
import * as cmd from '../state/commands';
import { startTour } from '../state/tour';
import type { EditorState } from '../state/store';
import type { PencilState } from '../state/pencilMarks';
import { clearViewMarks, setPencil } from '../state/pencilMarks';
import { openReview } from '../state/review';
import { openMicPanel } from '../state/micInput';
import { askPlayAlong } from '../state/playAlongView';
import { locate, isGroupEnd } from '../model/score';
import { realParts } from '../model/staves';
import { displayShift } from '../model/written';
import { isFretted } from '../model/guitar';
import { isPercussion } from '../model/percussion';
import { INTERVALS, intervalOrdinal } from '../model/intervals';
import { layoutKeyOf, SCORE_LAYOUT, viewLayout } from '../model/layouts';
import { openSetupAt } from './setupTarget';
import { STAFF_SIZES, type StaffSizeId } from '../model/pages';
import { MARKER_LABELS, type BarlineKind } from '../model/structure';
import type { Articulation, BarMarker, Clef, Dynamic, HouseStyleId } from '../model/types';
import { HOUSE_STYLES, houseOf } from '../render/house';
import { openArrange } from './ArrangeDialog';
import { openBarDialog } from './BarDialog';
import { openTitlePage } from './TitlePage';
import { openShare } from './ShareDialog';
import { canShareFiles } from '../io/share';
import { saveOpenAsTemplate } from '../state/saveTemplate';
import { appearance, setAppearance, KEYPAD_SIZE_LABELS, THEME_LABELS, type KeypadSize, type ThemeChoice } from '../state/appearance';
import { COMMAND_BY_ID, COMMANDS, type CommandLayer } from './keymap';
import type { SearchEntry } from './commandSearch';
import { CLICK_SOUNDS, DEFAULT_CLICK_SOUND } from '../audio/clickSounds';

/** What the menus open that lives in the app shell (dialogs and panels). */
export interface AppActions {
  newScore(): void;
  setup(): void;
  help(): void;
  library(): void;
  practice(): void;
  transpose(): void;
  keys(): void;
  film(): void;
  mixer(): void;
  exportDialog(): void;
  news(): void;
  /** The docked side panel with the keypad (desktop only; without it View → Keypad panel is left out). */
  sidePanel?: { shown: boolean; toggle(): void };
  /** The Properties panel (desktop only; without it View → Properties is left out). */
  properties?: { shown: boolean; toggle(): void };
}

/** Everything an item reads to decide its label, state and whether it can run. */
export interface MenuCtx {
  s: EditorState;
  timeline: boolean;
  pencil: Pick<PencilState, 'on' | 'hidden' | 'print' | 'partsInScore'>;
  app: AppActions;
  layer: CommandLayer;
  /** Running inside another page's frame: no files. */
  embedded: boolean;
  /** Save writes to the score's own file (File System Access), not a download. */
  saveInPlace: boolean;
}

type Label = string | ((c: MenuCtx) => string);

export interface MenuAction {
  id: string;
  label: Label;
  /** A keymap command: run from the keymap, with the user's shortcut beside it. */
  cmd?: string;
  run?: (c: MenuCtx) => void;
  /** The keymap command whose shortcut is shown, when it isn't `cmd`. */
  hint?: string;
  /** A fixed shortcut text (the browser's own Print). */
  hintText?: string;
  /** Other words the search answers to. */
  terms?: string;
  /** Why it can't be used now, or null. */
  disabled?: (c: MenuCtx) => string | null;
  /** A checkbox item (a radio item with `radio`). */
  checked?: (c: MenuCtx) => boolean;
  radio?: boolean;
  /** Left out of the menu (and the search) for now. */
  hidden?: (c: MenuCtx) => boolean;
  /** A longer description, as the tooltip. */
  detail?: string;
}

export const SEP = '-';
/** A submenu (`items`), or a submenu made from the score (`generate`: the parts to show). */
export interface SubMenu {
  sub: string;
  label: string;
  items?: MenuNode[];
  generate?: (c: MenuCtx) => MenuAction[];
  hidden?: (c: MenuCtx) => boolean;
}
export type MenuNode = string | SubMenu;
export interface TopMenu {
  id: string;
  label: string;
  /**
   * The access letter: underlined in the label while the menu bar has keyboard focus, when typing it
   * opens the menu. One of the label's letters, different for every menu.
   */
  access: string;
  items: MenuNode[];
}

// --- Why an item can't run ----------------------------------------------------------------------

const needSel = (c: MenuCtx) => (c.s.selection || c.s.range ? null : 'Select a note or passage first.');
/** Ghost notes: only guitars and percussion have them. */
const needGhostStaff = (c: MenuCtx) => {
  const ids = c.s.range?.partIds ?? [c.s.selection?.partId];
  return c.s.score.parts.some((p) => ids.includes(p.id) && (isFretted(p.instrument) || isPercussion(p.instrument))) ? null : 'Ghost notes are for drums and guitars.';
};
const needRange = (c: MenuCtx) => (c.s.range ? null : 'Select a passage first: Shift + → from a note, or Shift-click another note.');
const needFiles = (c: MenuCtx) => (c.embedded ? 'Open Cadenza in its own tab to save, export or print files.' : null);
const needParts = (c: MenuCtx) => (instruments(c).length > 1 ? null : 'The score has one instrument.');
const all =
  (...checks: ((c: MenuCtx) => string | null)[]) =>
  (c: MenuCtx) =>
    checks.reduce<string | null>((why, check) => why ?? check(c), null);

// --- Reading the context ------------------------------------------------------------------------

export function instruments(c: Pick<MenuCtx, 's'>) {
  const parts = realParts(c.s.score.parts);
  return parts.filter((_, i) => !isGroupEnd(parts, i));
}
const partView = (c: MenuCtx) => c.s.view !== 'all';
const transposing = (c: MenuCtx) => realParts(c.s.score.parts).some((p) => displayShift(p.instrument, true) === null && displayShift(p.instrument, false) !== null);
const selectedPartId = (c: MenuCtx) => {
  const loc = locate(c.s.score, c.s.selection);
  return loc ? c.s.score.parts[loc.partIdx]?.id : undefined;
};
const viewStaffSize = (c: MenuCtx) => viewLayout(c.s.score, layoutKeyOf(c.s.score, c.s.view)).staffSize ?? null;

// --- Builders -----------------------------------------------------------------------------------

const k = (id: string, label: Label, more: Partial<MenuAction> = {}): MenuAction => ({ id, cmd: id, label, ...more });
const a = (id: string, label: Label, run: (c: MenuCtx) => void, more: Partial<MenuAction> = {}): MenuAction => ({ id, label, run, ...more });

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G'];
const ARTICULATIONS: [Articulation, string][] = [
  ['staccato', 'Staccato'],
  ['tenuto', 'Tenuto'],
  ['accent', 'Accent'],
  ['marcato', 'Marcato'],
  ['fermata', 'Fermata'],
  ['trill', 'Trill (tr)'],
];
const BOWINGS: [Articulation, string][] = [
  ['upbow', 'Up-bow'],
  ['downbow', 'Down-bow'],
];
const DYNAMICS: [Dynamic, string][] = [
  ['ppp', 'ppp'],
  ['pp', 'pp (pianissimo)'],
  ['p', 'p (piano)'],
  ['mp', 'mp (mezzo-piano)'],
  ['mf', 'mf (mezzo-forte)'],
  ['f', 'f (forte)'],
  ['ff', 'ff (fortissimo)'],
  ['fff', 'fff'],
  ['sfz', 'sfz (sforzato)'],
  ['fp', 'fp (forte-piano)'],
];
const CLEFS: [Clef, string][] = [
  ['treble', 'Treble'],
  ['treble8vb', 'Treble 8vb'],
  ['alto', 'Alto'],
  ['tenor', 'Tenor'],
  ['bass', 'Bass'],
  ['percussion', 'Percussion'],
];
const BARLINES: [BarlineKind, string][] = [
  ['normal', 'Normal'],
  ['double', 'Double'],
  ['start', 'Start repeat'],
  ['end', 'End repeat'],
  ['both', 'Start and end repeat'],
];
const MARKERS = Object.keys(MARKER_LABELS) as BarMarker[];
const TUPLETS: [number, string][] = [
  [2, 'Duplet'],
  [4, 'Quadruplet'],
  [5, 'Quintuplet'],
  [6, 'Sextuplet'],
  [7, 'Septuplet'],
  [9, 'Nonuplet'],
];

/** Every menu item. Ids are unique (a test checks). */
export const ACTION_LIST: MenuAction[] = [
  // --- File ---
  a('file.library', 'Scores…', (c) => c.app.library(), { terms: 'library open recent my scores' }),
  a('file.new', 'New score…', (c) => c.app.newScore(), { terms: 'create template blank' }),
  a('file.saveTemplate', 'Save as template', () => saveOpenAsTemplate(''), { terms: 'template' }),
  k('open', 'Open file…', { terms: 'import musicxml midi pdf load' }),
  a('file.example', 'Open the example score', () => cmd.openExample(), { terms: 'demo sample' }),
  k('save', (c) => (c.saveInPlace ? 'Save' : 'Save a copy as a file'), {
    disabled: needFiles,
    terms: 'download keep',
    detail: 'Your scores are kept in this browser as you work. Save a file to keep a copy or share it.',
  }),
  k('saveAs', 'Save as…', { disabled: needFiles, hidden: (c) => !c.saveInPlace }),
  a('file.export', 'Export…', (c) => c.app.exportDialog(), { disabled: needFiles, terms: 'musicxml midi audio mp3 wav stems backing practice track minus one png jpg jpeg svg' }),
  // Share: only where this browser can share files.
  a('file.share', 'Share…', () => openShare(), { disabled: needFiles, hidden: () => !canShareFiles(), terms: 'send pdf musicxml midi mp3' }),
  // Share link: the score itself in a link (src/io/shareLink.ts). Any browser can copy one.
  a('file.copyLink', 'Copy link…', () => openShare(true, 'link'), { disabled: needFiles, terms: 'share link url send address web' }),
  k('exportPdf', (c) => (partView(c) ? 'Export part as PDF' : 'Export PDF'), { disabled: needFiles }),
  a('file.print', (c) => (partView(c) ? 'Print part…' : 'Print…'), () => cmd.printScore('view'), { disabled: needFiles, hintText: 'print', terms: 'save as pdf printer paper' }),
  a('file.printParts', 'Print all parts', () => cmd.printScore('parts'), { disabled: needFiles, hidden: (c) => instruments(c).length < 2 }),

  // --- Edit ---
  k('undo', 'Undo', { disabled: (c) => (c.s.past.length ? null : 'Nothing to undo.') }),
  k('redo', 'Redo', { disabled: (c) => (c.s.future.length ? null : 'Nothing to redo.') }),
  k('cut', 'Cut', { disabled: needSel }),
  k('copy', 'Copy', { disabled: needSel }),
  k('paste', 'Paste', { disabled: needSel }),
  k('pasteAsCue', 'Paste as cue', { disabled: all(needSel, (c) => (c.s.clipboard ? null : 'Copy a passage first.')) }),
  k('delete', 'Delete', { disabled: needSel, terms: 'remove erase rest' }),
  k('repeat', 'Repeat', { disabled: needSel, terms: 'duplicate' }),
  k('selectAll', 'Select all'),
  k('filter', (c) => (c.s.range ? 'Filter the passage…' : 'Filter…'), { terms: 'find select only dynamics voice top notes' }),
  k('findReplace', 'Find and replace…', { terms: 'search text lyrics chord symbols words rename change' }),
  k('goToBar', 'Go to bar…', { terms: 'jump bar number rehearsal mark navigate' }),
  a('edit.transpose', 'Transpose…', (c) => c.app.transpose(), { terms: 'key interval' }),
  k('respell', 'Respell', { disabled: needSel, terms: 'enharmonic spelling sharp flat' }),
  k('respellForKey', 'Respell for key', { disabled: needSel, terms: 'enharmonic spelling' }),
  a('arrange.explode', 'Explode…', () => openArrange('explode'), { disabled: needRange, terms: 'arrange split staves' }),
  a('arrange.reduce', 'Reduce…', () => openArrange('reduce'), { disabled: needRange, terms: 'arrange combine piano reduction' }),
  a('arrange.harmonise', 'Harmonise…', () => openArrange('harmonise'), { terms: 'suggest chords harmony progression four part SATB alto tenor bass accompany' }),
  a('arrange.invert', 'Invert…', () => openArrange('invert'), { disabled: needRange, terms: 'transform inversion' }),
  a('arrange.retrograde', 'Retrograde…', () => openArrange('retrograde'), { disabled: needRange, terms: 'transform backwards reverse' }),
  a('arrange.double', 'Double note values', () => void cmd.scalePassage(2), { disabled: needRange, terms: 'augment augmentation transform' }),
  a('arrange.halve', 'Halve note values', () => void cmd.scalePassage(0.5), { disabled: needRange, terms: 'diminution transform' }),
  a('arrange.stepUp', 'Up a step in the key', () => void cmd.diatonicPassage(1), { disabled: needRange, hint: 'stepUp', terms: 'diatonic transpose transform' }),
  a('arrange.stepDown', 'Down a step in the key', () => void cmd.diatonicPassage(-1), { disabled: needRange, hint: 'stepDown', terms: 'diatonic transpose transform' }),
  k('addBar', 'Add a bar at the end', { terms: 'measure append' }),
  a('edit.insertBar', 'Insert a bar before this one', () => cmd.insertBarBefore(), { disabled: needSel, terms: 'measure add' }),
  a('edit.insertBars', 'Insert bars…', () => openBarDialog('insert'), { terms: 'measure add several many multiple empty', detail: 'Several bars at once: before or after this bar, or at the end' }),
  a('edit.deleteBar', 'Delete this bar', () => cmd.deleteSelectedBar(), { disabled: needSel, terms: 'measure remove' }),
  k('resetPosition', 'Reset position', { disabled: (c) => (c.s.selection || c.s.range || c.s.item ? null : 'Select a mark or notes first.'), terms: 'dragged moved mark' }),

  // --- View ---
  k('zoomIn', 'Zoom in', { terms: 'bigger larger magnify' }),
  k('zoomOut', 'Zoom out', { terms: 'smaller' }),
  k('resetZoom', 'Zoom to 100%', { terms: 'actual size reset zoom' }),
  a('view.concertPitch', 'Concert pitch', () => cmd.toggleConcertPitch(), {
    checked: (c) => c.s.concertPitch,
    disabled: (c) => (transposing(c) ? null : 'No part of this score is a transposing instrument.'),
    terms: 'transposed score sounding pitch',
  }),
  a('view.pageView', 'Page view', () => cmd.setPageSettings({ pageView: true }), { checked: (c) => c.s.page.pageView, radio: true, terms: 'pages layout' }),
  a('view.continuous', 'Continuous view', () => cmd.setPageSettings({ pageView: false }), { checked: (c) => !c.s.page.pageView, radio: true, terms: 'scroll panorama layout' }),
  // Capo and number charts: how this view shows its chords.
  a('view.chordsTyped', 'As typed (C, Am7)', () => cmd.setChordView({ as: undefined }), { checked: (c) => !cmd.shownChordView(c.s)?.as, radio: true, terms: 'chord symbols letters' }),
  a('view.chordsNumbers', 'Numbers (1, 6m7)', () => cmd.setChordView({ as: 'numbers' }), { checked: (c) => cmd.shownChordView(c.s)?.as === 'numbers', radio: true, terms: 'chord symbols nashville number chart degrees' }),
  a('view.chordsRoman', 'Roman numerals (I, vi7)', () => cmd.setChordView({ as: 'roman' }), { checked: (c) => cmd.shownChordView(c.s)?.as === 'roman', radio: true, terms: 'chord symbols harmony degrees' }),
  a('view.capo', 'Capo…', (c) => {
    openSetupAt('guitar');
    c.app.setup();
  }, { terms: 'guitar ukulele chord shapes fret chords' }),
  a('view.noteNamesOff', 'No note names', () => cmd.setNoteNames('off'), { checked: (c) => c.s.noteNames === 'off', radio: true, terms: 'letters teaching' }),
  a('view.noteNamesInside', 'In the noteheads', () => cmd.setNoteNames('inside'), { checked: (c) => c.s.noteNames === 'inside', radio: true, terms: 'note names letters teaching' }),
  a('view.noteNamesBeside', 'Beside the notes', () => cmd.setNoteNames('beside'), { checked: (c) => c.s.noteNames === 'beside', radio: true, terms: 'note names letters teaching' }),
  k('timeline', 'Timeline', { checked: (c) => c.timeline, terms: 'overview navigator bars strip' }),
  a('view.colourVoices', 'Colour voices', () => cmd.toggleColourVoices(), { checked: (c) => c.s.colourVoices, terms: 'voice colors colours v2 green' }),
  ...(Object.keys(THEME_LABELS) as ThemeChoice[]).map((t) =>
    a(`view.theme.${t}`, THEME_LABELS[t], () => setAppearance({ theme: t }), { radio: true, checked: () => appearance().theme === t, terms: 'theme appearance dark mode light mode night colours colors' }),
  ),
  ...(Object.keys(KEYPAD_SIZE_LABELS) as KeypadSize[]).map((k) =>
    a(`view.keypad.${k}`, KEYPAD_SIZE_LABELS[k], () => setAppearance({ keypad: k }), { radio: true, checked: () => appearance().keypad === k, terms: 'keypad size keys bigger smaller touch' }),
  ),
  a('view.piano', 'Piano keyboard', () => cmd.togglePiano(), { checked: (c) => c.s.showPiano, terms: 'keys on-screen' }),
  a('view.keypadPanel', 'Keypad panel', (c) => c.app.sidePanel?.toggle(), { checked: (c) => !!c.app.sidePanel?.shown, hidden: (c) => !c.app.sidePanel, terms: 'side panel palette keypad' }),
  a('view.properties', 'Properties', (c) => c.app.properties?.toggle(), { checked: (c) => !!c.app.properties?.shown, hidden: (c) => !c.app.properties, terms: 'inspector panel' }),
  k('perform', 'Perform (full screen)', { terms: 'performance mode stand page turn' }),

  // --- Notes ---
  k('pencil', 'Write mode', { checked: (c) => c.s.pencil, terms: 'pencil click place notes input mouse' }),
  a('notes.chord', 'Chord mode', () => cmd.toggleChord(), { checked: (c) => c.s.chord, terms: 'stack notes' }),
  // Re-input pitches
  k('reinput', 'Re-input pitches', { checked: (c) => !!c.s.reinput, disabled: (c) => (c.s.reinput ? null : needSel(c)), terms: 're-input reinput repitch pitch over rhythm retype replace notes keep rhythm' }),
  ...LETTERS.map((L) => k(`note.${L.toLowerCase()}`, `${L}`, { terms: `write note ${L}` })),
  ...LETTERS.map((L) => k(`chord.${L.toLowerCase()}`, `Add ${L}`, { disabled: needSel, terms: `chord note ${L}` })),
  // Interval entry
  ...INTERVALS.map((n) => k(`interval.${n}`, `${intervalOrdinal(n).replace(/^o/, 'O')} above`, { disabled: needSel, terms: `interval chord harmony add note ${n} ${intervalOrdinal(n)}` })),
  ...INTERVALS.map((n) => k(`intervalBelow.${n}`, `${intervalOrdinal(n).replace(/^o/, 'O')} below`, { disabled: needSel, terms: `interval chord harmony add note ${n} ${intervalOrdinal(n)}` })),
  k('value.w', 'Whole note', { terms: 'duration semibreve' }),
  k('value.h', 'Half note', { terms: 'duration minim' }),
  k('value.q', 'Quarter note', { terms: 'duration crotchet' }),
  k('value.8', 'Eighth note', { terms: 'duration quaver' }),
  k('value.16', '16th note', { terms: 'duration semiquaver sixteenth' }),
  k('value.32', '32nd note', { terms: 'duration demisemiquaver' }),
  k('value.64', '64th note', { terms: 'duration hemidemisemiquaver sixty-fourth' }),
  k('dot', 'Dotted', { terms: 'duration dot' }),
  k('rest', 'Rest', { terms: 'silence' }),
  k('sharp', 'Sharp', { disabled: needSel, terms: 'accidental' }),
  k('flat', 'Flat', { disabled: needSel, terms: 'accidental' }),
  k('natural', 'Natural', { disabled: needSel, terms: 'accidental' }),
  // Quarter-tones
  ...(
    [
      [0.5, 'Half sharp'],
      [1.5, 'Sharp and a half'],
      [-0.5, 'Half flat'],
      [-1.5, 'Flat and a half'],
    ] as const
  ).map(([alter, label]) => a(`accidental.${alter}`, label, () => cmd.accidental(alter), { disabled: needSel, terms: 'accidental quarter tone quartertone microtone three quarter' })),
  k('quarterUp', 'Up a quarter-tone', { disabled: needSel, terms: 'pitch raise microtone quartertone' }),
  k('quarterDown', 'Down a quarter-tone', { disabled: needSel, terms: 'pitch lower microtone quartertone' }),
  a('view.quarterKeys', 'Quarter-tone keys', () => cmd.toggleQuarterKeys(), { checked: (c) => c.s.quarterKeys, terms: 'keypad half sharp flat microtone', detail: 'Keep the ¼ tones keys on the keypad. They show by themselves once the score has a quarter-tone.' }),
  // Courtesy accidentals
  k('courtesyAccidental', 'Courtesy accidental', { disabled: needSel, terms: 'cautionary reminder brackets parentheses show accidental', detail: 'Always show the accidental, then in brackets, then only where needed' }),
  k('voice1', 'Voice 1', { terms: 'voices layer' }),
  k('voice2', 'Voice 2', { terms: 'voices layer' }),
  k('voice3', 'Voice 3', { terms: 'voices layer' }),
  k('voice4', 'Voice 4', { terms: 'voices layer' }),
  k('triplet', 'Triplet', { disabled: needSel, terms: 'tuplet' }),
  ...TUPLETS.map(([n, label]) => k(`tuplet.${n}`, label, { disabled: needSel, terms: 'tuplet' })),
  k('nestTriplet', 'Triplet inside a tuplet', { disabled: needSel, terms: 'nested tuplet' }),
  k('grace', 'Grace note', { disabled: needSel, terms: 'acciaccatura' }),
  k('appoggiatura', 'Appoggiatura', { disabled: needSel, terms: 'grace note' }),
  k('stepUp', 'Up a step', { disabled: needSel, terms: 'pitch raise move' }),
  k('stepDown', 'Down a step', { disabled: needSel, terms: 'pitch lower move' }),
  k('semitoneUp', 'Up a semitone', { disabled: needSel, terms: 'pitch raise transpose chromatic' }),
  k('semitoneDown', 'Down a semitone', { disabled: needSel, terms: 'pitch lower transpose chromatic' }),
  k('octaveUp', 'Up an octave', { disabled: needSel, terms: 'pitch raise' }),
  k('octaveDown', 'Down an octave', { disabled: needSel, terms: 'pitch lower' }),
  k('crossStaffUp', 'Move to the staff above', { disabled: needSel, terms: 'cross-staff piano hand' }),
  k('crossStaffDown', 'Move to the staff below', { disabled: needSel, terms: 'cross-staff piano hand' }),
  a('notes.ossiaPassage', 'Ossia from passage', () => cmd.addOssia(true), { disabled: needSel, terms: 'ossia staff alternative' }),
  a('notes.ossiaEmpty', 'Empty ossia', () => cmd.addOssia(false), { disabled: needSel, terms: 'ossia staff alternative' }),
  a('notes.ossiaRemove', 'Remove ossia', () => cmd.removeOssia(), { disabled: needSel, terms: 'ossia delete' }),
  k('beatSlashes', 'Beat slashes', { disabled: needSel, terms: 'slash notation rhythm section comping' }),
  k('rhythmSlashes', 'Rhythm slashes', { disabled: needSel, terms: 'slash notation rhythm section comping' }),
  a('notes.groove', 'Drum groove…', () => cmd.openGrooves(), { terms: 'drums beat pattern rhythm fill rock swing shuffle bossa percussion kit' }),
  a('notes.ghost', 'Ghost note', () => cmd.guitarTech('ghost'), { disabled: all(needSel, needGhostStaff), terms: 'drums guitar brackets soft' }),
  // Bar repeats
  k('barRepeat1', 'One-bar repeat (%)', { disabled: needSel, terms: 'repeat sign percent simile measure bar same again' }),
  k('barRepeat2', 'Two-bar repeat', { disabled: needSel, terms: 'repeat sign percent simile measure bar' }),
  a('notes.barRepeat4', 'Four-bar repeat', () => cmd.barRepeat(4), { disabled: needSel, terms: 'repeat sign percent simile measure bar' }),
  a('notes.writeOutRepeats', 'Write out the repeats', () => cmd.writeOutBarRepeats(), { disabled: needSel, terms: 'repeat sign percent simile expand real notes' }),
  // Stems and beams
  k('flipStem', 'Flip stem', { disabled: needSel, terms: 'stem direction up down' }),
  a('stems.up', 'Stem up', () => cmd.setStem('up'), { disabled: needSel, terms: 'stem direction' }),
  a('stems.down', 'Stem down', () => cmd.setStem('down'), { disabled: needSel, terms: 'stem direction' }),
  a('stems.auto', 'Automatic stem', () => cmd.setStem(null), { disabled: needSel, terms: 'stem direction reset' }),
  k('beamStart', 'Start a new beam', { disabled: needSel, terms: 'beam break group' }),
  k('beamJoin', (c) => (c.s.range ? 'Beam as one group' : 'Join to the previous beam'), { disabled: needSel, terms: 'beam join group middle' }),
  k('beamNone', (c) => (c.s.range ? 'Unbeam' : 'No beam'), { disabled: needSel, terms: 'beam flag unbeam' }),
  a('beams.auto', 'Automatic beaming', () => cmd.beam(null), { disabled: needSel, terms: 'beam reset groups' }),

  // --- Notations ---
  k('tie', 'Tie', { disabled: needSel }),
  k('slur', 'Slur', { disabled: needSel, terms: 'phrase legato' }),
  k('slurShorter', 'Shorten slur', { disabled: needSel }),
  // Staccato, accent, tenuto and marcato run their keymap commands, so the menu shows their shortcuts.
  ...ARTICULATIONS.map(([mark, label]) =>
    COMMAND_BY_ID.has(mark) ? { ...k(mark, label, { disabled: needSel, terms: 'articulation' }), id: `artic.${mark}` } : a(`artic.${mark}`, label, () => cmd.articulation(mark), { disabled: needSel, terms: 'articulation' }),
  ),
  ...DYNAMICS.map(([level, label]) => a(`dyn.${level}`, label, () => cmd.dynamic(level), { disabled: needSel, terms: 'dynamic loud soft volume' })),
  k('cresc', 'Crescendo hairpin', { disabled: needSel, terms: 'hairpin louder dynamics' }),
  k('dim', 'Diminuendo hairpin', { disabled: needSel, terms: 'hairpin decrescendo softer dynamics' }),
  k('gliss', 'Glissando', { disabled: needSel, terms: 'line slide' }),
  k('glissWavy', 'Wavy glissando', { disabled: needSel, terms: 'portamento line' }),
  k('octave8va', '8va', { disabled: needSel, terms: 'octave line ottava' }),
  k('octave8vb', '8vb', { disabled: needSel, terms: 'octave line ottava bassa' }),
  k('octave15ma', '15ma', { disabled: needSel, terms: 'two octaves line' }),
  k('octave15mb', '15mb', { disabled: needSel, terms: 'two octaves line' }),
  k('trillLine', 'Trill line', { disabled: needSel, terms: 'ornament wavy' }),
  k('pedal', 'Sustain pedal', { disabled: needSel, terms: 'ped line piano' }),
  k('mordent', 'Mordent', { disabled: needSel, terms: 'ornament' }),
  k('invMordent', 'Inverted mordent', { disabled: needSel, terms: 'ornament' }),
  k('turn', 'Turn', { disabled: needSel, terms: 'ornament' }),
  k('invTurn', 'Inverted turn', { disabled: needSel, terms: 'ornament' }),
  k('breathMark', 'Breath mark or caesura', { disabled: needSel, terms: 'comma pause' }),
  k('arpeggio', 'Arpeggio', { disabled: needSel, terms: 'rolled chord' }),
  k('jazzMark', 'Fall, doit, scoop or plop', { disabled: needSel, terms: 'jazz articulation' }),
  k('twoNoteTremolo', 'Two-note tremolo', { disabled: needSel, terms: 'tremolo alternate' }),
  a('strings.tremolo', 'Tremolo', () => cmd.tremolo(), { disabled: needSel, terms: 'strings slashes' }),
  ...BOWINGS.map(([mark, label]) => a(`artic.${mark}`, label, () => cmd.articulation(mark), { disabled: needSel, terms: 'bowing strings' })),
  a('strings.pizz', 'Pizz. or arco', () => cmd.pizzArco(), { disabled: needSel, terms: 'pizzicato strings' }),
  a('strings.harmonic', 'Natural harmonic', () => cmd.harmonic(), { disabled: needSel, terms: 'strings circle' }),
  a('strings.number', 'String number', () => cmd.stringNumber(), { disabled: needSel, terms: 'strings circled' }),
  k('gtrBend', 'Bend', { disabled: needSel, terms: 'guitar' }),
  k('gtrRelease', 'Bend and release', { disabled: needSel, terms: 'guitar pre-bend' }),
  k('gtrHopo', 'Hammer-on or pull-off', { disabled: needSel, terms: 'guitar legato' }),
  k('gtrSlide', 'Slide', { disabled: needSel, terms: 'guitar' }),
  k('gtrSlideInOut', 'Slide in or out', { disabled: needSel, terms: 'guitar' }),
  k('gtrVibrato', 'Vibrato', { disabled: needSel, terms: 'guitar' }),
  k('gtrPalmMute', 'Palm mute', { disabled: needSel, terms: 'guitar pm' }),
  k('gtrLetRing', 'Let ring', { disabled: needSel, terms: 'guitar' }),
  ...CLEFS.map(([clef, label]) =>
    a(`clef.${clef}`, label, (c) => {
      const part = selectedPartId(c);
      if (part) cmd.setClefAtSelection(part, clef);
    }, { disabled: needSel, terms: 'clef change' }),
  ),
  a('notations.clef', 'Clef…', () => openBarDialog('clef'), { terms: 'clef change', detail: 'From the selected bar or note on' }),
  a('notations.key', 'Key signature…', () => openBarDialog('key'), { terms: 'key change sharps flats', detail: 'From the selected bar on' }),
  a('notations.time', 'Time signature…', () => openBarDialog('time'), { terms: 'meter time change', detail: 'From the selected bar on' }),
  ...BARLINES.map(([kind, label]) => a(`barline.${kind}`, label, () => cmd.setBarlineAtSelection(kind), { disabled: needSel, terms: 'barline repeat' })),
  a('notations.endings', 'Repeat ending…', () => openBarDialog('ending'), { terms: 'volta first second time bracket endings', detail: 'Over the selected bars' }),
  ...MARKERS.map((m) => a(`marker.${m}`, MARKER_LABELS[m], () => cmd.addMarkerAtSelection(m), { disabled: needSel, terms: 'repeat marker jump coda segno' })),

  // --- Text ---
  k('lyrics', 'Lyrics', { disabled: needSel, terms: 'words syllables sing' }),
  k('lyricsVerse2', 'Lyrics, verse 2', { disabled: needSel, terms: 'words second verse' }),
  k('chordSymbol', 'Chord symbol', { disabled: needSel, terms: 'harmony lead sheet changes' }),
  k('tempoText', 'Tempo text', { disabled: needSel, terms: 'allegro metronome mark rit' }),
  k('expressionText', 'Expression text', { disabled: needSel, terms: 'dolce espressivo' }),
  k('staffText', 'Staff text', { disabled: needSel, terms: 'technique words' }),
  k('systemText', 'System text', { disabled: needSel, terms: 'title words' }),
  k('rehearsalMark', 'Rehearsal mark', { disabled: needSel, terms: 'letter section' }),
  k('fingering', 'Fingering', { disabled: needSel, terms: 'finger numbers' }),
  k('figuredBass', 'Figured bass', { disabled: needSel, terms: 'continuo theory' }),
  k('romanNumeral', 'Roman numeral', { disabled: needSel, terms: 'harmony analysis theory' }),
  a('text.noteNames', 'Add note names as lyrics', () => cmd.noteNamesAsLyrics(), { terms: 'letters teaching' }),

  // --- Play ---
  k('play', (c) => (c.s.playing ? 'Pause' : 'Play'), { terms: 'start playback listen' }),
  a('play.stop', 'Stop', () => cmd.stopPlayback(), { hint: 'escape', disabled: (c) => (c.s.playing ? null : 'Nothing is playing.') }),
  a('play.rewind', 'Back to the start', () => cmd.rewind(), { terms: 'rewind beginning' }),
  k('record', 'Record', { terms: 'flexi-time real-time midi input' }),
  k('microphone', 'Listen to the microphone', { terms: 'mic sing pitch input tuner' }),
  a('play.micSettings', 'Microphone…', () => openMicPanel(), { terms: 'mic settings tuner' }),
  a('play.practice', 'Practice…', (c) => c.app.practice(), { terms: 'speed loop count-in solo slow down' }),
  a('play.along', 'Play along…', (c) => (askPlayAlong(), c.app.practice()), { terms: 'practice listen wait for me follow mistakes check microphone midi' }),
  a('play.metronome', 'Metronome click', (c) => cmd.setPractice({ metronome: !c.s.practice.metronome }), { checked: (c) => c.s.practice.metronome, terms: 'click beat' }),
  ...CLICK_SOUNDS.map((o) =>
    a(`play.click.${o.id}`, o.label, () => cmd.setClickSound(o.id), { radio: true, checked: (c) => (c.s.practice.clickSound ?? DEFAULT_CLICK_SOUND) === o.id, terms: 'metronome click sound beat' }),
  ),
  a('play.mixer', 'Mixer…', (c) => c.app.mixer(), { terms: 'volume pan sounds instruments mute' }),
  a('play.film', 'Video and hit points…', (c) => c.app.film(), { terms: 'film movie sync' }),

  // --- Layout ---
  a('layout.systemBreak', 'System break', () => cmd.setBreakAtSelection('system'), { disabled: needSel, terms: 'line break' }),
  a('layout.pageBreak', 'Page break', () => cmd.setBreakAtSelection('page'), { disabled: needSel }),
  a('layout.noBreak', 'No break here', () => cmd.setBreakAtSelection(null), { disabled: needSel, terms: 'remove break' }),
  a('layout.clearBreaks', 'Clear all breaks', () => cmd.clearViewBreaks(), { terms: 'remove breaks' }),
  ...(Object.keys(STAFF_SIZES) as StaffSizeId[]).map((id) =>
    a(`layout.staff.${id}`, `${STAFF_SIZES[id].label} (${STAFF_SIZES[id].mm} mm)`, () => cmd.setViewStaffSize(id), { radio: true, checked: (c) => viewStaffSize(c) === id, terms: 'staff size space rastral' }),
  ),
  a('layout.staff.default', 'As the score', () => cmd.setViewStaffSize(null), { radio: true, checked: (c) => !viewStaffSize(c), hidden: (c) => !partView(c), terms: 'staff size' }),
  a('layout.reset', 'Reset layout', () => cmd.resetViewLayout(), { terms: 'spacing dragged staves systems' }),
  ...(Object.keys(HOUSE_STYLES) as HouseStyleId[]).map((id) =>
    a(`layout.house.${id}`, HOUSE_STYLES[id].label, () => cmd.setEngraving({ house: id }), { radio: true, checked: (c) => houseOf(c.s.score.engraving) === id, terms: 'house style engraving font' }),
  ),
  a('layout.hideEmpty', 'Hide empty staves', (c) => cmd.setHideEmptyStaves({ hideEmpty: !viewLayout(c.s.score, SCORE_LAYOUT).hideEmpty }), {
    checked: (c) => !!viewLayout(c.s.score, SCORE_LAYOUT).hideEmpty,
    disabled: needParts,
    terms: 'optimize staves french score',
  }),
  a('layout.multiRests', 'Multi-bar rests in parts', (c) => cmd.setPageSettings({ multiRests: !c.s.page.multiRests }), { checked: (c) => c.s.page.multiRests, terms: 'multirest' }),
  a('layout.cues', 'Cues in the score', () => cmd.toggleCuesInScore(), { checked: (c) => !!c.s.score.cuesInScore }),
  a('layout.titlePage', 'Title page…', () => openTitlePage(), { terms: 'subtitle lyricist words author arranger dedication copyright credits title composer score info' }),
  a('layout.setup', 'Score setup…', (c) => c.app.setup(), { terms: 'instruments title composer paper settings' }),

  // --- Review ---
  k('saveVersion', 'Save version…', { terms: 'snapshot history' }),
  a('review.versions', 'Versions and comments…', () => openReview('versions'), { terms: 'history compare restore' }),
  a('review.compare', 'Compare with a version…', () => openReview('versions'), { terms: 'diff changes history' }),
  k('addComment', 'Add comment', { disabled: needSel, terms: 'note sticky review' }),
  a('review.comments', 'All comments…', () => openReview('comments'), { terms: 'review' }),
  a('review.check', 'Check part-writing', () => cmd.runCheck(), { terms: 'parallel fifths octaves voice leading errors theory' }),
  k('pencilMarks', 'Draw pencil marks', { checked: (c) => c.pencil.on, terms: 'annotate draw freehand' }),
  a('review.pencilHide', 'Hide pencil marks', (c) => setPencil({ hidden: !c.pencil.hidden }), { checked: (c) => c.pencil.hidden, terms: 'annotations' }),
  a('review.pencilParts', 'Part marks in the score', (c) => setPencil({ partsInScore: !c.pencil.partsInScore }), { checked: (c) => c.pencil.partsInScore, hidden: partView, terms: 'pencil annotations' }),
  a('review.pencilPrint', 'Print pencil marks', (c) => setPencil({ print: !c.pencil.print }), { checked: (c) => c.pencil.print, terms: 'annotations' }),
  a('review.pencilClear', (c) => (partView(c) ? 'Clear pencil marks in this part' : 'Clear pencil marks in the score'), () => clearViewMarks(), { terms: 'erase annotations' }),

  // --- Help ---
  k('help', 'Help and shortcuts', { terms: 'manual guide keys' }),
  k('commandSearch', 'Search commands…', { terms: 'find command palette' }),
  a('help.tour', 'Take the tour', () => startTour(), { terms: 'tutorial guide walkthrough learn getting started introduction onboarding how to' }),
  a('help.news', 'What’s new…', (c) => c.app.news(), { terms: 'whats new features changes update release recent' }),
  a('help.keys', 'Change shortcuts…', (c) => c.app.keys(), { terms: 'keyboard shortcuts rebind keymap' }),
];

export const ACTIONS: Map<string, MenuAction> = new Map(ACTION_LIST.map((x) => [x.id, x]));

const ids = (prefix: string, list: readonly string[]) => list.map((x) => `${prefix}${x}`);

/** The menu bar. Each string is an action id (or SEP); objects are submenus. */
export const MENUS: TopMenu[] = [
  {
    id: 'file',
    label: 'File',
    access: 'F',
    items: ['file.library', 'file.new', 'open', 'file.example', 'file.saveTemplate', SEP, 'save', 'saveAs', SEP, 'file.export', 'file.share', 'file.copyLink', 'exportPdf', 'file.print', 'file.printParts'],
  },
  {
    id: 'edit',
    label: 'Edit',
    access: 'E',
    items: [
      'undo',
      'redo',
      SEP,
      'cut',
      'copy',
      'paste',
      'pasteAsCue',
      'delete',
      'repeat',
      SEP,
      'selectAll',
      'filter',
      'findReplace',
      'goToBar',
      SEP,
      'edit.transpose',
      'respell',
      'respellForKey',
      { sub: 'arrange', label: 'Arrange', items: ['arrange.explode', 'arrange.reduce', 'arrange.harmonise', SEP, 'arrange.invert', 'arrange.retrograde', 'arrange.double', 'arrange.halve', 'arrange.stepUp', 'arrange.stepDown'] },
      SEP,
      'addBar',
      'edit.insertBar',
      'edit.insertBars',
      'edit.deleteBar',
      'resetPosition',
    ],
  },
  {
    id: 'view',
    label: 'View',
    access: 'V',
    items: [
      'zoomIn',
      'zoomOut',
      'resetZoom',
      SEP,
      {
        sub: 'show',
        label: 'Show',
        hidden: (c) => instruments(c).length < 2,
        generate: (c) => [
          { id: 'view.full', label: 'Full score', run: () => cmd.setView('all'), radio: true, checked: () => c.s.view === 'all', terms: 'parts view' },
          ...instruments(c).map((p) => ({ id: `view.part.${p.id}`, label: `${p.name} part`, run: () => cmd.setView(p.id), radio: true, checked: () => c.s.view === p.id, terms: 'parts view' })),
        ],
      },
      'view.concertPitch',
      SEP,
      'view.pageView',
      'view.continuous',
      { sub: 'chordView', label: 'Chord symbols', items: ['view.chordsTyped', 'view.chordsNumbers', 'view.chordsRoman', SEP, 'view.capo'] },
      { sub: 'noteNames', label: 'Note names', items: ['view.noteNamesOff', 'view.noteNamesInside', 'view.noteNamesBeside'] },
      'view.colourVoices',
      SEP,
      'view.keypadPanel',
      'view.properties',
      'timeline',
      'view.piano',
      SEP,
      { sub: 'theme', label: 'Theme', items: ids('view.theme.', Object.keys(THEME_LABELS)) },
      { sub: 'keypadSize', label: 'Keypad size', items: ids('view.keypad.', Object.keys(KEYPAD_SIZE_LABELS)) },
      SEP,
      'perform',
    ],
  },
  {
    id: 'notes',
    label: 'Notes',
    access: 'N',
    items: [
      'pencil',
      'notes.chord',
      'reinput',
      SEP,
      { sub: 'letters', label: 'Write note', items: ids('note.', ['a', 'b', 'c', 'd', 'e', 'f', 'g']) },
      { sub: 'chordLetters', label: 'Add to chord', items: ids('chord.', ['a', 'b', 'c', 'd', 'e', 'f', 'g']) },
      { sub: 'intervals', label: 'Add interval', items: [...ids('interval.', INTERVALS.map(String)), SEP, ...ids('intervalBelow.', INTERVALS.map(String))] },
      { sub: 'values', label: 'Duration', items: [...ids('value.', ['w', 'h', 'q', '8', '16', '32', '64']), SEP, 'dot', 'rest'] },
      { sub: 'accidentals', label: 'Accidental', items: ['sharp', 'flat', 'natural', 'courtesyAccidental', SEP, ...ids('accidental.', ['0.5', '1.5', '-0.5', '-1.5']), 'view.quarterKeys', SEP, 'semitoneUp', 'semitoneDown', 'quarterUp', 'quarterDown'] },
      { sub: 'pitch', label: 'Pitch', items: ['stepUp', 'stepDown', 'octaveUp', 'octaveDown'] },
      { sub: 'voices', label: 'Voice', items: ['voice1', 'voice2', 'voice3', 'voice4'] },
      { sub: 'tuplets', label: 'Tuplet', items: ['triplet', ...ids('tuplet.', ['2', '4', '5', '6', '7', '9']), SEP, 'nestTriplet'] },
      SEP,
      'grace',
      'appoggiatura',
      SEP,
      'crossStaffUp',
      'crossStaffDown',
      { sub: 'ossia', label: 'Ossia', items: ['notes.ossiaPassage', 'notes.ossiaEmpty', 'notes.ossiaRemove'] },
      { sub: 'slashes', label: 'Slashes', items: ['beatSlashes', 'rhythmSlashes'] },
      'notes.groove',
      'notes.ghost',
      { sub: 'barRepeats', label: 'Bar repeats', items: ['barRepeat1', 'barRepeat2', 'notes.barRepeat4', SEP, 'notes.writeOutRepeats'] },
      { sub: 'stemsBeams', label: 'Stems and beams', items: ['flipStem', 'stems.up', 'stems.down', 'stems.auto', SEP, 'beamStart', 'beamJoin', 'beamNone', 'beams.auto'] },
    ],
  },
  {
    id: 'notations',
    label: 'Notations',
    access: 'o',
    items: [
      'tie',
      'slur',
      'slurShorter',
      SEP,
      { sub: 'articulations', label: 'Articulation', items: ids('artic.', ARTICULATIONS.map(([m]) => m)) },
      { sub: 'dynamics', label: 'Dynamic', items: ids('dyn.', DYNAMICS.map(([d]) => d)) },
      'cresc',
      'dim',
      SEP,
      { sub: 'lines', label: 'Lines', items: ['gliss', 'glissWavy', SEP, 'octave8va', 'octave8vb', 'octave15ma', 'octave15mb', SEP, 'trillLine', 'pedal'] },
      { sub: 'ornaments', label: 'Ornaments', items: ['mordent', 'invMordent', 'turn', 'invTurn', SEP, 'breathMark', 'arpeggio', 'jazzMark'] },
      { sub: 'strings', label: 'Strings and tremolo', items: ['artic.upbow', 'artic.downbow', 'strings.pizz', 'strings.harmonic', 'strings.number', SEP, 'strings.tremolo', 'twoNoteTremolo'] },
      { sub: 'guitar', label: 'Guitar', items: ['gtrBend', 'gtrRelease', 'gtrHopo', 'gtrSlide', 'gtrSlideInOut', 'gtrVibrato', 'gtrPalmMute', 'gtrLetRing'] },
      SEP,
      { sub: 'clefs', label: 'Clef', items: ['notations.clef', SEP, ...ids('clef.', CLEFS.map(([c]) => c))] },
      'notations.key',
      'notations.time',
      SEP,
      { sub: 'barlines', label: 'Barline', items: ids('barline.', BARLINES.map(([b]) => b)) },
      'notations.endings',
      { sub: 'markers', label: 'Repeat marker', items: ids('marker.', MARKERS) },
    ],
  },
  {
    id: 'text',
    label: 'Text',
    access: 'T',
    items: ['lyrics', 'lyricsVerse2', 'chordSymbol', SEP, 'tempoText', 'expressionText', 'staffText', 'systemText', 'rehearsalMark', SEP, 'fingering', 'figuredBass', 'romanNumeral', SEP, 'text.noteNames'],
  },
  {
    id: 'play',
    label: 'Play',
    access: 'P',
    items: ['play', 'play.stop', 'play.rewind', SEP, 'record', 'microphone', 'play.micSettings', SEP, 'play.practice', 'play.along', 'play.metronome', { sub: 'clickSound', label: 'Metronome sound', items: ids('play.click.', CLICK_SOUNDS.map((o) => o.id)) }, 'play.mixer', 'play.film'],
  },
  {
    id: 'layout',
    label: 'Layout',
    access: 'L',
    items: [
      'layout.systemBreak',
      'layout.pageBreak',
      'layout.noBreak',
      'layout.clearBreaks',
      SEP,
      { sub: 'staffSize', label: 'Staff size', items: [...ids('layout.staff.', Object.keys(STAFF_SIZES)), 'layout.staff.default'] },
      { sub: 'house', label: 'House style', items: ids('layout.house.', Object.keys(HOUSE_STYLES)) },
      'layout.reset',
      SEP,
      'layout.hideEmpty',
      'layout.multiRests',
      'layout.cues',
      SEP,
      'layout.titlePage',
      'layout.setup',
    ],
  },
  {
    id: 'review',
    label: 'Review',
    access: 'R',
    items: [
      'saveVersion',
      'review.versions',
      'review.compare',
      SEP,
      'addComment',
      'review.comments',
      SEP,
      'review.check',
      SEP,
      { sub: 'pencil', label: 'Pencil marks', items: ['pencilMarks', 'review.pencilHide', 'review.pencilParts', 'review.pencilPrint', SEP, 'review.pencilClear'] },
    ],
  },
  {
    id: 'help',
    label: 'Help',
    access: 'H',
    items: ['help', 'help.tour', 'commandSearch', 'help.keys', SEP, 'help.news'],
  },
];

// --- Reading items ------------------------------------------------------------------------------

export const labelOf = (x: MenuAction, c: MenuCtx): string => (typeof x.label === 'function' ? x.label(c) : x.label);

/** Run an item: its own run(), or its keymap command. */
export function runAction(x: MenuAction, c: MenuCtx): void {
  if (x.run) x.run(c);
  else if (x.cmd) COMMAND_BY_ID.get(x.cmd)?.run(c.layer);
}

/** The keymap command whose shortcut an item shows. */
export const hintIdOf = (x: MenuAction): string | undefined => x.hint ?? x.cmd;

export type ShownNode = { kind: 'item'; action: MenuAction } | { kind: 'sep' } | { kind: 'sub'; sub: SubMenu; items: ShownNode[] };

/** A menu's items as shown now: hidden items left out, no separator first, last or twice. `lookup` finds an item by id (the right-click menu adds a few of its own). */
export function shownItems(nodes: MenuNode[] | undefined, c: MenuCtx, generate?: (c: MenuCtx) => MenuAction[], lookup: (id: string) => MenuAction | undefined = (id) => ACTIONS.get(id)): ShownNode[] {
  const raw: ShownNode[] = generate
    ? generate(c).map((action) => ({ kind: 'item', action }))
    : (nodes ?? []).flatMap((n): ShownNode[] => {
        if (n === SEP) return [{ kind: 'sep' }];
        if (typeof n === 'string') {
          const action = lookup(n);
          return action && !action.hidden?.(c) ? [{ kind: 'item', action }] : [];
        }
        if (n.hidden?.(c)) return [];
        const items = shownItems(n.items, c, n.generate, lookup);
        return items.length ? [{ kind: 'sub', sub: n, items }] : [];
      });
  return raw.filter((n, i) => n.kind !== 'sep' || (i > 0 && i < raw.length - 1 && raw[i - 1].kind !== 'sep'));
}

export interface PaletteEntry extends SearchEntry {
  action: MenuAction;
}

/**
 * Every command for the search: the menus' items (with where they are), then each keymap command
 * that is in no menu (under its keymap group).
 */
export function paletteEntries(c: MenuCtx, hint: (id: string) => string | undefined, printHint?: string): PaletteEntry[] {
  const out: PaletteEntry[] = [];
  const covered = new Set<string>();
  const entry = (action: MenuAction, path: string): PaletteEntry => {
    const keyCmd = action.cmd ? COMMAND_BY_ID.get(action.cmd) : undefined;
    if (action.cmd) covered.add(action.cmd);
    const hintId = hintIdOf(action);
    return {
      id: action.id,
      label: labelOf(action, c),
      path,
      terms: [action.terms, keyCmd?.label, action.detail].filter(Boolean).join(' '),
      hint: action.hintText === 'print' ? printHint : hintId ? hint(hintId) : undefined,
      disabled: action.disabled?.(c) ?? null,
      action,
    };
  };
  const walk = (nodes: ShownNode[], path: string) => {
    for (const n of nodes) {
      if (n.kind === 'item') out.push(entry(n.action, path));
      else if (n.kind === 'sub') walk(n.items, `${path} › ${n.sub.label}`);
    }
  };
  for (const m of MENUS) walk(shownItems(m.items, c), m.label);
  for (const kc of COMMANDS) {
    if (covered.has(kc.id)) continue;
    out.push(entry({ id: `key.${kc.id}`, cmd: kc.id, label: kc.label.split(/[:;(]/)[0].trim() }, kc.group));
  }
  return out;
}

/** Every action id the menus name (for tests). */
export function menuIds(nodes: MenuNode[] = MENUS.flatMap((m) => m.items)): string[] {
  return nodes.flatMap((n) => (n === SEP ? [] : typeof n === 'string' ? [n] : menuIds(n.items ?? [])));
}
