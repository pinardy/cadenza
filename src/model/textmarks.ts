/**
 * Text and string markings on notes and bars: pizz./arco, natural harmonics, tremolos, string
 * numbers and rehearsal marks. (Tempo and expression text, fingering and verse 2 are typed: text.ts.)
 */
import type { EditResult } from './edit';
import { clone, lane, locate, fork, ownMeasure } from './score';
import type { NoteEvent, Score, Selection } from './types';
import { stringCount } from './guitar';

function editAt(src: Score, sel: Selection, change: (ev: NoteEvent) => void, notesOnly = true): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || (notesOnly && !loc.event.pitches.length)) return null;
  const score = fork(src);
  const ev = lane(ownMeasure(score, loc.partIdx, loc.measureIdx), loc.voice)[loc.eventIdx];
  change(ev);
  return { score, selection: sel };
}

/** Pizz./arco key: none, then pizz., then arco, then none again. Rests can carry it. */
export function cyclePizz(src: Score, sel: Selection): EditResult | null {
  return editAt(
    src,
    sel,
    (ev) => {
      if (!ev.pizz) ev.pizz = 'pizz';
      else if (ev.pizz === 'pizz') ev.pizz = 'arco';
      else delete ev.pizz;
    },
    false,
  );
}

export function toggleHarmonic(src: Score, sel: Selection): EditResult | null {
  return editAt(src, sel, (ev) => {
    if (ev.harmonic) delete ev.harmonic;
    else ev.harmonic = true;
  });
}

/** The next tremolo in the cycle: none, one, two, three slashes, none. */
export function nextTremolo(t: NoteEvent['tremolo']): NoteEvent['tremolo'] {
  return t === 3 ? undefined : (((t ?? 0) + 1) as 1 | 2 | 3);
}

export function cycleTremolo(src: Score, sel: Selection): EditResult | null {
  return editAt(src, sel, (ev) => {
    const next = nextTremolo(ev.tremolo);
    if (next) ev.tremolo = next;
    else delete ev.tremolo;
  });
}

/** String number key: none, then strings 1 to 4 (circled), then none. Guitar: 1 to 6, bass: 1 to 4 (or 5). */
export function cycleStringNo(src: Score, sel: Selection): EditResult | null {
  const part = src.parts.find((p) => p.id === sel.partId);
  const strings = part ? stringCount(part) : 4;
  return editAt(src, sel, (ev) => {
    const next = (ev.stringNo ?? 0) + 1;
    if (next > strings) delete ev.stringNo;
    else ev.stringNo = next;
  });
}

/** The circled figure for a string number. */
export function circled(n: number): string {
  return n >= 1 && n <= 20 ? String.fromCodePoint(0x2460 + n - 1) : String(n);
}

// --- Rehearsal marks ---------------------------------------------------------------------------

/** The letters in turn: A to Z, then AA, BB, CC... */
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export function rehearsalLetter(n: number): string {
  const letter = LETTERS[n % LETTERS.length];
  return letter.repeat(Math.floor(n / LETTERS.length) + 1);
}

function letterIndex(label: string): number | null {
  const m = /^([A-Z])\1*$/.exec(label.toUpperCase());
  if (!m) return null;
  const i = LETTERS.indexOf(m[1]);
  return i < 0 ? null : (label.length - 1) * LETTERS.length + i;
}

/**
 * The label of every rehearsal mark, by bar. A mark left empty takes the letter after the one
 * before it, so marks added, moved or removed letter themselves again.
 */
export function rehearsalLabels(score: Score): Map<number, string> {
  const out = new Map<number, string>();
  let next = 0;
  score.bars.forEach((bar, m) => {
    if (bar.rehearsal === undefined) return;
    const given = bar.rehearsal.trim();
    if (given) {
      out.set(m, given);
      const i = letterIndex(given);
      if (i !== null) next = i + 1;
    } else out.set(m, rehearsalLetter(next++));
  });
  return out;
}

/** Add a rehearsal mark at a bar (lettered automatically), or take it off. */
export function toggleRehearsal(src: Score, measureIdx: number, label = ''): EditResult | null {
  if (measureIdx < 0 || measureIdx >= src.bars.length) return null;
  const score = clone(src);
  const bar = score.bars[measureIdx];
  if (bar.rehearsal !== undefined) delete bar.rehearsal;
  else bar.rehearsal = label.trim();
  return { score, selection: null };
}
