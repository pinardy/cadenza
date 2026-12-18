/**
 * Playback with sampled instruments (downloaded once, then offline) or a small built-in Web Audio
 * synth, which also covers any instrument whose sounds have not arrived yet.
 */
import { TICKS_PER_QUARTER, eventTicks } from '../model/durations';
import { instrumentById, type Timbre } from '../model/instruments';
import { midi as pitchMidi } from '../model/pitch';
import { drumKit, drumNote, type DrumKit } from '../model/percussion';
import { nextInVoice } from '../model/gliss';
import { capacityAt, lane, readingBars } from '../model/score';
import { VOICES, voicesOf } from '../model/voices';
import { playOrder } from '../model/structure';
import { tremoloPartner, tremoloStart } from '../model/tremolo';
import { TempoClock, tempoTextsIn, type TempoMark } from '../model/tempo';
import type { Dynamic, GraceNote, NoteEvent, Pitch, Score } from '../model/types';
import { pedalSpans, sustainNotes, type PedalPoint } from '../model/pedal';
// Lines and ornaments
import { decorate, rollChords, type Decoration, type Roll } from './ornaments';
import { trillSpans } from '../model/lines';
import { keyAt } from '../model/score';
import { DEFAULT_PRACTICE, practicePlan, type PlayPlan, type PracticeSettings } from './practice';
import { Synth, impulseResponse } from './synth';
// Staves: cue notes and ossias are silent.
import { soundingScore } from '../model/staves';
import { liveSampler, prepareInstrument, prepareScore } from './sounds';
// --- Playback mix: channel strips, swing and natural feel ---
import { channelKey, humanise, noteSeed, phraseShape, swingEffect, swingStyle, swingTick, swingUnit, swingable, swingPhase, type PlayFeel, type Swing } from '../model/mix';
import { timeAt } from '../model/score';
import { MixGraph } from './mixer';
// --- Chord playback ---
import { CHORDS_CHANNEL, chordPlayNotes } from '../model/chordplay';
// --- Guitar techniques ---
import { GuitarVoice } from './guitarPlay';
import { isFretted, tuningOf } from '../model/guitar';
import type { BendPoint } from '../model/guitarTech';

export interface PlayNote {
  time: number;
  dur: number;
  midi: number;
  timbre: Timbre;
  /** Loudness relative to mezzo-forte (1). */
  gain: number;
  /** Glissando: slide to this MIDI note, from `start` seconds into the note until its end. */
  glide?: { to: number; start: number };
  /** Plucked (pizzicato): string instruments play it with the plucked model. */
  pizz?: boolean;
  /** Sampled sounds: the instrument id of the part, to pick its sample pack. */
  instrument?: string;
  // --- Playback mix ---
  /** The mixer channel it plays through: its instrument's first part id. */
  channel?: string;
  /** Natural feel: the note's seed (see mix.ts humanise) and its phrase shaping factor. */
  seed?: number;
  shape?: number;
  // --- Guitar techniques (see guitarPlay.ts) ---
  /** A pitch curve over the note (bends, slides in and out): semitones from `midi` at fractions of its length. */
  bend?: BendPoint[];
  /** Vibrato, in cents either way. */
  vibrato?: number;
  /** No new attack: a hammer-on, pull-off, the note after a legato slide, or a tapped note. */
  legato?: boolean;
  /** Palm muted: short and dark. */
  muted?: boolean;
  /** A dead note: a short click. */
  dead?: boolean;
  /** A harmonic: a bell-like tone. */
  bell?: boolean;
}

/** The MIDI key a note sounds: its pitch, or on a percussion staff the drum map's General MIDI key. */
export function soundingKey(p: Pitch, kit: DrumKit | null, ev?: Pick<NoteEvent, 'head'>): number {
  return kit ? drumNote(kit, p, ev) : pitchMidi(p);
}

export interface PlayPosition {
  time: number;
  measureIdx: number;
  tick: number;
  /** Swing: the time of this moment unswung, when swing moved it (the metronome follows this). */
  beat?: number;
}

export interface Timeline {
  notes: PlayNote[];
  positions: PlayPosition[];
  total: number;
}

const LEVELS: Partial<Record<Dynamic, number>> = { pppp: 0.2, ppp: 0.3, pp: 0.4, p: 0.55, mp: 0.78, mf: 1, f: 1.25, ff: 1.5, fff: 1.56, ffff: 1.59 };
/** How much longer a fermata holds its note (and everything sounding with it). */
const FERMATA_EXTRA = 0.8;

/**
 * Loudness for each note of a part, in order: dynamics set a level that lasts until the next one,
 * and a hairpin glides from the level it starts at towards the dynamic waiting at its end
 * (or, with none written there, a step louder or softer).
 */
function loudness(notes: NoteEvent[]): number[] {
  const out: number[] = [];
  let level = 1;
  let ramp: { from: number; to: number; start: number; end: number } | null = null;
  notes.forEach((ev, i) => {
    let accent = 1;
    if (ev.dynamic === 'sfz' || ev.dynamic === 'sf' || ev.dynamic === 'rfz') accent = 1.35;
    else if (ev.dynamic === 'fp') level = LEVELS.f as number;
    else if (ev.dynamic) level = LEVELS[ev.dynamic] ?? level;
    if (ev.hairpinStart) {
      let end = notes.findIndex((n, j) => j > i && n.hairpinEnd);
      if (end < 0) end = i;
      const target = notes[end].dynamic;
      const written = target && LEVELS[target];
      const step = ev.hairpinStart === 'cresc' ? 1.3 : 1 / 1.3;
      ramp = { from: level, to: written ?? Math.max(0.3, Math.min(1.7, level * step)), start: i, end };
    }
    if (ramp && ramp.end > ramp.start) level = ramp.from + ((ramp.to - ramp.from) * (i - ramp.start)) / (ramp.end - ramp.start);
    if (ramp && i >= ramp.end) ramp = null;
    if (ev.artics?.includes('accent')) accent *= 1.25;
    if (ev.artics?.includes('marcato')) accent *= 1.35;
    out.push(level * accent);
    if (ev.dynamic === 'fp') level = LEVELS.p as number;
  });
  return out;
}

// --- MIDI export ---
/** Loudness of each note of a voice (mezzo-forte = 1), as playback hears it. Used by the MIDI file writer. */
export function noteLoudness(notes: NoteEvent[]): number[] {
  return loudness(notes);
}

// --- Grace notes -------------------------------------------------------------------------------

/** How long each crushed grace note (acciaccatura) sounds, in seconds. */
export const ACCIACCATURA_SECONDS = 0.06;

/**
 * How grace notes share the start of their main note: an acciaccatura (or a run of grace notes)
 * is crushed in on the beat and delays the main note slightly; a single appoggiatura leans on it,
 * taking half its time (two thirds of a dotted note). Returns each grace note's length and the delay.
 */
export function gracePlan(graces: GraceNote[], sounding: number, dotted: boolean): { durs: number[]; lead: number } {
  if (!graces.length) return { durs: [], lead: 0 };
  if (graces.length === 1 && !graces[0].slash) {
    const lead = sounding * (dotted ? 2 / 3 : 1 / 2);
    return { durs: [lead], lead };
  }
  const each = Math.min(ACCIACCATURA_SECONDS, (sounding * 0.5) / graces.length);
  return { durs: graces.map(() => each), lead: each * graces.length };
}

/**
 * Bar structure: the bars to play from a bar onwards, following repeats and jumps. Starting part
 * of the way in picks up the unrolled order at that bar's first visit.
 */
export function playFrom(score: Score, fromMeasure = 0): number[] {
  const order = playOrder(score);
  const first = order.indexOf(fromMeasure);
  if (first >= 0) return order.slice(first);
  return Array.from({ length: Math.max(0, score.bars.length - fromMeasure) }, (_, i) => fromMeasure + i);
}

/** Flatten the score into timed notes, starting at a bar. Tied notes become one long note. */
export function buildTimeline(written: Score, fromMeasure = 0): Timeline {
  // Staves: what is heard leaves out cue notes and ossias.
  const score = soundingScore(written);
  // Performance: what is in force at each bar is found once.
  return readingBars(score, () => timelineOf(score, fromMeasure));
}

function timelineOf(score: Score, fromMeasure: number): Timeline {

  // A fermata stretches time for every part, so first find where they are in each bar.
  const holds: [number, number][][] = score.bars.map(() => []);
  for (const part of score.parts) {
    part.measures.forEach((measure, m) => {
      const cap = capacityAt(score, m);
      for (const { events } of voicesOf(measure)) {
        let tick = 0;
        for (const ev of events) {
          const len = eventTicks(ev, cap);
          if (ev.artics?.includes('fermata')) holds[m].push([tick, tick + len]);
          tick += len;
        }
      }
    });
  }
  for (const list of holds) {
    list.sort((a, b) => a[0] - b[0]);
    for (let i = list.length - 1; i > 0; i--) {
      if (list[i][0] <= list[i - 1][1]) {
        list[i - 1][1] = Math.max(list[i - 1][1], list[i][1]);
        list.splice(i, 1);
      }
    }
  }
  /** Ticks into a bar, with held stretches counted long. */
  const stretched = (m: number, tick: number) =>
    tick + holds[m].reduce((extra, [a, b]) => extra + Math.max(0, Math.min(tick, b) - a), 0) * FERMATA_EXTRA;

  // Bar structure: repeats, endings and jumps are unrolled into the order the bars are played in.
  // Each entry of `order` is one bar played once; times and positions follow that order.
  const order = playFrom(score, fromMeasure);
  // --- Tempo text: the tempo follows the tempo marks of the whole piece as played, so starting part
  // of the way in (or in a rit.) picks up the tempo there. Positions count stretched ticks.
  const full = playOrder(score);
  const first = full.indexOf(fromMeasure);
  // playFrom() is this run from its first visit of the bar, or a plain run of bars when the bar is never played.
  const route = first >= 0 ? full : order;
  const offset = Math.max(0, first);
  const barPos: number[] = [];
  const marks: TempoMark[] = [];
  let p = 0;
  route.forEach((m, k) => {
    barPos[k] = p;
    for (const mark of tempoTextsIn(score, m)) marks.push({ pos: p + stretched(m, mark.tick), text: mark.text });
    p += stretched(m, capacityAt(score, m));
  });
  const clock = new TempoClock(score.tempo, marks, p);
  const zero = clock.time(barPos[offset] ?? 0);
  const at = (k: number, tick: number) => clock.time(barPos[k + offset] + stretched(order[k], tick)) - zero;
  const total = order.length ? at(order.length - 1, capacityAt(score, order[order.length - 1])) : 0;
  // --- Swing: the score's style, changed by tempo text ("Swing", "Straight 8ths") in playing order.
  const swingNow: Swing = { style: swingStyle(score), unit: swingUnit(score) };
  const swingMarks: { k: number; tick: number; swing: Swing }[] = [];
  route.forEach((m, k) => {
    for (const mark of tempoTextsIn(score, m)) {
      const effect = swingEffect(mark.text);
      if (effect) swingMarks.push({ k, tick: mark.tick, swing: effect });
    }
  });
  const swingAt = (rk: number, tick: number): Swing => {
    let sw = swingNow;
    for (const mark of swingMarks) {
      if (mark.k > rk || (mark.k === rk && mark.tick > tick)) break;
      sw = mark.swing;
    }
    return sw;
  };
  /** Time of a tick as played: swung unless the note is in a tuplet (triplets keep their own timing). */
  const played = (k: number, tick: number, straight = false): number => {
    if (straight) return at(k, tick);
    const m = order[k];
    const time = timeAt(score, m);
    if (!swingable(time)) return at(k, tick);
    const sw = swingAt(k + offset, tick);
    if (sw.style === 'straight') return at(k, tick);
    const cap = capacityAt(score, m);
    return at(k, Math.max(0, Math.min(cap, swingTick(tick, sw, swingPhase(time, cap)))));
  };
  // --- Natural feel: which time through its bar each bar of the order is (repeats get fresh nudges).
  const visits: number[] = [];
  {
    const count = new Map<number, number>();
    route.forEach((m, k) => {
      if (k - offset >= 0 && k - offset < order.length) visits[k - offset] = count.get(m) ?? 0;
      count.set(m, (count.get(m) ?? 0) + 1);
    });
  }
  const notes: PlayNote[] = [];
  const seen = new Map<string, PlayPosition>();
  // --- Pedalling: pedal marks and notes of each instrument (braced staves share one pedal).
  const pedalled = new Map<string, { points: PedalPoint[]; notes: PlayNote[] }>();
  // --- Lines and ornaments: what each note asks for, and chords to roll (braced staves roll as one).
  const decorations: Decoration[] = [];
  const rolls = new Map<string, Roll>();

  for (const part of score.parts) {
    const timbre = instrumentById(part.instrument).timbre;
    // Percussion: a drum staff's notes play the General MIDI key its drum map gives them.
    const kit = drumKit(part.instrument);
    let current: NoteEvent | undefined;
    const midi = (p: Pitch) => soundingKey(p, kit, current);
    // Sampled sounds: notes of this part are tagged with its instrument at the end of the part.
    const firstNote = notes.length;
    // --- Pizz./arco: where the part switches, in playing order, from either voice.
    const plucks: { k: number; tick: number; on: boolean }[] = [];
    order.forEach((m, k) => {
      const cap = capacityAt(score, m);
      for (const { events } of voicesOf(part.measures[m])) {
        let tick = 0;
        for (const ev of events) {
          if (ev.pizz) plucks.push({ k, tick, on: ev.pizz === 'pizz' });
          tick += eventTicks(ev, cap);
        }
      }
    });
    plucks.sort((a, b) => a.k - b.k || a.tick - b.tick);
    const pizzAt = (k: number, tick: number) => {
      let on = false;
      for (const s of plucks) {
        if (s.k > k || (s.k === k && s.tick > tick)) break;
        on = s.on;
      }
      return on;
    };
    // Each voice keeps its own dynamics and ties.
    for (const voice of VOICES) {
      // Guitar and rhythm section: bars shown as slashes play silent (their notes become rests here).
      const lanes = part.measures.map((measure) => (measure.slash ? silent(lane(measure, voice)) : lane(measure, voice)));
      // Lines and ornaments: the notes under this voice's trill lines, with their accidental.
      const trilled = new Map(trillSpans(part, voice).flatMap((t) => t.ids.map((id) => [id, t.alter] as const)));
      const pitched = order.flatMap((m) => lanes[m].filter((e) => e.pitches.length));
      const gains = loudness(pitched);
      let nth = 0;
      // --- Natural feel: phrase shaping over the voice in playing order.
      const shapes = phraseShape(order.flatMap((m) => lanes[m]));
      let nthEvent = 0;
      // Notes still sounding because of a tie, by MIDI number.
      let held = new Map<number, PlayNote>();
      // Guitar techniques: bends, slides, hammer-ons, palm mutes... on a guitar or bass guitar.
      const guitar = isFretted(part.instrument) ? new GuitarVoice(tuningOf(part), midi) : null;
      order.forEach((m, k) => {
        const cap = capacityAt(score, m);
        let tick = 0;
        // A tie only carries on into the bar that really follows (not across a repeat or jump).
        if (!lanes[m].length || (k > 0 && order[k - 1] !== m - 1)) {
          held = new Map();
          guitar?.reset();
        }
        lanes[m].forEach((ev, ei) => {
          current = ev;
          const len = eventTicks(ev, cap);
          // Swing moves the note (not in tuplets); the position keeps its unswung time for the metronome.
          const straight = !!ev.tuplet;
          const time = played(k, tick, straight);
          const sounding = played(k, tick + len, straight) - time;
          const beat = at(k, tick);
          seen.set(`${k}:${tick}`, Math.abs(beat - time) > 1e-9 ? { time, measureIdx: m, tick, beat } : { time, measureIdx: m, tick });
          const shape = shapes[nthEvent++];
          const seedOf = (tag = '') => noteSeed(part.id, ev.id, visits[k] ?? 0, tag);
          const feel = (n: PlayNote, tag = ''): PlayNote => {
            n.seed = seedOf(tag);
            if (shape !== 1) n.shape = shape;
            return n;
          };
          const nextHeld = new Map<number, PlayNote>();
          const gain = ev.pitches.length ? gains[nth++] : 1;
          // Staccato and marcato clip the note; ties carry on regardless.
          const clip = ev.tie ? 1 : ev.artics?.includes('staccato') ? 0.45 : ev.artics?.includes('marcato') ? 0.8 : 1;
          // Grace notes sound at the main note's start and push it back a little (not on a note tied in).
          const tiedIn = ev.pitches.some((p) => held.has(midi(p)));
          const graces = tiedIn ? [] : (ev.graces ?? []).filter((g) => g.pitches.length);
          const plan = gracePlan(graces, sounding, ev.dots > 0);
          let graceAt = time;
          graces.forEach((g, gi) => {
            if (!part.muted) for (const p of g.pitches) notes.push(feel({ time: graceAt, dur: plan.durs[gi], midi: midi(p), timbre, gain }, `g${gi}`));
            graceAt += plan.durs[gi];
          });
          const sounded: PlayNote[] = [];
          const pizz = ev.pitches.length > 0 && pizzAt(k, tick);
          // --- Two-note tremolo: the pair's two notes alternate in 8ths, 16ths or 32nds for one, two or
          // three beams, over the time the pair takes; the second note has been played with the first.
          if (tremoloPartner(lanes[m], ei) >= 0 && (tremoloStart(lanes[m], ei) || tremoloStart(lanes[m], ei - 1))) {
            const beams = tremoloStart(lanes[m], ei);
            const other = lanes[m][ei + 1];
            if (beams && other) {
              const span = len + eventTicks(other, cap);
              const each = TICKS_PER_QUARTER / 2 ** beams;
              const count = Math.max(2, Math.round(span / each));
              for (let r = 0; r < count; r++) {
                const from = at(k, tick + (span * r) / count);
                const to = at(k, tick + (span * (r + 1)) / count);
                const chord = r % 2 === 0 ? ev.pitches : other.pitches;
                if (!part.muted) for (const pitch of chord) notes.push(feel({ time: from, dur: (to - from) * 0.92, midi: midi(pitch), timbre, gain, ...(pizz ? { pizz } : {}) }, `t${r}`));
              }
            }
            held = new Map();
            tick += len;
            return;
          }
          // --- Tremolo: the note is played as repeated 8ths, 16ths or 32nds for one, two or three slashes.
          if (ev.tremolo && ev.pitches.length && !tiedIn) {
            const each = TICKS_PER_QUARTER / 2 ** ev.tremolo;
            const count = Math.max(1, Math.round(len / each));
            for (let r = 0; r < count; r++) {
              const from = played(k, tick + (len * r) / count, straight);
              const to = played(k, tick + (len * (r + 1)) / count, straight);
              if (!part.muted) {
                for (const pitch of ev.pitches) notes.push(feel({ time: from, dur: (to - from) * 0.92, midi: midi(pitch), timbre, gain, ...(pizz ? { pizz } : {}) }, `t${r}`));
              }
            }
            held = new Map();
            tick += len;
            return;
          }
          for (const pitch of ev.pitches) {
            const n = midi(pitch);
            let note = held.get(n);
            if (note) note.dur += sounding * clip;
            else {
              note = feel({ time: time + plan.lead, dur: (sounding - plan.lead) * clip, midi: n, timbre, gain });
              if (pizz) note.pizz = true;
              if (!part.muted) notes.push(note);
            }
            if (ev.tie) nextHeld.set(n, note);
            sounded.push(note);
          }
          // --- Guitar techniques: shape the notes just made.
          guitar?.event(ev, sounded, time, time + sounding, nextInVoice(part, voice, m, ei), !tiedIn);
          // --- Lines and ornaments: remember what this note asks for; played once the timeline is built.
          if (!part.muted && sounded.length) {
            const marks = ev.artics ?? [];
            const trill = trilled.has(ev.id) || marks.includes('trill');
            if (marks.length || trill) {
              const top = ev.pitches.reduce((a, b) => (midi(b) > midi(a) ? b : a));
              const trillAlter = trilled.get(ev.id) ?? ev.trillAlter;
              decorations.push({ notes: sounded, top, marks, key: keyAt(score, m), trill, ...(trillAlter !== undefined ? { trillAlter } : {}), attack: !tiedIn, release: !ev.tie });
            }
            if (ev.arpeggio && !tiedIn) {
              const rollKey = `${part.group ?? part.id}|${time.toFixed(4)}`;
              const roll = rolls.get(rollKey) ?? { notes: [], down: ev.arpeggio === 'down' };
              roll.notes.push(...sounded);
              rolls.set(rollKey, roll);
            }
          }
          // --- Glissando: over this note, each note of the chord slides to its partner in the next
          // chord, pairing them from the top.
          const to = ev.gliss ? nextInVoice(part, voice, m, ei) : null;
          if (to?.pitches.length) {
            sounded.forEach((note, k) => {
              const partner = to.pitches[Math.max(0, to.pitches.length - sounded.length + k)];
              note.glide = { to: midi(partner), start: Math.max(0, time - note.time) };
            });
          }
          held = nextHeld;
          tick += len;
        });
      });
      guitar?.finish();
    }
    // Sampled sounds: tag this part's notes with its instrument.
    const channel = channelKey(score.parts, part.id);
    for (let i = firstNote; i < notes.length; i++) {
      notes[i].instrument = part.instrument;
      notes[i].channel = channel;
    }
    // --- Pedalling: where this staff's pedal marks fall, in playing order.
    const pedal = pedalled.get(part.group ?? part.id) ?? { points: [], notes: [] };
    pedalled.set(part.group ?? part.id, pedal);
    pedal.notes.push(...notes.slice(firstNote));
    order.forEach((m, k) => {
      const cap = capacityAt(score, m);
      for (const { events } of voicesOf(part.measures[m])) {
        let tick = 0;
        for (const ev of events) {
          if (ev.pedal) pedal.points.push({ at: at(k, tick), mark: ev.pedal });
          tick += eventTicks(ev, cap);
        }
      }
    });
  }
  // --- Chord playback: the chord symbols as an accompaniment, through the Chords strip of the mixer.
  // Worked out over the whole piece as played (so a chord already sounding carries in), kept from here on.
  {
    const forced: Swing = { style: 'swing', unit: '8' };
    /** Jazz swings its 8ths even where the score is straight. */
    const chordTime = (k: number, tick: number, swing: boolean): number => {
      if (!swing) return played(k, tick);
      const m = order[k];
      const time = timeAt(score, m);
      const sw = swingAt(k + offset, tick);
      if (sw.style !== 'straight' || !swingable(time)) return played(k, tick);
      const cap = capacityAt(score, m);
      return at(k, Math.max(0, Math.min(cap, swingTick(tick, forced, swingPhase(time, cap)))));
    };
    const chordNotes = chordPlayNotes(score, route, { from: offset, swung: (rk) => swingAt(rk, 0).style !== 'straight' && swingable(timeAt(score, route[rk])) });
    chordNotes.forEach((c, i) => {
      const k = c.k - offset;
      if (k < 0 || k >= order.length) return;
      const ek = c.endK - offset;
      const time = chordTime(k, c.tick, !!c.swing) + (c.delay ?? 0);
      const end = ek >= order.length ? total : chordTime(ek, c.endTick, !!c.swing);
      const timbre = instrumentById(c.instrument).timbre;
      notes.push({
        time,
        dur: Math.max(0.05, end - time),
        midi: c.midi,
        timbre,
        gain: c.gain,
        instrument: c.instrument,
        channel: CHORDS_CHANNEL,
        seed: noteSeed(CHORDS_CHANNEL, `${c.k}:${c.tick}:${c.voice}`, 0, String(i)),
        ...(c.pizz ? { pizz: true } : {}),
      });
    });
  }
  // --- Lines and ornaments: roll the arpeggiated chords, then play ornaments, trills, breaths and slides.
  rollChords([...rolls.values()]);
  decorate(decorations, notes);
  // --- Pedalling: notes let go under the pedal ring on until it comes up.
  for (const { points, notes: held } of pedalled.values()) sustainNotes(held, pedalSpans(points, total));
  notes.sort((a, b) => a.time - b.time);
  const positions = [...seen.values()].sort((a, b) => a.time - b.time);
  return { notes, positions, total };
}

// --- Natural feel -------------------------------------------------------------------------------

/**
 * Natural feel: nudge each note by its seeded amount (a few milliseconds, a few percent louder or
 * softer) and shape phrases. The same notes always get the same nudges, so playback and audio export
 * match. Exact feel leaves the timeline as it is. Positions (and so the metronome) are not touched.
 */
export function applyFeel(timeline: Timeline, feel: PlayFeel): Timeline {
  if (feel === 'exact') return timeline;
  const notes = timeline.notes.map((n) => {
    if (n.seed === undefined) return n.shape ? { ...n, gain: n.gain * n.shape } : n;
    const h = humanise(n.seed, n.midi);
    return { ...n, time: Math.max(0, n.time + h.dt), gain: n.gain * (n.shape ?? 1) * h.gain };
  });
  notes.sort((a, b) => a.time - b.time);
  return { ...timeline, notes };
}

// --- Playback ----------------------------------------------------------------------------------
// The instruments live in synth.ts; practice settings (speed, loop, metronome) in practice.ts.

/** How far ahead notes are handed to the audio clock, in seconds. */
const LOOKAHEAD = 1.2;
/** How often the scheduler tops up, in milliseconds. */
const PUMP_MS = 100;

class Player {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private synth: Synth | null = null;
  private bus: GainNode | null = null;
  // --- Playback mix: this playback's channel strips, and the reverb's impulse response ---
  private mix: MixGraph | null = null;
  private impulse: AudioBuffer | null = null;
  private timer: number | null = null;
  private raf: number | null = null;
  playing = false;

  private ensure(): { ctx: AudioContext; synth: Synth } {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctor();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 5;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(comp).connect(this.ctx.destination);
      this.synth = new Synth(this.ctx, this.master);
      this.synth.sampler = liveSampler();
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    return { ctx: this.ctx, synth: this.synth as Synth };
  }

  /** Sound a note or chord once, as feedback while writing. */
  audition(pitches: Pitch[], instrumentId: string): void {
    if (this.playing || !pitches.length) return;
    try {
      const { ctx, synth } = this.ensure();
      const timbre = instrumentById(instrumentId).timbre;
      prepareInstrument(instrumentId);
      const kit = drumKit(instrumentId);
      for (const p of pitches) synth.play({ time: 0, dur: 0.32, midi: soundingKey(p, kit), timbre, gain: 1, instrument: instrumentId }, ctx.currentTime + 0.01);
    } catch {
      // Audio is optional feedback; never block editing over it.
    }
  }

  /**
   * Play from a bar. With practice settings, plays slower or faster, loops a run of bars, clicks a
   * metronome and counts in, all on one look-ahead scheduler. Pause and resume: with `fromTick`, starts
   * at that point of the bar, even inside a loop (the first pass skips what comes before it).
   */
  play(score: Score, fromMeasure: number, onPosition: (p: PlayPosition) => void, onEnd: () => void, settings?: PracticeSettings, fromTick?: number): void {
    this.stop();
    const { ctx, synth } = this.ensure();
    // Sampled sounds: start fetching this score's packs; the synth covers until each one is ready.
    prepareScore(score);
    const plan: PlayPlan = practicePlan(score, fromMeasure, settings ?? DEFAULT_PRACTICE);
    const bus = ctx.createGain();
    bus.connect(this.master as GainNode);
    this.bus = bus;
    // Playback mix: notes go through their instrument's channel strip; clicks stay dry and unmixed.
    this.impulse ??= impulseResponse(ctx);
    const mix = new MixGraph(ctx, bus, this.impulse, score);
    this.mix = mix;
    synth.reset();
    this.playing = true;

    // Pause and resume: how far into the plan to start (0 at the start of the bar).
    const offset = fromTick === undefined ? 0 : resumeOffset(plan, fromMeasure, fromTick);
    // Time 0 of the music, after the count-in (before now when resuming part-way into a bar).
    const start = ctx.currentTime + 0.12 + plan.preroll;
    const t0 = start - offset;
    // --- Live recording: remember time 0 on the audio clock (see musicStart()).
    this.musicT0 = t0;
    const length = plan.total;
    const looping = plan.loop && length > 0.05;
    const clickLate = (at: number) => at >= ctx.currentTime - 0.01;

    for (const c of plan.countIn) synth.click(start - plan.preroll + c.time, c.accent, bus);

    // One cursor per stream; a pass is one run through the music (one loop).
    let pass = 0;
    let nextNote = skipTo(plan.notes, offset);
    let nextClick = skipTo(plan.clicks, offset);
    const pump = () => {
      if (this.bus !== bus) return;
      const horizon = ctx.currentTime + LOOKAHEAD;
      for (;;) {
        const base = t0 + pass * length;
        while (nextNote < plan.notes.length && base + plan.notes[nextNote].time < horizon) {
          const n = plan.notes[nextNote++];
          synth.play(n, Math.max(ctx.currentTime, base + n.time), mix.input(n.channel));
        }
        while (nextClick < plan.clicks.length && base + plan.clicks[nextClick].time < horizon) {
          const c = plan.clicks[nextClick++];
          if (clickLate(base + c.time)) synth.click(Math.max(ctx.currentTime, base + c.time), c.accent, bus);
        }
        // Move on to the next pass only once this one is fully scheduled and the next starts in view.
        if (looping && nextNote >= plan.notes.length && nextClick >= plan.clicks.length && base + length < horizon) {
          pass++;
          nextNote = 0;
          nextClick = 0;
          continue;
        }
        break;
      }
    };
    pump();
    this.timer = window.setInterval(pump, PUMP_MS);

    let shownPass = -1;
    let nextPos = 0;
    const frame = () => {
      if (!this.playing || this.bus !== bus) return;
      const elapsed = ctx.currentTime - t0;
      if (elapsed >= 0) {
        const p = looping ? Math.floor(elapsed / length) : 0;
        const now = looping ? elapsed - p * length : elapsed;
        if (p !== shownPass) {
          shownPass = p;
          nextPos = 0;
        }
        let latest: PlayPosition | null = null;
        while (nextPos < plan.positions.length && plan.positions[nextPos].time <= now) latest = plan.positions[nextPos++];
        if (latest) onPosition(latest);
        if (!looping && now > length + 0.25) {
          this.stop();
          onEnd();
          return;
        }
      }
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  // --- Live recording ------------------------------------------------------------------------
  private musicT0: number | null = null;

  /**
   * When the music's time 0 is heard, in performance.now() milliseconds (the clock MIDI and key
   * events are stamped with); null when not playing. Read from the audio output's own timestamp
   * once the audio is running, since the audio clock can take a moment to start.
   */
  musicStart(): number | null {
    const ctx = this.ctx;
    if (!ctx || this.musicT0 === null) return null;
    const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    if (ts && ts.performanceTime && ts.contextTime !== undefined && ts.performanceTime > 0) return ts.performanceTime + (this.musicT0 - ts.contextTime) * 1000;
    const latency = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? ctx.baseLatency ?? 0;
    return performance.now() + (this.musicT0 - ctx.currentTime + (Number.isFinite(latency) ? latency : 0)) * 1000;
  }

  /** Sound a key played while recording (playback may be running): a short note on the part's instrument. */
  liveNote(note: number, instrumentId: string, dur = 0.45): void {
    try {
      const { ctx, synth } = this.ensure();
      const timbre = instrumentById(instrumentId).timbre;
      synth.play({ time: 0, dur, midi: note, timbre, gain: 1, instrument: instrumentId }, ctx.currentTime + 0.005);
    } catch {
      // Feedback only.
    }
  }

  /** Playback mix: follow new fader, pan and reverb settings while playing. */
  updateMix(score: Score): void {
    this.mix?.update(score);
  }

  stop(): void {
    this.musicT0 = null;
    this.playing = false;
    if (this.timer !== null) window.clearInterval(this.timer);
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.timer = null;
    this.raf = null;
    if (this.bus && this.ctx) {
      const bus = this.bus;
      bus.gain.cancelScheduledValues(this.ctx.currentTime);
      bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
      const mix = this.mix;
      window.setTimeout(() => {
        bus.disconnect();
        mix?.disconnect();
      }, 200);
    }
    this.bus = null;
    this.mix = null;
    this.synth?.reset();
  }
}

export const player = new Player();

// --- Pause and resume ---

/** Seconds into a plan where bar `measureIdx` reaches `tick` (its first time through); 0 when not found. */
export function resumeOffset(plan: Pick<PlayPlan, 'positions'>, measureIdx: number, tick: number): number {
  const at = plan.positions.find((p) => p.measureIdx === measureIdx && p.tick >= tick);
  return at && at.time > 0 ? at.time : 0;
}

/** Index of the first item at or after `time` (items in time order; a feel nudge a little early still counts). */
function skipTo(items: { time: number }[], time: number): number {
  if (time <= 0) return 0;
  const i = items.findIndex((n) => n.time >= time - 0.03);
  return i < 0 ? items.length : i;
}

// --- Guitar and rhythm section ---

/** A slash bar's events as rests of the same length, so the bar keeps its time and plays nothing. */
function silent(events: NoteEvent[]): NoteEvent[] {
  return events.map((e) => ({ id: e.id, base: e.base, dots: e.dots, pitches: [], ...(e.tuplet ? { tuplet: e.tuplet } : {}), ...(e.innerTuplets ? { innerTuplets: e.innerTuplets } : {}), ...(e.measureRest ? { measureRest: true } : {}) }));
}
