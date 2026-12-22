/**
 * Guitar techniques in playback: what each technique does to the notes the timeline plays. Bends
 * and slides in or out become a pitch curve, a slide to the next note a glide, hammer-ons and
 * pull-offs (and the notes after a legato slide, and tapped notes) sound without a new pick attack,
 * palm-muted notes are short and dark, dead notes a click, harmonics a bell-like tone at the
 * harmonic's pitch, vibrato an LFO on the pitch, and let ring holds notes until the run ends.
 * synth.ts plays the PlayNote fields set here.
 */
import { fretEvent, type Tuning } from '../model/guitar';
import { bendCurve, harmonicMidi, slideCurve, VIBRATO_CENTS } from '../model/guitarTech';
import { GHOST_LEVEL } from '../model/percussion';
import type { NoteEvent, Pitch } from '../model/types';
import type { PlayNote } from './timeline';

/** How much of its written length a palm-muted note sounds, and at most how long. */
const MUTE_LENGTH = 0.45;
const MUTE_MAX = 0.35;
/** A dead note's click. */
const DEAD_LENGTH = 0.07;

/** One voice of a guitar part, event by event in playing order. */
export class GuitarVoice {
  private prev: NoteEvent | null = null;
  private ringing: PlayNote[] = [];
  private lastEnd = 0;

  constructor(
    private tuning: Tuning,
    private midi: (p: Pitch) => number,
  ) {}

  /** The voice jumped (a repeat or a jump): nothing carries over. */
  reset(): void {
    this.prev = null;
    this.ringing = [];
  }

  /**
   * Shape the notes just made for `ev` (in pitch order, as `ev.pitches`). `fresh` is false for a note
   * tied in from the one before (it keeps what it had). `time` and `end` are when the event starts and
   * ends, `next` is the next event in the voice.
   */
  event(ev: NoteEvent, notes: PlayNote[], time: number, end: number, next: NoteEvent | null, fresh: boolean): void {
    this.lastEnd = end;
    // Let ring: the notes of a run ring on until an event without it starts.
    if (!ev.gtr?.ring && this.ringing.length) {
      for (const n of this.ringing) n.dur = Math.max(n.dur, time - n.time);
      this.ringing = [];
    }
    const prev = this.prev;
    this.prev = ev;
    const g = ev.gtr;
    if (!fresh || !ev.pitches.length || !notes.length) return;
    const legato = (prev?.pitches.length && (prev.gtr?.hopo || prev.gtr?.slide === 'legato')) || g?.tap;
    if (legato) {
      for (const n of notes) {
        n.legato = true;
        n.gain *= 0.8;
      }
    }
    if (!g && !ev.harmonic) return;
    if (g?.ghost) for (const n of notes) n.gain *= GHOST_LEVEL;
    if (g?.dead) {
      for (const n of notes) {
        n.dead = true;
        n.dur = DEAD_LENGTH;
      }
      return;
    }
    if (g?.pm) {
      for (const n of notes) {
        n.muted = true;
        n.dur = Math.min(n.dur * MUTE_LENGTH, MUTE_MAX);
        n.gain *= 0.85;
      }
    }
    // Harmonics: the pitch the string's harmonic sounds, bell-like.
    if (ev.harmonic || g?.artificial) {
      const places = fretEvent(ev, this.tuning);
      const n6 = this.tuning.strings.length;
      notes.forEach((n, i) => {
        const pos = places[i];
        // Quarter-tones: the fret is the semitone below, so the rest of the pitch goes back on.
        if (pos) n.midi = harmonicMidi(this.tuning.strings[n6 - pos.string], pos.fret, !!g?.artificial) + (n.midi - Math.floor(n.midi));
        else n.midi += 12;
        n.bell = true;
      });
    }
    const curve = g?.bend ? bendCurve(g) : slideCurve(g);
    if (curve.length) for (const n of notes) n.bend = curve;
    if (g?.vibrato) for (const n of notes) n.vibrato = VIBRATO_CENTS[g.vibrato];
    // A slide to the next note: the pitch moves over the second half of the note, from the top down.
    if (g?.slide && next?.pitches.length) {
      notes.forEach((n, k) => {
        const partner = next.pitches[Math.max(0, next.pitches.length - notes.length + k)];
        n.glide = { to: this.midi(partner), start: n.dur * 0.55 };
      });
    }
    if (g?.ring) {
      for (const n of notes) this.ringing.push(n);
    }
  }

  /** The voice ended: notes still ringing ring to the end of its last event. */
  finish(): void {
    for (const n of this.ringing) n.dur = Math.max(n.dur, this.lastEnd - n.time);
    this.ringing = [];
  }
}
