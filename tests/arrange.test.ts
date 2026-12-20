import { describe, expect, it } from 'vitest';
import {
  explode,
  explodeShare,
  invert,
  invertPitch,
  reduce,
  retrograde,
  reverseLane,
  scaleValues,
  transposeDiatonic,
  type ArrangeResult,
} from '../src/model/arrange';
import { wholeRange, type Range } from '../src/model/range';
import { newScore, pruneVoices, uid, validate } from '../src/model/score';
import { normalizeSpans } from '../src/model/spans';
import type { DurationBase, Dots, NoteEvent, Pitch, Score, Step, TupletRef } from '../src/model/types';

// --- Fixture helpers ---------------------------------------------------------------------------

/** "C4", "F#5", "Bb3". */
function pp(text: string): Pitch {
  const m = /^([A-G])(#{1,2}|b{1,2})?(-?\d)$/.exec(text);
  if (!m) throw new Error(`bad pitch ${text}`);
  const alter = !m[2] ? 0 : m[2][0] === '#' ? m[2].length : -m[2].length;
  return { step: m[1] as Step, alter, octave: Number(m[3]) };
}

/**
 * One event from "q C4", "8. E4 G4", "q -" (rest), "h C4~" (tied). Extra marks can be given.
 */
function ev(text: string, extra: Partial<NoteEvent> = {}): NoteEvent {
  const [dur, ...rest] = text.trim().split(/\s+/);
  const dots = (dur.match(/\./g)?.length ?? 0) as Dots;
  const base = dur.replace(/\./g, '') as DurationBase;
  const tie = rest.some((x) => x.endsWith('~'));
  const pitches = rest.filter((x) => x !== '-').map((x) => pp(x.replace('~', '')));
  return { id: uid(), base, dots, pitches, ...(tie ? { tie: true } : {}), ...extra };
}

/** A bar from "q C4 | q E4 G4 | h -" (events separated by |). */
const bar = (text: string): NoteEvent[] => text.split('|').map((t) => ev(t));

function tup(actual: number, normal: number, items: string[], inner?: (TupletRef | undefined)[]): NoteEvent[] {
  const ref = { id: uid(), actual, normal };
  return items.map((t, i) => ({ ...ev(t), tuplet: { ...ref }, ...(inner?.[i] ? { innerTuplets: [inner[i] as TupletRef] } : {}) }));
}

/** A score with the given instruments and bars (each staff: a list of bars, `null` = whole-bar rest). */
function score(instruments: string[], staves: (NoteEvent[] | null)[][], opts: { beats?: number; key?: number } = {}): Score {
  const bars = Math.max(...staves.map((s) => s.length), 1);
  const s = newScore({ instruments, bars, time: { beats: opts.beats ?? 4, beatType: 4 }, key: opts.key ?? 0 });
  staves.forEach((barsOf, i) => barsOf.forEach((events, m) => events && (s.parts[i].measures[m].events = events)));
  expect(validate(s)).toEqual([]);
  return s;
}

/** Text of a voice: "q C4 | q E4G4 | h -" with ties "~" and tuplets "³". */
function txt(events: NoteEvent[] | undefined): string {
  if (!events) return 'none';
  return events
    .map((e) => {
      if (e.measureRest) return 'R';
      const ps = e.pitches.length ? e.pitches.map((p) => `${p.step}${p.alter > 0 ? '#'.repeat(p.alter) : 'b'.repeat(-p.alter)}${p.octave}`).join('') : '-';
      return `${e.base}${'.'.repeat(e.dots)} ${ps}${e.tie ? '~' : ''}${e.tuplet ? `(${e.tuplet.actual})` : ''}`;
    })
    .join(' | ');
}

function ok(res: ArrangeResult | string): ArrangeResult {
  if (typeof res === 'string') throw new Error(res);
  const tidy = pruneVoices(normalizeSpans(res.score));
  expect(validate(tidy)).toEqual([]);
  return { ...res, score: tidy };
}

const range = (s: Score, partIdx: number[], fromBar: number, toBar: number, extra: Partial<Range> = {}): Range => ({
  fromBar,
  fromTick: 0,
  toBar,
  toTick: 4 * 10080,
  partIds: partIdx.map((i) => s.parts[i].id),
  ...extra,
});

const v1 = (s: Score, part: number, m: number) => txt(s.parts[part].measures[m].events);
const v2 = (s: Score, part: number, m: number) => txt(s.parts[part].measures[m].voice2);

// --- Explode ---------------------------------------------------------------------------------------

describe('explodeShare', () => {
  it('gives one note each when the counts match', () => {
    expect([0, 1, 2].map((j) => explodeShare(3, 3, j))).toEqual([[0], [1], [2]]);
  });
  it('doubles notes when there are fewer notes than staves', () => {
    expect([0, 1, 2, 3].map((j) => explodeShare(2, 4, j))).toEqual([[0], [0], [1], [1]]);
    expect([0, 1, 2, 3].map((j) => explodeShare(1, 4, j))).toEqual([[0], [0], [0], [0]]);
    expect([0, 1, 2, 3].map((j) => explodeShare(3, 4, j))).toEqual([[0], [0], [1], [2]]);
  });
  it('stacks extra notes on the upper staves', () => {
    expect([0, 1].map((j) => explodeShare(5, 2, j))).toEqual([[0, 1, 2], [3, 4]]);
    expect([0, 1, 2].map((j) => explodeShare(4, 3, j))).toEqual([[0, 1], [2], [3]]);
  });
  it('gives nothing for a rest', () => {
    expect(explodeShare(0, 3, 1)).toEqual([]);
  });
});

describe('explode', () => {
  const chords = () => score(['flute', 'oboe', 'clarinet', 'bassoon'], [[bar('q C4 E4 G4 C5 | q D4 F4 A4 B4 | h C4 E4 G4 C5')], [null], [null], [null]]);

  it('spreads four-note chords over four staves, top down', () => {
    const s = chords();
    const res = ok(explode(s, range(s, [0, 1, 2, 3], 0, 0), s.parts.map((p) => p.id)));
    expect(v1(res.score, 0, 0)).toBe('q C5 | q B4 | h C5');
    expect(v1(res.score, 1, 0)).toBe('q G4 | q A4 | h G4');
    expect(v1(res.score, 2, 0)).toBe('q E4 | q F4 | h E4');
    expect(v1(res.score, 3, 0)).toBe('q C4 | q D4 | h C4');
    expect(res.report).toBeUndefined();
  });

  it('doubles when the chord has fewer notes than staves', () => {
    const s = score(['flute', 'oboe', 'clarinet', 'bassoon'], [[bar('w C4 G4')], [null], [null], [null]]);
    const res = ok(explode(s, range(s, [0], 0, 0), s.parts.map((p) => p.id)));
    expect([0, 1, 2, 3].map((i) => v1(res.score, i, 0))).toEqual(['w G4', 'w G4', 'w C4', 'w C4']);
  });

  it('stacks extra notes as chords and says so', () => {
    const s = score(['flute', 'oboe'], [[bar('w C4 E4 G4')], [null]]);
    const res = ok(explode(s, range(s, [0, 1], 0, 0), s.parts.map((p) => p.id)));
    expect(v1(res.score, 0, 0)).toBe('w E4G4');
    expect(v1(res.score, 1, 0)).toBe('w C4');
    expect(res.report).toMatch(/stacked/);
  });

  it('keeps rests, ties and articulations, and lyrics on the top staff only', () => {
    const s = score(['flute', 'oboe'], [[[ev('h -'), ev('h C4 E4~', { artics: ['accent'], lyric: { text: 'la' } })], [ev('h C4 E4'), ev('h -')]], [null, null]]);
    const res = ok(explode(s, range(s, [0, 1], 0, 1), s.parts.map((p) => p.id)));
    expect(v1(res.score, 0, 0)).toBe('h - | h E4~');
    expect(v1(res.score, 1, 0)).toBe('h - | h C4~');
    expect(v1(res.score, 1, 1)).toBe('h C4 | h -');
    const top = res.score.parts[0].measures[0].events[1];
    const low = res.score.parts[1].measures[0].events[1];
    expect(top.artics).toEqual(['accent']);
    expect(low.artics).toEqual(['accent']);
    expect(top.lyric?.text).toBe('la');
    expect(low.lyric).toBeUndefined();
  });

  it('explodes tuplets member by member', () => {
    const s = score(['flute', 'oboe'], [[[...tup(3, 2, ['8 C4 E4', '8 D4 F4', '8 E4 G4']), ev('q -'), ev('h -')]], [null]]);
    const res = ok(explode(s, range(s, [0, 1], 0, 0), s.parts.map((p) => p.id)));
    expect(v1(res.score, 0, 0)).toBe('8 E4(3) | 8 F4(3) | 8 G4(3) | q - | h -');
    expect(v1(res.score, 1, 0)).toBe('8 C4(3) | 8 D4(3) | 8 E4(3) | q - | h -');
  });

  it('explodes grace notes too', () => {
    const s = score(['flute', 'oboe'], [[[ev('w C4 E4', { graces: [{ id: 'g', base: '8', pitches: [pp('D4'), pp('F4')], slash: true }] })]], [null]]);
    const res = ok(explode(s, range(s, [0, 1], 0, 0), s.parts.map((p) => p.id)));
    expect(res.score.parts[0].measures[0].events[0].graces?.[0].pitches).toEqual([pp('F4')]);
    expect(res.score.parts[1].measures[0].events[0].graces?.[0].pitches).toEqual([pp('D4')]);
  });

  it('replaces what was on the target staves and leaves other bars alone', () => {
    const s = score(['flute', 'oboe'], [[bar('w C4 E4'), bar('w D4')], [bar('w A3'), bar('w B3')]]);
    const res = ok(explode(s, range(s, [0], 0, 0), s.parts.map((p) => p.id)));
    expect(v1(res.score, 1, 0)).toBe('w C4');
    expect(v1(res.score, 1, 1)).toBe('w B3');
    expect(v1(res.score, 0, 1)).toBe('w D4');
  });

  it('can explode onto other staves only, keeping the original', () => {
    const s = score(['piano', 'flute', 'oboe'], [[bar('w C4 E4')], [null], [null], [null]]);
    const res = ok(explode(s, range(s, [0], 0, 0), [s.parts[2].id, s.parts[3].id]));
    expect(v1(res.score, 0, 0)).toBe('w C4E4');
    expect(v1(res.score, 2, 0)).toBe('w E4');
    expect(v1(res.score, 3, 0)).toBe('w C4');
    expect(res.range.partIds).toHaveLength(4);
  });

  it('explodes voice 2 into voice 2', () => {
    const s = score(['flute', 'oboe'], [[bar('w E5 G5')], [null]]);
    s.parts[0].measures[0].voice2 = bar('w C4 E4');
    const res = ok(explode(s, range(s, [0, 1], 0, 0), s.parts.map((p) => p.id)));
    expect(v2(res.score, 0, 0)).toBe('w E4');
    expect(v2(res.score, 1, 0)).toBe('w C4');
    expect(v1(res.score, 1, 0)).toBe('w E5');
  });

  it('keeps concert pitch for transposing instruments', () => {
    const s = score(['flute', 'clarinet'], [[bar('w C4 E4')], [null]]);
    const res = ok(explode(s, range(s, [0, 1], 0, 0), s.parts.map((p) => p.id)));
    expect(v1(res.score, 1, 0)).toBe('w C4');
  });

  it('refuses with no notes or no targets', () => {
    const s = score(['flute', 'oboe'], [[null], [null]]);
    expect(typeof explode(s, range(s, [0, 1], 0, 0), s.parts.map((p) => p.id))).toBe('string');
    const t = score(['flute', 'oboe'], [[bar('w C4')], [null]]);
    expect(explode(t, range(t, [0], 0, 0), [])).toMatch(/Choose/);
  });
});

// --- Reduce ----------------------------------------------------------------------------------------

describe('reduce', () => {
  it('merges the same rhythm into chords', () => {
    const s = score(['flute', 'oboe', 'piano'], [[bar('h E5 | h F5')], [bar('h C5 | h A4')], [null], [null]]);
    const res = ok(reduce(s, range(s, [0, 1], 0, 0), [s.parts[2].id]));
    expect(v1(res.score, 2, 0)).toBe('h C5E5 | h A4F5');
    expect(res.score.parts[2].measures[0].voice2).toBeUndefined();
    expect(res.report).toBeUndefined();
  });

  it('puts a second rhythm in voice 2, the higher line in voice 1', () => {
    const s = score(['flute', 'cello', 'piano'], [[bar('q E5 | q F5 | q G5 | q A5')], [bar('w C3')], [null], [null]]);
    const res = ok(reduce(s, range(s, [0, 1], 0, 0), [s.parts[2].id]));
    expect(v1(res.score, 2, 0)).toBe('q E5 | q F5 | q G5 | q A5');
    expect(v2(res.score, 2, 0)).toBe('w C3');
  });

  it('fills one line\'s rests with another line\'s notes in the same voice', () => {
    const s = score(['flute', 'oboe', 'piano'], [[bar('h E5 | h -')], [bar('h - | h C5')], [null], [null]]);
    const res = ok(reduce(s, range(s, [0, 1], 0, 0), [s.parts[2].id]));
    expect(v1(res.score, 2, 0)).toBe('h E5 | h C5');
    expect(res.score.parts[2].measures[0].voice2).toBeUndefined();
  });

  it('approximates a third rhythm and reports it', () => {
    const s = score(['flute', 'oboe', 'clarinet', 'piano'], [[bar('q E5 | q F5 | q G5 | q A5')], [bar('w C3')], [bar('h. G4 | q -')], [null], [null]]);
    const res = ok(reduce(s, range(s, [0, 1, 2], 0, 0), [s.parts[3].id]));
    expect(res.report).toMatch(/1 note in a third rhythm/);
    const all = [v1(res.score, 3, 0), v2(res.score, 3, 0)].join(' ');
    expect(all).toContain('G4');
  });

  it('splits between the two piano staves at middle C', () => {
    const s = score(['flute', 'cello', 'piano'], [[bar('w E5')], [bar('w C3 G3')], [null], [null]]);
    const res = ok(reduce(s, range(s, [0, 1], 0, 0), [s.parts[2].id, s.parts[3].id]));
    expect(v1(res.score, 2, 0)).toBe('w E5');
    expect(v1(res.score, 3, 0)).toBe('w C3G3');
  });

  it('removes unisons and keeps ties', () => {
    const s = score(['flute', 'oboe', 'piano'], [[bar('w C5~'), bar('w C5')], [bar('w C5~'), bar('w C5')], [null], [null]]);
    const res = ok(reduce(s, range(s, [0, 1], 0, 1), [s.parts[2].id]));
    expect(v1(res.score, 2, 0)).toBe('w C5~');
    expect(v1(res.score, 2, 1)).toBe('w C5');
  });

  it('merges matching tuplets into tuplet chords', () => {
    const t = () => [...tup(3, 2, ['8 C5', '8 D5', '8 E5']), ev('q -'), ev('h -')];
    const s = score(['flute', 'oboe', 'piano'], [[t()], [t().map((e) => ({ ...e, pitches: e.pitches.map((p) => ({ ...p, octave: 4 })) }))], [null], [null]]);
    const res = ok(reduce(s, range(s, [0, 1], 0, 0), [s.parts[2].id]));
    expect(v1(res.score, 2, 0)).toBe('8 C4C5(3) | 8 D4D5(3) | 8 E4E5(3) | q - | h -');
  });

  it('reduces onto one of its own staves', () => {
    const s = score(['flute', 'oboe'], [[bar('w E5')], [bar('w C5')]]);
    const res = ok(reduce(s, range(s, [0, 1], 0, 0), [s.parts[0].id]));
    expect(v1(res.score, 0, 0)).toBe('w C5E5');
    expect(v1(res.score, 1, 0)).toBe('w C5');
  });

  it('takes the voices of every staff', () => {
    const s = score(['flute', 'piano'], [[bar('w E5')], [null], [null]]);
    s.parts[0].measures[0].voice2 = bar('w C5');
    const res = ok(reduce(s, range(s, [0], 0, 0), [s.parts[1].id]));
    expect(v1(res.score, 1, 0)).toBe('w C5E5');
  });
});

// --- Invert ------------------------------------------------------------------------------------------

describe('invert', () => {
  it('mirrors diatonically around the first note', () => {
    const s = score(['flute'], [[bar('q C5 | q D5 | q E5 | q G5')]]);
    const res = ok(invert(s, range(s, [0], 0, 0), { around: 'first', diatonic: true }));
    expect(v1(res.score, 0, 0)).toBe('q C5 | q B4 | q A4 | q F4');
  });

  it('mirrors chromatically around the first note', () => {
    const s = score(['flute'], [[bar('q C5 | q D5 | q E5 | q G5')]]);
    const res = ok(invert(s, range(s, [0], 0, 0), { around: 'first', diatonic: false }));
    expect(v1(res.score, 0, 0)).toBe('q C5 | q Bb4 | q Ab4 | q F4');
  });

  it('mirrors around a chosen pitch', () => {
    const s = score(['flute'], [[bar('h C5 | h E5')]]);
    const res = ok(invert(s, range(s, [0], 0, 0), { around: pp('E5'), diatonic: true }));
    expect(v1(res.score, 0, 0)).toBe('h G5 | h E5');
  });

  it('turns a raised note into a lowered one diatonically', () => {
    expect(invertPitch(pp('F#4'), pp('E4'), { diatonic: true, key: 0, pivotKey: 0 })).toEqual(pp('Db4'));
    expect(invertPitch(pp('Eb4'), pp('Eb4'), { diatonic: true, key: 0, pivotKey: 0 })).toEqual(pp('Eb4'));
  });

  it('stays in the key signature', () => {
    // G major: G A B inverted around G: G F# E.
    const s = score(['flute'], [[bar('q G4 | q A4 | h B4')]], { key: 1 });
    const res = ok(invert(s, range(s, [0], 0, 0), { around: 'first', diatonic: true }));
    expect(v1(res.score, 0, 0)).toBe('q G4 | q F#4 | h E4');
  });

  it('inverts chords, grace notes and each staff around its own first note', () => {
    const s = score(['flute', 'cello'], [[[ev('h C5 E5', { graces: [{ id: 'g', base: '8', pitches: [pp('F5')] }] }), ev('h D5')]], [bar('h C3 | h D3')]]);
    const res = ok(invert(s, range(s, [0, 1], 0, 0), { around: 'first', diatonic: true }));
    expect(v1(res.score, 0, 0)).toBe('h E5G5 | h F5');
    expect(res.score.parts[0].measures[0].events[0].graces?.[0].pitches).toEqual([pp('D5')]);
    expect(v1(res.score, 1, 0)).toBe('h C3 | h B2');
  });

  it('refuses notes that go out of range', () => {
    const s = score(['flute'], [[bar('h C8 | h C1')]]);
    expect(invert(s, range(s, [0], 0, 0), { around: 'first', diatonic: false })).toMatch(/too high or too low/);
  });
});

// --- Retrograde ----------------------------------------------------------------------------------------

describe('retrograde', () => {
  it('reverses pitches only, keeping the rhythm', () => {
    const s = score(['flute'], [[bar('h C5 | q D5 | q E5')]]);
    const res = ok(retrograde(s, range(s, [0], 0, 0), false));
    expect(v1(res.score, 0, 0)).toBe('h E5 | q D5 | q C5');
  });

  it('treats tied notes as one note for pitches only', () => {
    const s = score(['flute'], [[bar('h C5~ | q C5 | q E5')]]);
    const res = ok(retrograde(s, range(s, [0], 0, 0), false));
    expect(v1(res.score, 0, 0)).toBe('h E5~ | q E5 | q C5');
  });

  it('reverses pitches and rhythm', () => {
    const s = score(['flute'], [[bar('h C5 | q D5 | q E5')]]);
    const res = ok(retrograde(s, range(s, [0], 0, 0), true));
    expect(v1(res.score, 0, 0)).toBe('q E5 | q D5 | h C5');
  });

  it('keeps rests in their mirrored places', () => {
    const s = score(['flute'], [[bar('q - | q C5 | h D5')]]);
    const res = ok(retrograde(s, range(s, [0], 0, 0), true));
    expect(v1(res.score, 0, 0)).toBe('h D5 | q C5 | q -');
  });

  it('moves ties across the barline the other way', () => {
    const s = score(['flute'], [[bar('h. C5 | q E5~'), bar('h E5 | h G5')]]);
    const res = ok(retrograde(s, range(s, [0], 0, 1), true));
    expect(v1(res.score, 0, 0)).toBe('h G5 | h E5~');
    expect(v1(res.score, 0, 1)).toBe('q E5 | h. C5');
  });

  it('turns slurs and hairpins round', () => {
    const notes = reverseLane(
      [
        { at: 0, len: 10080, pitches: [pp('C5')], slurStart: true, hairpinStart: 'cresc' },
        { at: 10080, len: 10080, pitches: [pp('D5')], slurEnd: true, hairpinEnd: true, gliss: 'straight' },
        { at: 20160, len: 10080, pitches: [pp('E5')] },
      ],
      30240,
    );
    expect(notes.map((n) => n.pitches[0].step).join('')).toBe('EDC');
    expect(notes[1]).toMatchObject({ slurStart: true, hairpinStart: 'dim' });
    expect(notes[2]).toMatchObject({ slurEnd: true, hairpinEnd: true });
    // The glissando from D to E now leaves E for D.
    expect(notes[0].gliss).toBe('straight');
    expect(notes[1].gliss).toBeUndefined();
  });

  it('moves a glissando to the note it now leaves from', () => {
    const notes = reverseLane(
      [
        { at: 0, len: 10080, pitches: [pp('C5')], gliss: 'wavy' },
        { at: 10080, len: 10080, pitches: [pp('G5')] },
      ],
      20160,
    );
    expect(notes[0]).toMatchObject({ gliss: 'wavy' });
    expect(notes[0].pitches[0].step).toBe('G');
    expect(notes[1].gliss).toBeUndefined();
  });

  it('reverses a tuplet inside itself', () => {
    const s = score(['flute'], [[[...tup(3, 2, ['8 C5', '8 D5', '8 E5']), ev('q -'), ev('h G5')]]]);
    const res = ok(retrograde(s, range(s, [0], 0, 0), true));
    expect(v1(res.score, 0, 0)).toBe('h G5 | q - | 8 E5(3) | 8 D5(3) | 8 C5(3)');
  });

  it('reverses nested tuplets', () => {
    const inner = { id: uid(), actual: 3, normal: 2 };
    const s = score(['flute'], [[[...tup(5, 4, ['8 C5', '8 D5', '16 E5', '16 F5', '16 G5', '8 A5', '8 B5'], [undefined, undefined, inner, inner, inner]), ev('h -')]]]);
    expect(validate(s)).toEqual([]);
    const res = ok(retrograde(s, range(s, [0], 0, 0), true));
    const evs = res.score.parts[0].measures[0].events;
    expect(evs.filter((e) => e.pitches.length).map((e) => e.pitches[0].step).join('')).toBe('BAGFEDC');
    expect(evs.filter((e) => e.innerTuplets?.length).length).toBe(3);
  });

  it('reverses each voice on its own', () => {
    const s = score(['flute'], [[bar('h C5 | h D5')]]);
    s.parts[0].measures[0].voice2 = bar('q C4 | h. E4');
    const res = ok(retrograde(s, range(s, [0], 0, 0), true));
    expect(v1(res.score, 0, 0)).toBe('h D5 | h C5');
    expect(v2(res.score, 0, 0)).toBe('h. E4 | q C4');
  });
});

// --- Double and halve ------------------------------------------------------------------------------------

describe('double and halve note values', () => {
  it('doubles values and inserts bars after the passage', () => {
    const s = score(['flute'], [[bar('q C5 | q D5 | h E5'), bar('w G5')]]);
    const res = ok(scaleValues(s, range(s, [0], 0, 0), 2));
    expect(res.score.bars).toHaveLength(3);
    expect(v1(res.score, 0, 0)).toBe('h C5 | h D5');
    expect(v1(res.score, 0, 1)).toBe('w E5');
    expect(v1(res.score, 0, 2)).toBe('w G5');
    expect(res.report).toMatch(/1 bar added/);
    expect(res.range).toMatchObject({ fromBar: 0, toBar: 1 });
  });

  it('keeps dotted values dotted and ties over barlines', () => {
    const s = score(['flute'], [[bar('q. C5 | 8 D5 | h E5')]]);
    const res = ok(scaleValues(s, range(s, [0], 0, 0), 2));
    expect(v1(res.score, 0, 0)).toBe('h. C5 | q D5');
    expect(v1(res.score, 0, 1)).toBe('w E5');
  });

  it('gives other staves empty bars when doubling only some', () => {
    const s = score(['flute', 'oboe'], [[bar('w C5'), bar('w D5')], [bar('w E4'), bar('w F4')]]);
    const res = ok(scaleValues(s, range(s, [0], 0, 0), 2));
    expect(v1(res.score, 0, 0)).toBe('w C5~');
    expect(v1(res.score, 0, 1)).toBe('w C5');
    expect(v1(res.score, 1, 1)).toBe('R');
    expect(v1(res.score, 1, 2)).toBe('w F4');
  });

  it('halves values and removes emptied bars when every staff is selected', () => {
    const s = score(['flute'], [[bar('w C5'), bar('w D5'), bar('w G5')]]);
    const res = ok(scaleValues(s, range(s, [0], 0, 1), 0.5));
    expect(res.score.bars).toHaveLength(2);
    expect(v1(res.score, 0, 0)).toBe('h C5 | h D5');
    expect(v1(res.score, 0, 1)).toBe('w G5');
    expect(res.report).toMatch(/1 bar removed/);
  });

  it('leaves rests when halving only some staves', () => {
    const s = score(['flute', 'oboe'], [[bar('w C5'), bar('w D5')], [bar('w E4'), bar('w F4')]]);
    const res = ok(scaleValues(s, range(s, [0], 0, 1), 0.5));
    expect(res.score.bars).toHaveLength(2);
    expect(v1(res.score, 0, 0)).toBe('h C5 | h D5');
    expect(v1(res.score, 0, 1)).toBe('R');
    expect(v1(res.score, 1, 1)).toBe('w F4');
    expect(res.report).toMatch(/rests/);
  });

  it('moves the rest of the last bar along', () => {
    const s = score(['flute'], [[bar('h C5 | h G5'), bar('w A5')]]);
    const res = ok(scaleValues(s, { ...range(s, [0], 0, 0), toTick: 2 * 10080 }, 2));
    expect(v1(res.score, 0, 0)).toBe('w C5');
    expect(v1(res.score, 0, 1)).toBe('h G5 | h -');
    expect(v1(res.score, 0, 2)).toBe('w A5');
  });

  it('halves tuplets by their written values', () => {
    const s = score(['flute'], [[[...tup(3, 2, ['q C5', 'q D5', 'q E5']), ev('h G5')]]]);
    const res = ok(scaleValues(s, range(s, [0], 0, 0), 0.5));
    expect(v1(res.score, 0, 0)).toBe('8 C5(3) | 8 D5(3) | 8 E5(3) | q G5 | h -');
  });

  it('halves 32nd notes to 64ths, and refuses to halve 64th notes', () => {
    const s = score(['flute'], [[bar('32 C5 | 32 D5 | 16 E5 | q. - | h -')]]);
    const res = ok(scaleValues(s, range(s, [0], 0, 0), 0.5));
    expect(v1(res.score, 0, 0)).toMatch(/^64 C5 \| 64 D5 \| 32 E5 /);
    const t = score(['flute'], [[bar('64 C5 | 64 D5 | 32 E5 | 16 - | q. - | h -')]]);
    expect(scaleValues(t, range(t, [0], 0, 0), 0.5)).toMatch(/64th/);
  });

  it('keeps marks and lyrics on the notes', () => {
    const s = score(['flute'], [[[ev('h C5', { lyric: { text: 'sing' }, dynamic: 'p' }), ev('h D5', { artics: ['staccato'] })]]]);
    const res = ok(scaleValues(s, range(s, [0], 0, 0), 2));
    expect(res.score.parts[0].measures[0].events[0]).toMatchObject({ lyric: { text: 'sing' }, dynamic: 'p' });
    expect(res.score.parts[0].measures[1].events[0].artics).toEqual(['staccato']);
  });

  it('doubles every voice', () => {
    const s = score(['flute'], [[bar('h C5 | h D5')]]);
    s.parts[0].measures[0].voice2 = bar('w C4');
    const res = ok(scaleValues(s, range(s, [0], 0, 0), 2));
    expect(v2(res.score, 0, 0)).toBe('w C4~');
    expect(v2(res.score, 0, 1)).toBe('w C4');
  });

  it('double then halve gives the passage back', () => {
    const s = score(['flute'], [[bar('q C5 | 8 D5 | 8 E5 | h F5'), bar('w G5')]]);
    const d = ok(scaleValues(s, wholeRange(s), 2));
    const h = ok(scaleValues(d.score, d.range, 0.5));
    expect(h.score.bars).toHaveLength(2);
    expect(v1(h.score, 0, 0)).toBe('q C5 | 8 D5 | 8 E5 | h F5');
    expect(v1(h.score, 0, 1)).toBe('w G5');
  });
});

// --- Diatonic transposition ---------------------------------------------------------------------------------

describe('diatonic transposition', () => {
  it('moves by steps of the key', () => {
    const s = score(['flute'], [[bar('q B4 | q C5 | h E5')]], { key: 1 });
    const res = ok(transposeDiatonic(s, range(s, [0], 0, 0), 1));
    expect(v1(res.score, 0, 0)).toBe('q C5 | q D5 | h F#5');
    const down = ok(transposeDiatonic(s, range(s, [0], 0, 0), -2));
    expect(v1(down.score, 0, 0)).toBe('q G4 | q A4 | h C5');
  });

  it('says when there is nothing to move', () => {
    const s = score(['flute'], [[null]]);
    expect(transposeDiatonic(s, range(s, [0], 0, 0), 1)).toMatch(/no notes/);
  });
});

describe('reduce onto two staves', () => {
  it('puts a lone line of a staff in voice 1, and keeps chord symbols on rests', () => {
    const s = score(['flute', 'cello', 'piano'], [[[ev('h -', { chordSymbol: 'C' }), ev('q E5'), ev('q F5')]], [bar('w C3')], [null], [null]]);
    const res = ok(reduce(s, range(s, [0, 1], 0, 0), [s.parts[2].id, s.parts[3].id]));
    expect(v1(res.score, 2, 0)).toBe('h - | q E5 | q F5');
    expect(res.score.parts[2].measures[0].events[0].chordSymbol).toBe('C');
    expect(v1(res.score, 3, 0)).toBe('w C3');
    expect(res.score.parts[3].measures[0].voice2).toBeUndefined();
    expect(res.score.parts[2].measures[0].voice2).toBeUndefined();
  });

  it('orders two lines on one staff by pitch', () => {
    const s = score(['cello', 'bassoon', 'piano'], [[bar('w C3')], [bar('h E3 | h F3')], [null], [null]]);
    const res = ok(reduce(s, range(s, [0, 1], 0, 0), [s.parts[2].id, s.parts[3].id]));
    expect(v1(res.score, 3, 0)).toBe('h E3 | h F3');
    expect(v2(res.score, 3, 0)).toBe('w C3');
    expect(v1(res.score, 2, 0)).toBe('R');
  });
});

describe('more edge cases', () => {
  it('halving part of a bar moves the rest of the bar up', () => {
    const s = score(['flute'], [[bar('h C5 | h G5'), bar('w A5')]]);
    const res = ok(scaleValues(s, { ...range(s, [0], 0, 0), toTick: 2 * 10080 }, 0.5));
    expect(v1(res.score, 0, 0)).toBe('q C5 | h G5 | q -');
    expect(v1(res.score, 0, 1)).toBe('w A5');
  });

  it('doubles in 3/4, adding whole bars', () => {
    const s = score(['flute'], [[bar('q C5 | q D5 | q E5'), bar('h. G5')]], { beats: 3 });
    const res = ok(scaleValues(s, { ...range(s, [0], 0, 0), toTick: 3 * 10080 }, 2));
    expect(res.score.bars).toHaveLength(3);
    expect(v1(res.score, 0, 0)).toBe('h C5 | q D5~');
    expect(v1(res.score, 0, 1)).toBe('q D5 | h E5');
    expect(v1(res.score, 0, 2)).toBe('h. G5');
  });

  it('retrograde keeps grace notes with their notes', () => {
    const s = score(['flute'], [[[ev('h C5', { graces: [{ id: 'g', base: '8', pitches: [pp('D5')] }] }), ev('h E5')]]]);
    const res = ok(retrograde(s, range(s, [0], 0, 0), true));
    expect(v1(res.score, 0, 0)).toBe('h E5 | h C5');
    expect(res.score.parts[0].measures[0].events[1].graces?.[0].pitches).toEqual([pp('D5')]);
  });

  it('retrograde of pitches leaves a tie into the passage alone', () => {
    const s = score(['flute'], [[bar('w C5~'), bar('h C5 | h E5')]]);
    const res = ok(retrograde(s, range(s, [0], 1, 1), false));
    // The tied C carries on as the first note of the passage, which now takes E: the tie goes.
    expect(v1(res.score, 0, 1)).toBe('h E5 | h C5');
    expect(v1(res.score, 0, 0)).toBe('w C5');
  });

  it('invert keeps rests, lyrics and marks', () => {
    const s = score(['flute'], [[[ev('q C5', { lyric: { text: 'a' } }), ev('q -'), ev('h E5', { dynamic: 'f' })]]]);
    const res = ok(invert(s, range(s, [0], 0, 0), { around: 'first', diatonic: true }));
    expect(v1(res.score, 0, 0)).toBe('q C5 | q - | h A4');
    expect(res.score.parts[0].measures[0].events[0].lyric?.text).toBe('a');
    expect(res.score.parts[0].measures[0].events[2].dynamic).toBe('f');
  });

  it('works on one voice of a passage only', () => {
    const s = score(['flute'], [[bar('h C5 | h D5')]]);
    s.parts[0].measures[0].voice2 = bar('q C4 | h. E4');
    const res = ok(retrograde(s, range(s, [0], 0, 0, { voice: 2 }), true));
    expect(v1(res.score, 0, 0)).toBe('h C5 | h D5');
    expect(v2(res.score, 0, 0)).toBe('h. E4 | q C4');
  });
});
