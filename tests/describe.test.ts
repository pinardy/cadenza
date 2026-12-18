import { describe, expect, it } from 'vitest';
import { newScore } from '../src/model/score';
import type { NoteEvent, Score } from '../src/model/types';
import { describeSelection, eventWords, spokenPitch } from '../src/ui/describe';

function ev(id: string, patch: Partial<NoteEvent> = {}): NoteEvent {
  return { id, base: 'q', dots: 0, pitches: [], ...patch };
}

/** One violin bar of four quarters: C5, F#5 (forte, staccato), a rest, and a Bb4–D5 chord. */
function violin(): Score {
  const score = newScore({ title: 'Test', instruments: ['violin', 'piano'], bars: 2 });
  score.parts[0].measures[0].events = [
    ev('a', { pitches: [{ step: 'C', alter: 0, octave: 5 }] }),
    ev('b', { pitches: [{ step: 'F', alter: 1, octave: 5 }], dynamic: 'f', artics: ['staccato'], slurStart: true }),
    ev('c'),
    ev('d', { pitches: [{ step: 'B', alter: -1, octave: 4 }, { step: 'D', alter: 0, octave: 5 }], tie: true }),
  ];
  return score;
}

describe('screen-reader description of the selection', () => {
  it('says pitches in words', () => {
    expect(spokenPitch({ step: 'F', alter: 1, octave: 5 })).toBe('F sharp 5');
    expect(spokenPitch({ step: 'B', alter: -1, octave: 3 })).toBe('B flat 3');
    expect(spokenPitch({ step: 'E', alter: -2, octave: 4 })).toBe('E double flat 4');
    expect(spokenPitch({ step: 'C', alter: 0, octave: 4 })).toBe('C 4');
  });

  it('names the place, the note and the instrument', () => {
    const score = violin();
    const at = (eventId: string) => describeSelection({ score, selection: { partId: score.parts[0].id, eventId } });
    expect(at('a')).toBe('Bar 1, beat 1: C 5, quarter note, Violin.');
    expect(at('b')).toBe('Bar 1, beat 2: F sharp 5, quarter note, dynamic forte, slur starts, staccato, Violin.');
    expect(at('c')).toBe('Bar 1, beat 3: quarter rest, Violin.');
    // Chords from the top down, as read on the page.
    expect(at('d')).toBe('Bar 1, beat 4: chord D 5, B flat 4, quarter note, tied, Violin.');
  });

  it('tells the staves of a piano apart and says whole-bar rests', () => {
    const score = violin();
    const lower = score.parts[2];
    const text = describeSelection({ score, selection: { partId: lower.id, eventId: lower.measures[1].events[0].id } });
    expect(text).toBe('Bar 2: whole-bar rest, Piano, lower staff.');
  });

  it('describes passages and an empty selection', () => {
    const score = violin();
    expect(describeSelection({ score, selection: null })).toBe('Nothing selected.');
    const range = { fromBar: 0, fromTick: 0, toBar: 1, toTick: 0, partIds: [score.parts[0].id] };
    expect(describeSelection({ score, selection: null, range })).toBe('Bars 1–2 selected, Violin.');
    expect(describeSelection({ score, selection: null, range: { ...range, partIds: score.parts.map((p) => p.id) } })).toBe('Bars 1–2 selected on 3 staves.');
  });

  it('reads text and values on an event', () => {
    expect(eventWords(ev('x', { base: 'h', dots: 1, pitches: [{ step: 'G', alter: 0, octave: 4 }], lyric: { text: 'Joy,', hyphen: true }, chordSymbol: 'G7' }))).toBe(
      'G 4, dotted half note, chord symbol G7, lyric Joy hyphen',
    );
    expect(eventWords(ev('y', { base: '8', dots: 0, tuplet: { id: 't', actual: 3, normal: 2 } }))).toBe('eighth rest, triplet');
  });
});
