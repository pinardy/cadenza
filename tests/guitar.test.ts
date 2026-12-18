import { describe, expect, it } from 'vitest';
import {
  chordShape,
  diagramStart,
  fretChord,
  fretEvent,
  isFretted,
  setGuitarOptions,
  setSlashes,
  shapeQuality,
  stringCount,
  tabMode,
  tuningOf,
  TUNINGS,
} from '../src/model/guitar';
import { enterNote } from '../src/model/edit';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { cycleStringNo } from '../src/model/textmarks';
import { instrumentFromName } from '../src/model/instruments';
import { buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { KEYPAD, allKeys } from '../src/ui/keypadLayout';
import { COMMANDS } from '../src/ui/keymap';
import type { Pitch, Score, Selection } from '../src/model/types';

const p = (step: Pitch['step'], octave: number, alter = 0): Pitch => ({ step, alter, octave });
const tuning = (id: string) => TUNINGS.find((t) => t.id === id)!;
const STD = tuning('standard');
const Q = { base: 'q', dots: 0 } as const;

function guitarScore(notes: Pitch[][] = [], instrument = 'guitar'): { score: Score; ids: string[] } {
  let score = newScore({ instruments: [instrument], bars: 4 });
  let sel: Selection = firstSelection(score)!;
  for (const chord of notes) {
    const r = enterNote(score, sel, chord, Q)!;
    score = r.score;
    sel = r.selection!;
  }
  const ids = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length).map((e) => e.id);
  return { score, ids };
}

describe('guitar: fret numbers', () => {
  it('puts single notes on the string with the lowest fret', () => {
    expect(fretChord([p('E', 2)], STD)).toEqual([{ string: 6, fret: 0 }]);
    expect(fretChord([p('A', 2)], STD)).toEqual([{ string: 5, fret: 0 }]);
    expect(fretChord([p('C', 4)], STD)).toEqual([{ string: 2, fret: 1 }]);
    expect(fretChord([p('E', 4)], STD)).toEqual([{ string: 1, fret: 0 }]);
    expect(fretChord([p('B', 3)], STD)).toEqual([{ string: 2, fret: 0 }]);
  });

  it('leaves out notes no string can play', () => {
    expect(fretChord([p('C', 2)], STD)).toEqual([null]);
    expect(fretChord([p('C', 2)], tuning('drop-d'))).toEqual([null]);
    expect(fretChord([p('D', 2)], tuning('drop-d'))).toEqual([{ string: 6, fret: 0 }]);
  });

  it('keeps a chord playable, one note per string', () => {
    // Open C major: C3 E3 G3 C4 E4.
    const c = fretChord([p('C', 3), p('E', 3), p('G', 3), p('C', 4), p('E', 4)], STD);
    expect(c).toEqual([
      { string: 5, fret: 3 },
      { string: 4, fret: 2 },
      { string: 3, fret: 0 },
      { string: 2, fret: 1 },
      { string: 1, fret: 0 },
    ]);
    // F barre chord: F2 C3 F3 A3 C4 F4.
    const f = fretChord([p('F', 2), p('C', 3), p('F', 3), p('A', 3), p('C', 4), p('F', 4)], STD);
    expect(f.map((x) => x?.fret)).toEqual([1, 3, 3, 2, 1, 1]);
    expect(new Set(f.map((x) => x?.string)).size).toBe(6);
  });

  it('keeps fretted notes of a chord within one hand span', () => {
    const pos = fretChord([p('G', 3), p('D', 4), p('G', 4)], STD);
    const frets = pos.filter((x) => x && x.fret > 0).map((x) => x!.fret);
    expect(Math.max(...frets) - Math.min(...frets)).toBeLessThanOrEqual(3);
  });

  it('follows a string number on the note', () => {
    // E4 on string 2 is fret 5; on string 3 fret 9.
    expect(fretEvent({ pitches: [p('E', 4)], stringNo: 2 }, STD)).toEqual([{ string: 2, fret: 5 }]);
    expect(fretEvent({ pitches: [p('E', 4)], stringNo: 3 }, STD)).toEqual([{ string: 3, fret: 9 }]);
    // A string the note can't be played on is ignored.
    expect(fretEvent({ pitches: [p('E', 2)], stringNo: 1 }, STD)).toEqual([{ string: 6, fret: 0 }]);
    expect(fretEvent({ pitches: [] }, STD)).toEqual([]);
  });

  it('frets a bass guitar in its own tuning', () => {
    const bass = tuning('bass-standard');
    expect(fretChord([p('E', 1)], bass)).toEqual([{ string: 4, fret: 0 }]);
    expect(fretChord([p('C', 2)], bass)).toEqual([{ string: 3, fret: 3 }]);
    expect(fretChord([p('D', 1)], tuning('bass-drop-d'))).toEqual([{ string: 4, fret: 0 }]);
  });
});

describe('guitar: parts and tunings', () => {
  it('knows which instruments are fretted, and their tunings', () => {
    expect(isFretted('guitar')).toBe(true);
    expect(isFretted('bass-guitar')).toBe(true);
    expect(isFretted('violin')).toBe(false);
    expect(tuningOf({ instrument: 'guitar' }).id).toBe('standard');
    expect(tuningOf({ instrument: 'guitar', tuning: 'drop-d' }).id).toBe('drop-d');
    expect(tuningOf({ instrument: 'bass-guitar' }).id).toBe('bass-standard');
    // A guitar tuning on a bass falls back to the bass's own.
    expect(tuningOf({ instrument: 'bass-guitar', tuning: 'drop-d' }).id).toBe('bass-standard');
    expect(stringCount({ instrument: 'guitar' })).toBe(6);
    expect(stringCount({ instrument: 'bass-guitar' })).toBe(4);
    expect(stringCount({ instrument: 'violin' })).toBe(4);
    expect(instrumentFromName('Bass Guitar')?.id).toBe('bass-guitar');
    expect(instrumentFromName('Electric bass')?.id).toBe('bass-guitar');
    expect(instrumentFromName('Double bass')?.id).toBe('double-bass');
    expect(instrumentFromName('Guitar')?.id).toBe('guitar');
  });

  it('sets tablature, tuning and chord diagrams on a part', () => {
    const { score } = guitarScore();
    const id = score.parts[0].id;
    const tab = setGuitarOptions(score, id, { tab: 'with' })!;
    expect(tabMode(tab.parts[0])).toBe('with');
    expect(setGuitarOptions(tab, id, { tab: 'with' })).toBeNull();
    const only = setGuitarOptions(tab, id, { tab: 'only', tuning: 'drop-d', chordDiagrams: true })!;
    expect(only.parts[0]).toMatchObject({ tab: 'only', tuning: 'drop-d', chordDiagrams: true });
    const off = setGuitarOptions(only, id, { tab: null, tuning: null, chordDiagrams: false })!;
    expect(off.parts[0].tab).toBeUndefined();
    expect(off.parts[0].tuning).toBeUndefined();
    expect(off.parts[0].chordDiagrams).toBeUndefined();
    // No tablature for a violin; chord diagrams are fine on any staff.
    const violin = newScore({ instruments: ['violin'] });
    expect(setGuitarOptions(violin, violin.parts[0].id, { tab: 'with' })).toBeNull();
    expect(setGuitarOptions(violin, violin.parts[0].id, { chordDiagrams: true })!.parts[0].chordDiagrams).toBe(true);
  });

  it('steps string numbers up to 6 on a guitar', () => {
    const { score, ids } = guitarScore([[p('E', 3)]]);
    let s = score;
    const sel = { partId: s.parts[0].id, eventId: ids[0] };
    const seen: (number | undefined)[] = [];
    for (let i = 0; i < 7; i++) {
      s = cycleStringNo(s, sel)!.score;
      seen.push(locate(s, sel)!.event.stringNo);
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6, undefined]);
  });
});

describe('guitar: chord diagrams', () => {
  it('reads chord qualities as shapes', () => {
    expect(shapeQuality('')).toBe('');
    expect(shapeQuality('m')).toBe('m');
    expect(shapeQuality('7')).toBe('7');
    expect(shapeQuality('9')).toBe('7');
    expect(shapeQuality('m7')).toBe('m7');
    expect(shapeQuality('maj7')).toBe('maj7');
    expect(shapeQuality('sus4')).toBe('sus4');
    expect(shapeQuality('sus2')).toBe('sus2');
    expect(shapeQuality('dim')).toBe('dim');
    expect(shapeQuality('dim7')).toBe('dim7');
    expect(shapeQuality('aug')).toBe('aug');
    expect(shapeQuality('+')).toBe('aug');
    expect(shapeQuality('m7b5')).toBe('m7b5');
    expect(shapeQuality('xyz')).toBeNull();
  });

  it('uses open shapes for open chords', () => {
    expect(chordShape('C')).toEqual({ frets: [-1, 3, 2, 0, 1, 0] });
    expect(chordShape('Am')).toEqual({ frets: [-1, 0, 2, 2, 1, 0] });
    expect(chordShape('G7')).toEqual({ frets: [3, 2, 0, 0, 0, 1] });
    expect(chordShape('Dsus4')).toEqual({ frets: [-1, -1, 0, 2, 3, 3] });
    // The bass note of a slash chord doesn't change the shape.
    expect(chordShape('C/E')).toEqual(chordShape('C'));
  });

  it('moves barre shapes to the right fret', () => {
    expect(chordShape('F')).toEqual({ frets: [1, 3, 3, 2, 1, 1], barre: 1 });
    expect(chordShape('Bb')).toEqual({ frets: [-1, 1, 3, 3, 3, 1], barre: 1 });
    expect(chordShape('F#m')).toEqual({ frets: [2, 4, 4, 2, 2, 2], barre: 2 });
    expect(chordShape('Bm7')).toEqual({ frets: [-1, 2, 4, 2, 3, 2], barre: 2 });
    expect(chordShape('Ebmaj7')).toEqual({ frets: [-1, 6, 8, 7, 8, 6], barre: 6 });
    expect(chordShape('C#dim7')!.frets).toEqual([-1, 4, 5, 6, 5, 6]);
    expect(diagramStart(chordShape('Ebmaj7')!)).toBe(6);
    expect(diagramStart(chordShape('C')!)).toBe(1);
  });

  it('has a shape for every quality in every key', () => {
    const roots = ['C', 'C#', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
    const qualities = ['', 'm', '7', 'm7', 'maj7', 'sus4', 'sus2', 'dim', 'dim7', 'aug', 'm7b5'];
    for (const r of roots)
      for (const q of qualities) {
        const shape = chordShape(r + q);
        expect(shape, r + q).not.toBeNull();
        expect(shape!.frets).toHaveLength(6);
        const held = shape!.frets.filter((f) => f > 0);
        if (held.length) expect(Math.max(...held) - Math.min(...held), r + q).toBeLessThanOrEqual(4);
      }
    expect(chordShape('hello')).toBeNull();
  });

  it('frets the low string two higher in drop D', () => {
    expect(chordShape('G', tuning('drop-d'))!.frets).toEqual([5, 2, 0, 0, 0, 3]);
    expect(chordShape('D', tuning('drop-d'))!.frets).toEqual([-1, -1, 0, 2, 3, 2]);
    // G7's low G would be fret 5, out of reach of the open shape: left out.
    expect(chordShape('G7', tuning('drop-d'))!.frets).toEqual([-1, 2, 0, 0, 0, 1]);
  });
});

describe('slash notation: model', () => {
  it('sets, toggles and clears slashes over bars', () => {
    const { score } = guitarScore([[p('E', 3)], [p('G', 3)]]);
    const id = score.parts[0].id;
    const beat = setSlashes(score, [id], 0, 1, 'beat')!;
    expect(beat.parts[0].measures.slice(0, 3).map((m) => m.slash)).toEqual(['beat', 'beat', undefined]);
    expect(validate(beat)).toEqual([]);
    // The notes are kept underneath.
    expect(beat.parts[0].measures[0].events).toEqual(score.parts[0].measures[0].events);
    const rhythm = setSlashes(beat, [id], 0, 0, 'rhythm')!;
    expect(rhythm.parts[0].measures[0].slash).toBe('rhythm');
    // Again on bars that already have them: back to notes.
    const off = setSlashes(rhythm, [id], 0, 0, 'rhythm')!;
    expect(off.parts[0].measures[0].slash).toBeUndefined();
    expect(off.parts[0].measures[1].slash).toBe('beat');
    // The original is untouched.
    expect(score.parts[0].measures[0].slash).toBeUndefined();
  });
});

describe('slash notation: playback, keys', () => {
  it('plays slash bars silent and keeps their time', () => {
    const { score } = guitarScore([[p('E', 3)], [p('G', 3)], [p('A', 3)], [p('B', 3)], [p('C', 4)]]);
    const before = buildTimeline(score);
    const slashed = setSlashes(score, [score.parts[0].id], 0, 0, 'beat')!;
    const after = buildTimeline(slashed);
    expect(before.notes.length).toBe(5);
    expect(after.notes.length).toBe(1);
    expect(after.total).toBeCloseTo(before.total, 6);
  });

  it('has a Slashes group of keys and two shortcuts', () => {
    const lines = KEYPAD.find((c) => c.id === 'lines')!;
    const group = lines.groups.find((g) => g.id === 'slashes')!;
    expect(group.label).toBe('Slashes');
    expect(group.keys.map((k) => k.args)).toEqual([['beat'], ['rhythm']]);
    expect(allKeys().filter(({ key }) => key.cmd === 'slashes')).toHaveLength(2);
    const beat = COMMANDS.find((c) => c.id === 'beatSlashes')!;
    const rhythm = COMMANDS.find((c) => c.id === 'rhythmSlashes')!;
    expect(beat.keys).toEqual([{ code: 'KeyS', alt: true }]);
    expect(rhythm.keys).toEqual([{ code: 'KeyS', alt: true, shift: true }]);
  });
});

describe('guitar: MusicXML', () => {
  const chordScore = () => {
    const { score, ids } = guitarScore([[p('E', 2)], [p('C', 3), p('E', 3), p('G', 3), p('C', 4), p('E', 4)], [p('E', 4)], [p('B', 3)]]);
    return { score, ids };
  };

  it('writes strings and frets, the tuning, and a TAB clef for tablature only', () => {
    const { score } = chordScore();
    const only = setGuitarOptions(score, score.parts[0].id, { tab: 'only', tuning: 'drop-d' })!;
    const xml = toMusicXml(only);
    expect(xml).toContain('<clef><sign>TAB</sign><line>5</line></clef>');
    expect(xml).toContain('<staff-details><staff-lines>6</staff-lines><staff-tuning line="1"><tuning-step>D</tuning-step><tuning-octave>2</tuning-octave></staff-tuning>');
    expect(xml).toContain('<technical><string>6</string><fret>2</fret></technical>');
    expect(xml).toContain('<string>5</string><fret>3</fret>');
    const withTab = setGuitarOptions(score, score.parts[0].id, { tab: 'with' })!;
    const xml2 = toMusicXml(withTab);
    expect(xml2).toContain('<clef><sign>G</sign><line>2</line></clef><staff-details><staff-tuning line="1">');
    expect(xml2).not.toContain('<staff-lines>');
    // No tablature: no frets.
    expect(toMusicXml(score)).not.toContain('<fret>');
  });

  it('reads tablature, tuning and string choices back', () => {
    const { score, ids } = chordScore();
    let s = setGuitarOptions(score, score.parts[0].id, { tab: 'only', tuning: 'drop-d' })!;
    // E4 played on string 2 (fret 5): a choice of its own, kept.
    s = cycleStringNo(cycleStringNo(s, { partId: s.parts[0].id, eventId: ids[2] })!.score, { partId: s.parts[0].id, eventId: ids[2] })!.score;
    const back = fromMusicXml(toMusicXml(s)).score;
    const part = back.parts[0];
    expect(part).toMatchObject({ instrument: 'guitar', tab: 'only', tuning: 'drop-d', clef: 'treble' });
    const events = part.measures[0].events;
    expect(events[0].pitches).toEqual([p('E', 2)]);
    expect(events[0].stringNo).toBeUndefined();
    expect(events[1].stringNo).toBeUndefined();
    expect(events[2].stringNo).toBe(2);
    const withTab = fromMusicXml(toMusicXml(setGuitarOptions(score, score.parts[0].id, { tab: 'with' })!)).score;
    expect(withTab.parts[0].tab).toBe('with');
    expect(withTab.parts[0].tuning).toBeUndefined();
  });

  it('reads a guitar written as a notation staff and a TAB staff as one staff with tablature', () => {
    const note = (staff: number, voice: number) =>
      `<note><pitch><step>E</step><octave>3</octave></pitch><duration>4</duration><voice>${voice}</voice><type>whole</type><staff>${staff}</staff>` +
      (staff === 2 ? '<notations><technical><string>4</string><fret>2</fret></technical></notations>' : '') +
      '</note>';
    const xml = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves>
<clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>TAB</sign><line>5</line></clef>
<staff-details number="2"><staff-lines>6</staff-lines><staff-tuning line="1"><tuning-step>E</tuning-step><tuning-octave>2</tuning-octave></staff-tuning><staff-tuning line="2"><tuning-step>A</tuning-step><tuning-octave>2</tuning-octave></staff-tuning><staff-tuning line="3"><tuning-step>D</tuning-step><tuning-octave>3</tuning-octave></staff-tuning><staff-tuning line="4"><tuning-step>G</tuning-step><tuning-octave>3</tuning-octave></staff-tuning><staff-tuning line="5"><tuning-step>B</tuning-step><tuning-octave>3</tuning-octave></staff-tuning><staff-tuning line="6"><tuning-step>E</tuning-step><tuning-octave>4</tuning-octave></staff-tuning></staff-details>
<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose></attributes>
${note(1, 1)}<backup><duration>4</duration></backup>${note(2, 5)}</measure></part></score-partwise>`;
    const score = fromMusicXml(xml).score;
    expect(score.parts).toHaveLength(1);
    expect(score.parts[0]).toMatchObject({ instrument: 'guitar', tab: 'with', clef: 'treble' });
    expect(score.parts[0].group).toBeUndefined();
    expect(score.parts[0].measures[0].events[0].pitches).toEqual([p('E', 2)]);
  });

  it('writes and reads slash bars', () => {
    const { score } = guitarScore([[p('E', 3)]]);
    let s = setSlashes(score, [score.parts[0].id], 1, 2, 'beat')!;
    s = setSlashes(s, [s.parts[0].id], 3, 3, 'rhythm')!;
    const xml = toMusicXml(s);
    expect(xml).toContain('<measure-style><slash type="start" use-stems="no"/></measure-style>');
    expect(xml).toContain('<measure-style><slash type="stop"/></measure-style><measure-style><slash type="start" use-stems="yes"/></measure-style>');
    const back = fromMusicXml(xml).score;
    expect(back.parts[0].measures.map((m) => m.slash)).toEqual([undefined, 'beat', 'beat', 'rhythm']);
  });

  it('loads old scores without any of it', () => {
    const { score } = guitarScore([[p('E', 3)]]);
    const old = JSON.parse(JSON.stringify(score)) as Score;
    expect(tabMode(old.parts[0])).toBeNull();
    expect(old.parts[0].measures.every((m) => m.slash === undefined)).toBe(true);
    expect(validate(old)).toEqual([]);
  });
});
