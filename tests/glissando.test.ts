import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import type { NoteValue } from '../src/model/durations';
import { deleteEvent, enterNote, setValue, setVoice, toggleChordPitch, type EditResult } from '../src/model/edit';
import { glissAt, normalizeGliss, toggleGliss } from '../src/model/gliss';
import { firstSelection, newScore, validate } from '../src/model/score';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const note = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const Q: NoteValue = { base: 'q', dots: 0 };
const H: NoteValue = { base: 'h', dots: 0 };

/** Bar contents like "qC/ qE hr": "/" marks a straight glissando, "≈" a wavy one. */
function shape(events: NoteEvent[] | undefined): string {
  return (events ?? [])
    .map((e) => `${e.base}${e.pitches.map((p) => p.step).join('') || 'r'}${e.tie ? '~' : ''}${e.gliss === 'wavy' ? '≈' : e.gliss ? '/' : ''}`)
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
  bar(m = 0) {
    return this.score.parts[0].measures[m];
  }
  at(bar: number, index: number, voice2 = false): this {
    const m = this.bar(bar);
    this.sel = { partId: this.score.parts[0].id, eventId: (voice2 ? (m.voice2 as NoteEvent[]) : m.events)[index].id };
    return this;
  }
  /** What the app does after every edit: drop glissandi with no note to go to, unless waiting at the cursor. */
  settle(): this {
    this.score = normalizeGliss(this.score, this.sel);
    return this;
  }
}

describe('glissando entry', () => {
  it('toggles a straight line on and off, and switches style', () => {
    const s = new Session().type([note('C'), note('G'), note('E'), note('C', 5)]).at(0, 0);
    s.do(toggleGliss(s.score, s.sel));
    expect(shape(s.bar().events)).toBe('qC/ qG qE qC');
    expect(glissAt(s.score, s.sel)).toBe('straight');
    s.do(toggleGliss(s.score, s.sel, 'wavy'));
    expect(shape(s.bar().events)).toBe('qC≈ qG qE qC');
    s.do(toggleGliss(s.score, s.sel, 'wavy'));
    expect(shape(s.bar().events)).toBe('qC qG qE qC');
    expect(glissAt(s.score, s.sel)).toBeNull();
  });

  it('needs a next event in the voice', () => {
    const score = newScore({ bars: 1 });
    score.parts[0].measures[0].events = [{ id: 'last', base: 'w', dots: 0, pitches: [note('C')] }];
    expect(toggleGliss(score, { partId: score.parts[0].id, eventId: 'last' })).toBeNull();
    // A rest that is not at the cursor is no target: the line is dropped straight away.
    const r = new Session().type([note('C')]).at(0, 0);
    r.do(toggleGliss(r.score, r.sel)).settle();
    expect(shape(r.bar().events)).toBe('qC qr hr');
  });

  it('waits on the rest at the cursor for the note it goes to, then joins it', () => {
    const s = new Session().type([note('C')]);
    // The cursor is on the rest after C, which is where the mark goes (as the app's markTarget does).
    const c = { partId: s.sel.partId, eventId: s.bar().events[0].id };
    s.score = (toggleGliss(s.score, c) as EditResult).score;
    s.settle();
    expect(shape(s.bar().events)).toBe('qC/ qr hr');
    s.type([note('A')]).settle();
    expect(shape(s.bar().events)).toBe('qC/ qA hr');
  });

  it('is dropped when the note after it is deleted, and removed with its own note', () => {
    const s = new Session().type([note('C'), note('E'), note('G')]).at(0, 0);
    s.do(toggleGliss(s.score, s.sel)).at(0, 1);
    s.do(toggleGliss(s.score, s.sel, 'wavy'));
    expect(shape(s.bar().events)).toBe('qC/ qE≈ qG qr');
    // Delete G: the wavy line from E has no note to go to, and the cursor moves on.
    s.at(0, 2).do(deleteEvent(s.score, s.sel)).at(0, 0).settle();
    expect(shape(s.bar().events)).toBe('qC/ qE qr qr');
    s.at(0, 0).do(deleteEvent(s.score, s.sel)).settle();
    expect(shape(s.bar().events)).toBe('qr qE qr qr');
    expect(s.bar().events.some((e) => e.gliss)).toBe(false);
  });

  it('crosses the barline to the first note of the next bar', () => {
    const s = new Session().type([note('C'), note('D'), note('E'), note('F'), note('C', 5)]).at(0, 3);
    s.do(toggleGliss(s.score, s.sel)).settle();
    expect(shape(s.bar(0).events)).toBe('qC qD qE qF/');
    expect(toMusicXml(s.score)).toMatch(/<measure number="2">[\s\S]*<slide type="stop"/);
  });

  it('travels with the note when its value changes', () => {
    const s = new Session().type([note('C'), note('D'), note('E'), note('F'), note('G'), note('A'), note('B'), note('C', 5)]).at(0, 3);
    s.do(toggleGliss(s.score, s.sel)).at(0, 3);
    expect(shape(s.bar(0).events)).toBe('qC qD qE qF/');
    // F becomes a half note: it ties over the barline (overwriting G), and the line leaves from the tied F, to A.
    s.do(setValue(s.score, s.sel, H)).settle();
    expect(`${shape(s.bar(0).events)} | ${shape(s.bar(1).events)}`).toBe('qC qD qE qF~ | qF/ qA qB qC');
    // Shortened, a rest comes between: a glissando never jumps a rest, so it goes.
    s.at(1, 0).do(setValue(s.score, s.sel, { base: '8', dots: 0 })).settle();
    expect(shape(s.bar(1).events)).toBe('8F 8r qA qB qC');
  });

  it('works in voice 2, pairing within that voice only', () => {
    const s = new Session().type([note('C', 5), note('D', 5)], H).at(0, 0);
    s.do(setVoice(s.score, s.sel, 2));
    s.type([note('E'), note('A', 3)]);
    s.at(0, 0, true).do(toggleGliss(s.score, s.sel, 'wavy')).settle();
    expect(shape(s.bar().voice2)).toBe('qE≈ qA hr');
    expect(shape(s.bar().events)).toBe('hC hD');
    const back = fromMusicXml(toMusicXml(s.score));
    expect(shape(back.score.parts[0].measures[0].voice2)).toBe('qE≈ qA hr');
    expect(shape(back.score.parts[0].measures[0].events)).toBe('hC hD');
  });
});

describe('glissando playback', () => {
  it('slides from the first note to the next over its length', () => {
    const s = new Session(newScore({ bars: 1, tempo: 60 })).type([note('C'), note('G')]).at(0, 0);
    s.do(toggleGliss(s.score, s.sel));
    const [c, g] = buildTimeline(s.score).notes;
    expect(c.midi).toBe(60);
    expect(c.glide).toEqual({ to: 67, start: 0 });
    expect(c.dur).toBeCloseTo(1);
    expect(g.glide).toBeUndefined();
  });

  it('pairs chord notes from the top, and starts after a tie', () => {
    const s = new Session(newScore({ bars: 1, tempo: 60 })).type([note('C'), note('C'), note('A')]).at(0, 0);
    s.do(toggleChordPitch(s.score, s.sel, note('E'), Q));
    s.at(0, 0);
    const score = structuredClone(s.score);
    const evs = score.parts[0].measures[0].events;
    evs[0].tie = true; // C+E tied into C, which glides to A
    evs[1].gliss = 'straight';
    const notes = buildTimeline(score).notes;
    const c = notes.find((n) => n.midi === 60);
    expect(c?.dur).toBeCloseTo(2);
    expect(c?.glide).toEqual({ to: 69, start: 1 });
    // E is not tied (C is the only shared pitch), so it does not glide.
    expect(notes.find((n) => n.midi === 64)?.glide).toBeUndefined();
  });

  it('does not glide towards a rest', () => {
    const s = new Session(newScore({ bars: 1 })).type([note('C')]);
    const score = structuredClone(s.score);
    score.parts[0].measures[0].events[0].gliss = 'straight';
    expect(buildTimeline(score).notes[0].glide).toBeUndefined();
  });
});

describe('glissando in MusicXML', () => {
  it('exports slide and glissando elements and reads them back', () => {
    const s = new Session().type([note('C'), note('G'), note('E'), note('C', 5)]).at(0, 0);
    s.do(toggleGliss(s.score, s.sel)).at(0, 2);
    s.do(toggleGliss(s.score, s.sel, 'wavy'));
    const xml = toMusicXml(s.score);
    expect(xml).toContain('<slide type="start" line-type="solid" number="1">gliss.</slide>');
    expect(xml).toContain('<slide type="stop" line-type="solid" number="1"/>');
    expect(xml).toContain('<glissando type="start" line-type="wavy" number="1"/>');
    expect(xml).toContain('<glissando type="stop" line-type="wavy" number="1"/>');
    const back = fromMusicXml(xml);
    expect(back.warnings).toEqual([]);
    expect(validate(back.score)).toEqual([]);
    expect(shape(back.score.parts[0].measures[0].events)).toBe('qC/ qG qE≈ qC');
  });

  it('reads a solid <glissando> as straight, and drops one that runs into a rest', () => {
    const xml = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>V</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type><notations><glissando type="start" line-type="solid"/></notations></note>
      <note><pitch><step>G</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type><notations><glissando type="stop"/><slide type="start"/></notations></note>
      <note><rest/><duration>2</duration><type>half</type></note>
      </measure></part></score-partwise>`;
    const back = fromMusicXml(xml);
    expect(shape(back.score.parts[0].measures[0].events)).toBe('qC/ qG hr');
  });
});
