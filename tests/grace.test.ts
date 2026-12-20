import { describe, expect, it } from 'vitest';
import { ACCIACCATURA_SECONDS, DETACHED, buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { stepSelection } from '../src/model/cursor';
import { deleteEvent, enterNote, setValue, setVoice, toggleTuplet, type EditResult } from '../src/model/edit';
import {
  addGrace,
  deleteGrace,
  locateGrace,
  setGraceAccidental,
  setGracePitch,
  setGraceSlash,
  setGraceValue,
  transposeGrace,
} from '../src/model/grace';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import type { Pitch, Score, Selection } from '../src/model/types';
import { guideText } from '../src/ui/guide';

const p = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const Q = { base: 'q', dots: 0 } as const;

function session(score = newScore({ bars: 2, tempo: 60 })) {
  const s = {
    score,
    sel: firstSelection(score) as Selection,
    do(r: EditResult | null) {
      expect(r).not.toBeNull();
      s.score = (r as EditResult).score;
      s.sel = (r as EditResult).selection ?? s.sel;
      expect(validate(s.score)).toEqual([]);
      return s;
    },
    ev(i: number, m = 0) {
      return s.score.parts[0].measures[m].events[i];
    },
  };
  return s;
}

/** C5 and D5 quarters, with the cursor back on the C. */
function twoNotes() {
  const s = session();
  s.do(enterNote(s.score, s.sel, [p('C', 5)], Q)).do(enterNote(s.score, s.sel, [p('D', 5)], Q));
  s.sel = { partId: s.score.parts[0].id, eventId: s.ev(0).id };
  return s;
}

describe('grace notes: editing', () => {
  it('adds a grace note at the main note pitch and selects it, without touching the bar', () => {
    const s = twoNotes();
    const before = s.score.parts[0].measures[0].events.map((e) => e.id);
    s.do(addGrace(s.score, s.sel, true));
    expect(s.score.parts[0].measures[0].events.map((e) => e.id)).toEqual(before);
    expect(s.ev(0).graces).toEqual([{ id: s.sel.grace, base: '8', pitches: [p('C', 5)], slash: true }]);
    expect(s.sel.eventId).toBe(s.ev(0).id);
    expect(locateGrace(s.score, s.sel)?.index).toBe(0);
    expect(locate(s.score, s.sel)?.event.id).toBe(s.ev(0).id);
  });

  it('types a run: pitch, then another grace after it, which copies it', () => {
    const s = twoNotes();
    s.do(addGrace(s.score, s.sel, true)).do(setGracePitch(s.score, s.sel, p('E', 5)));
    s.do(addGrace(s.score, s.sel, true)).do(setGracePitch(s.score, s.sel, p('D', 5)));
    expect(s.ev(0).graces?.map((g) => g.pitches[0].step)).toEqual(['E', 'D']);
    expect(s.ev(0).graces?.every((g) => g.slash)).toBe(true);
    // A new grace goes after the selected one, not at the end.
    s.sel = { ...s.sel, grace: s.ev(0).graces?.[0].id };
    s.do(addGrace(s.score, s.sel, true));
    expect(s.ev(0).graces?.map((g) => g.pitches[0].step)).toEqual(['E', 'E', 'D']);
  });

  it('moves, alters, re-values and switches the kind of the selected grace note only', () => {
    const s = twoNotes();
    s.do(addGrace(s.score, s.sel, false));
    expect(s.ev(0).graces?.[0].slash).toBeUndefined();
    s.do(transposeGrace(s.score, s.sel, 1));
    expect(s.ev(0).graces?.[0].pitches).toEqual([p('D', 5)]);
    expect(s.ev(0).pitches).toEqual([p('C', 5)]);
    s.do(setGraceAccidental(s.score, s.sel, -1));
    expect(s.ev(0).graces?.[0].pitches).toEqual([p('D', 5, -1)]);
    s.do(setGraceValue(s.score, s.sel, '16'));
    expect(s.ev(0).graces?.[0].base).toBe('16');
    expect(setGraceValue(s.score, s.sel, 'h')).toBeNull();
    s.do(setGraceSlash(s.score, s.sel, true));
    expect(s.ev(0).graces?.[0].slash).toBe(true);
  });

  it('deletes a grace note, selecting the one before it, then the main note', () => {
    const s = twoNotes();
    s.do(addGrace(s.score, s.sel, true)).do(addGrace(s.score, s.sel, true));
    const [first] = s.ev(0).graces ?? [];
    s.do(deleteGrace(s.score, s.sel));
    expect(s.sel.grace).toBe(first.id);
    s.do(deleteGrace(s.score, s.sel));
    expect(s.ev(0).graces).toBeUndefined();
    expect(s.sel).toEqual({ partId: s.score.parts[0].id, eventId: s.ev(0).id });
  });

  it('only goes on notes', () => {
    const s = session();
    expect(addGrace(s.score, s.sel, true)).toBeNull();
  });

  it('travels with the note when its value changes, and goes when the note does', () => {
    const s = twoNotes();
    s.do(addGrace(s.score, s.sel, true));
    const graces = s.ev(0).graces;
    s.do(setValue(s.score, { partId: s.sel.partId, eventId: s.sel.eventId }, { base: 'h', dots: 0 }));
    expect(s.ev(0).graces).toEqual(graces);
    // A tuplet made from the note keeps them on its first note.
    s.do(toggleTuplet(s.score, { partId: s.sel.partId, eventId: s.ev(0).id }, Q, 3));
    expect(s.ev(0).tuplet).toBeDefined();
    expect(s.ev(0).graces).toEqual(graces);
  });

  it('stays on the first piece of a note written across the barline', () => {
    const s = session();
    for (let i = 0; i < 4; i++) s.do(enterNote(s.score, s.sel, [p('C', 5)], Q));
    s.do(addGrace(s.score, { partId: s.sel.partId, eventId: s.ev(3).id }, true));
    s.do(setValue(s.score, { partId: s.sel.partId, eventId: s.sel.eventId }, { base: 'h', dots: 0 }));
    expect(s.ev(3)).toMatchObject({ tie: true, graces: [{ slash: true }] });
    expect(s.ev(0, 1).pitches).toEqual([p('C', 5)]);
    expect(s.ev(0, 1).graces).toBeUndefined();
  });

  it('removes grace notes with their main note', () => {
    const s = twoNotes();
    s.do(addGrace(s.score, s.sel, true));
    s.do(deleteEvent(s.score, { partId: s.sel.partId, eventId: s.sel.eventId }));
    expect(s.ev(0).pitches).toEqual([]);
    expect(s.ev(0).graces).toBeUndefined();
  });

  it('works in voice 2', () => {
    const s = twoNotes();
    s.do(setVoice(s.score, s.sel, 2)).do(enterNote(s.score, s.sel, [p('A', 4)], Q));
    const v2 = s.score.parts[0].measures[0].voice2 ?? [];
    s.sel = { partId: s.sel.partId, eventId: v2[0].id };
    s.do(addGrace(s.score, s.sel, true)).do(transposeGrace(s.score, s.sel, -1));
    expect(s.score.parts[0].measures[0].voice2?.[0].graces?.[0].pitches).toEqual([p('G', 4)]);
    expect(s.ev(0).graces).toBeUndefined();
    expect(locateGrace(s.score, s.sel)?.loc.voice).toBe(2);
  });

  it('steps through grace notes with the arrow keys', () => {
    const s = twoNotes();
    const d = { partId: s.sel.partId, eventId: s.ev(1).id };
    s.do(addGrace(s.score, d, true)).do(addGrace(s.score, s.sel, true));
    const [g1, g2] = s.ev(1).graces ?? [];
    const c = { partId: s.sel.partId, eventId: s.ev(0).id };
    const right = (sel: Selection) => stepSelection(s.score, sel, 1) as Selection;
    const left = (sel: Selection) => stepSelection(s.score, sel, -1) as Selection;
    expect(right(c)).toEqual({ ...d, grace: g1.id });
    expect(right({ ...d, grace: g1.id })).toEqual({ ...d, grace: g2.id });
    expect(right({ ...d, grace: g2.id })).toEqual(d);
    expect(left(d)).toEqual({ ...d, grace: g2.id });
    expect(left({ ...d, grace: g1.id })).toEqual(c);
  });
});

describe('grace notes: playback', () => {
  /** At 60 bpm a quarter note lasts one second. */
  function graced(slash: boolean, count = 1, dots: 0 | 1 = 0) {
    const s = twoNotes();
    s.do(addGrace(s.score, s.sel, slash));
    for (let i = 1; i < count; i++) s.do(addGrace(s.score, s.sel, slash));
    if (dots) s.do(setValue(s.score, { partId: s.sel.partId, eventId: s.sel.eventId }, { base: 'q', dots: 1 }));
    return s.score;
  }

  it('crushes an acciaccatura in on the beat and starts the main note just after', () => {
    const notes = buildTimeline(graced(true)).notes;
    expect(notes[0]).toMatchObject({ time: 0, midi: 72 });
    expect(notes[0].dur).toBeCloseTo(ACCIACCATURA_SECONDS);
    expect(notes[1].time).toBeCloseTo(ACCIACCATURA_SECONDS);
    // The violin's unslurred main note is detached a little (DETACHED of what is left of it).
    expect(notes[1].dur).toBeCloseTo((1 - ACCIACCATURA_SECONDS) * DETACHED);
    expect(notes[2].time).toBeCloseTo(1);
  });

  it('plays a run quickly, one after another', () => {
    const notes = buildTimeline(graced(true, 3)).notes;
    expect(notes.slice(0, 3).map((n) => Math.round(n.time * 1000))).toEqual([0, 60, 120]);
    expect(notes[3].time).toBeCloseTo(0.18);
  });

  it('gives an appoggiatura half the note, or two thirds of a dotted note', () => {
    const plain = buildTimeline(graced(false)).notes;
    expect(plain[0].dur).toBeCloseTo(0.5);
    expect(plain[1].time).toBeCloseTo(0.5);
    expect(plain[1].dur).toBeCloseTo(0.5 * DETACHED);
    const dotted = buildTimeline(graced(false, 1, 1)).notes;
    expect(dotted[0].dur).toBeCloseTo(1);
    expect(dotted[1].time).toBeCloseTo(1);
    expect(dotted[1].dur).toBeCloseTo(0.5 * DETACHED);
  });

  it('plays at the main note dynamic', () => {
    const score = graced(true);
    score.parts[0].measures[0].events[0].dynamic = 'ff';
    const [grace, main] = buildTimeline(score).notes;
    expect(grace.gain).toBe(main.gain);
    expect(grace.gain).toBeCloseTo(1.5);
  });
});

describe('grace notes: MusicXML', () => {
  function graceScore(): Score {
    const s = twoNotes();
    s.do(addGrace(s.score, s.sel, true)).do(setGracePitch(s.score, s.sel, p('F', 5, 1)));
    s.do(addGrace(s.score, s.sel, true)).do(setGracePitch(s.score, s.sel, p('E', 5)));
    s.do(setGraceValue(s.score, s.sel, '16'));
    s.do(addGrace(s.score, { partId: s.sel.partId, eventId: s.ev(1).id }, false));
    return s.score;
  }

  it('writes grace notes before their note, with a type and no duration', () => {
    const xml = toMusicXml(graceScore());
    expect(xml).toContain('<note><grace slash="yes"/><pitch><step>F</step><alter>1</alter><octave>5</octave></pitch><voice>1</voice><type>eighth</type><accidental>sharp</accidental><beam number="1">begin</beam></note>');
    expect(xml).toContain('<note><grace/><pitch><step>D</step><octave>5</octave></pitch><voice>1</voice><type>eighth</type></note>');
    const graceNotes = xml.split('\n').filter((l) => l.includes('<grace'));
    expect(graceNotes).toHaveLength(3);
    expect(graceNotes.every((l) => !l.includes('<duration>'))).toBe(true);
    expect(xml.indexOf('<grace/>')).toBeLessThan(xml.indexOf('<step>D</step><octave>5</octave></pitch><duration>'));
  });

  it('round-trips grace notes', () => {
    const score = graceScore();
    const back = fromMusicXml(toMusicXml(score));
    expect(back.warnings).toEqual([]);
    expect(validate(back.score)).toEqual([]);
    const strip = (s: Score) => s.parts[0].measures[0].events.map((e) => e.graces?.map(({ id: _, ...g }) => g));
    expect(strip(back.score)).toEqual(strip(score));
  });

  it('imports grace chords, and warns about grace notes with no note after them', () => {
    const xml = `<?xml version="1.0"?>
<score-partwise version="4.0">
  <part-list><score-part id="P1"><part-name>Piano</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time></attributes>
      <note><grace slash="yes"/><pitch><step>E</step><octave>5</octave></pitch><voice>1</voice><type>16th</type></note>
      <note><grace slash="yes"/><chord/><pitch><step>G</step><octave>5</octave></pitch><voice>1</voice><type>16th</type></note>
      <note><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note><grace/><pitch><step>B</step><octave>4</octave></pitch><voice>1</voice><type>eighth</type></note>
      <note><rest/><duration>1</duration><voice>1</voice><type>quarter</type></note>
      <note><grace/><pitch><step>A</step><octave>4</octave></pitch><voice>1</voice><type>eighth</type></note>
    </measure>
  </part>
</score-partwise>`;
    const { score, warnings } = fromMusicXml(xml);
    expect(validate(score)).toEqual([]);
    const ev = score.parts[0].measures[0].events[0];
    expect(ev.graces).toMatchObject([{ base: '16', slash: true, pitches: [p('E', 5), p('G', 5)] }]);
    expect(warnings).toEqual(['2 grace notes with no note after them were left out.']);
  });

  it('keeps loading saved scores from before grace notes', () => {
    const s = twoNotes();
    expect(JSON.stringify(s.score)).not.toContain('graces');
    expect(buildTimeline(s.score).notes).toHaveLength(2);
  });
});

describe('grace notes: guide line', () => {
  it('says which grace note is selected and what to do next', () => {
    const s = twoNotes();
    s.do(addGrace(s.score, s.sel, true)).do(transposeGrace(s.score, s.sel, 1));
    const g = { score: s.score, selection: s.sel, value: Q, pencil: false, playing: false, showPiano: false, tab: 'notes' as const };
    expect(guideText({ ...g, touch: false })).toBe('Grace note D5 before C5. Type A to G to change it, / for another.');
    expect(guideText({ ...g, touch: true })).toBe('Grace note D5 before C5. Tap a piano key to change it.');
    s.do(setGraceSlash(s.score, s.sel, false));
    expect(guideText({ ...g, score: s.score, touch: false })).toMatch(/^Appoggiatura D5 before C5/);
  });
});
