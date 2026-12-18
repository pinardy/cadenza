import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { DEFAULT_PRACTICE, practicePlan } from '../src/audio/practice';
import { parseSmf, toMidi } from '../src/io/midi';
import { chordTones, harmonyOf, isNoChord, parseChord } from '../src/model/chords';
import {
  CHORDS_CHANNEL,
  approachTo,
  beatTicks,
  chordMarks,
  chordPlayInstruments,
  chordPlayNotes,
  chordPlaySettings,
  compPattern,
  strumPattern,
  voiceChord,
  voiceLeadDistance,
  voicingCandidates,
  walkNote,
  type ChordNote,
  type ChordPlay,
} from '../src/model/chordplay';
import { setSlashes } from '../src/model/guitar';
import { newScore } from '../src/model/score';
import type { NoteEvent, Pitch, Score, Step, TimeSig } from '../src/model/types';

const Q = 10080;
let n = 0;
const pitch = (step: Step, octave = 4): Pitch => ({ step, alter: 0, octave });
const ev = (base: NoteEvent['base'], chord?: string, p: Pitch | null = null): NoteEvent => ({
  id: `c${n++}`,
  base,
  dots: 0,
  pitches: p ? [p] : [],
  ...(chord ? { chordSymbol: chord } : {}),
});

/** A one-staff score at 60 bpm (a quarter is a second), each bar a whole rest carrying one chord. */
function sheet(chords: (string | null)[], play: ChordPlay = { style: 'block' }, time?: TimeSig): Score {
  const score = newScore({ bars: chords.length, tempo: 60, time });
  score.chordPlay = play;
  score.mix = { feel: 'exact' };
  score.parts[0].measures.forEach((m, i) => {
    const c = chords[i];
    if (c) m.events = [{ ...m.events[0], chordSymbol: c }];
  });
  return score;
}
const pcs = (notes: number[]) => [...new Set(notes.map((x) => x % 12))].sort((a, b) => a - b);
const H = (text: string) => {
  const h = harmonyOf(text);
  if (!h) throw new Error(`not a chord: ${text}`);
  return h;
};
const of = (notes: ChordNote[], voice: ChordNote['voice']) => notes.filter((x) => x.voice === voice);

describe('reading chord symbols', () => {
  it('reads sixths, ninths, elevenths, thirteenths, alterations, add and sus', () => {
    const t = (q: string) => chordTones(q);
    expect(t('')).toMatchObject({ third: 4, fifth: 7, seventh: null, colours: [] });
    expect(t('m')).toMatchObject({ third: 3, fifth: 7, seventh: null });
    expect(t('6')).toMatchObject({ third: 4, seventh: 9 });
    expect(t('m6')).toMatchObject({ third: 3, seventh: 9 });
    expect(t('69')).toMatchObject({ seventh: 9, colours: [14] });
    expect(t('7')).toMatchObject({ seventh: 10 });
    expect(t('maj7')).toMatchObject({ seventh: 11 });
    expect(t('Δ')).toMatchObject({ seventh: 11 });
    expect(t('maj')).toMatchObject({ seventh: null });
    expect(t('m(maj7)')).toMatchObject({ third: 3, seventh: 11 });
    expect(t('9')).toMatchObject({ seventh: 10, colours: [14] });
    expect(t('maj9')).toMatchObject({ seventh: 11, colours: [14] });
    expect(t('m11')).toMatchObject({ third: 3, seventh: 10, colours: [14, 17] });
    // A plain dominant eleventh drops the third.
    expect(t('11')).toMatchObject({ third: null, seventh: 10 });
    expect(t('13')).toMatchObject({ seventh: 10, colours: [14, 21] });
    expect(t('13#11')).toMatchObject({ colours: [14, 18, 21] });
    expect(t('7b9')).toMatchObject({ seventh: 10, colours: [13] });
    expect(t('7#9')).toMatchObject({ colours: [15] });
    expect(t('7b5')).toMatchObject({ fifth: 6, alteredFifth: true });
    expect(t('7#5')).toMatchObject({ fifth: 8 });
    expect(t('+7')).toMatchObject({ fifth: 8, seventh: 10 });
    expect(t('alt')).toMatchObject({ third: 4, fifth: null, seventh: 10, colours: [13, 15, 20] });
    expect(t('7alt')).toMatchObject({ seventh: 10, colours: [13, 15, 20] });
    expect(t('add9')).toMatchObject({ seventh: null, colours: [14] });
    expect(t('madd9')).toMatchObject({ third: 3, colours: [14] });
    expect(t('sus')).toMatchObject({ third: 5 });
    expect(t('sus2')).toMatchObject({ third: 2 });
    expect(t('7sus4')).toMatchObject({ third: 5, seventh: 10 });
    expect(t('dim')).toMatchObject({ third: 3, fifth: 6, seventh: null });
    expect(t('dim7')).toMatchObject({ third: 3, fifth: 6, seventh: 9 });
    expect(t('m7b5')).toMatchObject({ third: 3, fifth: 6, seventh: 10 });
    expect(t('ø')).toMatchObject({ third: 3, fifth: 6, seventh: 10 });
    expect(t('5')).toMatchObject({ third: null, fifth: 7 });
    expect(t('omit3')).toMatchObject({ third: null });
  });

  it('reads 6/9 as a quality and other slashes as the bass', () => {
    expect(parseChord('C6/9')?.quality).toBe('6/9');
    expect(parseChord('C6/9')?.bass).toBeUndefined();
    expect(chordTones('6/9')).toMatchObject({ seventh: 9, colours: [14] });
    expect(parseChord('C/E')?.bass).toEqual({ step: 'E', alter: 0 });
    const h = H('Am7/G');
    expect(h.root).toBe(9);
    expect(h.bass).toBe(7);
    expect(H('Bb').root).toBe(10);
  });

  it('knows N.C. in its usual spellings', () => {
    for (const s of ['N.C.', 'NC', 'N.C', 'n.c.', '(N.C.)']) expect(isNoChord(s)).toBe(true);
    expect(isNoChord('C')).toBe(false);
    expect(harmonyOf('N.C.')).toBeNull();
  });

  it('finds symbols on any staff, upper staff first, skipping text that is not a chord', () => {
    const score = sheet(['C', 'Hello', null]);
    score.parts[0].measures[2].events = [ev('h', 'N.C.'), ev('h', 'G7')];
    const marks = chordMarks(score);
    expect(marks[0].map((m) => m.text)).toEqual(['C']);
    expect(marks[1]).toEqual([]);
    expect(marks[2].map((m) => [m.tick, m.harmony?.root ?? null])).toEqual([
      [0, null],
      [2 * Q, 7],
    ]);
  });
});

describe('voicing', () => {
  it('voices every tone of a chord inside the range', () => {
    for (const text of ['C', 'Am7', 'F#m7b5', 'Bb13', 'Ebmaj9', 'G7alt', 'Dsus4', 'E7#9', 'Cadd9', 'Cdim7']) {
      const h = H(text);
      const v = voiceChord(h, 'close', null);
      expect(v.length).toBeGreaterThanOrEqual(3);
      expect(Math.min(...v)).toBeGreaterThanOrEqual(52);
      expect(Math.max(...v)).toBeLessThanOrEqual(79);
      // The third and seventh are always there.
      const third = h.tones.third;
      if (third !== null) expect(pcs(v)).toContain((h.root + third) % 12);
      if (h.tones.seventh !== null) expect(pcs(v)).toContain((h.root + h.tones.seventh) % 12);
    }
    expect(pcs(voiceChord(H('C'), 'close', null))).toEqual([0, 4, 7]);
    expect(pcs(voiceChord(H('G7'), 'close', null))).toEqual([2, 5, 7, 11]);
  });

  it('keeps common tones and moves the rest the shortest way', () => {
    const c = [60, 64, 67];
    const am = voiceChord(H('Am'), 'close', c);
    // C and E stay; G steps up to A.
    expect(am).toEqual([60, 64, 69]);
    const f = voiceChord(H('F'), 'close', c);
    expect(f).toEqual([60, 65, 69]);
    const g = voiceChord(H('G'), 'close', c);
    expect(voiceLeadDistance(c, g)).toBeLessThanOrEqual(4);
    // The chosen voicing moves no more than any other candidate (bar the register penalty).
    const cands = voicingCandidates(H('Dm7'), 'close', { low: 52, high: 79, center: 65 });
    const best = voiceChord(H('Dm7'), 'close', [60, 64, 67, 71]);
    const least = Math.min(...cands.map((x) => voiceLeadDistance([60, 64, 67, 71], x)));
    expect(voiceLeadDistance([60, 64, 67, 71], best)).toBe(least);
  });

  it('measures voice-leading distance by pairing voices, or by nearest notes', () => {
    expect(voiceLeadDistance([60, 64, 67], [60, 65, 69])).toBe(3);
    expect(voiceLeadDistance([60, 64, 67], [62, 65, 69, 72])).toBe((2 + 1 + 2 + 2 + 1 + 2 + 5) / 2);
  });

  it('stays in register through a long progression', () => {
    let prev: number[] | null = null;
    const prog = ['C', 'Am', 'F', 'G7', 'Em', 'A7', 'Dm7', 'G7', 'Cmaj7', 'C7', 'F', 'Fm', 'C', 'G7', 'C'];
    for (let i = 0; i < 4; i++)
      for (const text of prog) {
        prev = voiceChord(H(text), 'close', prev);
        const avg = prev.reduce((a, b) => a + b, 0) / prev.length;
        expect(avg).toBeGreaterThan(56);
        expect(avg).toBeLessThan(74);
      }
  });

  it('drops the second voice from the top an octave for drop-2, and shells keep 3 and 7', () => {
    const d2 = voiceChord(H('Cmaj7'), 'drop2', null);
    expect(d2).toHaveLength(4);
    expect(pcs(d2)).toEqual([0, 4, 7, 11]);
    // With a ninth the root is left to the bass.
    expect(pcs(voiceChord(H('Cmaj9'), 'drop2', null))).toEqual([2, 4, 7, 11]);
    // Spread wider than an octave, unlike close position.
    expect(d2[3] - d2[0]).toBeGreaterThan(12);
    const shell = voiceChord(H('G7'), 'shell', null);
    expect(pcs(shell)).toEqual(expect.arrayContaining([11, 5]));
    expect(shell.length).toBeLessThanOrEqual(3);
  });
});

describe('patterns', () => {
  it('counts beats in simple and compound time', () => {
    expect(beatTicks({ beats: 4, beatType: 4 })).toEqual([0, Q, 2 * Q, 3 * Q]);
    expect(beatTicks({ beats: 3, beatType: 4 })).toEqual([0, Q, 2 * Q]);
    expect(beatTicks({ beats: 6, beatType: 8 })).toEqual([0, 1.5 * Q]);
    expect(beatTicks({ beats: 12, beatType: 8 })).toEqual([0, 1.5 * Q, 3 * Q, 4.5 * Q]);
  });

  it('comps 4/4, 3/4 and 6/8 by feel', () => {
    expect(compPattern({ beats: 4, beatType: 4 }, 'pop').map((h) => h.at)).toEqual([0, 1.5 * Q, 3 * Q]);
    expect(compPattern({ beats: 4, beatType: 4 }, 'ballad').map((h) => h.at)).toEqual([0, 2 * Q]);
    expect(compPattern({ beats: 4, beatType: 4 }, 'swing').map((h) => h.at)).toEqual([0, 1.5 * Q]);
    expect(compPattern({ beats: 3, beatType: 4 }, 'pop').map((h) => h.at)).toEqual([0, Q, 2 * Q]);
    expect(compPattern({ beats: 6, beatType: 8 }, 'pop').map((h) => h.at)).toEqual([0, Q, 1.5 * Q, 2.5 * Q]);
    expect(compPattern({ beats: 12, beatType: 8 }, 'ballad')).toHaveLength(12);
  });

  it('strums down on the beat and up between', () => {
    const four = strumPattern({ beats: 4, beatType: 4 });
    expect(four.map((h) => `${h.at / (Q / 2)}${h.stroke === 'down' ? 'D' : 'U'}`)).toEqual(['0D', '2D', '3U', '5U', '6D', '7U']);
    const six = strumPattern({ beats: 6, beatType: 8 });
    expect(six.map((h) => h.at / (Q / 2))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(six.filter((h) => h.stroke === 'down').map((h) => h.at / (Q / 2))).toEqual([0, 1, 3, 4]);
  });

  it('times piano comping in seconds, swung where the score swings', () => {
    const score = sheet(['C'], { style: 'piano' });
    score.tempo = 120; // pop feel; a quarter is half a second.
    const times = (s: Score) => [...new Set(buildTimeline(s).notes.filter((x) => x.channel === CHORDS_CHANNEL).map((x) => Math.round(x.time * 1000) / 1000))];
    expect(times(score)).toEqual([0, 0.75, 1.5]);
    score.mix = { feel: 'exact', swing: 'swing' };
    // Swing picks the Charleston, and its off-beat lands two thirds through the beat.
    expect(times(score)).toEqual([0, 0.833]);
  });

  it('plays 6/8 in dotted beats and does not swing it', () => {
    const score = sheet(['C'], { style: 'piano' }, { beats: 6, beatType: 8 });
    score.tempo = 120;
    score.mix = { feel: 'exact', swing: 'swing' };
    const ticks = of(chordPlayNotes(score, [0]), 'piano').map((x) => x.tick);
    expect([...new Set(ticks)]).toEqual([0, Q, 1.5 * Q, 2.5 * Q]);
    const t = buildTimeline(score).notes.filter((x) => x.channel === CHORDS_CHANNEL).map((x) => x.time);
    expect([...new Set(t.map((x) => Math.round(x * 1000) / 1000))]).toEqual([0, 0.5, 0.75, 1.25]);
  });

  it('fits a pickup bar to the end of the pattern', () => {
    const score = sheet(['C', 'F'], { style: 'piano' });
    score.tempo = 120;
    score.bars[0].pickup = Q;
    score.parts[0].measures[0].events = [ev('q', 'G7')];
    const notes = of(chordPlayNotes(score, [0, 1]), 'piano');
    // The pickup is beat 4 of 4/4: the pop pattern's hit on 4 lands on its tick 0.
    expect([...new Set(notes.filter((x) => x.k === 0).map((x) => x.tick))]).toEqual([0]);
    expect([...new Set(notes.filter((x) => x.k === 1).map((x) => x.tick))]).toEqual([0, 1.5 * Q, 3 * Q]);
  });

  it('strikes a chord change between pattern hits where it falls', () => {
    const score = sheet([null], { style: 'piano' });
    score.tempo = 120;
    score.parts[0].measures[0].events = [ev('q', 'C'), ev('q'), ev('q', 'F'), ev('q')];
    const notes = of(chordPlayNotes(score, [0]), 'piano');
    const at = (tick: number) => pcs(notes.filter((x) => x.tick === tick).map((x) => x.midi));
    expect(at(0)).toEqual([0, 4, 7]);
    // The pattern hit on 2& is still C, and stops at the change.
    expect(at(1.5 * Q)).toEqual([0, 4, 7]);
    expect(Math.max(...notes.filter((x) => x.tick === 1.5 * Q).map((x) => x.endTick))).toBeLessThanOrEqual(2 * Q);
    expect(at(2 * Q)).toEqual([0, 5, 9]);
  });
});

describe('styles', () => {
  it('holds block chords until the next symbol, through empty bars', () => {
    const score = sheet(['C', null, 'G']);
    const notes = chordPlayNotes(score, [0, 1, 2]);
    const c = notes.filter((x) => x.k === 0);
    expect(c.every((x) => x.endK === 2 && x.endTick === 0)).toBe(true);
    const g = notes.filter((x) => x.k === 2);
    expect(g.every((x) => x.endK === 2 && x.endTick === 4 * Q)).toBe(true);
    const t = buildTimeline(score).notes.filter((x) => x.channel === CHORDS_CHANNEL);
    expect(t.filter((x) => x.time === 0).every((x) => Math.abs(x.dur - 8) < 1e-6)).toBe(true);
  });

  it('is silent under N.C. and before the first chord', () => {
    const score = sheet([null, 'C', 'N.C.', 'F'], { style: 'piano' });
    score.tempo = 120;
    const ks = new Set(chordPlayNotes(score, [0, 1, 2, 3]).map((x) => x.k));
    expect([...ks]).toEqual([1, 3]);
    const block = sheet(['C', 'N.C.', 'F']);
    const c = chordPlayNotes(block, [0, 1, 2]).filter((x) => x.k === 0);
    expect(c.every((x) => x.endK === 1 && x.endTick === 0)).toBe(true);
  });

  it('plays nothing when off or muted, and old scores stay off', () => {
    const score = sheet(['C', 'G']);
    delete score.chordPlay;
    expect(chordPlaySettings(score).style).toBe('off');
    expect(chordPlayNotes(score, [0, 1])).toEqual([]);
    expect(buildTimeline(score).notes).toEqual([]);
    score.chordPlay = { style: 'piano', muted: true };
    expect(chordPlayNotes(score, [0, 1])).toEqual([]);
    expect(chordPlayInstruments(score)).toEqual([]);
  });

  it('plays slash bars, which are otherwise silent', () => {
    let score = sheet(['C', 'G'], { style: 'block' });
    score.parts[0].measures.forEach((m) => (m.events[0] = { ...m.events[0], pitches: [pitch('E')], measureRest: undefined } as NoteEvent));
    score.parts[0].measures.forEach((m) => (m.events = [{ ...m.events[0], base: 'w' }]));
    score = setSlashes(score, [score.parts[0].id], 0, 1, 'beat') ?? score;
    expect(score.parts[0].measures[0].slash).toBe('beat');
    const t = buildTimeline(score);
    // The written E is silent; the chords sound.
    expect(t.notes.filter((x) => x.channel !== CHORDS_CHANNEL)).toEqual([]);
    expect(t.notes.filter((x) => x.channel === CHORDS_CHANNEL).length).toBeGreaterThan(4);
  });

  it('strums with a stagger: down strokes rise, up strokes fall on the top strings', () => {
    const score = sheet(['G'], { style: 'guitar', instrument: 'guitar' });
    const notes = of(chordPlayNotes(score, [0]), 'guitar');
    const down = notes.filter((x) => x.tick === 0);
    expect(down.length).toBe(6);
    const byDelay = [...down].sort((a, b) => (a.delay ?? 0) - (b.delay ?? 0));
    expect(byDelay.map((x) => x.midi)).toEqual([...byDelay.map((x) => x.midi)].sort((a, b) => a - b));
    const up = notes.filter((x) => x.tick === 1.5 * Q);
    expect(up.length).toBe(4);
    const upOrder = [...up].sort((a, b) => (a.delay ?? 0) - (b.delay ?? 0)).map((x) => x.midi);
    expect(upOrder).toEqual([...upOrder].sort((a, b) => b - a));
    // Open G: 3 2 0 0 0 3.
    expect(byDelay.map((x) => x.midi)).toEqual([43, 47, 50, 55, 59, 67]);
  });

  it('walks the bass towards the next root in "bass and chords"', () => {
    const score = sheet(['C', 'F'], { style: 'bass' });
    score.tempo = 120;
    const notes = chordPlayNotes(score, [0, 1]);
    const bass = of(notes, 'bass').filter((x) => x.k === 0);
    expect(bass.map((x) => x.tick)).toEqual([0, 2 * Q, 3 * Q]);
    expect(bass[0].midi % 12).toBe(0);
    expect(bass[1].midi % 12).toBe(7);
    // A semitone from F.
    const f = of(notes, 'bass').find((x) => x.k === 1 && x.tick === 0)!;
    expect(f.midi % 12).toBe(5);
    expect(Math.abs(bass[2].midi - f.midi)).toBe(1);
    // The chords are off the bass: beats 2 and 4.
    expect([...new Set(of(notes, 'piano').filter((x) => x.k === 0).map((x) => x.tick))]).toEqual([Q, 3 * Q]);
    // No change ahead: the last beat stays on the fifth.
    const same = of(chordPlayNotes(sheet(['C', 'C'], { style: 'bass' }), [0, 1]), 'bass').filter((x) => x.k === 0);
    expect(same.map((x) => x.midi % 12)).toEqual([0, 7]);
  });

  it("plays a slash chord's bass note", () => {
    const notes = chordPlayNotes(sheet(['C/E'], { style: 'block', bass: true }), [0]);
    expect(of(notes, 'bass').map((x) => x.midi % 12)).toEqual([4]);
    // Without a bass, it goes under the piano voicing.
    const piano = of(chordPlayNotes(sheet(['C/E'], { style: 'block' }), [0]), 'piano').map((x) => x.midi);
    expect(Math.min(...piano) % 12).toBe(4);
  });

  it('walks a jazz bass in quarters with a chromatic approach, under swung drop-2 voicings', () => {
    const score = sheet(['Dm7', 'G7', 'Cmaj7'], { style: 'jazz' });
    const notes = chordPlayNotes(score, [0, 1, 2]);
    const bass = of(notes, 'bass');
    expect(bass.filter((x) => x.k === 0).map((x) => x.tick)).toEqual([0, Q, 2 * Q, 3 * Q]);
    expect(bass[0].midi % 12).toBe(2);
    const g = bass.find((x) => x.k === 1 && x.tick === 0)!;
    expect(g.midi % 12).toBe(7);
    expect(Math.abs(bass[3].midi - g.midi)).toBe(1);
    // Steps between: no leaps over a fifth.
    for (let i = 1; i < bass.length; i++) expect(Math.abs(bass[i].midi - bass[i - 1].midi)).toBeLessThanOrEqual(7);
    expect(notes.every((x) => x.swing)).toBe(true);
    const piano = of(notes, 'piano').filter((x) => x.k === 0);
    expect([...new Set(piano.map((x) => x.tick))]).toEqual([0, 1.5 * Q]);
    // Played swung even though the score is straight: the "and" of 2 comes two thirds through the beat.
    const t = buildTimeline(score).notes.filter((x) => x.channel === CHORDS_CHANNEL && x.midi > 50 && x.time > 0 && x.time < 2);
    expect(Math.round(t[0].time * 1000) / 1000).toBeCloseTo(1 + 2 / 3, 2);
  });

  it('walkNote and approachTo stay in the bass range', () => {
    const c = H('C7');
    for (let prev = 28; prev <= 50; prev++) {
      const w = walkNote(c, H('F'), prev, false, false);
      expect(w).toBeGreaterThanOrEqual(28);
      expect(w).toBeLessThanOrEqual(50);
      const a = approachTo(H('F'), prev);
      expect(a).toBeGreaterThanOrEqual(28);
      expect(a).toBeLessThanOrEqual(50);
    }
  });
});

describe('playback, practice and export', () => {
  it('goes through the Chords strip with sampled piano and plucked bass', () => {
    const score = sheet(['C'], { style: 'block', bass: true });
    const t = buildTimeline(score).notes;
    expect(t.every((x) => x.channel === CHORDS_CHANNEL)).toBe(true);
    expect(new Set(t.map((x) => x.instrument))).toEqual(new Set(['piano', 'double-bass']));
    expect(t.filter((x) => x.instrument === 'double-bass').every((x) => x.pizz)).toBe(true);
    expect(chordPlayInstruments(score)).toEqual(['piano', 'double-bass']);
  });

  it('strikes the chord in force when playback starts later on', () => {
    const score = sheet(['C', null, null]);
    const t = buildTimeline(score, 2).notes;
    expect(t.length).toBeGreaterThan(0);
    expect(t.every((x) => x.time === 0)).toBe(true);
    expect(pcs(t.map((x) => x.midi))).toEqual([0, 4, 7]);
  });

  it('follows loops, speed and count-in', () => {
    const score = sheet(['C', 'F', 'G', 'C'], { style: 'piano' });
    score.tempo = 120;
    const plan = practicePlan(score, 0, { ...DEFAULT_PRACTICE, loop: true, loopFrom: 1, loopTo: 2, speed: 0.5, countIn: 1 });
    const chords = plan.notes.filter((x) => x.channel === CHORDS_CHANNEL);
    expect(chords.length).toBeGreaterThan(0);
    // Two bars at half speed: 8 seconds; F first.
    expect(plan.total).toBeCloseTo(8);
    expect(pcs(chords.filter((x) => x.time < 0.01).map((x) => x.midi))).toEqual([0, 5, 9]);
    expect(chords.every((x) => x.time + x.dur <= plan.total + 1e-6)).toBe(true);
    expect(plan.preroll).toBeGreaterThan(0);
  });

  it('writes its own MIDI tracks', () => {
    const score = sheet(['C', 'G7'], { style: 'bass', instrument: 'both' });
    const smf = parseSmf(toMidi(score));
    // Conductor, the instrument, then piano, guitar and bass.
    expect(smf.tracks).toHaveLength(5);
    const name = (i: number) => {
      const e = smf.tracks[i].find((x) => x.kind === 'meta' && x.type === 0x03);
      return e && e.kind === 'meta' ? new TextDecoder().decode(e.data) : '';
    };
    expect([name(2), name(3), name(4)]).toEqual(['Chords (piano)', 'Chords (guitar)', 'Chords (bass)']);
    const ons = smf.tracks[4].filter((x) => x.kind === 'on');
    expect(ons.length).toBeGreaterThan(3);
    delete score.chordPlay;
    expect(parseSmf(toMidi(score)).tracks).toHaveLength(2);
  });
});
