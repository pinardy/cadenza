/**
 * Words for screen readers: the selected note or rest as one sentence
 * ("Bar 3, beat 2: F sharp 5, quarter note, Violin"), spoken by ScoreAnnouncer whenever the
 * selection moves or the selected note changes.
 */
import { repeatWords } from '../model/barRepeats';
import { hasMovements, movementAt, movementLabel } from '../model/movements';
import { barOffset, barTicks } from '../model/durations';
import { drumKit, drumSoundFor, headOf } from '../model/percussion';
import { barNumber, barTimeAt, locate } from '../model/score';
import { rangeLabel, type Range } from '../model/range';
import { findOwner, ITEM_LABELS, parseItemKey } from '../model/offsets';
import type { Articulation, DurationBase, Dynamic, NoteEvent, Part, Pitch, Score, Selection } from '../model/types';

const ALTERS: Record<string, string> = {
  '-2': ' double flat',
  '-1.5': ' flat and a half',
  '-1': ' flat',
  '-0.5': ' half flat',
  '0': '',
  '0.5': ' half sharp',
  '1': ' sharp',
  '1.5': ' sharp and a half',
  '2': ' double sharp',
};

/** "F sharp 5", "B flat 3", "C 4": pitch names as a screen reader should say them (not "F♯5"). */
export function spokenPitch(p: Pitch): string {
  return `${p.step}${ALTERS[String(p.alter)] ?? ''} ${p.octave}`;
}

const VALUES: Record<DurationBase, string> = {
  w: 'whole',
  h: 'half',
  q: 'quarter',
  '8': 'eighth',
  '16': '16th',
  '32': '32nd',
  '64': '64th',
};

export function valueWords(base: DurationBase, dots: number): string {
  return `${dots === 2 ? 'double dotted ' : dots ? 'dotted ' : ''}${VALUES[base] ?? base}`;
}

const DYNAMICS: Record<Dynamic, string> = {
  pppp: 'pianississississimo',
  ppp: 'pianississimo',
  pp: 'pianissimo',
  p: 'piano',
  mp: 'mezzo piano',
  mf: 'mezzo forte',
  f: 'forte',
  ff: 'fortissimo',
  fff: 'fortississimo',
  ffff: 'fortissississimo',
  sf: 'sforzando',
  sfz: 'sforzato',
  rfz: 'rinforzando',
  fp: 'forte piano',
};

const ARTICS: Partial<Record<Articulation, string>> = {
  invmordent: 'inverted mordent',
  invturn: 'inverted turn',
  upbow: 'up bow',
  downbow: 'down bow',
};

/** "Bar 3, beat 2" (or "Movement 2, bar 3, beat 2"; a whole-bar rest has no beat). */
export function placeLabel(score: Score, measureIdx: number, tick: number, measureRest = false): string {
  const time = barTimeAt(score, measureIdx);
  // A pickup bar counts its beats from where it falls in a full bar.
  const beat = Math.floor((tick + barOffset(time)) / (barTicks(time) / time.beats)) + 1;
  const bar = `${hasMovements(score) ? `${movementLabel(movementAt(score, measureIdx))}, b` : 'B'}ar ${barNumber(score, measureIdx)}`;
  return measureRest ? bar : `${bar}, beat ${beat}`;
}

/** The staff's name: "Violin", or "Piano, lower staff" for the second staff of a braced instrument. */
export function staffName(parts: Part[], partIdx: number): string {
  const part = parts[partIdx];
  if (!part.group) return part.name;
  const staves = parts.filter((p) => p.group === part.group);
  if (staves.length < 2) return part.name;
  const at = staves.indexOf(part);
  return `${part.name}, ${at === 0 ? 'upper' : at === staves.length - 1 ? 'lower' : 'middle'} staff`;
}

/** What is written at one event: "F sharp 5, quarter note, tied, forte, staccato". */
export function eventWords(ev: NoteEvent, part?: Part): string {
  const words: string[] = [];
  if (ev.measureRest) words.push('whole-bar rest');
  else if (!ev.pitches.length) words.push(`${valueWords(ev.base, ev.dots)} rest`);
  else {
    const kit = drumKit(part?.instrument);
    const names = ev.pitches.map((p) => (kit && drumSoundFor(kit, p, headOf(p, ev))?.name) || spokenPitch(p));
    // Chords are read from the top down, as they are read on the page.
    if (names.length > 1) words.push(`chord ${names.reverse().join(', ')}`);
    else words.push(names[0]);
    words.push(`${valueWords(ev.base, ev.dots)} note`);
  }
  if (ev.tuplet) words.push(ev.tuplet.actual === 3 && ev.tuplet.normal === 2 ? 'triplet' : `${ev.tuplet.actual} in the time of ${ev.tuplet.normal}`);
  if (ev.tie) words.push('tied');
  if (ev.dynamic) words.push(`dynamic ${DYNAMICS[ev.dynamic]}`);
  if (ev.hairpinStart) words.push(ev.hairpinStart === 'cresc' ? 'crescendo starts' : 'diminuendo starts');
  if (ev.hairpinEnd) words.push('hairpin ends');
  if (ev.slurStart) words.push('slur starts');
  if (ev.slurEnd) words.push('slur ends');
  for (const a of ev.artics ?? []) words.push(ARTICS[a] ?? a);
  if (ev.graces?.length) words.push(ev.graces.length === 1 ? 'with a grace note' : `with ${ev.graces.length} grace notes`);
  if (ev.chordSymbol) words.push(`chord symbol ${ev.chordSymbol}`);
  // The syllable without its punctuation, which would run into the sentence's own commas.
  if (ev.lyric) words.push(`lyric ${ev.lyric.text.replace(/[,.;:!?]+$/, '')}${ev.lyric.hyphen ? ' hyphen' : ''}`);
  if (ev.tempoText) words.push(`tempo ${ev.tempoText}`);
  if (ev.exprText) words.push(ev.exprText);
  return words.join(', ');
}

/** A rest under a bar repeat sign: "repeat of bar 1", with the marks of its own. */
function signWords(score: Score, part: Part, m: number, ev: NoteEvent): string | null {
  const sign = repeatWords(score, part, m);
  if (!sign) return null;
  const marks = eventWords(ev).split(', ').slice(1);
  return [sign.replace(/^R/, 'r'), ...marks].join(', ');
}

export interface DescribeState {
  score: Score;
  selection: Selection | null;
  range?: Range | null;
  /** Drag items: the mark selected for dragging (item key). */
  item?: string | null;
}

/**
 * One sentence about what is selected, for a polite live region:
 * "Bar 3, beat 2: F sharp 5, quarter note, Violin".
 */
export function describeSelection({ score, selection, range, item }: DescribeState): string {
  if (item) {
    const it = parseItemKey(item);
    const owner = it && findOwner(score, it.owner);
    if (it && owner) return `${ITEM_LABELS[it.group]} selected, bar ${barNumber(score, owner.measureIdx)}.`;
  }
  if (range) {
    const staves = range.partIds.length > 1 ? ` on ${range.partIds.length} staves` : '';
    const idx = score.parts.findIndex((p) => p.id === range.partIds[0]);
    const who = range.partIds.length === 1 && idx >= 0 ? `, ${staffName(score.parts, idx)}` : '';
    return `${rangeLabel(range, score)} selected${staves}${who}.`;
  }
  const loc = locate(score, selection);
  if (!loc) return 'Nothing selected.';
  const part = score.parts[loc.partIdx];
  const ev = loc.event;
  const voice = loc.voice !== 1 ? `, voice ${loc.voice}` : '';
  const grace = selection?.grace ? ev.graces?.find((g) => g.id === selection.grace) : undefined;
  const what = grace
    ? `${grace.slash ? 'grace note' : 'appoggiatura'} ${grace.pitches.map(spokenPitch).reverse().join(', ')}, before ${ev.pitches.map(spokenPitch).reverse().join(', ')}`
    : (signWords(score, part, loc.measureIdx, ev) ?? eventWords(ev, part));
  return `${placeLabel(score, loc.measureIdx, loc.tick, ev.measureRest)}: ${what}, ${staffName(score.parts, loc.partIdx)}${voice}.`;
}
