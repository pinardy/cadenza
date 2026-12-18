import { describe, expect, it } from 'vitest';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { chordDisplay, kindOf, parseChord } from '../src/model/chords';
import { deleteEvent, enterNote, setValue, setVoice, toggleTie, type EditResult } from '../src/model/edit';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { setChordSymbol, setLyric, textStep, textTarget } from '../src/model/text';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';
import { guideText } from '../src/ui/guide';

const Q = { base: 'q', dots: 0 } as const;
const H = { base: 'h', dots: 0 } as const;
const p = (step: Pitch['step'], octave = 4): Pitch => ({ step, alter: 0, octave });

/** Write notes from the start of bar 1 and return the score with the ids of the new notes. */
function melody(steps: Pitch['step'][], score: Score = newScore()): { score: Score; ids: string[] } {
  let sel: Selection = firstSelection(score)!;
  for (const s of steps) {
    const r = enterNote(score, sel, [p(s)], Q)!;
    score = r.score;
    sel = r.selection!;
  }
  const notes = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
  return { score, ids: notes.map((e) => e.id) };
}

const at = (score: Score, eventId: string): Selection => ({ partId: score.parts[0].id, eventId });
const ev = (score: Score, eventId: string): NoteEvent => locate(score, at(score, eventId))!.event;
const all = (score: Score) => score.parts[0].measures.flatMap((m) => m.events);

describe('lyrics', () => {
  it('sets, replaces and clears a syllable', () => {
    const { score, ids } = melody(['C', 'D']);
    const one = setLyric(score, at(score, ids[0]), ' Hap ', true)!;
    expect(ev(one.score, ids[0]).lyric).toEqual({ text: 'Hap', hyphen: true });
    expect(setLyric(one.score, at(score, ids[0]), 'Hap', true)).toBeNull();
    const two = setLyric(one.score, at(score, ids[0]), 'Hip')!;
    expect(ev(two.score, ids[0]).lyric).toEqual({ text: 'Hip' });
    const gone = setLyric(two.score, at(score, ids[0]), '')!;
    expect(ev(gone.score, ids[0]).lyric).toBeUndefined();
  });

  it('only goes on notes, and steps over rests and tied notes', () => {
    let { score, ids } = melody(['C', 'D']);
    const rest = all(score)[2];
    expect(setLyric(score, at(score, rest.id), 'la')).toBeNull();
    // Tying D into the rest after it repeats D there, held over.
    score = toggleTie(score, at(score, ids[1]))!.score;
    ids = all(score).filter((e) => e.pitches.length).map((e) => e.id);
    expect(ids).toHaveLength(3);
    expect(textStep(score, at(score, ids[0]), 'lyric', 1)).toEqual(at(score, ids[1]));
    // After D come its held half and then only rests.
    expect(textStep(score, at(score, ids[1]), 'lyric', 1)).toBeNull();
    expect(textStep(score, at(score, ids[1]), 'lyric', -1)).toEqual(at(score, ids[0]));
    // Chord symbols stop on every note and rest.
    expect(textStep(score, at(score, ids[1]), 'chord', 1)).toEqual(at(score, ids[2]));
  });

  it('starts on the note just written when the cursor waits on the next rest', () => {
    const score = newScore();
    const r = enterNote(score, firstSelection(score)!, [p('G')], Q)!;
    const note = all(r.score)[0];
    expect(textTarget(r.score, r.selection, 'lyric')).toEqual(at(r.score, note.id));
    expect(textTarget(r.score, r.selection, 'chord')).toEqual(r.selection);
    expect(textTarget(score, firstSelection(score), 'lyric')).toBeNull();
  });

  it('keeps the syllable when the note value changes, and loses it when the note is deleted', () => {
    const { score, ids } = melody(['C', 'D']);
    const sung = setLyric(score, at(score, ids[0]), 'sing')!.score;
    const longer = setValue(sung, at(sung, ids[0]), H)!;
    expect(validate(longer.score)).toEqual([]);
    expect(locate(longer.score, longer.selection)!.event.lyric).toEqual({ text: 'sing' });
    // A note longer than the bar's rest is split and tied; only the first piece carries the word.
    const whole = setValue(longer.score, longer.selection!, { base: 'w', dots: 0 })!;
    const pieces = whole.score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
    expect(pieces.filter((e) => e.lyric).map((e) => e.lyric?.text)).toEqual(['sing']);
    const deleted = deleteEvent(sung, at(sung, ids[0]))!;
    expect(all(deleted.score).some((e) => e.lyric)).toBe(false);
  });

  it('works in voice 2', () => {
    const { score, ids } = melody(['E', 'F']);
    const v2 = setVoice(score, at(score, ids[0]), 2)!;
    const written: EditResult = enterNote(v2.score, v2.selection!, [p('C')], H)!;
    const note = written.score.parts[0].measures[0].voice2!.find((e) => e.pitches.length)!;
    const sung = setLyric(written.score, at(written.score, note.id), 'low')!;
    expect(sung.score.parts[0].measures[0].voice2!.find((e) => e.id === note.id)!.lyric).toEqual({ text: 'low' });
    expect(all(sung.score).some((e) => e.lyric)).toBe(false);
    // Voice 2 entry stays in voice 2.
    expect(textStep(sung.score, at(sung.score, note.id), 'lyric', 1)).toBeNull();
  });
});

describe('chord symbols', () => {
  it('sit on notes and rests, and stay when a note is written over their rest', () => {
    const score = newScore();
    const sel = firstSelection(score)!;
    const onRest = setChordSymbol(score, sel, 'Am7')!;
    expect(locate(onRest.score, sel)!.event.chordSymbol).toBe('Am7');
    const written = enterNote(onRest.score, sel, [p('A')], Q)!;
    expect(all(written.score)[0]).toMatchObject({ pitches: [p('A')], chordSymbol: 'Am7' });
    const cleared = setChordSymbol(written.score, at(written.score, all(written.score)[0].id), ' ')!;
    expect(all(cleared.score)[0].chordSymbol).toBeUndefined();
  });

  it('reads chords leniently', () => {
    expect(parseChord('F#m7b5')).toEqual({ root: 'F', alter: 1, quality: 'm7b5' });
    expect(parseChord('Bb/D')).toEqual({ root: 'B', alter: -1, quality: '', bass: { step: 'D', alter: 0 } });
    expect(parseChord('Gsus4')?.quality).toBe('sus4');
    expect(parseChord('Hello')).toBeNull();
    expect(parseChord('C hello')).toBeNull();
    expect(chordDisplay('Ebmaj7/Bb')).toEqual({ root: 'E♭', quality: 'maj7', bass: '/B♭' });
    expect(chordDisplay('Cdim7')?.quality).toBe('°7');
    expect(chordDisplay('G7#9')?.quality).toBe('7♯9');
    expect(kindOf('m7b5')).toBe('half-diminished');
    expect(kindOf('7b9')).toBe('dominant');
    expect(kindOf('')).toBe('major');
  });
});

describe('MusicXML lyrics and harmony', () => {
  function sungScore(): Score {
    let { score, ids } = melody(['C', 'D', 'E', 'F', 'G']);
    const words: [string, boolean][] = [['Hap', true], ['py', false], ['birth', true], ['day', true], ['song', false]];
    words.forEach(([t, h], i) => (score = setLyric(score, at(score, ids[i]), t, h)!.score));
    score = setChordSymbol(score, at(score, ids[0]), 'C')!.score;
    score = setChordSymbol(score, at(score, ids[2]), 'F#m7b5/E')!.score;
    // A chord on a rest, and one that is not a chord at all.
    const rest = score.parts[0].measures[1].events.find((e) => !e.pitches.length)!;
    score = setChordSymbol(score, at(score, rest.id), 'Bbsus4')!.score;
    score = setChordSymbol(score, at(score, ids[4]), 'N.C.')!.score;
    return score;
  }

  it('writes syllabic and harmony elements', () => {
    const xml = toMusicXml(sungScore());
    expect(xml).toContain('<lyric number="1"><syllabic>begin</syllabic><text>Hap</text></lyric>');
    expect(xml).toContain('<syllabic>end</syllabic><text>py</text>');
    expect(xml).toContain('<syllabic>middle</syllabic><text>day</text>');
    expect(xml).toContain('<syllabic>end</syllabic><text>song</text>');
    expect(xml).toContain(
      '<harmony><root><root-step>F</root-step><root-alter>1</root-alter></root><kind text="m7b5">half-diminished</kind><bass><bass-step>E</bass-step></bass></harmony>',
    );
    // The harmony comes before its note.
    expect(xml.indexOf('<kind text="">major</kind>')).toBeLessThan(xml.indexOf('<text>Hap</text>'));
  });

  it('round-trips lyrics and chord symbols', () => {
    const score = sungScore();
    const back = fromMusicXml(toMusicXml(score)).score;
    expect(validate(back)).toEqual([]);
    const pick = (s: Score) => s.parts[0].measures.map((m) => m.events.map((e) => ({ lyric: e.lyric, chord: e.chordSymbol })));
    expect(pick(back)).toEqual(pick(score));
  });

  it('reads harmony written by other programs', () => {
    const xml = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Voice</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
      <harmony><root><root-step>D</root-step></root><kind>minor-seventh</kind></harmony>
      <note><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration><type>half</type><lyric number="1"><syllabic>single</syllabic><text>Oh</text></lyric></note>
      <harmony><root><root-step>G</root-step></root><kind text="7">dominant</kind><degree><degree-value>9</degree-value><degree-alter>-1</degree-alter><degree-type>alter</degree-type></degree></harmony>
      <note><rest/><duration>2</duration><type>half</type></note></measure></part></score-partwise>`;
    const events = fromMusicXml(xml).score.parts[0].measures[0].events;
    expect(events.map((e) => [e.chordSymbol, e.lyric?.text])).toEqual([
      ['Dm7', 'Oh'],
      ['G7b9', undefined],
    ]);
  });
});

describe('guide line while typing text', () => {
  it('explains the keys', () => {
    const score = newScore();
    const g = { score, selection: firstSelection(score), value: Q, pencil: false, playing: false, showPiano: true, tab: 'more' as const, touch: false };
    expect(guideText({ ...g, text: 'lyric' })).toBe('Lyrics: type a syllable. Space for the next note, - for a hyphen, Enter to finish.');
    expect(guideText({ ...g, text: 'chord', touch: true })).toMatch(/^Chord symbol: type a chord such as Am7.*Done to finish\.$/);
    expect(guideText({ ...g, text: null })).not.toMatch(/Lyrics/);
  });
});
