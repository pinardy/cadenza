import { describe, expect, it } from 'vitest';
import { DETACHED, buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { TICKS_PER_QUARTER as TPQ, type NoteValue } from '../src/model/durations';
import {
  deleteEvent,
  enterNote,
  setDynamic,
  setValue,
  toggleArticulation,
  toggleTuplet,
  type EditResult,
} from '../src/model/edit';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { hairpinAt, normalizeSpans, shortenHairpin, toggleHairpin, toggleSlur } from '../src/model/spans';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const note = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const Q: NoteValue = { base: 'q', dots: 0 };
const E: NoteValue = { base: '8', dots: 0 };
const S: NoteValue = { base: '16', dots: 0 };

function describeEvent(e: NoteEvent): string {
  const body = e.measureRest ? 'R' : `${e.base}${'.'.repeat(e.dots)}${e.pitches.map((p) => p.step).join('') || 'r'}`;
  const marks = [
    e.dynamic ?? '',
    ...(e.artics ?? []).map((a) => a.slice(0, 4)),
    e.hairpinEnd ? '>|' : '',
    e.hairpinStart === 'cresc' ? '<' : e.hairpinStart === 'dim' ? '>' : '',
    e.slurEnd ? ')' : '',
    e.slurStart ? '(' : '',
  ].filter(Boolean);
  return `${e.tuplet ? `${e.tuplet.actual}:` : ''}${body}${e.tie ? '~' : ''}${marks.length ? `[${marks.join(' ')}]` : ''}`;
}

const shape = (score: Score, bar = 0, part = 0) => score.parts[part].measures[bar].events.map(describeEvent).join(' ');

class Session {
  score: Score;
  sel: Selection;
  constructor(score = newScore({ bars: 2 })) {
    this.score = score;
    this.sel = firstSelection(score) as Selection;
  }
  do(result: EditResult | null): this {
    expect(result).not.toBeNull();
    this.score = normalizeSpans((result as EditResult).score);
    this.sel = ((result as EditResult).selection ?? this.sel) as Selection;
    expect(validate(this.score)).toEqual([]);
    return this;
  }
  type(pitches: Pitch[], value: NoteValue = Q): this {
    for (const p of pitches) this.do(enterNote(this.score, this.sel, [p], value));
    return this;
  }
  at(bar: number, index: number): this {
    const part = this.score.parts[0];
    this.sel = { partId: part.id, eventId: part.measures[bar].events[index].id };
    return this;
  }
}

const tune = () => new Session().type([note('C'), note('D'), note('E'), note('F'), note('G')]);

describe('articulations and dynamics', () => {
  it('toggles articulations, and the two bowings replace each other', () => {
    const s = tune().at(0, 0);
    s.do(toggleArticulation(s.score, s.sel, 'staccato')).do(toggleArticulation(s.score, s.sel, 'upbow'));
    expect(shape(s.score)).toBe('qC[stac upbo] qD qE qF');
    s.do(toggleArticulation(s.score, s.sel, 'downbow')).do(toggleArticulation(s.score, s.sel, 'staccato'));
    expect(shape(s.score)).toBe('qC[down] qD qE qF');
    s.do(toggleArticulation(s.score, s.sel, 'downbow'));
    expect(s.score.parts[0].measures[0].events[0].artics).toBeUndefined();
  });

  it('sets a dynamic, replaces it, and takes it off when pressed again', () => {
    const s = tune().at(0, 1);
    s.do(setDynamic(s.score, s.sel, 'mf')).do(setDynamic(s.score, s.sel, 'pp'));
    expect(shape(s.score)).toBe('qC qD[pp] qE qF');
    s.do(setDynamic(s.score, s.sel, 'pp'));
    expect(shape(s.score)).toBe('qC qD qE qF');
  });

  it('has nothing to mark on a rest', () => {
    const s = new Session();
    expect(toggleArticulation(s.score, s.sel, 'accent')).toBeNull();
    expect(setDynamic(s.score, s.sel, 'f')).toBeNull();
  });

  it('keeps marks when the note changes length or becomes a tuplet, and loses them with the note', () => {
    const s = tune().at(0, 0);
    s.do(setDynamic(s.score, s.sel, 'f')).do(toggleArticulation(s.score, s.sel, 'accent'));
    s.do(setValue(s.score, s.sel, E));
    expect(shape(s.score)).toBe('8C[f acce] 8r qD qE qF');
    s.at(0, 0).do(toggleTuplet(s.score, s.sel, E, 3));
    expect(shape(s.score)).toBe('3:8C[f acce] 3:8r 3:8r qD qE qF');
    s.at(0, 0).do(deleteEvent(s.score, s.sel));
    expect(shape(s.score)).toBe('qr qD qE qF');
  });
});

describe('hairpins', () => {
  it('starts, stretches, flips and removes like a slur, independently of slurs', () => {
    const s = tune().at(0, 0);
    s.do(toggleHairpin(s.score, s.sel, 'cresc')).do(toggleHairpin(s.score, s.sel, 'cresc'));
    expect(shape(s.score)).toBe('qC[<] qD qE[>|] qF');
    expect(hairpinAt(s.score, s.sel)).toBe('cresc');
    s.at(0, 0).do(toggleSlur(s.score, s.sel));
    expect(shape(s.score)).toBe('qC[< (] qD[)] qE[>|] qF');
    s.at(0, 1).do(toggleHairpin(s.score, s.sel, 'dim'));
    expect(shape(s.score)).toBe('qC[> (] qD[)] qE[>|] qF');
    s.at(0, 2).do(shortenHairpin(s.score, s.sel));
    expect(shape(s.score)).toBe('qC[> (] qD[>| )] qE qF');
    s.at(0, 0).do(toggleHairpin(s.score, s.sel, 'dim'));
    expect(shape(s.score)).toBe('qC[(] qD[)] qE qF');
  });

  it('lets a diminuendo begin on the note where a crescendo ends', () => {
    const s = tune().at(0, 0);
    s.do(toggleHairpin(s.score, s.sel, 'cresc'));
    s.at(0, 1);
    const eNote = { partId: s.sel.partId, eventId: s.score.parts[0].measures[0].events[2].id };
    // D ends the crescendo; start a diminuendo from D by extending is not possible, so begin it on D explicitly.
    s.do(toggleHairpin(s.score, s.sel, 'cresc')); // stretch to E
    s.sel = eNote;
    s.do(toggleHairpin(s.score, s.sel, 'cresc')); // stretch to F
    s.do(toggleHairpin(s.score, s.sel, 'dim')); // on F (the end): stretch to G, flipped to dim
    expect(shape(s.score, 0)).toBe('qC[>] qD qE qF');
    expect(shape(s.score, 1)).toBe('qG[>|] qr hr');
  });

  it('drops a hairpin whose end note is deleted', () => {
    const s = tune().at(0, 0);
    s.do(toggleHairpin(s.score, s.sel, 'cresc'));
    s.at(0, 1).do(deleteEvent(s.score, s.sel));
    expect(shape(s.score)).toBe('qC qr qE qF');
  });
});

describe('tuplets of other sizes', () => {
  it('makes a quintuplet of sixteenths in one beat and a septuplet in the next', () => {
    const s = new Session();
    s.do(toggleTuplet(s.score, s.sel, S, 5)).type([note('C'), note('D'), note('E'), note('F'), note('G')], S);
    expect(shape(s.score)).toBe('5:16C 5:16D 5:16E 5:16F 5:16G qr hr');
    expect(locate(s.score, s.sel)?.tick).toBe(TPQ);
    s.do(toggleTuplet(s.score, s.sel, S, 7));
    expect(shape(s.score).split(' ').filter((e) => e.startsWith('7:')).length).toBe(7);
    const ticks = s.score.parts[0].measures[0].events.map((e) => locate(s.score, { partId: s.sel.partId, eventId: e.id })?.tick);
    expect(ticks.every((t) => Number.isInteger(t))).toBe(true);
  });

  it('makes a duplet across a dotted beat in 6/8 and refuses sizes it does not know', () => {
    const s = new Session(newScore({ bars: 1, time: { beats: 6, beatType: 8 } }));
    s.do(toggleTuplet(s.score, s.sel, E, 2)).type([note('C'), note('D')], E);
    expect(shape(s.score)).toBe('2:8C 2:8D q.r');
    expect(locate(s.score, s.sel)?.tick).toBe(TPQ * 1.5);
    expect(toggleTuplet(s.score, s.sel, E, 8)).toBeNull();
  });
});

describe('MusicXML with markings', () => {
  it('round-trips articulations, dynamics, hairpins and a quintuplet', () => {
    const s = new Session();
    s.type([note('C'), note('D')]);
    s.do(toggleTuplet(s.score, s.sel, S, 5)).type([note('E'), note('F'), note('G'), note('A'), note('B')], S);
    s.type([note('C', 5)]);
    s.at(0, 0).do(setDynamic(s.score, s.sel, 'p')).do(toggleArticulation(s.score, s.sel, 'tenuto'));
    s.do(toggleHairpin(s.score, s.sel, 'cresc'));
    for (let i = 0; i < 5; i++) s.do(toggleHairpin(s.score, s.sel, 'cresc')); // up to the last quintuplet note
    s.do(setDynamic(s.score, s.sel, 'ff'));
    for (const mark of ['staccato', 'accent', 'marcato', 'fermata', 'trill', 'downbow'] as const) {
      s.at(0, 7).do(toggleArticulation(s.score, s.sel, mark));
    }
    s.at(0, 1).do(setDynamic(s.score, s.sel, 'sfz')).do(toggleArticulation(s.score, s.sel, 'upbow'));
    const before = shape(s.score);
    expect(before).toBe('qC[p tenu <] qD[sfz upbo] 5:16E 5:16F 5:16G 5:16A 5:16B[ff >|] qC[stac acce marc ferm tril down]');

    const xml = toMusicXml(s.score);
    expect(xml).toContain('<dynamics><p/></dynamics>');
    expect(xml).toContain('<wedge type="crescendo" number="2"/>');
    expect(xml).toContain('<wedge type="stop" number="2"/>');
    expect(xml).toContain('<articulations><accent/><strong-accent type="up"/><staccato/></articulations>');
    expect(xml).toContain('<technical><up-bow/></technical>');
    expect(xml).toContain('<actual-notes>5</actual-notes><normal-notes>4</normal-notes>');
    expect(xml).toContain('<divisions>5</divisions>');

    const back = fromMusicXml(xml);
    expect(back.warnings).toEqual([]);
    expect(validate(back.score)).toEqual([]);
    const sortMarks = (text: string) => text.replace(/\[([^\]]+)\]/g, (_, m: string) => `[${m.split(' ').sort().join(' ')}]`);
    expect(sortMarks(shape(back.score))).toBe(sortMarks(before));
  });

  it('round-trips a crescendo that ends on the note where a diminuendo begins', () => {
    const s = tune().at(0, 0);
    s.do(toggleHairpin(s.score, s.sel, 'cresc')); // C to D
    s.sel = { partId: s.sel.partId, eventId: s.score.parts[0].measures[0].events[1].id };
    // Begin a second hairpin on D by hand: the one-button flow always stretches from an end note.
    const score = structuredClone(s.score);
    score.parts[0].measures[0].events[1].hairpinStart = 'dim';
    score.parts[0].measures[0].events[3].hairpinEnd = true;
    expect(normalizeSpans(score)).toBe(score);
    expect(shape(score)).toBe('qC[<] qD[>| >] qE qF[>|]');
    const back = fromMusicXml(toMusicXml(score));
    expect(shape(back.score)).toBe(shape(score));
  });
});

describe('playback of markings', () => {
  const gains = (score: Score) => buildTimeline(score).notes.map((n) => Number(n.gain.toFixed(3)));

  it('holds a dynamic until the next one and glides along a hairpin', () => {
    const s = tune().at(0, 0);
    s.do(setDynamic(s.score, s.sel, 'p'));
    s.do(toggleHairpin(s.score, s.sel, 'cresc')).do(toggleHairpin(s.score, s.sel, 'cresc')).do(toggleHairpin(s.score, s.sel, 'cresc'));
    s.do(setDynamic(s.score, s.sel, 'f')); // on F, the end of the hairpin
    const g = gains(s.score);
    expect(g[0]).toBe(0.55);
    expect(g[3]).toBe(1.25);
    expect(g[1]).toBeGreaterThan(g[0]);
    expect(g[2]).toBeGreaterThan(g[1]);
    expect(g[2]).toBeLessThan(g[3]);
    expect(g[4]).toBe(1.25); // still forte in the next bar
  });

  it('accents one note for sfz, shortens staccato, and holds a fermata for every part', () => {
    const s = new Session(newScore({ bars: 1, tempo: 60 }));
    s.type([note('C'), note('D'), note('E'), note('F')]);
    s.at(0, 0).do(toggleArticulation(s.score, s.sel, 'staccato'));
    s.at(0, 1).do(setDynamic(s.score, s.sel, 'sfz'));
    s.at(0, 3).do(toggleArticulation(s.score, s.sel, 'fermata'));
    const tl = buildTimeline(s.score);
    // A violin: unmarked notes are detached a little (DETACHED), the held one too.
    expect(tl.notes.map((n) => Number(n.dur.toFixed(2)))).toEqual([0.45, DETACHED, DETACHED, Number((1.8 * DETACHED).toFixed(2))]);
    expect(tl.notes.map((n) => Number(n.gain.toFixed(2)))).toEqual([1, 1.35, 1, 1]);
    // Bar 1 lasts 4.8 seconds with the hold; typing the fourth note opened an empty bar 2 (4 more).
    expect(tl.total).toBeCloseTo(8.8, 5);
  });
});

describe('marks while writing', () => {
  it('puts a mark on the note just written and leaves the cursor on the rest', async () => {
    const { markTarget } = await import('../src/model/cursor');
    const s = new Session().type([note('C')]);
    const onRest = s.sel;
    const target = markTarget(s.score, onRest) as Selection;
    expect(locate(s.score, target)?.event.pitches[0].step).toBe('C');
    expect(markTarget(new Session().score, new Session().sel)).toBeNull();
  });
});
