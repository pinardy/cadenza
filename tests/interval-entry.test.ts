import { beforeEach, describe, expect, it } from 'vitest';
import { enterNote } from '../src/model/edit';
import { addInterval, intervalPitch, rangeInterval } from '../src/model/intervals';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { displayScore } from '../src/model/written';
import type { Pitch, Score, Selection } from '../src/model/types';
import * as Commands from '../src/state/commands';
import { store } from '../src/state/store';
import { COMMANDS, COMMAND_BY_ID, comboId, defaultBindings, formatBinding, helpRows } from '../src/ui/keymap';
import { KEYPAD } from '../src/ui/keypadLayout';
import { ACTIONS, menuIds } from '../src/ui/menuModel';

const Q = { base: 'q', dots: 0 } as const;
const p = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });
const names = (ps: Pitch[]) => ps.map((x) => `${x.step}${x.alter > 0 ? '#' : x.alter < 0 ? 'b' : ''}${x.octave}`);

/** Quarter notes (or chords) from the start of bar 1; returns the score and the ids of the notes. */
function melody(chords: Pitch[][], score: Score = newScore({ tempo: 60 })): { score: Score; ids: string[] } {
  let sel: Selection = firstSelection(score)!;
  for (const chord of chords) {
    const r = enterNote(score, sel, chord, Q)!;
    score = r.score;
    sel = r.selection!;
  }
  const notes = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
  return { score, ids: notes.map((e) => e.id) };
}

const at = (score: Score, eventId: string): Selection => ({ partId: score.parts[0].id, eventId });
const pitchesOf = (score: Score, id: string) => locate(score, at(score, id))!.event.pitches;

describe('interval pitches', () => {
  it('count letters in the key: diatonic, not chromatic', () => {
    expect(intervalPitch(p('C'), 3, 1, 0)).toEqual(p('E'));
    expect(intervalPitch(p('D'), 3, 1, 0)).toEqual(p('F'));
    // In D major a 3rd above D is F sharp, a 6th above E is C sharp.
    expect(intervalPitch(p('D'), 3, 1, 2)).toEqual(p('F', 4, 1));
    expect(intervalPitch(p('E'), 6, 1, 2)).toEqual(p('C', 5, 1));
    // In E flat major a 5th below E flat is A flat.
    expect(intervalPitch(p('E', 4, -1), 5, -1, -3)).toEqual(p('A', 3, -1));
    // 2nd, 4th, 7th and 9th.
    expect(intervalPitch(p('G'), 2, 1, 0)).toEqual(p('A'));
    expect(intervalPitch(p('G'), 4, -1, 0)).toEqual(p('D'));
    expect(intervalPitch(p('C'), 7, 1, 0)).toEqual(p('B'));
    expect(intervalPitch(p('C'), 9, 1, 0)).toEqual(p('D', 5));
  });

  it('keep the note\'s own accidental at the octave', () => {
    expect(intervalPitch(p('F', 4, 1), 8, 1, 0)).toEqual(p('F', 5, 1));
    expect(intervalPitch(p('B', 4, -1), 8, -1, 0)).toEqual(p('B', 3, -1));
    // Other intervals from an altered note land on the key's notes.
    expect(intervalPitch(p('F', 4, 1), 3, 1, 0)).toEqual(p('A'));
  });
});

describe('adding an interval to a note', () => {
  it('adds above the top note of a chord and below its bottom note', () => {
    const { score, ids } = melody([[p('C'), p('E')]]);
    const up = addInterval(score, at(score, ids[0]), 3, 1)!;
    expect(validate(up.score)).toEqual([]);
    expect(names(pitchesOf(up.score, ids[0]))).toEqual(['C4', 'E4', 'G4']);
    const down = addInterval(up.score, at(score, ids[0]), 4, -1)!;
    expect(names(pitchesOf(down.score, ids[0]))).toEqual(['G3', 'C4', 'E4', 'G4']);
    expect(down.selection).toEqual(at(score, ids[0]));
  });

  it('does nothing on a rest, or when the note would be off the keyboard', () => {
    const empty = newScore({});
    expect(addInterval(empty, firstSelection(empty)!, 3, 1)).toBeNull();
    const high = melody([[p('B', 8)]]);
    expect(addInterval(high.score, at(high.score, high.ids[0]), 3, 1)).toBeNull();
    const low = melody([[p('D', 0)]]);
    expect(addInterval(low.score, at(low.score, low.ids[0]), 3, -1)).toBeNull();
  });
});

describe('adding an interval over a passage', () => {
  it('adds it to every note, in the key of each bar', () => {
    const base = newScore({ tempo: 60 });
    base.bars[0].key = 2;
    const { score, ids } = melody([[p('D')], [p('E')], [p('A')]], base);
    const r = { fromBar: 0, fromTick: 0, toBar: 0, toTick: 4 * 10080, partIds: [score.parts[0].id] };
    const out = rangeInterval(score, r, 3, 1)!;
    expect(validate(out)).toEqual([]);
    expect(ids.map((id) => names(pitchesOf(out, id)))).toEqual([
      ['D4', 'F#4'],
      ['E4', 'G4'],
      ['A4', 'C#5'],
    ]);
  });
});

// --- Through the command layer: the note just written, transposing parts, undo ------------------

function load(score: Score, selection: Selection | null, concertPitch = false): void {
  store.set({ score, selection, past: [], future: [], range: null, rangeEnds: null, concertPitch, chord: false, value: Q, coalesce: null });
}

describe('the interval command', () => {
  beforeEach(() => load(newScore({ tempo: 60 }), null));

  it('goes on the note just written while the cursor stays on the next rest, and undoes', () => {
    const score = newScore({ tempo: 60 });
    load(score, firstSelection(score));
    Commands.enterLetter('C');
    const cursor = store.get().selection;
    const noteId = store.get().score.parts[0].measures[0].events[0].id;
    Commands.addInterval(3);
    Commands.addInterval(5);
    const s = store.get();
    // C (nearest the middle line), a 3rd above it, then a 5th above the new top note E: B.
    expect(names(pitchesOf(s.score, noteId))).toEqual(['C5', 'E5', 'B5']);
    expect(s.selection).toEqual(cursor);
    Commands.undo();
    expect(names(pitchesOf(store.get().score, noteId))).toEqual(['C5', 'E5']);
    Commands.undo();
    expect(names(pitchesOf(store.get().score, noteId))).toEqual(['C5']);
  });

  it('adds below with dir -1 on the selected note', () => {
    const { score, ids } = melody([[p('G')]]);
    load(score, at(score, ids[0]));
    Commands.addInterval(8, -1);
    expect(names(pitchesOf(store.get().score, ids[0]))).toEqual(['G3', 'G4']);
  });

  it('counts on the written staff for a transposing part', () => {
    // A B flat clarinet in concert C major reads D major: written D, a 3rd above is F sharp.
    const base = newScore({ instruments: ['clarinet'], tempo: 60 });
    load(base, firstSelection(base));
    Commands.enterLetter('D');
    const noteId = store.get().score.parts[0].measures[0].events[0].id;
    Commands.addInterval(3);
    const s = store.get();
    const written = locate(displayScore(s.score, false), at(s.score, noteId))!.event.pitches;
    expect(names(written)).toEqual(['D5', 'F#5']);
    // Stored at sounding pitch: C and E.
    expect(names(pitchesOf(s.score, noteId))).toEqual(['C5', 'E5']);
  });

  it('works on every note of a selected passage', () => {
    const { score, ids } = melody([[p('C')], [p('D')]]);
    load(score, at(score, ids[0]));
    store.set({ range: { fromBar: 0, fromTick: 0, toBar: 0, toTick: 4 * 10080, partIds: [score.parts[0].id] } });
    Commands.addInterval(6, 1);
    expect(ids.map((id) => names(pitchesOf(store.get().score, id)))).toEqual([
      ['C4', 'A4'],
      ['D4', 'B4'],
    ]);
  });

  it('lands on the same written notes over a passage of a transposing part', () => {
    // Concert C and E for a B flat clarinet are written D and F sharp in D major: 3rds above, F sharp and A.
    const { score, ids } = melody([[p('C')], [p('E')]], newScore({ instruments: ['clarinet'], tempo: 60 }));
    load(score, at(score, ids[0]));
    store.set({ range: { fromBar: 0, fromTick: 0, toBar: 0, toTick: 4 * 10080, partIds: [score.parts[0].id] } });
    Commands.addInterval(3, 1);
    const shown = displayScore(store.get().score, false);
    expect(ids.map((id) => names(pitchesOf(shown, id)))).toEqual([
      ['D4', 'F#4'],
      ['F#4', 'A4'],
    ]);
  });

  it('leaves drum staves alone', () => {
    const drums = newScore({ instruments: ['drum-kit'], tempo: 60 });
    load(drums, firstSelection(drums));
    Commands.drumSound(1);
    const before = store.get().score;
    Commands.addInterval(3);
    expect(store.get().score).toBe(before);
    expect(store.get().notice?.text).toMatch(/drum/);
  });
});

// --- Shortcuts ---------------------------------------------------------------------------------

describe('interval and articulation shortcuts', () => {
  const win = { mac: false };
  const mac = { mac: true };

  it('have a command for each interval above and below, with Ctrl + Alt + digit defaults', () => {
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) {
      expect(formatBinding(COMMAND_BY_ID.get(`interval.${n}`)!.keys[0], win)).toBe(`Ctrl + Alt + ${n}`);
      expect(formatBinding(COMMAND_BY_ID.get(`intervalBelow.${n}`)!.keys[0], mac)).toBe(`⌥⇧⌘${n}`);
    }
  });

  it('have articulation commands on Alt + . , Alt + Shift + . , Alt + - and Alt + 6', () => {
    const keys = (id: string) => formatBinding(COMMAND_BY_ID.get(id)!.keys[0], win);
    expect([keys('staccato'), keys('accent'), keys('tenuto'), keys('marcato')]).toEqual(['Alt + .', 'Shift + Alt + .', 'Alt + -', 'Alt + 6']);
  });

  it('clash with no other default', () => {
    const ours = COMMANDS.filter((c) => /^(interval|intervalBelow)\.|^(staccato|accent|tenuto|marcato)$/.test(c.id));
    expect(ours).toHaveLength(20);
    const others = new Set(COMMANDS.filter((c) => !ours.includes(c)).flatMap((c) => c.keys.map(comboId)));
    for (const c of ours) for (const b of c.keys) expect(others.has(comboId(b)), c.id).toBe(false);
  });

  it('fold into two Help rows', () => {
    const rows = helpRows('Notes', defaultBindings(), win);
    expect(rows.find((r) => r.id === 'family:intervals')?.keys).toBe('Ctrl + Alt + 2 – 9');
    expect(rows.find((r) => r.id === 'family:intervalsBelow')?.keys).toBe('Ctrl + Shift + Alt + 2 – 9');
    expect(rows.filter((r) => r.id.startsWith('interval'))).toEqual([]);
  });

  it('are in the Notes menu, and the articulation menu items and keypad keys show their shortcuts', () => {
    const ids = menuIds();
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) expect(ids).toContain(`interval.${n}`);
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) expect(ids).toContain(`intervalBelow.${n}`);
    for (const mark of ['staccato', 'accent', 'tenuto', 'marcato']) {
      expect(ACTIONS.get(`artic.${mark}`)?.cmd).toBe(mark);
      const keys = KEYPAD.flatMap((c) => c.groups.flatMap((g) => g.keys)).filter((k) => k.cmd === 'articulation' && (k.args as unknown[])?.[0] === mark);
      expect(keys.length).toBeGreaterThan(0);
      for (const k of keys) expect(k.hint).toBe(mark);
    }
  });
});
