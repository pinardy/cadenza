import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { DEFAULT_PRACTICE, practicePlan } from '../src/audio/practice';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { deleteBar, enterNote, insertBar, setKey, setTime, type EditResult } from '../src/model/edit';
import {
  addMovement,
  barInMovement,
  deleteMovement,
  hasMovements,
  isMovementEnd,
  isMovementStart,
  movementAt,
  movementBreakAfter,
  movementLabel,
  movementList,
  movementScore,
  movementTitleAt,
  moveMovement,
  renameMovement,
  strongerBreak,
} from '../src/model/movements';
import { rangeLabel } from '../src/model/range';
import { barNumber, firstSelection, keyAt, newScore, timeAt, validate } from '../src/model/score';
import { playOrder } from '../src/model/structure';
import { tempoTextsIn } from '../src/model/tempo';
import type { Pitch, Score, Selection } from '../src/model/types';

const C5: Pitch = { step: 'C', alter: 0, octave: 5 };
const ok = (r: EditResult | null): Score => {
  expect(r).not.toBeNull();
  return (r as EditResult).score;
};

/** Eight bars split into two movements of four (bars 0–3 and 4–7). */
function twoMovements(): Score {
  let score = newScore({ bars: 8, title: 'Suite' });
  score = ok(addMovement(score, 3, 'Minuet'));
  return ok(renameMovement(score, 0, 'Prelude'));
}

/** Write a C5 quarter at the start of bar m. */
function noteAt(score: Score, m: number): Score {
  return ok(enterNote(score, firstSelection(score, 0, m) as Selection, [C5], { base: 'q', dots: 0 }));
}

describe('movements: model', () => {
  it('leaves scores without movements exactly as before', () => {
    const score = newScore({ bars: 4 });
    expect(hasMovements(score)).toBe(false);
    expect(movementList(score)).toEqual([{ index: 0, title: '', first: 0, last: 3 }]);
    expect([0, 1, 2, 3].map((m) => barNumber(score, m))).toEqual([1, 2, 3, 4]);
    expect(playOrder(score)).toEqual([0, 1, 2, 3]);
    expect(movementBreakAfter(score, 3)).toBeUndefined();
    expect(movementTitleAt(score, 0)).toBe('');
    // An old saved file has no movement fields at all and still loads as one movement.
    const old = JSON.parse(JSON.stringify(score)) as Score;
    expect(old.bars.some((b) => 'movement' in b)).toBe(false);
  });

  it('adds a movement after a bar: new system, numbers from 1, own time and key', () => {
    const score = twoMovements();
    expect(validate(score)).toEqual([]);
    expect(score.bars.length).toBe(8);
    expect(isMovementStart(score, 4)).toBe(true);
    expect(isMovementEnd(score, 3)).toBe(true);
    expect(movementList(score).map((m) => [m.title, m.first, m.last])).toEqual([
      ['Prelude', 0, 3],
      ['Minuet', 4, 7],
    ]);
    expect(score.bars[4].time).toEqual({ beats: 4, beatType: 4 });
    expect(score.bars[4].key).toBe(0);
    expect([0, 3, 4, 5, 7].map((m) => barNumber(score, m))).toEqual([1, 4, 1, 2, 4]);
    expect(movementAt(score, 6).index).toBe(1);
    expect(movementLabel({ index: 2, title: ' ' })).toBe('Movement 3');
    expect(movementTitleAt(score, 4)).toBe('Minuet');
    expect(movementTitleAt(score, 0)).toBe('Prelude');
    expect(movementBreakAfter(score, 3)).toBe('system');
    expect(movementBreakAfter({ ...score, movementsOnNewPage: true }, 3)).toBe('page');
    expect(strongerBreak('system', 'page')).toBe('page');
    expect(strongerBreak(undefined, 'system')).toBe('system');
    expect(barInMovement(movementList(score)[1], 2)).toBe(5);
    expect(barInMovement(movementList(score)[1], 99)).toBe(7);
    // No second movement can start where one already does.
    expect(addMovement(score, 3)).toBeNull();
  });

  it('adds a movement at the end with new bars', () => {
    const score = ok(addMovement(newScore({ bars: 2 }), 1, 'Finale'));
    expect(score.bars.length).toBe(6);
    expect(score.parts[0].measures.length).toBe(6);
    expect(movementList(score)[1]).toMatchObject({ title: 'Finale', first: 2, last: 5 });
    expect(validate(score)).toEqual([]);
  });

  it('keeps key and time changes inside their movement', () => {
    let score = twoMovements();
    score = ok(setKey(score, 1, 3));
    expect(keyAt(score, 3)).toBe(3);
    expect(keyAt(score, 4)).toBe(0);
    score = ok(setTime(score, 0, { beats: 3, beatType: 4 }));
    expect(timeAt(score, 3)).toEqual({ beats: 3, beatType: 4 });
    expect(timeAt(score, 5)).toEqual({ beats: 4, beatType: 4 });
    // Setting movement 2 to the key before it keeps its own key signature.
    score = ok(setKey(score, 4, 3));
    expect(score.bars[4].key).toBe(3);
    expect(validate(score)).toEqual([]);
  });

  it('moves the start with its bar when bars are inserted or deleted', () => {
    const score = twoMovements();
    const inserted = ok(insertBar(score, 4));
    expect(isMovementStart(inserted, 4)).toBe(true);
    expect(isMovementStart(inserted, 5)).toBe(false);
    expect(inserted.bars[4].time).toBeDefined();
    expect(movementList(inserted)[1]).toMatchObject({ first: 4, last: 8 });
    const deleted = ok(deleteBar(score, 4));
    expect(isMovementStart(deleted, 4)).toBe(true);
    expect(deleted.bars[4].movement?.title).toBe('Minuet');
    expect(deleted.bars[4].key).toBe(0);
    // The first movement's title stays on bar 0 when a bar goes in front of it.
    expect(ok(insertBar(score, 0)).bars[0].movement?.title).toBe('Prelude');
  });

  it('renames, merges and reorders movements', () => {
    let score = twoMovements();
    score = noteAt(score, 0);
    score = noteAt(score, 4);
    score = ok(renameMovement(score, 1, 'Gigue'));
    expect(movementList(score)[1].title).toBe('Gigue');
    // Move the second movement first: its bars and notes come with it.
    const moved = ok(moveMovement(score, 1, -1));
    expect(movementList(moved).map((m) => m.title)).toEqual(['Gigue', 'Prelude']);
    expect(moved.parts[0].measures[0].events[0].pitches).toEqual([C5]);
    expect(moved.bars[0].time).toEqual({ beats: 4, beatType: 4 });
    expect(validate(moved)).toEqual([]);
    expect(moveMovement(score, 0, -1)).toBeNull();
    // Merging takes the start away and the repeated time and key with it.
    const merged = ok(deleteMovement(score, 1));
    expect(hasMovements(merged)).toBe(false);
    expect(merged.bars[4].time).toBeUndefined();
    expect(merged.bars[4].key).toBeUndefined();
    expect(deleteMovement(score, 0)).toBeNull();
  });

  it('keeps a pickup movement first', () => {
    let score = newScore({ bars: 4, pickup: 10080 });
    score = ok(addMovement(score, 1));
    expect(moveMovement(score, 1, -1)).toBeNull();
    expect([0, 1, 2, 3].map((m) => barNumber(score, m))).toEqual([0, 1, 1, 2]);
  });

  it('numbers bars in range labels as printed', () => {
    const score = twoMovements();
    const r = { partIds: [score.parts[0].id], fromBar: 4, toBar: 5, fromTick: 0, toTick: 0 } as unknown as Parameters<typeof rangeLabel>[0];
    expect(rangeLabel(r, score)).toBe('Bars 1–2');
    expect(rangeLabel(r)).toBe('Bars 5–6');
  });
});

describe('movements: playback', () => {
  it('keeps repeats and D.C. inside their movement', () => {
    const score = twoMovements();
    score.bars[5].repeatEnd = true;
    score.bars[2].markers = ['dc'];
    expect(playOrder(score)).toEqual([0, 1, 2, 0, 1, 2, 3, 4, 5, 4, 5, 6, 7]);
  });

  it('plays the movement playback starts in, or the whole score', () => {
    let score = twoMovements();
    for (const m of [0, 3, 4, 7]) score = noteAt(score, m);
    const one = practicePlan(score, 4, DEFAULT_PRACTICE);
    const bars = new Set(one.positions.map((p) => p.measureIdx));
    expect([...bars].every((m) => m >= 4 && m <= 7)).toBe(true);
    const first = practicePlan(score, 1, DEFAULT_PRACTICE);
    expect(first.positions.every((p) => p.measureIdx <= 3)).toBe(true);
    expect(first.notes.length).toBe(1);
    const all = practicePlan(score, 1, { ...DEFAULT_PRACTICE, wholeScore: true });
    expect(all.notes.length).toBe(3);
    expect(all.total).toBeGreaterThan(first.total);
  });

  it('starts each movement at the score tempo unless it has tempo text', () => {
    const score = twoMovements();
    expect(tempoTextsIn(score, 4)).toEqual([{ tick: 0, text: 'Tempo I' }]);
    expect(tempoTextsIn(score, 0)).toEqual([]);
    score.parts[0].measures[3].events[0].tempoText = '♩ = 60';
    score.parts[0].measures[4].events[0].tempoText = 'Allegro ♩ = 120';
    expect(tempoTextsIn(score, 4)).toEqual([{ tick: 0, text: 'Allegro ♩ = 120' }]);
    const t = buildTimeline(score, 4);
    // A bar of 4/4 at 120 lasts two seconds.
    const next = t.positions.find((p) => p.measureIdx === 5);
    expect(next?.time).toBeCloseTo(2, 5);
  });
});

describe('movements: MusicXML', () => {
  it('writes breaks, numbers shown and titles, and reads them back', () => {
    let score = twoMovements();
    score = noteAt(score, 4);
    score.movementsOnNewPage = true;
    const xml = toMusicXml(score);
    expect(xml).toContain('<measure number="5" text="1">');
    expect(xml).toContain('<print new-page="yes"/>');
    expect(xml).toContain('<words font-size="14" font-weight="bold">Minuet</words>');
    expect(xml).toContain('<movement-title>Prelude</movement-title>');
    // The end of a movement gets a final barline.
    const bar4 = xml.slice(xml.indexOf('<measure number="4"'), xml.indexOf('<measure number="5"'));
    expect(bar4).toContain('light-heavy');
    const back = fromMusicXml(xml).score;
    expect(movementList(back).map((m) => [m.title, m.first])).toEqual([
      ['Prelude', 0],
      ['Minuet', 4],
    ]);
    expect(back.movementsOnNewPage).toBe(true);
    expect(back.bars[3].breakAfter).toBeUndefined();
    expect(Object.keys(back.layouts?.score?.breaks ?? {})).toEqual([]);
    // The title is not read as text on a note.
    expect(back.parts[0].measures[4].events[0].tempoText).toBeUndefined();
    expect(back.parts[0].measures[4].events[0].exprText).toBeUndefined();
    expect(validate(back)).toEqual([]);
  });

  it('exports one movement on its own', () => {
    let score = twoMovements();
    score = ok(setKey(score, 4, 2));
    const one = movementScore(score, 1) as Score;
    expect(one.bars.length).toBe(4);
    expect(one.bars[0].key).toBe(2);
    expect(hasMovements(one)).toBe(false);
    expect(validate(one)).toEqual([]);
    const xml = toMusicXml(one, { number: 2, title: 'Minuet' });
    expect(xml).toContain('<movement-number>2</movement-number>');
    expect(xml).toContain('<movement-title>Minuet</movement-title>');
    expect(xml).toContain('<work-title>Suite</work-title>');
    expect(xml).toContain('<measure number="1">');
  });
});
