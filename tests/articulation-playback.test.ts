import { describe, expect, it } from 'vitest';
import { DETACHED, LEGATO_OVERLAP, PORTATO, TENUTO_LEVEL, buildTimeline, detachesByDefault, noteClip } from '../src/audio/player';
import { partNotes, velocityFor } from '../src/io/midi';
import { TICKS_PER_QUARTER as PPQ } from '../src/model/durations';
import { newScore } from '../src/model/score';
import { slurredIds } from '../src/model/spans';
import type { NoteEvent, Pitch, Score } from '../src/model/types';

// Playback articulation: tenuto, slurs, and the slight detachment of unslurred notes on sustained
// instruments (see noteClip in src/audio/timeline.ts).

const C: Pitch = { step: 'C', alter: 0, octave: 4 };
const D: Pitch = { step: 'D', alter: 0, octave: 4 };
const E: Pitch = { step: 'E', alter: 0, octave: 4 };
const F: Pitch = { step: 'F', alter: 0, octave: 4 };

/** Four quarter notes (C D E F unless given) in bar 1 of a score for `instrument`, at 60 a minute: a second each. */
function bar(instrument: string, marks: Partial<NoteEvent>[] = [], pitches: Pitch[][] = [[C], [D], [E], [F]]): Score {
  const score = newScore({ instruments: [instrument], bars: 2, tempo: 60 });
  score.parts[0].measures[0].events = pitches.map((ps, i) => ({ id: `n${i}`, base: 'q', dots: 0, pitches: ps, ...marks[i] }));
  return score;
}

const durs = (s: Score) => buildTimeline(s).notes.map((n) => Number(n.dur.toFixed(4)));
const round = (x: number) => Number(x.toFixed(4));

describe('playback articulation', () => {
  it('detaches unslurred notes a little on sustained instruments only', () => {
    expect(durs(bar('violin'))).toEqual([DETACHED, DETACHED, DETACHED, DETACHED]);
    for (const id of ['flute', 'trumpet', 'soprano', 'cello']) expect(detachesByDefault(id), id).toBe(true);
    // Keyboards (the organ too), plucked strings and guitars, mallets and drums keep the full value.
    for (const id of ['piano', 'organ', 'accordion', 'harpsichord', 'harp', 'guitar', 'marimba', 'drum-kit', 'timpani', 'synth-pad']) {
      expect(detachesByDefault(id), id).toBe(false);
    }
    expect(durs(bar('piano'))).toEqual([1, 1, 1, 1]);
    expect(durs(bar('harp'))).toEqual([1, 1, 1, 1]);
  });

  it('holds a tenuto for its full value, a little louder', () => {
    const tenuto: Partial<NoteEvent> = { artics: ['tenuto'] };
    const violin = buildTimeline(bar('violin', [tenuto])).notes;
    expect(violin.map((n) => round(n.dur))).toEqual([1, DETACHED, DETACHED, DETACHED]);
    expect(violin[0].gain).toBeCloseTo(TENUTO_LEVEL);
    expect(violin[1].gain).toBe(1);
    const piano = buildTimeline(bar('piano', [tenuto])).notes;
    expect(piano[0]).toMatchObject({ dur: 1 });
    expect(piano[0].gain).toBeCloseTo(TENUTO_LEVEL);
    // With a staccato it is portato; with an accent, both lean on it.
    expect(durs(bar('violin', [{ artics: ['staccato', 'tenuto'] }]))[0]).toBe(PORTATO);
    expect(buildTimeline(bar('violin', [{ artics: ['accent', 'tenuto'] }])).notes[0].gain).toBeCloseTo(1.25 * TENUTO_LEVEL);
  });

  it('joins slurred notes, running a moment into the next, and lifts after the last', () => {
    // A slur from C to E: C and D join on, E (its last note) and F are detached as usual.
    const s = bar('violin', [{ slurStart: true }, {}, { slurEnd: true }]);
    expect([...slurredIds(s.parts[0], 1)]).toEqual(['n0', 'n1']);
    expect(durs(s)).toEqual([1 + LEGATO_OVERLAP, 1 + LEGATO_OVERLAP, DETACHED, DETACHED]);
    // Staccato dots under a slur: portato.
    expect(durs(bar('violin', [{ slurStart: true, artics: ['staccato'] }, { slurEnd: true }]))[0]).toBe(PORTATO);
    // On a piano, slurred notes are full length, with no overlap (it dies away by itself).
    expect(durs(bar('piano', [{ slurStart: true }, {}, { slurEnd: true }]))).toEqual([1, 1, 1, 1]);
  });

  it('does not overlap a slurred note into the same pitch or a rest', () => {
    // C C under a slur (louré): full value, but two voices of one key never sound together.
    expect(durs(bar('violin', [{ slurStart: true }, { slurEnd: true }], [[C], [C], [E], [F]])).slice(0, 2)).toEqual([1, DETACHED]);
    // A slur over a rest: the note before the rest is held, not run into the silence.
    const s = bar('violin', [{ slurStart: true }, {}, {}, { slurEnd: true }], [[C], [D], [], [F]]);
    expect(durs(s)).toEqual([1 + LEGATO_OVERLAP, 1, DETACHED]);
  });

  it('never leaves a gap inside a tie, only at the end of the tied note', () => {
    const tied = buildTimeline(bar('violin', [{ tie: true }], [[C], [C], [E], [F]])).notes;
    expect(tied.map((n) => round(n.dur))).toEqual([1 + DETACHED, DETACHED, DETACHED]);
    expect(tied[1].time).toBe(2);
    // A tie ending under a slur runs on into the next note.
    const slurred = bar('violin', [{ tie: true, slurStart: true }, {}, { slurEnd: true }], [[C], [C], [E], [F]]);
    expect(durs(slurred)).toEqual([2 + LEGATO_OVERLAP, DETACHED, DETACHED]);
  });

  it('still holds piano notes with the sustain pedal until it lifts', () => {
    const s = bar('piano', [{ pedal: 'down' }, {}, {}, { pedal: 'up' }]);
    const notes = buildTimeline(s).notes;
    expect(notes.map((n) => round(n.time + n.dur))).toEqual([3, 3, 3, 4]);
  });

  it('plays drums and pizzicato strings as before', () => {
    expect(durs(bar('drum-kit')).every((d) => d === 1)).toBe(true);
    expect(durs(bar('violin', [{ pizz: 'pizz' }]))).toEqual([1, 1, 1, 1]);
    // A glissando joins its note to the next one.
    expect(durs(bar('violin', [{ gliss: 'straight' }]))[0]).toBe(1);
  });

  it('gives the same lengths to the MIDI file, without the default detachment or overlap', () => {
    const notes = (s: Score) => partNotes(s, s.parts[0]);
    expect(notes(bar('violin')).map((n) => n.len)).toEqual([PPQ, PPQ, PPQ, PPQ]);
    expect(notes(bar('violin', [{ slurStart: true }, { slurEnd: true }])).map((n) => n.len)).toEqual([PPQ, PPQ, PPQ, PPQ]);
    const marked = notes(bar('violin', [{ artics: ['tenuto'] }, { artics: ['staccato'], slurStart: true }, { slurEnd: true }]));
    expect(marked[0].velocity).toBe(velocityFor(TENUTO_LEVEL));
    expect(marked[1].len).toBe(Math.round(PPQ * PORTATO));
    expect(noteClip({ tie: true, artics: ['staccato'] }, false, true)).toBe(1);
  });
});
