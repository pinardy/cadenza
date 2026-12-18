import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { parseNative } from '../src/io/files';
import { partNotes } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { stepSelection } from '../src/model/cursor';
import { TICKS_PER_QUARTER as TPQ } from '../src/model/durations';
import { deleteEvent, deleteBar, enterNote, insertBar, setPickup, setTime, setVoice, toggleTie, toggleTuplet, transpose, type EditResult } from '../src/model/edit';
import { isEmptyBar } from '../src/model/pages';
import { copyRange, pasteClip, wholeRange } from '../src/model/range';
import { firstSelection, locate, newScore, pruneVoices, validate } from '../src/model/score';
import { toggleSlur } from '../src/model/spans';
import type { NoteEvent, Pitch, Score, Selection, VoiceNo } from '../src/model/types';
import { allEvents, hasExtraVoices, nextVoice, setVoiceEvents, voiceEvents, voicesOf, voiceStem } from '../src/model/voices';
import { defaultBindings, dispatch, findConflict, type CommandLayer } from '../src/ui/keymap';

const p = (step: Pitch['step'], octave = 4): Pitch => ({ step, alter: 0, octave });
const Q = { base: 'q', dots: 0 } as const;
const H = { base: 'h', dots: 0 } as const;
const W = { base: 'w', dots: 0 } as const;

function shape(events: NoteEvent[] | undefined): string {
  if (!events) return '-';
  return events.map((e) => (e.measureRest ? 'R' : `${e.base}${e.pitches.length ? e.pitches.map((x) => x.step).join('') : 'r'}${e.tie ? '~' : ''}`)).join(' ');
}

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
    /** Put the cursor on the first event of a voice in a bar. */
    at(voice: VoiceNo, m = 0) {
      s.sel = { partId: s.score.parts[0].id, eventId: (voiceEvents(s.bar(m), voice) as NoteEvent[])[0].id };
      return s;
    },
    voice(v: VoiceNo) {
      return s.do(setVoice(s.score, s.sel, v));
    },
    note(pitch: Pitch, value: { base: 'q' | 'h' | 'w'; dots: 0 } = Q) {
      return s.do(enterNote(s.score, s.sel, [pitch], value));
    },
    bar(m = 0) {
      return s.score.parts[0].measures[m];
    },
  };
  return s;
}

/** One bar, SATB on one staff: soprano (1) and alto (2) halves, tenor (3) and bass (4) wholes. */
function satb() {
  const s = session(newScore({ bars: 1 }));
  s.note(p('E', 5), H).note(p('D', 5), H);
  s.at(1).voice(2).note(p('C', 5), H).note(p('B', 4), H);
  s.at(1).voice(3).note(p('G', 4), W);
  s.at(1).voice(4).note(p('C', 4), W);
  // Typing ran on into a fresh bar; with the cursor gone from it, its empty voice 4 goes.
  s.score = pruneVoices(s.score, null);
  s.sel = firstSelection(s.score) as Selection;
  return s;
}

describe('voice helpers', () => {
  it('read and write each voice of a bar', () => {
    const bar = { events: [{ id: 'a', base: 'w' as const, dots: 0 as const, pitches: [] }] };
    expect(voicesOf(bar).map((v) => v.voice)).toEqual([1]);
    expect(hasExtraVoices(bar)).toBe(false);
    setVoiceEvents(bar, 3, [{ id: 'c', base: 'w', dots: 0, pitches: [p('C')] }]);
    expect(voicesOf(bar).map((v) => v.voice)).toEqual([1, 3]);
    expect(voiceEvents(bar, 2)).toBeUndefined();
    expect(allEvents(bar).map((e) => e.id)).toEqual(['a', 'c']);
    setVoiceEvents(bar, 3, undefined);
    expect('voice3' in bar).toBe(false);
  });

  it('gives stems by voice, and cycles 1 to 4', () => {
    expect([1, 2, 3, 4].map((v) => voiceStem(v as VoiceNo, true))).toEqual([1, -1, 1, -1]);
    expect(voiceStem(3, false)).toBe(0);
    expect([1, 2, 3, 4].map((v) => nextVoice(v as VoiceNo))).toEqual([2, 3, 4, 1]);
  });
});

describe('voices 3 and 4', () => {
  it('opens voice 3 and 4 at the cursor, filled with rests, and closes an unused one when leaving', () => {
    const s = session();
    s.note(p('E', 5)).note(p('F', 5));
    s.voice(3);
    expect(locate(s.score, s.sel)).toMatchObject({ voice: 3, tick: 2 * TPQ });
    expect(shape(s.bar().voice3)).toBe('hr hr');
    expect(s.bar().voice2).toBeUndefined();
    // Straight on to voice 4: voice 3 had nothing written, so it goes.
    s.voice(4);
    expect(s.bar().voice3).toBeUndefined();
    expect(shape(s.bar().voice4)).toBe('hr hr');
    s.voice(1);
    expect(hasExtraVoices(s.bar())).toBe(false);
    expect(locate(s.score, s.sel)).toMatchObject({ voice: 1, tick: 2 * TPQ });
  });

  it('writes four independent voices in one bar', () => {
    const s = satb();
    expect(shape(s.bar().events)).toBe('hE hD');
    expect(shape(s.bar().voice2)).toBe('hC hB');
    expect(shape(s.bar().voice3)).toBe('wG');
    expect(shape(s.bar().voice4)).toBe('wC');
    expect(s.score.parts[0].measures.slice(1).some(hasExtraVoices)).toBe(false);
  });

  it('keeps voices 3 and 4 when voice 2 is not there', () => {
    const s = session(newScore({ bars: 1 }));
    s.voice(4).note(p('C', 4), W);
    s.at(1).voice(3).note(p('G', 4), H);
    expect(s.bar().voice2).toBeUndefined();
    expect(shape(s.bar().voice3)).toBe('hG hr');
    expect(shape(s.bar().voice4)).toBe('wC');
    expect(pruneVoices(s.score, null)).toBe(s.score);
  });

  it('moves to an existing voice without touching it', () => {
    const s = satb();
    s.at(2).voice(3);
    expect(locate(s.score, s.sel)).toMatchObject({ voice: 3, eventIdx: 0 });
    s.voice(4);
    expect(locate(s.score, s.sel)).toMatchObject({ voice: 4 });
    expect(shape(s.bar().voice3)).toBe('wG');
  });

  it('runs ordinary commands, ties, slurs and tuplets in voice 3 and 4', () => {
    const s = session();
    s.voice(3).note(p('G'), H).note(p('A'), H);
    s.at(3);
    s.do(transpose(s.score, s.sel, 1));
    s.do(toggleTie(s.score, s.sel));
    expect(shape(s.bar().voice3)).toBe('hA~ hA');
    expect(shape(s.bar().events)).toBe('R');
    const next = stepSelection(s.score, s.sel, 1) as Selection;
    expect(locate(s.score, next)).toMatchObject({ voice: 3, eventIdx: 1 });
    s.do(toggleSlur(s.score, s.sel));
    const v3 = s.bar().voice3 as NoteEvent[];
    expect(v3[0].slurStart && v3[1].slurEnd).toBe(true);
    // A tuplet in voice 4 leaves the other voices alone.
    s.at(1).voice(4);
    s.do(toggleTuplet(s.score, s.sel, { base: '8', dots: 0 }, 3));
    expect(s.bar().voice4?.filter((e) => e.tuplet)).toHaveLength(3);
    expect(shape(s.bar().voice3)).toBe('hA~ hA');
  });

  it('removes voice 3 from a bar when its last note is deleted', () => {
    const s = session();
    s.voice(3).note(p('G'), H);
    s.at(3);
    s.do(deleteEvent(s.score, s.sel));
    expect(s.bar().voice3).toBeUndefined();
    expect(locate(s.score, s.sel)).toMatchObject({ voice: 1 });
  });

  it('keeps every voice full through time changes, pickups and bar edits', () => {
    const s = satb();
    s.do({ score: (setTime(s.score, 0, { beats: 3, beatType: 4 }) as EditResult).score, selection: null });
    // Notes past the new end are cut, as in voice 1.
    expect(shape(s.bar().voice3)).toBe('hG');
    expect(s.bar().voice3?.[0].dots).toBe(1);
    expect(shape(s.bar().voice4)).toBe('hC');
    s.do({ score: (setPickup(s.score, TPQ) as EditResult).score, selection: null });
    expect(shape(s.bar().voice3)).toBe('qG');
    // A new bar goes after the pickup, empty; the pickup keeps its voices.
    s.do({ score: insertBar(s.score, 0).score, selection: null });
    expect(hasExtraVoices(s.bar(1))).toBe(false);
    expect(shape(s.bar(0).voice4)).toBe('qC');
    s.do({ score: (deleteBar(s.score, 1) as EditResult).score, selection: null });
    expect(shape(s.bar(0).voice4)).toBe('qC');
  });

  it('validate catches a broken voice 4', () => {
    const s = satb();
    const broken: Score = JSON.parse(JSON.stringify(s.score));
    (broken.parts[0].measures[0].voice4 as NoteEvent[]).pop();
    expect(validate(broken)[0]).toMatch(/voice 4/);
  });

  it('counts every voice when deciding a bar is empty', () => {
    const s = session(newScore({ bars: 1 }));
    expect(isEmptyBar(s.score.parts, 0)).toBe(true);
    s.voice(4).note(p('C'), W);
    expect(isEmptyBar(s.score.parts, 0)).toBe(false);
  });

  it('plays and exports every voice', () => {
    const s = satb();
    const tl = buildTimeline(s.score);
    expect(tl.notes.map((n) => n.midi).sort()).toEqual([60, 67, 71, 72, 74, 76].sort());
    expect(partNotes(s.score, s.score.parts[0])).toHaveLength(6);
  });

  it('round-trips a four-voice bar through MusicXML', () => {
    const s = satb();
    const xml = toMusicXml(s.score);
    for (const v of [1, 2, 3, 4]) expect(xml).toContain(`<voice>${v}</voice>`);
    expect(xml.match(/<backup>/g)).toHaveLength(3);
    const back = fromMusicXml(xml);
    expect(back.warnings).toEqual([]);
    expect(validate(back.score)).toEqual([]);
    const m = back.score.parts[0].measures[0];
    expect([shape(m.events), shape(m.voice2), shape(m.voice3), shape(m.voice4)]).toEqual(['hE hD', 'hC hB', 'wG', 'wC']);
  });

  it('copies and pastes a three-voice passage with all its voices', () => {
    const s = session(newScore({ bars: 2 }));
    s.note(p('E', 5), H).note(p('D', 5), H);
    s.at(1).voice(2).note(p('C', 4), W);
    s.at(1).voice(3).note(p('G', 4), H).note(p('A', 4), H);
    s.score = pruneVoices(s.score, null);
    const r = { ...wholeRange(s.score), toBar: 0, toTick: 4 * TPQ };
    const clip = copyRange(s.score, r);
    expect(clip.staves[0].lanes.map((l) => l.voice)).toEqual([1, 2, 3, 4]);
    const res = pasteClip(s.score, clip, [s.score.parts[0].id], { bar: 1, tick: 0 });
    expect(res).not.toBeNull();
    const bar = res!.score.parts[0].measures[1];
    expect(validate(res!.score)).toEqual([]);
    expect([shape(bar.events), shape(bar.voice2), shape(bar.voice3), bar.voice4]).toEqual(['hE hD', 'wC', 'hG hA', undefined]);
  });

  it('loads a score file written before voices 3 and 4', () => {
    const old = newScore({ bars: 1 });
    old.parts[0].measures[0].voice2 = [{ id: 'v2', base: 'w', dots: 0, pitches: [p('C')] }];
    const back = parseNative(JSON.stringify(old));
    expect(shape(back.parts[0].measures[0].voice2)).toBe('wC');
    expect(locate(back, { partId: back.parts[0].id, eventId: 'v2' })).toMatchObject({ voice: 2 });
  });
});

describe('voice shortcuts', () => {
  it('binds Alt+3 and Alt+4 to voices 3 and 4', () => {
    const d = defaultBindings();
    expect(findConflict(d, { code: 'Digit3', alt: true })).toBe('voice3');
    expect(findConflict(d, { code: 'Digit4', alt: true })).toBe('voice4');
    const calls: number[] = [];
    const layer = { setVoice: (v: number) => calls.push(v) } as unknown as CommandLayer;
    for (const code of ['Digit3', 'Digit4']) {
      const e = new KeyboardEvent('keydown', { key: code.slice(5), code, altKey: true });
      dispatch(e, layer, d);
    }
    expect(calls).toEqual([3, 4]);
  });
});
