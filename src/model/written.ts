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
import { clone, keyAt } from './score';
import { shiftPitch, transposeChordSymbol, transposeKey } from './transpose';
import { tidyClefs } from './structure';
import type { Clef, Part, Pitch, Score } from './types';
import { isPercussion } from './percussion';
import { allEvents } from './voices';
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
  return shownOctaves(displayTransposed(score, concert));
}

function displayTransposed(score: Score, concert: boolean): Score {
  if (!score.parts.some((p) => displayShift(p.instrument, concert) || concertClefFor(p.instrument, concert))) return score;
  const out = clone(score);
  for (const part of out.parts) {
    const t = displayShift(part.instrument, concert);
    if (t) mapPart(out, part, (p, key) => toWritten(p, t, key), (c, key) => writtenChordSymbol(c, t, key));
    // Concert clefs: at concert pitch a bass clarinet or baritone sax reads in the bass clef.
    const swap = concertClefFor(part.instrument, concert);
    if (swap) useConcertClef(part, swap.written, swap.concert);
  }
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
  const shown = clone(score);
  showOctaves(shown, shown.parts.find((p) => p.id === partId) as Part);
  const result = editTransposed(shown, partId, concert, change);
  const edited = result?.score.parts.find((p) => p.id === partId);
  if (result && edited) hideOctaves(result.score, edited);
  return result;
}

function editTransposed(score: Score, partId: string, concert: boolean, change: (shown: Score) => EditResult | null): EditResult | null {
  const t = partShift(score, partId, concert);
  if (!t) return change(score);
  const shown = clone(score);
  const part = shown.parts.find((p) => p.id === partId);
  if (!part) return change(score);
  mapPart(shown, part, (p, key) => toWritten(p, t, key), (c) => c);
  shown.bars.forEach((bar) => {
    if (bar.key !== undefined) bar.key = writtenKey(bar.key, t).key;
  });
  const result = change(shown);
  if (!result) return null;
  const out = result.score;
  // Concert keys back: unchanged bars keep theirs exactly, a key set during the edit is worked back.
  out.bars.forEach((bar, i) => {
    if (bar.key === undefined) return;
    const before = score.bars[i]?.key;
    bar.key = before !== undefined && writtenKey(before, t).key === bar.key ? before : concertKeyOf(bar.key, t);
  });
  const edited = out.parts.find((p) => p.id === partId);
  if (edited) mapPart(out, edited, (p, key) => toConcert(p, t, key), (c) => c);
  return result;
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
