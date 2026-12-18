import { describe, expect, it } from 'vitest';
import { alignMarkLines, clearance, countOverlaps, lineAbove, lineBelow, overlaps, Skyline, slideRight, stackLevels } from '../src/render/skyline';
import { shortName, shownStaves } from '../src/model/staffHiding';
import { newScore } from '../src/model/score';
import { addInstrument, enterNote } from '../src/model/edit';
import { firstSelection } from '../src/model/score';
import { SCORE_LAYOUT, setHideEmpty, setStaffShownAt, shiftLayouts, viewLayout } from '../src/model/layouts';
import { houseOf, spacingFactor, spacingOf, swapFamily, HOUSE_STYLES } from '../src/render/house';
import type { Part, Score, Selection } from '../src/model/types';
import { Metrics, VexFlow } from '../src/render/vexflow';
import { VexFlow as PackageVexFlow } from 'vexflow/core';

describe('skyline', () => {
  it('records the highest and lowest ink per column', () => {
    const sky = new Skyline(0, 100, 2);
    sky.add({ x: 10, y: 40, w: 10, h: 20 });
    sky.add({ x: 50, y: 20, w: 4, h: 70 });
    expect(sky.topOver(0, 30)).toBe(40);
    expect(sky.bottomOver(0, 30)).toBe(60);
    expect(sky.topOver(0, 100)).toBe(20);
    expect(sky.bottomOver(0, 100)).toBe(90);
    expect(sky.topOver(70, 100)).toBe(Infinity);
    expect(sky.bottomOver(70, 100)).toBe(-Infinity);
    expect(sky.extent()).toEqual({ top: 20, bottom: 90 });
  });

  it('ignores boxes that are not numbers and clamps ink outside its range', () => {
    const sky = new Skyline(0, 50);
    sky.add({ x: NaN, y: 0, w: 4, h: 4 });
    expect(sky.extent().top).toBe(Infinity);
    sky.add({ x: -40, y: 5, w: 2, h: 2 });
    expect(sky.topOver(0, 1)).toBe(5);
  });

  it('places text at its preferred line when clear, and just outside the ink when not', () => {
    const sky = new Skyline(0, 200);
    sky.add({ x: 0, y: 0, w: 200, h: 40 }); // the staff
    sky.add({ x: 80, y: -30, w: 10, h: 70 }); // a high note
    expect(sky.placeAbove({ left: 0, right: 60 }, 3, 4, -12)).toBe(-12);
    expect(sky.placeAbove({ left: 70, right: 100 }, 3, 4, -12)).toBe(-37);
    sky.add({ x: 120, y: 0, w: 10, h: 75 }); // a low note
    expect(sky.placeBelow({ left: 0, right: 60 }, 10, 6, 70)).toBe(70);
    expect(sky.placeBelow({ left: 110, right: 140 }, 10, 6, 70)).toBe(91);
  });

  it('claims what it places, so the next item stacks clear of it', () => {
    const sky = new Skyline(0, 200);
    sky.add({ x: 0, y: 0, w: 200, h: 40 });
    const a = sky.claimBelow({ left: 10, right: 60 }, 10, 3, 4, 70);
    const b = sky.claimBelow({ left: 40, right: 90 }, 10, 3, 4, 70);
    const c = sky.claimBelow({ left: 120, right: 160 }, 10, 3, 4, 70);
    expect(a).toBe(70);
    expect(b).toBeGreaterThanOrEqual(a + 3 + 4 + 10);
    expect(c).toBe(70);
    const up = sky.claimAbove({ left: 10, right: 60 }, 12, 3, 4, -12);
    const up2 = sky.claimAbove({ left: 10, right: 60 }, 12, 3, 4, -12);
    expect(up).toBe(-12);
    expect(up2).toBeLessThanOrEqual(up - 12 - 3 - 4);
  });

  it('finds one line for a row of items', () => {
    const sky = new Skyline(0, 300);
    sky.add({ x: 0, y: 0, w: 300, h: 40 });
    sky.add({ x: 150, y: 0, w: 10, h: 60 });
    expect(lineBelow(sky, [{ left: 10, right: 30 }], 70, 12, 8)).toBe(70);
    expect(lineBelow(sky, [{ left: 10, right: 30 }, { left: 140, right: 170 }], 70, 12, 8)).toBe(80);
    sky.add({ x: 200, y: -25, w: 10, h: 30 });
    expect(lineAbove(sky, [{ left: 0, right: 50 }], -14, 3, 6)).toBe(-14);
    expect(lineAbove(sky, [{ left: 0, right: 50 }, { left: 195, right: 215 }], -14, 3, 6)).toBe(-34);
  });

  it('stacks and slides items along a line so they do not overlap', () => {
    expect(stackLevels([{ left: 0, right: 50 }, { left: 30, right: 80 }, { left: 100, right: 120 }, { left: 40, right: 60 }])).toEqual([0, 1, 0, 2]);
    expect(slideRight([{ left: 0, right: 50 }, { left: 30, right: 80 }, { left: 200, right: 210 }], 4)).toEqual([0, 54, 200]);
  });

  it('finds how far apart two staves must be for their ink not to meet', () => {
    // Each skyline measured from its own staff's top line (a staff is 40 tall).
    const upper = new Skyline(0, 100, 2).add({ x: 0, y: 0, w: 100, h: 40 });
    const lower = new Skyline(0, 100, 2).add({ x: 0, y: 0, w: 100, h: 40 });
    expect(clearance(upper, lower)).toBe(40);
    upper.add({ x: 20, y: 40, w: 10, h: 35 }); // a low note and its dynamic
    lower.add({ x: 24, y: -30, w: 8, h: 30 }); // a high note right under it
    expect(clearance(upper, lower)).toBe(105);
    lower.add({ x: 80, y: -50, w: 8, h: 50 }); // higher still, but where nothing hangs from above
    expect(clearance(upper, lower)).toBe(105);
  });

  it('counts overlapping boxes', () => {
    const a = { x: 0, y: 0, w: 10, h: 10 };
    const b = { x: 5, y: 5, w: 10, h: 10 };
    const c = { x: 10, y: 0, w: 10, h: 10 };
    expect(overlaps(a, b)).toBe(true);
    expect(overlaps(a, c)).toBe(false);
    expect(countOverlaps([a, b, c])).toBe(2);
  });
});

describe('dynamics lines', () => {
  it('aligns dynamics near the staff on one line for the whole system', () => {
    const ml = alignMarkLines(
      [
        { left: 10, right: 20, need: 70 },
        { left: 100, right: 110, need: 78 },
        { left: 200, right: 210, need: 66 },
      ],
      70,
      22,
    );
    expect(ml.groups.map((g) => g.y)).toEqual([78, 78, 78]);
    expect(ml.line).toBe(78);
    expect(ml.at(105)).toBe(78);
  });

  it('lets a dynamic under very low notes take its own line instead of dragging the rest down', () => {
    const ml = alignMarkLines(
      [
        { left: 10, right: 20, need: 70 },
        { left: 100, right: 110, need: 120 },
      ],
      70,
      22,
    );
    expect(ml.groups.map((g) => g.y)).toEqual([70, 120]);
    expect(ml.at(15)).toBe(70);
    expect(ml.at(104)).toBe(120);
    expect(ml.at(400)).toBe(70);
  });

  it('keeps a hairpin and the dynamics at its ends on one line', () => {
    const ml = alignMarkLines(
      [
        { left: 10, right: 20, need: 70 },
        { left: 25, right: 150, need: 100 }, // hairpin over low notes
        { left: 152, right: 165, need: 70 },
      ],
      70,
      22,
    );
    expect(ml.groups).toHaveLength(1);
    expect(ml.at(12)).toBe(100);
    expect(ml.at(160)).toBe(100);
  });
});

// --- Hide empty staves ---

function withNotes(score: Score, partIdx: number, count: number): Score {
  let sel = firstSelection(score, partIdx) as Selection;
  for (let i = 0; i < count; i++) {
    const res = enterNote(score, sel, [{ step: 'C', alter: 0, octave: 5 }], { base: 'q', dots: 0 });
    if (!res) break;
    score = res.score;
    sel = res.selection as Selection;
  }
  return score;
}

function ensemble(): Score {
  let score = newScore({ bars: 8 });
  score = addInstrument(score, 'cello').score;
  score = addInstrument(score, 'piano').score;
  return score;
}

describe('hide empty staves', () => {
  const systems = [
    { first: 0, last: 1 },
    { first: 2, last: 3 },
    { first: 4, last: 5 },
    { first: 6, last: 7 },
  ];

  it('shows every staff when it is off', () => {
    const score = ensemble();
    const shown = shownStaves(score.parts, systems, {});
    expect(shown.every((s) => s.every(Boolean))).toBe(true);
  });

  it('hides staves with only rests, except on the first system', () => {
    // Violin plays bars 1 to 4 (16 quarters); everything else rests.
    const score = withNotes(ensemble(), 0, 16);
    const shown = shownStaves(score.parts, systems, { hideEmpty: true });
    expect(shown[0]).toEqual([true, true, true, true]);
    expect(shown[1]).toEqual([true, false, false, false]);
    // Nobody plays on the last systems: the first instrument stays so the system is not empty.
    expect(shown[2]).toEqual([true, false, false, false]);
    const first = shownStaves(score.parts, systems, { hideEmpty: true, hideEmptyFirst: true });
    expect(first[0]).toEqual([true, false, false, false]);
  });

  it('keeps a grand staff together', () => {
    let score = ensemble();
    // Piano right hand (part 2) plays bars 1 to 4; the left hand rests.
    score = withNotes(score, 2, 16);
    const shown = shownStaves(score.parts, systems, { hideEmpty: true });
    expect(score.parts[2].group).toBeTruthy();
    expect(score.parts[3].group).toBe(score.parts[2].group);
    expect(shown[1]).toEqual([false, false, true, true]);
  });

  it('keeps a staff with a dynamic on a rest, a staff shown by hand, and one the caller keeps', () => {
    let score = ensemble();
    score = withNotes(score, 0, 32);
    score.parts[1].measures[2].events[0].dynamic = 'p';
    const byHand = { hideEmpty: true, shownStaves: { 5: [score.parts[2].id] } };
    const shown = shownStaves(score.parts, systems, byHand, (p: Part, s) => p.id === score.parts[1].id && s.first === 6);
    expect(shown[1]).toEqual([true, true, false, false]);
    expect(shown[2]).toEqual([true, false, true, true]);
    expect(shown[3]).toEqual([true, true, false, false]);
  });

  it('treats the first system of each movement as a first system, and a staff holding only hidden cues as empty', () => {
    let score = withNotes(ensemble(), 0, 32);
    const shownMv = shownStaves(score.parts, systems, { hideEmpty: true }, undefined, (s) => s === 0 || s === 2);
    expect(shownMv[1]).toEqual([true, false, false, false]);
    expect(shownMv[2]).toEqual([true, true, true, true]);
    // Bar 5 (system 3) of the cello holds a cue note.
    score = withNotes(score, 1, 0);
    score.parts[1].measures[4].events = [{ id: 'cue1', base: 'w', dots: 0, pitches: [{ step: 'C', alter: 0, octave: 4 }], cue: true, cueLabel: 'Fl.' }];
    expect(shownStaves(score.parts, systems, { hideEmpty: true }, undefined, undefined, false)[2][1]).toBe(true);
    expect(shownStaves(score.parts, systems, { hideEmpty: true }, undefined, undefined, true)[2][1]).toBe(false);
  });

  it('stores the setting and the staves shown by hand in the score layout, and keeps them with their bars', () => {
    const score = ensemble();
    const on = setHideEmpty(score, SCORE_LAYOUT, { hideEmpty: true }) as Score;
    expect(viewLayout(on, SCORE_LAYOUT).hideEmpty).toBe(true);
    expect(setHideEmpty(on, SCORE_LAYOUT, { hideEmpty: true })).toBeNull();
    const kept = setStaffShownAt(on, SCORE_LAYOUT, 3, 'p2', true) as Score;
    expect(viewLayout(kept, SCORE_LAYOUT).shownStaves).toEqual({ 3: ['p2'] });
    expect(setStaffShownAt(kept, SCORE_LAYOUT, 3, 'p2', true)).toBeNull();
    shiftLayouts(kept, 0, 2);
    expect(viewLayout(kept, SCORE_LAYOUT).shownStaves).toEqual({ 5: ['p2'] });
    const off = setStaffShownAt(kept, SCORE_LAYOUT, 5, 'p2', false) as Score;
    expect(viewLayout(off, SCORE_LAYOUT).shownStaves).toBeUndefined();
    const none = setHideEmpty(off, SCORE_LAYOUT, { hideEmpty: false }) as Score;
    expect(none.layouts).toBeUndefined();
  });
});

describe('short names', () => {
  it('shortens known instruments and keeps a player number', () => {
    expect(shortName({ name: 'Violin', instrument: 'violin' })).toBe('Vln.');
    expect(shortName({ name: 'Violin 2', instrument: 'violin' })).toBe('Vln. 2');
    expect(shortName({ name: 'Clarinet', instrument: 'clarinet' })).toBe('Cl.');
    expect(shortName({ name: 'Lead synth', instrument: 'piano' })).toBe('Lead');
    expect(shortName({ name: 'Harmonium', instrument: 'piano' })).toBe('Har.');
    expect(shortName({ name: 'Uke', instrument: 'guitar' })).toBe('Uke');
  });
});

describe('house styles', () => {
  it('defaults to Classic with normal spacing', () => {
    expect(houseOf(undefined)).toBe('classic');
    expect(spacingOf(undefined)).toBe('normal');
    expect(houseOf({ house: 'nope' as never })).toBe('classic');
    expect(houseOf({ house: 'jazz' })).toBe('jazz');
    expect(spacingFactor(undefined)).toBe(1);
    expect(spacingFactor({ spacing: 'tight' })).toBeLessThan(1);
    expect(spacingFactor({ spacing: 'loose' })).toBeGreaterThan(1);
  });

  it('uses Petaluma for Jazz and the sans for Modern text, and leaves Classic fonts alone', () => {
    expect(HOUSE_STYLES.jazz.fonts.music).toBe('Petaluma');
    expect(HOUSE_STYLES.jazz.fonts.text).toBe('Petaluma Script');
    expect(HOUSE_STYLES.modern.fonts.music).toBe('Bravura');
    expect(HOUSE_STYLES.modern.fonts.text).toContain('Instrument Sans');
    expect(swapFamily('Academico')).toBe('Academico');
    expect(swapFamily('Bravura,Academico')).toBe('Bravura,Academico');
  });

  it('sets fonts as the VexFlow package does (the app takes VexFlow class by class)', () => {
    const after = (set: () => void) => {
      VexFlow.setFonts('Gonville');
      set();
      return [Metrics.get('fontFamily'), Metrics.get('textFontFamily')];
    };
    for (const names of [['Petaluma', 'Academico'], ['Bravura', 'Academico']]) {
      expect(after(() => VexFlow.setFonts(...names))).toEqual(after(() => PackageVexFlow.setFonts(...names)));
    }
    expect(after(() => VexFlow.setTextFonts('Petaluma Script'))).toEqual(after(() => PackageVexFlow.setTextFonts('Petaluma Script')));
    VexFlow.setFonts('Bravura', 'Academico');
  });
});
