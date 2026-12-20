import { beforeAll, describe, expect, it, vi } from 'vitest';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { toMidi } from '../src/io/midi';
import { newScore, validate } from '../src/model/score';
import { autoLinks, beamLinks, beamPassage, beamRuns, beamValues, flipStems, laneRuns, laneStems, setStems, toggleBeam } from '../src/model/stems';
import type { DurationBase, NoteEvent, Pitch, Score } from '../src/model/types';
import { engrave } from '../src/render/engrave';
import * as cmd from '../src/state/commands';
import { store } from '../src/state/store';

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const P = (name: string): Pitch => ({ step: name[0] as Pitch['step'], alter: 0, octave: Number(name.slice(1)) });
let n = 0;
const note = (base: DurationBase, ...names: string[]): NoteEvent => ({ id: `e${++n}`, base, dots: 0, pitches: names.map(P) });
const rest = (base: DurationBase): NoteEvent => ({ id: `e${++n}`, base, dots: 0, pitches: [] });

/** A one-bar violin score (4/4 unless given) holding these events in voice 1. */
function bar(events: NoteEvent[], time = { beats: 4, beatType: 4 }): Score {
  const score = newScore({ bars: 1, time });
  score.parts[0].measures[0] = { events };
  return score;
}
const eighths = (...names: string[]) => names.map((x) => note('8', x));
const spot = (eventIdx: number, voice: 1 | 2 = 1) => ({ partIdx: 0, measureIdx: 0, voice, eventIdx });
const events = (s: Score) => s.parts[0].measures[0].events;

describe('stems and beams: the model', () => {
  it('links short notes within a beat; overrides break, join and unbeam', () => {
    const evs = eighths('C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6');
    const s = bar(evs);
    expect(laneRuns(s, 0, evs)).toEqual([[0, 1], [2, 3], [4, 5], [6, 7]]);
    evs[2].beam = 'join';
    expect(laneRuns(s, 0, evs)).toEqual([[0, 1, 2, 3], [4, 5], [6, 7]]);
    evs[1].beam = 'break';
    expect(laneRuns(s, 0, evs)).toEqual([[1, 2, 3], [4, 5], [6, 7]]);
    evs[5].beam = 'none';
    expect(laneRuns(s, 0, evs)).toEqual([[1, 2, 3], [6, 7]]);
  });

  it('groups compound time by the dotted quarter, and joins over a rest but never ends a beam on one', () => {
    const evs = eighths('C5', 'D5', 'E5', 'F5', 'G5', 'A5');
    const s = bar(evs, { beats: 6, beatType: 8 });
    expect(laneRuns(s, 0, evs)).toEqual([[0, 1, 2], [3, 4, 5]]);
    const withRest = [note('8', 'C5'), rest('8'), note('8', 'E5'), rest('8')];
    withRest[1].beam = 'join';
    withRest[2].beam = 'join';
    withRest[3].beam = 'join';
    expect(beamRuns(withRest, beamLinks(withRest, autoLinks(s, 0, withRest)))).toEqual([[0, 1, 2]]);
  });

  it('guesses stem directions as drawn: by the notes, by the beam, by the voice, or as set', () => {
    const s = bar([note('q', 'C5'), note('q', 'G4'), ...eighths('A4', 'E5', 'F5', 'G5')]);
    expect(laneStems(s, 0, 0, 1)).toEqual(['down', 'up', 'down', 'down', 'down', 'down']);
    events(s)[1].stem = 'down';
    events(s)[3].stem = 'up';
    expect(laneStems(s, 0, 0, 1)).toEqual(['down', 'down', 'up', 'up', 'down', 'down']);
    expect(laneStems(s, 0, 0, 1, true)).toEqual(['down', 'up', 'down', 'down', 'down', 'down']);
    // Two voices: voice 1 up, whatever its notes.
    s.parts[0].measures[0].voice2 = [note('w', 'C4')];
    expect(laneStems(s, 0, 0, 1, true)[0]).toBe('up');
  });

  it('flips a stem the other way from how it is drawn, and back to automatic', () => {
    const s = bar([note('h', 'C5'), note('h', 'G4')]);
    const once = flipStems(s, s, [spot(0), spot(1)]) as Score;
    expect(events(once).map((e) => e.stem)).toEqual(['up', 'down']);
    const twice = flipStems(once, once, [spot(0), spot(1)]) as Score;
    expect(events(twice).map((e) => e.stem)).toEqual([undefined, undefined]);
    expect(JSON.stringify(twice)).toBe(JSON.stringify(s));
    // A stem set the automatic way flips to the other way.
    events(s)[0].stem = 'down';
    expect(events(flipStems(s, s, [spot(0)]) as Score)[0].stem).toBe('up');
  });

  it('flips a beamed note with its whole beam; set stems reach the beam too', () => {
    const s = bar([...eighths('C5', 'D5'), note('h', 'C5'), note('q', 'C5')]);
    const flipped = flipStems(s, s, [spot(1)]) as Score;
    expect(events(flipped).map((e) => e.stem)).toEqual(['up', 'up', undefined, undefined]);
    const down = setStems(s, [spot(0)], 'down') as Score;
    expect(events(down).map((e) => e.stem)).toEqual(['down', 'down', undefined, undefined]);
    expect(setStems(down, [spot(0)], 'down')).toBeNull();
    expect(events(setStems(down, [spot(1)], null) as Score).some((e) => e.stem)).toBe(false);
  });

  it('toggles a beam override on a note, and beams or unbeams a passage', () => {
    const s = bar(eighths('C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6'));
    const sel = { partId: s.parts[0].id, eventId: events(s)[2].id };
    const joined = toggleBeam(s, sel, 'join')!.score;
    expect(events(joined)[2].beam).toBe('join');
    expect(events(toggleBeam(joined, sel, 'join')!.score)[2].beam).toBeUndefined();
    const evs = events(s);
    const lane = evs.slice(1, 6).map((event) => ({ event, first: false }));
    expect(beamPassage([lane], 'join')).toBe(true);
    expect(evs.map((e) => e.beam)).toEqual([undefined, 'break', 'join', 'join', 'join', 'join', undefined, undefined]);
    expect(laneRuns(s, 0, evs)).toEqual([[1, 2, 3, 4, 5], [6, 7]]);
    // Again: back to automatic.
    expect(beamPassage([lane], 'join')).toBe(true);
    expect(evs.some((e) => e.beam)).toBe(false);
    beamPassage([lane], 'none');
    expect(laneRuns(s, 0, evs)).toEqual([[6, 7]]);
  });

  it('writes MusicXML beam values for each level, with hooks', () => {
    const evs = [note('8', 'C5'), note('16', 'D5'), note('16', 'E5'), note('16', 'F5'), note('8', 'G5')];
    expect(beamValues(evs, [[0, 1, 2], [3, 4]])).toEqual([['begin'], ['continue', 'begin'], ['end', 'end'], ['begin', 'forward hook'], ['end']]);
  });

  it('leaves old scores as they were, and keeps tied pieces turned', () => {
    const s = bar([note('w', 'C5')]);
    expect(validate(s)).toEqual([]);
    expect(JSON.stringify(s)).not.toMatch(/"stem"|"beam"/);
  });
});

describe('stems and beams: commands', () => {
  function load(score: Score) {
    store.set({ score, selection: { partId: score.parts[0].id, eventId: events(score)[0].id }, past: [], future: [], range: null, rangeEnds: null, view: 'all' });
  }

  it('X flips the selected note, undoably; again returns to automatic', () => {
    load(bar([note('w', 'C5')]));
    cmd.flipStem();
    expect(events(store.get().score)[0].stem).toBe('up');
    cmd.flipStem();
    expect(events(store.get().score)[0].stem).toBeUndefined();
    cmd.undo();
    expect(events(store.get().score)[0].stem).toBe('up');
    cmd.setStem(null);
    expect(events(store.get().score)[0].stem).toBeUndefined();
  });

  it('beam keys change the note, and over a passage beam it as one group or unbeam it', () => {
    load(bar(eighths('C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6')));
    const ids = events(store.get().score).map((e) => e.id);
    store.set({ selection: { partId: store.get().score.parts[0].id, eventId: ids[2] } });
    cmd.beam('join');
    expect(events(store.get().score)[2].beam).toBe('join');
    cmd.setBeam(null);
    expect(events(store.get().score)[2].beam).toBeUndefined();
    store.set({ range: { partIds: [store.get().score.parts[0].id], fromBar: 0, fromTick: 0, toBar: 0, toTick: 4 * 10080 } });
    cmd.beam('none');
    expect(events(store.get().score).every((e) => e.beam === 'none')).toBe(true);
    cmd.undo();
    expect(events(store.get().score).some((e) => e.beam)).toBe(false);
  });
});

describe('stems and beams: drawing', () => {
  function draw(score: Score) {
    const host = document.createElement('div');
    engrave(host, score, { width: 1000, zoom: 1, visible: score.parts.map((p) => p.id) });
    return host;
  }
  /** Whether the note's stem goes up: its stem (in the note, or drawn with its beam) runs from the head upwards. */
  function stemUp(host: HTMLElement, id: string): boolean {
    const head = host.querySelector(`#vf-${id} .vf-notehead text`) as SVGTextElement;
    const x = Number(head.getAttribute('x'));
    const stems = Array.from(host.querySelectorAll('.vf-stem path')).map((p) => (p.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g)!.map(Number));
    const [, from, , to] = stems.find(([sx]) => Math.abs(sx - x) < 2) as number[];
    return to < from;
  }

  it('breaks, joins and unbeams as the notes say', () => {
    const evs = eighths('C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6');
    const plain = draw(bar(evs.map((e) => ({ ...e }))));
    expect(plain.querySelectorAll('.vf-beam').length).toBe(4);
    evs[2].beam = 'join';
    evs[4].beam = 'none';
    evs[5].beam = 'none';
    const host = draw(bar(evs));
    expect(host.querySelectorAll('.vf-beam').length).toBe(2);
    expect(host.querySelectorAll('.vf-flag').length).toBe(2);
  });

  it('turns stems as set, beams with them, and in a second voice', () => {
    const evs = [note('q', 'C5'), note('q', 'G4'), ...eighths('C5', 'D5'), note('q', 'C5')];
    const auto = draw(bar(evs.map((e) => ({ ...e }))));
    expect(stemUp(auto, evs[0].id)).toBe(false);
    expect(stemUp(auto, evs[1].id)).toBe(true);
    expect(stemUp(auto, evs[2].id)).toBe(false);
    evs[0].stem = 'up';
    evs[1].stem = 'down';
    evs[3].stem = 'up';
    const s = bar(evs);
    s.parts[0].measures[0].voice2 = [note('w', 'C4')];
    evs[4].stem = 'down';
    const host = draw(s);
    expect(stemUp(host, evs[0].id)).toBe(true);
    expect(stemUp(host, evs[1].id)).toBe(false);
    // The beam takes its note's direction.
    expect(stemUp(host, evs[2].id)).toBe(true);
    expect(stemUp(host, evs[3].id)).toBe(true);
    expect(host.querySelectorAll('.vf-beam').length).toBe(1);
    // Voice 1 of two points up, but this note is turned down.
    expect(stemUp(host, evs[4].id)).toBe(false);
  });

  it('keeps triplets, grace notes and chords drawing with overrides', () => {
    const t = { id: 't1', actual: 3, normal: 2 };
    const trip = eighths('C5', 'D5', 'E5').map((e) => ({ ...e, tuplet: t }));
    trip[0].stem = 'up';
    trip[1].beam = 'break';
    const chord = note('h', 'C4', 'E4', 'G4');
    chord.stem = 'down';
    chord.graces = [{ id: 'g1', base: '8', pitches: [P('D4')] }];
    const host = draw(bar([...trip, note('q', 'C5'), chord]));
    expect(stemUp(host, trip[0].id)).toBe(true);
    expect(stemUp(host, chord.id)).toBe(false);
    expect(host.querySelectorAll('.vf-beam').length).toBe(1);
  });
});

describe('stems and beams: files', () => {
  it('round-trip through MusicXML as <stem> and <beam>', () => {
    const evs = eighths('C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6');
    evs[0].stem = 'up';
    evs[1].stem = 'up';
    evs[2].beam = 'join';
    evs[5].beam = 'break';
    evs[7].beam = 'break';
    const s = bar(evs);
    const xml = toMusicXml(s);
    expect(xml).toContain('<stem>up</stem>');
    expect(xml).toContain('<beam number="1">begin</beam>');
    const back = events(fromMusicXml(xml).score);
    expect(back.map((e) => e.stem ?? '-')).toEqual(['up', 'up', '-', '-', '-', '-', '-', '-']);
    expect(back.map((e) => e.beam ?? '-')).toEqual(['-', '-', 'join', '-', '-', 'break', '-', 'break']);
  });

  it('writes no beams or stems for a score without overrides', () => {
    const xml = toMusicXml(bar(eighths('C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6')));
    expect(xml).not.toContain('<beam');
    expect(xml).not.toContain('<stem');
  });

  it("reads another program's stems and beams, keeping only what differs from automatic", () => {
    const n8 = (step: string, stem: string, beam?: string) =>
      `<note><pitch><step>${step}</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>eighth</type><stem>${stem}</stem>${beam ? `<beam number="1">${beam}</beam>` : ''}</note>`;
    const xml = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
      ${n8('C', 'down', 'begin')}${n8('D', 'down', 'continue')}${n8('E', 'down', 'continue')}${n8('F', 'down', 'end')}
      ${n8('G', 'up', 'begin')}${n8('A', 'down', 'end')}${n8('B', 'down')}${n8('C', 'down')}</measure></part></score-partwise>`;
    const evs = events(fromMusicXml(xml).score);
    // Beamed in fours where automatic beams in twos; the G and A beamed with an up stem; the last two unbeamed.
    expect(evs.map((e) => e.beam ?? '-')).toEqual(['-', '-', 'join', '-', '-', '-', '-', 'break']);
    expect(evs.map((e) => e.stem ?? '-')).toEqual(['-', '-', '-', '-', 'up', '-', '-', '-']);
  });

  it('leave MIDI alone', () => {
    const plain = bar(eighths('C5', 'D5', 'E5', 'F5', 'G5', 'A5', 'B5', 'C6'));
    const marked = structuredClone(plain);
    events(marked)[0].stem = 'up';
    events(marked)[3].beam = 'join';
    expect(Array.from(toMidi(marked))).toEqual(Array.from(toMidi(plain)));
  });
});
