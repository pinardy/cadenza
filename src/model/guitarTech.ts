/**
 * Guitar techniques on notes: bends, slides, hammer-ons and pull-offs, tapping, palm mutes, let
 * ring, vibrato, harmonics, dead and ghost notes, and the string each note of a chord is played on.
 * They live in `NoteEvent.gtr` (see types.ts). Pure: no DOM.
 *
 * Marks between two notes (a slide, a hammer-on or pull-off) sit on the first note, like a
 * glissando, and reach the very next note in the voice. Palm mute and let ring are set note by
 * note; a run of notes that carry one is drawn as one line (P.M. - - - -).
 */
import type { EditResult } from './edit';
import { capoTuning } from './chordView';
import { fretEvent, fretOptions, isFretted, tuningOf, type Tuning } from './guitar';
import { nextInVoice } from './gliss';
import { midi } from './pitch';
import { clone, lane, locate, fork, ownMeasure } from './score';
import type { GuitarTech, NoteEvent, Part, Score, Selection } from './types';

/** What each guitar key does (and the argument of the guitarTech command). */
export type GuitarKey = 'bend' | 'release' | 'slide' | 'slideInOut' | 'hopo' | 'tap' | 'vibrato' | 'harmonic' | 'pm' | 'ring' | 'dead' | 'ghost' | 'position';

/** How a bend's amount is written over the arrow. */
export const BEND_LABELS: Record<number, string> = { 1: '½', 2: 'full', 3: '1½', 4: '2' };

/** The slide-in and slide-out kinds in the order the key steps through them. */
const SLIDE_INOUT: { slideIn?: GuitarTech['slideIn']; slideOut?: GuitarTech['slideOut'] }[] = [
  {},
  { slideIn: 'below' },
  { slideIn: 'above' },
  { slideOut: 'down' },
  { slideOut: 'up' },
];

/** Drop the techniques object when nothing is left in it. */
function tidy(ev: NoteEvent): void {
  if (!ev.gtr) return;
  for (const k of Object.keys(ev.gtr) as (keyof GuitarTech)[]) if (ev.gtr[k] === undefined) delete ev.gtr[k];
  if (!Object.keys(ev.gtr).length) delete ev.gtr;
}

/**
 * Step `ev`'s technique for `key` on to the next state, worked out from `from` (the event itself,
 * or the first note of a passage so that every note of it ends up the same).
 */
export function stepTech(ev: NoteEvent, key: Exclude<GuitarKey, 'position'>, from: NoteEvent = ev): void {
  const was: GuitarTech = from.gtr ?? {};
  const g: GuitarTech = { ...(ev.gtr ?? {}) };
  ev.gtr = g;
  switch (key) {
    case 'bend': {
      const semis = was.bend?.semis ?? 0;
      if (semis >= 4) delete g.bend;
      else g.bend = { ...(was.bend ?? {}), semis: (semis + 1) as 1 | 2 | 3 | 4 };
      break;
    }
    case 'release': {
      // Plain bend, bend and release, pre-bend, pre-bend and release, then plain again.
      const b = was.bend ?? { semis: 2 as const };
      const order = [
        [false, false],
        [false, true],
        [true, false],
        [true, true],
      ];
      const at = order.findIndex(([pre, rel]) => !!b.pre === pre && !!b.release === rel);
      const [pre, release] = was.bend ? order[(at + 1) % order.length] : order[1];
      g.bend = { semis: b.semis, ...(pre ? { pre: true } : {}), ...(release ? { release: true } : {}) };
      break;
    }
    case 'slide':
      g.slide = was.slide === undefined ? 'shift' : was.slide === 'shift' ? 'legato' : undefined;
      break;
    case 'slideInOut': {
      const at = SLIDE_INOUT.findIndex((s) => s.slideIn === was.slideIn && s.slideOut === was.slideOut);
      const next = SLIDE_INOUT[(at + 1) % SLIDE_INOUT.length];
      g.slideIn = next.slideIn;
      g.slideOut = next.slideOut;
      break;
    }
    case 'vibrato':
      g.vibrato = was.vibrato === undefined ? 'normal' : was.vibrato === 'normal' ? 'wide' : undefined;
      break;
    case 'harmonic': {
      // None, natural (the small circle strings use too), artificial, none.
      const state = was.artificial ? 2 : from.harmonic ? 1 : 0;
      const next = (state + 1) % 3;
      if (next === 1) ev.harmonic = true;
      else delete ev.harmonic;
      g.artificial = next === 2 ? true : undefined;
      break;
    }
    case 'hopo':
    case 'tap':
    case 'pm':
    case 'ring':
    case 'dead':
    case 'ghost':
      g[key] = was[key] ? undefined : true;
      break;
  }
  tidy(ev);
}

/** Whether `key`'s technique is on the event (for lighting keys). */
export function hasTech(ev: NoteEvent | null | undefined, key: GuitarKey): boolean {
  if (!ev) return false;
  const g = ev.gtr ?? {};
  switch (key) {
    case 'bend':
      return !!g.bend;
    case 'release':
      return !!(g.bend?.pre || g.bend?.release);
    case 'slideInOut':
      return !!(g.slideIn || g.slideOut);
    case 'harmonic':
      return !!(g.artificial || ev.harmonic);
    case 'position':
      return !!g.strings;
    default:
      return !!g[key];
  }
}

/** The string set for each note of a chord in turn: the next way to play it on the neck. */
export function stepPosition(ev: NoteEvent, tuning: Tuning): void {
  const options = fretOptions(ev.pitches, tuning);
  if (options.length < 2) return;
  const now = fretEvent(ev, tuning).map((p) => p?.string ?? 0);
  const at = options.findIndex((o) => o.every((p, i) => p.string === now[i]));
  const next = options[(at + 1) % options.length];
  delete ev.stringNo;
  const g: GuitarTech = { ...(ev.gtr ?? {}) };
  // Back to the first (the one worked out): nothing to keep.
  if (next === options[0]) delete g.strings;
  else g.strings = next.map((p) => p.string);
  ev.gtr = g;
  tidy(ev);
}

/** Change the technique for `key` on the selected note (`capo`: the capo its tablature shows). Null when it is not a note. */
export function toggleTech(src: Score, sel: Selection, key: GuitarKey, capo = 0): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !loc.event.pitches.length) return null;
  const score = fork(src);
  const part = score.parts[loc.partIdx];
  const ev = lane(ownMeasure(score, loc.partIdx, loc.measureIdx), loc.voice)[loc.eventIdx];
  if (key === 'position') {
    if (!isFretted(part.instrument)) return null;
    const before = JSON.stringify(ev.gtr ?? null);
    stepPosition(ev, capoTuning(tuningOf(part), capo));
    if (JSON.stringify(ev.gtr ?? null) === before) return null;
  } else stepTech(ev, key);
  return { score, selection: sel };
}

/** The same technique on every note of a passage (worked out from its first note). */
export function techOnAll(events: NoteEvent[], key: Exclude<GuitarKey, 'position'>): void {
  const notes = events.filter((e) => e.pitches.length);
  if (!notes.length) return;
  const first = clone(notes[0]);
  for (const e of notes) stepTech(e, key, first);
}

// --- Between two notes ---------------------------------------------------------------------------

/** The highest MIDI note of an event. */
function topMidi(ev: NoteEvent): number {
  return Math.max(...ev.pitches.map(midi));
}

/** H (hammer-on) when the next note is higher, P (pull-off) when lower; null when it can't be one. */
export function hopoLetter(from: NoteEvent, to: NoteEvent | null | undefined): 'H' | 'P' | null {
  if (!to?.pitches.length || !from.pitches.length) return null;
  const a = topMidi(from);
  const b = topMidi(to);
  return b > a ? 'H' : b < a ? 'P' : null;
}

/** The note a slide or hammer-on from bar `m`, index `i` of a voice goes to (null when a rest or nothing follows). */
export function techTarget(part: Part, voice: 1 | 2 | 3 | 4, m: number, i: number): NoteEvent | null {
  const ev = lane(part.measures[m], voice)[i];
  if (!ev?.gtr?.slide && !ev?.gtr?.hopo) return null;
  const next = nextInVoice(part, voice, m, i);
  return next?.pitches.length ? next : null;
}

// --- Playback ---------------------------------------------------------------------------------------

/** One point of a pitch curve: `at` is a fraction of the note's length, `semis` the offset from its pitch. */
export interface BendPoint {
  at: number;
  semis: number;
}

/**
 * How a bent note's pitch moves: up to the bend over the first fifth of the note (or already up for
 * a pre-bend), and back down over the second half when it is released.
 */
export function bendCurve(tech: GuitarTech | undefined): BendPoint[] {
  const b = tech?.bend;
  if (!b) return [];
  const up = b.semis;
  const points: BendPoint[] = b.pre ? [{ at: 0, semis: up }] : [{ at: 0, semis: 0 }, { at: 0.08, semis: 0 }, { at: 0.3, semis: up }];
  if (b.release) points.push({ at: 0.5, semis: up }, { at: 0.8, semis: 0 });
  return points;
}

/** Slide in (a fifth below or above, gone by the first tenth of the note) and slide out (falling or rising away at the end). */
export function slideCurve(tech: GuitarTech | undefined): BendPoint[] {
  const out: BendPoint[] = [];
  if (tech?.slideIn) out.push({ at: 0, semis: tech.slideIn === 'below' ? -5 : 5 }, { at: 0.12, semis: 0 });
  if (tech?.slideOut) out.push({ at: out.length ? 0.6 : 0, semis: 0 }, { at: 0.6, semis: 0 }, { at: 1, semis: tech.slideOut === 'down' ? -7 : 7 });
  return out;
}

/**
 * The pitch a harmonic sounds. A natural harmonic at fret 12 sounds the octave of the open string,
 * at fret 7 (or 19) the twelfth, at fret 5 two octaves, at fret 4 or 9 the third above that, at
 * fret 3 the fifth above that; elsewhere, and for an artificial harmonic, an octave over the fretted note.
 */
export function harmonicMidi(open: number, fret: number, artificial = false): number {
  if (!artificial) {
    const nodes: Record<number, number> = { 12: 12, 24: 24, 7: 19, 19: 19, 5: 24, 4: 28, 9: 28, 16: 28, 3: 31 };
    if (nodes[fret] !== undefined) return open + nodes[fret];
  }
  return open + fret + 12;
}

/** How wide vibrato is, in cents either way. */
export const VIBRATO_CENTS = { normal: 22, wide: 55 } as const;

/** Runs of consecutive notes (rests break them) that carry palm mute or let ring, as first and last index. */
export function techRuns(events: NoteEvent[], kind: 'pm' | 'ring'): [number, number][] {
  const runs: [number, number][] = [];
  let start = -1;
  events.forEach((ev, i) => {
    const on = !!ev.gtr?.[kind] && ev.pitches.length > 0;
    if (on && start < 0) start = i;
    if (!on && start >= 0) {
      runs.push([start, i - 1]);
      start = -1;
    }
  });
  if (start >= 0) runs.push([start, events.length - 1]);
  return runs;
}
