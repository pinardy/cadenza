/**
 * Drum grooves written into bars of a drum kit staff as ordinary notes: hands in voice 1 (stems up),
 * feet in voice 2 (stems down). The grooves are in grooves.ts. Pure: no DOM.
 *
 * Swing: a groove with triplets in it (shuffles, swing) is written so that it always sounds in
 * triplets, once. Where the score swings its eighths, a long-short pair is written as two plain
 * eighths, which playback swings, as jazz charts are written; where it plays straight, the pair is
 * a quarter and an eighth in a triplet, which swing playback leaves alone. A beat that uses the
 * middle of the triplet is written as a triplet either way.
 */
import { TICKS_PER_QUARTER, barTicks, eventTicks, fillRests, isCompound, valueForTicks, type NoteValue } from './durations';
import { applyMoment, hasMoment, momentOf, type MomentMarks } from './edit';
import { grooveById, GROOVE_FILLS, type Groove, type GrooveFillTab, type GrooveForm } from './grooves';
import { beatTicks, readTab, type Stroke } from './grooveTab';
import { swingEffect, swingStyle, swingUnit, swingable, writtenSwing, type Swing } from './mix';
import { barStartTimes } from './performance';
import { DRUM_KITS, soundPitch } from './percussion';
import { samePitch, sortPitches } from './pitch';
import type { Range } from './range';
import { capacityAt, fork, measureRest, ownMeasure, pickupTicks, timeAt, uid } from './score';
import { tempoTextsIn } from './tempo';
import type { Measure, NoteEvent, Part, Score, TimeSig } from './types';
import { setVoiceEvents, voiceEvents, VOICES, voicesOf } from './voices';

export type Variation = 'main' | 'simple' | 'busy';
/** How often a fill ends a phrase: never, every 4 or 8 bars, or only in the last bar. */
export type FillEvery = 0 | 4 | 8 | 'end';

export interface GrooveOptions {
  groove: string;
  variation: Variation;
  fillEvery: FillEvery;
  /** Which fill (0 is the first), or each in turn. */
  fill: 'turns' | number;
  /** A crash cymbal on the first beat after a fill. */
  crash: boolean;
  /** The first bar becomes stick clicks on the beats, and the groove starts in the next. */
  countIn: boolean;
  /** Write over bars that have notes (otherwise they are left as they are). */
  replace: boolean;
}

export const DEFAULT_GROOVE: GrooveOptions = { groove: 'rock', variation: 'main', fillEvery: 4, fill: 'turns', crash: true, countIn: false, replace: false };

/** Texts this module writes over a bar: a new groove takes the old one's away. */
const STICKS = 'sticks';
const OUR_TEXTS = (text: string | undefined) => text === STICKS || text === 'brushes';

// --- What fits a time signature ------------------------------------------------------------------

/** The time signature a groove's tab is looked up by: 2/2 is written as 4/4. */
export function grooveTime(time: TimeSig): string {
  return time.beats === 2 && time.beatType === 2 ? '4/4' : `${time.beats}/${time.beatType}`;
}

export function formFor(groove: Groove, time: TimeSig): Groove['forms'][string] | undefined {
  return groove.forms[grooveTime(time)];
}

/** The variations a groove offers in a time signature, plain first. */
export function variationsOf(form: GrooveForm): Variation[] {
  return (['main', 'simple', 'busy'] as const).filter((v) => !!form[v]);
}

/** The fills a groove has in a time signature: those no longer than its bar. */
export function fillsFor(groove: Groove, time: TimeSig): GrooveFillTab[] {
  const form = formFor(groove, time);
  if (!form) return [];
  const beats = barTicks(time) / beatTicks(time);
  return GROOVE_FILLS[form.fills ?? groove.fills].filter((f) => f.beats <= beats);
}

/** Whether a groove goes in triplets in simple time (a shuffle or swing). */
export function isSwung(groove: Groove, time: TimeSig): boolean {
  const form = formFor(groove, time);
  if (!form || isCompound(time)) return false;
  return readTab(form.main, barTicks(time) / TICKS_PER_QUARTER, TICKS_PER_QUARTER).some((bar) => bar.some((s) => s.at % (TICKS_PER_QUARTER / 4) !== 0));
}

// --- Where a groove goes -------------------------------------------------------------------------

export interface GrooveSpot {
  partId: string;
  /** First and last bar, 0-based and inclusive. */
  from: number;
  to: number;
}

interface PlannedBar {
  bar: number;
  kind: 'count' | 'groove' | 'fill';
  /** Bars since the groove began, which picks the bar of a two-bar groove. */
  step: number;
  fill?: GrooveFillTab;
  crash?: boolean;
}

export interface GroovePlan {
  /** The bars that will be written. */
  bars: PlannedBar[];
  /** Bars that have notes already (written over only when asked). */
  busy: number[];
  /** Bars left alone: a time signature the groove does not come in, or a pickup bar. */
  unfit: number[];
}

/** True when a bar of a staff has notes in any voice, or plays the bars before it (a bar repeat sign). */
export function hasNotes(measure: Measure | undefined): boolean {
  return !!measure && (!!measure.barRepeat || voicesOf(measure).some(({ events }) => events.some((e) => e.pitches.length > 0)));
}

/**
 * What a groove does to each bar. Phrases count from its first bar, over bars it leaves alone too,
 * so the fills stay where the music's phrases end.
 */
export function planGroove(score: Score, spot: GrooveSpot, opts: GrooveOptions): GroovePlan {
  const plan: GroovePlan = { bars: [], busy: [], unfit: [] };
  const groove = grooveById(opts.groove);
  const part = score.parts.find((p) => p.id === spot.partId);
  if (!groove || !part) return plan;
  const first = spot.from === 0 && pickupTicks(score) ? 1 : 0;
  const start = Math.max(spot.from, first);
  const to = Math.min(spot.to, score.bars.length - 1);
  if (first) plan.unfit.push(0);
  // A count-in needs a bar after it for the groove.
  const count = opts.countIn && to > start ? 1 : 0;
  let turn = 0;
  let filled = -1;
  for (let bar = start; bar <= to; bar++) {
    const time = timeAt(score, bar);
    if (!formFor(groove, time)) {
      plan.unfit.push(bar);
      continue;
    }
    if (hasNotes(part.measures[bar])) {
      plan.busy.push(bar);
      if (!opts.replace) continue;
    }
    if (count && bar === start) {
      plan.bars.push({ bar, kind: 'count', step: 0 });
      continue;
    }
    const step = bar - start - count;
    const ends = opts.fillEvery === 'end' ? bar === to : opts.fillEvery > 0 && (step + 1) % opts.fillEvery === 0;
    const fills = ends ? fillsFor(groove, time) : [];
    const fill = fills.length ? fills[opts.fill === 'turns' ? turn++ % fills.length : opts.fill % fills.length] : undefined;
    const crash = opts.crash && filled === bar - 1 && filled >= 0;
    plan.bars.push({ bar, kind: fill ? 'fill' : 'groove', step, ...(fill ? { fill } : {}), ...(crash ? { crash } : {}) });
    if (fill) filled = bar;
  }
  return plan;
}

// --- Strokes to notes ----------------------------------------------------------------------------

const KIT = DRUM_KITS['drum-kit'];
const SOUND = new Map(KIT.sounds.map((s) => [s.id, s]));
const TIMEKEEPERS = ['hihat', 'hihat-open', 'ride', 'cowbell'];

/** The strokes of one bar. */
function strokesFor(plan: PlannedBar, groove: Groove, opts: GrooveOptions, time: TimeSig): Stroke[] {
  const beat = beatTicks(time);
  const beats = barTicks(time) / beat;
  if (plan.kind === 'count') {
    // The sticks click the beats, or all six eighths of a slow 6/8.
    const step = isCompound(time) && beats === 2 ? beat / 3 : beat;
    return Array.from({ length: (beats * beat) / step }, (_, i) => ({ at: i * step, sound: 'cross-stick' }));
  }
  const form = formFor(groove, time) as GrooveForm;
  const bars = readTab(form[opts.variation] ?? form.main, beats, beat);
  let strokes = bars[plan.step % bars.length];
  if (plan.fill) {
    const cut = (beats - plan.fill.beats) * beat;
    const fill = readTab(plan.fill.tab, plan.fill.beats, beat)[0];
    strokes = [...strokes.filter((s) => s.at < cut), ...fill.map((s) => ({ ...s, at: s.at + cut }))];
  }
  if (plan.crash) {
    // The crash takes the hand that keeps time, with the kick under it.
    strokes = [{ at: 0, sound: 'crash' }, ...strokes.filter((s) => s.at > 0 || !TIMEKEEPERS.includes(s.sound))];
    if (!strokes.some((s) => s.at === 0 && s.sound === 'kick')) strokes.push({ at: 0, sound: 'kick' });
  }
  return strokes;
}

function noteOf(strokes: Stroke[], value: NoteValue): NoteEvent {
  const ev: NoteEvent = {
    id: uid(),
    base: value.base,
    dots: value.dots,
    pitches: sortPitches(strokes.map((s) => soundPitch(SOUND.get(s.sound) as (typeof KIT.sounds)[number]))),
  };
  if (strokes.some((s) => s.accent)) ev.artics = ['accent'];
  if (strokes.some((s) => s.ghost)) ev.gtr = { ghost: true };
  const flam = strokes.find((s) => s.flam);
  if (flam) ev.graces = [{ id: uid(), base: '8', pitches: [soundPitch(SOUND.get(flam.sound) as (typeof KIT.sounds)[number])], slash: true }];
  return ev;
}

const restOf = (v: NoteValue): NoteEvent => ({ id: uid(), base: v.base, dots: v.dots, pitches: [] });

/** The longest single value up to `len` (a stroke rings until the next, so few rests are needed). */
function longest(len: number): NoteValue & { ticks: number } {
  for (let t = len; t > 0; t -= TICKS_PER_QUARTER / 16) {
    const v = valueForTicks(t);
    if (v && v.dots < 2) return { ...v, ticks: t };
  }
  throw new Error('A drum stroke is too short to write');
}

/**
 * The strokes of one voice as notes and rests that fill the bar. Every beat is written on its own, so
 * nothing hides a beat: a stroke lasts until the next one or the end of its beat. `swung` says
 * whether playback swings the eighths of the beat starting at a tick.
 */
function writeVoice(strokes: Stroke[], time: TimeSig, swung: (tick: number) => boolean): NoteEvent[] {
  const beat = beatTicks(time);
  const cap = barTicks(time);
  const out: NoteEvent[] = [];
  let empty = 0;
  const rests = (at: number) => {
    if (empty) out.push(...fillRests(at - empty, empty, time).map(restOf));
    empty = 0;
  };
  for (let b = 0; b < cap; b += beat) {
    const moments = [...new Set(strokes.filter((s) => s.at >= b && s.at < b + beat).map((s) => s.at))].sort((x, y) => x - y);
    if (!moments.length) {
      empty += beat;
      continue;
    }
    rests(b);
    const at = (t: number) => strokes.filter((s) => s.at === t);
    const third = TICKS_PER_QUARTER / 3;
    const inThrees = !isCompound(time) && moments.some((t) => (t - b) % (TICKS_PER_QUARTER / 4) !== 0);
    if (inThrees && !(swung(b) && !moments.includes(b + third))) {
      // A triplet: quarters and eighths, with a rest before a late first stroke.
      const tuplet = { id: uid(), actual: 3, normal: 2 };
      const value = (n: number): NoteValue => ({ base: n === 2 ? 'q' : '8', dots: 0 });
      const lead = (moments[0] - b) / third;
      if (lead) out.push({ ...restOf(value(lead)), tuplet: { ...tuplet } });
      moments.forEach((t, i) => out.push({ ...noteOf(at(t), value(((moments[i + 1] ?? b + beat) - t) / third)), tuplet: { ...tuplet } }));
      continue;
    }
    // Plain eighths that playback swings: the last third of the beat is written as its second half.
    const place = (t: number) => (inThrees && t > b ? b + beat / 2 : t);
    const lead = place(moments[0]) - b;
    const leadValue = valueForTicks(lead);
    if (lead) out.push(...(leadValue ? [leadValue] : fillRests(b, lead, time)).map(restOf));
    moments.forEach((t, i) => {
      const from = place(t);
      const until = i + 1 < moments.length ? place(moments[i + 1]) : b + beat;
      const v = longest(until - from);
      out.push(noteOf(at(t), v));
      if (from + v.ticks < until) out.push(...fillRests(from + v.ticks, until - from - v.ticks, time).map(restOf));
    });
  }
  rests(cap);
  return out;
}

/** One planned bar as hands and feet. */
function writeBar(plan: PlannedBar, groove: Groove, opts: GrooveOptions, time: TimeSig, swung: (tick: number) => boolean): { hands: NoteEvent[]; feet: NoteEvent[] | null } {
  const strokes = strokesFor(plan, groove, opts, time);
  const isFoot = (s: Stroke) => !!SOUND.get(s.sound)?.feet;
  const hands = strokes.filter((s) => !isFoot(s));
  const feet = strokes.filter(isFoot);
  const out = { hands: hands.length ? writeVoice(hands, time, swung) : [measureRest()], feet: feet.length ? writeVoice(feet, time, swung) : null };
  const text = plan.kind === 'count' ? STICKS : plan.step === 0 ? groove.text : undefined;
  if (text) out.hands[0].exprText = text;
  return out;
}

/** Whether playback swings the eighths of the beat at a tick of a bar (16th swing leaves eighths alone). */
function swungIn(score: Score): (bar: number) => (tick: number) => boolean {
  const swing = writtenSwing(score);
  const half = TICKS_PER_QUARTER / 2;
  return (bar) => (tick) => swing(bar, tick + half) !== tick + half;
}

/** Text and chord symbols of a bar's old notes and rests, which stay at their moments. */
function momentsIn(measure: Measure, cap: number): { tick: number; marks: MomentMarks }[] {
  const out: { tick: number; marks: MomentMarks }[] = [];
  for (const { events } of voicesOf(measure)) {
    let tick = 0;
    for (const ev of events) {
      const { chordSymbol, tempoText, exprText, roman } = momentOf(ev);
      const marks = momentOf({ chordSymbol, tempoText, roman, ...(OUR_TEXTS(exprText) ? {} : { exprText }) });
      if (hasMoment(marks)) out.push({ tick, marks });
      tick += eventTicks(ev, cap);
    }
  }
  return out;
}

/** Write a groove into its bars. Null when there is no bar to write in. */
export function fillGroove(src: Score, spot: GrooveSpot, opts: GrooveOptions): { score: Score; range: Range; plan: GroovePlan } | null {
  const plan = planGroove(src, spot, opts);
  const groove = grooveById(opts.groove);
  const pi = src.parts.findIndex((p) => p.id === spot.partId);
  if (!groove || pi < 0 || !plan.bars.length) return null;
  const score = fork(src);
  const swung = swungIn(src);
  const written = new Set(plan.bars.map((b) => b.bar));
  for (const planned of plan.bars) {
    const m = planned.bar;
    const cap = capacityAt(src, m);
    const { hands, feet } = writeBar(planned, groove, opts, timeAt(src, m), swung(m));
    const measure = ownMeasure(score, pi, m);
    const kept = momentsIn(measure, cap);
    measure.events = hands;
    for (const v of VOICES) if (v !== 1) setVoiceEvents(measure, v, v === 2 && feet ? feet : undefined);
    delete measure.slash;
    delete measure.barRepeat;
    for (const { tick, marks } of kept) {
      // The stroke or rest at that moment, or the one sounding then.
      let at = 0;
      const ev = hands.find((e) => (at += eventTicks(e, cap)) > tick) ?? hands[0];
      applyMoment(ev, marks);
    }
    // A note tied into this bar from one that stays loses its tie, unless the same drum is struck here.
    if (m > 0 && !written.has(m - 1)) {
      for (const { voice, events } of voicesOf(src.parts[pi].measures[m - 1])) {
        const last = events[events.length - 1];
        const next = voiceEvents(measure, voice)?.[0];
        if (!last?.tie || next?.pitches.some((p) => last.pitches.some((q) => samePitch(p, q)))) continue;
        const own = voiceEvents(ownMeasure(score, pi, m - 1), voice) as NoteEvent[];
        delete own[own.length - 1].tie;
      }
    }
  }
  const from = plan.bars[0].bar;
  const to = plan.bars[plan.bars.length - 1].bar;
  return { score, plan, range: { fromBar: from, fromTick: 0, toBar: to, toTick: capacityAt(src, to), partIds: [spot.partId] } };
}

// --- Hearing and seeing a groove first -------------------------------------------------------------

/** The swing in force at the start of a bar: the score's own, or the last "Swing" or "Straight" text before it. */
function swingAt(score: Score, bar: number): Swing {
  let now: Swing = { style: swingStyle(score), unit: swingUnit(score) };
  for (let m = 0; m <= bar; m++) for (const mark of tempoTextsIn(score, m)) if (m < bar || mark.tick === 0) now = swingEffect(mark.text) ?? now;
  return now;
}

/** How the score plays eighths where a groove would start: 'swung', 'straight', or 'compound' (already in threes). */
export function eighthsAt(score: Score, bar: number): 'swung' | 'straight' | 'compound' {
  if (!swingable(timeAt(score, bar))) return 'compound';
  return swungIn(score)(bar)(0) ? 'swung' : 'straight';
}

/**
 * A little score to draw and to loop: the groove's one or two bars, or with fills on, a bar of it and
 * a bar with the fill (and the crash back on the first). It has the tempo, swing, mixer settings and
 * look of the real one at bar `spot.from`. Null when the groove does not come in the time signature there.
 */
export function previewGroove(score: Score, spot: GrooveSpot, opts: GrooveOptions): Score | null {
  const groove = grooveById(opts.groove);
  const time = timeAt(score, spot.from);
  const form = groove && formFor(groove, time);
  if (!groove || !form) return null;
  const starts = barStartTimes(score);
  const seconds = starts[spot.from + 1] - starts[spot.from];
  const quarters = capacityAt(score, spot.from) / TICKS_PER_QUARTER;
  const swing = swingAt(score, spot.from);
  const beats = barTicks(time) / beatTicks(time);
  const fills = opts.fillEvery ? fillsFor(groove, time) : [];
  const fill = fills[opts.fill === 'turns' ? 0 : opts.fill % fills.length];
  const length = fill ? 2 : readTab(form[opts.variation] ?? form.main, beats, beatTicks(time)).length;
  const out: Score = {
    version: 1,
    id: uid(),
    title: '',
    composer: '',
    tempo: seconds > 0 ? Math.round((quarters * 600) / seconds) / 10 : score.tempo,
    bars: Array.from({ length }, (_, i) => (i === 0 ? { time, key: 0 } : {})),
    parts: [],
    mix: { ...(score.mix ?? {}), swing: swing.style, swingUnit: swing.unit },
    ...(score.engraving ? { engraving: score.engraving } : {}),
  };
  const swung = swungIn({ ...out, parts: [] })(0);
  const measures = out.bars.map((_, i): Measure => {
    const bar: PlannedBar = i === 1 && fill ? { bar: i, kind: 'fill', step: i, fill } : { bar: i, kind: 'groove', step: i, ...(fill && opts.crash && opts.fillEvery !== 'end' ? { crash: true } : {}) };
    const { hands, feet } = writeBar(bar, groove, opts, time, swung);
    return { events: hands, ...(feet ? { voice2: feet } : {}) };
  });
  const part: Part = { id: spot.partId, name: '', instrument: 'drum-kit', clef: 'percussion', measures };
  out.parts = [part];
  return out;
}
