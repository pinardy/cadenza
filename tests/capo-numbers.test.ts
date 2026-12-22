import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { parseNative } from '../src/io/files';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { partScore } from '../src/io/exportParts';
import { capoChoice, capoParts, capoShape, chordFromNumber, chordLook, chordsOf, easiestCapo, lookText, notesUnderCapo, shapeKey, tidyChordView, type ChordView } from '../src/model/chordView';
import { enterNote } from '../src/model/edit';
import { toggleTech } from '../src/model/guitarTech';
import { SCORE_LAYOUT, setLayoutBreak, setLayoutChords, setSystemGap, viewLayout } from '../src/model/layouts';
import { checkSharing, firstSelection, newScore } from '../src/model/score';
import { setChordSymbol } from '../src/model/text';
import { INTERVALS, transposeScore } from '../src/model/transpose';
import type { Score } from '../src/model/types';
import { engrave, type EngraveOptions } from '../src/render/engrave';
import * as cmd from '../src/state/commands';
import { store } from '../src/state/store';

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  // jsdom has no canvas: VexFlow then measures text as best it can.
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

/** One chord symbol on the first beat of each bar of a part. */
function song(chords: string[], instruments = ['guitar'], key = 0, partIdx = 0): Score {
  let score = newScore({ instruments, bars: chords.length });
  score = { ...score, bars: score.bars.map((b, i) => (i ? b : { ...b, key })) };
  const part = score.parts[partIdx];
  chords.forEach((c, m) => {
    score = setChordSymbol(score, { partId: part.id, eventId: part.measures[m].events[0].id }, c)?.score ?? score;
  });
  return score;
}

const show = (text: string, view: ChordView, key = 0) => lookText(chordLook(text, view, key, view.capo ?? 0));

describe('capo shapes', () => {
  it('moves chords down by the frets, spelled for the key of the shapes', () => {
    expect(['Bb', 'Eb', 'F7', 'Gm7'].map((c) => capoShape(c, -2, 3))).toEqual(['G', 'C', 'D7', 'Em7']);
    // F major with a capo on 1 is E major: sharps, not flats.
    expect(['F', 'Bb', 'C', 'Dm', 'Gm', 'Am'].map((c) => capoShape(c, -1, 1))).toEqual(['E', 'A', 'B', 'C#m', 'F#m', 'G#m']);
    // B major on 1 is B flat major.
    expect(['B', 'E', 'F#', 'G#m'].map((c) => capoShape(c, 5, 1))).toEqual(['Bb', 'Eb', 'F', 'Gm']);
    expect(shapeKey(1, 1)).toBe(6);
    expect(['G', 'C', 'Em'].map((c) => capoShape(c, 1, 1))).toEqual(['F#', 'B', 'D#m']);
  });

  it('moves the bass of a slash chord too, and leaves other text alone', () => {
    expect(capoShape('Bb/D', -2, 3)).toBe('G/B');
    expect(capoShape('C/E', 0, 2)).toBe('Bb/D');
    for (const text of ['N.C.', 'riff', 'Capo tacet']) {
      expect(capoShape(text, 0, 3)).toBeNull();
      expect(show(text, { capo: 3, both: true })).toBe(text);
      expect(show(text, { as: 'numbers' })).toBe(text);
    }
  });

  it('never gives a double accidental or a white key under another name', () => {
    for (let key = -7; key <= 7; key++)
      for (let capo = 1; capo <= 11; capo++)
        for (const root of ['C', 'C#', 'Db', 'D', 'D#', 'Eb', 'E', 'F', 'F#', 'Gb', 'G', 'G#', 'Ab', 'A', 'A#', 'Bb', 'B', 'Cb']) {
          const shape = capoShape(root, key, capo) as string;
          expect(shape).toMatch(/^[A-G][#b]?$/);
          if (shapeKey(key, capo) >= -4 && shapeKey(key, capo) <= 5) expect(['E#', 'B#', 'Cb', 'Fb']).not.toContain(shape);
        }
  });

  it('shows the shape alone, or after the sounding chord', () => {
    expect(show('Bb', { capo: 3 }, -2)).toBe('G');
    expect(show('Bbm7b5/Ab', { capo: 3, both: true }, -2)).toBe('B♭m7♭5/A♭ (Gm7♭5/F)');
  });
});

describe('numbers and Roman numerals', () => {
  const numbers = (chords: string[], key: number, minor?: true) => chords.map((c) => show(c, { as: 'numbers', ...(minor ? { minor } : {}) }, key));
  const roman = (chords: string[], key: number, minor?: true) => chords.map((c) => show(c, { as: 'roman', ...(minor ? { minor } : {}) }, key));

  it('counts from the key', () => {
    expect(numbers(['G', 'C', 'D7', 'Em', 'Am7', 'D/F#', 'F'], 1)).toEqual(['1', '4', '5⁷', '6m', '2m7', '5/7', '♭7']);
    expect(numbers(['Bb', 'Eb', 'F7sus4', 'Ab', 'Edim7'], -2)).toEqual(['1', '4', '5⁷sus4', '♭7', '♯4°7']);
    expect(numbers(['C6/9', 'Cmaj7', 'Bm7b5'], 0)).toEqual(['1⁶/9', '1maj7', '7m7♭5']);
  });

  it('counts minor keys from the relative major, or from their own home note', () => {
    expect(numbers(['Am', 'Dm', 'E7', 'F', 'G', 'C'], 0)).toEqual(['6m', '2m', '3⁷', '4', '5', '1']);
    expect(numbers(['Am', 'Dm', 'E7', 'F', 'G', 'C'], 0, true)).toEqual(['1m', '4m', '5⁷', '♭6', '♭7', '♭3']);
    expect(roman(['Am', 'Dm', 'E7', 'F', 'G', 'C', 'G#dim7', 'Bm7b5'], 0, true)).toEqual(['i', 'iv', 'V7', 'VI', 'VII', 'III', 'vii°7', 'iiø7']);
  });

  it('writes Roman numerals large for major and small for minor', () => {
    expect(roman(['C', 'Am', 'G7', 'Fmaj7', 'Dm7', 'Bdim', 'Bb', 'Caug', 'G/B'], 0)).toEqual(['I', 'vi', 'V7', 'IVmaj7', 'ii7', 'vii°', '♭VII', 'Iaug', 'V/7']);
    expect(roman(['Cm(maj7)', 'Cma7', 'Cmadd9'], 0)).toEqual(['i(maj7)', 'Ima7', 'iadd9']);
  });

  it('gives roots spelled out of the way their usual number', () => {
    // B for C flat in A flat major; the bass follows.
    expect(numbers(['B', 'Cb'], -4)).toEqual(['♭3', '♭3']);
    expect(numbers(['B/D#'], -4)).toEqual(['♭3/5']);
    expect(numbers(['C#dim', 'Db', 'F#m7b5', 'Gb'], 0)).toEqual(['♯1°', '♭2', '♯4m7♭5', '♭5']);
  });

  it('reads a typed number back as the chord', () => {
    const typed = (t: string, key = -2, minor?: true) => chordFromNumber(t, key, { as: 'numbers', ...(minor ? { minor } : {}) });
    expect(['1', '6m7', 'b7', '5/7', '57', '4maj7', 'V7', 'ii', 'viio7', 'viiø7'].map((t) => typed(t))).toEqual(['Bb', 'Gm7', 'Ab', 'F/A', 'F7', 'Ebmaj7', 'F7', 'Cm', 'Ao7', 'Am7b5']);
    expect(typed('1m', 0, true)).toBe('Am');
    expect(['8', 'N.C.', '6/9', '', 'riff'].map((t) => typed(t))).toEqual([null, null, null, null, null]);
    // Every number shown reads back as the same chord.
    for (let key = -6; key <= 6; key++)
      for (const n of ['1', '2m7', '3m', '4', '5', '6m', 'b7', 'b3', '#4dim', '5/7'])
        expect(show(typed(n, key) as string, { as: 'numbers' }, key)).toBe(show(chordFromNumber(n, 0, {}) as string, { as: 'numbers' }, 0));
  });
});

describe('the easiest fret', () => {
  it('finds open shapes', () => {
    const score = song(['Bb', 'Eb', 'F', 'Gm'], ['guitar'], -2);
    const easiest = easiestCapo(chordsOf(score, score.parts));
    expect(easiest).toMatchObject({ capo: 3, shapes: ['G', 'C', 'D', 'Em'] });
  });

  it('suggests no capo when the chords are open already, and nothing without chords', () => {
    const score = song(['G', 'C', 'D', 'Em'], ['guitar'], 1);
    expect(easiestCapo(chordsOf(score, score.parts))?.capo).toBe(0);
    expect(easiestCapo([])).toBeNull();
    expect(capoChoice(chordsOf(score, score.parts), 2).shapes).toEqual(['F', 'Bb', 'C', 'Dm']);
  });
});

describe('settings', () => {
  it('keeps only usable values', () => {
    expect(tidyChordView({ capo: 0 })).toBeNull();
    expect(tidyChordView({ capo: 99, both: true, minor: true })).toBeNull();
    expect(tidyChordView({ capo: 3, both: true, as: 'numbers', minor: true })).toEqual({ capo: 3, both: true, as: 'numbers', minor: true });
  });

  it('belong to one view, survive other layout edits and a save, and copy no bars', () => {
    checkSharing(true);
    try {
      const src = song(['C', 'F']);
      const id = src.parts[0].id;
      const one = setLayoutChords(src, id, { capo: 5 }) as Score;
      expect(src.layouts).toBeUndefined();
      expect(one.parts).toBe(src.parts);
      expect(viewLayout(one, id).chords).toEqual({ capo: 5 });
      expect(viewLayout(one, SCORE_LAYOUT).chords).toBeUndefined();
      expect(setLayoutChords(one, id, { capo: 5 })).toBeNull();
      const moved = setSystemGap(setLayoutBreak(one, id, 0, 'system') as Score, id, 1, 20) as Score;
      expect(viewLayout(moved, id).chords).toEqual({ capo: 5 });
      expect(viewLayout(parseNative(JSON.stringify(moved)), id).chords).toEqual({ capo: 5 });
      expect(setLayoutChords(one, id, null)?.layouts).toBeUndefined();
    } finally {
      checkSharing(false);
    }
  });

  it('puts the capo on guitars with chords, else on the lead sheet too', () => {
    const names = (s: Score) => capoParts(s, s.parts.map((p) => p.id), false).map((p) => p.instrument);
    expect(names(song(['C'], ['soprano', 'guitar'], 0, 1))).toEqual(['guitar']);
    expect(names(song(['C'], ['soprano', 'guitar'], 0, 0))).toEqual(['soprano', 'guitar']);
    expect(names(song(['C'], ['flute']))).toEqual(['flute']);
    // A saxophone's chords are for the saxophone, and a bass takes no capo.
    expect(names(song(['C'], ['alto-sax']))).toEqual([]);
    expect(names(song(['C'], ['bass-guitar']))).toEqual([]);
  });

  it('leaves the stored chords, playback and transposing alone', () => {
    const plain = song(['Bb', 'F7'], ['guitar'], -2);
    const capo = setLayoutChords(plain, SCORE_LAYOUT, { capo: 3 }) as Score;
    expect(capo.parts[0].measures[0].events[0].chordSymbol).toBe('Bb');
    expect(buildTimeline(capo)).toEqual(buildTimeline(plain));
    const up = transposeScore(capo, null, INTERVALS[1], true) as Score;
    expect(up.parts[0].measures[0].events[0].chordSymbol).toBe('C');
    expect(up.layouts).toEqual(capo.layouts);
  });
});

// --- Drawing -------------------------------------------------------------------------------------------

const OPTS = { width: 900, zoom: 1 };
const optsFor = (score: Score, chords?: ChordView, more: Partial<EngraveOptions> = {}): EngraveOptions => ({
  ...OPTS,
  visible: score.parts.map((p) => p.id),
  layout: chords ? { chords } : {},
  ...more,
});
/** A drawing's words, run together (chord signs in the music font are left out). */
const words = (el: HTMLElement) => Array.from(el.querySelectorAll('text')).map((t) => t.textContent).join(' ');
const fresh = (score: Score, chords?: ChordView, more?: Partial<EngraveOptions>) => {
  const el = document.createElement('div');
  engrave(el, score, optsFor(score, chords, more));
  return el;
};
/** Ids VexFlow makes up differ between drawings. */
const shape = (el: HTMLElement) => el.innerHTML.replace(/ id="[^"]*"/g, '');

describe('drawing', () => {
  it('prints the shapes and the capo, and no selectable text for it', () => {
    const score = song(['Bb', 'F7'], ['guitar'], -2);
    const el = document.createElement('div');
    const layout = engrave(el, score, optsFor(score, { capo: 3 }));
    expect(words(el)).toContain('Capo 3');
    expect(words(el)).toMatch(/\bG\b.*\bD\b/);
    expect(layout.freeTexts).toEqual([]);
    expect(words(fresh(score))).not.toContain('Capo');
  });

  it('draws again when the settings or the key change, as a new drawing would', () => {
    let score = song(['C', 'F', 'G7', 'C', 'Am', 'C'], ['guitar']);
    const el = document.createElement('div');
    document.body.appendChild(el);
    const draw = (chords?: ChordView) => {
      engrave(el, score, optsFor(score, chords, { incremental: true }));
      expect(shape(el)).toBe(shape(fresh(score, chords)));
      return words(el);
    };
    draw();
    draw({ capo: 5 });
    const inC = draw({ as: 'numbers' });
    score = { ...score, bars: score.bars.map((b, i) => (i ? b : { ...b, key: 1 })) };
    expect(draw({ as: 'numbers' })).not.toBe(inC);
    // A key change further on, and the setting off again.
    score = { ...score, bars: score.bars.map((b, i) => (i === 4 ? { ...b, key: -1 } : b)) };
    draw({ as: 'numbers' });
    draw({ as: 'roman', capo: 2 });
    draw();
    el.remove();
  });

  it('numbers a drum staff in the concert key, and a transposing part in its written key', () => {
    const drums = song(['Eb', 'Bb'], ['drum-kit'], -3);
    expect(words(fresh(drums, { as: 'numbers' }))).toMatch(/\b1\b.*\b5\b/);
    const sax = song(['Eb', 'Bb7'], ['alto-sax'], -3);
    expect(words(fresh(sax, { as: 'roman' }))).toMatch(/\bI\b.*\bV\b/);
  });

  it('counts tablature frets from the capo', () => {
    let score = song(['Bb'], ['guitar'], -2);
    score = enterNote(score, firstSelection(score)!, [{ step: 'G', alter: 0, octave: 4 }], { base: 'q', dots: 0 })!.score;
    score.parts[0].tab = 'with';
    const frets = (el: HTMLElement) => Array.from(el.querySelectorAll('.vf-tabnote text, .vf-tabNote text')).map((t) => t.textContent);
    expect(frets(fresh(score))).toEqual(['3']);
    expect(frets(fresh(score, { capo: 3 }))).toEqual(['0']);
    expect(notesUnderCapo(score.parts[0], 3)).toBe(0);
    score.parts[0].measures[0].events[0].pitches = [{ step: 'E', alter: 0, octave: 2 }];
    expect(notesUnderCapo(score.parts[0], 3)).toBe(1);
    // Quarter-tones: half a semitone under the lowest string at the capo (G2) can't be played, half over it can.
    const under = (alter: number) => notesUnderCapo({ ...score.parts[0], measures: [{ events: [{ id: 'q', base: 'q', dots: 0, pitches: [{ step: 'G', alter, octave: 2 }] }] }] }, 3);
    expect([under(-0.5), under(0), under(0.5)]).toEqual([1, 0, 0]);
    // The position key steps through the places the capo leaves.
    score.parts[0].measures[0].events[0].pitches = [{ step: 'D', alter: 0, octave: 4 }];
    const id = score.parts[0].measures[0].events[0].id;
    const r = toggleTech(score, { partId: score.parts[0].id, eventId: id }, 'position', 3)!;
    expect(r.score.parts[0].measures[0].events[0].gtr?.strings).toEqual([3]);
  });
});

describe('MusicXML', () => {
  const xmlOf = (score: Score) => toMusicXml(score);

  it('keeps the real chords, writes the capo, and reads both back', () => {
    const base = song(['Bb', 'F7'], ['soprano', 'guitar'], -2, 1);
    const guitar = base.parts[1].id;
    const score = setLayoutChords(setLayoutChords(base, guitar, { capo: 3, both: true }) as Score, SCORE_LAYOUT, { as: 'numbers', minor: true }) as Score;
    const xml = xmlOf(score);
    expect(xml).toContain('<capo>3</capo>');
    expect(xml).toContain('<root-step>B</root-step><root-alter>-1</root-alter>');
    expect(xml).not.toContain('<numeral');
    const back = fromMusicXml(xml).score;
    expect(back.parts[1].measures[0].events[0].chordSymbol).toBe('Bb');
    expect(viewLayout(back, back.parts[1].id).chords).toEqual({ capo: 3, both: true });
    expect(viewLayout(back, SCORE_LAYOUT).chords).toEqual({ as: 'numbers', minor: true });
    // A part's own file keeps its capo.
    expect(xmlOf(partScore(score, [guitar]))).toContain('<capo>3</capo>');
    expect(xmlOf(base)).not.toMatch(/capo|miscellaneous/);
  });

  it('reads the capo of another program as sounding chords with their shapes', () => {
    const score = setLayoutChords(song(['Bb'], ['guitar'], -2), SCORE_LAYOUT, { capo: 3 }) as Score;
    const xml = xmlOf(score).replace(/ *<miscellaneous>.*<\/miscellaneous>\n/, '');
    const back = fromMusicXml(xml).score;
    expect(viewLayout(back, SCORE_LAYOUT).chords).toEqual({ capo: 3, both: true });
    expect(back.parts[0].tab).toBeUndefined();
  });

  it('writes frets from the capo, and leaves no string numbers behind', () => {
    let score = song(['Bb'], ['guitar'], -2);
    score = enterNote(score, firstSelection(score)!, [{ step: 'G', alter: 0, octave: 4 }], { base: 'q', dots: 0 })!.score;
    score.parts[0].tab = 'with';
    const capo = setLayoutChords(score, SCORE_LAYOUT, { capo: 5 }) as Score;
    expect(xmlOf(score)).toContain('<fret>3</fret>');
    // G4 with a capo on 5: string 2, open at E4, fret 3.
    expect(xmlOf(capo)).toMatch(/<string>2<\/string><fret>3<\/fret>/);
    const back = fromMusicXml(xmlOf(capo)).score;
    expect(back.parts[0].tab).toBe('with');
    expect(back.parts[0].measures[0].events[0].stringNo).toBeUndefined();
  });
});

describe('commands', () => {
  it('sets the view on screen as one undo step, and keeps a typed number as its chord', () => {
    const score = song(['C', 'F'], ['soprano', 'guitar'], 1, 1);
    const [voice, guitar] = score.parts.map((p) => p.id);
    store.set({ score, view: guitar, past: [], future: [], selection: { partId: guitar, eventId: score.parts[1].measures[0].events[0].id }, range: null });
    cmd.setChordView({ as: 'numbers' });
    cmd.setChordView({ capo: 2 });
    expect(store.get().past).toHaveLength(2);
    expect(cmd.shownChordView()).toEqual({ capo: 2, as: 'numbers' });
    expect(store.get().score.layouts?.[voice]).toBeUndefined();
    cmd.startText('chord');
    expect(store.get().textEntry?.draft).toBe('C');
    expect(cmd.chordEntryNote(store.get())).toBe('Real chord. Shows as 4');
    cmd.setTextDraft('6m7');
    expect(cmd.chordEntryNote(store.get())).toBe('Number for Em7');
    cmd.commitText(0);
    expect(store.get().score.parts[1].measures[0].events[0].chordSymbol).toBe('Em7');
    // With shapes, what is typed is the real chord.
    cmd.setChordView({ as: undefined });
    cmd.startText('chord');
    cmd.setTextDraft('A');
    expect(cmd.chordEntryNote(store.get())).toBe('Real chord. Capo 2 shape: G');
    cmd.commitText(0);
    expect(store.get().score.parts[1].measures[0].events[0].chordSymbol).toBe('A');
    cmd.undo();
    expect(store.get().score.parts[1].measures[0].events[0].chordSymbol).toBe('Em7');
  });
});
