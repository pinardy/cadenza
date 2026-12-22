import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nearestSample } from '../src/audio/samples';
import { freq } from '../src/audio/synth';
import { buildTimeline } from '../src/audio/timeline';
import { fromAbc } from '../src/io/abc';
import { DRUM_CHANNEL, fromMidi, parseSmf, toMidi, type SmfEvent } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { symbolOf } from '../src/io/pdf/symbols';
import { readScoreLink, scoreLink } from '../src/io/shareLink';
import { invertPitch } from '../src/model/arrange';
import { setAccidental, toggleTie } from '../src/model/edit';
import { fretEvent, tuningOf } from '../src/model/guitar';
import { midi, pitchLabel, samePitch, spellMidi, spellQuarter, vexKey } from '../src/model/pitch';
import { hasQuarterTones, nudgeQuarter, quarterStep, rangeQuarter } from '../src/model/quarterTones';
import { copyRange, pasteClip, rangeSemitones, wholeRange } from '../src/model/range';
import { checkSharing, clone, locate, newScore } from '../src/model/score';
import { midiName, noteName, respellPitch, spellForKey, suggestRoman } from '../src/model/theory';
import { INTERVALS, transposePitch } from '../src/model/transpose';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';
import { toConcert, toWritten, transpositionOf } from '../src/model/written';
import { engrave } from '../src/render/engrave';
import { accidental, quarterTone, respell, suggestNumeral, toggleQuarterKeys, undo } from '../src/state/commands';
import { store } from '../src/state/store';
import { spokenPitch } from '../src/ui/describe';
import { categoriesFor } from '../src/ui/keypadLayout';

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  checkSharing(true);
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(() => checkSharing(false));

const P = (step: Pitch['step'], alter: number, octave = 4, extra: Partial<Pitch> = {}): Pitch => ({ step, alter, octave, ...extra });
let n = 0;
const q = (pitches: Pitch[], extra: Partial<NoteEvent> = {}): NoteEvent => ({ id: `e${++n}`, base: 'q', dots: 0, pitches, ...extra });
const REST = () => q([]);

/** A score whose first part's bars hold the given events. */
function scoreOf(bars: NoteEvent[][], instruments = ['flute'], key = 0): Score {
  const s = newScore({ bars: bars.length, instruments, key });
  bars.forEach((events, m) => (s.parts[0].measures[m].events = events));
  return s;
}
const at = (s: Score, i = 0, bar = 0): Selection => ({ partId: s.parts[0].id, eventId: s.parts[0].measures[bar].events[i].id });
const labels = (s: Score, bar = 0) => s.parts[0].measures[bar].events.map((e) => e.pitches.map(pitchLabel).join(' '));

describe('quarter-tones: pitches', () => {
  it('spells a fractional MIDI number as the half sharp or half flat of a natural', () => {
    for (let note = 21; note < 108; note++) {
      for (const dir of [1, -1]) {
        const p = spellQuarter(note + 0.5, dir);
        expect(midi(p)).toBe(note + 0.5);
        expect(Math.abs(p.alter)).toBe(0.5);
      }
    }
    expect(pitchLabel(spellMidi(64.5, 2))).toBe('E½♯4');
    expect(pitchLabel(spellMidi(64.5, -2))).toBe('F½♭4');
    expect(pitchLabel(spellMidi(71.5, -1))).toBe('C½♭5');
    // Whole numbers are spelled as before.
    expect(pitchLabel(spellMidi(61, 2))).toBe('C♯4');
  });

  it('names them in text and in words', () => {
    expect([-1.5, -0.5, 0.5, 1.5].map((a) => pitchLabel(P('E', a)))).toEqual(['E♭½4', 'E½♭4', 'E½♯4', 'E♯½4']);
    expect([-1.5, -0.5, 0.5, 1.5].map((a) => spokenPitch(P('C', a, 5)))).toEqual(['C flat and a half 5', 'C half flat 5', 'C half sharp 5', 'C sharp and a half 5']);
    expect(noteName(P('C', 0.5))).toBe('C½♯');
    expect(midiName(60.5)).toBe('C½♯4');
    expect(vexKey(P('C', 0.5))).toBe('c/4');
  });

  it('steps by a quarter-tone through the plainest spellings', () => {
    let p = P('C', 0);
    const up = Array.from({ length: 4 }, () => pitchLabel((p = quarterStep(p, 1, 0))));
    expect(up).toEqual(['C½♯4', 'C♯4', 'D½♭4', 'D4']);
    const down = Array.from({ length: 4 }, () => pitchLabel((p = quarterStep(p, -1, 0))));
    expect(down).toEqual(['D½♭4', 'D♭4', 'C½♯4', 'C4']);
  });

  it('keeps the quarter-tone through every interval, both ways, and never leaves a double sharp or flat behind', () => {
    for (const interval of INTERVALS)
      for (const step of ['C', 'E', 'F', 'B'] as const)
        for (const alter of [-1.5, -0.5, 0.5, 1.5])
          for (const up of [true, false]) {
            const moved = transposePitch(P(step, alter), interval, up, 0);
            expect(midi(moved)).toBe(midi(P(step, alter)) + (up ? 1 : -1) * interval.semitones);
            expect(Math.abs(moved.alter)).toBeLessThanOrEqual(2);
          }
  });

  it('keeps it when respelled, inverted and written for a transposing instrument', () => {
    expect(pitchLabel(respellPitch(P('C', 0.5)))).toBe('D♭½4');
    expect(samePitch(respellPitch(respellPitch(P('C', 0.5))), P('C', 0.5))).toBe(true);
    expect(pitchLabel(respellPitch(P('E', 0.5)))).toBe('F½♭4');
    expect(midi(spellForKey(P('D', -1.5), 0))).toBe(60.5);
    for (const alter of [-1.5, -0.5, 0.5, 1.5])
      for (const step of ['D', 'F', 'B'] as const) {
        const p = P(step, alter);
        expect(midi(invertPitch(p, P('C', 0), { diatonic: false, key: 0, pivotKey: 0 }))).toBe(120 - midi(p));
        // Diatonic inversion keeps the size of the alteration, turned over.
        const inv = invertPitch(p, P('C', 0), { diatonic: true, key: 0, pivotKey: 0 });
        expect(Number.isInteger(midi(inv))).toBe(false);
        for (const id of ['clarinet', 'horn', 'alto-sax']) {
          const t = transpositionOf(id);
          const written = toWritten(p, t, 0);
          expect(Number.isInteger(midi(written))).toBe(false);
          expect(midi(toConcert(written, t, 0))).toBe(midi(p));
        }
      }
  });

  it('is refused or rounded where only semitones make sense', () => {
    expect(suggestRoman([P('C', 0), P('E', -0.5), P('G', 0)], 0)).toBeNull();
    expect(suggestRoman([P('C', 0), P('E', 0), P('G', 0)], 0)).toBe('I');
    const guitar = newScore({ bars: 1, instruments: ['guitar'] }).parts[0];
    // The fret below: the player bends the rest of the way.
    expect(fretEvent(q([P('E', 0.5, 4)]), tuningOf(guitar))).toEqual(fretEvent(q([P('E', 0, 4)]), tuningOf(guitar)));
  });
});

describe('quarter-tones: edits', () => {
  it('sets one on the selected note, and the same again goes back to the key', () => {
    const s = scoreOf([[q([P('F', 1)]), REST(), REST(), REST()]], ['flute'], 1);
    const once = setAccidental(s, at(s), 0.5)!.score;
    expect(labels(once)[0]).toBe('F½♯4');
    expect(labels(setAccidental(once, at(once), 0.5)!.score)[0]).toBe('F♯4');
  });

  it('nudges a note, a chord and a grace note, copying only its bar', () => {
    const grace = { id: 'g1', base: '8' as const, pitches: [P('A', 0)] };
    const s = scoreOf([[q([P('C', 0), P('E', 0)], { graces: [grace] }), REST(), REST(), REST()], [q([P('G', 0)]), REST(), REST(), REST()]]);
    const next = nudgeQuarter(s, at(s), 1)!.score;
    expect(labels(next)[0]).toBe('C½♯4 E½♯4');
    expect(next.parts[0].measures[0].events[0].graces![0].pitches[0].alter).toBe(0);
    expect(next.parts[0].measures[1]).toBe(s.parts[0].measures[1]);
    const graced = nudgeQuarter(s, { ...at(s), grace: 'g1' }, -1)!.score;
    expect(pitchLabel(graced.parts[0].measures[0].events[0].graces![0].pitches[0])).toBe('A½♭4');
    expect(labels(graced)[0]).toBe('C4 E4');
    expect(nudgeQuarter(s, at(s, 1), 1)).toBeNull();
  });

  it('moves a passage, and leaves drums alone', () => {
    const s = scoreOf([[q([P('C', 0)]), q([P('D', 0)]), REST(), REST()], [REST(), REST(), REST(), REST()]]);
    const next = rangeQuarter(s, wholeRange(s), 1)!;
    expect(labels(next).slice(0, 2)).toEqual(['C½♯4', 'D½♯4']);
    expect(next.parts[0].measures[1]).toBeDefined();
    // A semitone on top keeps the quarter.
    expect(labels(rangeSemitones(next, wholeRange(next), 1)!).slice(0, 2)).toEqual(['D½♭4', 'E½♭4']);
    const drums = newScore({ bars: 1, instruments: ['drum-kit'] });
    drums.parts[0].measures[0].events = [q([P('C', 0, 5)]), REST(), REST(), REST()];
    expect(rangeQuarter(drums, wholeRange(drums), 1)).toBeNull();
    expect(nudgeQuarter(drums, at(drums), 1)).toBeNull();
  });

  it('survives copy and paste, and a share link', () => {
    const s = scoreOf([[q([P('C', 0.5)]), q([P('D', -1.5)]), REST(), REST()], [REST(), REST(), REST(), REST()]]);
    const pasted = pasteClip(s, copyRange(s, { ...wholeRange(s), toBar: 1, toTick: 0 }), [s.parts[0].id], { bar: 1, tick: 0 })!.score;
    expect(labels(pasted, 1).slice(0, 2)).toEqual(['C½♯4', 'D♭½4']);
    const link = scoreLink(s, 'https://example.com/').url;
    expect(labels(readScoreLink(link)).slice(0, 2)).toEqual(['C½♯4', 'D♭½4']);
  });
});

describe('quarter-tones: commands', () => {
  let s: Score;
  beforeEach(() => {
    s = scoreOf([[q([P('C', 0)]), q([P('E', 0)]), REST(), REST()]]);
    store.set({ score: s, selection: at(s), range: null, past: [], future: [], quarterKeys: false, notice: null });
  });

  it('enters, nudges, respells and undoes', () => {
    accidental(0.5);
    expect(labels(store.get().score)[0]).toBe('C½♯4');
    quarterTone(1);
    expect(labels(store.get().score)[0]).toBe('C♯4');
    quarterTone(-1);
    respell();
    expect(midi(store.get().score.parts[0].measures[0].events[0].pitches[0])).toBe(60.5);
    undo();
    undo();
    undo();
    expect(labels(store.get().score)[0]).toBe('C4');
  });

  it('works at written pitch on a transposing part', () => {
    const clar = scoreOf([[q([P('C', 0)]), REST(), REST(), REST()]], ['clarinet']);
    store.set({ score: clar, selection: at(clar), concertPitch: false });
    accidental(0.5); // written D half sharp
    expect(labels(store.get().score)[0]).toBe('C½♯4');
  });

  it('says so when a chord with one has no Roman numeral', () => {
    const chord = scoreOf([[q([P('C', 0), P('E', -0.5), P('G', 0)]), REST(), REST(), REST()]]);
    store.set({ score: chord, selection: at(chord) });
    suggestNumeral();
    expect(JSON.stringify(store.get().notice)).toMatch(/quarter-tones/);
  });

  it('shows its keys once the score has one, or when asked', () => {
    const shown = (score: Score) => categoriesFor(score, store.get().quarterKeys).some((c) => c.id === 'quarter');
    expect(shown(s)).toBe(false);
    accidental(-0.5);
    expect(hasQuarterTones(store.get().score)).toBe(true);
    expect(shown(store.get().score)).toBe(true);
    undo();
    expect(shown(store.get().score)).toBe(false);
    toggleQuarterKeys();
    expect(shown(store.get().score)).toBe(true);
  });
});

describe('quarter-tones: engraving', () => {
  const HALF_FLAT = '\uE280';
  const FLAT_HALF = '\uE281';
  const HALF_SHARP = '\uE282';
  const SHARP_HALF = '\uE283';
  const FLAT = '\uE260';
  const NATURAL = '\uE261';
  const SHARP = '\uE262';

  function drawn(score: Score, host = document.createElement('div')): string {
    engrave(host, score, { width: 1000, zoom: 1, visible: [score.parts[0].id] });
    return [...host.querySelectorAll('text')]
      .filter((el) => !el.closest('.vf-keysignature'))
      .map((el) => (el.textContent ?? '').match(/[\uE260-\uE283]/g)?.join('') ?? '')
      .join('');
  }

  it('draws the Stein-Zimmermann signs', () => {
    expect(drawn(scoreOf([[q([P('C', 0.5)]), q([P('D', 1.5)]), q([P('E', -0.5)]), q([P('F', -1.5)])]]))).toBe(HALF_SHARP + SHARP_HALF + HALF_FLAT + FLAT_HALF);
  });

  it('carries a sign through the bar, cancels it, and starts again in the next bar', () => {
    const c = (alter: number) => q([P('C', alter, 5)]);
    expect(drawn(scoreOf([[c(0.5), c(0.5), c(0), c(1)], [c(0.5), c(1), c(0.5), c(0.5)]]))).toBe(HALF_SHARP + NATURAL + SHARP + HALF_SHARP + SHARP + HALF_SHARP);
  });

  it('starts from the key signature, and carries across voices', () => {
    const s = scoreOf([[q([P('F', 1)]), q([P('F', 0.5)]), q([P('F', 0.5)]), q([P('F', 1)])]], ['flute'], 1);
    expect(drawn(s)).toBe(HALF_SHARP + SHARP);
    const two = clone(s);
    two.parts[0].measures[0].voice2 = [REST(), REST(), REST(), q([P('F', 1)])];
    expect(drawn(two)).toBe(HALF_SHARP + SHARP + SHARP);
  });

  it('gives bars with quarter-tones the accidentals VexFlow gives the same bar without', () => {
    // The same ordinary notes, drawn by VexFlow's rules and by ours (switched on by a quarter-tone at the end).
    const alters = [1, 1, 0, -1, 0, 0, 1];
    const graces = [{ id: 'gr', base: '8' as const, pitches: [P('G', 1, 5)] }];
    const notes = (last: Pitch) => [
      ...alters.map((a, i) => q([P('G', a, 5), P('B', i % 2 ? -1 : 0, 5)], { base: '8', ...(i === 3 ? { graces } : {}) })),
      q([last], { base: '8' }),
    ];
    for (const key of [-3, 0, 2]) {
      const plain = drawn(scoreOf([notes(P('D', 2))], ['flute'], key));
      const ours = drawn(scoreOf([notes(P('D', 0.5))], ['flute'], key));
      expect(ours.replace(HALF_SHARP, '')).toBe(plain.replace('\uE263', ''));
    }
  });

  it('shows courtesy accidentals', () => {
    expect(drawn(scoreOf([[q([P('C', 0.5)]), q([P('C', 0.5, 4, { courtesy: 'show' })]), REST(), REST()]]))).toBe(HALF_SHARP + HALF_SHARP);
  });

  it('redraws the bar when a note becomes a quarter-tone and back (bar cache)', () => {
    const host = document.createElement('div');
    const s = scoreOf([[q([P('C', 0)]), REST(), REST(), REST()]]);
    expect(drawn(s, host)).toBe('');
    const half = setAccidental(s, at(s), 0.5)!.score;
    expect(drawn(half, host)).toBe(HALF_SHARP);
    expect(drawn(setAccidental(half, at(half), -1)!.score, host)).toBe(FLAT);
    expect(drawn(s, host)).toBe('');
  });
});

describe('quarter-tones: playback', () => {
  it('tunes the synth and the recordings to the quarter-tone', () => {
    expect(freq(69.5)).toBeCloseTo(440 * 2 ** (1 / 24), 6);
    expect(nearestSample([{ midi: 60 }, { midi: 64 }], 60.5)).toEqual({ sample: { midi: 60 }, rate: 2 ** (0.5 / 12) });
  });

  it('sounds at true pitch, with ties, trills and slides', () => {
    const s = scoreOf([
      [q([P('C', 0.5)], { tie: true }), q([P('C', 0.5)]), q([P('A', -0.5)], { artics: ['trill'] }), q([P('E', 0.5)], { gliss: 'straight' })],
      [q([P('G', -0.5)]), REST(), REST(), REST()],
    ]);
    const notes = buildTimeline(s).notes;
    const held = notes.filter((x) => x.midi === 60.5);
    expect(held).toHaveLength(1);
    expect(held[0].dur).toBeGreaterThan(0.8);
    // The trill goes between the note itself and the note above.
    const trill = notes.filter((x) => x.time >= 0.99 && x.time < 1.49).map((x) => x.midi);
    expect(new Set(trill)).toEqual(new Set([68.5, 71]));
    expect(notes.find((x) => x.midi === 64.5)?.glide?.to).toBe(66.5);
  });
});

describe('quarter-tones: MIDI', () => {
  const channels = (track: SmfEvent[]) => track.flatMap((e) => (e.kind === 'on' ? [[e.ch, e.note]] : []));
  const bends = (track: SmfEvent[]) => track.flatMap((e) => (e.kind === 'bend' ? [[e.ch, e.value, e.tick]] : []));

  it('plays them on a second channel bent up a quarter-tone, so mixed chords stay right', () => {
    const s = scoreOf([[q([P('C', 0), P('E', -0.5), P('G', 0)]), q([P('B', -1.5)]), REST(), REST()]], ['flute', 'oboe']);
    s.parts[1].measures[0].events = [q([P('C', 0)]), REST(), REST(), REST()];
    const [, flute, oboe] = parseSmf(toMidi(s)).tracks;
    expect(channels(flute)).toEqual([[0, 60], [2, 63], [0, 67], [2, 69]]);
    expect(bends(flute)).toEqual([[2, 10240, 0]]);
    expect(channels(oboe)).toEqual([[1, 60]]);
    expect(bends(oboe)).toEqual([]);
  });

  it('reads its own file back with the quarter-tones, on one staff', () => {
    const s = scoreOf([[q([P('C', 0), P('E', -0.5)]), q([P('F', 0.5)]), q([P('G', 0)]), q([P('A', 0)])]]);
    const { score, warnings } = fromMidi(toMidi(s));
    expect(score.parts).toHaveLength(1);
    expect(score.parts[0].measures[0].events.map((e) => e.pitches.map(midi))).toEqual([[60, 63.5], [65.5], [67], [69]]);
    expect(warnings.join()).not.toMatch(/bend/i);
    // Nothing but quarter-tones: still one flute.
    const all = fromMidi(toMidi(scoreOf([[q([P('C', 0.5)]), q([P('D', 0.5)]), q([P('E', 0.5)]), q([P('G', 0.5)])]]))).score;
    expect(all.parts.map((p) => p.instrument)).toEqual(['flute']);
    expect(midi(all.parts[0].measures[0].events[0].pitches[0])).toBe(60.5);
  });

  it('leaves other pitch bends out, and says so', () => {
    const bytes = [...toMidi(scoreOf([[q([P('C', 0.5)]), REST(), REST(), REST()]]))];
    const i = bytes.findIndex((b, k) => b === 0xe1 && bytes[k + 1] === 0 && bytes[k + 2] === 0x50);
    expect(i).toBeGreaterThan(0);
    bytes[i + 2] = 0x48;
    const { score, warnings } = fromMidi(new Uint8Array(bytes));
    expect(score.parts[0].measures[0].events[0].pitches.map(midi)).toEqual([60]);
    expect(warnings.join()).toMatch(/Pitch bends/);
  });

  it('bends the instrument’s own channel when none is left, and rounds what sounds with ordinary notes', () => {
    const s = scoreOf([[q([P('C', 0.5)]), q([P('D', 0), P('F', 0.5)]), q([P('G', 0.5)]), q([P('A', 0)])]], Array.from({ length: 15 }, () => 'flute'));
    const tracks = parseSmf(toMidi(s)).tracks;
    expect(channels(tracks[1])).toEqual([[0, 60], [0, 62], [0, 65], [0, 67], [0, 69]]);
    expect(bends(tracks[1])).toEqual([[0, 10240, 0], [0, 8192, 480], [0, 10240, 960], [0, 8192, 1440]]);
    expect(tracks.flat().some((e) => e.kind === 'on' && e.ch === DRUM_CHANNEL)).toBe(false);
  });

  it('writes no bends in a score without any', () => {
    const track = parseSmf(toMidi(scoreOf([[q([P('C', 1)]), REST(), REST(), REST()]]))).tracks[1];
    expect(bends(track)).toEqual([]);
    expect(new Set(track.flatMap((e) => ('ch' in e ? [e.ch] : [])))).toEqual(new Set([0]));
  });
});

describe('quarter-tones: MusicXML, ABC and PDF', () => {
  it('round-trips alter and accidental', () => {
    const s = scoreOf([[q([P('C', 0.5)]), q([P('D', 1.5)]), q([P('E', -0.5)]), q([P('F', -1.5)])]]);
    const xml = toMusicXml(s);
    expect([...xml.matchAll(/<alter>(.*?)<\/alter>/g)].map((m) => m[1])).toEqual(['0.5', '1.5', '-0.5', '-1.5']);
    expect([...xml.matchAll(/<accidental>(.*?)<\/accidental>/g)].map((m) => m[1])).toEqual(['quarter-sharp', 'three-quarters-sharp', 'quarter-flat', 'three-quarters-flat']);
    expect(labels(fromMusicXml(xml).score)).toEqual(labels(s));
    const clar = scoreOf([[q([P('C', 0.5)]), REST(), REST(), REST()]], ['clarinet']);
    expect(midi(fromMusicXml(toMusicXml(clar)).score.parts[0].measures[0].events[0].pitches[0])).toBe(60.5);
  });

  it('reads files that name the accidental only, and rounds finer microtones', () => {
    const xml = toMusicXml(scoreOf([[q([P('C', 0.5)]), q([P('D', 1.5)]), q([P('E', -0.5)]), REST()]]));
    const read = (x: string) => fromMusicXml(x).score.parts[0].measures[0].events.slice(0, 3).map((e) => e.pitches[0].alter);
    expect(read(xml.replace(/<alter>.*?<\/alter>/g, ''))).toEqual([0.5, 1.5, -0.5]);
    expect(read(xml.replace(/<accidental>.*?<\/accidental>/g, '').replace('<alter>-0.5<', '<alter>-0.1<').replace('<alter>1.5<', '<alter>1.4<'))).toEqual([0.5, 1.5, 0]);
  });

  it('reads ABC microtones', () => {
    const { score, warnings } = fromAbc('X:1\nM:4/4\nL:1/4\nK:C\n^/c ^3/2c _1/2B c|_/A ^c/2 =c/2 _3/2A2|');
    expect(labels(score)).toEqual(['C½♯5', 'C♯½5', 'B½♭4', 'C♯½5']);
    expect(labels(score, 1)).toEqual(['A½♭4', 'C♯5', 'C5', 'A♭½4']);
    expect(warnings).toEqual([]);
    expect(fromAbc('X:1\nM:4/4\nL:1/4\nK:C\n^1/3c z3|').warnings.join()).toMatch(/quarter-tone/);
  });

  it('knows the signs in PDFs', () => {
    const glyph = (unicode: string, font: string, name: string | null = null) => symbolOf({ x: 0, y: 0, size: 20, font, name, unicode, width: 5 });
    expect(['\uE281', '\uE280', '\uE282', '\uE283'].map((c) => glyph(c, 'Bravura'))).toEqual([-1.5, -0.5, 0.5, 1.5].map((alter) => ({ k: 'acc', alter })));
    expect(glyph('', 'Emmentaler-20', 'accidentals.mirroredflat')).toEqual({ k: 'acc', alter: -0.5 });
  });
});

it('ties a quarter-tone like any note', () => {
  const s = scoreOf([[q([P('C', 0.5)]), q([P('C', 0.5)]), REST(), REST()]]);
  const tied = toggleTie(s, at(s))!.score;
  expect(locate(tied, at(tied))!.event.tie).toBe(true);
});
