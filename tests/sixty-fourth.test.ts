import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { PPQ, parseSmf, partNotes, toMidi } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { BASES, BASE_TICKS, GRID, TICKS_PER_QUARTER as TPQ, TUPLET_RATIOS, canWrite, durTicks, eventTicks, fillRests, splitNote, tupletGrid, tupletsFit, valueForTicks } from '../src/model/durations';
import { enterNote, enterRest, setValue, toggleTuplet, tupletProblem, type EditResult } from '../src/model/edit';
import { addGrace, setGraceValue } from '../src/model/grace';
import { readGlyph, type InkPt } from '../src/model/handwriting';
import { swingTick } from '../src/model/mix';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import type { DurationBase, NoteEvent, Pitch, Score, Selection } from '../src/model/types';
import { engrave } from '../src/render/engrave';
import { NOTE_GLYPHS } from '../src/render/glyphs';
import { describeSelection, valueWords } from '../src/ui/describe';
import { COMMANDS, defaultBindings, helpRows } from '../src/ui/keymap';

const C5: Pitch = { step: 'C', alter: 0, octave: 5 };
const V64 = { base: '64', dots: 0 } as const;
let n = 0;
const ev = (base: DurationBase, pitched = true, dots: 0 | 1 = 0): NoteEvent => ({ id: `s${n++}`, base, dots, pitches: pitched ? [C5] : [] });
const shape = (s: Score, bar = 0): string =>
  s.parts[0].measures[bar].events.map((e) => `${e.base}${'.'.repeat(e.dots)}${e.pitches.length ? '' : 'r'}${e.tuplet ? `t${e.tuplet.actual}` : ''}${e.tie ? '~' : ''}`).join(' ');
const must = (r: EditResult | null): EditResult => {
  expect(r).not.toBeNull();
  return r as EditResult;
};
/** One 4/4 bar holding these events. */
function barOf(events: NoteEvent[], tempo = 60): Score {
  const s = newScore({ bars: 1, tempo });
  s.parts[0].measures[0].events = events;
  expect(validate(s)).toEqual([]);
  return s;
}

describe('64th notes: durations', () => {
  it('counts a 64th as 630 whole ticks, with no change to the resolution', () => {
    expect(TPQ).toBe(10080);
    expect(BASE_TICKS['64']).toBe(630);
    expect(GRID).toBe(630);
    expect(BASES).toEqual(['w', 'h', 'q', '8', '16', '32', '64']);
    expect(durTicks('64') * 64).toBe(BASE_TICKS.w);
  });

  it('keeps 64ths on whole ticks in every tuplet but the quadruplet', () => {
    const whole = Object.entries(TUPLET_RATIOS).filter(([a, nrm]) => tupletsFit([{ actual: Number(a), normal: nrm }], '64')).map(([a]) => Number(a));
    expect(whole).toEqual([2, 3, 5, 6, 7, 9]);
    expect((BASE_TICKS['64'] * 2) / 3).toBe(420);
    expect(tupletGrid([{ actual: 3, normal: 2 }])).toBe(BASE_TICKS['64']);
    expect(tupletGrid([{ actual: 4, normal: 3 }])).toBe(BASE_TICKS['32']);
    // Longer values are asked about as before.
    expect(tupletsFit([{ actual: 4, normal: 3 }])).toBe(true);
    expect(tupletsFit([{ actual: 4, normal: 3 }], '16')).toBe(true);
  });

  it('writes dotted 32nds and double-dotted 16ths, but no dotted 64th', () => {
    expect(valueForTicks(630)).toEqual(V64);
    expect(valueForTicks(1890)).toEqual({ base: '32', dots: 1 });
    expect(valueForTicks(4410)).toEqual({ base: '16', dots: 2 });
    expect(canWrite({ base: '32', dots: 1 })).toBe(true);
    expect(canWrite({ base: '64', dots: 1 })).toBe(false);
    expect(canWrite({ base: '32', dots: 2 })).toBe(false);
  });

  it('splits lengths into tied values down to a 64th', () => {
    expect(splitNote(TPQ + 630).map((v) => v.base + v.dots)).toEqual(['q0', '640']);
    expect(splitNote(630 * 7).map((v) => v.base + v.dots)).toEqual(['162']);
    expect(splitNote(630 * 5).map((v) => v.base + v.dots)).toEqual(['160', '640']);
  });

  it('fills the rest of a beat after a 64th with rests that sit on the beat', () => {
    const t44 = { beats: 4, beatType: 4 };
    expect(fillRests(630, TPQ - 630, t44).map((v) => v.base)).toEqual(['64', '32', '16', '8']);
    expect(fillRests(TPQ - 630, 630, t44).map((v) => v.base)).toEqual(['64']);
    expect(fillRests(0, 630 * 3, t44).map((v) => v.base + v.dots)).toEqual(['320', '640']);
  });
});

describe('64th notes: editing', () => {
  it('enters a 64th note and a 64th rest, padding the bar', () => {
    const s0 = newScore({ bars: 1 });
    const a = must(enterNote(s0, firstSelection(s0) as Selection, [C5], V64));
    expect(shape(a.score)).toBe('64 64r 32r 16r 8r qr hr');
    expect(validate(a.score)).toEqual([]);
    expect(locate(a.score, a.selection)?.tick).toBe(630);
    const b = must(enterNote(a.score, a.selection as Selection, [C5], V64));
    const c = must(enterRest(b.score, b.selection as Selection, V64));
    const d = must(enterNote(c.score, c.selection as Selection, [C5], V64));
    expect(shape(d.score)).toBe('64 64 64r 64 16r 8r qr hr');
    expect(validate(d.score)).toEqual([]);
  });

  it('writes a longer note from an off-beat 64th, and rests back to the beat after it', () => {
    const s0 = newScore({ bars: 1 });
    const a = must(enterNote(s0, firstSelection(s0) as Selection, [C5], V64));
    const b = must(enterNote(a.score, a.selection as Selection, [C5], { base: 'q', dots: 0 }));
    expect(shape(b.score)).toBe('64 q 64r 32r 16r 8r hr');
    expect(validate(b.score)).toEqual([]);
  });

  it('changes a note to a 64th, and refuses to dot it', () => {
    const s = barOf([ev('q'), ev('q', false), ev('h', false)]);
    const sel = firstSelection(s) as Selection;
    const a = must(setValue(s, sel, V64));
    expect(shape(a.score)).toBe('64 64r 32r 16r 8r qr hr');
    expect(setValue(a.score, a.selection as Selection, { base: '64', dots: 1 })).toBeNull();
    expect(enterNote(s, sel, [C5], { base: '64', dots: 1 })).toBeNull();
    expect(enterRest(s, sel, { base: '64', dots: 1 })).toBeNull();
    // A dotted 32nd is a note now: its dot is a 64th.
    expect(shape(must(setValue(a.score, a.selection as Selection, { base: '32', dots: 1 })).score)).toBe('32. 64r 16r 8r qr hr');
  });

  it('makes tuplets of 64ths, except the quadruplet', () => {
    const s = newScore({ bars: 1 });
    const sel = firstSelection(s) as Selection;
    for (const actual of [2, 3, 5, 6, 7, 9]) {
      const t = must(toggleTuplet(s, sel, V64, actual));
      const filled = must(enterNote(t.score, t.selection as Selection, [C5], V64));
      expect(validate(filled.score), `${actual}`).toEqual([]);
      const members = filled.score.parts[0].measures[0].events.filter((e) => e.tuplet);
      expect(members.map((e) => e.base)).toEqual(Array.from({ length: actual }, () => '64'));
      expect(members.every((e) => Number.isInteger(eventTicks(e, 0)))).toBe(true);
    }
    expect(toggleTuplet(s, sel, V64, 4)).toBeNull();
    expect(tupletProblem(s, sel, V64, 4)).toBe('short');
    expect(tupletProblem(s, sel, { base: '32', dots: 0 }, 4)).toBeNull();
  });

  it('writes a 32nd where a 64th is asked for inside a quadruplet', () => {
    const s = newScore({ bars: 1 });
    const t = must(toggleTuplet(s, firstSelection(s) as Selection, { base: '16', dots: 0 }, 4));
    const a = must(enterNote(t.score, t.selection as Selection, [C5], V64));
    expect(shape(a.score)).toBe('32t4 32rt4 16rt4 16rt4 16rt4 16r qr hr');
    expect(validate(a.score)).toEqual([]);
    // In a triplet the 64th goes in as it is.
    const u = must(toggleTuplet(s, firstSelection(s) as Selection, { base: '16', dots: 0 }, 3));
    const b = must(enterNote(u.score, u.selection as Selection, [C5], V64));
    expect(shape(b.score)).toBe('64t3 64rt3 32rt3 16rt3 16rt3 8r qr hr');
    expect(validate(b.score)).toEqual([]);
  });

  it('gives grace notes a 64th value', () => {
    const s = barOf([ev('q'), ev('q', false), ev('h', false)]);
    const g = must(addGrace(s, firstSelection(s) as Selection, true));
    const v = must(setGraceValue(g.score, g.selection as Selection, '64'));
    expect(v.score.parts[0].measures[0].events[0].graces?.[0].base).toBe('64');
    const back = fromMusicXml(toMusicXml(v.score)).score;
    expect(back.parts[0].measures[0].events[0].graces?.[0].base).toBe('64');
  });
});

describe('64th notes: words, glyphs and handwriting', () => {
  it('names the value for the status bar and screen readers', () => {
    expect(valueWords('64', 0)).toBe('64th');
    const s = barOf([ev('64'), ev('64', false), ev('32', false), ev('16', false), ev('8', false), ev('q', false), ev('h', false)]);
    expect(describeSelection({ score: s, selection: firstSelection(s), range: null, item: null })).toMatch(/64th note/);
    expect(describeSelection({ score: s, selection: { partId: s.parts[0].id, eventId: s.parts[0].measures[0].events[1].id }, range: null, item: null })).toMatch(/64th rest/i);
    expect(NOTE_GLYPHS['64']).toBe('\uE1DD');
  });

  it('has its own shortcut, the key left of 1, and leaves 1 to 6 as they were', () => {
    const rows = helpRows('Notes', defaultBindings(), { mac: false });
    expect(rows.find((r) => r.id === 'value.64')).toMatchObject({ keys: '`', label: '64th note' });
    expect(rows.find((r) => r.id === 'family:values')?.keys).toBe('1 – 6');
    expect(COMMANDS.find((c) => c.id === 'value.32')?.keys).toEqual([{ key: '1' }]);
  });

  it('reads four flags on a stem as a 64th note', () => {
    const staff = { topLineY: 100, bottomLineY: 140, spacing: 10 };
    const line = (x1: number, y1: number, x2: number, y2: number): InkPt[] => Array.from({ length: 13 }, (_, i) => ({ x: x1 + ((x2 - x1) * i) / 12, y: y1 + ((y2 - y1) * i) / 12 }));
    const blob: InkPt[] = Array.from({ length: 9 }, (_, i) => ({ x: 50 + (i % 2 ? 6 : -6), y: 130 - 4.5 + (9 * i) / 8 }));
    const flags = [0, 1, 2, 3, 4].map((k) => line(56, 85 + k * 7, 64, 95 + k * 7));
    expect(readGlyph([blob, line(56, 130, 56, 85), ...flags.slice(0, 4)], staff)).toMatchObject({ kind: 'note', base: '64' });
    expect(readGlyph([blob, line(56, 130, 56, 85), ...flags.slice(0, 3)], staff)).toMatchObject({ kind: 'note', base: '32' });
    expect(readGlyph([blob, line(56, 130, 56, 85), ...flags], staff).kind).toBe('unknown');
  });
});

describe('64th notes: playback', () => {
  it('plays sixteen 64ths in a beat, each a 64th long', () => {
    const s = barOf([...Array.from({ length: 16 }, () => ev('64')), ev('q', false), ev('h', false)]);
    const notes = buildTimeline(s).notes;
    expect(notes).toHaveLength(16);
    notes.forEach((x, i) => expect(x.time).toBeCloseTo(i / 16, 6));
    for (const x of notes) expect(x.dur).toBeGreaterThan(0);
    for (const x of notes) expect(x.dur).toBeLessThanOrEqual(1 / 16 + 1e-9);
  });

  it('plays a triplet of 64ths in the time of a 32nd', () => {
    const ref = { id: 't', actual: 3, normal: 2 };
    const trip = [ev('64'), ev('64'), ev('64')].map((e) => ({ ...e, tuplet: { ...ref } }));
    const s = barOf([...trip, ev('32'), ev('16', false), ev('8', false), ev('q', false), ev('h', false)]);
    const times = buildTimeline(s).notes.map((x) => x.time);
    [0, 1 / 24, 2 / 24, 1 / 8].forEach((t, i) => expect(times[i]).toBeCloseTo(t, 6));
  });

  it('swings 64ths in proportion inside the swung pair, and leaves the beats alone', () => {
    const sw = { style: 'swing' as const, unit: '8' as const };
    // The first 64th after the beat: an eighth of the way through the stretched first half.
    expect(swingTick(630, sw)).toBeCloseTo((TPQ * 2) / 3 / 8);
    expect(swingTick(TPQ / 2 + 630, sw)).toBeCloseTo((TPQ * 2) / 3 + TPQ / 3 / 8);
    expect(swingTick(TPQ, sw)).toBe(TPQ);
    const s = barOf([...Array.from({ length: 16 }, () => ev('64')), ev('q', false), ev('h', false)]);
    s.mix = { swing: 'swing', feel: 'exact' };
    const times = buildTimeline(s).notes.map((x) => x.time);
    expect(times[8]).toBeCloseTo(2 / 3, 6);
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    expect(new Set(times.map((t) => t.toFixed(6))).size).toBe(16);
  });
});

describe('64th notes: files', () => {
  /** 64ths beamed and alone, a dotted 32nd, 64th rests and a triplet of 64ths. */
  function sample(): Score {
    const ref = { id: 't', actual: 3, normal: 2 };
    const trip = [ev('64'), ev('64'), ev('64')].map((e) => ({ ...e, tuplet: { ...ref } }));
    return barOf([ev('64'), ev('64'), ev('32', true, 1), ev('64'), ev('64', false), ev('64'), ev('32', false), ...trip, ev('32'), ev('32', false), ev('8', false), ev('32', false), ev('16', true, 1), ev('h', false)], 120);
  }

  it('round-trips through MusicXML as 64th notes, with divisions fine enough', () => {
    const s = sample();
    const xml = toMusicXml(s);
    expect(xml).toContain('<type>64th</type>');
    // A triplet 64th is a 96th of a quarter... times two thirds: 24 to the quarter, and 16 for the plain ones.
    expect(xml).toContain('<divisions>48</divisions>');
    expect(xml).toContain('<duration>3</duration>');
    expect(xml).toContain('<duration>2</duration>');
    const { score: back, warnings } = fromMusicXml(xml);
    expect(warnings).toEqual([]);
    expect(shape(back)).toBe(shape(s));
    expect(validate(back)).toEqual([]);
  });

  it('reads a quadruplet of 64ths as plain notes, with a warning', () => {
    const note = (extra: string) => `<note><pitch><step>C</step><octave>5</octave></pitch><duration>9</duration><type>64th</type><time-modification><actual-notes>4</actual-notes><normal-notes>3</normal-notes></time-modification>${extra}</note>`;
    const xml = `<score-partwise><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>192</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${note('<notations><tuplet type="start"/></notations>')}${note('')}${note('')}${note('<notations><tuplet type="stop"/></notations>')}</measure></part></score-partwise>`;
    const { score, warnings } = fromMusicXml(xml);
    expect(validate(score)).toEqual([]);
    expect(score.parts[0].measures[0].events.some((e) => e.tuplet)).toBe(false);
    expect(warnings.join(' ')).toMatch(/tuplets/);
  });

  it('exports 64ths to MIDI at a 64th of a quarter each', () => {
    const s = barOf([...Array.from({ length: 4 }, () => ev('64')), ev('16', false), ev('8', false), ev('q', false), ev('h', false)]);
    const notes = partNotes(s, s.parts[0]);
    expect(notes.map((x) => x.start)).toEqual([0, 630, 1260, 1890]);
    for (const x of notes) expect(x.len).toBeLessThanOrEqual(630);
    // 480 ticks to the quarter in the file: a 64th is 30.
    expect(PPQ / 16).toBe(30);
    const smf = parseSmf(toMidi(s));
    const ons = smf.tracks.flat().filter((e) => e.kind === 'on');
    expect(ons.map((e) => e.tick)).toEqual([0, 30, 60, 90]);
  });
});

describe('64th notes: engraving', () => {
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('draws a run of 64ths under one beam, flags a lone one, and draws the rest', () => {
    const s = barOf([...Array.from({ length: 16 }, () => ev('64')), ev('64'), ev('64', false), ev('32', false), ev('16', false), ev('8', false), ev('h', false)]);
    const host = document.createElement('div');
    engrave(host, s, { width: 1000, zoom: 1, visible: s.parts.map((p) => p.id) });
    expect(host.querySelectorAll('.vf-stavenote').length).toBeGreaterThanOrEqual(22);
    expect(host.querySelectorAll('.vf-beam').length).toBe(1);
    expect(host.querySelectorAll('.vf-flag').length).toBe(1);
  }, 30_000);
});
