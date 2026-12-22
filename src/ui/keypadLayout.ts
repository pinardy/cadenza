/**
 * The keypad, as data: categories → groups → keys. Keypad.tsx draws whatever is listed here.
 *
 * How to add a key (one entry in a group's `keys`):
 *
 *   { id: 'pedal', label: 'Sustain pedal: …', face: { glyph: PEDAL_GLYPHS.down, cls: 'glyph-pedal' },
 *     cmd: 'pedal', hint: 'pedal', on: (c) => !!(c.marked ?? c.loc?.event)?.pedal, disabled: needs.anyOrRange },
 *
 *   - id       unique across the keypad (a test checks it).
 *   - label    what the key does, in plain English: the aria-label, the tooltip and the name shown
 *              when the key is pressed. A function of the context when it changes (see `voice`).
 *   - face     what is drawn: { glyph, cls } a Bravura symbol (code points in src/render/glyphs.ts,
 *              `cls` tunes its size and baseline in src/styles/keypad.css), { icon } an SVG from src/ui/icons.tsx,
 *              { sample } a few words in the score's typeface, { tuplet: n } a bracketed number.
 *   - caption  a short word beside the face, for keys two cells wide (`span: 2`) or keys that are
 *              only a word ('V1').
 *   - cmd/args the command in src/state/commands.ts and its arguments: run as cmd(...args).
 *   - hint     the id of the keyboard shortcut in COMMANDS (src/ui/keymap.ts). The key shows the
 *              user's binding on desktop and follows a rebinding. `hintText` for a fixed hint.
 *   - on       the key is lit (brass) when this is true. Leave it out for keys that only act.
 *   - disabled greyed when this is true; pick one of `needs` below so the reasons stay consistent.
 *   - span     2 for a key two cells wide. Keep each phone row of a category to 8 cells.
 *   - deskSpan the width on the floating desktop keypad when it differs from `span`.
 *   - only     'phone' or 'desk': the key shows on that layout only (phones are below 900px wide).
 *   - quiet    don't flash the key's name when pressed (the guide line says something better).
 *
 * Groups: `phone` is how many of the 8 phone columns the group spans, `desk` how many of the 4
 * columns of the floating desktop keypad. Groups flow left to right and wrap; keys flow inside
 * their group. Each group shows its label above its keys, except in a `dense` category (Notes: three
 * full phone rows), where a hairline separates groups instead. Phones have room for three rows of
 * keys, or two rows with labels: keep a category that has labels to two phone rows.
 *
 * Verses 1 to 5 are chosen with the chips above the lyric box, not with keys.
 */
import type { Articulation, DurationBase, Dynamic, GraceNote, Located, NoteEvent, Score, Selection } from '../model/types';
import type { NoteValue } from '../model/durations';
import { tupletStack } from '../model/durations';
import type { Range } from '../model/range';
import type { TextKind } from '../model/text';
import { textTarget } from '../model/text';
import { hairpinAt, slurRole } from '../model/spans';
import { glissAt } from '../model/gliss';
import { circled } from '../model/textmarks';
import { nextVoice } from '../model/voices';
import type { VoiceNo } from '../model/types';
import { ARTICULATION_GLYPHS, DYNAMIC_GLYPHS, GLYPHS, GRACE_GLYPHS, NOTE_GLYPHS, QUARTER_GLYPHS } from '../render/glyphs';
import { hasQuarterTones } from '../model/quarterTones';
import * as Commands from '../state/commands';
import { PEDAL_GLYPHS } from '../render/text';
import { isTremoloPair } from '../model/tremolo';
// Lines and ornaments
import { OCTAVE_LINES, OCTAVE_NAMES, octaveLineAt, takesOctaveLines, trillLineAt } from '../model/lines';
import { LINE_GLYPHS } from '../render/glyphs';
import { drumKit, drumSoundFor, hasHead, headOf, NOTEHEADS } from '../model/percussion';
import type { NoteHead } from '../model/types';
// Guitar techniques
import { isFretted } from '../model/guitar';
import { instrumentById } from '../model/instruments';
import { BEND_LABELS, hasTech, type GuitarKey } from '../model/guitarTech';

/** Everything a key needs to decide its label, state and face. Keypad.tsx builds it. */
export interface KeyCtx {
  score: Score;
  selection: Selection | null;
  range: Range | null;
  loc: Located | null;
  /** The selected event when it has pitches. */
  note: NoteEvent | null;
  /** The selected grace note. */
  grace: GraceNote | null;
  /** The value the value keys light up: the selected note's, else the next one to write. */
  shown: NoteValue;
  /** The top pitch's accidental, and what the key signature gives that step. */
  alter: number | null;
  fromKey: number;
  /** Where marks go: the selected note, or the note just written when the cursor sits on the next rest. */
  markSel: Selection | null;
  marked: NoteEvent | null;
  pencil: boolean;
  chord: boolean;
  showPiano: boolean;
  text: TextKind | null;
  /** The voice of the selection (1 when nothing is selected). */
  voice: VoiceNo;
}

type Fn<T> = (c: KeyCtx) => T;
type Dyn<T> = T | Fn<T>;

/** The functions in src/state/commands.ts a key can run. */
export type CommandName = {
  [K in keyof typeof Commands]: (typeof Commands)[K] extends (...a: never[]) => unknown ? K : never;
}[keyof typeof Commands];

export type Face =
  | { glyph: Dyn<string>; cls: string }
  | { icon: string; size?: number }
  | { sample: Dyn<string>; cls: string; sup?: string; stack?: boolean }
  | { tuplet: number };

export interface KeyDef {
  id: string;
  label: Dyn<string>;
  face?: Face;
  caption?: Dyn<string>;
  cmd: CommandName;
  args?: Dyn<readonly unknown[]>;
  hint?: Dyn<string>;
  hintText?: string;
  on?: Fn<boolean>;
  disabled?: Fn<boolean>;
  span?: 2;
  deskSpan?: 1 | 2;
  only?: 'phone' | 'desk';
  quiet?: boolean;
  className?: Dyn<string>;
}

export interface KeyGroup {
  id: string;
  label: string;
  phone: number;
  desk: number;
  keys: KeyDef[];
  /**
   * Guitar techniques: show the group only when the selected staff is fretted (a guitar or bass
   * guitar), or only when it is not ('other'). Each set must fit the phone rows on its own.
   */
  staff?: 'fretted' | 'other';
}

/** What the guide line talks about on this category (see src/ui/guide.ts). */
export type GuideTab = 'notes' | 'marks' | 'more';

export interface KeyCategory {
  id: string;
  /** The short name on the category bar. */
  name: string;
  /** The full name, for screen readers and the tooltip. */
  title: string;
  guide: GuideTab;
  /** Three full phone rows: no group labels, hairlines between groups instead. */
  dense?: boolean;
  /**
   * Show previous / next note buttons beside the guide line (categories without arrow keys);
   * 'phone' for a category whose arrow keys show on the desktop keypad only.
   */
  nav: boolean | 'phone';
  /** Show the category only for scores this is true of (instrument-specific categories), or when asked for (`quarterKeys`). */
  shows?: (score: Score, quarterKeys: boolean) => boolean;
  groups: KeyGroup[];
}

/** Why a key is greyed out. One place, so the same kind of key behaves the same everywhere. */
export const needs = {
  note: (c: KeyCtx) => !c.note,
  noteOrRange: (c: KeyCtx) => !c.note && !c.range,
  any: (c: KeyCtx) => !c.loc,
  anyOrRange: (c: KeyCtx) => !c.loc && !c.range,
  mark: (c: KeyCtx) => !c.marked,
  markOrRange: (c: KeyCtx) => !c.marked && !c.range,
};

const pizzOf = (c: KeyCtx) => (c.marked ?? c.loc?.event)?.pizz;

/** The articulations with a keyboard shortcut: the command id in COMMANDS is the mark's name. */
const KEYED_ARTICS: readonly Articulation[] = ['staccato', 'accent', 'tenuto', 'marcato'];

/** A key that puts an articulation on the marked note (or every note of the passage), or takes it off. */
const articulationKey = ([mark, label]: [Articulation, string]): KeyDef => ({
  id: `artic.${mark}`,
  label,
  face: { glyph: ARTICULATION_GLYPHS[mark], cls: `glyph-artic glyph-${mark}` },
  cmd: 'articulation',
  args: [mark],
  ...(KEYED_ARTICS.includes(mark) ? { hint: mark } : {}),
  on: (c) => !!c.marked?.artics?.includes(mark),
  disabled: needs.markOrRange,
});

// --- Notes ---------------------------------------------------------------------------------------

const VALUES: [DurationBase, string][] = [
  ['w', 'Whole note'],
  ['h', 'Half note'],
  ['q', 'Quarter note'],
  ['8', 'Eighth note'],
  ['16', 'Sixteenth note'],
  ['32', '32nd note'],
];

const ACCIDENTALS: [number, 'flat' | 'natural' | 'sharp', string][] = [
  [-1, 'flat', 'Flat'],
  [0, 'natural', 'Natural'],
  [1, 'sharp', 'Sharp'],
];

const notes: KeyCategory = {
  id: 'notes',
  name: 'Notes',
  title: 'Notes',
  guide: 'notes',
  dense: true,
  // Phones: previous and next sit beside the guide line, leaving the third row room for marks.
  nav: 'phone',
  groups: [
    {
      id: 'value',
      label: 'Value',
      phone: 8,
      desk: 4,
      keys: [
        ...VALUES.map(
          ([base, label]): KeyDef =>
            base === '32'
              ? {
                  // 64th notes: the row is full (eight cells on a phone), so the shortest key takes two
                  // values. Pressed on a 32nd it gives a 64th and shows it; pressed again, a 32nd.
                  id: 'value.32',
                  label: (c) => (c.shown.base === '32' ? '32nd note: press again for a 64th note' : c.shown.base === '64' ? '64th note: press again for a 32nd note' : '32nd note; press again for a 64th note'),
                  face: { glyph: (c) => NOTE_GLYPHS[c.shown.base === '64' ? '64' : '32'], cls: 'glyph-note' },
                  cmd: 'chooseBase',
                  args: (c) => [c.shown.base === '32' ? '64' : '32'],
                  hint: (c) => (c.shown.base === '32' ? 'value.64' : 'value.32'),
                  on: (c) => c.shown.base === '32' || c.shown.base === '64',
                }
              : {
                  id: `value.${base}`,
                  label,
                  face: { glyph: NOTE_GLYPHS[base], cls: base === 'w' ? 'glyph-note glyph-whole' : 'glyph-note' },
                  cmd: 'chooseBase',
                  args: [base],
                  hint: `value.${base}`,
                  on: (c) => c.shown.base === base,
                },
        ),
        { id: 'dot', label: 'Dotted', face: { glyph: GLYPHS.dot, cls: 'glyph-dot' }, cmd: 'toggleDot', hint: 'dot', on: (c) => c.shown.dots > 0 },
        { id: 'rest', label: 'Rest', face: { glyph: GLYPHS.rest, cls: 'glyph-rest' }, cmd: 'enterRest', hint: 'rest' },
      ],
    },
    {
      id: 'accidentals',
      label: 'Accidentals',
      phone: 3,
      desk: 3,
      keys: ACCIDENTALS.map(
        ([alter, name, label]): KeyDef => ({
          id: name,
          label,
          face: { glyph: GLYPHS[name], cls: 'glyph-acc' },
          className: alter === -1 ? 'key-flat' : undefined,
          cmd: 'accidental',
          args: [alter],
          hint: name,
          // Lit only when the accidental is written: not when the key signature already gives it.
          on: (c) => c.alter === alter && c.fromKey !== alter,
          disabled: needs.note,
        }),
      ),
    },
    {
      id: 'voice',
      label: 'Voice',
      phone: 1,
      desk: 1,
      keys: [
        {
          id: 'voice',
          label: (c) => `V${c.voice}, voice ${c.voice}: writing in voice ${c.voice}; press for voice ${nextVoice(c.voice)} on this staff`,
          caption: (c) => `V${c.voice}`,
          cmd: 'setVoice',
          args: (c) => [nextVoice(c.voice)],
          hint: (c) => `voice${nextVoice(c.voice)}`,
          className: (c) => `key-voice key-voice-${c.voice}`,
          on: (c) => !!c.loc && c.voice !== 1,
          disabled: needs.any,
        },
      ],
    },
    {
      id: 'join',
      label: 'Chord, tie, slur, triplet',
      phone: 4,
      desk: 4,
      keys: [
        { id: 'chord', label: 'Chord: add notes to the selected note', face: { icon: 'chord', size: 24 }, cmd: 'toggleChord', hintText: 'Shift', on: (c) => c.chord },
        { id: 'tie', label: 'Tie to next note', face: { icon: 'tie', size: 24 }, cmd: 'tie', hint: 'tie', on: (c) => !!c.note?.tie, disabled: needs.note },
        {
          id: 'slur',
          label: 'Slur to the next note; press again to stretch it',
          face: { icon: 'slur', size: 26 },
          cmd: 'slur',
          hint: 'slur',
          on: (c) => slurRole(c.score, c.selection) !== null,
          disabled: needs.noteOrRange,
        },
        {
          id: 'triplet',
          label: 'Triplet: 3 notes in the time of 2',
          face: { icon: 'triplet', size: 26 },
          cmd: 'tuplet',
          args: [3],
          hint: 'triplet',
          on: (c) => !!c.loc && tupletStack(c.loc.event).some((r) => r.actual === 3),
        },
      ],
    },
    {
      // Delete leads on phones, in the corner beside Write and away from the keys tapped most;
      // the desktop keypad keeps it at the end of the row (keypad.css).
      id: 'input',
      label: 'Write',
      phone: 3,
      desk: 4,
      keys: [
        { id: 'delete', label: 'Delete note', face: { icon: 'erase' }, cmd: 'deleteSelected', hint: 'delete', disabled: (c) => !c.loc && !c.range },
        { id: 'pencil', label: 'Write: tap the staff to place notes', face: { icon: 'pencil', size: 18 }, caption: 'Write', deskSpan: 2, cmd: 'togglePencil', hint: 'pencil', on: (c) => c.pencil },
        { id: 'piano', label: 'Piano keys', face: { icon: 'piano', size: 20 }, cmd: 'togglePiano', on: (c) => c.showPiano },
      ],
    },
    {
      // The articulations written most, beside the notes: no trip to Marks for a staccato line.
      id: 'quickMarks',
      label: 'Articulations',
      phone: 3,
      desk: 4,
      keys: (
        [
          ['staccato', 'Staccato'],
          ['tenuto', 'Tenuto'],
          ['accent', 'Accent'],
          ['marcato', 'Marcato'],
        ] as const
      ).map(
        ([mark, label]): KeyDef => ({
          ...articulationKey([mark, label]),
          id: `notes.${mark}`,
          ...(mark === 'marcato' ? { only: 'desk' as const } : {}),
        }),
      ),
    },
    {
      id: 'move',
      label: 'Move',
      phone: 2,
      desk: 4,
      keys: [
        { id: 'prev', label: 'Previous note', face: { icon: 'left' }, cmd: 'move', args: [-1], hint: 'prevNote', quiet: true, only: 'desk' },
        { id: 'next', label: 'Next note', face: { icon: 'right' }, cmd: 'move', args: [1], hint: 'nextNote', quiet: true, only: 'desk' },
        { id: 'down', label: 'Move note down', face: { icon: 'down' }, cmd: 'nudge', args: [-1], hint: 'stepDown', disabled: needs.noteOrRange },
        { id: 'up', label: 'Move note up', face: { icon: 'up' }, cmd: 'nudge', args: [1], hint: 'stepUp', disabled: needs.noteOrRange },
      ],
    },
  ],
};

// --- Marks: articulations, hairpins, dynamics ----------------------------------------------------

const ARTICULATIONS: [Articulation, string][] = [
  ['staccato', 'Staccato'],
  ['tenuto', 'Tenuto'],
  ['accent', 'Accent'],
  ['marcato', 'Marcato'],
  ['fermata', 'Fermata (pause)'],
];

/** Breath mark, then caesura, then none: with the fermata, the marks that stop the music. */
const breathOf = (c: KeyCtx) => c.marked?.artics?.find((a) => a === 'breath' || a === 'caesura');
const breathKey: KeyDef = {
  id: 'breath',
  label: (c) => (breathOf(c) === 'breath' ? 'Breath mark here: press for a caesura' : breathOf(c) === 'caesura' ? 'Caesura here: press to remove it' : 'Breath mark after the note; again for a caesura'),
  face: { glyph: (c) => ARTICULATION_GLYPHS[breathOf(c) ?? 'breath'], cls: 'glyph-breath' },
  cmd: 'breathMark',
  hint: 'breathMark',
  on: (c) => !!breathOf(c),
  disabled: needs.markOrRange,
};

/** One key per family: pressing it again on its own mark steps on (pp, ppp, pppp), then takes it off. */
const DYNAMICS: [Dynamic[], string][] = [
  [['pp', 'ppp', 'pppp'], 'Pianissimo; press again for ppp, pppp'],
  [['p'], 'Piano'],
  [['mp'], 'Mezzo-piano'],
  [['mf'], 'Mezzo-forte'],
  [['f'], 'Forte'],
  [['ff', 'fff', 'ffff'], 'Fortissimo; press again for fff, ffff'],
  [['sfz', 'sf', 'rfz'], 'Sforzato; press again for sf, rfz'],
  [['fp'], 'Forte-piano'],
];

/** The family member on the marked note, if any. */
const dynIn = (family: Dynamic[], c: KeyCtx): number => family.indexOf(c.marked?.dynamic as Dynamic);

const marks: KeyCategory = {
  id: 'marks',
  name: 'Marks',
  title: 'Articulations and dynamics',
  guide: 'marks',
  nav: true,
  groups: [
    { id: 'articulations', label: 'Articulations', phone: 6, desk: 3, keys: [...ARTICULATIONS.map(articulationKey), breathKey] },
    {
      id: 'hairpins',
      label: 'Hairpins',
      phone: 2,
      desk: 1,
      keys: (['cresc', 'dim'] as const).map(
        (kind): KeyDef => ({
          id: kind,
          label: `${kind === 'cresc' ? 'Crescendo' : 'Diminuendo'} hairpin to the next note; press again to stretch it`,
          face: { icon: kind, size: 26 },
          cmd: 'hairpin',
          args: [kind],
          hint: kind,
          on: (c) => hairpinAt(c.score, c.markSel) === kind,
          disabled: needs.markOrRange,
        }),
      ),
    },
    {
      id: 'dynamics',
      label: 'Dynamics',
      phone: 8,
      desk: 4,
      keys: DYNAMICS.map(
        ([family, label]): KeyDef => ({
          id: `dyn.${family[0]}`,
          label,
          face: { glyph: (c) => DYNAMIC_GLYPHS[family[Math.max(0, dynIn(family, c))]], cls: 'glyph-dyn' },
          cmd: 'dynamic',
          // The next one of the family; the last again takes it off.
          args: (c) => [family[Math.min(family.length - 1, dynIn(family, c) + 1)]],
          on: (c) => dynIn(family, c) >= 0,
          disabled: needs.markOrRange,
        }),
      ),
    },
  ],
};

// --- Lines: slurs, ties, glissandos, grace notes, tuplets ----------------------------------------

const TUPLETS: [number, string][] = [
  [2, 'Duplet: 2 in the time of 3'],
  [3, 'Triplet: 3 notes in the time of 2'],
  [4, 'Quadruplet: 4 in the time of 3'],
  [5, 'Quintuplet: 5 in the time of 4'],
  [6, 'Sextuplet: 6 in the time of 4'],
  [7, 'Septuplet: 7 in the time of 4'],
  [9, 'Nonuplet: 9 in the time of 8'],
];

const lines: KeyCategory = {
  id: 'lines',
  name: 'Lines',
  title: 'Lines, grace notes and tuplets',
  guide: 'more',
  nav: true,
  groups: [
    {
      id: 'lines',
      label: 'Lines',
      phone: 4,
      desk: 4,
      keys: [
        {
          id: 'lines.slur',
          label: 'Slur to the next note; press again to stretch it',
          face: { icon: 'slur', size: 26 },
          cmd: 'slur',
          hint: 'slur',
          on: (c) => slurRole(c.score, c.selection) !== null,
          disabled: needs.noteOrRange,
        },
        { id: 'lines.tie', label: 'Tie to next note', face: { icon: 'tie', size: 24 }, cmd: 'tie', hint: 'tie', on: (c) => !!c.note?.tie, disabled: needs.note },
        {
          id: 'gliss',
          label: 'Glissando: a straight line to the next note',
          face: { icon: 'gliss', size: 24 },
          cmd: 'gliss',
          args: ['straight'],
          hint: 'gliss',
          on: (c) => glissAt(c.score, c.markSel) === 'straight',
          disabled: needs.mark,
        },
        {
          id: 'glissWavy',
          label: 'Wavy glissando (portamento) to the next note',
          face: { icon: 'glissWavy', size: 24 },
          cmd: 'gliss',
          args: ['wavy'],
          hint: 'glissWavy',
          on: (c) => glissAt(c.score, c.markSel) === 'wavy',
          disabled: needs.mark,
        },
      ],
    },
    {
      id: 'grace',
      label: 'Grace notes',
      // Guitar and rhythm section: one cell per key, to leave room for the Slashes group beside it.
      phone: 2,
      desk: 2,
      keys: [
        {
          id: 'grace',
          label: 'Grace note before the note; press again for another',
          face: { glyph: GRACE_GLYPHS.acciaccatura, cls: 'glyph-grace' },
          className: 'key-grace',
          cmd: 'addGrace',
          args: [true],
          hint: 'grace',
          on: (c) => !!c.grace?.slash,
          disabled: needs.mark,
        },
        {
          id: 'appoggiatura',
          label: 'Appoggiatura: a grace note without a slash',
          face: { glyph: GRACE_GLYPHS.appoggiatura, cls: 'glyph-grace' },
          className: 'key-grace',
          cmd: 'addGrace',
          args: [false],
          hint: 'appoggiatura',
          on: (c) => !!c.grace && !c.grace.slash,
          disabled: needs.mark,
        },
      ],
    },
    // --- Guitar and rhythm section: slash notation ---
    {
      id: 'slashes',
      label: 'Slashes',
      phone: 2,
      desk: 2,
      keys: (['beat', 'rhythm'] as const).map(
        (kind): KeyDef => ({
          id: `slashes.${kind}`,
          label: kind === 'beat' ? 'Beat slashes: show the bar or passage as one slash a beat' : 'Rhythm slashes: show the bar or passage as its rhythm with slash heads',
          face: { icon: `${kind}Slashes`, size: 24 },
          cmd: 'slashes',
          args: [kind],
          hint: `${kind}Slashes`,
          on: (c) => !!c.loc && c.score.parts[c.loc.partIdx]?.measures[c.loc.measureIdx]?.slash === kind,
          disabled: needs.anyOrRange,
        }),
      ),
    },
    {
      id: 'tuplets',
      label: 'Tuplets',
      phone: 7,
      desk: 4,
      keys: TUPLETS.map(
        ([n, label]): KeyDef => ({
          id: `tuplet.${n}`,
          label,
          face: { tuplet: n },
          cmd: 'tuplet',
          args: [n],
          // Only the triplet's short key fits beside its number.
          hint: n === 3 ? 'triplet' : undefined,
          on: (c) => !!c.loc && tupletStack(c.loc.event).some((r) => r.actual === n),
        }),
      ),
    },
    {
      id: 'pedal',
      label: 'Pedal',
      phone: 1,
      desk: 4,
      keys: [
        {
          id: 'pedal',
          label: 'Sustain pedal: Ped., then *, then a change, then none; on a passage, pedal over it',
          face: { glyph: PEDAL_GLYPHS.down, cls: 'glyph-pedal' },
          cmd: 'pedal',
          hint: 'pedal',
          on: (c) => !!(c.marked ?? c.loc?.event)?.pedal,
          disabled: needs.anyOrRange,
        },
      ],
    },
  ],
};

// --- Text ----------------------------------------------------------------------------------------

const text: KeyCategory = {
  id: 'text',
  name: 'Text',
  title: 'Lyrics, chord symbols and text',
  guide: 'more',
  nav: true,
  groups: [
    {
      id: 'words',
      label: 'Lyrics and chord symbols',
      phone: 4,
      desk: 4,
      keys: [
        {
          id: 'lyrics',
          label: 'Lyrics: type words under the notes',
          face: { sample: 'la-la', cls: 'key-sample-lyric' },
          caption: 'Lyrics',
          span: 2,
          className: 'key-labelled',
          cmd: 'startText',
          args: ['lyric'],
          hint: 'lyrics',
          on: (c) => c.text === 'lyric',
          disabled: (c) => !textTarget(c.score, c.selection, 'lyric'),
          quiet: true,
        },
        {
          id: 'chordSymbol',
          label: 'Chords: chord symbols such as C, Am7, G7 above the staff',
          face: { sample: 'C', sup: '7', cls: 'key-sample-chord' },
          caption: 'Chords',
          span: 2,
          className: 'key-labelled',
          cmd: 'startText',
          args: ['chord'],
          hint: 'chordSymbol',
          on: (c) => c.text === 'chord',
          disabled: needs.any,
          quiet: true,
        },
      ],
    },
    // Fingering is here, not in Strings, so every score has it (piano fingering above all). One cell
    // a key, so it fits beside the rehearsal mark and the theory tools (figured bass and Roman
    // numerals), as in the Text menu. The rehearsal mark sits between the two stacked-number faces.
    {
      id: 'theory',
      label: 'Fingering, rehearsal, theory',
      phone: 4,
      desk: 4,
      keys: [
        {
          id: 'fingering',
          label: 'Fingering: 0 to 4 above the note',
          face: { sample: '13', cls: 'key-sample-finger', stack: true },
          cmd: 'startText',
          args: ['finger'],
          hint: 'fingering',
          on: (c) => c.text === 'finger',
          disabled: (c) => !textTarget(c.score, c.selection, 'finger'),
          quiet: true,
        },
        {
          id: 'rehearsalMark',
          label: 'Rehearsal mark: the next letter over this bar',
          face: { sample: 'A', cls: 'key-sample-reh' },
          cmd: 'rehearsalMark',
          hint: 'rehearsalMark',
          on: (c) => !!c.loc && c.score.bars[c.loc.measureIdx]?.rehearsal !== undefined,
          disabled: needs.anyOrRange,
        },
        {
          id: 'figuredBass',
          label: 'Figured bass: 6/4, 7, 4-3 under the bass note',
          face: { sample: '64', cls: 'key-sample-figured', stack: true },
          cmd: 'startText',
          args: ['figured'],
          hint: 'figuredBass',
          on: (c) => c.text === 'figured',
          disabled: (c) => !textTarget(c.score, c.selection, 'figured'),
          quiet: true,
        },
        {
          id: 'romanNumeral',
          label: 'Roman numeral: V7, ii6 under the staff (Suggest names the chord)',
          face: { sample: 'V', sup: '7', cls: 'key-sample-roman' },
          cmd: 'startText',
          args: ['roman'],
          hint: 'romanNumeral',
          on: (c) => c.text === 'roman',
          disabled: needs.any,
          quiet: true,
        },
      ],
    },
    {
      id: 'staffText',
      label: 'Tempo and expression',
      phone: 8,
      desk: 4,
      keys: [
        {
          id: 'tempoText',
          label: 'Tempo text: Allegro, rit., a tempo above the staff',
          face: { sample: 'rit.', cls: 'key-sample-tempo' },
          caption: 'Tempo',
          span: 2,
          className: 'key-labelled',
          cmd: 'startText',
          args: ['tempo'],
          hint: 'tempoText',
          on: (c) => c.text === 'tempo',
          disabled: needs.any,
          quiet: true,
        },
        {
          id: 'expressionText',
          label: 'Expr.: expression text such as dolce, espressivo below the staff',
          face: { sample: 'dolce', cls: 'key-sample-expr' },
          caption: 'Expr.',
          span: 2,
          className: 'key-labelled',
          cmd: 'startText',
          args: ['expr'],
          hint: 'expressionText',
          on: (c) => c.text === 'expr',
          disabled: needs.any,
          quiet: true,
        },
        // Text leftovers: free text at the note's moment, dragged into place afterwards.
        {
          id: 'staffText',
          label: 'Staff text: words above or below the staff at this note (sul pont., solo); drag to move',
          face: { sample: 'Text', cls: 'key-sample-text' },
          caption: 'Staff',
          span: 2,
          className: 'key-labelled',
          cmd: 'startFreeText',
          args: ['above'],
          hint: 'staffText',
          disabled: needs.any,
          quiet: true,
        },
        {
          id: 'systemText',
          label: 'System text: words over the whole system (Slowly, with feeling)',
          face: { sample: 'Text', cls: 'key-sample-system' },
          caption: 'System',
          span: 2,
          className: 'key-labelled',
          cmd: 'startFreeText',
          args: ['system'],
          hint: 'systemText',
          disabled: needs.any,
          quiet: true,
        },
      ],
    },
  ],
};

// --- Guitar techniques (shown in Strings when the selected staff is a guitar or bass guitar) ---------

/** Whether the staff the keys act on is fretted. */
export function frettedStaff(c: Pick<KeyCtx, 'score' | 'selection' | 'range'>): boolean {
  const id = c.selection?.partId ?? c.range?.partIds[0];
  const part = id ? c.score?.parts.find((p) => p.id === id) : undefined;
  return !!part && isFretted(part.instrument);
}

/** The groups of a category to show for this selection (guitar keys on a fretted staff). */
export function groupsFor(cat: KeyCategory, c: Pick<KeyCtx, 'score' | 'selection' | 'range'>): KeyGroup[] {
  const kind = frettedStaff(c) ? 'fretted' : 'other';
  return cat.groups.filter((g) => !g.staff || g.staff === kind);
}

const gtrOf = (c: KeyCtx) => c.marked?.gtr;
const SLIDE_FACES: Record<string, string> = { below: '╱•', above: '╲•', down: '•╲', up: '•╱' };

const guitarKey = (key: GuitarKey, label: Dyn<string>, face: Face, hint?: string, extra: Partial<KeyDef> = {}): KeyDef => ({
  id: `gtr.${key}`,
  label,
  face,
  cmd: 'guitarTech',
  args: [key],
  ...(hint ? { hint } : {}),
  on: (c) => hasTech(c.marked, key),
  disabled: needs.markOrRange,
  ...extra,
});

const GUITAR_GROUPS: KeyGroup[] = [
  {
    id: 'guitar',
    label: 'Guitar',
    phone: 8,
    desk: 4,
    staff: 'fretted',
    keys: [
      guitarKey(
        'bend',
        (c) => (gtrOf(c)?.bend ? `Bend (now ${BEND_LABELS[gtrOf(c)!.bend!.semis]}): press for more, then none` : 'Bend: ½, then full, 1½, 2, then none'),
        { sample: (c) => `↗${BEND_LABELS[gtrOf(c)?.bend?.semis ?? 2]}`, cls: 'key-sample-gtr' },
        'gtrBend',
      ),
      guitarKey(
        'release',
        'Bend and release, then pre-bend, then pre-bend and release',
        { sample: (c) => (gtrOf(c)?.bend?.pre ? (gtrOf(c)?.bend?.release ? 'PBR' : 'PB') : 'BR'), cls: 'key-sample-gtr' },
        'gtrRelease',
      ),
      guitarKey(
        'slide',
        (c) => (gtrOf(c)?.slide === 'shift' ? 'Shift slide to the next note: press for a legato slide' : gtrOf(c)?.slide === 'legato' ? 'Legato slide: press to remove it' : 'Slide to the next note; again for a legato slide'),
        { sample: (c) => (gtrOf(c)?.slide === 'legato' ? 'sl.⌒' : 'sl.'), cls: 'key-sample-gtr' },
        'gtrSlide',
      ),
      guitarKey(
        'slideInOut',
        'Slide in from below, then from above, slide out down, then up',
        { sample: (c) => SLIDE_FACES[gtrOf(c)?.slideIn ?? gtrOf(c)?.slideOut ?? 'below'], cls: 'key-sample-gtr' },
        'gtrSlideInOut',
      ),
      guitarKey('hopo', 'Hammer-on or pull-off to the next note (H or P over a slur)', { sample: 'H/P', cls: 'key-sample-gtr' }, 'gtrHopo'),
      guitarKey('tap', 'Tapping: T over the note', { sample: 'T', cls: 'key-sample-gtr' }),
      guitarKey(
        'vibrato',
        (c) => (gtrOf(c)?.vibrato === 'normal' ? 'Vibrato: press for wide vibrato' : gtrOf(c)?.vibrato === 'wide' ? 'Wide vibrato: press to remove it' : 'Vibrato over the note; again for wide vibrato'),
        { glyph: (c) => (gtrOf(c)?.vibrato === 'wide' ? '\uEAB3\uEAB3' : '\uEAB2\uEAB2\uEAB2'), cls: 'glyph-vib' },
        'gtrVibrato',
      ),
      guitarKey(
        'harmonic',
        (c) => (gtrOf(c)?.artificial ? 'Artificial harmonic: press to remove it' : c.marked?.harmonic ? 'Natural harmonic: press for an artificial one' : 'Natural harmonic (<12> in the tab); again for an artificial one'),
        { sample: (c) => (gtrOf(c)?.artificial ? 'A.H.' : '<12>'), cls: 'key-sample-gtr' },
      ),
    ],
  },
  {
    id: 'guitarNotes',
    label: 'Mute and ring',
    phone: 4,
    desk: 4,
    staff: 'fretted',
    keys: [
      guitarKey('pm', 'Palm mute: P.M. over the note (over the passage when one is selected)', { sample: 'P.M.', cls: 'key-sample-gtr' }, 'gtrPalmMute'),
      guitarKey('ring', 'Let ring over the note (over the passage when one is selected)', { sample: 'ring', cls: 'key-sample-gtr' }, 'gtrLetRing'),
      guitarKey('dead', 'Dead note: x on the staff and in the tab, played as a click', { glyph: '\uE0A9', cls: 'glyph-head glyph-head-x' }),
      guitarKey('ghost', 'Ghost note: in brackets, played softly', { sample: '(5)', cls: 'key-sample-gtr' }),
    ],
  },
  {
    id: 'guitarFrets',
    label: 'Fingers and frets',
    phone: 4,
    desk: 4,
    staff: 'fretted',
    keys: [
      {
        id: 'gtr.finger',
        label: 'Fingering: 0 to 4 above the note',
        face: { sample: '13', cls: 'key-sample-finger', stack: true },
        cmd: 'startText',
        args: ['finger'],
        hint: 'fingering',
        on: (c) => c.text === 'finger',
        disabled: (c) => !textTarget(c.score, c.selection, 'finger'),
        quiet: true,
      },
      {
        id: 'gtr.string',
        label: (c) => `String number, circled: press again for the next string${c.marked?.stringNo ? ` (now ${c.marked.stringNo})` : ''}`,
        face: { sample: (c) => circled(c.marked?.stringNo ?? 2), cls: 'key-sample-string' },
        cmd: 'stringNumber',
        on: (c) => !!c.marked?.stringNo,
        disabled: needs.mark,
      },
      guitarKey('position', 'Frets: play the note or chord at the next place on the neck (each note picks its string)', { sample: '5fr', cls: 'key-sample-gtr' }, undefined, {
        disabled: needs.markOrRange,
      }),
      {
        id: 'gtr.tremolo',
        label: (c) => `Tremolo picking: press for one, two or three slashes${c.marked?.tremolo ? ` (now ${c.marked.tremolo})` : ''}`,
        face: { glyph: (c) => ['\uE220', '\uE221', '\uE222'][(c.marked?.tremolo ?? 3) - 1], cls: 'glyph-trem' },
        cmd: 'tremolo',
        on: (c) => !!c.marked?.tremolo,
        disabled: needs.markOrRange,
      },
    ],
  },
];

// --- Strings -------------------------------------------------------------------------------------

const strings: KeyCategory = {
  id: 'strings',
  name: 'Strings',
  title: 'Strings: bowing, pizz., harmonics, tremolo, fingering; guitar techniques on a guitar staff',
  guide: 'more',
  nav: true,
  // Bowed strings and harp (the strings family), guitars and other fretted instruments. Not keyboards:
  // fingering is in Text, which every score shows.
  shows: (score) => score.parts.some((p) => ['strings', 'guitars'].includes(instrumentById(p.instrument).family) || isFretted(p.instrument)),
  groups: [
    {
      id: 'bowing',
      staff: 'other',
      label: 'Bowing',
      phone: 4,
      desk: 4,
      keys: (
        [
          ['upbow', 'Up-bow'],
          ['downbow', 'Down-bow'],
        ] as const
      ).map(
        ([mark, label]): KeyDef => ({
          ...articulationKey([mark, label]),
          caption: label,
          span: 2,
          className: 'key-labelled',
        }),
      ),
    },
    {
      id: 'technique',
      staff: 'other',
      label: 'Pizz. and harmonics',
      phone: 4,
      desk: 4,
      keys: [
        {
          id: 'pizz',
          label: (c) =>
            pizzOf(c) === 'pizz' ? 'Pizz. here: press for arco (bowed again)' : pizzOf(c) === 'arco' ? 'Arco here: press to remove it' : 'Pizz.: plucked from here; press again for arco',
          face: { sample: (c) => (pizzOf(c) === 'arco' ? 'arco' : 'pizz.'), cls: 'key-sample-pizz' },
          span: 2,
          className: 'key-labelled',
          cmd: 'pizzArco',
          on: (c) => !!pizzOf(c),
          disabled: needs.anyOrRange,
        },
        {
          id: 'harmonic',
          label: 'Natural harmonic: a small circle over the note',
          face: { glyph: '\uE614', cls: 'glyph-harm' },
          caption: 'Harmonic',
          span: 2,
          className: 'key-labelled',
          cmd: 'harmonic',
          on: (c) => !!c.marked?.harmonic,
          disabled: needs.markOrRange,
        },
      ],
    },
    {
      id: 'tremolo',
      staff: 'other',
      label: 'Tremolo',
      phone: 4,
      desk: 4,
      keys: [
        {
          id: 'tremolo',
          label: (c) => `Tremolo: press for one, two or three slashes${c.marked?.tremolo ? ` (now ${c.marked.tremolo})` : ''}`,
          face: { glyph: (c) => ['\uE220', '\uE221', '\uE222'][(c.marked?.tremolo ?? 3) - 1], cls: 'glyph-trem' },
          caption: 'Tremolo',
          span: 2,
          className: 'key-labelled',
          cmd: 'tremolo',
          on: (c) => !!c.marked?.tremolo,
          disabled: needs.markOrRange,
        },
        // Text leftovers: two-note (fingered) tremolo between this note and the next.
        {
          id: 'twoNoteTremolo',
          label: (c) =>
            c.marked?.tremolo2
              ? `2-note tremolo (now ${c.marked.tremolo2} beam${c.marked.tremolo2 > 1 ? 's' : ''}): press for more beams, then off`
              : '2-note tremolo: this note alternates with the next one (enter both at half the value)',
          face: { glyph: '\uE1D3\uE222\uE1D3', cls: 'glyph-trem2' },
          caption: '2-note',
          span: 2,
          className: 'key-labelled',
          cmd: 'twoNoteTremolo',
          hint: 'twoNoteTremolo',
          on: (c) => !!(c.marked ?? c.note) && isTremoloPair(c.marked ?? c.note ?? undefined),
          disabled: needs.mark,
        },
      ],
    },
    {
      id: 'fingering',
      staff: 'other',
      label: 'Fingering and strings',
      phone: 4,
      desk: 4,
      keys: [
        // The same as Text's fingering key, beside the string numbers where string players look.
        {
          id: 'strings.fingering',
          label: 'Finger: fingering 0 to 4 above the note',
          face: { sample: '13', cls: 'key-sample-finger', stack: true },
          caption: 'Finger',
          span: 2,
          className: 'key-labelled',
          cmd: 'startText',
          args: ['finger'],
          hint: 'fingering',
          on: (c) => c.text === 'finger',
          disabled: (c) => !textTarget(c.score, c.selection, 'finger'),
          quiet: true,
        },
        {
          id: 'stringNumber',
          label: (c) => `String number, circled: press again for the next string${c.marked?.stringNo ? ` (now ${c.marked.stringNo})` : ''}`,
          face: { sample: (c) => circled(c.marked?.stringNo ?? 2), cls: 'key-sample-string' },
          caption: 'String',
          span: 2,
          className: 'key-labelled',
          cmd: 'stringNumber',
          on: (c) => !!c.marked?.stringNo,
          disabled: needs.mark,
        },
      ],
    },
    // Guitar techniques: on a guitar or bass guitar staff these take the place of the groups above.
    ...GUITAR_GROUPS,
  ],
};

// --- Ornaments: ornaments, trills, arpeggios, octave lines, jazz marks ----------------------------------
// Marks and Lines already fill their two phone rows, so these have a category of their own.

const ORNAMENTS: [Articulation, string, string][] = [
  ['mordent', 'Mordent: the note, the note below, the note', 'mordent'],
  ['invmordent', 'Inverted mordent: the note, the note above, the note', 'invMordent'],
  ['turn', 'Turn: the note above, the note, the note below, the note', 'turn'],
  ['invturn', 'Inverted turn: the note below, the note, the note above, the note', 'invTurn'],
];

const JAZZ_KEYS: [Articulation, string][] = [
  ['fall', 'Fall: the pitch drops away at the end of the note'],
  ['doit', 'Doit: the pitch rises at the end of the note'],
  ['scoop', 'Scoop: slide up into the note'],
  ['plop', 'Plop: fall into the note from above'],
];

const TRILL_ACCIDENTALS: Record<number, string> = { [-1]: GLYPHS.flat, 0: GLYPHS.natural, 1: GLYPHS.sharp };
const ARPEGGIO_FACES = { plain: LINE_GLYPHS.arpeggio, up: LINE_GLYPHS.arpeggioUp, down: LINE_GLYPHS.arpeggioDown } as const;

const ornamentKeys: KeyCategory = {
  id: 'ornaments',
  name: 'Ornament',
  title: 'Ornaments, trills, arpeggios, octave lines and jazz marks',
  guide: 'marks',
  nav: true,
  groups: [
    {
      id: 'ornaments',
      label: 'Ornaments',
      phone: 4,
      desk: 4,
      keys: ORNAMENTS.map(
        ([mark, label, hint]): KeyDef => ({
          id: `orn.${mark}`,
          label,
          face: { glyph: ARTICULATION_GLYPHS[mark], cls: 'glyph-orn' },
          cmd: 'ornament',
          args: [mark],
          hint,
          on: (c) => !!c.marked?.artics?.includes(mark),
          disabled: needs.markOrRange,
        }),
      ),
    },
    {
      // Every trill key in one place: the tr, the tr with its wavy line, and the accidental over it.
      id: 'trills',
      label: 'Trills and arpeggio',
      phone: 4,
      desk: 4,
      keys: [
        articulationKey(['trill', 'Trill']),
        {
          id: 'trillLine',
          label: 'Trill line: tr with a wavy line over the note (over the passage when one is selected); again to remove it',
          face: { glyph: `${ARTICULATION_GLYPHS.trill}${LINE_GLYPHS.wiggle}${LINE_GLYPHS.wiggle}`, cls: 'glyph-trill-line' },
          cmd: 'trillLine',
          hint: 'trillLine',
          on: (c) => trillLineAt(c.score, c.markSel),
          disabled: needs.markOrRange,
        },
        {
          id: 'trillAccidental',
          label: 'Trill accidental: sharp, then flat, natural and none over the tr',
          face: { glyph: (c) => `${ARTICULATION_GLYPHS.trill}${TRILL_ACCIDENTALS[c.marked?.trillAlter ?? 1]}`, cls: 'glyph-trill-acc' },
          cmd: 'trillAccidental',
          on: (c) => c.marked?.trillAlter !== undefined,
          disabled: needs.mark,
        },
        {
          id: 'arpeggio',
          label: (c) =>
            c.marked?.arpeggio
              ? `Arpeggio (${c.marked.arpeggio === 'plain' ? 'plain' : `arrow ${c.marked.arpeggio}`}): press for the next kind, then none`
              : 'Arpeggio: roll the chord; again for an arrow up, then down, then none',
          face: { glyph: (c) => ARPEGGIO_FACES[c.marked?.arpeggio ?? 'plain'], cls: 'glyph-arp' },
          cmd: 'arpeggio',
          hint: 'arpeggio',
          on: (c) => !!c.marked?.arpeggio,
          disabled: needs.markOrRange,
        },
      ],
    },
    {
      id: 'octaveLines',
      label: 'Octave lines',
      phone: 4,
      desk: 4,
      keys: OCTAVE_LINES.map(
        (kind): KeyDef => ({
          id: `octave.${kind}`,
          label: `${OCTAVE_NAMES[kind]}, from the note to the next (or over the passage); again to remove it`,
          face: { glyph: LINE_GLYPHS[kind], cls: 'glyph-octave' },
          cmd: 'octaveLine',
          args: [kind],
          hint: `octave${kind}`,
          on: (c) => octaveLineAt(c.score, c.selection) === kind,
          // Not on a drum staff.
          disabled: (c) => needs.anyOrRange(c) || !takesOctaveLines(c.score.parts.find((p) => p.id === (c.selection?.partId ?? c.range?.partIds[0])) ?? { instrument: '' }),
        }),
      ),
    },
    {
      id: 'jazz',
      label: 'Jazz',
      phone: 4,
      desk: 4,
      keys: JAZZ_KEYS.map(
        ([mark, label], i): KeyDef => ({
          id: `jazz.${mark}`,
          label,
          face: { glyph: ARTICULATION_GLYPHS[mark], cls: 'glyph-jazz' },
          cmd: 'ornament',
          args: [mark],
          hint: i === 0 ? 'jazzMark' : undefined,
          on: (c) => !!c.marked?.artics?.includes(mark),
          disabled: needs.markOrRange,
        }),
      ),
    },
  ],
};

// --- Percussion: noteheads and drum sounds ---------------------------------------------------------

/** The drum map of the selected staff, if it is a percussion staff. */
const kitAt = (c: KeyCtx) => drumKit(c.score?.parts.find((p) => p.id === (c.selection?.partId ?? c.range?.partIds[0]))?.instrument);

/** Bravura noteheads for the notehead keys. */
const HEAD_GLYPHS: Record<NoteHead | 'normal', string> = {
  normal: '\uE0A4',
  x: '\uE0A9',
  'circle-x': '\uE0B3',
  diamond: '\uE0DB',
  slash: '\uE101',
  triangle: '\uE0BE',
};

const noteheadKey = (head: NoteHead | null, label: string): KeyDef => ({
  id: `head.${head ?? 'normal'}`,
  label,
  face: { glyph: HEAD_GLYPHS[head ?? 'normal'], cls: `glyph-head glyph-head-${head ?? 'normal'}` },
  cmd: 'notehead',
  args: [head],
  on: (c) => !!c.note && hasHead(c.note, head) && (head !== null || !!kitAt(c)),
  disabled: needs.noteOrRange,
});

/** Keypad keys for the first eight sounds of the drum map (the same as Shift + 1 … 8). */
const DRUM_SLOTS = [0, 1, 2, 3, 4, 5, 6, 7];

const percussion: KeyCategory = {
  id: 'drums',
  name: 'Drums',
  title: 'Percussion: drum sounds and noteheads',
  guide: 'more',
  nav: true,
  shows: (score) => score.parts.some((p) => !!drumKit(p.instrument)),
  groups: [
    {
      id: 'noteheads',
      label: 'Noteheads',
      phone: 6,
      desk: 3,
      keys: [
        noteheadKey(null, 'Normal noteheads'),
        ...NOTEHEADS.map(({ id, label }) => noteheadKey(id, `${label} notehead${id === 'x' ? ': cymbals and hi-hat, or a dead note' : id === 'circle-x' ? ': open hi-hat' : ''}`)),
      ],
    },
    {
      id: 'groove',
      label: 'Grooves',
      phone: 2,
      desk: 3,
      keys: [
        { id: 'groove', label: 'Drum groove: fill bars with a beat', face: { icon: 'drum' }, caption: 'Groove', span: 2, className: 'key-labelled', cmd: 'openGrooves', quiet: true },
        guitarKey('ghost', 'Ghost note: in brackets, played softly', { sample: '(x)', cls: 'key-sample-gtr' }, undefined, { id: 'drum.ghost', only: 'desk' }),
      ],
    },
    {
      id: 'drumSounds',
      label: 'Drum sounds',
      phone: 8,
      desk: 4,
      keys: DRUM_SLOTS.map(
        (i): KeyDef => ({
          id: `drum.${i + 1}`,
          label: (c) => {
            const sound = kitAt(c)?.sounds[i];
            return sound ? `${sound.short}: ${sound.name}, written at the cursor` : `Drum sound ${i + 1}: select a percussion staff first`;
          },
          face: { sample: (c) => kitAt(c)?.sounds[i]?.short ?? String(i + 1), cls: 'key-sample-drum' },
          cmd: 'drumSound',
          args: [i],
          hint: `drumSound.${i + 1}`,
          on: (c) => {
            const kit = kitAt(c);
            const sound = kit?.sounds[i];
            return !!sound && !!c.note && c.note.pitches.some((p) => drumSoundFor(kit, p, headOf(p, c.note ?? undefined)) === sound);
          },
          disabled: (c) => !c.loc || !kitAt(c)?.sounds[i],
        }),
      ),
    },
  ],
};

// --- Quarter-tones -------------------------------------------------------------------------------
// A category of its own, so the everyday sharps and flats on Notes keep their room. It shows once the
// score has a quarter-tone, or when turned on (Notes > Accidental > Quarter-tone keys).

/** The accidentals in order of pitch, with the everyday ones among them: no trip back to Notes. */
const QUARTER_KEYS: [number, string, string][] = [
  [-1.5, 'quarter.flatHalf', 'Flat and a half: three quarter-tones down'],
  [-1, 'quarter.flat', 'Flat'],
  [-0.5, 'quarter.halfFlat', 'Half flat: a quarter-tone down'],
  [0, 'quarter.natural', 'Natural'],
  [0.5, 'quarter.halfSharp', 'Half sharp: a quarter-tone up'],
  [1, 'quarter.sharp', 'Sharp'],
  [1.5, 'quarter.sharpHalf', 'Sharp and a half: three quarter-tones up'],
];

const quarterTones: KeyCategory = {
  id: 'quarter',
  name: '¼ tones',
  title: 'Quarter-tones: half sharps and flats',
  guide: 'notes',
  nav: true,
  shows: (score, quarterKeys) => quarterKeys || hasQuarterTones(score),
  groups: [
    {
      id: 'quarterAccidentals',
      label: 'Accidentals',
      phone: 8,
      desk: 4,
      keys: QUARTER_KEYS.map(
        ([alter, id, label]): KeyDef => ({
          id,
          label,
          face: { glyph: QUARTER_GLYPHS[String(alter)] ?? GLYPHS[alter < 0 ? 'flat' : alter > 0 ? 'sharp' : 'natural'], cls: 'glyph-acc' },
          className: alter < 0 ? 'key-flat' : undefined,
          cmd: 'accidental',
          args: [alter],
          hint: alter === -1 ? 'flat' : alter === 0 ? 'natural' : alter === 1 ? 'sharp' : undefined,
          on: (c) => c.alter === alter && c.fromKey !== alter,
          disabled: needs.note,
        }),
      ),
    },
    {
      id: 'quarterMove',
      label: 'Move by a quarter-tone',
      phone: 8,
      desk: 4,
      keys: ([-1, 1] as const).map(
        (dir): KeyDef => ({
          id: dir < 0 ? 'quarter.down' : 'quarter.up',
          label: `${dir < 0 ? 'Down' : 'Up'} a quarter-tone`,
          face: { icon: dir < 0 ? 'down' : 'up' },
          caption: dir < 0 ? 'Down' : 'Up',
          span: 2,
          className: 'key-labelled',
          cmd: 'quarterTone',
          args: [dir],
          hint: dir < 0 ? 'quarterDown' : 'quarterUp',
          disabled: needs.noteOrRange,
        }),
      ),
    },
  ],
};

export const KEYPAD: KeyCategory[] = [notes, marks, lines, text, ornamentKeys, strings, percussion, quarterTones];

/** The categories this score shows: Strings and Drums only when it has a part that uses them, ¼ tones when it has any (or `quarterKeys` asks). */
export function categoriesFor(score: Score, quarterKeys = false): KeyCategory[] {
  return KEYPAD.filter((c) => !c.shows || c.shows(score, quarterKeys));
}

/** Every key, with its category and group: for tests and lookups. */
export function allKeys(): { category: KeyCategory; group: KeyGroup; key: KeyDef }[] {
  return KEYPAD.flatMap((category) => category.groups.flatMap((group) => group.keys.map((key) => ({ category, group, key }))));
}

/** Read a value that may depend on the context. */
export function resolve<T>(v: Dyn<T>, c: KeyCtx): T;
export function resolve<T>(v: Dyn<T> | undefined, c: KeyCtx): T | undefined;
export function resolve<T>(v: Dyn<T> | undefined, c: KeyCtx): T | undefined {
  return typeof v === 'function' ? (v as Fn<T>)(c) : v;
}

/** Run a key's command. */
export function runKey(key: KeyDef, c: KeyCtx): void {
  const args = resolve(key.args, c) ?? [];
  (Commands[key.cmd] as (...a: unknown[]) => unknown)(...args);
}

/** Phone and desktop columns a key takes. */
export function keyCells(key: KeyDef, layout: 'phone' | 'desk' = 'phone'): number {
  if (key.only && key.only !== layout) return 0;
  return (layout === 'desk' ? key.deskSpan : undefined) ?? key.span ?? 1;
}
