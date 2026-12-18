import { describe, expect, it } from 'vitest';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { isEmptyBar, multiRestGroups, pageGeometry, paginate } from '../src/model/pages';
import { newScore } from '../src/model/score';
import { setBreak } from '../src/model/structure';
import { breakAt, viewLayout } from '../src/model/layouts';
import type { Score } from '../src/model/types';

describe('page geometry', () => {
  it('sizes A4 from the staff size', () => {
    const g = pageGeometry('a4', 'medium');
    // 7 mm staff = 40 units, so 0.175 mm per unit.
    expect(g.mm).toBeCloseTo(0.175);
    expect(g.width).toBeCloseTo(1200);
    expect(g.height).toBeCloseTo(1697.1, 0);
    expect(g.margin).toBeCloseTo(85.7, 0);
    expect(pageGeometry('letter', 'small').width).toBeGreaterThan(pageGeometry('a4', 'small').width);
    expect(pageGeometry('a4', 'large').width).toBeLessThan(g.width);
  });
});

describe('paginate', () => {
  const pages = (heights: number[], opts: Partial<Parameters<typeof paginate>[1]> = {}) =>
    paginate(heights, { firstAvail: 800, avail: 1000, ...opts });

  it('fills each page in order, with less room on page 1', () => {
    const plan = pages([300, 300, 300, 300, 300, 300]);
    expect(plan.map((p) => p.systems)).toEqual([[0, 1], [2, 3, 4], [5]]);
  });

  it('gives a system taller than a page a page of its own', () => {
    const plan = pages([100, 1200, 100]);
    expect(plan.map((p) => p.systems)).toEqual([[0], [1], [2]]);
  });

  it('honours page breaks', () => {
    const plan = pages([100, 100, 100, 100], { pageBreakAfter: (s) => s === 0 || s === 3 });
    expect(plan.map((p) => p.systems)).toEqual([[0], [1, 2, 3]]);
  });

  it('spreads systems over a page only when it is more than 70% full', () => {
    const plan = pages([250, 250, 250, 250, 200, 200]);
    // Page 1: 750 of 800 (94%) is spread so the last system ends at the bottom.
    expect(plan[0].systems).toEqual([0, 1, 2]);
    expect(plan[0].ys).toEqual([0, 275, 550]);
    // Page 2: 650 of 1000 (65%) keeps its natural spacing.
    expect(plan[1].ys).toEqual([0, 250, 450]);
  });

  it('caps the gap added between systems', () => {
    const plan = pages([300, 300], { firstAvail: 800, maxGap: 50 });
    expect(plan[0].ys).toEqual([0, 350]);
  });

  it('handles no systems', () => {
    expect(pages([])).toEqual([]);
  });
});

/** A one-instrument score of `n` empty bars; `notes` lists bars that get a note. */
function part(n: number, notes: number[] = []): Score {
  const score = newScore({ bars: n });
  for (const m of notes) {
    score.parts[0].measures[m].events = [{ id: `n${m}`, base: 'w', dots: 0, pitches: [{ step: 'C', alter: 0, octave: 5 }] }];
  }
  return score;
}
const groups = (score: Score) => multiRestGroups(score, score.parts);

describe('multi-bar rests', () => {
  it('groups runs of two or more empty bars', () => {
    expect(groups(part(10, [0, 4, 5]))).toEqual([
      [1, 3],
      [6, 9],
    ]);
    expect(groups(part(4, [0, 2]))).toEqual([]);
  });

  it('counts a bar with a dynamic, chord symbol or fermata on a rest as not empty', () => {
    const score = part(6);
    score.parts[0].measures[2].events[0].dynamic = 'p';
    score.parts[0].measures[4].events[0].artics = ['fermata'];
    expect(groups(score)).toEqual([[0, 1]]);
    expect(isEmptyBar(score.parts, 3)).toBe(true);
    expect(isEmptyBar(score.parts, 2)).toBe(false);
  });

  it('needs every voice and every staff of the part to rest', () => {
    const score = newScore({ bars: 4, instruments: ['piano'] });
    score.parts[1].measures[1].events = [{ id: 'x', base: 'w', dots: 0, pitches: [{ step: 'C', alter: 0, octave: 3 }] }];
    expect(multiRestGroups(score, score.parts)).toEqual([[2, 3]]);
    // The right hand alone is empty throughout.
    expect(multiRestGroups(score, [score.parts[0]])).toEqual([[0, 3]]);
    score.parts[0].measures[3].voice2 = [{ id: 'v', base: 'w', dots: 0, pitches: [{ step: 'E', alter: 0, octave: 4 }] }];
    expect(multiRestGroups(score, [score.parts[0]])).toEqual([[0, 2]]);
  });

  it('starts a new rest at a key, time or clef change, which may open a run', () => {
    const score = part(8);
    score.bars[3].key = 2;
    score.bars[6].time = { beats: 3, beatType: 4 };
    expect(groups(score)).toEqual([
      [0, 2],
      [3, 5],
      [6, 7],
    ]);
    const clefs = part(5);
    clefs.parts[0].measures[2].clef = 'bass';
    expect(groups(clefs)).toEqual([
      [0, 1],
      [2, 4],
    ]);
  });

  it('stops at repeats, endings, markers, double barlines and breaks', () => {
    const score = part(16);
    score.bars[2].repeatStart = true; // bar 2 stays on its own
    score.bars[5].barline = 'double'; // ends a run after bar 5
    score.bars[8].marker = 'segno'; // bar 8 on its own
    score.bars[11].breakAfter = 'system';
    score.bars[14].ending = { numbers: [1] };
    expect(groups(score)).toEqual([
      [0, 1],
      [3, 5],
      [6, 7],
      [9, 11],
      [12, 13],
    ]);
  });

  it('leaves a pickup bar alone', () => {
    const score = newScore({ bars: 4, pickup: 10080 });
    expect(groups(score)).toEqual([[1, 3]]);
  });
});

describe('system and page breaks', () => {
  it('sets and clears a break', () => {
    const score = newScore({ bars: 4 });
    const withBreak = setBreak(score, 1, 'page')?.score as Score;
    expect(withBreak.bars[1].breakAfter).toBe('page');
    expect(setBreak(withBreak, 1, 'page')).toBeNull();
    expect(setBreak(withBreak, 1, null)?.score.bars[1].breakAfter).toBeUndefined();
  });

  it('round-trips through MusicXML print elements', () => {
    const score = newScore({ bars: 5, instruments: ['violin', 'piano'] });
    score.bars[1].breakAfter = 'system';
    score.bars[3].breakAfter = 'page';
    const xml = toMusicXml(score);
    expect(xml).toContain('<print new-system="yes"/>');
    expect(xml).toContain('<print new-page="yes"/>');
    const back = fromMusicXml(xml).score;
    // Read back into the full score's layout (see layouts.ts).
    expect(back.bars.map((_, m) => breakAt(viewLayout(back, 'score'), m) ?? null)).toEqual([null, 'system', null, 'page', null]);
  });

  it('reads print elements written by other programs', () => {
    const xml = `<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
      <note><rest/><duration>4</duration><type>whole</type></note></measure>
      <measure number="2"><print new-system="no"/><note><rest/><duration>4</duration><type>whole</type></note></measure>
      <measure number="3"><print new-page="yes"/><note><rest/><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;
    const read = fromMusicXml(xml).score;
    expect(read.bars.map((_, m) => breakAt(viewLayout(read, 'score'), m) ?? null)).toEqual([null, 'page', null]);
  });
});
