/**
 * Harmonise: put suggested chords or four-part harmony in the score, and listen to them first.
 * Only the Harmonise dialog uses these, so they are not gathered in src/state/commands.ts: that
 * would bring the harmony model into the part of the app that loads at start.
 */
import { player } from '../../audio/player';
import { DEFAULT_PRACTICE } from '../../audio/practice';
import { chordNotes, listeningScore, writeChordSymbols, type Melody, type PlacedChord } from '../../model/harmonise';
import { addParts, type PartNote, type PartTarget } from '../../model/partwriting';
import { absTick, posAt } from '../../model/range';
import { keyAt } from '../../model/score';
import type { Score } from '../../model/types';
import { store } from '../store';
import { applyRange, notify, stopPlayback, visiblePartIds } from './shared';

/** Four-part harmony ready to be heard or written. */
export interface Harmony {
  parts: PartNote[][];
  target: PartTarget;
}

/** The score with the chord symbols and the parts in it. */
function harmonised(score: Score, melody: Melody, chords: PlacedChord[] | null, harmony: Harmony | null): { score: Score; staves: string[]; issues: number } {
  const withChords = (chords && writeChordSymbols(score, melody, chords)) ?? score;
  return harmony ? addParts(withChords, melody, harmony.parts, harmony.target) : { score: withChords, staves: [melody.partId], issues: 0 };
}

/** Write chord symbols, the three lower parts, or both: one undo step. */
export function applyHarmony(melody: Melody, chords: PlacedChord[] | null, harmony: Harmony | null): boolean {
  const s = store.get();
  const done = harmonised(s.score, melody, chords, harmony);
  if (done.score === s.score) {
    notify('These chords are already written.');
    return true;
  }
  if (!applyRange(done.score, s.range)) return false;
  // Viewing one instrument: show the new staves too.
  const now = store.get();
  if (done.staves.some((id) => !visiblePartIds(now).includes(id))) store.set({ view: 'all' });
  if (!harmony) notify('Chord symbols written. They are suggestions: change any you like.');
  else if (!done.issues) notify('Alto, tenor and bass written. No consecutive fifths or octaves found.');
  else notify(`Alto, tenor and bass written. Check part-writing finds ${done.issues} ${done.issues === 1 ? 'spot' : 'spots'} to look at.`);
  return true;
}

/** Play the melody with the chords or the parts, from a tick of the score, without writing anything. */
export function listenToHarmony(melody: Melody, chords: PlacedChord[] | null, harmony: Harmony | null, from: number, onTick: (tick: number) => void, onEnd: (failed?: boolean) => void): void {
  const s = store.get();
  if (s.playing) stopPlayback();
  const done = harmonised(s.score, melody, chords, harmony);
  const score = listeningScore(done.score, melody, done.staves, !harmony);
  const at = posAt(score, from);
  player.play(score, at.bar, (p) => onTick(absTick(score, p.measureIdx, p.tick)), onEnd, { ...DEFAULT_PRACTICE, speed: s.practice.speed, wholeScore: true }, at.tick);
}

export function stopListening(): void {
  // Playback of the score itself is not ours to stop.
  if (!store.get().playing) player.stop();
}

/** Sound one chord. */
export function hearChord(text: string, melody: Melody): void {
  stopListening();
  player.audition(chordNotes(text, keyAt(store.get().score, melody.range.fromBar)), 'piano');
}
