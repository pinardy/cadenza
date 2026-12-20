import { describe, expect, it } from 'vitest';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { enterNote, type EditResult } from '../src/model/edit';
import { copyRange, pasteClip, wholeRange, type Range } from '../src/model/range';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { textAt, textStep, textTarget } from '../src/model/text';
import {
  checkPartWriting,
  cleanFigures,
  DEFAULT_CHECKS,
  figureText,
  noteName,
  noteNamesAsLyrics,
  parseFigures,
  parseRoman,
  respellForKey,
  respellPitch,
  respellSelected,
  romanText,
  setTheoryText,
  soundingAt,
  spellForKey,
  suggestRoman,
  tonicOf,
} from '../src/model/theory';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';
import { addOssia } from '../src/model/staves';
import { COMMANDS } from '../src/ui/keymap';
import { KEYPAD } from '../src/ui/keypadLayout';

const Q = { base: 'q', dots: 0 } as const;
const p = (name: string): Pitch => {
  const m = /^([A-G])(#|b|##|bb)?(\d)$/.exec(name)!;
  const alter = { '#': 1, b: -1, '##': 2, bb: -2 }[m[2] ?? ''] ?? 0;
  return { step: m[1] as Pitch['step'], alter, octave: Number(m[3]) };
};

/** Write chords (or single notes, as arrays of one) as quarter notes into staff `partIdx` from the start. */
function write(score: Score, partIdx: number, chords: string[][], value: { base: 'q' | 'h' | '8'; dots: 0 } = Q): { score: Score; ids: string[] } {
  let sel: Selection = firstSelection(score, partIdx)!;
  for (const c of chords) {
    const r = enterNote(score, sel, c.map(p), value)!;
    score = r.score;
    sel = r.selection!;
  }
  const ids = score.parts[partIdx].measures.flatMap((m) => m.events).filter((e) => e.pitches.length).map((e) => e.id);
  return { score, ids };
}

const at = (score: Score, eventId: string, partIdx = 0): Selection => ({ partId: score.parts[partIdx].id, eventId });
const ev = (score: Score, eventId: string, partIdx = 0): NoteEvent => locate(score, at(score, eventId, partIdx))!.event;
const ok = (r: EditResult | null): Score => {
  expect(r).not.toBeNull();
  expect(validate(r!.score)).toEqual([]);
  return r!.score;
};
const soundingAtAll = (score: Score) => soundingAt(score, 0, 0);
const names = (ps: Pitch[]) => ps.map((x) => `${noteName(x)}${x.octave}`);

// --- 1. Figured bass -------------------------------------------------------------------------------

describe('figured bass', () => {
  it('reads stacks, accidentals, slashes and suspensions', () => {
    expect(parseFigures('6/4')).toEqual([[{ number: '6' }, { number: '4' }]]);
    expect(parseFigures('#6')).toEqual([[{ prefix: 'sharp', number: '6' }]]);
    expect(parseFigures('6\\')).toEqual([[{ number: '6', suffix: 'back-slash' }]]);
    expect(parseFigures('4+')).toEqual([[{ number: '4', suffix: 'plus' }]]);
    expect(parseFigures('#')).toEqual([[{ prefix: 'sharp' }]]);
    expect(parseFigures('7/b')).toEqual([[{ number: '7' }, { prefix: 'flat' }]]);
    expect(parseFigures('4-3')).toEqual([[{ number: '4' }], [{ number: '3' }]]);
    expect(parseFigures('6/4-5/3').map((c) => c.map(figureText))).toEqual([
      ['6', '4'],
      ['5', '3'],
    ]);
    expect(parseFigures('n6/4').map((c) => c.map(figureText))).toEqual([['♮6', '4']]);
    expect(cleanFigures(' 6 / 4 ')).toBe('6/4');
    expect(cleanFigures('6,5')).toBe('6/5');
    expect(cleanFigures('--4--3-')).toBe('4-3');
    expect(parseFigures('')).toEqual([]);
  });

  it('is typed under a bass note through the text box, one undo step, and moves on note by note', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const { score, ids } = write(newScore({ instruments: ['cello'] }), 0, [['C3'], ['E3'], ['F3']]);
    store.set({ score, selection: at(score, ids[0]), past: [], future: [], textEntry: null, range: null, rangeEnds: null });
    commands.startText('figured');
    expect(store.get().textEntry?.kind).toBe('figured');
    commands.setTextDraft('6/4');
    commands.commitText(1);
    expect(ev(store.get().score, ids[0]).figuredBass).toBe('6/4');
    expect(store.get().selection?.eventId).toBe(ids[1]);
    commands.setTextDraft('#6');
    commands.commitText(0);
    expect(ev(store.get().score, ids[1]).figuredBass).toBe('#6');
    expect(store.get().past).toHaveLength(2);
    expect(textAt(store.get().score, at(score, ids[1]), 'figured')).toBe('#6');
    // Notes only: a rest gets no figures.
    const rest = store.get().score.parts[0].measures[0].events[3];
    expect(setTheoryText(store.get().score, at(score, rest.id), 'figured', '6')).toBeNull();
    expect(textStep(store.get().score, at(score, ids[2]), 'figured', 1)).toBeNull();
    // Empty text removes it.
    const cleared = ok(setTheoryText(store.get().score, at(score, ids[0]), 'figured', ''));
    expect(ev(cleared, ids[0]).figuredBass).toBeUndefined();
  });

  it('survives copy and paste, and a round trip through MusicXML (several stacks over one note too)', () => {
    let { score, ids } = write(newScore({ instruments: ['cello'] }), 0, [['C3'], ['G2'], ['G2']]);
    score = ok(setTheoryText(score, at(score, ids[0]), 'figured', '#6'));
    score = ok(setTheoryText(score, at(score, ids[1]), 'figured', '6/4-5/3'));
    score = ok(setTheoryText(score, at(score, ids[2]), 'figured', '7/6\\'));
    const xml = toMusicXml(score);
    expect(xml).toContain('<figured-bass><figure><prefix>sharp</prefix><figure-number>6</figure-number></figure></figured-bass>');
    expect(xml).toContain('<suffix>back-slash</suffix>');
    expect((xml.match(/<figured-bass>/g) ?? []).length).toBe(4);
    const back = fromMusicXml(xml).score;
    const figs = back.parts[0].measures[0].events.map((e) => e.figuredBass ?? null);
    expect(figs.slice(0, 3)).toEqual(['#6', '6/4-5/3', '7/6\\']);

    const r: Range = { fromBar: 0, fromTick: 0, toBar: 0, toTick: 10080 * 2, partIds: [score.parts[0].id] };
    const pasted = pasteClip(score, copyRange(score, r), [score.parts[0].id], { bar: 1, tick: 0 })!;
    expect(pasted.score.parts[0].measures[1].events.map((e) => e.figuredBass ?? null).slice(0, 2)).toEqual(['#6', '6/4-5/3']);
  });
});

// --- 2. Roman numerals ---------------------------------------------------------------------------

describe('Roman numerals', () => {
  it('reads numerals with qualities, inversions and secondary functions', () => {
    expect(parseRoman('V7/V')).toMatchObject({ numeral: 'V', figures: ['7'], of: { numeral: 'V', figures: [] } });
    expect(parseRoman('viio7')).toMatchObject({ numeral: 'vii', quality: '°', figures: ['7'] });
    expect(parseRoman('viiø7')).toMatchObject({ quality: 'ø' });
    expect(parseRoman('ii6')).toMatchObject({ numeral: 'ii', figures: ['6'] });
    expect(parseRoman('V65')).toMatchObject({ figures: ['6', '5'] });
    expect(parseRoman('Cad64')).toMatchObject({ numeral: 'Cad', figures: ['6', '4'] });
    expect(parseRoman('N6')).toMatchObject({ numeral: 'N', figures: ['6'] });
    expect(parseRoman('Ger+6')).toMatchObject({ numeral: 'Ger', quality: '+', figures: ['6'] });
    expect(parseRoman('bVI')).toMatchObject({ accidental: '♭', numeral: 'VI' });
    expect(parseRoman('III+')).toMatchObject({ numeral: 'III', quality: '+' });
    expect(romanText(parseRoman('viio65/V')!)).toBe('vii°65/V');
    expect(parseRoman('VIIII')).toBeNull();
    expect(parseRoman('hello')).toBeNull();
    expect(parseRoman('V/x')).toBeNull();
  });

  it('suggests a numeral for the chord, in the key', () => {
    const s = (notes: string, fifths = 0) => suggestRoman(notes.split(' ').map(p), fifths);
    expect(s('C4 E4 G4')).toBe('I');
    expect(s('G3 B3 D4 F4')).toBe('V7');
    expect(s('B3 D4 F4 G4')).toBe('V65');
    expect(s('D3 F3 G3 B3')).toBe('V43');
    expect(s('F3 G3 B3 D4')).toBe('V42');
    expect(s('A3 C4 F4')).toBe('IV6');
    expect(s('G3 C4 E4')).toBe('I64');
    expect(s('D3 F#3 A3 C4')).toBe('V7/V');
    expect(s('F#3 A3 C4 Eb4')).toBe('vii°7/V');
    expect(s('D3 F3 A3')).toBe('ii');
    expect(s('B3 D4 F4')).toBe('vii°');
    expect(s('Ab3 C4 Eb4 F#4')).toBe('Ger+6');
    expect(s('Ab3 C4 F#4')).toBe('It+6');
    expect(s('Ab3 C4 D4 F#4')).toBe('Fr+6');
    expect(s('F3 Ab3 Db4')).toBe('N6');
    // A minor (no key signature): the dominant has its raised leading note.
    expect(s('E3 G#3 B3')).toBe('V');
    // G major.
    expect(s('D4 F#4 A4 C5', 1)).toBe('V7');
    expect(s('C4 D4')).toBeNull();
    expect(s('C4')).toBeNull();
    expect(tonicOf(-3, false)).toEqual({ step: 'E', alter: -1 });
    expect(tonicOf(-3, true)).toEqual({ step: 'C', alter: 0 });
  });

  it('Suggest fills the box from the notes sounding on every staff, and a typed numeral round-trips through MusicXML', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    let score = newScore({ instruments: ['soprano', 'bass-voice'] });
    const top = write(score, 0, [['E4', 'G4'], ['F4', 'B4']]);
    const low = write(top.score, 1, [['C3'], ['G2']]);
    score = low.score;
    store.set({ score, selection: at(score, low.ids[1], 1), past: [], future: [], textEntry: null, range: null, rangeEnds: null, view: 'all' });
    commands.startText('roman');
    commands.suggestNumeral();
    expect(store.get().textEntry?.draft).toBe('V7');
    commands.commitText(0);
    expect(ev(store.get().score, low.ids[1], 1).roman).toBe('V7');
    // Without the box open, Suggest writes the numeral.
    commands.select(at(score, low.ids[0], 1));
    commands.suggestNumeral();
    expect(ev(store.get().score, low.ids[0], 1).roman).toBe('I');
    // Roman numerals may stand on rests (a moment).
    const rest = store.get().score.parts[1].measures[0].events[2];
    expect(textTarget(store.get().score, at(score, rest.id, 1), 'roman')).toEqual(at(score, rest.id, 1));

    const typed = ok(setTheoryText(store.get().score, at(score, low.ids[1], 1), 'roman', 'V65/V'));
    const xml = toMusicXml(typed);
    expect(xml).toContain('<numeral-root text="V65/V">5</numeral-root>');
    const back = fromMusicXml(xml).score;
    const lowBack = back.parts[1].measures[0].events;
    expect(lowBack[0].roman).toBe('I');
    expect(lowBack[1].roman).toBe('V65/V');
    // Not read as a chord symbol.
    expect(lowBack.some((e) => e.chordSymbol)).toBe(false);
  });

  it('reads a numeral harmony from another app without text', () => {
    const xml = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
<harmony><numeral><numeral-root>5</numeral-root></numeral><kind>dominant</kind></harmony>
<note><pitch><step>G</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;
    expect(fromMusicXml(xml).score.parts[0].measures[0].events[0].roman).toBe('V7');
  });
});

// --- 3. Note names -------------------------------------------------------------------------------

describe('note names', () => {
  it('names notes with their accidentals and adds them as lyrics in the first free verse', () => {
    let { score, ids } = write(newScore(), 0, [['F#4'], ['Bb4'], ['C5', 'E5']]);
    expect(noteName(p('F#4'))).toBe('F♯');
    expect(noteName(p('Bbb4'))).toBe('B𝄫');
    const r = wholeRange(score);
    let res = noteNamesAsLyrics(score, r)!;
    expect(res.verse).toBe(1);
    expect(ids.map((id) => ev(res.score, id).lyric?.text)).toEqual(['F♯', 'B♭', 'E']);
    // Running it again changes nothing; real lyrics push the names to the next verse.
    expect(noteNamesAsLyrics(res.score, r)).toBeNull();
    score = ev(score, ids[0]) && score;
    const sung = structuredClone(score);
    sung.parts[0].measures[0].events[0].lyric = { text: 'Hel', hyphen: true };
    res = noteNamesAsLyrics(sung, r)!;
    expect(res.verse).toBe(2);
    expect(ev(res.score, ids[0]).lyric2?.text).toBe('F♯');
  });

  it('skips tied notes, and uses written pitch for a transposing instrument (command)', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const { score, ids } = write(newScore({ instruments: ['clarinet'] }), 0, [['Bb3'], ['C4']]);
    const tied = structuredClone(score);
    tied.parts[0].measures[0].events[1].pitches = [p('Bb3')];
    tied.parts[0].measures[0].events[0].tie = true;
    store.set({ score: tied, selection: at(tied, ids[0]), past: [], future: [], range: null, rangeEnds: null, concertPitch: false, textEntry: null });
    commands.noteNamesAsLyrics();
    const evs = store.get().score.parts[0].measures[0].events;
    // A clarinet in B♭ reads a tone higher: concert B♭ is written C.
    expect(evs[0].lyric?.text).toBe('C');
    expect(evs[1].lyric).toBeUndefined();
    expect(store.get().past).toHaveLength(1);
  });

  it('is a view setting kept in the editor state', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    commands.setNoteNames('inside');
    expect(store.get().noteNames).toBe('inside');
    commands.setNoteNames('off');
    expect(store.get().noteNames).toBe('off');
  });
});

// --- 4. Part-writing checker ---------------------------------------------------------------------

describe('part-writing checker', () => {
  const twoStaves = (upper: string[], lower: string[], instruments = ['soprano', 'bass-voice']) => {
    const a = write(newScore({ instruments }), 0, upper.map((n) => [n]));
    const b = write(a.score, 1, lower.map((n) => [n]));
    return { score: b.score, up: a.ids, low: b.ids };
  };

  it('finds consecutive fifths and octaves between staves, with the four notes involved', () => {
    const { score, up, low } = twoStaves(['C5', 'D5', 'A4', 'B4'], ['F3', 'G3', 'A3', 'B3']);
    const issues = checkPartWriting(score, DEFAULT_CHECKS);
    expect(issues.map((i) => i.kind)).toEqual(['fifths', 'octaves']);
    expect(issues[0].notes.map((n) => n.eventId)).toEqual([up[0], low[0], up[1], low[1]]);
    expect(issues[0].measureIdx).toBe(0);
    expect(issues[0].tick).toBe(10080);
    expect(issues[0].text).toBe('Consecutive fifths between Soprano and Bass, bar 1, beat 2');
    expect(issues[1].text).toContain('Consecutive octaves');
  });

  it('leaves oblique and repeated notes alone, and can skip what is turned off', () => {
    const { score } = twoStaves(['C5', 'C5', 'D5'], ['F3', 'F3', 'F3']);
    expect(checkPartWriting(score, DEFAULT_CHECKS)).toEqual([]);
    const par = twoStaves(['C5', 'D5'], ['F3', 'G3']).score;
    expect(checkPartWriting(par, { ...DEFAULT_CHECKS, fifths: false })).toEqual([]);
  });

  it('catches fifths between the notes of chords on one staff, and stays inside a passage', () => {
    const { score } = write(newScore({ instruments: ['piano'] }), 0, [['C4', 'G4'], ['D4', 'A4'], ['C4', 'E4'], ['D4', 'F4']]);
    const issues = checkPartWriting(score, { fifths: true, octaves: true, hidden: false, ranges: false });
    expect(issues).toHaveLength(1);
    expect(issues[0].text).toContain('Piano (upper staff), lowest note');
    const later: Range = { fromBar: 0, fromTick: 10080 * 2, toBar: 0, toTick: 10080 * 4, partIds: [score.parts[0].id] };
    expect(checkPartWriting(score, DEFAULT_CHECKS, later)).toEqual([]);
  });

  it('finds hidden fifths between the outer voices only when asked', () => {
    const { score } = twoStaves(['D5', 'G5'], ['B2', 'C3']);
    expect(checkPartWriting(score, DEFAULT_CHECKS)).toEqual([]);
    const issues = checkPartWriting(score, { ...DEFAULT_CHECKS, hidden: true });
    expect(issues.map((i) => i.kind)).toEqual(['hidden-fifths']);
    // A step in the upper voice is allowed.
    const stepped = twoStaves(['F5', 'G5'], ['B2', 'C3']).score;
    expect(checkPartWriting(stepped, { ...DEFAULT_CHECKS, hidden: true })).toEqual([]);
  });

  it('leaves out percussion staves, cue notes and ossias (and Suggest does too)', () => {
    // Parallel fifths against a drum staff, against a cue, and on an ossia copy are not faults.
    const drums = twoStaves(['C5', 'D5'], ['F3', 'G3'], ['soprano', 'drum-kit']).score;
    expect(checkPartWriting(drums, DEFAULT_CHECKS)).toEqual([]);
    const cued = twoStaves(['C5', 'D5'], ['F3', 'G3']).score;
    for (const e of cued.parts[1].measures[0].events) e.cue = true;
    expect(checkPartWriting(cued, DEFAULT_CHECKS)).toEqual([]);
    expect(suggestRoman(soundingAtAll(cued), 0)).toBeNull();
    const plain = write(newScore({ instruments: ['violin'] }), 0, [['C5'], ['D5']]).score;
    const withOssia = addOssia(plain, plain.parts[0].id, 0, 0, true)!.score;
    expect(withOssia.parts).toHaveLength(2);
    // The ossia copies the violin's notes: octaves between them would be reported if it were read.
    expect(checkPartWriting(withOssia, DEFAULT_CHECKS)).toEqual([]);
    // No note names as lyrics on a drum staff.
    expect(noteNamesAsLyrics(drums, { ...wholeRange(drums), partIds: [drums.parts[1].id] })).toBeNull();
  });

  it('flags notes outside the instrument range', () => {
    const { score, ids } = write(newScore({ instruments: ['violin'] }), 0, [['C3'], ['G3'], ['C8']]);
    const issues = checkPartWriting(score, DEFAULT_CHECKS);
    expect(issues.map((i) => [i.kind, i.notes[0].eventId])).toEqual([
      ['range', ids[0]],
      ['range', ids[2]],
    ]);
    expect(issues[0].text).toBe('Too low for Violin: C3 (usual bottom G3), bar 1, beat 1');
  });

  it('runs from the editor, goes to an issue and clears', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const { score, low } = twoStaves(['C5', 'D5'], ['F3', 'G3']);
    store.set({ score, selection: at(score, low[0], 1), past: [], future: [], range: null, rangeEnds: null, view: 'all', check: null });
    commands.runCheck();
    expect(store.get().check?.issues).toHaveLength(1);
    expect(store.get().check?.scope).toBe('score');
    commands.goToIssue(0);
    expect(store.get().selection?.eventId).toBe(low[1]);
    expect(store.get().check?.focus).toBe(0);
    commands.toggleCheckHighlights();
    expect(store.get().check?.hidden).toBe(true);
    commands.runCheck({ ...DEFAULT_CHECKS, fifths: false }, true);
    expect(store.get().check?.issues).toEqual([]);
    commands.clearCheck();
    expect(store.get().check).toBeNull();
  });
});

// --- 5. Respelling -------------------------------------------------------------------------------

describe('respelling', () => {
  it('flips a note to its other spelling and back', () => {
    const flip = (n: string) => names([respellPitch(p(n))])[0];
    expect(flip('C#4')).toBe('D♭4');
    expect(flip('Db4')).toBe('C♯4');
    expect(flip('E4')).toBe('F♭4');
    expect(flip('Fb4')).toBe('E4');
    expect(flip('F4')).toBe('E♯4');
    expect(flip('B3')).toBe('C♭4');
    expect(flip('Cb4')).toBe('B3');
    expect(flip('D4')).toBe('E𝄫4');
    expect(flip('Ebb4')).toBe('D4');
    expect(flip('G#4')).toBe('A♭4');
  });

  it('spells for the key: the key signature first, then the usual chromatic notes', () => {
    const k = (n: string, fifths: number) => names([spellForKey(p(n), fifths)])[0];
    expect(['Db4', 'D#4', 'Gb4', 'Ab4', 'A#4'].map((n) => k(n, 0))).toEqual(['C♯4', 'E♭4', 'F♯4', 'G♯4', 'B♭4']);
    expect(k('A#4', -1)).toBe('B♭4');
    expect(k('Gb4', 2)).toBe('F♯4');
    expect(k('E#4', 2)).toBe('F4');
    expect(k('Fb4', 0)).toBe('E4');
    expect(k('B#3', 0)).toBe('C4');
  });

  it('respells the selected chord along its ties, and a passage for its key, as one undo step each', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const base = write(newScore(), 0, [['C#4', 'E4'], ['C#4'], ['A#4']]);
    const tied = structuredClone(base.score);
    tied.parts[0].measures[0].events[0].tie = true;
    const r = respellSelected(tied, at(tied, base.ids[0]))!;
    expect(names(ev(r.score, base.ids[0]).pitches)).toEqual(['D♭4', 'F♭4']);
    expect(names(ev(r.score, base.ids[1]).pitches)).toEqual(['D♭4']);
    expect(validate(r.score)).toEqual([]);

    const passage = wholeRange(tied);
    const keyed = respellForKey(r.score, passage)!;
    expect(names(ev(keyed, base.ids[0]).pitches)).toEqual(['C♯4', 'E4']);
    expect(names(ev(keyed, base.ids[2]).pitches)).toEqual(['B♭4']);
    expect(respellForKey(keyed, passage)).toBeNull();

    store.set({ score: tied, selection: at(tied, base.ids[2]), past: [], future: [], range: null, rangeEnds: null, textEntry: null });
    commands.respell();
    expect(names(ev(store.get().score, base.ids[2]).pitches)).toEqual(['B♭4']);
    commands.respellToKey();
    expect(store.get().notice?.text).toBe('The notes are already spelled for the key.');
    commands.selectAll();
    commands.respell();
    expect(names(ev(store.get().score, base.ids[0]).pitches)).toEqual(['D♭4', 'F♭4']);
    expect(store.get().range).not.toBeNull();
    commands.respellToKey();
    expect(names(ev(store.get().score, base.ids[0]).pitches)).toEqual(['C♯4', 'E4']);
    expect(store.get().past).toHaveLength(3);
  });
});

// --- 6. Keys and shortcuts -----------------------------------------------------------------------

describe('theory keys and shortcuts', () => {
  it('has a Theory group in the Text category with figured bass and numeral keys', () => {
    const text = KEYPAD.find((c) => c.id === 'text')!;
    const group = text.groups.find((g) => g.id === 'theory')!;
    // Shared with fingering and the rehearsal mark, so fingering fits in Text on a phone.
    expect(group.label).toBe('Fingering, rehearsal, theory');
    expect(group.keys.map((k) => k.hint)).toEqual(['fingering', 'rehearsalMark', 'figuredBass', 'romanNumeral']);
  });

  it('binds Ctrl+Alt+B, Ctrl+Alt+R, Alt+Enter (and keypad Enter) and Shift+Alt+Enter', () => {
    const keys = Object.fromEntries(COMMANDS.map((c) => [c.id, c.keys]));
    expect(keys.figuredBass).toEqual([{ code: 'KeyB', ctrl: true, alt: true }]);
    expect(keys.romanNumeral).toEqual([{ code: 'KeyR', ctrl: true, alt: true }]);
    expect(keys.respell).toEqual([{ key: 'Enter', alt: true }, { code: 'NumpadEnter' }]);
    expect(keys.respellForKey).toEqual([{ key: 'Enter', alt: true, shift: true }]);
  });
});
