/** Core score data model. Everything here is plain JSON so a score can be saved as-is. */
import type { ViewLayout } from './layouts';
import type { ScoreMix } from './mix';
import type { PencilMark } from './pencil';
import type { ChordPlay } from './chordplay';

export type Step = 'C' | 'D' | 'E' | 'F' | 'G' | 'A' | 'B';
export type DurationBase = 'w' | 'h' | 'q' | '8' | '16' | '32' | '64';
export type Dots = 0 | 1 | 2;
/** treble8vb: the treble clef with a small 8 under it (tenor voice), read an octave lower. */
export type Clef = 'treble' | 'treble8vb' | 'bass' | 'alto' | 'tenor' | 'percussion';

export interface Pitch {
  step: Step;
  /**
   * Semitone alteration: -2 (double flat) to 2 (double sharp), in halves for quarter-tones (0.5 is a
   * half sharp, -1.5 a flat and a half). Stored absolutely, not relative to the key. So a pitch's MIDI
   * number can end in .5: see quarterTones.ts before indexing or matching by it.
   */
  alter: number;
  /** Scientific octave: middle C is C4. */
  octave: number;
  /** Percussion: this note's notehead (normal when left out). See percussion.ts. */
  head?: NoteHead;
  // --- Courtesy accidentals ---
  /**
   * Print this note's accidental even where the key and the bar would leave it out ('show'), or in
   * brackets ('bracketed'). Display only; left out, the bar rules decide. See accidentals.ts.
   */
  courtesy?: Courtesy;
}

/** How a note's accidental is forced to show: plainly (a cautionary accidental) or in brackets. */
export type Courtesy = 'show' | 'bracketed';

/** Noteheads other than the normal oval: drum-kit cymbals (x), open hi-hat (circled x), and the like. */
export type NoteHead = 'x' | 'circle-x' | 'diamond' | 'slash' | 'triangle';

export type Articulation =
  | 'staccato'
  | 'tenuto'
  | 'accent'
  | 'marcato'
  | 'fermata'
  | 'trill'
  | 'upbow'
  | 'downbow'
  // --- Lines and ornaments: ornaments, breaths and jazz marks (see lines.ts) ---
  | 'mordent'
  | 'invmordent'
  | 'turn'
  | 'invturn'
  | 'breath'
  | 'caesura'
  | 'fall'
  | 'doit'
  | 'scoop'
  | 'plop';
export type Dynamic = 'pppp' | 'ppp' | 'pp' | 'p' | 'mp' | 'mf' | 'f' | 'ff' | 'fff' | 'ffff' | 'sf' | 'sfz' | 'rfz' | 'fp';
export type HairpinKind = 'cresc' | 'dim';

// --- Glissando ---
/** A glissando line: straight ("gliss.") or wavy (portamento). */
export type GlissStyle = 'straight' | 'wavy';

/**
 * Membership of a tuplet group. Consecutive events sharing an id form one group, whose written
 * values add up to `actual` units and sound in the time of `normal` (3 in the time of 2 for a triplet, 5 in the time of 4 for a quintuplet).
 */
export interface TupletRef {
  id: string;
  actual: number;
  normal: number;
}

/** A note, chord or rest. An empty `pitches` array means a rest. */
export interface NoteEvent {
  id: string;
  base: DurationBase;
  dots: Dots;
  pitches: Pitch[];
  /** Tied to the next event in the part (for pitches both events share). */
  tie?: boolean;
  /** A whole-bar rest: fills the bar whatever the time signature. */
  measureRest?: boolean;
  /** The tuplet this event belongs to (the outermost one when tuplets are nested). */
  tuplet?: TupletRef;
  /**
   * Nested tuplets: groups inside `tuplet`, outermost first (a triplet inside a quintuplet). Each is
   * a run of consecutive events sharing its id, lying inside the group of the ref before it. Read
   * the whole stack with tupletStack(ev) from durations.ts.
   */
  innerTuplets?: TupletRef[];
  /** A slur begins on this note and runs to the next note marked `slurEnd`. */
  slurStart?: boolean;
  slurEnd?: boolean;
  /** A crescendo or diminuendo hairpin begins here and runs to the next note marked `hairpinEnd`. */
  hairpinStart?: HairpinKind;
  hairpinEnd?: boolean;
  dynamic?: Dynamic;
  artics?: Articulation[];
  /** A glissando from this note to the very next event in its voice, which must be a note. */
  gliss?: GlissStyle;
  /** Grace notes played just before this note, in order. They take no time in the bar. */
  graces?: GraceNote[];
  /** A sung syllable under the note (verse 1). */
  lyric?: Lyric;
  /** A chord symbol above the staff at this moment, as typed: C, Am7, F#m7b5, Bb/D. Notes and rests can carry one. */
  chordSymbol?: string;
  // --- Text and string markings ---
  /** Tempo text at this moment (Allegro, rit., a tempo, "Andante ♩ = 76"), bold above the top staff. Rests can carry it. */
  tempoText?: string;
  /** Expression text at this moment (dolce, espressivo, sul tasto), italic below the staff. Rests can carry it. */
  exprText?: string;
  /** Pizzicato or arco from this moment on, written above the staff; plays plucked until the next arco. Rests can carry it. */
  pizz?: 'pizz' | 'arco';
  /** Fingering digits (0–5) as read from the top down, one per note of a chord, stacked above the note. */
  fingering?: string;
  /** String number, shown circled under the note (1 = highest string). */
  stringNo?: number;
  /** A natural harmonic: a small circle above the note. */
  harmonic?: boolean;
  /** Tremolo: slashes through the stem, played as repeated 8ths, 16ths or 32nds. */
  tremolo?: 1 | 2 | 3;
  /** A second verse of lyrics, on the line under verse 1. */
  lyric2?: Lyric;
  // --- Text leftovers: more verses, two-note tremolos ---
  /** Verses 3 to 5 of the lyrics, each on its own line under the verse before (see text.ts verseLyric). */
  lyric3?: Lyric;
  lyric4?: Lyric;
  lyric5?: Lyric;
  /**
   * A two-note (fingered) tremolo with this many beams (1–3): this note alternates with the next
   * one in its voice. The pair is a 2:1 tuplet group (see tremolo.ts): both are written with the full
   * value and together last as long as one of them.
   */
  tremolo2?: 1 | 2 | 3;
  // --- Pedalling ---
  /**
   * Sustain pedal at the start of this event, under the staff: 'down' presses it (Ped.), 'up'
   * lets it go (*), 'change' lets it go and presses it again at once. Rests can carry it.
   */
  pedal?: PedalMark;
  // --- Theory tools ---
  /**
   * Figured bass under the note, as typed: "/" stacks figures (6/4), "-" starts another stack over
   * the same note (4-3, 6/4-5/3); # b n are accidentals, a trailing \ or + raises the figure. See theory.ts.
   */
  figuredBass?: string;
  /** A Roman numeral under the staff at this moment, as typed (V7/V, ii6, viio7, Cad64, N6, Ger+6). Rests can carry it. */
  roman?: string;
  // --- Lines and ornaments (see lines.ts) ---
  /**
   * An octave line starts at this voice-1 event (note or rest) and runs to the event marked
   * `octaveEnd` (the same one or a later one). The score keeps sounding pitch; the notes under it
   * are shown an octave (two for 15ma/15mb) away, as transposing instruments are.
   */
  octave?: OctaveLine;
  /** The last event under an octave line. */
  octaveEnd?: boolean;
  /** A trill line (tr with a wavy line) starts on this note and runs to the note marked `trillEnd` (maybe this one). */
  trillStart?: boolean;
  trillEnd?: boolean;
  /** An accidental over the tr (of a trill line or a trill mark): the upper note is sharpened, flattened or natural. */
  trillAlter?: -1 | 0 | 1;
  /** An arpeggio (rolled chord) line before the chord: plain, or with an arrow up or down. */
  arpeggio?: ArpeggioKind;
  // --- Staves: cross-staff notes and cues (see staves.ts) ---
  /**
   * Cross-staff: the note is drawn on the staff above ('up') or below ('down') of the same braced
   * instrument (piano), while it stays in this staff's voice, beam and playback.
   */
  crossStaff?: 'up' | 'down';
  /** A cue note (or rest): drawn small, silent in playback, shown in parts (and in the score only when asked). */
  cue?: boolean;
  /** The first note of a cue carries the name of the instrument it was copied from, as small text above it. */
  cueLabel?: string;
  // --- Percussion ---
  /** The notehead of every note of this note or chord (a note's own `Pitch.head` wins). Any staff. */
  head?: NoteHead;
  // --- Guitar techniques (see guitarTech.ts) ---
  /** Bends, slides, hammer-ons, palm mutes and the like, for a guitar or bass guitar. */
  gtr?: GuitarTech;
  // --- Drag items: hand offsets ---
  /**
   * Marks on this note dragged by hand away from where they would sit, in staff spaces (right and
   * down positive), relative to their automatic place. Score-wide (every view). See offsets.ts.
   */
  offsets?: ItemOffsets;
  // --- Stems and beams (see stems.ts) ---
  /** The stem points this way whatever the voice or the notes; automatic when left out. A beam takes the first one set among its notes. */
  stem?: 'up' | 'down';
  /**
   * How it beams to the event before it, over automatic beaming (left out): 'break' starts a new
   * beam here, 'join' beams it to the event before (across a beat, or over a rest), 'none' leaves
   * it unbeamed with a flag. Beams stay inside the bar.
   */
  beam?: 'break' | 'join' | 'none';
}

// --- Guitar techniques -------------------------------------------------------------------------------

/**
 * A string bend: up by `semis` semitones (1 = ½, 2 = full, 3 = 1½, 4 = 2). With `pre` the string is
 * bent before it is struck; with `release` it comes back down to the written note.
 */
export interface GuitarBend {
  semis: 1 | 2 | 3 | 4;
  pre?: boolean;
  release?: boolean;
}

/** Guitar techniques on one note or chord. Marks between two notes (slide, hopo) sit on the first. */
export interface GuitarTech {
  bend?: GuitarBend;
  /** Slide into the note from below or above (no starting note). */
  slideIn?: 'below' | 'above';
  /** Slide out of the note, down or up, at its end. */
  slideOut?: 'down' | 'up';
  /** Slide to the next note in the voice: shift (the second note is picked) or legato (it is not). */
  slide?: 'shift' | 'legato';
  /** Hammer-on (next note higher) or pull-off (next note lower) to the next note in the voice. */
  hopo?: boolean;
  /** Tapped with the picking hand (T). */
  tap?: boolean;
  /** Palm mute: P.M. over a run of notes that carry it. */
  pm?: boolean;
  /** Let ring over a run of notes that carry it. */
  ring?: boolean;
  vibrato?: 'normal' | 'wide';
  /** An artificial harmonic (a natural one is NoteEvent.harmonic). */
  artificial?: boolean;
  /** A dead (muted) note: x on the staff and in the tab. */
  dead?: boolean;
  /** A ghost note: in brackets. */
  ghost?: boolean;
  /** The string of each note of the chord, lowest note first (0 = worked out). Ignored when the chord changes size. */
  strings?: number[];
}

// --- Drag items: hand offsets ------------------------------------------------------------------------

/** How far a mark was dragged from its automatic place, in staff spaces (right and down are positive). */
export interface Offset {
  dx: number;
  dy: number;
}

/**
 * What can be dragged. Most kinds move as a whole; `hairpinStart`/`hairpinEnd` and
 * `slurStart`/`slurEnd` move one end, `slurCurve` the height of the arch. Lines (slurs, hairpins,
 * tuplets, octave and trill lines) keep their offsets on the note they start on.
 */
export type OffsetKind =
  | 'dynamic'
  | 'hairpin'
  | 'hairpinStart'
  | 'hairpinEnd'
  | 'slurStart'
  | 'slurEnd'
  | 'slurCurve'
  | 'expr'
  | 'tempo'
  | 'chord'
  | 'fingering'
  | 'string'
  | 'pizz'
  | 'pedal'
  | 'lyric'
  | 'lyric2'
  | 'lyric3'
  | 'lyric4'
  | 'lyric5'
  | 'figured'
  | 'roman'
  | 'tuplet'
  | 'tuplet2'
  | 'octave'
  | 'trill'
  | 'rehearsal';

export type ItemOffsets = Partial<Record<OffsetKind, Offset>>;

/** Octave lines: 8va and 15ma above (the notes sound higher than shown), 8vb and 15mb below. */
export type OctaveLine = '8va' | '8vb' | '15ma' | '15mb';
/** An arpeggio line: no arrow (rolled upwards), or an arrow up or down. */
export type ArpeggioKind = 'plain' | 'up' | 'down';

/** A sustain pedal marking: press, release, or release and press again. */
export type PedalMark = 'down' | 'up' | 'change';

// --- Grace notes ---------------------------------------------------------------------------------

/**
 * A small note leading into the note it belongs to. With `slash` it is an acciaccatura (crushed in,
 * very short); without, an appoggiatura (leaning, takes part of the main note's time).
 */
export interface GraceNote {
  id: string;
  base: DurationBase;
  pitches: Pitch[];
  slash?: boolean;
}

/** One syllable of a lyric. `hyphen` joins it to the next syllable of the same word. */
export interface Lyric {
  text: string;
  hyphen?: boolean;
}

/**
 * Sibelius numbering: up to four voices per staff. With more than one voice in a bar, voices 1 and 3
 * have stems up and voices 2 and 4 stems down. See voices.ts for helpers.
 */
export type VoiceNo = 1 | 2 | 3 | 4;

/** Invariant: the events of a measure always add up to exactly one full bar, and so do those of each extra voice. */
export interface Measure {
  events: NoteEvent[];
  /** A second voice on the same staff, only in bars that have one. */
  voice2?: NoteEvent[];
  /** Voices 3 and 4, only in bars that have them (a bar may have voice 3 without voice 2). */
  voice3?: NoteEvent[];
  voice4?: NoteEvent[];
  /** Bar structure: the staff changes to this clef at the start of this bar (and stays until the next change). */
  clef?: Clef;
  /** Clef changes later in the bar (tick > 0, in order): drawn small before the note at that moment. */
  clefChanges?: ClefChange[];
  // --- Guitar and rhythm section ---
  /** Shown as slashes (see guitar.ts): one per beat, or the bar's rhythm with slash noteheads. Plays silent. */
  slash?: SlashKind;
  /** Part of a bar repeat sign (%): the bar holds rests, and plays what the bars before it play (see barRepeats.ts). */
  barRepeat?: BarRepeat;
  // --- Staves: ossia ---
  /** In an ossia part (Part.ossiaOf): this bar of the ossia is shown above its staff. */
  ossia?: boolean;
  // --- Pencil marks ---
  /** Freehand annotations over this bar of this staff, each in the view it was drawn in (see pencil.ts). */
  pencil?: PencilMark[];
}

/** Slash notation for rhythm-section charts: 'beat' slashes, or 'rhythm' slashes that keep the rhythm. */
export type SlashKind = 'beat' | 'rhythm';

/** A bar of a repeat sign that repeats the `span` bars before it: this is its bar number `at`, from 0. */
export interface BarRepeat {
  span: 1 | 2 | 4;
  at: number;
}

/** A fretted part's tablature: under the notation staff ('with'), or in place of it ('only'). */
export type TabMode = 'with' | 'only';

/** A clef change in the middle of a bar, `tick` ticks from its start. */
export interface ClefChange {
  tick: number;
  clef: Clef;
}

export interface Part {
  id: string;
  name: string;
  instrument: string;
  clef: Clef;
  measures: Measure[];
  muted?: boolean;
  /** Consecutive parts sharing a group are braced together (piano right and left hand). */
  group?: string;
  // --- Guitar and rhythm section ---
  /** Guitar and bass guitar: show a tablature staff (see guitar.ts). */
  tab?: TabMode;
  /** The tuning id for tablature and chord diagrams (guitar.ts TUNINGS); standard when missing. */
  tuning?: string;
  /** Chord diagrams (fretboard boxes) above this staff's chord symbols. */
  chordDiagrams?: boolean;
  // --- Staves: ossia ---
  /**
   * This part is the ossia staff of the part with this id: a small staff drawn above it in the bars
   * marked `ossia`, never played, and left out of part lists. Its notes are edited like any others.
   */
  ossiaOf?: string;
  // --- Score templates: family brackets ---
  /** Consecutive staves sharing a bracket id are joined by a square bracket at the start of each system (strings, woodwind, choir). */
  bracket?: string;
}

export interface TimeSig {
  beats: number;
  beatType: number;
  /** Drawn as a symbol: common time (C, for 4/4) or cut time (¢, for 2/2). */
  symbol?: 'common' | 'cut';
}

/** Changes that take effect at a bar. Bar 0 always carries both. */
export interface BarAttrs {
  time?: TimeSig;
  /** Key signature as a position on the circle of fifths: -7 (7 flats) to 7 (7 sharps). */
  key?: number;
  // --- Bar structure: repeats, endings, jumps, pickup ---
  /** A start-repeat barline at the start of this bar. */
  repeatStart?: boolean;
  /** An end-repeat barline at the end of this bar. */
  repeatEnd?: boolean;
  /** How many times the repeated section plays in all (default 2, or one more than the bar's last ending). */
  repeatTimes?: number;
  /** A double barline at the end of this bar (a repeat barline takes its place when there is one). */
  barline?: 'double';
  /** This bar is part of a 1st (2nd, ...) ending. Consecutive bars with the same numbers form one bracket. */
  ending?: Ending;
  /** A jump or marker: segno and coda sit at the start of the bar, the rest at its end. Older files; see `markers`. */
  marker?: BarMarker;
  /** Jumps and markers of this bar (takes the place of `marker`; read both with barMarkers()). */
  markers?: BarMarker[];
  /** Bar 0 only: a pickup (anacrusis) bar this many ticks long, shorter than the time signature. */
  pickup?: number;
  // --- Page layout ---
  /** Start a new system (or a new page) after this bar. Old files only: read into the score layout (Score.layouts) on load. */
  breakAfter?: 'system' | 'page';
  // --- Text and string markings ---
  /** A rehearsal mark over this bar: the letter as given, or the next letter in turn when empty. */
  rehearsal?: string;
  // --- Text leftovers: free text ---
  /** Staff text and system text in this bar, not attached to a note (see freetext.ts). */
  texts?: FreeText[];
  // --- Movements (Dorico "flows") ---
  /**
   * A movement starts at this bar: a new system, bar numbers from 1, its title above. Bar 0 may carry
   * one too (the title of the first movement). A score with none is one movement. See movements.ts.
   */
  movement?: MovementMark;
  // --- Review: comments ---
  /** Sticky-note comments on this bar, each on one staff (and maybe one note). See comments.ts. */
  comments?: ScoreComment[];
  // --- Drag items: hand offsets ---
  /** The rehearsal mark of this bar, dragged by hand (staff spaces). See offsets.ts. */
  offsets?: ItemOffsets;
}

/** The start of a movement, kept on its first bar so it moves with the bar when bars come or go. */
export interface MovementMark {
  title: string;
}

/** A sticky note on a bar of one staff, or on one note of it. Kept in the native file only. */
export interface ScoreComment {
  id: string;
  partId: string;
  /** The note or rest it is on, when it is on one. */
  eventId?: string;
  text: string;
  /** Initials of whoever wrote it ("" when no name was set). */
  author: string;
  /** Milliseconds since 1970. */
  at: number;
  resolved?: boolean;
}

/**
 * Text placed at a moment of a bar rather than on a note: staff text above or below one staff
 * (`partId`), or system text over the top of the system ("Slowly, with feeling").
 */
export interface FreeText {
  id: string;
  text: string;
  /** Where in the bar, in ticks from its start. */
  tick: number;
  /** The staff it belongs to (staff text); system text leaves it out. */
  partId?: string;
  place: 'above' | 'below' | 'system';
  style: 'plain' | 'italic' | 'bold' | 'boxed';
  /** Dragged away from where it would sit, in staff spaces (right and down are positive). */
  offset?: { dx: number; dy: number };
}

export interface Ending {
  numbers: number[];
}

export type BarMarker = 'segno' | 'coda' | 'fine' | 'tocoda' | 'dc' | 'dcalfine' | 'dcalcoda' | 'ds' | 'dsalfine' | 'dsalcoda';

export interface Score {
  /** The file format: 1 in the app; a file says the version it needs (see format.ts). */
  version: number;
  id: string;
  title: string;
  composer: string;
  // --- Title page: printed around the title on page 1, each left out when empty. See titlePage.ts. ---
  subtitle?: string;
  /** Who wrote the words. */
  lyricist?: string;
  arranger?: string;
  dedication?: string;
  /** The copyright line at the foot of page 1; may run over several lines. */
  copyright?: string;
  /** Quarter notes per minute. */
  tempo: number;
  bars: BarAttrs[];
  parts: Part[];
  // --- Page layout: separate layouts for the score and each part ---
  /** Breaks, staff size and dragged gaps per view: 'score', or an instrument's first part id. See layouts.ts. */
  layouts?: Record<string, ViewLayout>;
  // --- Lines and ornaments ---
  /** Draw sustain pedal marks as bracket lines (with notches for changes) instead of Ped. and *. */
  pedalLines?: boolean;
  // --- Playback mix: faders, pan, reverb, swing and feel ---
  /** Mixer settings and playback style. See mix.ts. */
  mix?: ScoreMix;
  // --- Chord playback ---
  /** Chord symbols played as an accompaniment (style, instrument, bass). Off when missing. See chordplay.ts. */
  chordPlay?: ChordPlay;
  // --- Movements ---
  /** Start each movement after the first on a new page (score and parts). */
  movementsOnNewPage?: boolean;
  // --- Staves: cues ---
  /** Show cue notes in the full score too (they always show in parts). */
  cuesInScore?: boolean;
  // --- Film scoring: video sync and hit points ---
  /** Timing against a video (the video itself is never saved in the score; see timecode.ts). */
  film?: FilmSettings;
  // --- Layout quality: house style ---
  /** Look of the engraving (fonts) and how loosely notes are spaced. Absent: classic, normal. */
  engraving?: EngravingStyle;
}

/** House styles: Classic (Bravura, serif text), Jazz (Petaluma, handwritten text), Modern (Bravura, sans text). */
export type HouseStyleId = 'classic' | 'jazz' | 'modern';
export type SpacingId = 'tight' | 'normal' | 'loose';

export interface EngravingStyle {
  house?: HouseStyleId;
  spacing?: SpacingId;
  /** Courtesy accidentals: remind of a note altered in the bar before, the first time it comes back. Off when missing. */
  reminders?: boolean;
}

// --- Film scoring: video sync and hit points -------------------------------------------------------

/** A named moment in the video that the music should hit (a door slam, a cut). */
export interface HitPoint {
  id: string;
  name: string;
  /** Video time in seconds. */
  time: number;
}

/** How the score lines up with a video. */
export interface FilmSettings {
  /** Video time (seconds) at which the score starts: "score starts at 00:00:05:12". */
  offset: number;
  /** Frames per second for timecode: 24, 25 (default) or 30. */
  fps?: number;
  /** Show the timecode above the first bar of each system. */
  timecodes?: boolean;
  hitPoints?: HitPoint[];
  /** Name of the video file last attached, to ask for it again (the video stays out of the score). */
  videoName?: string;
}

export interface Selection {
  partId: string;
  eventId: string;
  /** A grace note of the event, when one of its grace notes is selected rather than the event itself. */
  grace?: string;
}

export interface Located {
  partIdx: number;
  measureIdx: number;
  eventIdx: number;
  voice: VoiceNo;
  /** Start of the event in ticks from the start of its bar. */
  tick: number;
  event: NoteEvent;
}
