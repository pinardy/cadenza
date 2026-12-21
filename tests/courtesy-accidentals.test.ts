import { beforeAll, describe, expect, it, vi } from 'vitest';
import { barReminders, courtesyReminders, cycleCourtesy, cycleCourtesyRange, nextCourtesy } from '../src/model/accidentals';
import { newScore } from '../src/model/score';
import type { NoteEvent, Pitch, Score } from '../src/model/types';
import { engrave } from '../src/render/engrave';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { buildTimeline } from '../src/audio/timeline';

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const P = (step: Pitch['step'], alter: number, octave: number, extra: Partial<Pitch> = {}): Pitch => ({ step, alter, octave, ...extra });
let n = 0;
const q = (pitches: Pitch[], extra: Partial<NoteEvent> = {}): NoteEvent => ({ id: `e${++n}`, base: 'q', dots: 0, pitches, ...extra });

/** A score whose bars hold the given quarter notes (four to a bar). */
function scoreOf(bars: NoteEvent[][], instruments = ['piano-solo'], key = 0): Score {
  const s = newScore({ bars: bars.length, instruments: instruments[0] === 'piano-solo' ? undefined : instruments, key });
  bars.forEach((events, m) => (s.parts[0].measures[m].events = events));
  return s;
}

/** The accidentals drawn, as their glyph text (SMuFL), in drawing order. */
function drawnAccidentals(score: Score, concertPitch = false): string[] {
  const host = document.createElement('div');
  engrave(host, score, { width: 1000, zoom: 1, visible: [score.parts[0].id], concertPitch });
  // Accidentals are glyphs in the SMuFL accidental range, drawn as text; key signatures are left out.
  return [...host.querySelectorAll('text')]
    .filter((el) => !el.closest('.vf-keysignature') && /[\uE260-\uE26F]/.test(el.textContent ?? ''))
    .map((el) => el.textContent ?? '');
}

const SHARP = '';
const NATURAL = '';
const PAREN_L = '';

describe('courtesy accidentals: the command', () => {
  it('cycles auto, show, bracketed, auto on every note of a chord, and is display only', () => {
    expect([nextCourtesy(undefined), nextCourtesy('show'), nextCourtesy('bracketed')]).toEqual(['show', 'bracketed', undefined]);
    const chord = q([P('C', 0, 4), P('E', 0, 4), P('G', 0, 4)]);
    const score = scoreOf([[chord, q([]), q([]), q([])]]);
    const sel = { partId: score.parts[0].id, eventId: chord.id };
    const one = cycleCourtesy(score, sel)!;
    expect(one.courtesy).toBe('show');
    expect(one.score.parts[0].measures[0].events[0].pitches.map((p) => p.courtesy)).toEqual(['show', 'show', 'show']);
    // The original is untouched (undo keeps the old score).
    expect(score.parts[0].measures[0].events[0].pitches[0].courtesy).toBeUndefined();
    const two = cycleCourtesy(one.score, sel)!;
    expect(two.score.parts[0].measures[0].events[0].pitches.every((p) => p.courtesy === 'bracketed')).toBe(true);
    const three = cycleCourtesy(two.score, sel)!;
    // Back to auto: the field goes, so the score is as it was.
    expect(three.score.parts[0].measures[0].events[0].pitches).toEqual(chord.pitches);
    expect(JSON.stringify(three.score)).not.toContain('courtesy');
    // A chosen setting.
    expect(cycleCourtesy(score, sel, 'bracketed')!.score.parts[0].measures[0].events[0].pitches[0].courtesy).toBe('bracketed');
    expect(cycleCourtesy(two.score, sel, 'auto')!.courtesy).toBeUndefined();
  });

  it('works on a grace note, and not on a rest', () => {
    const main = q([P('D', 0, 4)], { graces: [{ id: 'g1', base: '8', pitches: [P('C', 1, 4)] }] });
    const rest = q([]);
    const score = scoreOf([[main, rest, q([]), q([])]]);
    const partId = score.parts[0].id;
    const r = cycleCourtesy(score, { partId, eventId: main.id, grace: 'g1' })!;
    const ev = r.score.parts[0].measures[0].events[0];
    expect(ev.graces![0].pitches[0].courtesy).toBe('show');
    expect(ev.pitches[0].courtesy).toBeUndefined();
    expect(cycleCourtesy(score, { partId, eventId: rest.id })).toBeNull();
  });

  it('sets every note of a passage from the first note', () => {
    const a = q([P('F', 1, 4)]);
    const b = q([P('G', 0, 4)], { graces: [{ id: 'g2', base: '8', pitches: [P('A', 0, 4)] }] });
    const score = scoreOf([[a, b, q([]), q([])]]);
    const partId = score.parts[0].id;
    const r = cycleCourtesyRange(score, { partIds: [partId], fromBar: 0, fromTick: 0, toBar: 0, toTick: 10080 * 2 });
    expect(r?.courtesy).toBe('show');
    const evs = r!.score.parts[0].measures[0].events;
    expect(evs[0].pitches[0].courtesy).toBe('show');
    expect(evs[1].pitches[0].courtesy).toBe('show');
    expect(evs[1].graces![0].pitches[0].courtesy).toBe('show');
  });

  it('does not change playback', () => {
    const plain = scoreOf([[q([P('F', 1, 4)]), q([P('F', 1, 4)]), q([P('C', 0, 5), P('E', 0, 5)]), q([])]]);
    const forced = structuredClone(plain);
    for (const ev of forced.parts[0].measures[0].events) ev.pitches = ev.pitches.map((p) => ({ ...p, courtesy: 'bracketed' }));
    const strip = (t: unknown) => JSON.parse(JSON.stringify(t, (k, v) => (k === 'courtesy' ? undefined : v)));
    expect(strip(buildTimeline(forced))).toEqual(strip(buildTimeline(plain)));
  });
});

describe('courtesy accidentals: drawing', () => {
  it('draws only the accidentals the bar needs by default', () => {
    const score = scoreOf([[q([P('F', 1, 4)]), q([P('F', 1, 4)]), q([P('G', 0, 4)]), q([P('G', 0, 4)])]]);
    expect(drawnAccidentals(score)).toEqual([SHARP]);
  });

  it('forces a hidden accidental to show, or shows it in brackets', () => {
    const show = scoreOf([[q([P('F', 1, 4)]), q([P('F', 1, 4, { courtesy: 'show' })]), q([P('G', 0, 4, { courtesy: 'show' })]), q([])]]);
    expect(drawnAccidentals(show)).toEqual([SHARP, SHARP, NATURAL]);
    const bracketed = scoreOf([[q([P('F', 1, 4)]), q([P('F', 1, 4, { courtesy: 'bracketed' })]), q([]), q([])]]);
    const drawn = drawnAccidentals(bracketed);
    expect(drawn).toHaveLength(2);
    expect(drawn[1]).toContain(PAREN_L);
    expect(drawn[1]).toContain(SHARP);
    // An accidental the bar prints anyway goes into brackets too.
    const needed = scoreOf([[q([P('F', 1, 4, { courtesy: 'bracketed' })]), q([]), q([]), q([])]]);
    expect(drawnAccidentals(needed)).toEqual([expect.stringContaining(PAREN_L)]);
  });

  it('forces one note of a chord and grace notes', () => {
    const chord = q([P('C', 0, 4), P('E', 0, 4, { courtesy: 'show' }), P('G', 0, 4)]);
    const graced = q([P('D', 0, 4)], { graces: [{ id: 'g3', base: '8', pitches: [P('C', 0, 4, { courtesy: 'bracketed' })] }] });
    const drawn = drawnAccidentals(scoreOf([[chord, graced, q([]), q([])]]));
    expect(drawn).toHaveLength(2);
    expect(drawn[0]).toBe(NATURAL);
    expect(drawn[1]).toContain(PAREN_L);
  });

  it('keeps a forced accidental at written and at concert pitch', () => {
    // Concert C on a B♭ clarinet is written D: no accidental in either key unless forced.
    const score = scoreOf([[q([P('C', 0, 5, { courtesy: 'show' })]), q([]), q([]), q([])]], ['clarinet']);
    expect(drawnAccidentals(score, false)).toEqual([NATURAL]);
    expect(drawnAccidentals(score, true)).toEqual([NATURAL]);
  });
});

describe('courtesy accidentals: reminders after a bar (house style)', () => {
  const bar1 = () => [q([P('F', 1, 4)]), q([]), q([]), q([])];

  it('marks the first return of a note altered in the bar before', () => {
    const second = [q([P('F', 0, 4)]), q([P('F', 0, 4)]), q([P('F', 0, 5)]), q([])];
    const s = scoreOf([bar1(), second]);
    const found = barReminders(s, s.parts[0], 1, 0, 0);
    expect([...found]).toEqual([`${second[0].id}:0`]);
    // Not in the first bar, and not where the rules print one anyway.
    expect(barReminders(s, s.parts[0], 0, 0, 0).size).toBe(0);
    const again = scoreOf([bar1(), [q([P('F', 1, 4)]), q([]), q([]), q([])]]);
    expect(barReminders(again, again.parts[0], 1, 0, 0).size).toBe(0);
  });

  it('leaves out a note tied over the barline and takes grace notes first', () => {
    const held = scoreOf([[q([]), q([]), q([]), q([P('F', 1, 4)], { tie: true })], [q([P('F', 1, 4)]), q([P('F', 0, 4)]), q([]), q([])]]);
    // The tied F♯ is the first F in the bar; the F♮ after it is printed by the rules anyway.
    expect(barReminders(held, held.parts[0], 1, 0, 0).size).toBe(0);
    const graced = [q([P('G', 0, 4)], { graces: [{ id: 'g4', base: '8', pitches: [P('F', 0, 4)] }] }), q([P('F', 0, 4)]), q([]), q([])];
    const s = scoreOf([bar1(), graced]);
    expect([...barReminders(s, s.parts[0], 1, 0, 0)]).toEqual(['g4:0']);
  });

  it('follows a change of key', () => {
    // F♯ in C major, then G major: an F♯ needs no reminder, an F♮ is printed by the rules.
    const prev = { events: [q([P('F', 1, 4)])] };
    expect(courtesyReminders(prev, { events: [q([P('F', 1, 4)])] }, 0, 1, 40320).size).toBe(0);
  });

  it('is off by default, and draws a reminder when the score asks', () => {
    const s = scoreOf([bar1(), [q([P('F', 0, 4)]), q([]), q([]), q([])]]);
    expect(drawnAccidentals(s)).toEqual([SHARP]);
    // A new score, as an edit makes one: the score drawn above is not changed in place.
    expect(drawnAccidentals({ ...s, engraving: { reminders: true } })).toEqual([SHARP, NATURAL]);
  });
});

describe('courtesy accidentals: MusicXML', () => {
  it('round-trips cautionary and bracketed accidentals', () => {
    const s = scoreOf([[q([P('F', 1, 4)]), q([P('F', 1, 4, { courtesy: 'show' })]), q([P('G', 0, 4, { courtesy: 'bracketed' })]), q([P('A', 0, 4)])]]);
    const xml = toMusicXml(s);
    expect(xml).toContain('<accidental cautionary="yes">sharp</accidental>');
    expect(xml).toContain('<accidental parentheses="yes">natural</accidental>');
    const back = fromMusicXml(xml).score.parts[0].measures[0].events.map((e) => e.pitches[0]);
    expect(back.map((p) => p.courtesy)).toEqual([undefined, 'show', 'bracketed', undefined]);
  });

  it('reads editorial and bracketed accidentals as bracketed', () => {
    const xml = toMusicXml(scoreOf([[q([P('F', 1, 4)]), q([P('G', 0, 4)]), q([]), q([])]])).replace(
      '<accidental>sharp</accidental>',
      '<accidental editorial="yes">sharp</accidental>',
    );
    expect(fromMusicXml(xml).score.parts[0].measures[0].events[0].pitches[0].courtesy).toBe('bracketed');
  });

  it('keeps a forced accidental on a transposing part', () => {
    const s = scoreOf([[q([P('C', 0, 5, { courtesy: 'show' })]), q([]), q([]), q([])]], ['clarinet']);
    const xml = toMusicXml(s);
    expect(xml).toContain('<accidental cautionary="yes">natural</accidental>');
    expect(fromMusicXml(xml).score.parts[0].measures[0].events[0].pitches[0]).toEqual(P('C', 0, 5, { courtesy: 'show' }));
  });
});
