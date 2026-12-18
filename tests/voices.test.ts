import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { stepSelection } from '../src/model/cursor';
import { TICKS_PER_QUARTER as TPQ } from '../src/model/durations';
import {
  deleteEvent,
  enterNote,
  enterNoteAt,
  enterRest,
  setTime,
  setVoice,
  toggleTie,
  toggleTuplet,
  transpose,
  type EditResult,
} from '../src/model/edit';
import { exampleScore } from '../src/model/example';
import { firstSelection, locate, newScore, pruneVoices, validate } from '../src/model/score';
import { toggleSlur } from '../src/model/spans';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const p = (step: Pitch['step'], octave = 4): Pitch => ({ step, alter: 0, octave });
const Q = { base: 'q', dots: 0 } as const;
const H = { base: 'h', dots: 0 } as const;

function shape(events: NoteEvent[] | undefined): string {
  if (!events) return '-';
  return events.map((e) => (e.measureRest ? 'R' : `${e.base}${e.pitches.length ? e.pitches.map((x) => x.step).join('') : 'r'}${e.tie ? '~' : ''}`)).join(' ');
}

/** A tiny editing session: apply results and keep the cursor, failing loudly on a refused edit. */
function session(score = newScore({ bars: 2 })) {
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
    bar(m = 0) {
      return s.score.parts[0].measures[m];
    },
  };
  return s;
}

describe('second voice', () => {
  it('opens voice 2 at the cursor, filled with rests, and closes it again if nothing is written', () => {
    const s = session();
    s.do(enterNote(s.score, s.sel, [p('E', 5)], Q)).do(enterNote(s.score, s.sel, [p('F', 5)], Q));
    // The cursor is on beat 3 of voice 1.
    s.do(setVoice(s.score, s.sel, 2));
    expect(locate(s.score, s.sel)).toMatchObject({ voice: 2, tick: 2 * TPQ });
    expect(shape(s.bar().voice2)).toBe('hr hr');
    s.do(setVoice(s.score, s.sel, 1));
    expect(s.bar().voice2).toBeUndefined();
    expect(locate(s.score, s.sel)).toMatchObject({ voice: 1, tick: 2 * TPQ });
  });

  it('writes notes into voice 2 without touching voice 1, and keeps both voices full', () => {
    const s = session();
    s.do(enterNote(s.score, s.sel, [p('E', 5)], H)).do(enterNote(s.score, s.sel, [p('D', 5)], H));
    s.sel = firstSelection(s.score) as Selection;
    s.do(setVoice(s.score, s.sel, 2));
    s.do(enterNote(s.score, s.sel, [p('C')], Q)).do(enterNote(s.score, s.sel, [p('B', 3)], Q)).do(enterNote(s.score, s.sel, [p('A', 3)], H));
    expect(shape(s.bar().events)).toBe('hE hD');
    expect(shape(s.bar().voice2)).toBe('qC qB hA');
    // Typing ran past the barline, so the cursor waits in a fresh voice 2 in bar 2.
    expect(locate(s.score, s.sel)).toMatchObject({ voice: 2, measureIdx: 1 });
    // Leaving it there unused closes it.
    expect(pruneVoices(s.score, firstSelection(s.score)).parts[0].measures[1].voice2).toBeUndefined();
  });

  it('runs ordinary commands on the voice that holds the cursor', () => {
    const s = session();
    s.do(setVoice(s.score, s.sel, 2));
    s.do(enterNote(s.score, s.sel, [p('G')], H)).do(enterNote(s.score, s.sel, [p('A')], H));
    s.sel = { partId: s.sel.partId, eventId: (s.bar().voice2 as NoteEvent[])[0].id };
    s.do(transpose(s.score, s.sel, 1));
    s.do(toggleTie(s.score, s.sel));
    expect(shape(s.bar().voice2)).toBe('hA~ hA');
    expect(shape(s.bar().events)).toBe('R');
    // The cursor walks through voice 2 only.
    const next = stepSelection(s.score, s.sel, 1) as Selection;
    expect(locate(s.score, next)).toMatchObject({ voice: 2, eventIdx: 1 });
    // A slur pairs notes within voice 2.
    s.do(toggleSlur(s.score, s.sel));
    const v2 = s.bar().voice2 as NoteEvent[];
    expect(v2[0].slurStart && v2[1].slurEnd).toBe(true);
    expect(s.bar().events[0].slurStart).toBeUndefined();
  });

  it('places notes by tap and makes tuplets in voice 2', () => {
    const s = session();
    s.do(setVoice(s.score, s.sel, 2));
    s.do(enterNoteAt(s.score, s.sel.partId, 0, 2 * TPQ, [p('D')], Q, false, 2));
    expect(shape(s.bar().voice2)).toBe('hr qD qr');
    expect(shape(s.bar().events)).toBe('R');
    s.do(toggleTuplet(s.score, s.sel, { base: '8', dots: 0 }, 3));
    expect(s.bar().voice2?.filter((e) => e.tuplet)).toHaveLength(3);
    expect(s.bar().events[0].measureRest).toBe(true);
  });

  it('removes voice 2 from a bar when its last note is deleted', () => {
    const s = session();
    s.do(enterNote(s.score, s.sel, [p('E', 5)], H));
    s.sel = firstSelection(s.score) as Selection;
    s.do(setVoice(s.score, s.sel, 2));
    s.do(enterNote(s.score, s.sel, [p('C')], Q)).do(enterNote(s.score, s.sel, [p('D')], Q));
    const first = (s.bar().voice2 as NoteEvent[])[0];
    s.sel = { partId: s.sel.partId, eventId: first.id };
    s.do(deleteEvent(s.score, s.sel));
    // One note left, so voice 2 stays.
    expect(shape(s.bar().voice2)).toBe('qr qD hr');
    s.sel = { partId: s.sel.partId, eventId: (s.bar().voice2 as NoteEvent[])[1].id };
    s.do(deleteEvent(s.score, s.sel));
    expect(s.bar().voice2).toBeUndefined();
    expect(locate(s.score, s.sel)).toMatchObject({ voice: 1 });
    expect(shape(s.bar().events)).toBe('hE hr');
  });

  it('refits voice 2 when the time signature changes', () => {
    const s = session();
    s.do(setVoice(s.score, s.sel, 2));
    s.do(enterNote(s.score, s.sel, [p('C')], Q)).do(enterNote(s.score, s.sel, [p('D')], Q)).do(enterNote(s.score, s.sel, [p('E')], H));
    s.do({ score: (setTime(s.score, 0, { beats: 3, beatType: 4 }) as EditResult).score, selection: null });
    expect(shape(s.bar().voice2)).toBe('qC qD qE');
    s.do({ score: (setTime(s.score, 0, { beats: 2, beatType: 4 }) as EditResult).score, selection: null });
    expect(shape(s.bar().voice2)).toBe('qC qD');
    // A voice 2 left with nothing in it goes.
    const back = s.score;
    s.do({ score: (setTime(back, 0, { beats: 3, beatType: 4 }) as EditResult).score, selection: null });
    expect(shape(s.bar().voice2)).toBe('qC qD qr');
  });

  it('round-trips a two-voice bar through MusicXML', () => {
    const s = session(newScore({ bars: 1 }));
    s.do(enterNote(s.score, s.sel, [p('E', 5)], H)).do(enterNote(s.score, s.sel, [p('G', 5)], H));
    s.sel = firstSelection(s.score) as Selection;
    s.do(setVoice(s.score, s.sel, 2));
    s.do(enterNote(s.score, s.sel, [p('C', 4)], Q)).do(enterRest(s.score, s.sel, Q)).do(enterNote(s.score, s.sel, [p('B', 3), p('D', 4)], H));
    const xml = toMusicXml(s.score);
    expect(xml).toContain('<backup><duration>4</duration></backup>');
    expect(xml).toContain('<voice>2</voice>');
    const back = fromMusicXml(xml);
    expect(back.warnings).toEqual([]);
    expect(validate(back.score)).toEqual([]);
    const m = back.score.parts[0].measures[0];
    expect(shape(m.events)).toBe('hE hG');
    expect(shape(m.voice2)).toBe('qC qr hBD');
  });

  it('keeps up to four voices and warns only about a fifth', () => {
    const note = (step: string, voice: number, backup = false) =>
      `${backup ? '<backup><duration>4</duration></backup>' : ''}<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration><voice>${voice}</voice><type>whole</type></note>`;
    const xml =
      '<score-partwise><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list>' +
      `<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>` +
      `${note('E', 1)}${note('C', 2, true)}${note('A', 3, true)}${note('F', 4, true)}${note('G', 5, true)}</measure></part></score-partwise>`;
    const { score, warnings } = fromMusicXml(xml);
    expect(shape(score.parts[0].measures[0].events)).toBe('wE');
    expect(shape(score.parts[0].measures[0].voice2)).toBe('wC');
    expect(shape(score.parts[0].measures[0].voice3)).toBe('wA');
    expect(shape(score.parts[0].measures[0].voice4)).toBe('wF');
    expect(warnings).toEqual(['1 notes in extra voices were left out (four voices per staff at most).']);
  });

  it('plays both voices', () => {
    const s = session(newScore({ bars: 1 }));
    s.do(enterNote(s.score, s.sel, [p('E', 5)], H));
    s.sel = firstSelection(s.score) as Selection;
    s.do(setVoice(s.score, s.sel, 2));
    s.do(enterNote(s.score, s.sel, [p('C', 4)], Q)).do(enterNote(s.score, s.sel, [p('D', 4)], Q));
    const tl = buildTimeline(s.score);
    expect(tl.notes.map((n) => [n.midi, Number(n.time.toFixed(3))])).toEqual([
      [76, 0],
      [60, 0],
      [62, 0.625],
    ]);
  });

  it('loads and validates a score saved before voices existed', () => {
    const old: Score = JSON.parse(JSON.stringify(exampleScore()));
    expect(old.parts.every((part) => part.measures.every((m) => !('voice2' in m)))).toBe(true);
    expect(validate(old)).toEqual([]);
    expect(pruneVoices(old)).toBe(old);
    // validate also catches a broken voice 2.
    old.parts[0].measures[0].voice2 = [{ id: 'x', base: 'q', dots: 0, pitches: [p('C')] }];
    expect(validate(old)[0]).toMatch(/voice 2/);
  });
});
