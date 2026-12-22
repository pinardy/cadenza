/**
 * Four-part harmony: write alto, tenor and bass under a melody from chord symbols.
 *
 * On every beat where the tune moves or the chord changes, all sensible ways to space the chord
 * under the tune are listed and priced (range, spacing, doubling, missing notes, inversion). A beam
 * search then finds the cheapest path from one to the next: consecutive fifths and octaves cost so
 * much that they appear only when nothing else is possible; leaps, overlapping voices, leading
 * notes that do not rise and sevenths that do not fall cost less. The same input always gives the
 * same parts.
 *
 * Nothing written is ever replaced: the parts go on new staves, on staves that are empty in the
 * passage, or into the free voices of a two-staff instrument.
 *
 * Pure. Pitches are concert pitch. The chords come from harmonise.ts or from the score.
 */
import { playedRepeats } from './barRepeats';
import { chordMarks } from './chordplay';
import { chordTones, parseChord, pitchClass } from './chords';
import { barOffset, eventTicks, GRID } from './durations';
import { applyMoment, buildMeasure, hasMoment, type RawNote } from './edit';
import { pulsesOf, type Melody, type MelodyNote, type PlacedChord } from './harmonise';
import { instrumentById } from './instruments';
import { keyAlter, spellMidi } from './pitch';
import { absTick, posAt, type Range } from './range';
import { adopt, barTimeAt, capacityAt, emptyMeasure, fork, keyAt, makeParts, ownMeasure, ownPart, readingBars, uid } from './score';
import { checkPartWriting, INSTRUMENT_RANGES, isHarmonyPart, tonicOf } from './theory';
import type { NoteEvent, Part, Pitch, Score, Step, VoiceNo } from './types';
import { EXTRA_VOICES, setVoiceEvents, voiceEvents, voicesOf } from './voices';

const mod = (n: number, m: number) => ((n % m) + m) % m;
const STEPS: readonly Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

/** Alto, tenor and bass, the order of every triple here. */
export type LowerVoice = 0 | 1 | 2;
export const LOWER_NAMES = ['Alto', 'Tenor', 'Bass'] as const;

/** Usual choral ranges, a little inside what the checker allows (MIDI notes). */
const CHORAL: [number, number][] = [
  [55, 74],
  [48, 67],
  [40, 62],
];
/** Where each voice is most at home: outside it, notes cost a little more. */
const HOME: [number, number][] = [
  [58, 70],
  [51, 64],
  [43, 57],
];

/** `melody`: the parts move with the tune, as in a hymn. `held`: each chord is held until the next. */
export type PartRhythm = 'melody' | 'held';

// --- Chords as the part writer reads them -----------------------------------------------------------

type Role = 'root' | 'third' | 'fifth' | 'seventh' | 'colour' | 'bass';

interface Tone {
  pc: number;
  letter: number;
  alter: number;
  role: Role;
  /** Wants to rise a semitone (a leading note) or fall a step (a seventh). */
  pull: 'up' | 'down' | null;
}

interface Voiced {
  text: string;
  root: number;
  tones: Tone[];
  /** The tones that may be the lowest note, with what each costs. */
  basses: { tone: Tone; cost: number }[];
  major: boolean;
  minor: boolean;
  diminished: boolean;
  seventh: boolean;
}

/** Read a chord symbol for writing parts in a key signature; null for N.C. and text that is not a chord. */
function readChord(text: string, key: number): Voiced | null {
  const name = parseChord(text);
  const shape = name && chordTones(name.quality);
  if (!name || !shape) return null;
  const root = pitchClass(name.root, name.alter);
  const rootLetter = STEPS.indexOf(name.root);
  const tones: Tone[] = [];
  const add = (semis: number, letters: number, role: Role) => {
    const pc = mod(root + semis, 12);
    if (tones.some((t) => t.pc === pc)) return;
    const letter = mod(rootLetter + letters, 7);
    const alter = mod(pc - pitchClass(STEPS[letter], 0) + 6, 12) - 6;
    // Past a double sharp or flat, the plain spelling of the key.
    if (Math.abs(alter) > 2) {
      const plain = spellMidi(60 + pc, key);
      tones.push({ pc, letter: STEPS.indexOf(plain.step), alter: plain.alter, role, pull: null });
    } else tones.push({ pc, letter, alter, role, pull: null });
  };
  const { third, fifth, seventh, colours } = shape;
  const diminished = third === 3 && fifth === 6;
  add(0, 0, 'root');
  if (third !== null) add(third, third === 2 ? 1 : third === 5 ? 3 : 2, 'third');
  if (fifth !== null) add(fifth, 4, 'fifth');
  if (seventh !== null) add(seventh, seventh === 9 && !(diminished && /dim|°|o/.test(name.quality)) ? 5 : 6, 'seventh');
  for (const c of colours) add(c, c <= 15 ? 1 : c <= 18 ? 3 : 5, 'colour');

  // Leading notes: the third of a dominant, or the root of a diminished chord a semitone under a key note.
  const major = tonicOf(key, false);
  const doh = pitchClass(major.step, major.alter);
  const leads = (t: Tone) => t.pc === mod(doh - 1, 12) || t.pc === mod(doh + 8, 12) || t.alter !== keyAlter(STEPS[t.letter], key);
  for (const t of tones) {
    if (t.role === 'third' && third === 4 && (seventh === 10 || leads(t))) t.pull = 'up';
    if (t.role === 'root' && diminished && leads(t)) t.pull = 'up';
    if (t.role === 'seventh' && seventh !== 9) t.pull = 'down';
    if (t.role === 'seventh' && diminished) t.pull = 'down';
  }

  const basses: Voiced['basses'] = [];
  if (name.bass) {
    const pc = pitchClass(name.bass.step, name.bass.alter);
    let tone = tones.find((t) => t.pc === pc);
    if (!tone) {
      tone = { pc, letter: STEPS.indexOf(name.bass.step), alter: name.bass.alter, role: 'bass', pull: null };
      tones.push(tone);
    }
    basses.push({ tone, cost: 0 });
  } else {
    for (const tone of tones) {
      // The bass may take the third for a smoother line. Diminished triads sound best that way.
      if (tone.role === 'root') basses.push({ tone, cost: diminished && seventh === null ? 2.5 : 0 });
      else if (tone.role === 'third' && (third === 3 || third === 4)) basses.push({ tone, cost: diminished && seventh === null ? 0 : 1.1 });
      else if (tone.role === 'fifth' && seventh !== null) basses.push({ tone, cost: 3.5 });
      else if (tone.role === 'seventh' && tone.pull) basses.push({ tone, cost: 3.5 });
    }
  }
  return { text, root, tones, basses, major: third === 4, minor: third === 3 && !diminished, diminished, seventh: seventh !== null };
}

// --- When the parts move -----------------------------------------------------------------------------

/** One chord to space: from `start` until the parts move again (or rest). */
interface Moment {
  start: number;
  end: number;
  chord: Voiced;
  /** The tune: at the start, its last note before, at the moment before this one, and its lowest note while this chord is held. */
  sop: MelodyNote | null;
  sopBefore: number | null;
  sopEarlier: number | null;
  sopLow: number;
  /** The parts rested just before this. */
  gap: boolean;
  /** A phrase begins or closes here. */
  opens: boolean;
  close: number;
  last: boolean;
}

function momentsOf(score: Score, melody: Melody, chords: PlacedChord[], rhythm: PartRhythm): Moment[] {
  const read = new Map<string, Voiced | null>();
  const chordAt = (t: number): { chord: Voiced | null; span: PlacedChord } | null => {
    let span = chords[0];
    for (const c of chords) if (c.start <= t) span = c;
    if (!span) return null;
    const key = keyAt(score, posAt(score, t).bar);
    const id = `${span.text}|${key}`;
    if (!read.has(id)) read.set(id, readChord(span.text, key));
    return { chord: read.get(id) ?? null, span };
  };
  const { notes } = melody;
  const soundingAt = (t: number) => notes.find((n) => n.start <= t && t < n.end) ?? null;
  const starts = new Set<number>();
  for (const c of chords) if (c.start % GRID === 0 && c.start < melody.end) starts.add(Math.max(c.start, melody.start));
  if (rhythm === 'melody') {
    const beats = new Set<number>();
    let barStart = absTick(score, melody.range.fromBar, 0);
    for (let m = melody.range.fromBar; m <= melody.range.toBar; m++) {
      const time = barTimeAt(score, m);
      for (const p of pulsesOf(time)) beats.add(barStart + p - barOffset(time));
      barStart += capacityAt(score, m);
    }
    for (const n of notes) if (beats.has(n.start)) starts.add(n.start);
  } else starts.add(notes[0].start);
  // The parts come in with the tune and stop with its last note.
  const lastNote = notes[notes.length - 1];
  let points = [...starts].filter((t) => t >= melody.start && t < lastNote.end).sort((a, b) => a - b);
  points = points.filter((t) => t % GRID === 0 && (rhythm === 'held' ? t >= notes[0].start : !!soundingAt(t)));
  const out: Moment[] = [];
  points.forEach((start, i) => {
    let end = Math.min(points[i + 1] ?? lastNote.end, lastNote.end);
    if (rhythm === 'melody') {
      // Rest with the tune.
      for (const n of notes) {
        if (n.end <= start || n.start >= end) continue;
        const next = notes[notes.indexOf(n) + 1];
        if (n.end < end && (!next || next.start > n.end)) end = n.end;
      }
    }
    end = Math.ceil(end / GRID) * GRID;
    const here = chordAt(start);
    if (!here?.chord || end <= start) return;
    const under = notes.filter((n) => n.start < end && n.end > start);
    const prev = out[out.length - 1];
    const gap = !prev || prev.end < start;
    const before = notes.filter((n) => n.start < start).pop();
    const sop = soundingAt(start);
    out.push({
      start,
      end,
      chord: here.chord,
      sop,
      sopBefore: before?.midi ?? null,
      sopEarlier: prev && !gap ? (prev.sop?.midi ?? null) : null,
      sopLow: under.length ? Math.min(...under.map((n) => n.midi)) : 127,
      gap,
      opens: !prev || prev.close > 0,
      close: Math.max(0, ...under.map((n) => n.close)),
      last: false,
    });
  });
  if (out.length) out[out.length - 1].last = true;
  return out;
}

// --- Spacing one chord --------------------------------------------------------------------------------------

interface Spacing {
  /** Alto, tenor, bass. */
  notes: [number, number, number];
  tones: [Tone, Tone, Tone];
  cost: number;
}

const outside = (n: number, [lo, hi]: [number, number]) => (n < lo ? lo - n : n > hi ? n - hi : 0);

/** The most ways of spacing a chord that are carried through the search. */
const KEEP = 70;
/** The most paths kept at each step. */
const BEAM = 45;

function spacingsOf(m: Moment, ranges: [number, number][]): Spacing[] {
  const { chord, sop } = m;
  const upper = chord.tones.filter((t) => t.role !== 'bass');
  const within = (tones: Tone[], [lo, hi]: [number, number]): { n: number; tone: Tone }[] => {
    const out: { n: number; tone: Tone }[] = [];
    for (let n = lo; n <= hi; n++) {
      const tone = tones.find((t) => t.pc === mod(n, 12));
      if (tone) out.push({ n, tone });
    }
    return out;
  };
  const altos = within(upper, ranges[0]);
  const tenors = within(upper, ranges[1]);
  const basses = within(chord.basses.map((b) => b.tone), ranges[2]);
  const bassCost = new Map(chord.basses.map((b) => [b.tone, b.cost]));
  const sopTone = sop ? (chord.tones.find((t) => t.pc === mod(sop.midi, 12)) ?? null) : null;
  const has = (role: Role) => upper.some((t) => t.role === role);
  const fifthMatters = chord.diminished || (!chord.seventh && upper.length <= 3);
  const make = (roof: number): Spacing[] => {
    const out: Spacing[] = [];
    for (const a of altos) {
      if (a.n > roof) break;
      for (const t of tenors) {
        if (t.n > a.n) break;
        for (const b of basses) {
          if (b.n > t.n) break;
          const tones: [Tone, Tone, Tone] = [a.tone, t.tone, b.tone];
          let cost = bassCost.get(b.tone) ?? 0;
          // Which notes of the chord sound, and how often.
          const count = (role: Role) => Number(a.tone.role === role) + Number(t.tone.role === role) + Number(b.tone.role === role) + Number(sopTone?.role === role);
          if (has('third') && !count('third')) cost += 9;
          if (has('seventh') && !count('seventh')) cost += 5;
          if (!count('root')) cost += chord.seventh ? 5 : 12;
          if (has('fifth') && !count('fifth')) cost += fifthMatters ? 1.6 : 0.3;
          if (has('colour') && !count('colour')) cost += 0.8;
          for (const tone of upper) {
            const times = Number(a.tone === tone) + Number(t.tone === tone) + Number(b.tone === tone) + Number(sopTone === tone);
            if (times < 2) continue;
            if (tone.pull) cost += 15;
            else if (tone.role === 'third') cost += (chord.minor ? 0.6 : chord.diminished ? 0 : b.tone === tone ? 2.4 : 1.5) * (times - 1);
            else if (tone.role === 'fifth') cost += chord.diminished ? 1 : 0.5 * (times - 1);
            else if (tone.role === 'colour') cost += 2.5;
            else if (times > 2) cost += 1.5 * (times - 2);
          }
          // Spacing: at most an octave between the upper voices, the bass free to stand apart.
          if (sop) {
            const top = sop.midi - a.n;
            if (top > 12) cost += 2.5 + 0.6 * (top - 12);
            if (a.n > m.sopLow) cost += 10;
            else if (top === 0) cost += 1.2;
            // A note of the tune from outside the chord, right beside the note it leans on.
            if (!sopTone && (top === 1 || mod(sop.midi - t.n, 12) === 1)) cost += top === 1 ? 2 : 0.8;
          }
          const mid = a.n - t.n;
          if (mid > 12) cost += 4 + 0.8 * (mid - 12);
          else if (mid === 0) cost += 1.2;
          const low = t.n - b.n;
          if (low > 19) cost += 1 + 0.4 * (low - 19);
          else if (low === 0) cost += 1.5;
          else if (low < 5 && b.n < 50) cost += 1.2;
          cost += 0.25 * (outside(a.n, HOME[0]) + outside(t.n, HOME[1])) + 0.2 * outside(b.n, HOME[2]);
          // Phrases open and close with the chord's root in the bass; the last chord always does.
          if (b.tone.role !== 'root' && chord.basses.length > 1) cost += m.last ? 9 : m.close > 0 ? 2.5 * m.close : m.opens ? 1 : 0;
          out.push({ notes: [a.n, t.n, b.n], tones, cost });
        }
      }
    }
    return out;
  };
  let list = make(Math.min(m.sopLow, sop?.midi ?? 127));
  // The tune is too low for three parts under it here: let the alto cross it rather than leave a hole.
  if (!list.length) list = make(127);
  return list.sort((x, y) => x.cost - y.cost || y.notes[0] - x.notes[0] || y.notes[1] - x.notes[1] || y.notes[2] - x.notes[2]).slice(0, KEEP);
}

// --- From one chord to the next ---------------------------------------------------------------------------------

/** Cost of an inner part's leap, by semitones. */
const INNER_LEAP = [0, 0.35, 0.35, 1, 1.1, 1.9, 5, 3, 5, 6, 8, 9, 6];
const BASS_LEAP = [0.25, 0.2, 0.2, 0.6, 0.6, 0.6, 3.2, 0.8, 2.4, 2.6, 6, 7, 1];

const PARALLEL = 60;

/** Do two voices make consecutive fifths or octaves (or unisons), as the part-writing check counts them? */
function parallel(a0: number, b0: number, a1: number, b1: number): boolean {
  if (a0 === a1 || b0 === b1) return false;
  const now = mod(a1 - b1, 12);
  return (now === 0 && mod(a0 - b0, 12) === 0) || (mod(Math.abs(a1 - b1), 12) === 7 && mod(Math.abs(a0 - b0), 12) === 7);
}

const letterIndex = (n: number, t: Tone) => Math.floor((n - t.alter) / 12) * 7 + t.letter;

function moveCost(p: Spacing, from: Moment, q: Spacing, to: Moment): number {
  let cost = 0;
  const sameChord = from.chord.text === to.chord.text;
  const calm = to.gap ? 0.4 : 1;
  for (let v = 0; v < 3; v++) {
    const a = p.notes[v];
    const b = q.notes[v];
    const d = Math.abs(b - a);
    cost += calm * (d > 12 ? 8 + d - 12 : (v === 2 ? BASS_LEAP : INNER_LEAP)[d]);
    // Augmented seconds are awkward to sing.
    if (d === 3 && Math.abs(letterIndex(b, q.tones[v]) - letterIndex(a, p.tones[v])) === 1) cost += 6 * calm;
  }
  // Consecutive fifths and octaves: between the parts, and with the tune. A rest between hardly hides them.
  const [a0, t0, b0] = p.notes;
  const [a1, t1, b1] = q.notes;
  const s1 = to.sop?.midi;
  if (parallel(a0, t0, a1, t1)) cost += PARALLEL;
  if (parallel(a0, b0, a1, b1)) cost += PARALLEL;
  if (parallel(t0, b0, t1, b1)) cost += PARALLEL;
  if (s1 !== undefined && to.sopBefore !== null) for (let v = 0; v < 3; v++) if (parallel(to.sopBefore, p.notes[v], s1, q.notes[v])) cost += PARALLEL;
  if (!to.gap) {
    if (s1 !== undefined) {
      // From beat to beat they are heard too, across a passing note between.
      if (to.sopEarlier !== null && to.sopEarlier !== to.sopBefore) for (let v = 0; v < 3; v++) if (parallel(to.sopEarlier, p.notes[v], s1, q.notes[v])) cost += 7;
      const before = to.sopBefore ?? to.sopEarlier;
      if (before !== null) {
        const up = Math.sign(s1 - before);
        const bass = Math.sign(b1 - b0);
        // Hidden fifths and octaves: the outer parts leap the same way into one.
        if (up && up === bass && Math.abs(s1 - before) > 2 && (mod(s1 - b1, 12) === 7 || mod(s1 - b1, 12) === 0)) cost += 5;
        if (up && up === bass && Math.sign(a1 - a0) === up && Math.sign(t1 - t0) === up) cost += 1.8;
        if (up && bass && up !== bass) cost -= 0.3;
        // A part passes where its neighbour just was.
        if (a1 > before) cost += 2;
        if (s1 < a0) cost += 1.5;
      }
    }
    if (t1 > a0 || a1 < t0) cost += 2;
    if (b1 > t0 || t1 < b0) cost += 2;
  }
  // Leading notes rise and sevenths fall when the chord changes; under one chord they stay where they are.
  if (sameChord) {
    for (let v = 0; v < 3; v++) if (p.tones[v].pull && p.notes[v] !== q.notes[v]) cost += v === 2 ? 3 : 0.8;
  } else {
    for (let v = 0; v < 3; v++) {
      const { pull } = p.tones[v];
      if (!pull) continue;
      const d = q.notes[v] - p.notes[v];
      if (pull === 'up') {
        const target = to.chord.tones.some((t) => t.pc === mod(p.notes[v] + 1, 12));
        if (!target) cost += Math.abs(d) <= 1 ? 0 : 1;
        // An inner part may drop to the fifth to fill the chord.
        else if (d !== 1) cost += v < 2 && (d === -4 || d === -3) ? 1.6 : d === 0 ? 2 : 6;
      } else {
        const target = to.chord.tones.some((t) => t.pc === mod(p.notes[v] - 1, 12) || t.pc === mod(p.notes[v] - 2, 12));
        if (!(d === -1 || d === -2 || d === 0)) cost += target ? 6 : 1.5;
      }
    }
    // F sharp in one part straight after F natural in another.
    for (let v = 0; v < 3; v++) {
      for (let w = 0; w < 3; w++) {
        const x = p.tones[v];
        const y = q.tones[w];
        if (v !== w && x.letter === y.letter && x.alter !== y.alter && q.notes[v] !== p.notes[v] - x.alter + y.alter) cost += 1.5;
      }
    }
  }
  return cost;
}

/** The parts under a melody: for each moment, the alto, tenor and bass. */
function voiceLead(moments: Moment[], ranges: [number, number][]): Spacing[] | null {
  type Path = { at: Spacing; total: number; back: Path | null };
  let paths: Path[] = [];
  for (let i = 0; i < moments.length; i++) {
    const options = spacingsOf(moments[i], ranges);
    if (!options.length) return null;
    if (!i) {
      paths = options.slice(0, BEAM).map((at) => ({ at, total: at.cost, back: null }));
      continue;
    }
    const next: Path[] = options.map((at) => {
      let total = Infinity;
      let back: Path | null = null;
      for (const p of paths) {
        // Cheapest first, and no move earns more than 0.3: nothing further on can win.
        if (p.total - 0.3 >= total) break;
        const cost = p.total + moveCost(p.at, moments[i - 1], at, moments[i]);
        if (cost < total - 1e-9) {
          total = cost;
          back = p;
        }
      }
      return { at, total: total + at.cost, back };
    });
    paths = next.map((p, k) => ({ p, k })).sort((x, y) => x.p.total - y.p.total || x.k - y.k).slice(0, BEAM).map((x) => x.p);
  }
  const out: Spacing[] = [];
  for (let p: Path | null = paths[0] ?? null; p; p = p.back) out.unshift(p.at);
  return out;
}

/** A note of one of the parts. */
export interface PartNote {
  start: number;
  end: number;
  pitch: Pitch;
}

const spell = (n: number, t: Tone): Pitch => ({ step: STEPS[t.letter], alter: t.alter, octave: Math.floor((n - t.alter) / 12) - 1 });

/** Alto, tenor and bass under a melody for the given chords, or a sentence saying why not. */
export function writeParts(score: Score, melody: Melody, chords: PlacedChord[], rhythm: PartRhythm = 'melody', ranges: [number, number][] = CHORAL): PartNote[][] | string {
  if (!chords.length) return 'There are no chord symbols here to write parts from.';
  const lows = melody.notes.filter((n) => n.midi < 60).length;
  if (lows * 5 > melody.notes.length) return 'The melody is too low to fit three parts under it. Move it up an octave, then try again.';
  return readingBars(score, () => {
    const moments = momentsOf(score, melody, chords, rhythm);
    if (!moments.length) return 'There are no chords under the notes here.';
    const path = voiceLead(moments, ranges);
    if (!path) return 'These chords do not fit the staves chosen. Try new staves.';
    return ([0, 1, 2] as const).map((v) => moments.map((m, i) => ({ start: m.start, end: m.end, pitch: spell(path[i].notes[v], path[i].tones[v]) })));
  });
}

// --- Chords already in the score ---------------------------------------------------------------------------------

/** The chord symbols that hold over a melody (from any staff), a chord from before the passage included. */
export function chordsInScore(score: Score, melody: Melody): PlacedChord[] {
  const out: PlacedChord[] = [];
  let before: PlacedChord | null = null;
  let barStart = 0;
  // Bar repeat signs play the chords of the bars they repeat.
  chordMarks(playedRepeats(score)).forEach((marks, m) => {
    for (const mark of marks) {
      const at = barStart + mark.tick;
      if (at <= melody.start) before = { start: melody.start, end: melody.end, text: mark.text };
      else if (at < melody.end) out.push({ start: at, end: melody.end, text: mark.text });
    }
    barStart += capacityAt(score, m);
  });
  if (before) out.unshift(before);
  out.forEach((c, i) => (c.end = out[i + 1]?.start ?? melody.end));
  return out;
}

// --- Where the parts go -------------------------------------------------------------------------------------------

export type TargetKind = 'empty' | 'own' | 'new';

export interface PartTarget {
  kind: TargetKind;
  /** The staff and voice of the alto, tenor and bass; empty for new staves. */
  lanes: { partId: string; voice: VoiceNo }[];
  ranges: [number, number][];
}

const emptyIn = (part: Part, r: Range, voices?: readonly VoiceNo[]): boolean =>
  part.measures.slice(r.fromBar, r.toBar + 1).every((m) => !m.barRepeat && voicesOf(m).every(({ voice, events }) => (voices && !voices.includes(voice)) || events.every((e) => !e.pitches.length)));

/** A voice's range on an instrument; null when the instrument cannot take the part. */
function rangeOn(instrument: string, v: LowerVoice): [number, number] | null {
  const own = INSTRUMENT_RANGES[instrument];
  const lo = Math.max(CHORAL[v][0], own?.[0] ?? 0);
  const hi = Math.min(CHORAL[v][1], own?.[1] ?? 127);
  return hi - lo >= 12 ? [lo, hi] : null;
}

/**
 * Where three parts could go without touching a written note, best first: staves below the melody
 * that are empty in these bars, the free voices of the melody's own two-staff instrument, or new staves.
 */
export function partTargets(score: Score, melody: Melody): PartTarget[] {
  const out: PartTarget[] = [];
  const at = score.parts.findIndex((p) => p.id === melody.partId);
  const own = score.parts[at];
  if (!own) return out;
  const r = melody.range;
  // Empty staves below, one each for the alto, tenor and bass in turn.
  const lanes: PartTarget['lanes'] = [];
  const ranges: [number, number][] = [];
  for (const part of score.parts.slice(at + 1)) {
    if (lanes.length === 3) break;
    if (!isHarmonyPart(part) || !emptyIn(part, r)) continue;
    const range = rangeOn(part.instrument, lanes.length as LowerVoice);
    if (!range) continue;
    lanes.push({ partId: part.id, voice: 1 });
    ranges.push(range);
  }
  if (lanes.length === 3) out.push({ kind: 'empty', lanes, ranges });
  // A choir, organ or piano: the alto under the tune, tenor and bass on the staff below.
  const below = score.parts[at + 1];
  if (own.group && below?.group === own.group && score.parts[at - 1]?.group !== own.group && melody.voice === 1 && emptyIn(own, r, EXTRA_VOICES) && emptyIn(below, r)) {
    const each = ([0, 1, 2] as const).map((v) => rangeOn(own.instrument, v));
    if (each.every((x) => x)) {
      out.push({
        kind: 'own',
        lanes: [{ partId: own.id, voice: 2 }, { partId: below.id, voice: 1 }, { partId: below.id, voice: 2 }],
        ranges: each as [number, number][],
      });
    }
  }
  out.push({ kind: 'new', lanes: [], ranges: CHORAL });
  return out;
}

export interface PartsResult {
  score: Score;
  /** The melody's staff, then the staves of the alto, tenor and bass. */
  staves: string[];
  /** Spots in the passage the part-writing check still has something to say about. */
  issues: number;
}

/** Write three parts into the score, on the staves of a target. One edit; every note already there stays as it is. */
export function addParts(src: Score, melody: Melody, parts: PartNote[][], target: PartTarget): PartsResult {
  const score = fork(src);
  let lanes = target.lanes;
  if (target.kind === 'new') {
    const at = score.parts.findIndex((p) => p.id === melody.partId);
    const own = score.parts[at];
    const taken = new Set(score.parts.map((p) => p.name));
    const bracket = own.bracket ?? uid();
    const fresh = (['alto-voice', 'tenor-voice', 'bass-voice'] as const).map((id) => {
      const base = instrumentById(id).name;
      let name = base;
      for (let n = 2; taken.has(name); n++) name = `${base} ${n}`;
      return adopt(score, { ...makeParts(id, 0, name)[0], measures: score.bars.map(() => emptyMeasure()), bracket });
    });
    // Under the melody, after the other staff of a braced pair. Voices share the bracket of the four.
    let after = at;
    while (own.group && score.parts[after + 1]?.group === own.group) after += 1;
    if (!own.group && !own.bracket && instrumentById(own.instrument).family === 'voices') ownPart(score, at).bracket = bracket;
    score.parts.splice(after + 1, 0, ...fresh);
    lanes = fresh.map((p) => ({ partId: p.id, voice: 1 as VoiceNo }));
  }
  lanes.forEach(({ partId, voice }, v) => writeLine(score, partId, voice, parts[v]));
  const staves = [...new Set([melody.partId, ...lanes.map((l) => l.partId)])];
  const issues = checkPartWriting(score, { fifths: true, octaves: true, hidden: false, ranges: false }, { ...melody.range, partIds: staves }).length;
  return { score, staves, issues };
}

/** Write one line of notes into an empty voice of a staff, bar by bar; bars it does not reach stay shared. */
function writeLine(score: Score, partId: string, voice: VoiceNo, notes: PartNote[]): void {
  const partIdx = score.parts.findIndex((p) => p.id === partId);
  if (partIdx < 0) return;
  const bars = new Map<number, RawNote[]>();
  for (const n of notes) {
    // Split at barlines, tied over them.
    let at = n.start;
    while (at < n.end) {
      const { bar, tick } = posAt(score, at);
      const len = Math.min(n.end - at, capacityAt(score, bar) - tick);
      bars.set(bar, [...(bars.get(bar) ?? []), { start: tick, len, pitches: [n.pitch], ...(at + len < n.end ? { tie: true } : {}) }]);
      at += len;
    }
  }
  for (const [bar, raw] of bars) {
    const measure = ownMeasure(score, partIdx, bar);
    const { events } = buildMeasure(barTimeAt(score, bar), raw);
    keepMoments(voiceEvents(measure, voice) ?? [], events, capacityAt(score, bar));
    setVoiceEvents(measure, voice, events);
  }
}

/** Chord symbols, tempo and other text that stood on the rests written over stay at their moment. */
function keepMoments(old: NoteEvent[], now: NoteEvent[], cap: number): void {
  let tick = 0;
  for (const ev of old) {
    if (hasMoment(ev)) {
      let t = 0;
      let at: NoteEvent | undefined;
      for (const e of now) {
        if (t <= tick) at = e;
        t += eventTicks(e, cap);
      }
      if (at) applyMoment(at, ev);
    }
    tick += eventTicks(ev, cap);
  }
}
