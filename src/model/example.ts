import { addInstrument, enterNote, type EditResult } from './edit';
import { clone, firstSelection, newScore } from './score';
import type { DurationBase, Dots, NoteEvent, Pitch, Score, Selection, Step } from './types';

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

/** Puts marks on one note of a staff: bar and note are both counted from 1, as printed. */
function marker(score: Score, partIdx: number) {
  const bars = score.parts[partIdx].measures;
  return (bar: number, note: number, marks: Partial<NoteEvent>) => {
    const ev = bars[bar - 1]?.events[note - 1];
    if (!ev) throw new Error(`No note ${note} in bar ${bar}`);
    Object.assign(ev, marks);
  };
}

// Schiller's "An die Freude" (public domain), one syllable per note of the tune: a trailing '-'
// joins it to the next syllable, '_' is a note without one (the second note of a slurred pair).
const LYRICS = [
  'Freu- de, schö- ner Göt- ter- fun- ken, Toch- ter aus E- ly- si- um,',
  'wir be- tre- ten feu- er- trun- ken, Himm- li- sche, dein Hei- lig- tum!',
  'Dei- ne Zau- ber bin- den _ wie- der, was die _ Mo- de streng ge- teilt;',
  'al- le Men- schen wer- den Brü- der, wo dein sanf- ter Flü- gel weilt.',
].join(' ');

// Chord symbols over the tune, on the beats where the harmony moves: [bar, note, chord].
const CHORDS: [number, number, string][] = [
  [1, 1, 'D'], [2, 1, 'A'], [3, 1, 'D'], [3, 3, 'Bm'], [4, 1, 'A7'],
  [5, 1, 'D'], [6, 1, 'A'], [7, 1, 'D'], [7, 3, 'G'], [8, 1, 'A7'], [8, 3, 'D'],
  [9, 1, 'A'], [9, 3, 'D'], [10, 1, 'A'], [10, 4, 'D'], [11, 1, 'A'], [11, 4, 'A/C#'], [12, 1, 'D'], [12, 3, 'A7'],
  [13, 1, 'D'], [14, 1, 'A'], [15, 1, 'D'], [15, 3, 'G'], [16, 1, 'A7'], [16, 3, 'D'],
];

const BARS = 16;

/**
 * Beethoven's "Ode to Joy" theme (public domain) for soprano and cello: the whole 16-bar tune with
 * Schiller's words, chord symbols, dynamics and hairpins, slurs, a few articulations, tempo and
 * expression text and rehearsal marks, so a first look shows what the app can write.
 */
export function exampleScore(): Score {
  let score = newScore({ title: 'Ode to Joy', composer: 'Ludwig van Beethoven', key: 2, tempo: 108, bars: BARS, instruments: ['soprano'] });
  score = addInstrument(score, 'cello').score;
  const q = (n: string): Token => [n, 'q'];
  const h = (n: string): Token => [n, 'h'];
  const e = (n: string): Token => [n, '8'];
  const phrase = ['F#5', 'F#5', 'G5', 'A5', 'A5', 'G5', 'F#5', 'E5', 'D5', 'D5', 'E5', 'F#5'].map(q);
  const close: Token[] = [['E5', 'q', 1], e('D5'), h('D5')];
  score = write(score, 0, [
    ...phrase, ['F#5', 'q', 1], e('E5'), h('E5'),
    ...phrase, ...close,
    // The middle phrase, with its slurred eighths.
    q('E5'), q('E5'), q('F#5'), q('D5'),
    q('E5'), e('F#5'), e('G5'), q('F#5'), q('D5'),
    q('E5'), e('F#5'), e('G5'), q('F#5'), q('E5'),
    q('D5'), q('E5'), h('A4'),
    ...phrase, ...close,
  ]);
  const cadence = [h('D3'), h('D3'), h('A2'), h('A2'), h('D3'), h('G2'), h('A2'), h('D3')];
  score = write(score, 1, [
    h('D3'), h('D3'), h('A2'), h('A2'), h('D3'), h('B2'), ['A2', 'w'],
    ...cadence,
    h('A2'), h('D3'), h('A2'), h('D3'), h('A2'), h('C#3'), h('D3'), h('A2'),
    ...cadence,
  ]);
  // Writing the last note moved the cursor into a fresh bar; trim back. (A copy first: edits share bars with the scores they came from.)
  score = clone(score);
  score.bars.length = BARS;
  for (const part of score.parts) part.measures.length = BARS;

  // Lyrics, one syllable per note of the tune.
  const words = LYRICS.split(' ');
  const tune = score.parts[0].measures.flatMap((m) => m.events);
  if (words.length !== tune.length) throw new Error(`Lyrics: ${words.length} syllables for ${tune.length} notes`);
  tune.forEach((ev, i) => {
    const w = words[i];
    if (w !== '_') ev.lyric = w.endsWith('-') ? { text: w.slice(0, -1), hyphen: true } : { text: w };
  });

  const voice = marker(score, 0);
  for (const [bar, note, chord] of CHORDS) voice(bar, note, { chordSymbol: chord });
  voice(1, 1, { tempoText: 'Allegro assai', dynamic: 'p' });
  voice(3, 1, { hairpinStart: 'cresc' });
  voice(4, 3, { hairpinEnd: true });
  voice(5, 1, { dynamic: 'mf' });
  voice(9, 1, { dynamic: 'p', exprText: 'dolce' });
  voice(10, 2, { slurStart: true });
  voice(10, 3, { slurEnd: true });
  voice(11, 1, { hairpinStart: 'cresc' });
  voice(11, 2, { slurStart: true });
  voice(11, 3, { slurEnd: true });
  voice(12, 3, { hairpinEnd: true });
  voice(13, 1, { dynamic: 'f', artics: ['accent'] });
  voice(15, 1, { hairpinStart: 'dim' });
  voice(15, 4, { hairpinEnd: true });
  voice(16, 3, { artics: ['fermata'] });

  const cello = marker(score, 1);
  cello(1, 1, { dynamic: 'p' });
  cello(3, 1, { slurStart: true });
  cello(4, 1, { slurEnd: true });
  cello(5, 1, { dynamic: 'mf' });
  cello(9, 1, { dynamic: 'p', pizz: 'pizz' });
  cello(12, 1, { artics: ['tenuto'] });
  cello(12, 2, { artics: ['tenuto'] });
  cello(13, 1, { dynamic: 'f', pizz: 'arco', artics: ['accent'] });
  cello(15, 1, { hairpinStart: 'dim' });
  cello(15, 2, { hairpinEnd: true });
  cello(16, 2, { artics: ['fermata'] });

  // The four phrases: a double barline halfway; the middle phrase and the return marked for rehearsal
  // (A and B: an empty mark takes the next letter).
  score.bars[7] = { ...score.bars[7], barline: 'double' };
  score.bars[8] = { ...score.bars[8], rehearsal: '' };
  score.bars[12] = { ...score.bars[12], rehearsal: '' };
  // A small staff fits the song on one page, a phrase to a system (the phone's reflowing view is not affected).
  score.layouts = { score: { staffSize: 'small' } };
  return score;
}
