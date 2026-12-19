/**
 * Lines and ornaments in playback: rolled chords (arpeggios), mordents, turns and trills (quick
 * note groups at the start of a note), breath marks and caesuras (a little silence at its end), and
 * jazz falls, doits, scoops and plops (slides). Worked out after the timeline is built, so a note
 * tied over several events is decorated once, at its real length.
 */
import { midi } from '../model/pitch';
import { neighbour, ornamentGroup } from '../model/lines';
import type { Articulation, Pitch } from '../model/types';
import type { PlayNote } from './timeline';

/** What one note or chord asks for: `notes` are its sounding notes (top one last after sorting). */
export interface Decoration {
  notes: PlayNote[];
  /** The top pitch, as written, for ornaments and trills. */
  top: Pitch;
  marks: Articulation[];
  key: number;
  /** Under a trill line or with a trill mark, and the trill's accidental. */
  trill: boolean;
  trillAlter?: number;
  /** The chord starts here (not tied in): ornaments, trills and scoops play. */
  attack: boolean;
  /** The note ends here (not tied on): breaths, caesuras, falls and doits play. */
  release: boolean;
}

/** A chord to roll: its notes (from every staff of the instrument), bottom to top unless `down`. */
export interface Roll {
  notes: PlayNote[];
  down: boolean;
}

/** Time between the notes of a rolled chord, at most. */
export const ROLL_STEP = 0.04;
/** Length of each note of a mordent or turn, at most. */
export const ORNAMENT_NOTE = 0.075;
/** Length of each note of a trill. */
export const TRILL_NOTE = 0.07;

/** Spread each chord's notes out from the bottom (or the top). Each note still ends where it did. */
export function rollChords(rolls: Roll[]): void {
  for (const roll of rolls) {
    const list = [...new Set(roll.notes)].sort((a, b) => (roll.down ? b.midi - a.midi : a.midi - b.midi));
    if (list.length < 2) continue;
    const shortest = Math.min(...list.map((n) => n.dur));
    const step = Math.min(ROLL_STEP, (shortest * 0.6) / (list.length - 1));
    list.forEach((n, i) => {
      n.time += i * step;
      n.dur -= i * step;
    });
  }
}

function extra(from: PlayNote, time: number, dur: number, pitch: number, glide?: PlayNote['glide']): PlayNote {
  const n: PlayNote = { time, dur, midi: pitch, timbre: from.timbre, gain: from.gain };
  if (from.pizz) n.pizz = true;
  if (from.instrument) n.instrument = from.instrument;
  if (glide) n.glide = glide;
  return n;
}

/** Play every decoration; new notes are added to `out`. */
export function decorate(decorations: Decoration[], out: PlayNote[]): void {
  for (const d of decorations) {
    if (!d.notes.length) continue;
    const has = (m: Articulation) => d.marks.includes(m);
    const top = d.notes.reduce((a, b) => (b.midi > a.midi ? b : a));
    if (d.release) {
      // A breath or caesura leaves a gap before whatever comes next.
      const gap = has('caesura') ? (n: PlayNote) => Math.min(0.35, n.dur * 0.4) : has('breath') ? (n: PlayNote) => Math.min(0.15, n.dur * 0.3) : null;
      if (gap) for (const n of d.notes) n.dur = Math.max(0.04, n.dur - gap(n));
      // A fall drops away and a doit rises at the end of the note.
      if (has('fall') || has('doit')) for (const n of d.notes) n.glide = { to: n.midi + (has('fall') ? -5 : 5), start: n.dur * 0.55 };
    }
    if (!d.attack) continue;
    // A scoop slides up into the note, a plop falls into it from above.
    if (has('scoop') || has('plop')) {
      for (const n of d.notes) {
        const s = Math.min(0.1, n.dur * 0.3);
        const from = n.midi + (has('scoop') ? -3 : 4);
        out.push(extra(n, n.time, s, from, { to: n.midi, start: 0 }));
        n.time += s;
        n.dur -= s;
      }
    }
    // Mordents and turns: quick notes on the beat, then the top note carries on.
    const orn = d.marks.find((m) => m === 'mordent' || m === 'invmordent' || m === 'turn' || m === 'invturn');
    if (orn) {
      const group = ornamentGroup(orn, d.top, d.key);
      const g = Math.min(ORNAMENT_NOTE, top.dur / (group.length + 1.5));
      group.forEach((p, i) => out.push(extra(top, top.time + i * g, g * 0.95, midi(p))));
      top.time += group.length * g;
      top.dur -= group.length * g;
    }
    // A trill alternates the note with the one above, all through the note.
    if (d.trill && !orn) {
      const upper = midi(neighbour(d.top, 1, d.key, d.trillAlter));
      const count = Math.floor(top.dur / TRILL_NOTE);
      if (count >= 3) {
        const step = top.dur / count;
        for (let i = 1; i < count; i++) out.push(extra(top, top.time + i * step, step * 0.95, i % 2 ? upper : top.midi));
        top.dur = step * 0.95;
      }
    }
  }
}
