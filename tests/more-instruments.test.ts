import { describe, expect, it } from 'vitest';
import { fromMidi, GM_PROGRAMS, toMidi } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { INSTRUMENT_PACKS, packFor } from '../src/audio/samples';
import { chordShape, fretChord, isFretted, tabMode, tuningOf, tuningsFor } from '../src/model/guitar';
import { instrumentById, instrumentFromName, instrumentsByFamily, INSTRUMENTS } from '../src/model/instruments';
import { isPercussion } from '../src/model/percussion';
import { newScore, validate } from '../src/model/score';
import { INSTRUMENT_RANGES } from '../src/model/theory';
import type { Pitch, Step } from '../src/model/types';
import { toConcert, toWritten, transpositionOf } from '../src/model/written';
import { PACKS } from '../scripts/sounds.mjs';

const P = (step: Step, alter: number, octave: number): Pitch => ({ step, alter, octave });

describe('more instruments', () => {
  it('gives every pitched instrument a sample pack that exists, except the glockenspiel (synth)', () => {
    const packs = new Set(PACKS.map((p) => p.id));
    for (const [inst, pack] of Object.entries(INSTRUMENT_PACKS)) {
      expect(INSTRUMENTS.some((i) => i.id === inst), inst).toBe(true);
      expect(packs.has(pack), `${inst} → ${pack}`).toBe(true);
    }
    const synth = INSTRUMENTS.filter((i) => !packFor(i.id)).map((i) => i.id);
    expect(synth.filter((id) => !isPercussion(id))).toEqual(['glockenspiel']);
  });

  it('gives every pitched instrument a General MIDI program and a range', () => {
    for (const inst of INSTRUMENTS.filter((i) => !isPercussion(i.id))) {
      expect(GM_PROGRAMS[inst.id], inst.id).toBeGreaterThanOrEqual(0);
      expect(GM_PROGRAMS[inst.id], inst.id).toBeLessThan(128);
      expect(INSTRUMENT_RANGES[inst.id], inst.id).toBeDefined();
    }
  });

  it('lists guitars and mallets under their own headings', () => {
    const groups = Object.fromEntries(instrumentsByFamily().map((g) => [g.label, g.instruments.map((i) => i.id)]));
    expect(groups.Guitars).toContain('ukulele');
    expect(groups.Guitars).toContain('bass-guitar');
    expect(groups.Mallets).toEqual(['glockenspiel', 'xylophone', 'vibraphone', 'marimba']);
    expect(groups.Electronic).toEqual(['synth-pad', 'synth-lead']);
  });

  it('writes the new transposing instruments away from where they sound, and back', () => {
    const t = (id: string) => transpositionOf(id);
    // Alto flute in G: concert G4 is written C5.
    expect(toWritten(P('G', 0, 4), t('alto-flute'), 0)).toEqual(P('C', 0, 5));
    // Contrabassoon sounds an octave lower; recorder, xylophone and celesta an octave higher.
    expect(toWritten(P('B', -1, 0), t('contrabassoon'), 0)).toEqual(P('B', -1, 1));
    expect(toWritten(P('C', 0, 6), t('recorder'), 0)).toEqual(P('C', 0, 5));
    expect(toWritten(P('C', 0, 7), t('xylophone'), 0)).toEqual(P('C', 0, 6));
    // Soprano sax, cornet and flugelhorn in B♭.
    for (const id of ['soprano-sax', 'cornet', 'flugelhorn']) {
      const w = toWritten(P('B', -1, 4), t(id), -2);
      expect(w).toEqual(P('C', 0, 5));
      expect(toConcert(w, t(id), -2)).toEqual(P('B', -1, 4));
    }
    expect(t('euphonium')).toBeNull();
    expect(t('ukulele')).toBeNull();
  });

  it('guesses tricky part names', () => {
    const guess = (name: string) => instrumentFromName(name)?.id;
    expect(guess('Contrabassoon')).toBe('contrabassoon');
    expect(guess('Bass Trombone')).toBe('bass-trombone');
    expect(guess('Alto Flute')).toBe('alto-flute');
    expect(guess('Baritone Horn')).toBe('euphonium');
    expect(guess('Baritone')).toBe('baritone-voice');
    expect(guess('Baritone Saxophone')).toBe('baritone-sax');
    expect(guess('Mezzo-soprano')).toBe('mezzo-soprano');
    expect(guess('Soprano Saxophone')).toBe('soprano-sax');
    expect(guess('Electric Guitar (jazz)')).toBe('jazz-guitar');
    expect(guess('E-Gitarre')).toBe('electric-guitar');
    expect(guess('Acoustic Guitar (nylon)')).toBe('guitar');
    expect(guess('Acoustic Guitar (steel)')).toBe('steel-guitar');
    expect(guess('Acoustic Bass')).toBe('upright-bass');
    expect(guess('Harpsichord')).toBe('harpsichord');
    expect(guess('Harp')).toBe('harp');
    expect(guess('Electric Piano 1')).toBe('electric-piano');
    expect(guess('Piano')).toBe('piano');
    expect(guess('Flugelhorn')).toBe('flugelhorn');
    expect(guess('Horn in F')).toBe('horn');
    expect(guess('Choir')).toBe('choir');
    expect(guess('Choir Soprano')).toBe('soprano');
  });

  it('makes an organ of two braced manuals and a pedal staff', () => {
    const score = newScore({ instruments: ['organ', 'harp'], bars: 2 });
    expect(score.parts.map((p) => p.clef)).toEqual(['treble', 'bass', 'bass', 'treble', 'bass']);
    expect(new Set(score.parts.slice(0, 3).map((p) => p.group)).size).toBe(1);
    expect(validate(score)).toEqual([]);
    // A braced instrument keeps its name through MusicXML, rather than becoming a piano.
    const back = fromMusicXml(toMusicXml(score)).score;
    expect(back.parts.map((p) => p.instrument)).toEqual(['organ', 'organ', 'organ', 'harp', 'harp']);
  });

  it('round-trips new instruments through MIDI by program', () => {
    const score = newScore({ instruments: ['tuba', 'marimba', 'electric-guitar'], bars: 1 });
    for (const p of score.parts) p.measures[0].events = [{ id: p.id, base: 'w', dots: 0, pitches: [P('C', 0, p.clef === 'bass' ? 3 : 4)] }];
    const back = fromMidi(toMidi(score)).score;
    expect([...new Set(back.parts.map((p) => p.instrument))]).toEqual(['tuba', 'marimba', 'electric-guitar']);
  });

  it('shows tablature for the new guitars, and a ukulele in its re-entrant tuning', () => {
    for (const id of ['steel-guitar', 'electric-guitar', 'jazz-guitar', 'distortion-guitar', 'ukulele']) expect(isFretted(id), id).toBe(true);
    expect(tuningOf({ instrument: 'electric-guitar' }).id).toBe('standard');
    expect(tuningsFor('ukulele').map((t) => t.id)).toEqual(['uke-standard', 'uke-low-g', 'uke-d']);
    expect(tabMode({ instrument: 'ukulele', tab: 'with' })).toBe('with');
    const uke = tuningOf({ instrument: 'ukulele' });
    // Open C chord: G C E open, C on the A string's 3rd fret.
    expect(fretChord([P('G', 0, 4), P('C', 0, 4), P('E', 0, 4), P('C', 0, 5)], uke)).toEqual([
      { string: 4, fret: 0 },
      { string: 3, fret: 0 },
      { string: 2, fret: 0 },
      { string: 1, fret: 3 },
    ]);
    expect(chordShape('C', uke)?.frets).toEqual([0, 0, 0, 3]);
    expect(chordShape('G', uke)?.frets).toEqual([0, 2, 3, 2]);
    expect(chordShape('Am', uke)?.frets).toEqual([2, 0, 0, 0]);
    expect(instrumentById('ukulele').staves).toEqual([{ clef: 'treble' }]);
  });
});
