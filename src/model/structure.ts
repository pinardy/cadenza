/**
 * Bar structure: repeats, endings, jumps (D.C., D.S., Fine, Coda), pickup bars and clef changes.
 * The edits here return a new score like every other edit; `playOrder` unrolls the structure into
 * the order bars are played in.
 */
import type { EditResult } from './edit';
import { eventTicks } from './durations';
import { clefAt, clone } from './score';
import type { BarAttrs, BarMarker, Clef, Part, Score, VoiceNo } from './types';
import { VOICES, voiceEvents } from './voices';

export type BarlineKind = 'normal' | 'double' | 'start' | 'end' | 'both';

export const MARKER_LABELS: Record<BarMarker, string> = {
  segno: 'Segno',
  coda: 'Coda',
  fine: 'Fine',
  tocoda: 'To Coda',
  dc: 'D.C.',
  dcalfine: 'D.C. al Fine',
  dcalcoda: 'D.C. al Coda',
  ds: 'D.S.',
  dsalfine: 'D.S. al Fine',
  dsalcoda: 'D.S. al Coda',
};

/** Markers drawn at the start of their bar; every other marker goes at its end. */
export function markerAtStart(marker: BarMarker): boolean {
  return marker === 'segno' || marker === 'coda';
}

/** Every marker, in the order they are drawn and played: those at the start of the bar first. */
export const MARKER_ORDER: BarMarker[] = ['segno', 'coda', 'fine', 'tocoda', 'dc', 'dcalfine', 'dcalcoda', 'ds', 'dsalfine', 'dsalcoda'];

/** The jumps and markers of a bar, in MARKER_ORDER; reads the single `marker` of older files too. */
export function barMarkers(bar: BarAttrs | undefined): BarMarker[] {
  if (!bar) return [];
  const list = bar.markers ?? (bar.marker ? [bar.marker] : []);
  return MARKER_ORDER.filter((m) => list.includes(m));
}

/** The bar's jump back (D.C. or D.S. in any form), if it has one. */
export function barJump(bar: BarAttrs | undefined): BarMarker | undefined {
  return barMarkers(bar).find((m) => isJump(m));
}

/** Jumps back to the start (D.C.) or to the segno (D.S.). */
export function isJump(marker: BarMarker | undefined): boolean {
  return !!marker && (marker.startsWith('dc') || marker.startsWith('ds'));
}

/** The barline choice the setup panel shows for a bar. */
export function barlineKind(bar: BarAttrs): BarlineKind {
  if (bar.repeatStart && bar.repeatEnd) return 'both';
  if (bar.repeatStart) return 'start';
  if (bar.repeatEnd) return 'end';
  return bar.barline === 'double' ? 'double' : 'normal';
}

function sameNumbers(a: number[] | undefined, b: number[] | undefined): boolean {
  return !!a && !!b && a.join() === b.join();
}

/** How many times the repeat ending at this bar plays: as written, or one more than its last ending number. */
export function repeatTimes(bar: BarAttrs): number {
  if (bar.repeatTimes && bar.repeatTimes >= 2) return bar.repeatTimes;
  return bar.ending ? Math.max(...bar.ending.numbers) + 1 : 2;
}

/** The first and last bar of the ending bracket that bar `m` is in. */
export function endingRun(score: Pick<Score, 'bars'>, m: number): [number, number] | null {
  const numbers = score.bars[m]?.ending?.numbers;
  if (!numbers) return null;
  let a = m;
  let b = m;
  while (a > 0 && sameNumbers(score.bars[a - 1].ending?.numbers, numbers) && !score.bars[a - 1].repeatEnd) a--;
  while (b + 1 < score.bars.length && sameNumbers(score.bars[b + 1].ending?.numbers, numbers) && !score.bars[b].repeatEnd) b++;
  return [a, b];
}

/** Text over an ending bracket: "1." or "1, 2.". */
export function endingLabel(numbers: number[]): string {
  return `${numbers.join(', ')}.`;
}

// ---------------------------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------------------------

export function setBarline(src: Score, m: number, kind: BarlineKind): EditResult | null {
  if (m < 0 || m >= src.bars.length || barlineKind(src.bars[m]) === kind) return null;
  const score = clone(src);
  const bar = score.bars[m];
  delete bar.barline;
  delete bar.repeatStart;
  delete bar.repeatEnd;
  if (kind === 'double') bar.barline = 'double';
  if (kind === 'start' || kind === 'both') bar.repeatStart = true;
  if (kind === 'end' || kind === 'both') bar.repeatEnd = true;
  if (!bar.repeatEnd) delete bar.repeatTimes;
  return { score, selection: null };
}

/** How many times an end-repeat section plays (2 to 9). */
export function setRepeatTimes(src: Score, m: number, times: number): EditResult | null {
  const bar = src.bars[m];
  if (!bar?.repeatEnd) return null;
  const n = Math.max(2, Math.min(9, Math.round(times) || 2));
  if (repeatTimes(bar) === n) return null;
  const score = clone(src);
  score.bars[m].repeatTimes = n;
  return { score, selection: null };
}

/**
 * Put bars m to m + length - 1 under an ending bracket with these numbers. No numbers takes the
 * ending off this bar and the rest of its bracket.
 */
export function setEnding(src: Score, m: number, numbers: number[], length = 1): EditResult | null {
  if (m < 0 || m >= src.bars.length) return null;
  const score = clone(src);
  const run = endingRun(score, m);
  if (run) for (let i = m; i <= run[1]; i++) delete score.bars[i].ending;
  const clean = [...new Set(numbers.filter((n) => Number.isInteger(n) && n > 0))].sort((a, b) => a - b);
  if (clean.length) {
    const last = Math.min(score.bars.length - 1, m + Math.max(1, Math.round(length)) - 1);
    for (let i = m; i <= last; i++) score.bars[i].ending = { numbers: [...clean] };
  }
  if (JSON.stringify(score.bars) === JSON.stringify(src.bars)) return null;
  return { score, selection: null };
}

/**
 * Store a bar's markers: one as the plain `marker` older versions read too, several as `markers`.
 */
export function writeMarkers(bar: BarAttrs, list: BarMarker[]): void {
  delete bar.marker;
  delete bar.markers;
  const clean = MARKER_ORDER.filter((m) => list.includes(m));
  if (clean.length === 1) bar.marker = clean[0];
  else if (clean.length) bar.markers = clean;
}

/** Make a bar's markers exactly this list (in any order). */
export function setMarkers(src: Score, m: number, list: BarMarker[]): EditResult | null {
  if (m < 0 || m >= src.bars.length) return null;
  if (MARKER_ORDER.filter((k) => list.includes(k)).join() === barMarkers(src.bars[m]).join()) return null;
  const score = clone(src);
  writeMarkers(score.bars[m], list);
  return { score, selection: null };
}

/** The bar's only marker becomes this one (null takes them all off). */
export function setMarker(src: Score, m: number, marker: BarMarker | null): EditResult | null {
  return setMarkers(src, m, marker ? [marker] : []);
}

/**
 * Add a marker to a bar. A bar holds one jump back (D.C. or D.S.): a new jump takes the place of
 * the old one. A segno or coda can only be in one bar, so adding it takes it off any other bar.
 */
export function addMarker(src: Score, m: number, marker: BarMarker): EditResult | null {
  if (m < 0 || m >= src.bars.length || barMarkers(src.bars[m]).includes(marker)) return null;
  const score = clone(src);
  let list = barMarkers(score.bars[m]);
  if (isJump(marker)) list = list.filter((k) => !isJump(k));
  if (marker === 'segno' || marker === 'coda') {
    score.bars.forEach((bar, i) => {
      if (i !== m && barMarkers(bar).includes(marker)) writeMarkers(bar, barMarkers(bar).filter((k) => k !== marker));
    });
  }
  writeMarkers(score.bars[m], [...list, marker]);
  return { score, selection: null };
}

export function removeMarker(src: Score, m: number, marker: BarMarker): EditResult | null {
  if (m < 0 || m >= src.bars.length || !barMarkers(src.bars[m]).includes(marker)) return null;
  return setMarkers(src, m, barMarkers(src.bars[m]).filter((k) => k !== marker));
}

/**
 * Change one staff's clef from a moment onwards, until its next clef change: from the start of bar m,
 * or (tick > 0) from that point in the bar, drawn small before the note there.
 */
export function setClefFrom(src: Score, partId: string, m: number, clef: Clef, tick = 0): EditResult | null {
  const pi = src.parts.findIndex((p) => p.id === partId);
  if (pi < 0 || m < 0 || m >= src.bars.length || clefAt(src.parts[pi], m, tick) === clef) return null;
  const score = clone(src);
  const part = score.parts[pi];
  const at = Math.max(0, Math.round(tick));
  if (at === 0) {
    if (m === 0) part.clef = clef;
    else part.measures[m].clef = clef;
  } else {
    const measure = part.measures[m];
    const changes = (measure.clefChanges ?? []).filter((c) => c.tick !== at);
    changes.push({ tick: at, clef });
    measure.clefChanges = changes.sort((a, b) => a.tick - b.tick);
  }
  // Changes to the clef already in use (the next change, now) are dropped.
  tidyClefs(part);
  return { score, selection: null };
}

/** Take away clef changes that change to the clef already in use, in place. */
export function tidyClefs(part: Part): void {
  let current = part.clef;
  part.measures.forEach((measure, i) => {
    if (i === 0) delete measure.clef;
    if (measure.clef) {
      if (measure.clef === current) delete measure.clef;
      else current = measure.clef;
    }
    if (!measure.clefChanges) return;
    measure.clefChanges = measure.clefChanges.filter((c) => {
      if (c.tick <= 0 || c.clef === current) return false;
      current = c.clef;
      return true;
    });
    if (!measure.clefChanges.length) delete measure.clefChanges;
  });
}

/** Where a mid-bar clef change is drawn: before the event of `voice` that starts at `at`. */
export interface ClefSpot {
  clef: Clef;
  tick: number;
  voice: VoiceNo;
  at: number;
}

/**
 * Where each mid-bar clef change of bar m is shown: before the event starting at the change in the
 * first voice (1 to 4) that has one there, else before voice 1's next event. A change with no event
 * after it (the notes were rewritten since) is shown at the end of the bar (`at` = the bar length).
 */
export function clefSpots(part: Part, m: number, capacity: number): ClefSpot[] {
  const measure = part.measures[m];
  if (!measure?.clefChanges?.length) return [];
  const starts = new Map<VoiceNo, number[]>();
  for (const v of VOICES) {
    const events = voiceEvents(measure, v);
    if (!events) continue;
    const list: number[] = [];
    events.reduce((t, ev) => (list.push(t), t + eventTicks(ev, capacity)), 0);
    starts.set(v, list);
  }
  return measure.clefChanges
    .filter((c) => c.tick > 0)
    .map((c) => {
      const voice = VOICES.find((v) => starts.get(v)?.includes(c.tick));
      if (voice) return { clef: c.clef, tick: c.tick, voice, at: c.tick };
      const next = starts.get(1)?.find((t) => t > c.tick);
      return { clef: c.clef, tick: c.tick, voice: 1 as VoiceNo, at: next ?? capacity };
    });
}

/** Take a mid-bar clef change at exactly this moment off a staff. */
export function removeClefChange(src: Score, partId: string, m: number, tick: number): EditResult | null {
  const pi = src.parts.findIndex((p) => p.id === partId);
  const changes = src.parts[pi]?.measures[m]?.clefChanges;
  if (!changes?.some((c) => c.tick === tick)) return null;
  const score = clone(src);
  const part = score.parts[pi];
  part.measures[m].clefChanges = changes.filter((c) => c.tick !== tick);
  tidyClefs(part);
  return { score, selection: null };
}

// ---------------------------------------------------------------------------------------------
// Playback order
// ---------------------------------------------------------------------------------------------

/**
 * The order bars are played in, with repeats, endings and jumps unrolled.
 *
 * - An end repeat goes back to the last start repeat (or the start), until the section has played
 *   its number of times. Pass n plays the bars of ending n and skips other endings.
 * - D.C. goes back to the start, D.S. to the segno, once. After the jump repeats are not taken
 *   again, only the last ending of each bracket plays, Fine stops and To Coda goes to the coda.
 */
export function playOrder(score: Pick<Score, 'bars'>): number[] {
  // --- Movements: each one plays on its own (repeats and jumps stay inside it), one after another.
  const starts = score.bars.flatMap((b, m) => (m > 0 && b.movement ? [m] : []));
  if (starts.length) {
    const edges = [0, ...starts, score.bars.length];
    return edges.slice(0, -1).flatMap((a, i) => {
      const bars = score.bars.slice(a, edges[i + 1]).map((b, k) => (k === 0 ? { ...b, movement: undefined } : b));
      return playOrder({ bars }).map((m) => m + a);
    });
  }
  const bars = score.bars;
  const n = bars.length;
  const order: number[] = [];
  const marks = bars.map((b) => barMarkers(b));
  const segno = marks.findIndex((list) => list.includes('segno'));
  const coda = marks.findIndex((list) => list.includes('coda'));
  // The highest ending number in each bracket group (consecutive bars that have endings).
  const groupMax: number[] = [];
  for (let i = 0; i < n; ) {
    if (!bars[i].ending) {
      i++;
      continue;
    }
    let j = i;
    let max = 0;
    while (j < n && bars[j].ending) max = Math.max(max, ...(bars[j++].ending as { numbers: number[] }).numbers);
    for (let k = i; k < j; k++) groupMax[k] = max;
    i = j;
  }

  let i = 0;
  let pass = 1;
  let sectionStart = 0;
  let jumped = false;
  // An end repeat's passes are counted per bar, so nested or repeated visits stay sane.
  const limit = n * 40 + 100;
  while (i < n && order.length < limit) {
    const bar = bars[i];
    if (bar.repeatStart && i !== sectionStart) {
      sectionStart = i;
      pass = 1;
    }
    const ending = bar.ending?.numbers;
    const plays = !ending || (jumped ? ending.includes(groupMax[i]) : ending.includes(pass));
    if (!plays) {
      i = step(i);
      continue;
    }
    order.push(i);
    // Markers at the end of the bar: Fine stops and To Coda leaves once the bar has played.
    if (jumped && marks[i].includes('fine')) break;
    if (jumped && marks[i].includes('tocoda') && coda > i) {
      i = coda;
      continue;
    }
    if (bar.repeatEnd && !jumped && pass < repeatTimes(bar)) {
      pass += 1;
      i = sectionStart;
      continue;
    }
    if (bar.repeatEnd && !jumped) {
      // Section done: a later end repeat with no start repeat goes back to just after this one.
      pass = 1;
      sectionStart = i + 1;
    }
    const jump = marks[i].find((k) => isJump(k));
    if (!jumped && jump) {
      jumped = true;
      const target = jump.startsWith('ds') && segno >= 0 ? segno : 0;
      pass = 1;
      sectionStart = target;
      i = target;
      continue;
    }
    i = step(i);
  }
  return order;

  /** Moving on: leaving the last ending of a group finishes that repeated section. */
  function step(at: number): number {
    if (bars[at].ending && !bars[at + 1]?.ending && !jumped) {
      // Only when the final pass's ending is behind us.
      const last = groupMax[at];
      if (pass >= last) {
        pass = 1;
        sectionStart = at + 1;
      }
    }
    return at + 1;
  }
}

// --- Page layout: system and page breaks -------------------------------------------------------

/** Start a new system or page after bar m, or take the break away (null). */
export function setBreak(src: Score, m: number, kind: 'system' | 'page' | null): EditResult | null {
  if (m < 0 || m >= src.bars.length || (src.bars[m].breakAfter ?? null) === kind) return null;
  const score = clone(src);
  if (kind) score.bars[m].breakAfter = kind;
  else delete score.bars[m].breakAfter;
  return { score, selection: null };
}
