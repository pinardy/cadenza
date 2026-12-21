import { beforeEach, describe, expect, it } from 'vitest';
import { TICKS_PER_QUARTER, type NoteValue } from '../src/model/durations';
import { enterNote, enterRest, setDynamic, toggleArticulation, toggleTie, transpose, type EditResult } from '../src/model/edit';
import { checkSharing, clone, firstSelection, locate, newScore } from '../src/model/score';
import { setLyric } from '../src/model/text';
import type { NoteEvent, Pitch, Score, Selection, Step } from '../src/model/types';
import { midi } from '../src/model/pitch';
import { chainStart, editChain, nextNote, tieChain } from '../src/model/reinput';
import * as commands from '../src/state/commands';
import { store } from '../src/state/store';
import { guideText } from '../src/ui/guide';
import { statusText } from '../src/ui/StatusBar';
import { COMMAND_BY_ID, type CommandLayer } from '../src/ui/keymap';

const P = (step: Step, octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const Q: NoteValue = { base: 'q', dots: 0 };
const H: NoteValue = { base: 'h', dots: 0 };

/**
 * Bar 1: C4 quarter (staccato, p, lyric "la"), quarter rest, D4 half tied to bar 2's D4 quarter.
 * Bar 2: D4 quarter, E4 quarter, F4 half. Ids of the notes in `ids`.
 */
function rhythm(instrument = 'violin'): { score: Score; ids: Record<string, Selection> } {
  const s = newScore({ instruments: [instrument], bars: 2 });
  const step = (r: EditResult | null): EditResult => {
    expect(r).not.toBeNull();
    return r as EditResult;
  };
  let r: EditResult = { score: s, selection: firstSelection(s) };
  r = step(enterNote(r.score, r.selection!, [P('C')], Q));
  r = step(enterRest(r.score, r.selection!, Q));
  r = step(enterNote(r.score, r.selection!, [P('D')], H));
  r = step(enterNote(r.score, r.selection!, [P('D')], Q));
  r = step(enterNote(r.score, r.selection!, [P('E')], Q));
  r = step(enterNote(r.score, r.selection!, [P('F')], H));
  const partId = s.parts[0].id;
  const [b1, b2] = r.score.parts[0].measures;
  const ids = {
    c: { partId, eventId: b1.events[0].id },
    rest: { partId, eventId: b1.events[1].id },
    d1: { partId, eventId: b1.events[2].id },
    d2: { partId, eventId: b2.events[0].id },
    e: { partId, eventId: b2.events[1].id },
    f: { partId, eventId: b2.events[2].id },
  };
  let score = step(toggleTie(r.score, ids.d1)).score;
  score = step(toggleArticulation(score, ids.c, 'staccato')).score;
  score = step(setDynamic(score, ids.c, 'p')).score;
  score = step(setLyric(score, ids.c, 'la')).score;
  return { score, ids };
}

const ev = (sel: Selection): NoteEvent => locate(store.get().score, sel)!.event;
const pitches = (sel: Selection) => ev(sel).pitches;
const rhythmOf = (score: Score) => score.parts[0].measures.map((m) => m.events.map((e) => `${e.base}${e.dots}${e.pitches.length ? 'n' : 'r'}${e.tie ? '~' : ''}`));

function begin(score: Score, at: Selection, more: Partial<ReturnType<typeof store.get>> = {}) {
  store.set({ score, selection: at, past: [], future: [], coalesce: null, range: null, rangeEnds: null, concertPitch: false, chord: false, pencil: false, reinput: null, value: Q, ...more });
  commands.startReinput();
}

beforeEach(() => store.set({ reinput: null, notice: null }));

describe('re-input pitches: the model', () => {
  it('changes a tied chain across a barline without changing the score it started from (undo keeps it)', () => {
    const { score, ids } = rhythm();
    const before = clone(score);
    checkSharing(true);
    try {
      // ↑ on the tied D: the edit copies bar 1, and the chain runs on into bar 2.
      const res = editChain(score, ids.d1, (s, sel) => transpose(s, sel, 1));
      expect(res).not.toBeNull();
      const at = (sel: Selection) => locate(res!.score, sel)!.event.pitches.map((p) => `${p.step}${p.octave}`);
      expect(at(ids.d1)).toEqual(['E4']);
      expect(at(ids.d2)).toEqual(['E4']);
      // The score it started from is as it was, bar 2 included.
      expect(score).toEqual(before);
      // Bars the chain does not reach are shared.
      expect(res!.score.parts[0].measures.length).toBe(score.parts[0].measures.length);
    } finally {
      checkSharing(false);
    }
  });

  it('treats a tied chain as one note and skips rests', () => {
    const { score, ids } = rhythm();
    expect(tieChain(score, ids.d1).map((s) => s.eventId)).toEqual([ids.d1.eventId, ids.d2.eventId]);
    expect(chainStart(score, ids.d2)).toEqual(ids.d1);
    expect(nextNote(score, ids.c)).toEqual(ids.d1);
    expect(nextNote(score, ids.d1)).toEqual(ids.e);
    expect(nextNote(score, ids.f)).toBeNull();
  });
});

describe('re-input pitches: typing over a rhythm', () => {
  it('keeps the rhythm and marks, skips rests, changes tied notes together and stops at the end of the staff', () => {
    const { score, ids } = rhythm();
    const before = rhythmOf(score);
    begin(score, ids.c);
    expect(store.get().reinput).not.toBeNull();
    commands.enterLetter('E');
    expect(pitches(ids.c)).toEqual([P('E')]);
    // The rest is skipped: the cursor waits on the tied D.
    expect(store.get().selection).toEqual(ids.d1);
    // Nearest to the E before it.
    commands.enterLetter('G');
    expect(pitches(ids.d1)).toEqual([P('G')]);
    expect(pitches(ids.d2)).toEqual([P('G')]);
    expect(store.get().selection).toEqual(ids.e);
    commands.enterLetter('A');
    commands.enterLetter('B');
    expect(pitches(ids.e)).toEqual([P('A')]);
    expect(pitches(ids.f)).toEqual([P('B')]);
    // The rhythm, ties and marks are as they were.
    expect(rhythmOf(store.get().score)).toEqual(before);
    expect(ev(ids.c).artics).toEqual(['staccato']);
    expect(ev(ids.c).dynamic).toBe('p');
    expect(ev(ids.c).lyric?.text).toBe('la');
    // The end of the staff ends the mode, with the cursor on the last note.
    expect(store.get().reinput).toBeNull();
    expect(store.get().selection).toEqual(ids.f);
    expect(store.get().notice?.text).toMatch(/end of the staff/);
  });

  it('starts from a rest at the next note, and from the middle of a tie at its first note', () => {
    const { score, ids } = rhythm();
    begin(score, ids.rest);
    expect(store.get().selection).toEqual(ids.d1);
    begin(score, ids.d2);
    expect(store.get().selection).toEqual(ids.d1);
  });

  it('takes a chord from keys played together (a MIDI keyboard) and moves on', () => {
    const { score, ids } = rhythm();
    begin(score, ids.c);
    commands.enterMidiChord([67, 60, 64]);
    expect(pitches(ids.c)).toEqual([P('C'), P('E'), P('G')]);
    expect(store.get().selection).toEqual(ids.d1);
    // A single piano key.
    commands.enterMidi(65);
    expect(pitches(ids.d1)).toEqual([P('F')]);
    expect(pitches(ids.d2)).toEqual([P('F')]);
  });

  it('adds Shift + letter to the note just re-input, and the cursor stays on the next note', () => {
    const { score, ids } = rhythm();
    begin(score, ids.c);
    commands.enterLetter('E');
    commands.enterLetter('G', true);
    expect(pitches(ids.c)).toEqual([P('E'), P('G')]);
    expect(store.get().selection).toEqual(ids.d1);
    // On a tied note the whole chain gets the chord note.
    commands.enterLetter('D');
    commands.enterLetter('F', true);
    expect(pitches(ids.d1)).toEqual([P('D'), P('F')]);
    expect(pitches(ids.d2)).toEqual([P('D'), P('F')]);
    expect(store.get().selection).toEqual(ids.e);
  });

  it('puts accidentals and ↑ ↓ on the note just re-input (and its ties)', () => {
    const { score, ids } = rhythm();
    begin(score, ids.c);
    commands.enterLetter('E');
    commands.accidental(-1);
    expect(pitches(ids.c)).toEqual([P('E', 4, -1)]);
    commands.enterLetter('G');
    commands.accidental(1);
    expect(pitches(ids.d1)).toEqual([P('G', 4, 1)]);
    expect(pitches(ids.d2)).toEqual([P('G', 4, 1)]);
    commands.nudge(1);
    expect(pitches(ids.d1)).toEqual([P('A')]);
    expect(pitches(ids.d2)).toEqual([P('A')]);
    commands.nudge(7);
    expect(pitches(ids.d2)).toEqual([P('A', 5)]);
    // The cursor still waits on the next note, and the mode is still on.
    expect(store.get().selection).toEqual(ids.e);
    expect(store.get().reinput).not.toBeNull();
  });

  it('stops at the end of a selected passage', () => {
    const { score, ids } = rhythm();
    const range = { fromBar: 0, fromTick: 0, toBar: 0, toTick: 4 * TICKS_PER_QUARTER, partIds: [ids.c.partId] };
    begin(score, ids.f, { range, rangeEnds: { anchor: ids.c, focus: ids.d1 } });
    // From the passage's first note, and the passage is no longer shown.
    expect(store.get().selection).toEqual(ids.c);
    expect(store.get().range).toBeNull();
    commands.enterLetter('E');
    commands.enterLetter('G');
    // The tied note starts in the passage, so all of it changes; the next note is outside.
    expect(pitches(ids.d2)).toEqual([P('G')]);
    expect(store.get().reinput).toBeNull();
    expect(store.get().selection).toEqual(ids.d1);
    expect(store.get().notice?.text).toMatch(/end of the passage/);
    expect(pitches(ids.e)).toEqual([P('E')]);
  });

  it('leaves the mode with Esc, a click elsewhere, or the command again', () => {
    const { score, ids } = rhythm();
    const layer = { ...commands, state: () => store.get() } as unknown as CommandLayer;
    begin(score, ids.c);
    COMMAND_BY_ID.get('escape')!.run(layer);
    expect(store.get().reinput).toBeNull();
    // Esc again clears the selection as usual.
    COMMAND_BY_ID.get('escape')!.run(layer);
    expect(store.get().selection).toBeNull();
    begin(score, ids.c);
    commands.select(ids.e);
    expect(store.get().reinput).toBeNull();
    begin(score, ids.c);
    COMMAND_BY_ID.get('reinput')!.run(layer);
    expect(store.get().reinput).toBeNull();
    COMMAND_BY_ID.get('reinput')!.run(layer);
    expect(store.get().reinput).not.toBeNull();
    // Typing after the mode has ended writes notes as usual.
    commands.stopReinput();
    commands.enterLetter('G');
    expect(store.get().selection).not.toEqual(ids.c);
  });

  it('makes each re-input pitch its own undo step', () => {
    const { score, ids } = rhythm();
    begin(score, ids.c);
    commands.enterLetter('E');
    commands.enterLetter('G');
    expect(store.get().past.length).toBe(2);
    commands.undo();
    expect(pitches(ids.d1)).toEqual([P('D')]);
    expect(pitches(ids.d2)).toEqual([P('D')]);
    expect(pitches(ids.c)).toEqual([P('E')]);
    // Back on the tied D, still re-inputting.
    expect(store.get().selection).toEqual(ids.d1);
    expect(store.get().reinput).not.toBeNull();
    commands.enterLetter('A');
    expect(pitches(ids.d1)).toEqual([P('A')]);
    commands.undo();
    commands.undo();
    expect(pitches(ids.c)).toEqual([P('C')]);
    expect(store.get().past.length).toBe(0);
  });

  it('works at written pitch on a transposing instrument, from letters, keys and the microphone', () => {
    // A B♭ clarinet sounds a tone below what is written.
    const { score, ids } = rhythm('clarinet');
    begin(score, ids.c);
    // Written D4 (a piano key) sounds C4.
    commands.enterMidi(62);
    expect(pitches(ids.c)).toEqual([P('C')]);
    // The letter E, nearest the written D: written E4 sounds D4.
    commands.enterLetter('E');
    expect(pitches(ids.d1)).toEqual([P('D')]);
    expect(pitches(ids.d2)).toEqual([P('D')]);
    // The microphone hears sounding pitch (MIDI 58, written C4), as in normal entry.
    expect(commands.enterHeardPitch(58)).toBe(true);
    expect(pitches(ids.e).map(midi)).toEqual([58]);
    expect(store.get().selection).toEqual(ids.f);
  });

  it('shows the mode in the guide line and the status bar', () => {
    const { score, ids } = rhythm();
    begin(score, ids.c);
    const s = store.get();
    const guide = guideText({ score: s.score, selection: s.selection, value: Q, pencil: false, playing: false, showPiano: false, tab: 'notes', touch: false, reinput: true });
    expect(guide).toMatch(/^Re-input pitches: bar 1, C4\..*Esc stops\./);
    const status = statusText({ score: s.score, selection: s.selection, range: null, item: null, view: 'all', concertPitch: false, zoom: 1, playing: false, playhead: null, reinput: true });
    expect(status.mode).toBe('Re-input pitches');
    expect(statusText({ score: s.score, selection: s.selection, range: null, item: null, view: 'all', concertPitch: false, zoom: 1, playing: false, playhead: null }).mode).toBeNull();
  });
});
