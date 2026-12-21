import { describe, expect, it } from 'vitest';
import { parseChord } from '../src/model/chords';
import { enterNote } from '../src/model/edit';
import { exampleScore } from '../src/model/example';
import { chordQuery, findText, matchRanges, replaceAll, replaceText, stepMatch, type FindMatch } from '../src/model/findReplace';
import { addFreeText } from '../src/model/freetext';
import { addMovement } from '../src/model/movements';
import { firstSelection, newScore, validate } from '../src/model/score';
import { setChordSymbol, setLyric, setTextMark } from '../src/model/text';
import { toggleRehearsal } from '../src/model/textmarks';
import { setTheoryText } from '../src/model/theory';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const Q = { base: 'q', dots: 0 } as const;
const p = (step: Pitch['step'], octave = 4): Pitch => ({ step, alter: 0, octave });

/** Quarter notes from the start of bar 1 (four to a bar), with the ids of the notes. */
function melody(count: number, score: Score = newScore({ bars: 4 })): { score: Score; ids: string[] } {
  let sel: Selection = firstSelection(score)!;
  for (let i = 0; i < count; i++) {
    const r = enterNote(score, sel, [p('C')], Q)!;
    score = r.score;
    sel = r.selection!;
  }
  const notes = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
  return { score, ids: notes.map((e) => e.id) };
}

const at = (score: Score, eventId: string): Selection => ({ partId: score.parts[0].id, eventId });
const notes = (score: Score): NoteEvent[] => score.parts[0].measures.flatMap((m) => m.events);
const ev = (score: Score, id: string): NoteEvent => notes(score).find((e) => e.id === id)!;
const found = (ms: FindMatch[]) => ms.map((m) => m.text.slice(m.start, m.end));

/** "Hap- py birth- day to you" under six notes, verse 1. */
function sung(): { score: Score; ids: string[] } {
  const made = melody(8);
  let { score } = made;
  const words: [string, boolean][] = [['Hap', true], ['py', false], ['birth', true], ['day', false], ['to', false], ['you', false]];
  words.forEach(([text, hyphen], i) => {
    score = setLyric(score, at(score, made.ids[i]), text, hyphen)!.score;
  });
  return { score, ids: made.ids };
}

describe('matchRanges', () => {
  it('finds every place, never overlapping', () => {
    expect(matchRanges('banana', 'ana')).toEqual([[1, 4]]);
    expect(matchRanges('la la la', 'la')).toEqual([[0, 2], [3, 5], [6, 8]]);
    expect(matchRanges('anything', '')).toEqual([]);
  });

  it('ignores case unless asked to match it', () => {
    expect(matchRanges('Dolce e dolce', 'dolce')).toEqual([[0, 5], [8, 13]]);
    expect(matchRanges('Dolce e dolce', 'dolce', { matchCase: true })).toEqual([[8, 13]]);
  });

  it('matches whole words only when asked, with accented letters and apostrophes as part of a word', () => {
    expect(matchRanges('the other the', 'the', { wholeWord: true })).toEqual([[0, 3], [10, 13]]);
    expect(matchRanges('Götter, Gott', 'gott', { wholeWord: true })).toEqual([[8, 12]]);
    expect(matchRanges("don't", 'don', { wholeWord: true })).toEqual([]);
    expect(matchRanges('schön schöner', 'schön', { wholeWord: true })).toEqual([[0, 5]]);
  });

  it('reads flat and sharp signs as b and # in chord symbols', () => {
    expect(matchRanges('B♭m7', 'Bb', { matchCase: true }, true)).toEqual([[0, 2]]);
    expect(matchRanges('Bbm7', 'B♭', { matchCase: true }, true)).toEqual([[0, 2]]);
    expect(matchRanges('A/C#', 'C♯', {}, true)).toEqual([[2, 4]]);
    expect(chordQuery('B𝄫 C𝄪')).toBe('Bbb C##');
    // A whole chord root: C is not a whole word in C#.
    expect(matchRanges('C#m', 'C', { wholeWord: true }, true)).toEqual([]);
    expect(matchRanges('C/E', 'C', { wholeWord: true }, true)).toEqual([[0, 1]]);
    expect(matchRanges('C7', 'C', { wholeWord: true }, true)).toEqual([]);
  });
});

describe('finding lyrics', () => {
  it('finds text inside a syllable and across the syllables of a word', () => {
    const { score, ids } = sung();
    const inside = findText(score, 'irth');
    expect(inside).toHaveLength(1);
    expect(inside[0]).toMatchObject({ kind: 'lyrics', field: 'lyric', text: 'birthday', start: 1, end: 5, verse: 1, eventId: ids[2], measureIdx: 0, partIdx: 0, voice: 1 });
    const across = findText(score, 'happy');
    expect(across).toHaveLength(1);
    expect(across[0]).toMatchObject({ text: 'Happy', start: 0, end: 5, eventId: ids[0] });
    expect(across[0].syllables).toEqual([
      { eventId: ids[0], at: 0, text: 'Hap' },
      { eventId: ids[1], at: 3, text: 'py' },
    ]);
    // The note to go to is the one under the syllable where the match starts.
    expect(findText(score, 'day')[0].eventId).toBe(ids[3]);
    // Words are not joined to each other.
    expect(findText(score, 'pybirth')).toEqual([]);
    expect(findText(score, 'toyou')).toEqual([]);
  });

  it('reads a word that runs over a barline, and whole words as sung words', () => {
    const made = melody(8);
    let { score } = made;
    score = setLyric(score, at(score, made.ids[3]), 'won', true)!.score;
    score = setLyric(score, at(score, made.ids[4]), 'der', true)!.score;
    score = setLyric(score, at(score, made.ids[5]), 'ful')!.score;
    const hit = findText(score, 'wonderful', { wholeWord: true });
    expect(hit).toHaveLength(1);
    expect(hit[0]).toMatchObject({ measureIdx: 0, eventId: made.ids[3] });
    expect(hit[0].syllables?.map((s) => s.eventId)).toEqual(made.ids.slice(3, 6));
    // "der" is a syllable but not a word.
    expect(findText(score, 'der', { wholeWord: true })).toEqual([]);
    expect(findText(score, 'der')).toHaveLength(1);
  });

  it('searches every verse', () => {
    const made = melody(2);
    let { score } = made;
    score = setLyric(score, at(score, made.ids[0]), 'sun')!.score;
    score = setTextMark(score, at(score, made.ids[0]), 'lyric2', 'sunny')!.score;
    score = setTextMark(score, at(score, made.ids[0]), 'lyric5', 'Sunday')!.score;
    const hits = findText(score, 'sun');
    expect(hits.map((m) => m.verse)).toEqual([1, 2, 5]);
    expect(new Set(hits.map((m) => m.key)).size).toBe(3);
  });

  it('finds the words of the example score', () => {
    const score = exampleScore();
    expect(found(findText(score, 'Freude'))).toEqual(['Freude']);
    expect(found(findText(score, 'Götterfunken', { wholeWord: true, matchCase: true }))).toEqual(['Götterfunken']);
    expect(findText(score, 'ei', { kinds: ['lyrics'] }).map((m) => m.text)).toEqual(['dein', 'Heiligtum!', 'Deine', 'geteilt;', 'dein', 'weilt.']);
  });
});

describe('replacing lyrics', () => {
  it('changes one syllable when the match is inside it', () => {
    const { score, ids } = sung();
    const res = replaceAll(score, 'birth', {}, 'Mon');
    expect(res).toMatchObject({ replaced: 1, skipped: 0 });
    expect(ev(res.score, ids[2]).lyric).toEqual({ text: 'Mon', hyphen: true });
    expect(ev(res.score, ids[3]).lyric).toEqual({ text: 'day' });
    // The score given is never changed.
    expect(ev(score, ids[2]).lyric).toEqual({ text: 'birth', hyphen: true });
    expect(validate(res.score)).toEqual([]);
  });

  it('puts a replacement across syllables where the match began, and drops the syllables left empty', () => {
    const { score, ids } = sung();
    const res = replaceAll(score, 'Happy', {}, 'Glad');
    expect(ev(res.score, ids[0]).lyric).toEqual({ text: 'Glad' });
    expect(ev(res.score, ids[1]).lyric).toBeUndefined();
  });

  it('keeps the split of a word when the replacement is as long as the match', () => {
    const { score, ids } = sung();
    const res = replaceAll(score, 'happy', {}, 'jolly');
    expect(ev(res.score, ids[0]).lyric).toEqual({ text: 'jol', hyphen: true });
    expect(ev(res.score, ids[1]).lyric).toEqual({ text: 'ly' });
    // Across three syllables, from the middle of the first to the middle of the last.
    const made = melody(3);
    let s3 = made.score;
    s3 = setLyric(s3, at(s3, made.ids[0]), 'won', true)!.score;
    s3 = setLyric(s3, at(s3, made.ids[1]), 'der', true)!.score;
    s3 = setLyric(s3, at(s3, made.ids[2]), 'ful')!.score;
    const mid = replaceAll(s3, 'nderf', {}, 'NDERF');
    expect(made.ids.map((id) => ev(mid.score, id).lyric?.text)).toEqual(['woN', 'DER', 'Ful']);
    // The example score: "Dei-ne" stays two syllables.
    const ex = replaceAll(exampleScore(), 'dein', { kinds: ['lyrics'] }, 'mein');
    expect(ex.replaced).toBe(3);
    expect(findText(ex.score, 'mein').map((m) => m.syllables?.map((x) => x.text))).toEqual([['mein'], ['mei', 'ne'], ['mein']]);
  });

  it('shares a hyphenated replacement over the syllables the match touched', () => {
    const { score, ids } = sung();
    const res = replaceAll(score, 'happy', {}, 'Mer-ry');
    expect(ev(res.score, ids[0]).lyric).toEqual({ text: 'Mer', hyphen: true });
    expect(ev(res.score, ids[1]).lyric).toEqual({ text: 'ry' });
    // More pieces than syllables: the rest goes on the last one.
    const more = replaceAll(score, 'happy', {}, 'Won-der-ful');
    expect(ev(more.score, ids[0]).lyric).toEqual({ text: 'Won', hyphen: true });
    expect(ev(more.score, ids[1]).lyric).toEqual({ text: 'derful' });
  });

  it('keeps what is around a match that crosses syllables', () => {
    const { score, ids } = sung();
    // "thd" is the end of "birth" and the start of "day".
    const res = replaceAll(score, 'thd', {}, 'X');
    expect(ev(res.score, ids[2]).lyric).toEqual({ text: 'birX', hyphen: true });
    expect(ev(res.score, ids[3]).lyric).toEqual({ text: 'ay' });
  });

  it('replaces several matches in one word and deletes with an empty replacement', () => {
    const made = melody(3);
    let { score } = made;
    score = setLyric(score, at(score, made.ids[0]), 'la', true)!.score;
    score = setLyric(score, at(score, made.ids[1]), 'la', true)!.score;
    score = setLyric(score, at(score, made.ids[2]), 'la')!.score;
    const res = replaceAll(score, 'la', {}, 'fa');
    expect(res.replaced).toBe(3);
    expect(made.ids.map((id) => ev(res.score, id).lyric)).toEqual([{ text: 'fa', hyphen: true }, { text: 'fa', hyphen: true }, { text: 'fa' }]);
    const gone = replaceAll(score, 'la', {}, '');
    expect(gone.replaced).toBe(3);
    expect(made.ids.map((id) => ev(gone.score, id).lyric)).toEqual([undefined, undefined, undefined]);
  });

  it('replaces only the matches given', () => {
    const { score, ids } = sung();
    const res0 = replaceAll(score, 'y', {}, 'ie');
    expect(res0.replaced).toBe(3);
    const hits = findText(score, 'y');
    const res = replaceText(score, [hits[1]], 'ie');
    expect(res).toMatchObject({ replaced: 1, skipped: 0 });
    expect(ev(res.score, ids[1]).lyric).toEqual({ text: 'py' });
    expect(ev(res.score, ids[3]).lyric).toEqual({ text: 'daie' });
    expect(ev(res.score, ids[5]).lyric).toEqual({ text: 'you' });
  });

  it('skips a match whose text has changed since the search', () => {
    const { score, ids } = sung();
    const hits = findText(score, 'you');
    const changed = setLyric(score, at(score, ids[5]), 'me')!.score;
    const res = replaceText(changed, hits, 'us');
    expect(res).toEqual({ score: changed, replaced: 0, skipped: 1 });
  });
});

describe('chord symbols', () => {
  function chords(list: string[]): { score: Score; ids: string[] } {
    const made = melody(list.length);
    let { score } = made;
    list.forEach((c, i) => {
      score = setChordSymbol(score, at(score, made.ids[i]), c)!.score;
    });
    return { score, ids: made.ids };
  }

  it('finds what prints as B♭ by typing Bb, and the other way round', () => {
    const { score } = chords(['Bb', 'B♭7', 'F/Bb', 'B']);
    expect(findText(score, 'Bb', { matchCase: true }).map((m) => m.text)).toEqual(['Bb', 'B♭7', 'F/Bb']);
    expect(findText(score, 'B♭', { matchCase: true })).toHaveLength(3);
    expect(findText(score, 'Bb', { matchCase: true, kinds: ['lyrics', 'text'] })).toEqual([]);
  });

  it('replaces and keeps every result a chord symbol', () => {
    const { score, ids } = chords(['Bb', 'B♭7', 'F/Bb', 'Dm']);
    const res = replaceAll(score, 'Bb', { matchCase: true }, 'A♭');
    expect(res).toMatchObject({ replaced: 3, skipped: 0 });
    const now = ids.map((id) => ev(res.score, id).chordSymbol);
    expect(now).toEqual(['Ab', 'Ab7', 'F/Ab', 'Dm']);
    for (const c of now) expect(parseChord(c!)).not.toBeNull();
  });

  it('skips and counts replacements that would not be a chord', () => {
    const { score, ids } = chords(['A', 'Am7', 'Dmaj7', 'A/C#']);
    // Without matching case, the a of "maj" matches too: Dmaj7 would become DmHj7.
    const res = replaceAll(score, 'a', {}, 'H');
    expect(res).toMatchObject({ replaced: 0, skipped: 4 });
    expect(res.score).toBe(score);
    const ok = replaceAll(score, 'A', { matchCase: true }, 'G');
    expect(ok).toMatchObject({ replaced: 3, skipped: 0 });
    expect(ids.map((id) => ev(ok.score, id).chordSymbol)).toEqual(['G', 'Gm7', 'Dmaj7', 'G/C#']);
    const mixed = replaceAll(score, 'm', { matchCase: true }, 'x');
    expect(mixed).toMatchObject({ replaced: 0, skipped: 2 });
  });

  it('replaces whole roots only with whole word', () => {
    const { score, ids } = chords(['C', 'C#m', 'C7', 'Am/C']);
    const res = replaceAll(score, 'C', { matchCase: true, wholeWord: true }, 'D');
    expect(ids.map((id) => ev(res.score, id).chordSymbol)).toEqual(['D', 'C#m', 'C7', 'Am/D']);
  });

  it('removes a chord symbol replaced with nothing, and leaves non-chords as typed', () => {
    const { score, ids } = chords(['N.C.', 'G']);
    const res = replaceAll(score, 'G', { matchCase: true }, '');
    expect(ev(res.score, ids[1]).chordSymbol).toBeUndefined();
    const nc = replaceAll(score, 'N.C.', {}, 'tacet');
    expect(nc.replaced).toBe(1);
    expect(ev(nc.score, ids[0]).chordSymbol).toBe('tacet');
  });

  it('changes the chords of the example score', () => {
    const score = exampleScore();
    const hits = findText(score, 'A7', { kinds: ['chords'] });
    expect(hits.length).toBeGreaterThan(2);
    const res = replaceText(score, hits, 'A9');
    expect(res.replaced).toBe(hits.length);
    expect(findText(res.score, 'A7', { kinds: ['chords'] })).toEqual([]);
    expect(findText(res.score, 'C♯', { kinds: ['chords'] }).map((m) => m.text)).toEqual(['A/C#']);
    expect(validate(res.score)).toEqual([]);
  });
});

describe('text, titles and figures', () => {
  function marked(): { score: Score; ids: string[]; freeId: string; systemId: string } {
    const made = melody(8, newScore({ title: 'Dolce Suite', composer: 'A. Dolce', bars: 8 }));
    let { score } = made;
    const { ids } = made;
    score = setTextMark(score, at(score, ids[0]), 'tempo', 'Allegro dolce q=120')!.score;
    score = setTextMark(score, at(score, ids[1]), 'expr', 'dolce')!.score;
    score = toggleRehearsal(score, 1)!.score;
    score = toggleRehearsal(score, 2, 'Dolce')!.score;
    const free = addFreeText(score, { measureIdx: 1, tick: 0, partId: score.parts[0].id, place: 'above', text: 'sempre dolce' })!;
    const sys = addFreeText(free.score, { measureIdx: 0, tick: 0, place: 'system', text: 'Molto dolce' })!;
    score = sys.score;
    score = setTheoryText(score, at(score, ids[2]), 'roman', 'V7/V')!.score;
    score = setTheoryText(score, at(score, ids[3]), 'figured', '6/4')!.score;
    score = addMovement(score, 3, 'Dolce finale')!.score;
    return { score, ids, freeId: free.id, systemId: sys.id };
  }

  it('finds every kind in reading order', () => {
    const { score, ids, freeId, systemId } = marked();
    const hits = findText(score, 'dolce');
    expect(hits.map((m) => [m.field, m.measureIdx, m.partIdx])).toEqual([
      ['title', 0, -1],
      ['composer', 0, -1],
      ['freeText', 0, -1],
      ['tempo', 0, 0],
      ['expr', 0, 0],
      ['freeText', 1, 0],
      ['rehearsal', 2, -1],
      ['movement', 4, -1],
    ]);
    expect(hits[2].textId).toBe(systemId);
    expect(hits[5].textId).toBe(freeId);
    expect(hits[3].eventId).toBe(ids[0]);
    expect(hits[4]).toMatchObject({ eventId: ids[1], tick: hits[4].tick, kind: 'text' });
    expect(hits[4].tick).toBeGreaterThan(0);
    expect(new Set(hits.map((m) => m.key)).size).toBe(hits.length);
  });

  it('searches only the kinds asked for', () => {
    const { score } = marked();
    expect(findText(score, 'dolce', { kinds: ['titles'] }).map((m) => m.field)).toEqual(['title', 'composer', 'movement']);
    expect(findText(score, 'dolce', { kinds: ['text'] })).toHaveLength(5);
    expect(findText(score, 'dolce', { kinds: [] })).toEqual([]);
    expect(findText(score, 'V', { kinds: ['figures'], matchCase: true }).map((m) => m.field)).toEqual(['roman', 'roman']);
    expect(findText(score, '6', { kinds: ['figures'] }).map((m) => m.field)).toEqual(['figured']);
  });

  it('replaces every kind in one go', () => {
    const { score, ids } = marked();
    const res = replaceAll(score, 'dolce', {}, 'vivo');
    expect(res).toMatchObject({ replaced: 8, skipped: 0 });
    expect(res.score.title).toBe('vivo Suite');
    expect(res.score.composer).toBe('A. vivo');
    expect(ev(res.score, ids[0]).tempoText).toBe('Allegro vivo ♩ = 120');
    expect(ev(res.score, ids[1]).exprText).toBe('vivo');
    expect(res.score.bars[1].texts?.[0].text).toBe('sempre vivo');
    expect(res.score.bars[0].texts?.[0].text).toBe('Molto vivo');
    expect(res.score.bars[2].rehearsal).toBe('vivo');
    expect(res.score.bars[4].movement).toEqual({ title: 'vivo finale' });
    expect(findText(res.score, 'dolce')).toEqual([]);
    expect(validate(res.score)).toEqual([]);
  });

  it('finds a lettered rehearsal mark and writes the new label', () => {
    const { score } = marked();
    const hits = findText(score, 'A', { kinds: ['text'], matchCase: true, wholeWord: true });
    expect(hits.map((m) => [m.field, m.measureIdx])).toEqual([['rehearsal', 1]]);
    expect(replaceText(score, hits, 'Intro').score.bars[1].rehearsal).toBe('Intro');
    // A mark is never left blank: it would take a letter of its own.
    expect(replaceText(score, hits, '')).toEqual({ score, replaced: 0, skipped: 1 });
  });

  it('removes text replaced with nothing', () => {
    const { score, ids } = marked();
    const res = replaceAll(score, 'sempre dolce', {}, '');
    expect(res.score.bars[1].texts).toBeUndefined();
    const expr = replaceAll(score, 'dolce', { kinds: ['text'], matchCase: true, wholeWord: true }, '');
    expect(ev(expr.score, ids[1]).exprText).toBeUndefined();
    expect(ev(expr.score, ids[0]).tempoText).toBe('Allegro ♩ = 120');
  });

  it('replaces figures and numerals as they are typed', () => {
    const { score, ids } = marked();
    const res = replaceAll(score, 'V7', { kinds: ['figures'] }, 'ii 6');
    expect(ev(res.score, ids[2]).roman).toBe('ii6/V');
    const fig = replaceAll(score, '6/4', { kinds: ['figures'] }, '5,3');
    expect(ev(fig.score, ids[3]).figuredBass).toBe('5/3');
  });
});

describe('stepMatch', () => {
  it('goes round at the ends', () => {
    expect(stepMatch(3, 0, 1)).toBe(1);
    expect(stepMatch(3, 2, 1)).toBe(0);
    expect(stepMatch(3, 0, -1)).toBe(2);
    expect(stepMatch(3, -1, 1)).toBe(0);
    expect(stepMatch(3, -1, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(-1);
  });
});
