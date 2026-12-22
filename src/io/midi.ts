/**
 * Standard MIDI Files: export (type 1, one track per instrument) and import (rounded to a
 * grid of 16ths and triplets, in up to four voices per staff; the decisions are in midiImport.ts).
 * Pure: bytes in, bytes out. No DOM.
 */
import { tempoSteps } from '../model/tempo';
import { gracePlan, noteClip, noteLoudness } from '../audio/player';
import { slurredIds } from '../model/spans';
// --- Playback mix: swing baked in, faders, pan and reverb as controllers ---
import { channelKey, channelSettings, masterDb, midiPan, midiReverb, midiVolume, roomAmount, writtenSwing } from '../model/mix';
import { TICKS_PER_QUARTER, barTicks, eventTicks, isCompound } from '../model/durations';
import { buildMeasure } from '../model/edit';
import { instrumentById, instrumentFromName } from '../model/instruments';
import { clampKey, spellMidi } from '../model/pitch';
import { drumKit, GHOST_LEVEL, isFeet, isGhost, isPercussion, pitchForGm } from '../model/percussion';
import { soundingKey } from '../audio/player';
import { capacityAt, emptyMeasure, instrumentBlocks, lane, pickupTicks, uid } from '../model/score';
import { EXTRA_VOICES, VOICES, setVoiceEvents, voicesOf } from '../model/voices';
import { titleDetails } from '../model/titlePage';
import type { BarAttrs, Clef, Dynamic, Measure, NoteEvent, Part, PedalMark, Pitch, Score, TimeSig, VoiceNo } from '../model/types';
import {
  allocateLanes,
  barOf,
  detectPickup,
  layBars,
  planTempo,
  roundIn,
  snapNotes,
  splitHands,
  trimLegato,
  voicesByBar,
  writeVoices,
  type BarGrid,
  type Item,
  type ReadNote,
} from './midiImport';
import type { ImportResult } from './musicxmlImport';
// Staves: cue notes and ossias are not written to MIDI.
import { soundingScore } from '../model/staves';
// --- Chord playback ---
import { CHORDS_CHANNEL, chordPlayNotes, type ChordVoice } from '../model/chordplay';
import { swingPhase, swingTick, swingable } from '../model/mix';
import { timeAt as timeAtBar } from '../model/score';

/** Ticks per quarter note in the files we write. */
export const PPQ = 480;

/** General MIDI program (0-based) for each instrument. */
export const GM_PROGRAMS: Record<string, number> = {
  violin: 40,
  viola: 41,
  cello: 42,
  'double-bass': 43,
  piano: 0,
  flute: 73,
  oboe: 68,
  bassoon: 70,
  trumpet: 56,
  trombone: 57,
  guitar: 24,
  'bass-guitar': 33,
  soprano: 52,
  'alto-voice': 52,
  'tenor-voice': 52,
  'bass-voice': 52,
  // --- Transposing instruments (MIDI files hold sounding pitch, like the score) ---
  piccolo: 72,
  'cor-anglais': 69,
  clarinet: 71,
  'clarinet-a': 71,
  'bass-clarinet': 71,
  'alto-sax': 65,
  'tenor-sax': 66,
  'baritone-sax': 67,
  'trumpet-bb': 56,
  horn: 60,
  glockenspiel: 9,
  // --- Percussion (drum staves play on channel 10 whatever the program) ---
  timpani: 47,
  // --- More instruments (where two share a program, the first listed is the one read back) ---
  harp: 46,
  'string-section': 48,
  recorder: 74,
  harmonica: 22,
  'soprano-sax': 64,
  'alto-flute': 73,
  contrabassoon: 70,
  tuba: 58,
  euphonium: 58,
  'bass-trombone': 57,
  cornet: 56,
  flugelhorn: 56,
  organ: 19,
  harpsichord: 6,
  'electric-piano': 4,
  celesta: 8,
  accordion: 21,
  'steel-guitar': 25,
  'jazz-guitar': 26,
  'electric-guitar': 27,
  'distortion-guitar': 30,
  ukulele: 24,
  'upright-bass': 32,
  'mezzo-soprano': 52,
  'baritone-voice': 52,
  choir: 52,
  vibraphone: 11,
  marimba: 12,
  xylophone: 13,
  'synth-lead': 81,
  'synth-pad': 89,
};

/** Channel 10, counted from 0: General MIDI's drum channel. */
export const DRUM_CHANNEL = 9;

// ---------------------------------------------------------------------------------------------
// Low-level writing
// ---------------------------------------------------------------------------------------------

/** A MIDI variable-length quantity: 7 bits per byte, high bit set on all but the last. */
export function vlq(value: number): number[] {
  let v = Math.max(0, Math.floor(value));
  const out = [v & 0x7f];
  v = Math.floor(v / 128);
  while (v > 0) {
    out.unshift((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  return out;
}

function u32(n: number): number[] {
  return [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

function u16(n: number): number[] {
  return [(n >>> 8) & 0xff, n & 0xff];
}

function text(s: string): number[] {
  return Array.from(new TextEncoder().encode(s));
}

/** Text from another program: UTF-8, or Latin-1 when it is not that (© is often a single byte). */
function latinOrUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** One timed event in a track. Lower `order` goes first at the same tick (note-offs before note-ons). */
interface TrackEvent {
  tick: number;
  order: number;
  bytes: number[];
}

function meta(type: number, data: number[]): number[] {
  return [0xff, type, ...vlq(data.length), ...data];
}

/** A track chunk: events sorted, written with delta times (no running status), ending at `end`. */
function trackChunk(events: TrackEvent[], end: number): number[] {
  const sorted = events.map((e, i) => ({ ...e, i })).sort((a, b) => a.tick - b.tick || a.order - b.order || a.i - b.i);
  const body: number[] = [];
  let last = 0;
  for (const e of sorted) {
    body.push(...vlq(e.tick - last), ...e.bytes);
    last = e.tick;
  }
  body.push(...vlq(Math.max(0, end - last)), ...meta(0x2f, []));
  return [...text('MTrk'), ...u32(body.length), ...body];
}

/** Model ticks (10080 a quarter) to file ticks. */
function fileTicks(t: number): number {
  return Math.round((t * PPQ) / TICKS_PER_QUARTER);
}

/** MIDI velocity for a loudness level (mezzo-forte = 1 gives 80; ff gives 120). */
export function velocityFor(gain: number): number {
  return Math.max(1, Math.min(127, Math.round(80 * gain)));
}

// ---------------------------------------------------------------------------------------------
// Score to notes
// ---------------------------------------------------------------------------------------------

/** A note as it sounds, in model ticks from the start of the score. */
export interface SoundingNote {
  start: number;
  len: number;
  note: number;
  velocity: number;
}

/** Where each bar starts, in model ticks, and the end of the score. */
export function barStarts(score: Score): { starts: number[]; total: number } {
  const starts: number[] = [];
  let t = 0;
  score.bars.forEach((_, m) => {
    starts.push(t);
    t += capacityAt(score, m);
  });
  return { starts, total: t };
}

/**
 * The notes one part sounds: tied notes merged into one, staccato, marcato, tenuto and slurs given
 * the lengths playback gives them (noteClip), dynamics, hairpins and tenutos as velocity, and grace
 * notes squeezed in before their main note. Unlike playback, unslurred notes keep their full value
 * on every instrument and slurs add no overlap: a file is read back as written rhythm (a 10% gap
 * turns into rests in notation programs, ours too), and the program playing it articulates itself.
 */
export function partNotes(score: Score, part: Part): SoundingNote[] {
  const { starts } = barStarts(score);
  // Percussion: a drum staff's notes are the General MIDI keys of its drum map.
  const kit = drumKit(part.instrument);
  let current: NoteEvent | undefined;
  const midi = (p: Pitch) => soundingKey(p, kit, current);
  const secPerTick = 60 / score.tempo / TICKS_PER_QUARTER;
  const out: SoundingNote[] = [];
  // Playback mix: swing is written into the note times (tuplets keep theirs).
  const swing = writtenSwing(score);
  for (const voice of VOICES) {
    const slurred = slurredIds(part, voice);
    const lanes = part.measures.map((measure) => lane(measure, voice));
    const gains = noteLoudness(lanes.flatMap((events) => events.filter((e) => e.pitches.length)));
    let nth = 0;
    let held = new Map<number, SoundingNote>();
    for (let m = 0; m < score.bars.length; m++) {
      const cap = capacityAt(score, m);
      let tick = 0;
      if (!lanes[m]?.length) held = new Map();
      for (const ev of lanes[m] ?? []) {
        current = ev;
        const written = eventTicks(ev, cap);
        const swungAt = swing(m, tick, !!ev.tuplet);
        const len = swing(m, tick + written, !!ev.tuplet) - swungAt;
        const start = starts[m] + swungAt;
        const nextHeld = new Map<number, SoundingNote>();
        if (ev.pitches.length) {
          // Percussion: ghost notes are soft here too.
          const velocity = velocityFor(gains[nth++] * (kit && isGhost(ev) ? GHOST_LEVEL : 1));
          const clip = noteClip(ev, slurred.has(ev.id), false);
          const tiedIn = ev.pitches.some((p) => held.has(midi(p)));
          const graces = tiedIn ? [] : (ev.graces ?? []).filter((g) => g.pitches.length);
          const plan = gracePlan(graces, len * secPerTick, ev.dots > 0);
          const lead = plan.lead / secPerTick;
          let at = start;
          graces.forEach((g, gi) => {
            const d = plan.durs[gi] / secPerTick;
            for (const p of g.pitches) out.push({ start: at, len: d, note: midi(p), velocity });
            at += d;
          });
          for (const pitch of ev.pitches) {
            const n = midi(pitch);
            let note = held.get(n);
            if (note) note.len += len * clip;
            else {
              note = { start: start + lead, len: (len - lead) * clip, note: n, velocity };
              out.push(note);
            }
            if (ev.tie) nextHeld.set(n, note);
          }
        }
        held = nextHeld;
        tick += written;
      }
    }
  }
  return out.sort((a, b) => a.start - b.start || a.note - b.note);
}

// ---------------------------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------------------------

/** A full bar of the opening time signature. */
function barTicksOf(score: Score): number {
  return barTicks(score.bars[0]?.time ?? { beats: 4, beatType: 4 });
}

/** Pedalling: a staff's pedal marks, from any voice, in model ticks from the start of the score. */
export function pedalPoints(score: Score, part: Part): { pos: number; mark: PedalMark }[] {
  const { starts } = barStarts(score);
  const out: { pos: number; mark: PedalMark }[] = [];
  part.measures.forEach((measure, m) => {
    const cap = capacityAt(score, m);
    for (const { events } of voicesOf(measure)) {
      let tick = 0;
      for (const ev of events) {
        if (ev.pedal) out.push({ pos: starts[m] + tick, mark: ev.pedal });
        tick += eventTicks(ev, cap);
      }
    }
  });
  return out.sort((a, b) => a.pos - b.pos);
}

/** Channels for tracks in order, skipping channel 10 (index 9), which General MIDI keeps for drums. */
function channelFor(track: number): number {
  const ch = track % 15;
  return ch < 9 ? ch : ch + 1;
}

function timeSigMeta(time: TimeSig): number[] {
  const dd = Math.max(0, Math.round(Math.log2(time.beatType)));
  // MIDI clocks (24 a quarter) per metronome click: the beat, or the dotted beat in compound time.
  const clocks = Math.round((96 / time.beatType) * (isCompound(time) ? 3 : 1));
  return meta(0x58, [time.beats & 0xff, dd, clocks & 0xff, 8]);
}

function keySigMeta(key: number): number[] {
  return meta(0x59, [clampKey(key) & 0xff, 0]);
}

/** Write the score as a type 1 Standard MIDI File: a conductor track, then one track per instrument. */
export function toMidi(written: Score): Uint8Array {
  const score = soundingScore(written);
  const { starts, total } = barStarts(score);
  // Bar structure: a pickup bar is written as the end of a full bar, so the file's bar lines fall
  // where the score's do (and reading the file back finds the pickup again).
  const pad = pickupTicks(score) ? barTicksOf(score) - (pickupTicks(score) as number) : 0;
  const at = (t: number) => fileTicks(t + pad);
  const end = at(total);

  const conductor: TrackEvent[] = [
    { tick: 0, order: 0, bytes: meta(0x03, text(score.title.trim() || 'Untitled score')) },
    { tick: 0, order: 1, bytes: meta(0x51, u32(Math.round(60_000_000 / score.tempo)).slice(1)) },
  ];
  // Title page: the copyright notice (first in the file, as the format asks), and the other lines as text.
  const details = titleDetails(score);
  if (details.copyright) conductor.unshift({ tick: 0, order: 0, bytes: meta(0x02, text(details.copyright)) });
  for (const line of [details.subtitle, details.lyricist, details.arranger, details.dedication]) {
    if (line) conductor.push({ tick: 0, order: 1, bytes: meta(0x01, text(line)) });
  }
  score.bars.forEach((bar: BarAttrs, m) => {
    const tick = m === 0 ? 0 : at(starts[m]);
    if (bar.time) conductor.push({ tick, order: 2, bytes: timeSigMeta(bar.time) });
    if (bar.key !== undefined) conductor.push({ tick, order: 3, bytes: keySigMeta(bar.key) });
  });
  // Text and string markings: tempo text with a metronome mark, rit. and accel. (in steps of a beat).
  for (const step of tempoSteps(score)) {
    conductor.push({ tick: step.pos === 0 ? 0 : at(step.pos), order: 1, bytes: meta(0x51, u32(Math.round(60_000_000 / step.bpm)).slice(1)) });
  }

  const tracks = [trackChunk(conductor, end)];
  const blocks = instrumentBlocks(score.parts);
  // --- Chord playback: the accompaniment on tracks of its own, after the instruments.
  const accompaniment = chordTracks(score, blocks.length, at, end);
  // Quarter-tones: the channels no instrument or chord track uses, for the notes a quarter-tone up.
  let nextFree = blocks.length + accompaniment.length;
  blocks.forEach((block, i) => {
    // Percussion: drum staves play on channel 10, where General MIDI keeps the drum kit.
    const drums = isPercussion(block[0].instrument);
    const ch = drums ? DRUM_CHANNEL : channelFor(i);
    const played = block.map((part) => partNotes(score, part));
    const hasQuarters = !drums && played.some((notes) => notes.some(isQuarter));
    const second = hasQuarters && nextFree < MELODIC_CHANNELS ? channelFor(nextFree++) : null;
    // No channel left: bend the instrument's own (when it has one to itself) where nothing else sounds.
    const alone = i < MELODIC_CHANNELS && i + MELODIC_CHANNELS >= blocks.length + accompaniment.length;
    const bent = hasQuarters && second === null && alone ? bendableNotes(played.flat()) : new Set<SoundingNote>();
    const program = GM_PROGRAMS[block[0].instrument] ?? 0;
    const events: TrackEvent[] = [
      { tick: 0, order: 0, bytes: meta(0x03, text(block[0].name || instrumentById(block[0].instrument).name)) },
      { tick: 0, order: 1, bytes: [0xc0 | ch, program] },
    ];
    // Playback mix: fader (with the master), pan and reverb send as controllers 7, 10 and 91. A score
    // never mixed leaves them out: its levels are the General MIDI defaults (100, 64, 40) anyway.
    const strip = channelSettings(score, channelKey(score.parts, block[0].id));
    const mixed = !!score.mix && (!!score.mix.channels || score.mix.master !== undefined || score.mix.reverb !== undefined);
    if (mixed) for (const c of second === null ? [ch] : [ch, second]) events.push(
      { tick: 0, order: 1, bytes: [0xb0 | c, 7, midiVolume(strip.volume + masterDb(score))] },
      { tick: 0, order: 1, bytes: [0xb0 | c, 10, midiPan(strip.pan)] },
      { tick: 0, order: 1, bytes: [0xb0 | c, 91, midiReverb(strip.reverb, roomAmount(score))] },
    );
    if (second !== null) events.push(
      { tick: 0, order: 1, bytes: [0xc0 | second, program] },
      { tick: 0, order: 1, bytes: [0xe0 | second, ...QUARTER_BEND] },
    );
    let last = end;
    block.forEach((part, pi) => {
      for (const n of played[pi]) {
        const on = at(n.start);
        const off = Math.max(on + 1, at(n.start + n.len));
        const c = second !== null && isQuarter(n) ? second : ch;
        const key = Math.floor(n.note) & 0x7f;
        events.push({ tick: on, order: 3, bytes: [0x90 | c, key, n.velocity] });
        events.push({ tick: off, order: 2, bytes: [0x80 | c, key, 64] });
        last = Math.max(last, off);
      }
      // Pedalling: the sustain pedal (controller 64). A release comes before the notes at its
      // moment, a press after them, so a change catches the new notes and not the old ones.
      for (const p of pedalPoints(score, part)) {
        const tick = at(p.pos);
        for (const c of second === null ? [ch] : [ch, second]) {
          if (p.mark !== 'down') events.push({ tick, order: 2, bytes: [0xb0 | c, 64, 0] });
          if (p.mark !== 'up') events.push({ tick, order: 4, bytes: [0xb0 | c, 64, 127] });
        }
      }
    });
    if (bent.size) events.push(...ownChannelBends(played.flat(), bent, ch, at));
    tracks.push(trackChunk(events, last));
  });

  tracks.push(...accompaniment);

  const header = [...text('MThd'), ...u32(6), ...u16(1), ...u16(tracks.length), ...u16(PPQ)];
  return new Uint8Array([...header, ...tracks.flat()]);
}

// --- Quarter-tones ------------------------------------------------------------------------------
//
// A MIDI note is a whole semitone, and a pitch bend moves everything on its channel. So an
// instrument's quarter-tones go on a second channel (same track, same sound and controllers) that
// stays bent up a quarter-tone from start to finish: chords mixing them with ordinary notes, and
// notes still ringing, all sound right. The limit is MIDI's 15 pitched channels. Past them an
// instrument's own channel is bent for the quarter-tones that sound without any ordinary note of
// that instrument, and the rest are written as the semitone below.

/** Channels for pitched instruments: all 16 but the drums'. */
const MELODIC_CHANNELS = 15;

/** A quarter-tone up as a pitch bend, low byte first, on General MIDI's range of two semitones each way. */
const BEND_CENTRE = 8192;
const QUARTER_UP = BEND_CENTRE + BEND_CENTRE / 4;
const bendBytes = (v: number) => [v & 0x7f, v >> 7];
const QUARTER_BEND = bendBytes(QUARTER_UP);

const isQuarter = (n: { note: number }) => !Number.isInteger(n.note);

/** The quarter-tones among an instrument's notes that sound while none of its ordinary notes do. */
function bendableNotes(notes: SoundingNote[]): Set<SoundingNote> {
  const plain = notes.filter((n) => !isQuarter(n));
  return new Set(notes.filter((n) => isQuarter(n) && !plain.some((p) => p.start < n.start + n.len && n.start < p.start + p.len)));
}

/** The bends for those notes on the instrument's own channel: on as they start, off as the next ordinary note does. */
function ownChannelBends(notes: SoundingNote[], bent: Set<SoundingNote>, ch: number, at: (t: number) => number): TrackEvent[] {
  const out: TrackEvent[] = [];
  let up = false;
  for (const n of [...notes].sort((a, b) => a.start - b.start)) {
    // Rounded quarter-tones leave the bend as it is: a bent note may still be sounding.
    if (bent.has(n) === up || (isQuarter(n) && !bent.has(n))) continue;
    up = !up;
    out.push({ tick: at(n.start), order: 2.5, bytes: [0xe0 | ch, ...bendBytes(up ? QUARTER_UP : BEND_CENTRE)] });
  }
  return out;
}

// --- Chord playback ----------------------------------------------------------------------------

/** General MIDI programs for the accompaniment: grand piano, nylon guitar, acoustic bass. */
const CHORD_PROGRAMS: Record<ChordVoice, number> = { piano: 0, guitar: 24, bass: 32 };
const CHORD_TRACK_NAMES: Record<ChordVoice, string> = { piano: 'Chords (piano)', guitar: 'Chords (guitar)', bass: 'Chords (bass)' };

/**
 * The chord playback notes as MIDI tracks, one per sound (piano, guitar, bass), on the channels
 * after the instruments'. Swing is written into the times as for the instruments; jazz swings
 * even where the score is straight. None when chord playback is off or muted.
 */
export function chordTracks(score: Score, firstTrack: number, at: (t: number) => number, end: number): number[][] {
  const order = score.bars.map((_, m) => m);
  const swing = writtenSwing(score);
  const notes = chordPlayNotes(score, order, { swung: (m) => swingable(timeAtBar(score, m)) && swing(m, TICKS_PER_QUARTER / 2) !== TICKS_PER_QUARTER / 2 });
  if (!notes.length) return [];
  const { starts } = barStarts(score);
  const forced = { style: 'swing' as const, unit: '8' as const };
  const ticksPerSecond = (score.tempo / 60) * TICKS_PER_QUARTER;
  const pos = (m: number, tick: number, jazz: boolean): number => {
    const cap = capacityAt(score, m);
    const time = timeAtBar(score, m);
    let t = swing(m, tick);
    if (jazz && t === tick && swing(m, TICKS_PER_QUARTER / 2) === TICKS_PER_QUARTER / 2 && swingable(time)) t = Math.max(0, Math.min(cap, swingTick(tick, forced, swingPhase(time, cap))));
    return starts[m] + t;
  };
  const strip = channelSettings(score, CHORDS_CHANNEL);
  const mixed = !!score.mix && (!!score.mix.channels || score.mix.master !== undefined || score.mix.reverb !== undefined);
  const out: number[][] = [];
  (['piano', 'guitar', 'bass'] as ChordVoice[]).forEach((voice) => {
    const mine = notes.filter((n) => n.voice === voice);
    if (!mine.length) return;
    const ch = channelFor(firstTrack + out.length);
    const events: TrackEvent[] = [
      { tick: 0, order: 0, bytes: meta(0x03, text(CHORD_TRACK_NAMES[voice])) },
      { tick: 0, order: 1, bytes: [0xc0 | ch, CHORD_PROGRAMS[voice]] },
    ];
    if (mixed)
      events.push(
        { tick: 0, order: 1, bytes: [0xb0 | ch, 7, midiVolume(strip.volume + masterDb(score))] },
        { tick: 0, order: 1, bytes: [0xb0 | ch, 10, midiPan(strip.pan)] },
        { tick: 0, order: 1, bytes: [0xb0 | ch, 91, midiReverb(strip.reverb, roomAmount(score))] },
      );
    let last = end;
    for (const n of mine) {
      const start = pos(n.k, n.tick, !!n.swing) + (n.delay ?? 0) * ticksPerSecond;
      const on = at(start);
      const off = Math.max(on + 1, at(pos(n.endK, n.endTick, !!n.swing)));
      events.push({ tick: on, order: 3, bytes: [0x90 | ch, n.midi & 0x7f, velocityFor(n.gain)] });
      events.push({ tick: off, order: 2, bytes: [0x80 | ch, n.midi & 0x7f, 64] });
      last = Math.max(last, off);
    }
    out.push(trackChunk(events, last));
  });
  return out;
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------

export type SmfEvent =
  | { tick: number; kind: 'on' | 'off'; ch: number; note: number; vel: number }
  | { tick: number; kind: 'program'; ch: number; program: number }
  | { tick: number; kind: 'cc'; ch: number; controller: number; value: number }
  | { tick: number; kind: 'bend'; ch: number; value: number }
  | { tick: number; kind: 'meta'; type: number; data: Uint8Array }
  | { tick: number; kind: 'other' };

export interface Smf {
  format: number;
  division: number;
  tracks: SmfEvent[][];
}

const NOT_MIDI = 'This is not a MIDI file, or it is damaged.';

/** Parse a Standard MIDI File (format 0, 1 or 2). Running status and sysex are handled. */
export function parseSmf(bytes: Uint8Array): Smf {
  let pos = 0;
  const need = (n: number) => {
    if (pos + n > bytes.length) throw new Error(NOT_MIDI);
  };
  const tag = () => {
    need(4);
    const s = String.fromCharCode(...bytes.subarray(pos, pos + 4));
    pos += 4;
    return s;
  };
  const read32 = () => {
    need(4);
    const v = ((bytes[pos] << 24) >>> 0) + (bytes[pos + 1] << 16) + (bytes[pos + 2] << 8) + bytes[pos + 3];
    pos += 4;
    return v;
  };
  const read16 = () => {
    need(2);
    const v = (bytes[pos] << 8) | bytes[pos + 1];
    pos += 2;
    return v;
  };
  const readVlq = (limit: number) => {
    let v = 0;
    for (let i = 0; i < 4; i++) {
      if (pos >= limit) throw new Error(NOT_MIDI);
      const b = bytes[pos++];
      v = v * 128 + (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw new Error(NOT_MIDI);
  };

  if (tag() !== 'MThd') throw new Error(NOT_MIDI);
  const headerLen = read32();
  const headerEnd = pos + headerLen;
  const format = read16();
  const count = read16();
  const division = read16();
  pos = headerEnd;

  const tracks: SmfEvent[][] = [];
  while (tracks.length < count && pos + 8 <= bytes.length) {
    const id = tag();
    const len = read32();
    const end = Math.min(bytes.length, pos + len);
    if (id !== 'MTrk') {
      pos = end;
      continue;
    }
    const events: SmfEvent[] = [];
    let tick = 0;
    let running = 0;
    while (pos < end) {
      tick += readVlq(end);
      let status = bytes[pos];
      if (status & 0x80) pos++;
      else if (running) status = running;
      else throw new Error(NOT_MIDI);
      if (status === 0xff) {
        const type = bytes[pos++];
        const n = readVlq(end);
        events.push({ tick, kind: 'meta', type, data: bytes.slice(pos, pos + n) });
        pos += n;
        if (type === 0x2f) break;
      } else if (status === 0xf0 || status === 0xf7) {
        pos += readVlq(end);
        events.push({ tick, kind: 'other' });
      } else if (status >= 0xf0) {
        // System common/real-time messages should not appear in files; skip their data bytes.
        pos += status === 0xf2 ? 2 : status === 0xf3 || status === 0xf1 ? 1 : 0;
      } else {
        running = status;
        const type = status & 0xf0;
        const ch = status & 0x0f;
        const a = bytes[pos++];
        const b = type === 0xc0 || type === 0xd0 ? 0 : bytes[pos++];
        if (type === 0x90 && b > 0) events.push({ tick, kind: 'on', ch, note: a, vel: b });
        else if (type === 0x80 || type === 0x90) events.push({ tick, kind: 'off', ch, note: a, vel: b });
        else if (type === 0xc0) events.push({ tick, kind: 'program', ch, program: a });
        else if (type === 0xb0) events.push({ tick, kind: 'cc', ch, controller: a, value: b });
        else if (type === 0xe0) events.push({ tick, kind: 'bend', ch, value: a | (b << 7) });
        else events.push({ tick, kind: 'other' });
      }
    }
    pos = end;
    tracks.push(events);
  }
  if (!tracks.length) throw new Error(NOT_MIDI);
  return { format, division, tracks };
}

// ---------------------------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------------------------

const Q = TICKS_PER_QUARTER;
const SIXTEENTH = Q / 4;

/** Velocity bands back to written dynamics (the inverse of velocityFor at each level). */
const VELOCITY_DYNAMICS: [velocity: number, dynamic: Dynamic][] = [
  [32, 'pp'],
  [44, 'p'],
  [62, 'mp'],
  [80, 'mf'],
  [100, 'f'],
  [120, 'ff'],
];

export function dynamicForVelocity(velocity: number): Dynamic {
  let best = VELOCITY_DYNAMICS[0];
  for (const band of VELOCITY_DYNAMICS) if (Math.abs(band[0] - velocity) < Math.abs(best[0] - velocity)) best = band;
  return best[1];
}

/** Instrument for a General MIDI program, when there is a close match. */
function instrumentForProgram(program: number, clef: Clef): string | null {
  const exact = Object.entries(GM_PROGRAMS).find(([, p]) => p === program);
  if (program === 52 || program === 53 || program === 54) return clef === 'bass' ? 'bass-voice' : 'soprano';
  if (exact) return exact[0];
  if (program < 8) return 'piano';
  if (program >= 8 && program < 16) return 'vibraphone';
  if (program >= 16 && program < 24) return 'organ';
  if (program >= 48 && program < 52) return 'string-section';
  if (program >= 80 && program < 88) return 'synth-lead';
  if (program >= 88 && program < 96) return 'synth-pad';
  if (program >= 24 && program < 32) return 'guitar';
  if (program >= 32 && program < 40) return 'bass-guitar';
  if (program >= 44 && program < 52) return clef === 'bass' ? 'cello' : 'violin';
  if (program >= 56 && program < 64) return clef === 'bass' ? 'trombone' : 'trumpet';
  if (program >= 64 && program < 72) return clef === 'bass' ? 'bassoon' : 'oboe';
  if (program >= 72 && program < 80) return 'flute';
  return null;
}

/** Treble or bass, from where most of the notes lie. */
function clefForRange(notes: ReadNote[]): Clef {
  const sorted = notes.map((n) => n.note).sort((a, b) => a - b);
  return (sorted[Math.floor(sorted.length / 2)] ?? 60) >= 57 ? 'treble' : 'bass';
}

interface ImportCounts {
  moved: number;
  cut: number;
  /** Notes written in voices 2 to 4. */
  extra: number;
  legato: number;
}

/** The key signature in force in a bar of the grid. */
function keyOfBar(grid: BarGrid, m: number): number {
  for (let i = m; i >= 0; i--) if (grid.bars[i].key !== undefined) return grid.bars[i].key as number;
  return 0;
}

// --- Percussion: channel 10 -----------------------------------------------------------------------

/**
 * A drum kit staff from channel 10 notes. Drum notes are hits, so each lasts until the next hit (a
 * quarter at most); hands go in voice 1 (stems up) and feet (bass drum, hi-hat pedal) in voice 2,
 * as drum parts are written. Each key goes where the kit's drum map writes it.
 */
function buildDrumStaff(grid: BarGrid, notes: ReadNote[], counts: ImportCounts): Measure[] {
  const kit = drumKit('drum-kit');
  if (!kit) return grid.starts.map(() => emptyMeasure());
  const spell = (note: number) => pitchForGm(kit, note);
  const feet = (n: ReadNote) => isFeet(kit, spell(n.note));
  const ring = (list: ReadNote[]): ReadNote[] => {
    const starts = [...new Set(list.map((n) => n.start))].sort((a, b) => a - b);
    return list.map((n) => {
      const next = starts.find((t) => t > n.start);
      return { ...n, end: Math.min(n.start + Q, next ?? n.start + Q) };
    });
  };
  const hands = buildStaff(grid, ring(notes.filter((n) => !feet(n))), counts, true, spell);
  const lower = notes.filter(feet);
  if (!lower.length) return hands;
  const feetBars = buildStaff(grid, ring(lower), counts, false, spell);
  return hands.map((bar, m) => {
    const kick = feetBars[m].events;
    if (!kick.some((e) => e.pitches.length)) return bar;
    // Feet in voice 2 (or the next free voice that has its stems down, then any).
    const free = ([2, 4, 3] as const).find((v) => !voiceOf(bar, v));
    if (free) setVoiceEvents(bar, free, kick);
    return bar;
  });
}

const voiceOf = (bar: Measure, v: VoiceNo) => (v === 2 ? bar.voice2 : v === 3 ? bar.voice3 : bar.voice4);

/**
 * Turn one staff's notes into measures that each add up to a full bar: snapped to the grid,
 * shared out between up to four voices, with dynamics from the velocity of each bar.
 */
function buildStaff(
  grid: BarGrid,
  notes: ReadNote[],
  counts: ImportCounts,
  withDynamics = true,
  spell: (note: number, m: number) => Pitch = (note, m) => spellMidi(note, keyOfBar(grid, m)),
): Measure[] {
  counts.legato += trimLegato(notes);
  const snapped = snapNotes(grid, notes);
  counts.moved += snapped.moved;
  const { lanes, cut } = allocateLanes(snapped.notes);
  counts.cut += cut;
  const maps = voicesByBar(grid, lanes);
  // Dynamics follow the average velocity of each bar, and only change when the new level is clear,
  // so the small ups and downs of live playing do not litter the page. They go on voice 1.
  const sums = grid.starts.map(() => [0, 0]);
  for (const n of notes) {
    const b = sums[barOf(grid, n.start)];
    b[0] += n.vel;
    b[1] += 1;
  }
  // Playback starts at mezzo-forte, so that needs no mark.
  let dyn: Dynamic = 'mf';
  const marked = new Set<number>();
  // Items in time order, so dynamics are decided in the order the music goes.
  const firstInBar = new Map<number, Item>();
  for (let m = 0; m < grid.starts.length; m++) {
    let first: Item | undefined;
    lanes.forEach((lane, li) => {
      if ((maps[m].get(li) ?? 1) !== 1) return;
      for (const it of lane) {
        if (it.start < grid.starts[m] || it.start >= grid.starts[m] + grid.caps[m]) continue;
        if (!first || it.start < first.start) first = it;
        break;
      }
    });
    if (first) firstInBar.set(m, first);
  }
  const dynamicFor = (item: Item, bar: number, voice: VoiceNo): Dynamic | undefined => {
    if (!withDynamics || voice !== 1 || firstInBar.get(bar) !== item || marked.has(bar) || !sums[bar][1]) return undefined;
    marked.add(bar);
    const mean = sums[bar][0] / sums[bar][1];
    const d = dynamicForVelocity(mean);
    const centre = VELOCITY_DYNAMICS.find(([, x]) => x === d)?.[0] ?? mean;
    if (d === dyn || Math.abs(mean - centre) > 8) return undefined;
    dyn = d;
    return d;
  };
  // Decide dynamics bar by bar first, then write.
  const dynamics = new Map<Item, Dynamic>();
  for (const [bar, item] of [...firstInBar.entries()].sort((a, b) => a[0] - b[0])) {
    const d = dynamicFor(item, bar, 1);
    if (d) dynamics.set(item, d);
  }
  const written = writeVoices(
    grid,
    lanes,
    maps,
    spell,
    (item, _bar, voice) => {
      const d = voice === 1 ? dynamics.get(item) : undefined;
      return d ? { dynamic: d } : {};
    },
  );
  counts.extra += written.extra;

  return grid.starts.map((_, m) => {
    const time = grid.times[m];
    const main = written.raw[m][1].length || written.tuplets[m][1].length ? buildMeasure(time, written.raw[m][1], written.tuplets[m][1]) : emptyMeasure();
    const out: Measure = { ...main };
    for (const v of EXTRA_VOICES) {
      if (!written.raw[m][v].length && !written.tuplets[m][v].length) continue;
      const extra = buildMeasure(time, written.raw[m][v], written.tuplets[m][v]);
      if (extra.events.some((e) => e.pitches.length)) setVoiceEvents(out, v, extra.events);
    }
    return out;
  });
}

/**
 * The voice-1 event of a staff for a moment: the one starting at or after `tick` ('after'), or
 * the one starting nearest it ('nearest'). Searches into the next bars when the bar has none.
 */
function eventFor(grid: BarGrid, measures: Measure[], tick: number, how: 'after' | 'nearest'): NoteEvent | null {
  const m = barOf(grid, tick);
  let best: { ev: NoteEvent; d: number } | null = null;
  for (let b = m; b < Math.min(measures.length, m + 2); b++) {
    let pos = grid.starts[b];
    for (const ev of measures[b].events) {
      const d = pos - tick;
      if (how === 'after' ? d >= 0 : true) {
        if (how === 'after') return ev;
        if (!best || Math.abs(d) < best.d) best = { ev, d: Math.abs(d) };
      }
      pos += eventTicks(ev, grid.caps[b]);
    }
  }
  return best?.ev ?? null;
}

/** Read a .mid / .midi file into a score, and list what had to be simplified. */
export function fromMidi(bytes: Uint8Array): ImportResult {
  const smf = parseSmf(bytes);
  if (smf.division & 0x8000) throw new Error('This MIDI file counts time in SMPTE frames, which is not supported. Save it with beats (PPQ) timing.');
  const division = smf.division || PPQ;
  const toModel = (t: number) => (t * Q) / division;

  const tempos: { tick: number; bpm: number }[] = [];
  const times: { tick: number; time: TimeSig }[] = [];
  const keys: { tick: number; key: number }[] = [];
  const names: string[] = [];
  let copyright = '';
  let drums = 0;
  let controllers = false;
  // Notes and sustain pedal by track and channel; format 0 files keep everything in one track.
  const groups = new Map<string, { track: number; ch: number; notes: ReadNote[]; program: number | null; pedal: { tick: number; down: boolean }[]; bends: { tick: number; value: number }[] }>();

  smf.tracks.forEach((events, track) => {
    const open = new Map<string, { tick: number; vel: number }[]>();
    let trackEnd = 0;
    for (const ev of events) {
      trackEnd = Math.max(trackEnd, ev.tick);
      if (ev.kind === 'meta') {
        if (ev.type === 0x51 && ev.data.length >= 3) {
          const us = (ev.data[0] << 16) | (ev.data[1] << 8) | ev.data[2];
          if (us > 0) tempos.push({ tick: toModel(ev.tick), bpm: 60_000_000 / us });
        } else if (ev.type === 0x58 && ev.data.length >= 2) {
          times.push({ tick: toModel(ev.tick), time: { beats: Math.max(1, ev.data[0]), beatType: 2 ** Math.min(5, ev.data[1]) } });
        } else if (ev.type === 0x59 && ev.data.length >= 1) {
          keys.push({ tick: toModel(ev.tick), key: clampKey(ev.data[0] > 127 ? ev.data[0] - 256 : ev.data[0]) });
        } else if (ev.type === 0x03 && names[track] === undefined) {
          names[track] = new TextDecoder().decode(ev.data).trim();
        } else if (ev.type === 0x02 && !copyright) {
          copyright = latinOrUtf8(ev.data).replace(/\0/g, '').trim();
        }
        continue;
      }
      if (ev.kind === 'other') {
        controllers = true;
        continue;
      }
      const id = `${track}:${ev.ch}`;
      const group = groups.get(id) ?? { track, ch: ev.ch, notes: [], program: null, pedal: [], bends: [] };
      groups.set(id, group);
      if (ev.kind === 'program') {
        if (!group.notes.length) group.program = ev.program;
        continue;
      }
      if (ev.kind === 'bend') {
        group.bends.push({ tick: toModel(ev.tick), value: ev.value });
        continue;
      }
      if (ev.kind === 'cc') {
        // Pedalling: the sustain pedal (controller 64) is down from 64 up.
        if (ev.controller === 64) group.pedal.push({ tick: toModel(ev.tick), down: ev.value >= 64 });
        else if (ev.controller !== 7 && ev.controller !== 10 && ev.controller !== 91 && ev.controller !== 121 && ev.controller < 100) controllers = true;
        continue;
      }
      const k = `${ev.ch}:${ev.note}`;
      if (ev.kind === 'on') {
        // Percussion: channel 10 notes are counted here and written on a drum kit staff below.
        if (ev.ch === DRUM_CHANNEL) drums++;
        const list = open.get(k) ?? [];
        list.push({ tick: ev.tick, vel: ev.vel });
        open.set(k, list);
      } else {
        const started = open.get(k)?.shift();
        if (started) group.notes.push({ start: toModel(started.tick), end: toModel(ev.tick), note: ev.note, vel: started.vel });
      }
    }
    // Notes never switched off end with their track.
    for (const [k, list] of open) {
      const [ch, note] = k.split(':').map(Number);
      const group = groups.get(`${track}:${ch}`);
      for (const s of list) group?.notes.push({ start: toModel(s.tick), end: toModel(Math.max(trackEnd, s.tick + division / 4)), note, vel: s.vel });
    }
  });

  // Quarter-tones as we write them: a track's second channel, bent up a quarter-tone all through,
  // goes back into the first. Any other bend is left out, as it always was.
  for (const g of groups.values()) {
    if (!g.bends.length) continue;
    const first = [...groups.values()].filter((o) => o.track === g.track && o !== g && !o.bends.length && o.ch !== DRUM_CHANNEL && o.program !== null && o.program === g.program);
    const steady = g.bends.length === 1 && g.bends[0].value === QUARTER_UP && g.notes.every((n) => n.start >= g.bends[0].tick);
    if (!steady || first.length !== 1 || g.ch === DRUM_CHANNEL) {
      controllers = true;
      continue;
    }
    first[0].notes.push(...g.notes.map((n) => ({ ...n, note: n.note + 0.5 })));
    g.notes = [];
  }

  const voiced = [...groups.values()].filter((g) => g.notes.length).sort((a, b) => a.track - b.track || a.ch - b.ch);
  if (!voiced.length) throw new Error('No notes were found in this MIDI file.');
  for (const g of voiced) g.notes.sort((a, b) => a.start - b.start || a.note - b.note);
  times.sort((a, b) => a.tick - b.tick);
  keys.sort((a, b) => a.tick - b.tick);

  // Pickup: decided on all the notes, then everything moves to the score's own start.
  const opening = times[0]?.tick === 0 ? times[0].time : { beats: 4, beatType: 4 };
  const pickup = detectPickup(
    voiced.flatMap((g) => g.notes),
    opening,
    { timeGiven: times[0]?.tick === 0, oneTime: new Set(times.map((t) => `${t.time.beats}/${t.time.beatType}`)).size <= 1 },
  );
  const shift = pickup?.shift ?? 0;
  if (shift) {
    const move = <T extends { tick: number }>(list: T[]) => list.forEach((e) => (e.tick = Math.max(0, e.tick - shift)));
    move(times);
    move(keys);
    move(tempos);
    for (const g of voiced) {
      for (const n of g.notes) {
        n.start -= shift;
        n.end -= shift;
      }
      for (const p of g.pedal) p.tick = Math.max(0, p.tick - shift);
    }
  }

  const lastEnd = Math.max(...voiced.flatMap((g) => g.notes.map((n) => n.end)));
  const grid = layBars(times, keys, lastEnd - SIXTEENTH / 2, pickup?.pickup);

  const counts: ImportCounts = { moved: 0, cut: 0, extra: 0, legato: 0 };
  const parts: Part[] = [];
  /** Pedalling: the staff each group's pedal goes on. */
  const pedalStaff: { part: Part; pedal: { tick: number; down: boolean }[] }[] = [];
  const channelsInTrack = (track: number) => voiced.filter((g) => g.track === track).length;
  let handsSplit = false;
  for (const g of voiced) {
    let name = names[g.track] ?? '';
    if (name && channelsInTrack(g.track) > 1) name = `${name} (channel ${g.ch + 1})`;
    // --- Percussion: channel 10 becomes a drum kit staff, hands in voice 1 and feet in voice 2.
    if (g.ch === DRUM_CHANNEL) {
      const part: Part = { id: uid(), name: name || 'Drum kit', instrument: 'drum-kit', clef: 'percussion', measures: buildDrumStaff(grid, g.notes, counts) };
      parts.push(part);
      continue;
    }
    const rangeClef = clefForRange(g.notes);
    const byName = name ? instrumentFromName(name) : null;
    // No program change means program 0, a piano, in General MIDI.
    const instrument = (g.program !== null ? instrumentForProgram(g.program, rangeClef) : null) ?? byName?.id ?? (g.program === null ? 'piano' : rangeClef === 'bass' ? 'cello' : 'violin');
    const inst = instrumentById(instrument);
    const partName = name || inst.name;
    const low = Math.min(...g.notes.map((n) => n.note));
    const high = Math.max(...g.notes.map((n) => n.note));
    if (inst.staves.length > 1 && low < 60 && high >= 60) {
      // Piano (and other braced instruments): the hands are found from where each is playing (see splitHands).
      const { upper, lower } = splitHands(g.notes);
      handsSplit ||= upper.some((n) => n.note < 60) || lower.some((n) => n.note >= 60);
      const group = uid();
      const right: Part = { id: uid(), name: partName, instrument, clef: 'treble', measures: buildStaff(grid, upper, counts), group };
      const left: Part = { id: uid(), name: partName, instrument, clef: 'bass', measures: buildStaff(grid, lower, counts, !upper.length), group };
      if (!upper.length) right.measures = grid.starts.map(() => emptyMeasure());
      parts.push(right, left);
      pedalStaff.push({ part: left, pedal: g.pedal });
    } else {
      // Transposing instruments are written away from where they sound: keep their own clef.
      const ownClef = inst.transposition || (inst.staves[0].clef !== 'treble' && inst.staves[0].clef !== 'bass');
      const clef = instrument !== 'piano' && ownClef ? inst.staves[0].clef : rangeClef;
      const part: Part = { id: uid(), name: partName, instrument, clef, measures: buildStaff(grid, g.notes, counts) };
      parts.push(part);
      pedalStaff.push({ part, pedal: g.pedal });
    }
  }

  // --- Pedalling: presses and releases, snapped to 16ths, on the note or rest nearest each.
  let pedalMarks = 0;
  for (const { part, pedal } of pedalStaff) {
    let down = false;
    const changes: { tick: number; down: boolean }[] = [];
    for (const p of [...pedal].sort((a, b) => a.tick - b.tick)) {
      if (p.down === down) continue;
      down = p.down;
      changes.push({ tick: roundIn(grid, p.tick, SIXTEENTH).abs, down });
    }
    const scoreEnd = grid.starts[grid.starts.length - 1] + grid.caps[grid.caps.length - 1];
    for (const c of changes) {
      // A release at the very end needs no mark: the pedal is held to the end anyway.
      if (c.tick >= scoreEnd) continue;
      const ev = eventFor(grid, part.measures, c.tick, 'nearest');
      if (!ev) continue;
      const before = ev.pedal;
      // A release and a press on the same note are a change; a press and a release cancel out.
      if (c.down) ev.pedal = before === 'up' || before === 'change' ? 'change' : 'down';
      else if (before === 'down') delete ev.pedal;
      else ev.pedal = 'up';
    }
    pedalMarks += part.measures.reduce((n, m) => n + m.events.filter((e) => e.pedal).length, 0);
  }

  // --- Tempo: every tempo event is kept, as tempo text on the top staff (see planTempo).
  const plan = planTempo(tempos);
  const top = parts[0];
  for (const t of plan.marks) {
    const ev = eventFor(grid, top.measures, roundIn(grid, t.tick, SIXTEENTH).abs, 'after');
    if (ev) ev.tempoText = t.text;
  }

  const warnings: string[] = [];
  const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  if (counts.moved) warnings.push(`${count(counts.moved, 'note')} snapped to the nearest 16th or triplet.`);
  if (counts.legato) warnings.push(`${count(counts.legato, 'legato overlap')} trimmed.`);
  if (counts.extra) warnings.push(`${count(counts.extra, 'overlapping note')} went into voices 2 to 4.`);
  if (counts.cut) warnings.push(`${count(counts.cut, 'note')} shortened or left out where more than four lines overlap.`);
  if (pickup) warnings.push(`Starts with a pickup bar of ${count(pickup.pickup / ((Q * 4) / opening.beatType), 'beat')}.`);
  if (handsSplit) warnings.push('Piano hands split by hand position, not at middle C.');
  if (pedalMarks) warnings.push(`${count(pedalMarks, 'pedal mark')} added under the ${pedalStaff.some((s) => s.part.group) ? 'left hand' : 'staff'}.`);
  if (plan.steps || plan.ramps) {
    const what = [plan.steps ? count(plan.steps, 'metronome mark') : '', plan.ramps ? count(plan.ramps, 'rit. or accel.', 'rit. or accel. marks') : ''].filter(Boolean).join(' and ');
    warnings.push(`Tempo changes written as ${what}${plan.smoothed ? `; ${count(plan.smoothed, 'smaller change')} smoothed out` : ''}.`);
  } else if (plan.smoothed) warnings.push('Tempo changes of less than 3% left out.');
  if (drums) warnings.push(`${drums} drum notes on channel 10 written on a drum kit staff.`);
  if (grid.offBar) warnings.push('A time signature change in the middle of a bar moved to the next bar line.');
  if (controllers) warnings.push('Pitch bends and other controller data left out.');

  // In a type 1 file the first track usually holds only the tempo map; its name is the title.
  const title = smf.format === 1 && !voiced.some((g) => g.track === 0) ? (names[0] ?? '') : '';
  const score: Score = {
    version: 1,
    id: uid(),
    title,
    composer: '',
    ...(copyright ? { copyright } : {}),
    tempo: Math.max(20, Math.min(300, Math.round(plan.start))),
    bars: grid.bars,
    parts,
  };
  return { score, warnings };
}

/** True when the bytes start like a Standard MIDI File. */
export function isMidi(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64;
}

// MIDI keyboard input: chord grouping (its own small module, so the keyboard does not load this one).
export { CHORD_WINDOW_MS, groupNoteOns } from './midiChords';
