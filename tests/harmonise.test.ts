import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fromAbc } from '../src/io/abc';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { exampleScore } from '../src/model/example';
import {
  alternatives,
  carriesOn,
  chordChanges,
  chordNotes,
  DEFAULT_SUGGEST,
  listeningScore,
  melodyStaves,
  readMelody,
  suggestChords,
  swapChord,
  symbolsInPassage,
  writeChordSymbols,
  type Melody,
  type Proposal,
  type SuggestOptions,
} from '../src/model/harmonise';
import { addParts, chordsInScore, partTargets, writeParts, type PartNote, type PartRhythm } from '../src/model/partwriting';
import { midi } from '../src/model/pitch';
import { wholeRange, type Range } from '../src/model/range';
import { checkSharing, clone, newScore, validate } from '../src/model/score';
import { checkPartWriting } from '../src/model/theory';
import type { Score } from '../src/model/types';
import { applyHarmony } from '../src/state/commands/harmonise';
import { undo } from '../src/state/commands';
import { store } from '../src/state/store';

const abc = (key: string, meter: string, unit: string, body: string): Score => fromAbc(`X:1\nT:Tune\nM:${meter}\nL:${unit}\nK:${key}\n${body}\n`).score;

const hymn = () => abc('G', '4/4', '1/4', 'G|G F E D|G A HB B|B B A G|c B HA G|A B A G|E F HG d|B G A c|B A HG||');
const carol = () => abc('Em', '4/4', '1/4', 'E|E B B A|G F E D|E F G A|B3 E|E B B A|G F E D|E F G A|B3 B|c A B c|d e B A|G E F G|A2 G A|B2 c B|B A G F|E2 G/F/ E|A2 G A|B c d e|B A G F|E3||');
const twinkle = () => abc('C', '4/4', '1/4', 'C C G G|A A G2|F F E E|D D C2|G G F F|E E D2|G G F F|E E D2|C C G G|A A G2|F F E E|D D C2||');

const TUNES: [string, () => Score][] = [
  ['a hymn in G with an upbeat', hymn],
  ['a carol in E minor', carol],
  ['a nursery tune in C', twinkle],
  ['the example score', exampleScore],
  ['a waltz in G', () => abc('G', '3/4', '1/4', 'D|G2 B/G/|B2 A|G2 E|D2 D|G2 B/G/|B2 A|d3-|d2 B|d2 B/G/|B2 A|G2 E|D2 D|G2 B/G/|B2 A|G3-|G2||')],
  ['6/8 in A minor', () => abc('Am', '6/8', '1/8', 'A|c2 d e>fe|d2 B G>AB|c2 A A>^GA|B2 ^G E2 A|c2 d e>fe|d2 B G>AB|c>BA ^G>^F^G|A3 A2||')],
  ['a chorale in A minor', () => abc('Am', '4/4', '1/4', 'E|A B c B|A B ^G E|G G A F|HE3 E|A B c B|A B ^G E|G G A F|HE3 B|c d e e|d d Hc c|d c B A/B/|c B HA||')],
  ['a tune in E flat with rests', () => abc('Eb', '4/4', '1/8', 'D2 E2 F2|G6 FG|c2 B2 G2 FE|C6 z E|G2 A2 B4-|B2 cB G2 E2|G2 F6|z2 D2 E2 F2|G6 FG|c2 B2 G2 FE|C6 D2|E2 F2 G4|A2 G2 F2 E2|F2 E6||')],
  ['a chromatic waltz in B flat', () => abc('Bb', '3/4', '1/4', 'F2 =E|F2 d|c2 =B|c3|G2 ^F|G2 c|B2 A|B3||')],
  ['a change of key', () => abc('C', '4/4', '1/4', 'E G G E|F A G2|E D C D|E D C2|[K:G]B d d B|c e d2|B A G A|A F G2||')],
];

const OPTIONS: SuggestOptions[] = [
  { pace: 'beat', style: 'triads', mode: 'auto' },
  { pace: 'half', style: 'sevenths', mode: 'auto' },
  { pace: 'bar', style: 'triads', mode: 'auto' },
  { pace: 'half', style: 'jazz', mode: 'auto' },
];

const melodyOf = (score: Score, range: Range | null = null, part = 0): Melody => {
  const melody = readMelody(score, score.parts[part].id, range);
  if (typeof melody === 'string') throw new Error(melody);
  return melody;
};
const proposalOf = (score: Score, melody: Melody, options: SuggestOptions = DEFAULT_SUGGEST): Proposal => {
  const p = suggestChords(score, melody, options);
  if (typeof p === 'string') throw new Error(p);
  return p;
};
const chordsOf = (score: Score, options?: SuggestOptions) => chordChanges(proposalOf(score, melodyOf(score), options));
const texts = (score: Score, options?: SuggestOptions) => chordsOf(score, options).map((c) => c.text);
const partsOf = (score: Score, options?: SuggestOptions, rhythm: PartRhythm = 'melody'): PartNote[][] => {
  const parts = writeParts(score, melodyOf(score), chordsOf(score, options), rhythm);
  if (typeof parts === 'string') throw new Error(parts);
  return parts;
};
const strict = { fifths: true, octaves: true, hidden: false, ranges: true };

// Every edit here must leave the score it started from alone.
beforeAll(() => checkSharing(true));
afterAll(() => checkSharing(false));

describe('suggesting chords', () => {
  it('starts and ends on the tonic, and closes with a dominant before it', () => {
    for (const [make, tonic, dominant] of [
      [hymn, 'G', /^D7?$/],
      [carol, 'Em', /^B7?$/],
      [twinkle, 'C', /^G7?$/],
    ] as const) {
      const list = texts(make());
      expect(list[0]).toBe(tonic);
      expect(list[list.length - 1]).toBe(tonic);
      expect(list[list.length - 2]).toMatch(dominant);
    }
  });

  it('gives the same answer every time', () => {
    for (const [, make] of TUNES) expect(texts(make())).toEqual(texts(make()));
  });

  it('changes chords no faster than asked', () => {
    const score = twinkle();
    const bars = (pace: SuggestOptions['pace']) => proposalOf(score, melodyOf(score), { ...DEFAULT_SUGGEST, pace }).slots.length;
    expect(bars('bar')).toBe(12);
    expect(bars('half')).toBe(24);
    expect(bars('beat')).toBeGreaterThan(24);
  });

  it('uses plain triads, or a seventh or sixth on every chord, as asked', () => {
    expect(texts(hymn(), { ...DEFAULT_SUGGEST, style: 'triads' }).every((t) => /^[A-G][#b]?m?(dim|b5)?$/.test(t))).toBe(true);
    expect(texts(hymn(), { ...DEFAULT_SUGGEST, style: 'jazz' }).every((t) => /[67]/.test(t))).toBe(true);
  });

  it('reads a melody in minor, and can be told to read it in major', () => {
    expect(proposalOf(carol(), melodyOf(carol())).slots.every((s) => s.minor)).toBe(true);
    expect(texts(carol(), { ...DEFAULT_SUGGEST, mode: 'major' })).toContain('G');
    expect(proposalOf(carol(), melodyOf(carol()), { ...DEFAULT_SUGGEST, mode: 'major' }).slots.some((s) => s.minor)).toBe(false);
  });

  it('spells chords for the key, and follows a change of key', () => {
    // E flat major never needs a sharp; the dominant of C sharp minor is G sharp, not A flat.
    const flat = TUNES.find(([n]) => n.includes('E flat'))![1]();
    expect(texts(flat).join(' ')).not.toContain('#');
    const sharp = abc('C#m', '4/4', '1/4', 'C E G E|D F ^B, G,|C E D ^B,|C4||');
    expect(texts(sharp)).toContain('C#m');
    expect(texts(sharp).some((t) => /^G#7?$/.test(t))).toBe(true);
    const change = TUNES.find(([n]) => n === 'a change of key')![1]();
    const chords = chordsOf(change);
    expect(chords[0].text).toBe('C');
    expect(chords[chords.length - 1].text).toBe('G');
    expect(chords.some((c) => c.start >= 4 * 40320 && /^D7?$/.test(c.text))).toBe(true);
  });

  it('counts compound time in dotted beats and keeps a tied note as one', () => {
    const jig = TUNES.find(([n]) => n.startsWith('6/8'))![1]();
    const slots = proposalOf(jig, melodyOf(jig), { ...DEFAULT_SUGGEST, pace: 'beat' }).slots;
    // Two beats to the bar, at eighths 1 and 4.
    expect(new Set(slots.filter((s) => s.bar === 1).map((s) => s.tick))).toEqual(new Set([0, 15120]));
    const tied = TUNES.find(([n]) => n.includes('waltz in G'))![1]();
    const melody = melodyOf(tied);
    const dotted = melody.notes.filter((n) => n.end - n.start === 5 * 10080);
    expect(dotted).toHaveLength(2);
  });

  it('offers other chords for a spot, best first, and swaps one in up to the next change', () => {
    const score = twinkle();
    const p = proposalOf(score, melodyOf(score));
    const others = alternatives(p, 0);
    expect(others[0].text).toBe('C');
    expect(others.length).toBeGreaterThan(3);
    expect(new Set(others.map((c) => c.text)).size).toBe(others.length);
    const swapped = swapChord(p, 0, others[1]);
    expect(swapped.picked[0].text).toBe(others[1].text);
    p.slots.forEach((_, i) => {
      if (i && !Array.from({ length: i }, (_x, k) => k + 1).every((k) => carriesOn(p, k))) expect(swapped.picked[i]).toBe(p.picked[i]);
    });
    expect(p.picked[0].text).toBe('C');
  });

  it('works on a passage only', () => {
    const score = twinkle();
    const part = score.parts[0].id;
    const range: Range = { partIds: [part], fromBar: 4, fromTick: 0, toBar: 5, toTick: 40320 };
    const melody = melodyOf(score, range);
    const out = writeChordSymbols(score, melody, chordChanges(proposalOf(score, melody)))!;
    const barsWith = out.parts[0].measures.flatMap((m, i) => (m.events.some((e) => e.chordSymbol) ? [i] : []));
    expect(barsWith.every((b) => b === 4 || b === 5)).toBe(true);
    expect(barsWith.length).toBeGreaterThan(0);
    expect(out.parts[0].measures[0]).toBe(score.parts[0].measures[0]);
  });

  it('reads quarter-tones as the semitone below, and leaves the notes as written', () => {
    const score = clone(twinkle());
    const notes = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
    [0.5, -0.5, 1.5, -1.5].forEach((alter, i) => (notes[i * 3 + 2].pitches[0].alter = alter));
    const kept = clone(score).parts[0].measures;
    const melody = melodyOf(score);
    expect(melody.quarterTones).toBe(true);
    expect(melody.notes.every((n) => Number.isInteger(n.midi))).toBe(true);
    for (const options of OPTIONS) {
      const chords = chordsOf(score, options);
      const parts = partsOf(score, options);
      expect(parts.flat().every((n) => Number.isInteger(n.pitch.alter) && Number.isInteger(midi(n.pitch)))).toBe(true);
      const out = addParts(writeChordSymbols(score, melody, chords)!, melody, parts, partTargets(score, melody).pop()!).score;
      expect(out.parts[0].measures.map((m) => m.events.map((e) => e.pitches))).toEqual(kept.map((m) => m.events.map((e) => e.pitches)));
    }
    expect(melodyOf(twinkle()).quarterTones).toBe(false);
  });

  it('refuses drums and empty staves politely', () => {
    const score = newScore({ bars: 4, key: 0, instruments: ['drum-kit', 'violin'] });
    expect(readMelody(score, score.parts[0].id, null)).toMatch(/no pitches to harmonise/);
    expect(readMelody(score, score.parts[1].id, null)).toMatch(/no notes to harmonise/);
    expect(melodyStaves(score, null)).toEqual([]);
  });

  it('writes symbols in place of the old ones, and says how many there were', () => {
    const score = exampleScore();
    const melody = melodyOf(score);
    expect(symbolsInPassage(score, melody)).toBeGreaterThan(5);
    const chords = chordChanges(proposalOf(score, melody));
    const out = writeChordSymbols(score, melody, chords)!;
    expect(validate(out)).toEqual([]);
    expect(symbolsInPassage(out, melody)).toBe(chords.length);
    expect(chordsInScore(out, melody).map((c) => [c.start, c.text])).toEqual(chords.map((c) => [c.start, c.text]));
    expect(writeChordSymbols(out, melody, chords)).toBeNull();
  });
});

describe('four-part harmony', () => {
  it.each(TUNES)('has no consecutive fifths or octaves and stays in range: %s', (_name, make) => {
    for (const options of OPTIONS) {
      for (const rhythm of ['melody', 'held'] as const) {
        const score = make();
        const melody = melodyOf(score);
        const parts = partsOf(score, options, rhythm);
        const res = addParts(score, melody, parts, partTargets(score, melody).pop()!);
        expect(validate(res.score)).toEqual([]);
        const lower = res.staves.slice(1);
        // The melody is as it was written: its own range is not the writer's doing.
        const issues = [
          ...checkPartWriting(res.score, { ...strict, ranges: false }, { ...melody.range, partIds: res.staves }),
          ...checkPartWriting(res.score, { fifths: false, octaves: false, hidden: false, ranges: true }, { ...melody.range, partIds: lower }),
        ];
        expect(issues.map((i) => i.text), `${options.pace} ${options.style} ${rhythm}`).toEqual([]);
        expect(res.issues).toBe(0);
      }
    }
  });

  it('keeps the voices in order, with the upper ones close together', () => {
    for (const [, make] of TUNES) {
      const score = make();
      const { notes } = melodyOf(score);
      const [alto, tenor, bass] = partsOf(score, OPTIONS[0]);
      alto.forEach((a, i) => {
        const tune = notes.find((n) => n.start <= a.start && a.start < n.end)!;
        expect(midi(a.pitch)).toBeLessThanOrEqual(tune.midi);
        expect(midi(tenor[i].pitch)).toBeLessThanOrEqual(midi(a.pitch));
        expect(midi(bass[i].pitch)).toBeLessThanOrEqual(midi(tenor[i].pitch));
        expect(midi(a.pitch) - midi(tenor[i].pitch)).toBeLessThanOrEqual(12);
      });
    }
  });

  it('gives every chord its root and third, and never doubles the leading note', () => {
    const score = twinkle();
    const chords = chordsOf(score, OPTIONS[0]);
    const melody = melodyOf(score);
    const parts = partsOf(score, OPTIONS[0]);
    const pcs: Record<string, number[]> = { C: [0, 4, 7], F: [5, 9, 0], G: [7, 11, 2], Am: [9, 0, 4], Dm: [2, 5, 9], Em: [4, 7, 11] };
    parts[0].forEach((a, i) => {
      const chord = [...chords].reverse().find((c) => c.start <= a.start)!;
      const tune = melody.notes.find((n) => n.start <= a.start && a.start < n.end)!;
      const sounding = [tune.midi, ...parts.map((p) => midi(p[i].pitch))].map((n) => n % 12);
      const want = pcs[chord.text];
      if (!want) return;
      expect(sounding, chord.text).toContain(want[0]);
      expect(sounding, chord.text).toContain(want[1]);
      if (chord.text === 'G') expect(sounding.filter((n) => n === 11)).toHaveLength(1);
    });
  });

  it('resolves a dominant seventh: the leading note up, the seventh down', () => {
    const score = abc('C', '4/4', '1/2', 'D C|D C||');
    const melody = melodyOf(score);
    const chords = [
      { start: 0, end: 20160, text: 'G7' },
      { start: 20160, end: 40320, text: 'C' },
      { start: 40320, end: 60480, text: 'G7' },
      { start: 60480, end: 80640, text: 'C' },
    ];
    const parts = writeParts(score, melody, chords) as PartNote[][];
    for (const i of [0, 2]) {
      for (const line of parts) {
        const d = midi(line[i + 1].pitch) - midi(line[i].pitch);
        if (line[i].pitch.step === 'F') expect(d).toBe(-1);
        if (line[i].pitch.step === 'B') expect([1, -4]).toContain(d);
      }
      expect(parts.some((line) => line[i].pitch.step === 'F')).toBe(true);
      expect(parts.some((line) => line[i].pitch.step === 'B')).toBe(true);
    }
  });

  it('spells from the chord: G sharp in E major, D sharp in B7, A flat in F minor', () => {
    const score = abc('Em', '4/4', '1/1', 'B|G||');
    const parts = writeParts(score, melodyOf(score), [{ start: 0, end: 40320, text: 'B7' }, { start: 40320, end: 80640, text: 'Em' }]) as PartNote[][];
    const sharps = parts.map((p) => p[0].pitch).filter((p) => midi(p) % 12 === 3);
    expect(sharps.length).toBeGreaterThan(0);
    expect(sharps.every((p) => p.step === 'D' && p.alter === 1)).toBe(true);
    const flat = abc('C', '4/4', '1/1', 'c||');
    const minor = writeParts(flat, melodyOf(flat), [{ start: 0, end: 40320, text: 'Fm' }]) as PartNote[][];
    expect(minor.map((p) => p[0].pitch).find((p) => midi(p) % 12 === 8)).toMatchObject({ step: 'A', alter: -1 });
  });

  it('follows the bass of a slash chord, and rests under N.C.', () => {
    const score = abc('C', '4/4', '1/1', 'G|G|G||');
    const chords = [
      { start: 0, end: 40320, text: 'C/E' },
      { start: 40320, end: 80640, text: 'N.C.' },
      { start: 80640, end: 120960, text: 'C' },
    ];
    const parts = writeParts(score, melodyOf(score), chords) as PartNote[][];
    expect(parts[2][0].pitch.step).toBe('E');
    expect(parts[0].map((n) => n.start)).toEqual([0, 80640]);
  });

  it('refuses a melody too low for three parts under it, and a passage without chords', () => {
    const low = abc('C', '4/4', '1/4', 'C, D, E, F,|G,4||');
    expect(writeParts(low, melodyOf(low), chordsOf(low))).toMatch(/too low/);
    const score = twinkle();
    expect(writeParts(score, melodyOf(score), [])).toMatch(/no chord symbols/);
  });

  it('is quick for a long melody', () => {
    const score = abc('G', '4/4', '1/4', `${'G F E D|G A B B|B B A G|c B A G|A B A G|E F G d|B G A c|B A G2|'.repeat(8)}|`);
    expect(score.bars.length).toBeGreaterThanOrEqual(64);
    const start = performance.now();
    partsOf(score, OPTIONS[0]);
    // Generous: a busy test machine. On its own it takes well under 200 ms.
    expect(performance.now() - start).toBeLessThan(4000);
  });
});

describe('where the parts go', () => {
  const satb = (): Score => {
    const score = clone(newScore({ bars: 12, key: 0, instruments: ['soprano', 'alto-voice', 'tenor-voice', 'bass-voice'] }));
    score.parts[0].measures = clone(twinkle()).parts[0].measures;
    return score;
  };

  it('uses the empty staves under the melody, and leaves bars outside the passage alone', () => {
    const score = satb();
    const range: Range = { partIds: [score.parts[0].id], fromBar: 0, fromTick: 0, toBar: 3, toTick: 40320 };
    const melody = melodyOf(score, range);
    const [target] = partTargets(score, melody);
    expect(target.kind).toBe('empty');
    expect(target.lanes.map((l) => l.partId)).toEqual(score.parts.slice(1).map((p) => p.id));
    const parts = writeParts(score, melody, chordChanges(proposalOf(score, melody)), 'melody', target.ranges) as PartNote[][];
    const out = addParts(score, melody, parts, target).score;
    expect(out.parts).toHaveLength(4);
    expect(out.parts[0]).toBe(score.parts[0]);
    for (let v = 1; v < 4; v++) {
      expect(out.parts[v].measures[0].events[0].pitches).toHaveLength(1);
      expect(out.parts[v].measures[5]).toBe(score.parts[v].measures[5]);
    }
  });

  it('never writes over notes: a staff with one note in the passage is not on offer', () => {
    const score = satb();
    score.parts[2].measures[2] = clone(score.parts[0].measures[2]);
    const targets = partTargets(score, melodyOf(score));
    expect(targets.map((t) => t.kind)).toEqual(['new']);
    const melody = melodyOf(score);
    const res = addParts(score, melody, partsOf(score), targets[0]);
    score.parts.forEach((p) => expect(res.score.parts.find((q) => q.id === p.id)?.measures).toEqual(p.measures));
    // New staves go straight under the melody, with names of their own.
    expect(res.score.parts.map((p) => p.name).slice(0, 4)).toEqual([score.parts[0].name, 'Alto 2', 'Tenor 2', 'Bass 2']);
  });

  it('uses the free voices of a two-staff instrument', () => {
    const score = clone(newScore({ bars: 12, key: 0, instruments: ['piano'] }));
    score.parts[0].measures = clone(twinkle()).parts[0].measures;
    const melody = melodyOf(score);
    const target = partTargets(score, melody)[0];
    expect(target.kind).toBe('own');
    const parts = writeParts(score, melody, chordsOf(score), 'melody', target.ranges) as PartNote[][];
    const out = addParts(score, melody, parts, target);
    expect(validate(out.score)).toEqual([]);
    expect(out.score.parts).toHaveLength(2);
    expect(out.score.parts[0].measures[0].events).toEqual(score.parts[0].measures[0].events);
    expect(out.score.parts[0].measures[0].voice2?.some((e) => e.pitches.length)).toBe(true);
    expect(out.score.parts[1].measures[0].voice2?.some((e) => e.pitches.length)).toBe(true);
  });

  it('survives MusicXML and a transposing melody staff', () => {
    const score = clone(newScore({ bars: 12, key: 0, instruments: ['clarinet'] }));
    score.parts[0].measures = clone(twinkle()).parts[0].measures;
    const melody = melodyOf(score);
    const chords = chordsOf(score);
    // Concert pitch: the same chords as on a violin.
    expect(chords.map((c) => c.text)).toEqual(texts(twinkle()));
    const res = addParts(writeChordSymbols(score, melody, chords)!, melody, partsOf(score), partTargets(score, melody)[0]);
    const back = fromMusicXml(toMusicXml(res.score)).score;
    const sound = (s: Score) => s.parts.map((p) => p.measures.map((m) => m.events.map((e) => [e.pitches.map(midi), e.chordSymbol ?? null])));
    expect(sound(back)).toEqual(sound(res.score));
  });
});

describe('listening and writing in the editor', () => {
  beforeEach(() => {
    const score = twinkle();
    store.set({ score, selection: null, range: null, rangeEnds: null, past: [], future: [], view: 'all', notice: null });
  });

  it('writes chords and parts as one undo step', () => {
    const before = store.get().score;
    const melody = melodyOf(before);
    const target = partTargets(before, melody)[0];
    expect(applyHarmony(melody, chordsOf(before), { parts: partsOf(before), target })).toBe(true);
    const s = store.get();
    expect(s.score.parts).toHaveLength(4);
    expect(symbolsInPassage(s.score, melody)).toBeGreaterThan(5);
    expect(s.past).toHaveLength(1);
    expect(s.notice?.text).toMatch(/Alto, tenor and bass written/);
    undo();
    expect(store.get().score).toEqual(before);
  });

  it('shows the new staves when one instrument was being viewed', () => {
    const before = store.get().score;
    store.set({ view: before.parts[0].id });
    const melody = melodyOf(before);
    applyHarmony(melody, null, { parts: partsOf(before), target: partTargets(before, melody)[0] });
    expect(store.get().view).toBe('all');
  });

  it('listens to a copy: only these staves, no repeats, chords sounding', () => {
    const score = clone(exampleScore());
    score.bars[3].repeatEnd = true;
    const melody = melodyOf(score, { ...wholeRange(score, [score.parts[0].id]), toBar: 5 });
    const copy = listeningScore(score, melody, [score.parts[0].id], true);
    expect(copy.parts).toHaveLength(1);
    expect(copy.bars).toHaveLength(6);
    expect(copy.bars.some((b) => b.repeatEnd)).toBe(false);
    expect(copy.chordPlay?.style).toBe('block');
    expect(score.bars[3].repeatEnd).toBe(true);
    expect(chordNotes('A7/C#', 2).map((p) => midi(p) % 12)).toEqual([1, 9, 1, 4, 7]);
    expect(chordNotes('N.C.', 0)).toEqual([]);
  });
});
