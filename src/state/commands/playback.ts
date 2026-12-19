/** Playback: play, pause and rewind, practice settings, the mixer and chord playback. */
import { chordPlayOn, chordPlaySettings, withChordPlay, type ChordPlay } from '../../model/chordplay';
import { player } from '../../audio/player';
import { clampSpeed, loopRange, type PracticeSettings } from '../../audio/practice';
import { clampClickVolume, type ClickSound } from '../../audio/clickSounds';
import { eventAtTick, firstSelection, locate } from '../../model/score';
import type { Selection } from '../../model/types';
import { store } from '../store';
import { withChannel, withMix, type ChannelMix, type ScoreMix } from '../../model/mix';
import * as edit from '../../model/edit';
import * as movements from '../../model/movements';
import { HISTORY_LIMIT, partIndex, select, startPlaybackAt, stopPlayback, visiblePartIds } from './shared';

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
  // The click's sound and volume change live, from the next click.
  player.setClick(next.clickSound, next.clickVolume);
  if (Object.keys(patch).every((k) => k === 'clickSound' || k === 'clickVolume')) return;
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

/** Pick the metronome's sound, and hear it once (a downbeat and a beat). */
export function setClickSound(sound: ClickSound): void {
  setPractice({ clickSound: sound });
  player.previewClick(sound, store.get().practice.clickVolume);
}

/** The metronome's volume, 0 to 1.5. */
export function setClickVolume(volume: number): void {
  setPractice({ clickVolume: clampClickVolume(volume) });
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
