import { describe, expect, it } from 'vitest';
import { DETACHED, buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { stepSelection } from '../src/model/cursor';
import {
  deleteEvent,
  enterNote,
  enterRest,
  setTime,
  setValue,
  toggleTie,
  toggleTuplet,
  type EditResult,
} from '../src/model/edit';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { normalizeSpans, shortenSlur, slurRole, toggleSlur } from '../src/model/spans';
import { TICKS_PER_QUARTER as TPQ, type NoteValue } from '../src/model/durations';
import type { Pitch, Score, Selection } from '../src/model/types';

const note = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const Q: NoteValue = { base: 'q', dots: 0 };
const E: NoteValue = { base: '8', dots: 0 };

function shape(score: Score, bar = 0, part = 0): string {
  return score.parts[part].measures[bar].events
    .map((e) => {
      const body = e.measureRest ? 'R' : `${e.base}${'.'.repeat(e.dots)}${e.pitches.map((p) => p.step).join('') || 'r'}`;
      return `${e.slurEnd ? ')' : ''}${e.tuplet ? `${e.tuplet.actual}:` : ''}${body}${e.tie ? '~' : ''}${e.slurStart ? '(' : ''}`;
    })
    .join(' ');
}

class Session {
  score: Score;
  sel: Selection;
  constructor(score = newScore({ bars: 2 })) {
    this.score = score;
    this.sel = firstSelection(score) as Selection;
  }
  do(result: EditResult | null): this {
    expect(result).not.toBeNull();
    this.score = (result as EditResult).score;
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

describe('triplets', () => {
  it('makes a triplet on a rest and fills it by typing', () => {
    const s = new Session();
    s.do(toggleTuplet(s.score, s.sel, E));
    expect(shape(s.score)).toBe('3:8r 3:8r 3:8r qr hr');
    expect(locate(s.score, s.sel)?.tick).toBe(0);
    s.type([note('C'), note('D'), note('E')], E);
    expect(shape(s.score)).toBe('3:8C 3:8D 3:8E qr hr');
    // The cursor has left the triplet: the next note is an ordinary one on beat 2.
    expect(locate(s.score, s.sel)?.tick).toBe(TPQ);
    s.type([note('F')]);
    expect(shape(s.score)).toBe('3:8C 3:8D 3:8E qF hr');
  });

  it('turns a note into the first note of a triplet and moves to the second slot', () => {
    const s = new Session();
    s.type([note('G')]).at(0, 0);
    s.do(toggleTuplet(s.score, s.sel, Q));
    expect(shape(s.score)).toBe('3:qG 3:qr 3:qr hr');
    expect(locate(s.score, s.sel)?.tick).toBe((TPQ * 2) / 3);
  });

  it('allows a long and a short note inside one triplet, and cuts what does not fit', () => {
    const s = new Session();
    s.do(toggleTuplet(s.score, s.sel, E));
    s.type([note('C')], Q).type([note('D')], E);
    expect(shape(s.score)).toBe('3:qC 3:8D qr hr');
    s.at(0, 1).type([note('E')], { base: 'h', dots: 0 });
    expect(shape(s.score)).toBe('3:qC 3:8E qr hr');
  });

  it('refuses a triplet that would cross the barline', () => {
    const s = new Session();
    s.do(enterRest(s.score, s.sel, { base: 'h', dots: 1 }));
    expect(toggleTuplet(s.score, s.sel, { base: 'h', dots: 0 })).toBeNull();
    s.do(toggleTuplet(s.score, s.sel, E));
    expect(shape(s.score)).toBe('h.r 3:8r 3:8r 3:8r');
  });

  it('deleting notes keeps the triplet until it is empty', () => {
    const s = new Session();
    s.do(toggleTuplet(s.score, s.sel, E)).type([note('C'), note('D')], E);
    s.at(0, 0).do(deleteEvent(s.score, s.sel));
    expect(shape(s.score)).toBe('3:8r 3:8D 3:8r qr hr');
    s.at(0, 1).do(deleteEvent(s.score, s.sel));
    expect(shape(s.score)).toBe('R');
  });

  it('removes a triplet with the same command, and an ordinary note written over one replaces it', () => {
    const s = new Session();
    s.type([note('A')]);
    s.do(toggleTuplet(s.score, s.sel, E)).type([note('C'), note('D'), note('E')], E);
    expect(shape(s.score)).toBe('qA 3:8C 3:8D 3:8E hr');
    s.at(0, 2).do(toggleTuplet(s.score, s.sel, E));
    expect(shape(s.score)).toBe('qA qr hr');

    const t = new Session();
    t.type([note('A')]);
    t.do(toggleTuplet(t.score, t.sel, E)).type([note('C')], E);
    t.at(0, 0).do(setValue(t.score, t.sel, { base: 'h', dots: 0 }));
    expect(shape(t.score)).toBe('hA hr');
  });

  it('ties out of a triplet and survives a change of time signature only when it still fits', () => {
    const s = new Session();
    s.do(enterRest(s.score, s.sel, { base: 'h', dots: 1 }));
    s.do(toggleTuplet(s.score, s.sel, E)).type([note('C'), note('D'), note('E')], E);
    s.at(0, 3).do(toggleTie(s.score, s.sel));
    expect(shape(s.score, 0)).toBe('h.r 3:8C 3:8D 3:8E~');
    expect(shape(s.score, 1)).toBe('8E 8r qr hr');
    s.do(setTime(s.score, 0, { beats: 3, beatType: 4 }));
    expect(shape(s.score, 0)).toBe('R');
    expect(shape(s.score, 1)).toBe('8E 8r qr qr');
  });

  it('plays triplet notes at a third of the beat each', () => {
    const s = new Session(newScore({ bars: 1, tempo: 60 }));
    s.do(toggleTuplet(s.score, s.sel, E)).type([note('C'), note('D'), note('E')], E).type([note('F')]);
    const times = buildTimeline(s.score).notes.map((n) => [Number(n.time.toFixed(4)), Number(n.dur.toFixed(4))]);
    // Each sounds DETACHED of its value (a violin's unslurred notes).
    const third = Number(((1 / 3) * DETACHED).toFixed(4));
    expect(times).toEqual([
      [0, third],
      [0.3333, third],
      [0.6667, third],
      [1, DETACHED],
    ]);
  });

  it('steps through a triplet like any other notes', () => {
    const s = new Session();
    s.do(toggleTuplet(s.score, s.sel, E));
    const second = stepSelection(s.score, s.sel, 1) as Selection;
    expect(locate(s.score, second)?.tick).toBe(TPQ / 3);
  });
});

describe('slurs', () => {
  const tune = () => new Session().type([note('C'), note('D'), note('E'), note('F'), note('G')]);

  it('slurs to the next note, then stretches with each press', () => {
    const s = tune().at(0, 0);
    s.do(toggleSlur(s.score, s.sel));
    expect(shape(s.score)).toBe('qC( )qD qE qF');
    expect(slurRole(s.score, s.sel)).toBe('end');
    s.do(toggleSlur(s.score, s.sel)).do(toggleSlur(s.score, s.sel));
    expect(shape(s.score)).toBe('qC( qD qE )qF');
    s.at(0, 1);
    expect(slurRole(s.score, s.sel)).toBe('middle');
  });

  it('carries a slur over the barline and shortens it note by note', () => {
    const s = tune().at(0, 2);
    s.do(toggleSlur(s.score, s.sel)).do(toggleSlur(s.score, s.sel));
    expect(shape(s.score, 0)).toBe('qC qD qE( qF');
    expect(shape(s.score, 1)).toBe(')qG qr hr');
    s.do(shortenSlur(s.score, s.sel));
    expect(shape(s.score, 0)).toBe('qC qD qE( )qF');
    s.do(shortenSlur(s.score, s.sel));
    expect(shape(s.score, 0)).toBe('qC qD qE qF');
  });

  it('removes the slur from its first note, and lets one slur end where the next begins', () => {
    const s = tune().at(0, 0);
    s.do(toggleSlur(s.score, s.sel));
    s.at(0, 1).do(toggleSlur(s.score, s.sel)); // D is the end: stretch to E
    s.at(0, 2);
    expect(slurRole(s.score, s.sel)).toBe('end');
    s.at(0, 0).do(toggleSlur(s.score, s.sel));
    expect(shape(s.score)).toBe('qC qD qE qF');

    const t = tune().at(0, 0);
    t.do(toggleSlur(t.score, t.sel)); // C-D, cursor on D
    t.at(0, 1);
    const second = toggleSlur(t.score, { partId: t.sel.partId, eventId: t.score.parts[0].measures[0].events[2].id });
    t.do(second); // E-F
    expect(shape(t.score)).toBe('qC( )qD qE( )qF');
  });

  it('keeps a slur when its note changes length, and drops it when an end is deleted', () => {
    const s = tune().at(0, 0);
    s.do(toggleSlur(s.score, s.sel));
    s.at(0, 0).do(setValue(s.score, s.sel, E));
    expect(shape(s.score)).toBe('8C( 8r )qD qE qF');
    s.at(0, 2).do(deleteEvent(s.score, s.sel));
    expect(shape(s.score)).toBe('8C( 8r qr qE qF');
    const cleaned = normalizeSpans(s.score);
    expect(shape(cleaned)).toBe('8C 8r qr qE qF');
    expect(normalizeSpans(cleaned)).toBe(cleaned);
  });

  it('has nothing to slur to from the last note', () => {
    const s = new Session().type([note('C')]).at(0, 0);
    expect(toggleSlur(s.score, s.sel)).toBeNull();
  });
});

describe('MusicXML with triplets and slurs', () => {
  it('round-trips them', () => {
    const s = new Session();
    s.type([note('A')]);
    s.do(toggleTuplet(s.score, s.sel, E)).type([note('C', 5)], Q).type([note('D', 5, 1)], E);
    s.do(toggleTuplet(s.score, s.sel, Q)).type([note('E', 5)], Q);
    s.at(0, 0).do(toggleSlur(s.score, s.sel)).do(toggleSlur(s.score, s.sel));
    expect(shape(s.score)).toBe('qA( 3:qC )3:8D 3:qE 3:qr 3:qr');

    const xml = toMusicXml(s.score);
    expect(xml).toContain('<divisions>3</divisions>');
    expect(xml).toContain('<type>quarter</type><time-modification>');
    expect(xml).toContain('<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>');
    expect(xml.match(/<tuplet type="start"/g)?.length).toBe(2);
    expect(xml.match(/<tuplet type="stop"/g)?.length).toBe(2);
    expect(xml).toContain('<slur type="start" number="1"/>');
    expect(xml).toContain('<slur type="stop" number="1"/>');

    const back = fromMusicXml(xml);
    expect(back.warnings).toEqual([]);
    expect(validate(back.score)).toEqual([]);
    expect(shape(back.score, 0)).toBe(shape(s.score, 0));
    expect(shape(back.score, 1)).toBe(shape(s.score, 1));
  });

  it('reads triplets and quintuplets from a file with no tuplet brackets', () => {
    const tm = (a: number, n: number) => `<time-modification><actual-notes>${a}</actual-notes><normal-notes>${n}</normal-notes></time-modification>`;
    const n = (step: string, dur: number, type: string, extra = '') =>
      `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${dur}</duration><voice>1</voice><type>${type}</type>${extra}</note>`;
    const xml = `<score-partwise><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">
      <measure number="1"><attributes><divisions>60</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>
        ${n('C', 20, 'eighth', tm(3, 2))}${n('D', 20, 'eighth', tm(3, 2))}<note><rest/><duration>20</duration><voice>1</voice><type>eighth</type>${tm(3, 2)}</note>
        ${n('E', 60, 'quarter')}
        ${[0, 1, 2, 3, 4].map(() => n('G', 12, '16th', tm(5, 4))).join('')}
        ${n('A', 60, 'quarter')}
      </measure></part></score-partwise>`;
    const { score, warnings } = fromMusicXml(xml);
    expect(validate(score)).toEqual([]);
    expect(shape(score)).toBe('3:8C 3:8D 3:8r qE 5:16G 5:16G 5:16G 5:16G 5:16G qA');
    expect(warnings).toEqual([]);
  });
});
