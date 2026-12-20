/**
 * Transposing instruments: written and sounding pitch.
 *
 * The score always stores sounding (concert) pitch, so editing, playback and MIDI never need to
 * know about transposition. A transposing part is shown at written pitch (a B♭ clarinet's concert
 * C is written D, in a key signature two sharps further on), unless the score is shown at concert
 * pitch. Instruments that only sound an octave or two away (guitar, double bass, piccolo) are
 * written at their usual octave in both views, as in Sibelius.
 */
import type { EditResult } from './edit';
import { instrumentById, type Transposition } from './instruments';
import { midi, spellMidi } from './pitch';
import { clone, fork, keyAt, ownBar, ownBars, ownPart, readOnly } from './score';
import { shiftPitch, transposeChordSymbol, transposeKey } from './transpose';
import { tidyClefs } from './structure';
import type { BarAttrs, Clef, Measure, NoteEvent, Part, Pitch, Score } from './types';
import { isPercussion } from './percussion';
import { allEvents, setVoiceEvents, voicesOf } from './voices';
import { hasOctaveLines, hideOctaves, showOctaves, shownOctaves } from './lines';

/** The part's transposition, written to sounding, or null for a part written at concert pitch. */
export function transpositionOf(instrumentId: string): Transposition | null {
  const t = instrumentById(instrumentId).transposition;
  return t && (t.steps || t.semitones) ? t : null;
}

/** True when an interval is whole octaves only (guitar, piccolo): such parts keep their octave even at concert pitch. */
export function isOctaveOnly(t: Transposition): boolean {
  return t.steps % 7 === 0 && t.semitones === (t.steps / 7) * 12;
}

/**
 * How far what is shown on the staff is from what sounds, for an instrument: its whole
 * transposition in a transposed score; at concert pitch only an octave shift, if that is all it has.
 */
export function displayShift(instrumentId: string, concert: boolean): Transposition | null {
  const t = transpositionOf(instrumentId);
  if (!t) return null;
  if (concert && !isOctaveOnly(t)) return null;
  return t;
}

export function partShift(score: Score, partId: string, concert: boolean): Transposition | null {
  const part = score.parts.find((p) => p.id === partId);
  return part ? displayShift(part.instrument, concert) : null;
}

/** As an Interval for the transpose module: from sounding to written is the transposition turned round. */
const toWrittenInterval = (t: Transposition) => ({ name: '', steps: -t.steps, semitones: -t.semitones });

/**
 * The written key for a concert key, kept within seven sharps or flats with the simpler spelling
 * (concert C major for a B♭ clarinet is D major; concert C♯ major would be D♯, so E♭ instead).
 * `respell` is how many letters written notes move to suit a respelled key (see transposeKey).
 */
export function writtenKey(concertKey: number, t: Transposition | null): { key: number; respell: number } {
  if (!t || isOctaveOnly(t)) return { key: concertKey, respell: 0 };
  return transposeKey(concertKey, toWrittenInterval(t), true);
}

/** The concert key for a written key (for files that store written pitch). */
export function concertKeyOf(writtenKeyFifths: number, t: Transposition | null): number {
  if (!t || isOctaveOnly(t)) return writtenKeyFifths;
  return transposeKey(writtenKeyFifths, { name: '', steps: t.steps, semitones: t.semitones }, true).key;
}

/** A sounding pitch as it is written for the instrument, spelled to suit the written key. */
export function toWritten(p: Pitch, t: Transposition | null, concertKey: number): Pitch {
  if (!t) return p;
  const { key, respell } = writtenKey(concertKey, t);
  let q = shiftPitch(p, -t.steps, -t.semitones);
  if (respell) q = shiftPitch(q, respell, 0);
  return Math.abs(q.alter) > 2 ? spellMidi(midi(q), key) : q;
}

/** A written pitch as it sounds: the exact reverse of toWritten. */
export function toConcert(p: Pitch, t: Transposition | null, concertKey: number): Pitch {
  if (!t) return p;
  const { respell } = writtenKey(concertKey, t);
  let q = respell ? shiftPitch(p, -respell, 0) : p;
  q = shiftPitch(q, t.steps, t.semitones);
  return Math.abs(q.alter) > 2 ? spellMidi(midi(q), concertKey) : q;
}

/** The key signature shown on a part's staff in a bar. */
export function displayKeyAt(score: Score, part: Pick<Part, 'instrument'>, measureIdx: number, concert: boolean): number {
  // Percussion: unpitched staves have no key signature.
  if (isPercussion(part.instrument)) return 0;
  return writtenKey(keyAt(score, measureIdx), displayShift(part.instrument, concert)).key;
}

/** A chord symbol as it is written for the instrument. */
export function writtenChordSymbol(text: string, t: Transposition | null, concertKey: number): string {
  if (!t || isOctaveOnly(t)) return text;
  return transposeChordSymbol(text, toWrittenInterval(t), true, writtenKey(concertKey, t).respell);
}

function concertChordSymbol(text: string, t: Transposition | null, concertKey: number): string {
  if (!t || isOctaveOnly(t)) return text;
  return transposeChordSymbol(text, { name: '', steps: t.steps, semitones: t.semitones }, true, -writtenKey(concertKey, t).respell);
}

/** Map every pitch (grace notes too) and chord symbol of one part in place. */
function mapPart(
  score: Score,
  part: Part,
  pitch: (p: Pitch, key: number) => Pitch,
  chord: (text: string, key: number) => string,
): void {
  part.measures.forEach((measure, m) => {
    const key = keyAt(score, m);
    for (const ev of allEvents(measure)) {
      if (ev.pitches.length) ev.pitches = ev.pitches.map((p) => pitch(p, key));
      for (const g of ev.graces ?? []) g.pitches = g.pitches.map((p) => pitch(p, key));
      if (ev.chordSymbol) ev.chordSymbol = chord(ev.chordSymbol, key);
    }
  });
}

/**
 * The score as it is shown: transposing parts at written pitch (or, at concert pitch, only
 * octave-transposing parts moved). Bars, ids and rhythms are untouched, so a selection in the
 * score finds the same note here. Key signatures stay concert; use displayKeyAt per part.
 */
export function displayScore(score: Score, concert: boolean): Score {
  // Lines and ornaments: notes under octave lines are shown an octave (or two) away as well.
  return readOnly(shownOctaves(displayTransposed(score, concert)));
}

// --- Performance: bars at another pitch, made once -------------------------------------------------
//
// Showing or editing a transposing part needs its bars at written pitch. Each bar is turned once and
// remembered by the bar it was made from, so a pass over a part costs a lookup per bar, and a bar
// that was not edited goes back to the very bar it came from.

interface Turned {
  /** What the bar was turned by: the use, the transposition and the concert key in force. */
  tag: string;
  measure: Measure;
}

/** Bars turned to written pitch, by the sounding bar they were made from. */
const turned = new WeakMap<Measure, Turned[]>();
/** For a bar in `turned`: the sounding bar it was made from. */
const turnedFrom = new WeakMap<Measure, Turned>();

/** A copy of a bar with every pitch (grace notes too) and chord symbol mapped. */
function mapMeasure(measure: Measure, pitch: (p: Pitch) => Pitch, chord: (text: string) => string): Measure {
  const out: Measure = { ...measure };
  for (const { voice, events } of voicesOf(measure)) {
    setVoiceEvents(
      out,
      voice,
      events.map((ev): NoteEvent => {
        const copy: NoteEvent = { ...ev };
        if (ev.pitches.length) copy.pitches = ev.pitches.map(pitch);
        if (ev.graces) copy.graces = ev.graces.map((g) => ({ ...g, pitches: g.pitches.map(pitch) }));
        if (ev.chordSymbol) copy.chordSymbol = chord(ev.chordSymbol);
        return copy;
      }),
    );
  }
  return out;
}

/** The bar as written for transposition `t` in concert key `key` (`chords`: chord symbols too, as for display). */
function writtenMeasure(measure: Measure, t: Transposition, key: number, chords: boolean): Measure {
  const tag = `${chords ? 'show' : 'edit'}:${t.steps}:${t.semitones}:${key}`;
  const known = turned.get(measure)?.find((k) => k.tag === tag);
  if (known) return known.measure;
  const out = mapMeasure(measure, (p) => toWritten(p, t, key), (c) => (chords ? writtenChordSymbol(c, t, key) : c));
  turned.set(measure, [...(turned.get(measure) ?? []).slice(-3), { tag, measure: out }]);
  turnedFrom.set(out, { tag, measure });
  return out;
}

/** The concert key in force at each bar. */
function keysByBar(score: Pick<Score, 'bars'>): number[] {
  let key = 0;
  return score.bars.map((bar) => (key = bar.key ?? key));
}

function displayTransposed(score: Score, concert: boolean): Score {
  if (!score.parts.some((p) => displayShift(p.instrument, concert) || concertClefFor(p.instrument, concert))) return score;
  const out = fork(score);
  const keys = keysByBar(score);
  out.parts.forEach((shared, i) => {
    const t = displayShift(shared.instrument, concert);
    // Concert clefs: at concert pitch a bass clarinet or baritone sax reads in the bass clef.
    const swap = concertClefFor(shared.instrument, concert);
    if (!t && !swap) return;
    if (swap) {
      // Clefs are tidied over the whole staff, so this staff is copied whole.
      const part = clone(shared);
      out.parts[i] = part;
      if (t) mapPart(out, part, (p, key) => toWritten(p, t, key), (c, key) => writtenChordSymbol(c, t, key));
      useConcertClef(part, swap.written, swap.concert);
      return;
    }
    if (t) {
      const part = ownPart(out, i);
      part.measures = part.measures.map((m, mi) => writtenMeasure(m, t, keys[mi] ?? 0, true));
    }
  });
  return out;
}

// --- Concert clefs -----------------------------------------------------------------------------

/** At concert pitch, the instrument's written clef and the clef shown in its place, or null. */
export function concertClefFor(instrumentId: string, concert: boolean): { written: Clef; concert: Clef } | null {
  if (!concert) return null;
  const inst = instrumentById(instrumentId);
  if (inst.id !== instrumentId || !inst.concertClef) return null;
  return { written: inst.staves[0].clef, concert: inst.concertClef };
}

/** The clef a staff shows for a clef in the score: the concert clef in place of the written one at concert pitch. */
export function shownClef(instrumentId: string, clef: Clef, concert: boolean): Clef {
  const swap = concertClefFor(instrumentId, concert);
  return swap && clef === swap.written ? swap.concert : clef;
}

/** Show a part in its concert clef wherever it is in its usual written clef, in place. */
export function useConcertClef(part: Part, written: Clef, concert: Clef): void {
  const swap = (c: Clef) => (c === written ? concert : c);
  part.clef = swap(part.clef);
  for (const measure of part.measures) {
    if (measure.clef) measure.clef = swap(measure.clef);
    for (const change of measure.clefChanges ?? []) change.clef = swap(change.clef);
  }
  tidyClefs(part);
}

/** Turn a part that holds written pitch (from a file) into sounding pitch, in place. */
export function partToConcert(score: Score, part: Part, t: Transposition | null): void {
  if (t) mapPart(score, part, (p, key) => toConcert(p, t, key), (c, key) => concertChordSymbol(c, t, key));
}

/**
 * Make an edit of one part as it is shown. The part is turned into written pitch with the written
 * key signature, `change` works on that (so letters, accidentals and steps mean what is on the
 * staff), and the result is turned back into sounding pitch. For a part shown at concert pitch this
 * is just `change(score)`.
 */
export function editShown(score: Score, partId: string, concert: boolean, change: (shown: Score) => EditResult | null): EditResult | null {
  // Lines and ornaments: under an octave line too, the edit works on the notes as shown.
  const lined = score.parts.find((p) => p.id === partId);
  if (!lined || !hasOctaveLines(lined)) return editTransposed(score, partId, concert, change);
  const shown = fork(score);
  showOctaves(shown, shown.parts.find((p) => p.id === partId) as Part);
  const result = editTransposed(shown, partId, concert, change);
  if (!result) return null;
  const out = fork(result.score);
  const edited = out.parts.find((p) => p.id === partId);
  if (edited) hideOctaves(out, edited);
  return { ...result, score: out };
}

function editTransposed(score: Score, partId: string, concert: boolean, change: (shown: Score) => EditResult | null): EditResult | null {
  const t = partShift(score, partId, concert);
  if (!t) return change(score);
  const partIdx = score.parts.findIndex((p) => p.id === partId);
  if (partIdx < 0) return change(score);
  const shown = fork(score);
  const keys = keysByBar(score);
  const part = ownPart(shown, partIdx);
  part.measures = part.measures.map((m, mi) => writtenMeasure(m, t, keys[mi] ?? 0, false));
  // Performance: a bar given its written key remembers the bar it stands for, to go back to it unless the edit changes it.
  const stoodFor = new Map<BarAttrs, BarAttrs>();
  shown.bars.forEach((bar, i) => {
    if (bar.key === undefined) return;
    const written = writtenKey(bar.key, t).key;
    if (written === bar.key) return;
    const copy = ownBar(shown, i);
    copy.key = written;
    stoodFor.set(copy, bar);
  });
  const result = change(shown);
  if (!result) return null;
  const out = fork(result.score);
  // Concert keys back: unchanged bars keep theirs exactly, a key set during the edit is worked back.
  out.bars.forEach((bar, i) => {
    if (bar.key === undefined) return;
    const stood = stoodFor.get(bar);
    if (stood && stood === score.bars[i]) {
      ownBars(out)[i] = stood;
      return;
    }
    const before = score.bars[i]?.key;
    const sounding = before !== undefined && writtenKey(before, t).key === bar.key ? before : concertKeyOf(bar.key, t);
    if (sounding !== bar.key) ownBar(out, i).key = sounding;
  });
  const editedIdx = out.parts.findIndex((p) => p.id === partId);
  if (editedIdx >= 0) {
    const keysNow = keysByBar(out);
    const edited = ownPart(out, editedIdx);
    edited.measures = edited.measures.map((m, mi) => {
      const key = keysNow[Math.min(mi, keysNow.length - 1)] ?? 0;
      // Performance: a bar the edit left alone is the sounding bar it was made from.
      const from = turnedFrom.get(m);
      if (from && from.tag === `edit:${t.steps}:${t.semitones}:${key}`) return from.measure;
      return mapMeasure(m, (p) => toConcert(p, t, key), (c) => c);
    });
  }
  return { ...result, score: out };
}

const ORDINALS = ['unison', '2nd', '3rd', '4th', '5th', '6th', '7th', 'octave', '9th', '10th', '11th', '12th', '13th'];
/** Semitones of the major or perfect interval for each number of letter steps within an octave. */
const MAJOR = [0, 2, 4, 5, 7, 9, 11];

/** "a major 2nd", "a perfect 5th", "an octave", "two octaves", "a major 9th". */
export function intervalName(steps: number, semitones: number): string {
  const s = Math.abs(steps);
  const c = Math.abs(semitones);
  if (s % 7 === 0 && c === (s / 7) * 12) return s === 7 ? 'an octave' : s === 14 ? 'two octaves' : `${s / 7} octaves`;
  const simple = s % 7;
  const diff = c - Math.floor(s / 7) * 12 - MAJOR[simple];
  const perfect = simple === 0 || simple === 3 || simple === 4;
  const quality = perfect
    ? ({ [-1]: 'diminished', 0: 'perfect', 1: 'augmented' } as Record<number, string>)[diff]
    : ({ [-2]: 'diminished', [-1]: 'minor', 0: 'major', 1: 'augmented' } as Record<number, string>)[diff];
  const name = s < ORDINALS.length ? ORDINALS[s] : `${ORDINALS[simple]} and an octave`;
  if (s > 9 && s < 14) return `an octave and ${quality === 'augmented' ? 'an' : 'a'} ${quality ?? ''} ${ORDINALS[simple]}`.replace(/\s+/g, ' ');
  return `${quality === 'augmented' ? 'an' : 'a'} ${quality ?? ''} ${name}`.replace(/\s+/g, ' ');
}

/** "sounds a major 2nd lower", or null for an instrument that sounds as written. */
export function soundsHint(instrumentId: string): string | null {
  const t = transpositionOf(instrumentId);
  if (!t) return null;
  return `sounds ${intervalName(t.steps, t.semitones)} ${t.semitones < 0 ? 'lower' : 'higher'}`;
}
