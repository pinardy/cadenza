import { beforeEach, describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { parseNative } from '../src/io/files';
import { fromAbc } from '../src/io/abc';
import { deleteEvent, enterNote, setValue, toggleArticulation, type EditResult } from '../src/model/edit';
import {
  cycleArpeggio,
  cycleBreath,
  cycleJazz,
  cycleTrillAlter,
  normalizeLines,
  octaveLineAt,
  octaveOverRange,
  octaveSpans,
  ornamentGroup,
  shownOctaves,
  toggleOctaveLine,
  toggleOrnament,
  toggleTrillLine,
  trillLineAt,
  trillOverRange,
  trillSpans,
} from '../src/model/lines';
import { midi } from '../src/model/pitch';
import { copyRange, pasteClip } from '../src/model/range';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { displayScore, editShown } from '../src/model/written';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';
import * as Commands from '../src/state/commands';
import { store } from '../src/state/store';
import { COMMANDS } from '../src/ui/keymap';
import { KEYPAD } from '../src/ui/keypadLayout';

const Q = { base: 'q', dots: 0 } as const;
const p = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });

/** Quarter notes from the start of bar 1; returns the score and the ids of the notes. */
function melody(pitches: Pitch[], score: Score = newScore({ tempo: 60 })): { score: Score; ids: string[] } {
  let sel: Selection = firstSelection(score)!;
  for (const pitch of pitches) {
    const r = enterNote(score, sel, [pitch], Q)!;
    score = r.score;
    sel = r.selection!;
  }
  const notes = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
  return { score, ids: notes.map((e) => e.id) };
}

const at = (score: Score, eventId: string): Selection => ({ partId: score.parts[0].id, eventId });
const ev = (score: Score, eventId: string): NoteEvent => locate(score, at(score, eventId))!.event;
const ok = (r: EditResult | null): Score => {
  expect(r).not.toBeNull();
  expect(validate(r!.score)).toEqual([]);
  return r!.score;
};
const shown = (score: Score, id: string) => locate(displayScore(score, false), at(score, id))!.event.pitches;

// --- 1. Octave lines -------------------------------------------------------------------------------

describe('octave lines', () => {
  it('runs from the selected note to the next and shows the notes an octave lower, keeping sounding pitch', () => {
    const { score, ids } = melody([p('C', 6), p('D', 6), p('E', 6), p('F', 6)]);
    const s = ok(toggleOctaveLine(score, at(score, ids[0]), '8va'));
    expect(ev(s, ids[0]).octave).toBe('8va');
    expect(ev(s, ids[1]).octaveEnd).toBe(true);
    expect(octaveSpans(s, s.parts[0])).toHaveLength(1);
    // Stored pitch is what sounds; shown pitch is an octave down under the line only.
    expect(ev(s, ids[0]).pitches[0].octave).toBe(6);
    expect(shown(s, ids[0])[0].octave).toBe(5);
    expect(shown(s, ids[1])[0].octave).toBe(5);
    expect(shown(s, ids[2])[0].octave).toBe(6);
    expect(octaveLineAt(s, at(s, ids[1]))).toBe('8va');
    expect(octaveLineAt(s, at(s, ids[2]))).toBeNull();
    // Playback is unchanged: it plays the stored sounding pitch.
    expect(buildTimeline(s).notes.map((n) => n.midi)).toEqual(buildTimeline(score).notes.map((n) => n.midi));
  });

  it('switches kind, and the same key again removes the line', () => {
    const { score, ids } = melody([p('C', 2), p('D', 2)]);
    let s = ok(toggleOctaveLine(score, at(score, ids[0]), '8vb'));
    expect(shown(s, ids[0])[0].octave).toBe(3);
    s = ok(toggleOctaveLine(s, at(s, ids[1]), '15mb'));
    expect(ev(s, ids[0]).octave).toBe('15mb');
    expect(shown(s, ids[0])[0].octave).toBe(4);
    s = ok(toggleOctaveLine(s, at(s, ids[0]), '15mb'));
    expect(octaveSpans(s, s.parts[0])).toHaveLength(0);
    expect(ev(s, ids[0]).octave).toBeUndefined();
    expect(ev(s, ids[1]).octaveEnd).toBeUndefined();
  });

  it('goes over a passage, across bars, and toggles off on the same passage', () => {
    const { score, ids } = melody([p('C', 6), p('D', 6), p('E', 6), p('F', 6), p('G', 6), p('A', 6)]);
    const r = { fromBar: 0, fromTick: 10080, toBar: 1, toTick: 10080, partIds: [score.parts[0].id] };
    const s = octaveOverRange(score, r, '15ma')!;
    expect(validate(s)).toEqual([]);
    const spans = octaveSpans(s, s.parts[0]);
    expect(spans).toEqual([expect.objectContaining({ kind: '15ma', fromBar: 0, fromTick: 10080, toBar: 1, toTick: 10080, startId: ids[1], endId: ids[4] })]);
    expect(shown(s, ids[4])[0].octave).toBe(4);
    expect(shown(s, ids[5])[0].octave).toBe(6);
    const off = octaveOverRange(s, r, '15ma')!;
    expect(octaveSpans(off, off.parts[0])).toHaveLength(0);
  });

  it('typing a letter under an 8va gives the pitch the reader expects (an octave above what is shown)', () => {
    const { score, ids } = melody([p('C', 6), p('D', 6), p('E', 6)]);
    const s = ok(toggleOctaveLine(score, at(score, ids[0]), '8va'));
    // Rewrite the second note as the G shown on the staff (G5 on the page): it sounds G6.
    const r = editShown(s, s.parts[0].id, false, (sh) => enterNote(sh, at(sh, ids[1]), [p('G', 5)], Q));
    const after = ok(r);
    const second = after.parts[0].measures[0].events[1];
    expect(second.pitches[0]).toEqual(p('G', 6));
    expect(second.octaveEnd).toBe(true);
    // A note after the line is not moved.
    const r2 = editShown(after, after.parts[0].id, false, (sh) => enterNote(sh, at(sh, ids[2]), [p('G', 5)], Q));
    expect(ok(r2).parts[0].measures[0].events[2].pitches[0]).toEqual(p('G', 5));
  });

  it('survives making the notes longer or shorter, and keeps its end on the last tied piece', () => {
    const { score, ids } = melody([p('C', 6), p('D', 6), p('E', 6)]);
    let s = ok(toggleOctaveLine(score, at(score, ids[0]), '8va'));
    // The end note made a dotted half: it runs over the barline? No: it fits; make it a whole across the bar.
    s = ok(setValue(s, at(s, ids[1]), { base: 'w', dots: 0 }));
    const events = s.parts[0].measures.flatMap((m) => m.events);
    const tied = events.filter((e) => e.pitches[0]?.step === 'D');
    expect(tied).toHaveLength(2);
    expect(tied[0].octaveEnd).toBeUndefined();
    expect(tied[1].octaveEnd).toBe(true);
    expect(octaveSpans(s, s.parts[0])[0]).toMatchObject({ fromBar: 0, toBar: 1 });
    expect(shown(s, tied[1].id)[0].octave).toBe(5);
  });

  it('drops a line when one of its ends is deleted, and keeps old scores loading', () => {
    const { score, ids } = melody([p('C', 6), p('D', 6), p('E', 6)]);
    const s = ok(toggleOctaveLine(score, at(score, ids[0]), '8va'));
    const del = normalizeLines(ok(deleteEvent(s, at(s, ids[1]))));
    expect(octaveSpans(del, del.parts[0])).toHaveLength(0);
    expect(del.parts[0].measures[0].events.some((e) => e.octave || e.octaveEnd)).toBe(false);
    const saved = JSON.stringify(s);
    const back = parseNative(saved);
    expect(octaveSpans(back, back.parts[0])).toHaveLength(1);
    expect(shownOctaves(score)).toBe(score);
  });

  it('copies and pastes with the passage', () => {
    const { score, ids } = melody([p('C', 6), p('D', 6), p('E', 6), p('F', 6)]);
    const s = ok(toggleOctaveLine(score, at(score, ids[0]), '8va'));
    const clip = copyRange(s, { fromBar: 0, fromTick: 0, toBar: 0, toTick: 20160, partIds: [s.parts[0].id] })!;
    const pasted = pasteClip(s, clip, [s.parts[0].id], { bar: 1, tick: 0 });
    expect(pasted).not.toBeNull();
    const spans = octaveSpans(pasted!.score, pasted!.score.parts[0]);
    expect(spans.map((x) => x.fromBar)).toEqual([0, 1]);
  });
});

// --- 2. Trill lines --------------------------------------------------------------------------------

describe('trill lines', () => {
  it('puts a trill line over one note, with an accidental, and takes it off again', () => {
    const { score, ids } = melody([p('C'), p('D')]);
    let s = ok(toggleArticulation(score, at(score, ids[0]), 'trill'));
    s = ok(toggleTrillLine(s, at(s, ids[0])));
    expect(ev(s, ids[0])).toMatchObject({ trillStart: true, trillEnd: true });
    // The line has its own tr.
    expect(ev(s, ids[0]).artics).toBeUndefined();
    expect(trillLineAt(s, at(s, ids[0]))).toBe(true);
    s = ok(cycleTrillAlter(s, at(s, ids[0])));
    expect(ev(s, ids[0]).trillAlter).toBe(1);
    s = ok(cycleTrillAlter(s, at(s, ids[0])));
    expect(ev(s, ids[0]).trillAlter).toBe(-1);
    s = ok(toggleTrillLine(s, at(s, ids[0])));
    expect(ev(s, ids[0]).trillStart).toBeUndefined();
    expect(normalizeLines(s).parts[0].measures[0].events[0].trillAlter).toBeUndefined();
  });

  it('runs over a passage and plays a trill on every note under it', () => {
    const { score, ids } = melody([p('C'), p('D'), p('E'), p('F')]);
    const s = trillOverRange(score, { fromBar: 0, fromTick: 0, toBar: 0, toTick: 30240, partIds: [score.parts[0].id] })!;
    expect(trillSpans(s.parts[0], 1)).toEqual([{ ids: ids.slice(0, 3) }]);
    const notes = buildTimeline(s).notes;
    // C alternates with D (and so on); F, after the line, is one note.
    expect(notes.filter((n) => n.midi === 62).length).toBeGreaterThan(4);
    expect(notes.filter((n) => n.time >= 2.99)).toEqual([expect.objectContaining({ midi: 65 })]);
  });

  it('plays the trill accidental', () => {
    const { score, ids } = melody([p('E')]);
    let s = ok(toggleTrillLine(score, at(score, ids[0])));
    s = ok(cycleTrillAlter(s, at(s, ids[0])));
    const heard = new Set(buildTimeline(s).notes.map((n) => n.midi));
    expect(heard.has(66)).toBe(true); // F sharp above E
    expect(heard.has(65)).toBe(false);
  });
});

// --- 3. Ornaments, breaths, jazz marks and arpeggios -----------------------------------------------

describe('ornaments', () => {
  it('replaces others of the family and toggles off', () => {
    const { score, ids } = melody([p('C')]);
    let s = ok(toggleOrnament(score, at(score, ids[0]), 'mordent'));
    s = ok(toggleOrnament(s, at(s, ids[0]), 'staccato'));
    s = ok(toggleOrnament(s, at(s, ids[0]), 'turn'));
    expect(ev(s, ids[0]).artics).toEqual(['staccato', 'turn']);
    s = ok(toggleOrnament(s, at(s, ids[0]), 'turn'));
    expect(ev(s, ids[0]).artics).toEqual(['staccato']);
  });

  it('cycles breath marks and jazz marks', () => {
    const { score, ids } = melody([p('C')]);
    let s = ok(cycleBreath(score, at(score, ids[0])));
    expect(ev(s, ids[0]).artics).toEqual(['breath']);
    s = ok(cycleBreath(s, at(s, ids[0])));
    expect(ev(s, ids[0]).artics).toEqual(['caesura']);
    s = ok(cycleBreath(s, at(s, ids[0])));
    expect(ev(s, ids[0]).artics).toBeUndefined();
    const kinds: string[] = [];
    for (let i = 0; i < 5; i++) {
      s = ok(cycleJazz(s, at(s, ids[0])));
      kinds.push((ev(s, ids[0]).artics ?? ['-'])[0]);
    }
    expect(kinds).toEqual(['fall', 'doit', 'scoop', 'plop', '-']);
  });

  it('plays mordents and turns as quick notes in the key', () => {
    expect(ornamentGroup('mordent', p('C'), 0).map(midi)).toEqual([60, 59]);
    expect(ornamentGroup('invmordent', p('B'), 0).map(midi)).toEqual([71, 72]);
    expect(ornamentGroup('turn', p('E'), 1).map(midi)).toEqual([66, 64, 62]);
    expect(ornamentGroup('invturn', p('C'), -1).map(midi)).toEqual([58, 60, 62]);
    const { score, ids } = melody([p('C')]);
    const s = ok(toggleOrnament(score, at(score, ids[0]), 'turn'));
    const notes = buildTimeline(s).notes;
    expect(notes.map((n) => n.midi)).toEqual([62, 60, 59, 60]);
    expect(notes[3].time).toBeGreaterThan(0.1);
    expect(notes[3].time + notes[3].dur).toBeCloseTo(buildTimeline(score).notes[0].dur, 5);
  });

  it('leaves a gap for a breath mark and a longer one for a caesura', () => {
    const { score, ids } = melody([p('C'), p('D')]);
    const plain = buildTimeline(score).notes[0].dur;
    const b = buildTimeline(ok(cycleBreath(score, at(score, ids[0])))).notes[0].dur;
    const c = buildTimeline(ok(cycleBreath(ok(cycleBreath(score, at(score, ids[0]))), at(score, ids[0])))).notes[0].dur;
    expect(b).toBeLessThan(plain);
    expect(c).toBeLessThan(b);
  });

  it('slides for falls, doits, scoops and plops', () => {
    const { score, ids } = melody([p('C')]);
    const fall = buildTimeline(ok(cycleJazz(score, at(score, ids[0])))).notes;
    expect(fall[0].glide?.to).toBe(55);
    const scoop = buildTimeline(ok(toggleOrnament(score, at(score, ids[0]), 'scoop'))).notes;
    expect(scoop[0]).toMatchObject({ midi: 57, glide: { to: 60, start: 0 } });
    expect(scoop[1].midi).toBe(60);
  });

  it('rolls an arpeggiated chord from the bottom, or from the top with the arrow down', () => {
    let score = newScore({ tempo: 60 });
    const r = enterNote(score, firstSelection(score)!, [p('C'), p('E'), p('G')], Q)!;
    score = r.score;
    const id = score.parts[0].measures[0].events[0].id;
    let s = ok(cycleArpeggio(score, at(score, id)));
    expect(ev(s, id).arpeggio).toBe('plain');
    const up = buildTimeline(s).notes;
    expect(up.map((n) => n.midi)).toEqual([60, 64, 67]);
    expect(up[1].time).toBeGreaterThan(up[0].time);
    s = ok(cycleArpeggio(ok(cycleArpeggio(s, at(s, id))), at(s, id)));
    expect(ev(s, id).arpeggio).toBe('down');
    const down = buildTimeline(s).notes;
    expect(down.map((n) => n.midi)).toEqual([67, 64, 60]);
    s = ok(cycleArpeggio(s, at(s, id)));
    expect(ev(s, id).arpeggio).toBeUndefined();
  });

  it('keeps ornaments and arpeggios when a note is made longer', () => {
    let score = newScore({ tempo: 60 });
    score = enterNote(score, firstSelection(score)!, [p('C'), p('E')], Q)!.score;
    const id = score.parts[0].measures[0].events[0].id;
    let s = ok(cycleArpeggio(score, at(score, id)));
    s = ok(toggleOrnament(s, at(s, id), 'invmordent'));
    s = ok(setValue(s, at(s, id), { base: 'h', dots: 0 }));
    const e = s.parts[0].measures[0].events[0];
    expect(e.arpeggio).toBe('plain');
    expect(e.artics).toEqual(['invmordent']);
  });
});

// --- 4. MusicXML ----------------------------------------------------------------------------------

describe('MusicXML', () => {
  it('writes and reads octave shifts, keeping sounding pitch', () => {
    const { score, ids } = melody([p('C', 6), p('D', 6), p('E', 6), p('F', 6)]);
    const s = ok(toggleOctaveLine(score, at(score, ids[1]), '8va'));
    const xml = toMusicXml(s);
    expect(xml).toContain('<octave-shift type="down" size="8" number="1"/>');
    expect(xml).toContain('<octave-shift type="stop" size="8" number="1"/>');
    // Written pitch under the line: D5 and E5.
    expect(xml).toMatch(/<step>D<\/step><octave>5<\/octave>/);
    const back = fromMusicXml(xml).score;
    const events = back.parts[0].measures[0].events;
    expect(events.map((e) => e.pitches[0].octave)).toEqual([6, 6, 6, 6]);
    expect(events[1].octave).toBe('8va');
    expect(events[2].octaveEnd).toBe(true);
  });

  it('reads an octave shift that stops at the start of the next bar', () => {
    const { score, ids } = melody([p('C', 2), p('D', 2), p('E', 2), p('F', 2), p('G', 2)]);
    const s = octaveOverRange(score, { fromBar: 0, fromTick: 0, toBar: 0, toTick: 40320, partIds: [score.parts[0].id] }, '15mb')!;
    // Move the stop direction from the end of bar 1 to the start of bar 2, as some programs write it.
    let xml = toMusicXml(s);
    const stop = /\s*<direction><direction-type><octave-shift type="stop"[^]*?<\/direction>\n/.exec(xml)![0];
    xml = xml.replace(stop, '\n').replace(/(<measure number="2">\n)/, `$1${stop.trim()}\n`);
    expect(xml).toContain('size="15"');
    const back = fromMusicXml(xml).score;
    expect(back.parts[0].measures[0].events[3].octaveEnd).toBe(true);
    expect(back.parts[0].measures[0].events.map((e) => e.pitches[0].octave)).toEqual([2, 2, 2, 2]);
    void ids;
  });

  it('writes and reads ornaments, breaths, jazz marks, trill lines and arpeggios', () => {
    let score = newScore({ tempo: 60 });
    let sel = firstSelection(score)!;
    for (const pitches of [[p('C')], [p('D')], [p('E'), p('G')], [p('F')]]) {
      const r = enterNote(score, sel, pitches, Q)!;
      score = r.score;
      sel = r.selection!;
    }
    const ids = score.parts[0].measures[0].events.map((e) => e.id);
    let s = ok(toggleOrnament(score, at(score, ids[0]), 'invturn'));
    s = ok(toggleOrnament(s, at(s, ids[0]), 'caesura'));
    s = ok(toggleOrnament(s, at(s, ids[1]), 'fall'));
    s = ok(toggleOrnament(s, at(s, ids[1]), 'scoop'));
    s = ok(cycleArpeggio(ok(cycleArpeggio(s, at(s, ids[2]))), at(s, ids[2])));
    s = trillOverRange(s, { fromBar: 0, fromTick: 0, toBar: 0, toTick: 20160, partIds: [s.parts[0].id] })!;
    s = ok(cycleTrillAlter(s, at(s, ids[0])));
    s = ok(toggleOrnament(s, at(s, ids[3]), 'doit'));
    s = ok(toggleOrnament(s, at(s, ids[3]), 'plop'));
    s = ok(toggleOrnament(s, at(s, ids[3]), 'mordent'));
    s = ok(toggleOrnament(s, at(s, ids[3]), 'breath'));
    const xml = toMusicXml(s);
    for (const tag of ['<inverted-turn/>', '<caesura/>', '<falloff/>', '<scoop/>', '<doit/>', '<plop/>', '<mordent/>', '<breath-mark/>', '<wavy-line type="start"', '<wavy-line type="stop"', '<accidental-mark placement="above">sharp</accidental-mark>', '<arpeggiate number="1" direction="up"/>']) {
      expect(xml, tag).toContain(tag);
    }
    const back = fromMusicXml(xml).score.parts[0].measures[0].events;
    const sorted = (e: NoteEvent) => [...(e.artics ?? [])].sort();
    expect(sorted(back[0])).toEqual(['caesura', 'invturn']);
    expect(back[0]).toMatchObject({ trillStart: true, trillAlter: 1 });
    expect(back[1].trillEnd).toBe(true);
    expect(sorted(back[1])).toEqual(['fall', 'scoop']);
    expect(back[2].arpeggio).toBe('up');
    expect(back[2].pitches).toHaveLength(2);
    expect(sorted(back[3])).toEqual(['breath', 'doit', 'mordent', 'plop']);
  });

  it('writes pedal brackets as lines and reads them back as such', () => {
    const { score, ids } = melody([p('C'), p('D')]);
    const s: Score = { ...score, pedalLines: true };
    s.parts[0].measures[0].events[0].pedal = 'down';
    s.parts[0].measures[0].events[1].pedal = 'up';
    const xml = toMusicXml(s);
    expect(xml).toContain('<pedal type="start" line="yes" sign="no"/>');
    expect(fromMusicXml(xml).score.pedalLines).toBe(true);
    expect(fromMusicXml(toMusicXml(score)).score.pedalLines).toBeUndefined();
    void ids;
  });
});

describe('more ways in', () => {
  it('reads mordents, turns and breath marks from ABC', () => {
    const tune = fromAbc('X:1\nT:t\nM:4/4\nL:1/4\nK:C\n!mordent!C !uppermordent!D !turn!E !breath!F|');
    const events = tune.score.parts[0].measures[0].events;
    expect(events.map((e) => e.artics)).toEqual([['mordent'], ['invmordent'], ['turn'], ['breath']]);
  });

  it('shows a transposing part under an 8va at written pitch, an octave lower', () => {
    let score = newScore({ instruments: ['clarinet'], tempo: 60 });
    score = enterNote(score, firstSelection(score)!, [p('D', 6)], Q)!.score;
    const id = score.parts[0].measures[0].events[0].id;
    expect(shown(score, id)[0]).toEqual(p('E', 6));
    const s = ok(toggleOctaveLine(score, at(score, id), '8va'));
    expect(shown(s, id)[0]).toEqual(p('E', 5));
    expect(ev(s, id).pitches[0]).toEqual(p('D', 6));
  });

  it('rolls a chord over both piano staves as one when both have the arpeggio', () => {
    let score = newScore({ instruments: ['piano'], tempo: 60 });
    score = enterNote(score, firstSelection(score, 0)!, [p('C', 4), p('E', 4)], Q)!.score;
    score = enterNote(score, firstSelection(score, 1)!, [p('C', 3), p('G', 3)], Q)!.score;
    store.set({ score, selection: firstSelection(score, 0), past: [], future: [], range: { fromBar: 0, fromTick: 0, toBar: 0, toTick: 10080, partIds: score.parts.map((x) => x.id) }, rangeEnds: null });
    Commands.arpeggio();
    const s = store.get().score;
    expect(s.parts.map((x) => x.measures[0].events[0].arpeggio)).toEqual(['plain', 'plain']);
    const notes = buildTimeline(s).notes.filter((n) => n.time < 1).sort((a, b) => a.time - b.time);
    expect(notes.map((n) => n.midi)).toEqual([48, 55, 60, 64]);
    expect(new Set(notes.map((n) => n.time.toFixed(3))).size).toBe(4);
  });
});

describe('with drum staves, cue notes and cross-staff notes', () => {
  it('puts no octave line on a drum staff', () => {
    let score = newScore({ instruments: ['drum-kit'], tempo: 60 });
    score = enterNote(score, firstSelection(score)!, [p('C', 5)], Q)!.score;
    const id = score.parts[0].measures[0].events[0].id;
    expect(toggleOctaveLine(score, at(score, id), '8va')).toBeNull();
    expect(octaveOverRange(score, { fromBar: 0, fromTick: 0, toBar: 0, toTick: 20160, partIds: [score.parts[0].id] }, '8va')).toBeNull();
  });

  it('leaves cue notes under an octave line where they are', () => {
    const { score, ids } = melody([p('C', 6), p('D', 6)]);
    const s = ok(toggleOctaveLine(score, at(score, ids[0]), '8va'));
    s.parts[0].measures[0].events[1].cue = true;
    expect(shown(s, ids[0])[0].octave).toBe(5);
    expect(shown(s, ids[1])[0].octave).toBe(6);
  });

  it('rolls a cross-staff note with the chord of the part it belongs to', () => {
    let score = newScore({ instruments: ['piano'], tempo: 60 });
    score = enterNote(score, firstSelection(score, 0)!, [p('G', 3), p('C', 4), p('E', 4)], Q)!.score;
    const chord = score.parts[0].measures[0].events[0];
    chord.crossStaff = 'down';
    chord.arpeggio = 'down';
    const notes = buildTimeline(score).notes.filter((n) => n.time < 1).sort((a, b) => a.time - b.time);
    expect(notes.map((n) => n.midi)).toEqual([64, 60, 55]);
  });
});

// --- 5. Commands, keys and undo --------------------------------------------------------------------

describe('commands, keys and undo', () => {
  beforeEach(() => {
    const { score } = melody([p('C', 6), p('D', 6), p('E', 6)]);
    store.set({ score, selection: at(score, score.parts[0].measures[0].events[0].id), past: [], future: [], range: null, rangeEnds: null, concertPitch: false });
  });

  it('octave line, ornament, trill and arpeggio commands are undoable', () => {
    const first = store.get().score;
    Commands.octaveLine('8va');
    expect(store.get().score.parts[0].measures[0].events[0].octave).toBe('8va');
    Commands.ornament('mordent');
    Commands.trillLine();
    Commands.breathMark();
    Commands.jazzMark();
    Commands.trillAccidental();
    expect(store.get().past).toHaveLength(6);
    for (let i = 0; i < 6; i++) Commands.undo();
    expect(store.get().score).toBe(first);
  });

  it('enters letters under an 8va at the octave the reader expects', () => {
    Commands.octaveLine('8va');
    const s = store.get();
    // Cursor on the second note (under the line, shown as D5): type G, nearest on the staff is G5, sounding G6.
    store.set({ selection: at(s.score, s.score.parts[0].measures[0].events[1].id) });
    Commands.enterLetter('G');
    expect(store.get().score.parts[0].measures[0].events[1].pitches[0]).toEqual(p('G', 6));
  });

  it('sets pedal brackets in Setup, undoably', () => {
    Commands.setPedalLines(true);
    expect(store.get().score.pedalLines).toBe(true);
    Commands.undo();
    expect(store.get().score.pedalLines).toBeUndefined();
  });

  it('has shortcuts and keypad keys in groups of their own', () => {
    const ids = COMMANDS.map((c) => c.id);
    for (const id of ['octave8va', 'octave8vb', 'octave15ma', 'octave15mb', 'trillLine', 'mordent', 'invMordent', 'turn', 'invTurn', 'breathMark', 'arpeggio', 'jazzMark']) expect(ids).toContain(id);
    const groups = KEYPAD.flatMap((c) => c.groups.map((g) => g.id));
    expect(groups).toEqual(expect.arrayContaining(['ornaments', 'octaveLines', 'jazz']));
  });
});
