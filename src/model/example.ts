import { addInstrument, enterNote, type EditResult } from './edit';
import { firstSelection, newScore } from './score';
import type { DurationBase, Dots, Pitch, Score, Selection, Step } from './types';

type Token = [note: string, base: DurationBase, dots?: Dots];

function parse(note: string): Pitch {
  const m = /^([A-G])(#|b)?(\d)$/.exec(note);
  if (!m) throw new Error(`Bad note ${note}`);
  return { step: m[1] as Step, alter: m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0, octave: Number(m[3]) };
}

function write(score: Score, partIdx: number, tokens: Token[]): Score {
  let sel = firstSelection(score, partIdx) as Selection;
  for (const [note, base, dots = 0] of tokens) {
    const res = enterNote(score, sel, [parse(note)], { base, dots }) as EditResult;
    score = res.score;
    sel = res.selection as Selection;
  }
  return score;
}

/** The opening of Beethoven's "Ode to Joy" theme (public domain), for violin and cello. */
export function exampleScore(): Score {
  let score = newScore({ title: 'Ode to Joy', composer: 'Ludwig van Beethoven', key: 2, tempo: 108, bars: 8 });
  score = addInstrument(score, 'cello').score;
  const q = (n: string): Token => [n, 'q'];
  const h = (n: string): Token => [n, 'h'];
  const phrase = ['F#5', 'F#5', 'G5', 'A5', 'A5', 'G5', 'F#5', 'E5', 'D5', 'D5', 'E5', 'F#5'].map(q);
  score = write(score, 0, [
    ...phrase,
    ['F#5', 'q', 1],
    ['E5', '8'],
    h('E5'),
    ...phrase,
    ['E5', 'q', 1],
    ['D5', '8'],
    h('D5'),
  ]);
  score = write(score, 1, [
    h('D3'), h('D3'), h('A2'), h('A2'), h('D3'), h('B2'), ['A2', 'w'],
    h('D3'), h('D3'), h('A2'), h('A2'), h('D3'), h('G2'), h('A2'), h('D3'),
  ]);
  // Writing the last note moved the cursor into a fresh bar; trim back to eight.
  score.bars.length = 8;
  for (const part of score.parts) part.measures.length = 8;
  return score;
}
