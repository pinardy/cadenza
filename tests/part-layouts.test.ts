import { describe, expect, it } from 'vitest';
import { parseNative } from '../src/io/files';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { deleteBar, insertBar } from '../src/model/edit';
import {
  breakAt,
  clearLayoutBreaks,
  layoutKeyOf,
  layoutLabel,
  layoutStaffSize,
  migrateLayouts,
  resetLayout,
  setLayoutBreak,
  setLayoutStaffSize,
  setStaffGap,
  setSystemGap,
  setSystemGaps,
  SCORE_LAYOUT,
  STAFF_GAP_MIN,
  viewLayout,
} from '../src/model/layouts';
import { multiRestGroups, paginate } from '../src/model/pages';
import { firstSelection, newScore } from '../src/model/score';
import type { Score } from '../src/model/types';

function quartet(bars = 8): Score {
  return newScore({ bars, instruments: ['violin', 'cello'] });
}

const breaksOf = (score: Score, key: string) => score.bars.map((_, m) => breakAt(viewLayout(score, key), m) ?? null);

describe('layout keys', () => {
  it('uses "score" for the full score and the first staff of an instrument for its part', () => {
    const score = newScore({ bars: 2, instruments: ['violin', 'piano'] });
    const [violin, rh, lh] = score.parts;
    expect(layoutKeyOf(score, 'all')).toBe(SCORE_LAYOUT);
    expect(layoutKeyOf(score, violin.id)).toBe(violin.id);
    // A piano's two staves share one layout.
    expect(layoutKeyOf(score, lh.id)).toBe(rh.id);
    expect(layoutLabel(score, SCORE_LAYOUT)).toBe('in the full score');
    expect(layoutLabel(score, violin.id)).toBe(`in the ${violin.name} part`);
  });
});

describe('migrating breaks kept on the bars', () => {
  it('moves BarAttrs.breakAfter into the score layout on load, and parts start with none', () => {
    const score = quartet(6);
    score.bars[1].breakAfter = 'system';
    score.bars[3].breakAfter = 'page';
    const loaded = parseNative(JSON.stringify(score));
    expect(loaded.bars.some((b) => b.breakAfter)).toBe(false);
    expect(loaded.layouts?.score?.breaks).toEqual({ 1: 'system', 3: 'page' });
    expect(breaksOf(loaded, loaded.parts[0].id).every((b) => b === null)).toBe(true);
  });

  it('still reads breaks left on the bars, and leaves a score without them alone', () => {
    const score = quartet(4);
    expect(migrateLayouts(score)).toBe(score);
    score.bars[2].breakAfter = 'system';
    expect(breaksOf(score, SCORE_LAYOUT)).toEqual([null, null, 'system', null]);
    // Editing the score layout moves the old break across too.
    const next = setLayoutBreak(score, SCORE_LAYOUT, 0, 'page') as Score;
    expect(next.bars[2].breakAfter).toBeUndefined();
    expect(breaksOf(next, SCORE_LAYOUT)).toEqual(['page', null, 'system', null]);
  });
});

describe('per-view breaks', () => {
  it('keeps the score and each part apart', () => {
    const score = quartet(6);
    const violin = score.parts[0].id;
    const a = setLayoutBreak(score, SCORE_LAYOUT, 1, 'system') as Score;
    const b = setLayoutBreak(a, violin, 3, 'page') as Score;
    expect(breaksOf(b, SCORE_LAYOUT)).toEqual([null, 'system', null, null, null, null]);
    expect(breaksOf(b, violin)).toEqual([null, null, null, 'page', null, null]);
    expect(breaksOf(b, score.parts[1].id).every((x) => x === null)).toBe(true);
    // Setting what is already there changes nothing; null takes a break away.
    expect(setLayoutBreak(b, violin, 3, 'page')).toBeNull();
    expect(breaksOf(setLayoutBreak(b, violin, 3, null) as Score, violin).every((x) => x === null)).toBe(true);
  });

  it('applies a part break to multi-bar rests in that part only', () => {
    const score = quartet(6);
    const violin = score.parts[0].id;
    const withBreak = setLayoutBreak(score, violin, 2, 'system') as Score;
    const parts = [withBreak.parts[0]];
    const part = viewLayout(withBreak, violin);
    expect(multiRestGroups(withBreak, parts, (m) => !!breakAt(part, m))).toEqual([
      [0, 2],
      [3, 5],
    ]);
    const full = viewLayout(withBreak, SCORE_LAYOUT);
    expect(multiRestGroups(withBreak, parts, (m) => !!breakAt(full, m))).toEqual([[0, 5]]);
  });

  it('page breaks of a layout drive pagination', () => {
    const score = setLayoutBreak(quartet(4), 'score', 1, 'page') as Score;
    const layout = viewLayout(score, 'score');
    // Four systems ending at bars 0..3: a page break after the system ending at bar 1.
    const plan = paginate([100, 100, 100, 100], { firstAvail: 1000, avail: 1000, pageBreakAfter: (s) => breakAt(layout, s) === 'page' });
    expect(plan.map((p) => p.systems)).toEqual([
      [0, 1],
      [2, 3],
    ]);
  });

  it('moves breaks and gaps with their bars when bars are inserted or deleted', () => {
    let score = setLayoutBreak(quartet(6), 'score', 3, 'system') as Score;
    score = setSystemGap(score, 'score', 4, 30) as Score;
    const inserted = insertBar(score, 2).score;
    expect(inserted.layouts?.score?.breaks).toEqual({ 4: 'system' });
    expect(inserted.layouts?.score?.systemGaps).toEqual({ 5: 30 });
    const deleted = deleteBar(score, 3)?.score as Score;
    // The break after the deleted bar goes with it; the gap above bar 4 stays with that bar (now bar 3).
    expect(deleted.layouts?.score?.breaks).toBeUndefined();
    expect(deleted.layouts?.score?.systemGaps).toEqual({ 3: 30 });
  });
});

describe('dragged gaps', () => {
  it('pushes systems onto the next page when the room runs out', () => {
    const heights = [300, 300, 300];
    expect(paginate(heights, { firstAvail: 1000, avail: 1000 }).map((p) => p.systems)).toEqual([[0, 1, 2]]);
    const moved = paginate(heights, { firstAvail: 1000, avail: 1000, gaps: [0, 0, 150] });
    expect(moved.map((p) => p.systems)).toEqual([[0, 1], [2]]);
    // A gap at the top of a page moves the system down from the top margin.
    expect(moved[1].ys).toEqual([150]);
  });

  it('moves later systems on the page with the dragged one, and stops spreading the page', () => {
    const heights = [250, 250, 250];
    const spread = paginate(heights, { firstAvail: 1000, avail: 1000 });
    expect(spread[0].spread).toBeCloseTo(125);
    const moved = paginate(heights, { firstAvail: 1000, avail: 1000, gaps: [0, 40, 0] });
    expect(moved[0].ys).toEqual([0, 290, 540]);
    expect(moved[0].spread).toBeUndefined();
    // Moved up past the top of the page, a system stays on the page.
    expect(paginate([100], { firstAvail: 1000, avail: 1000, gaps: [-50] })[0].ys).toEqual([0]);
  });

  it('clamps, rounds and drops zero gaps', () => {
    const score = quartet(4);
    const violin = score.parts[0].id;
    const cello = score.parts[1].id;
    const a = setStaffGap(score, SCORE_LAYOUT, cello, -999) as Score;
    expect(a.layouts?.score?.staffGaps).toEqual({ [cello]: STAFF_GAP_MIN });
    const b = setSystemGaps(a, violin, { 0: 12.4, 2: 30 }) as Score;
    expect(b.layouts?.[violin]?.systemGaps).toEqual({ 0: 12, 2: 30 });
    const c = setSystemGap(b, violin, 0, 0) as Score;
    expect(c.layouts?.[violin]?.systemGaps).toEqual({ 2: 30 });
    expect(setSystemGap(c, violin, 2, 30)).toBeNull();
  });

  it('resets one layout without touching its breaks or the other layouts', () => {
    let score = quartet(4);
    const violin = score.parts[0].id;
    score = setLayoutBreak(score, violin, 1, 'system') as Score;
    score = setSystemGap(score, violin, 2, 50) as Score;
    score = setStaffGap(score, SCORE_LAYOUT, score.parts[1].id, 20) as Score;
    const reset = resetLayout(score, violin) as Score;
    expect(reset.layouts?.[violin]).toEqual({ breaks: { 1: 'system' } });
    expect(reset.layouts?.score?.staffGaps).toEqual({ [score.parts[1].id]: 20 });
    expect(resetLayout(reset, violin)).toBeNull();
    const cleared = clearLayoutBreaks(reset, violin) as Score;
    // An empty layout is dropped.
    expect(cleared.layouts?.[violin]).toBeUndefined();
  });
});

describe('staff size per layout', () => {
  it('draws parts one size larger by default, unless the part has its own', () => {
    const score = quartet(2);
    const violin = score.parts[0].id;
    expect(layoutStaffSize(viewLayout(score, SCORE_LAYOUT), SCORE_LAYOUT, 'medium')).toBe('medium');
    expect(layoutStaffSize(viewLayout(score, violin), violin, 'medium')).toBe('large');
    expect(layoutStaffSize(viewLayout(score, violin), violin, 'small')).toBe('medium');
    const own = setLayoutStaffSize(score, violin, 'small') as Score;
    expect(layoutStaffSize(viewLayout(own, violin), violin, 'medium')).toBe('small');
    expect(setLayoutStaffSize(own, violin, 'small')).toBeNull();
  });
});

describe('MusicXML', () => {
  it('writes the score layout only: breaks and dragged gaps, read back from files this app wrote', () => {
    let score = newScore({ bars: 5, instruments: ['violin', 'piano'] });
    const [violin, , lh] = score.parts;
    score = setLayoutBreak(score, SCORE_LAYOUT, 1, 'system') as Score;
    score = setLayoutBreak(score, violin.id, 3, 'page') as Score;
    score = setSystemGap(score, SCORE_LAYOUT, 3, 40) as Score;
    score = setStaffGap(score, SCORE_LAYOUT, lh.id, 24) as Score;
    const xml = toMusicXml(score);
    expect(xml).toContain('<print new-system="yes"/>');
    expect(xml).not.toContain('new-page');
    expect(xml).toContain('<system-distance>140</system-distance>');
    expect(xml).toContain('<staff-layout number="2"><staff-distance>90</staff-distance></staff-layout>');
    const back = fromMusicXml(xml).score;
    expect(breaksOf(back, SCORE_LAYOUT)).toEqual([null, 'system', null, null, null]);
    expect(back.layouts?.score?.systemGaps).toEqual({ 3: 40 });
    expect(back.layouts?.score?.staffGaps).toEqual({ [back.parts[2].id]: 24 });
    // Another program's spacing is not taken as dragged gaps.
    const other = fromMusicXml(xml.replace('<software>Cadenza</software>', '<software>Other</software>')).score;
    expect(other.layouts?.score?.systemGaps).toBeUndefined();
    expect(breaksOf(other, SCORE_LAYOUT)[1]).toBe('system');
  });
});

describe('editor commands', () => {
  it('edit the layout of the view on screen, one undo step each', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const score = quartet(6);
    const violin = score.parts[0].id;
    store.set({ score, selection: firstSelection(score), view: violin, past: [], future: [] });
    expect(commands.currentLayoutKey()).toBe(violin);
    commands.setBreakAtSelection('system');
    expect(breaksOf(store.get().score, violin)[0]).toBe('system');
    expect(breaksOf(store.get().score, SCORE_LAYOUT)[0]).toBeNull();
    commands.setSystemGapAt(1, 60, { 3: 20 });
    expect(store.get().score.layouts?.[violin]?.systemGaps).toEqual({ 1: 60, 3: 20 });
    expect(store.get().past).toHaveLength(2);
    commands.undo();
    expect(store.get().score.layouts?.[violin]?.systemGaps).toBeUndefined();
    commands.redo();
    commands.resetViewLayout();
    expect(store.get().score.layouts?.[violin]).toEqual({ breaks: { 0: 'system' } });
    commands.undo();
    expect(store.get().score.layouts?.[violin]?.systemGaps).toEqual({ 1: 60, 3: 20 });
    // The full score has a layout of its own.
    commands.setView('all');
    commands.setStaffGapAt(score.parts[1].id, 30);
    expect(store.get().score.layouts?.score?.staffGaps).toEqual({ [score.parts[1].id]: 30 });
    const { layout, staff } = commands.layoutForView(store.get().score, violin, 'medium');
    expect(staff).toBe('large');
    expect(layout.staffGaps).toBeUndefined();
  });
});
