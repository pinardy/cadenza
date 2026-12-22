/**
 * Versions and comparing scores. A version is a named copy of a score, kept beside it in the
 * library (see state/library.ts). diffScores() compares two scores bar by bar: bars are lined up
 * (so a bar added or removed in the middle does not mark every later bar as changed), then each
 * staff of each pair of bars is checked for changed pitches, rhythms, marks and text.
 * Pure: no DOM, no React.
 */
import { barNumber } from './score';
import { TITLE_DETAIL_LABELS, TITLE_DETAILS } from './titlePage';
import type { BarAttrs, Measure, NoteEvent, Score } from './types';

export interface ScoreVersion {
  id: string;
  name: string;
  /** When it was saved, in milliseconds since 1970. */
  at: number;
  /** Saved by the app (before restoring another version), not by hand. */
  auto?: boolean;
  score: Score;
}

/** What changed in a bar. Bar-wide changes (key, time, structure, system text) have no staff. */
export type ChangeKind = 'pitches' | 'rhythm' | 'marks' | 'text' | 'key' | 'time' | 'structure' | 'added' | 'removed';

export interface BarChange {
  /** The bar in the current score; for removed bars, the bar that now stands where they were (may equal bars.length when they were at the end). */
  bar: number;
  /** The bar in the older score (null for an added bar). */
  oldBar: number | null;
  /** The staff that changed, or null for a change to the whole bar (bars added or removed, key, time, repeats). */
  partId: string | null;
  kinds: ChangeKind[];
}

export interface ScoreDiff {
  /** In score order: by bar, bar-wide changes first, then staff by staff. */
  changes: BarChange[];
  /** Changes outside the bars: title, tempo, instruments added, removed or renamed. */
  notes: string[];
  /** Bars added and removed in all. */
  added: number;
  removed: number;
}

// --- Fingerprints ----------------------------------------------------------------------------------

/** A copy without ids (event, grace, tuplet and text ids differ between copies of the same music) or comments. */
function strip(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      if (key === 'id' || key === 'comments') continue;
      const v = (value as Record<string, unknown>)[key];
      if (v === undefined) continue;
      out[key] = strip(v);
    }
    return out;
  }
  return value;
}

const sig = (value: unknown): string => JSON.stringify(strip(value) ?? null);

const RHYTHM_KEYS = ['base', 'dots', 'measureRest', 'tuplet', 'innerTuplets', 'tremolo2'] as const;
const TEXT_KEYS = ['lyric', 'lyric2', 'lyric3', 'lyric4', 'lyric5', 'chordSymbol', 'tempoText', 'exprText', 'fingering'] as const;
const OWN_KEYS = new Set<string>(['id', 'pitches', ...RHYTHM_KEYS, ...TEXT_KEYS]);

const lanes = (m: Measure | undefined): (NoteEvent[] | undefined)[] => [m?.events, m?.voice2, m?.voice3, m?.voice4];

function rhythmSig(m: Measure | undefined): string {
  return sig(lanes(m).map((l) => l?.map((e) => [e.pitches.length > 0, ...RHYTHM_KEYS.map((k) => e[k])])));
}

function pitchSig(m: Measure | undefined): string {
  return sig(lanes(m).map((l) => l?.filter((e) => e.pitches.length).map((e) => e.pitches)));
}

function textSig(m: Measure | undefined, texts: unknown[]): string {
  return sig([lanes(m).map((l) => l?.map((e) => TEXT_KEYS.map((k) => e[k]))), texts]);
}

/** Everything else on the notes (ties, slurs, dynamics, articulations, graces, pedal...) and the clefs. */
function marksSig(m: Measure | undefined): string {
  const rest = (e: NoteEvent) => Object.fromEntries(Object.entries(e).filter(([k]) => !OWN_KEYS.has(k)));
  return sig([lanes(m).map((l) => l?.map(rest)), m?.clef, m?.clefChanges, m?.barRepeat]);
}

const staffTexts = (attrs: BarAttrs | undefined, partId: string) => (attrs?.texts ?? []).filter((t) => t.partId === partId);

/** The whole of a bar: its settings and every staff in `partIds` (missing staves count as empty). */
function columnSig(score: Score, bar: number, partIds: string[]): string {
  const parts = partIds.map((id) => score.parts.find((p) => p.id === id)?.measures[bar]);
  const attrs = { ...score.bars[bar] };
  delete attrs.breakAfter;
  return sig([attrs, parts]);
}

/** Bar settings, sorted into the kinds of change they are. */
function barKinds(a: BarAttrs | undefined, b: BarAttrs | undefined): ChangeKind[] {
  const kinds: ChangeKind[] = [];
  const pick = (x: BarAttrs | undefined, keys: (keyof BarAttrs)[]) => sig(keys.map((k) => x?.[k]));
  if (pick(a, ['key']) !== pick(b, ['key'])) kinds.push('key');
  if (pick(a, ['time', 'pickup']) !== pick(b, ['time', 'pickup'])) kinds.push('time');
  if (pick(a, ['repeatStart', 'repeatEnd', 'repeatTimes', 'barline', 'ending', 'marker', 'markers']) !== pick(b, ['repeatStart', 'repeatEnd', 'repeatTimes', 'barline', 'ending', 'marker', 'markers']))
    kinds.push('structure');
  const systemTexts = (x: BarAttrs | undefined) => sig([x?.rehearsal, (x?.texts ?? []).filter((t) => !t.partId)]);
  if (systemTexts(a) !== systemTexts(b)) kinds.push('text');
  return kinds;
}

/** What changed on one staff between two bars. */
export function measureKinds(a: Measure | undefined, b: Measure | undefined, textsA: unknown[] = [], textsB: unknown[] = []): ChangeKind[] {
  const kinds: ChangeKind[] = [];
  if (pitchSig(a) !== pitchSig(b)) kinds.push('pitches');
  if (rhythmSig(a) !== rhythmSig(b)) kinds.push('rhythm');
  if (marksSig(a) !== marksSig(b)) kinds.push('marks');
  if (textSig(a, textsA) !== textSig(b, textsB)) kinds.push('text');
  return kinds;
}

// --- Lining up bars ----------------------------------------------------------------------------------

/**
 * Pairs of equal items (longest common subsequence), as [index in a, index in b], in order.
 * The common start and end are matched first, so the table stays small for the usual small edit.
 */
export function matchSequences(a: string[], b: string[]): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const pairs: [number, number][] = [];
  for (let i = 0; i < start; i++) pairs.push([i, i]);
  const n = endA - start;
  const m = endB - start;
  if (n > 0 && m > 0 && n * m <= 4_000_000) {
    // lengths[i][j]: the longest common run of a[start+i..] and b[start+j..].
    const lengths = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lengths[i][j] = a[start + i] === b[start + j] ? lengths[i + 1][j + 1] + 1 : Math.max(lengths[i + 1][j], lengths[i][j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (a[start + i] === b[start + j]) {
        pairs.push([start + i, start + j]);
        i++;
        j++;
      } else if (lengths[i + 1][j] >= lengths[i][j + 1]) i++;
      else j++;
    }
  }
  for (let k = 0; k < a.length - endA; k++) pairs.push([endA + k, endB + k]);
  return pairs;
}

/**
 * Line up the bars of two scores: each bar of `before` is paired with a bar of `after`, or added or
 * removed. Equal bars are matched first; between them, bars are paired in order (changed bars),
 * and what is left over was added or removed.
 */
export function alignBars(before: string[], after: string[]): { pairs: [number, number][]; added: number[]; removed: number[] } {
  const lined = alignByMatches(before, after);
  if (before.length !== after.length) return lined;
  // As many bars as before: bars edited in place are likelier than one added and one removed,
  // and equal (empty) bars could otherwise be matched across each other. Take whichever reads as fewer changes.
  const cost = (r: typeof lined) => r.added.length + r.removed.length + r.pairs.filter(([a, b]) => before[a] !== after[b]).length;
  const inPlace = { pairs: before.map((_, i): [number, number] => [i, i]), added: [], removed: [] };
  return cost(inPlace) <= cost(lined) ? inPlace : lined;
}

function alignByMatches(before: string[], after: string[]): { pairs: [number, number][]; added: number[]; removed: number[] } {
  const anchors = matchSequences(before, after);
  const pairs: [number, number][] = [];
  const added: number[] = [];
  const removed: number[] = [];
  let i = 0;
  let j = 0;
  const gap = (toI: number, toJ: number) => {
    const both = Math.min(toI - i, toJ - j);
    for (let k = 0; k < both; k++) pairs.push([i + k, j + k]);
    for (let k = i + both; k < toI; k++) removed.push(k);
    for (let k = j + both; k < toJ; k++) added.push(k);
  };
  for (const [ai, bj] of anchors) {
    gap(ai, bj);
    pairs.push([ai, bj]);
    i = ai + 1;
    j = bj + 1;
  }
  gap(before.length, after.length);
  return { pairs, added, removed };
}

// --- Comparing ---------------------------------------------------------------------------------------

/** Compare an older score (`before`, a version) with a newer one (`after`, usually the open score). */
export function diffScores(before: Score, after: Score): ScoreDiff {
  const notes: string[] = [];
  if (before.title !== after.title) notes.push(`Title: “${before.title || 'Untitled score'}” is now “${after.title || 'Untitled score'}”.`);
  if (before.composer !== after.composer) notes.push('Composer changed.');
  for (const k of TITLE_DETAILS) if ((before[k] ?? '') !== (after[k] ?? '')) notes.push(`${TITLE_DETAIL_LABELS[k]} changed.`);
  if (before.tempo !== after.tempo) notes.push(`Tempo: ${before.tempo} is now ${after.tempo}.`);
  const common = after.parts.filter((p) => before.parts.some((q) => q.id === p.id)).map((p) => p.id);
  for (const p of after.parts) if (!common.includes(p.id)) notes.push(`${p.name || 'An instrument'} added.`);
  for (const p of before.parts) if (!common.includes(p.id)) notes.push(`${p.name || 'An instrument'} removed.`);
  for (const p of after.parts) {
    const q = before.parts.find((x) => x.id === p.id);
    if (!q) continue;
    if (q.name !== p.name) notes.push(`${q.name || 'Instrument'} renamed ${p.name || 'Instrument'}.`);
    if (q.clef !== p.clef || q.instrument !== p.instrument) notes.push(`${p.name || 'Instrument'}: instrument or clef changed.`);
    if (!!q.muted !== !!p.muted) notes.push(`${p.name || 'Instrument'} ${p.muted ? 'muted' : 'no longer muted'}.`);
  }
  const order = (a: string, b: string) => common.indexOf(a) - common.indexOf(b);
  common.sort(order);

  const colsA = before.bars.map((_, m) => columnSig(before, m, common));
  const colsB = after.bars.map((_, m) => columnSig(after, m, common));
  const { pairs, added, removed } = alignBars(colsA, colsB);

  const changes: BarChange[] = [];
  for (const [a, b] of pairs) {
    if (colsA[a] === colsB[b]) continue;
    const bar = barKinds(before.bars[a], after.bars[b]);
    if (bar.length) changes.push({ bar: b, oldBar: a, partId: null, kinds: bar });
    for (const id of common) {
      const pa = before.parts.find((p) => p.id === id);
      const pb = after.parts.find((p) => p.id === id);
      const kinds = measureKinds(pa?.measures[a], pb?.measures[b], staffTexts(before.bars[a], id), staffTexts(after.bars[b], id));
      if (kinds.length) changes.push({ bar: b, oldBar: a, partId: id, kinds });
    }
  }
  for (const b of added) changes.push({ bar: b, oldBar: null, partId: null, kinds: ['added'] });
  // A removed bar is shown where it was: at the bar that followed it in the older score.
  for (const a of removed) {
    const next = pairs.find(([x]) => x > a);
    changes.push({ bar: next ? next[1] : after.bars.length, oldBar: a, partId: null, kinds: ['removed'] });
  }
  const rank = (c: BarChange) => (c.partId === null ? -1 : common.indexOf(c.partId));
  changes.sort((x, y) => x.bar - y.bar || (x.kinds[0] === 'removed' ? -1 : 0) - (y.kinds[0] === 'removed' ? -1 : 0) || rank(x) - rank(y));
  return { changes, notes, added: added.length, removed: removed.length };
}

const KIND_WORDS: Record<ChangeKind, string> = {
  pitches: 'pitches',
  rhythm: 'rhythm',
  marks: 'marks',
  text: 'text',
  key: 'key signature',
  time: 'time signature',
  structure: 'repeats and barlines',
  added: 'bar added',
  removed: 'bar removed',
};

/** "Pitches and rhythm", "Bar added", "Key signature". */
export function describeKinds(kinds: ChangeKind[]): string {
  const words = kinds.map((k) => KIND_WORDS[k]);
  const text = words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}` : (words[0] ?? '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "Bar 12", or for a removed bar "Bar 12 (removed, was bar 13)". */
export function changeLabel(change: BarChange, before: Pick<Score, 'bars'>, after: Pick<Score, 'bars'>): string {
  if (change.kinds[0] === 'removed' && change.oldBar !== null) return `Was bar ${barNumber(before, change.oldBar)}`;
  return `Bar ${barNumber(after, change.bar)}`;
}

/** The changes, one group per instrument staff (bar-wide changes first, under `null`). */
export function groupByStaff(diff: ScoreDiff): Map<string | null, BarChange[]> {
  const out = new Map<string | null, BarChange[]>();
  for (const c of diff.changes) {
    const list = out.get(c.partId) ?? [];
    list.push(c);
    out.set(c.partId, list);
  }
  return out;
}

/** The bars of the current score that changed on a staff (or on every staff, for bar-wide changes): "partId:bar" and "*:bar". */
export function changedBarKeys(diff: ScoreDiff): Set<string> {
  const out = new Set<string>();
  for (const c of diff.changes) if (c.kinds[0] !== 'removed') out.add(`${c.partId ?? '*'}:${c.bar}`);
  return out;
}

/** A short name for a version saved now: "Version 3". */
export function nextVersionName(versions: Pick<ScoreVersion, 'name'>[]): string {
  let n = versions.length + 1;
  while (versions.some((v) => v.name === `Version ${n}`)) n++;
  return `Version ${n}`;
}

/** Parse versions from stored data, leaving out anything malformed. `check` throws on a bad score. */
export function cleanVersions(raw: unknown, check: (score: Score) => Score | void = () => undefined): ScoreVersion[] {
  if (!Array.isArray(raw)) return [];
  const out: ScoreVersion[] = [];
  for (const v of raw as Partial<ScoreVersion>[]) {
    try {
      if (!v || typeof v.id !== 'string' || !v.score) continue;
      const score = check(v.score) ?? v.score;
      out.push({ id: v.id, name: typeof v.name === 'string' ? v.name : 'Version', at: Number(v.at) || 0, ...(v.auto ? { auto: true } : {}), score });
    } catch {
      // A damaged version is left out.
    }
  }
  return out;
}

/** Two lists of versions together, each id once (the first list's copy wins), oldest first. */
export function mergeVersions(a: ScoreVersion[] = [], b: ScoreVersion[] = []): ScoreVersion[] {
  const seen = new Set<string>();
  const out: ScoreVersion[] = [];
  for (const v of [...a, ...b]) {
    if (seen.has(v.id)) continue;
    seen.add(v.id);
    out.push(v);
  }
  return out.sort((x, y) => x.at - y.at);
}
