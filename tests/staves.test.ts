import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { toMidi, parseSmf } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { enterNote, setValue } from '../src/model/edit';
import { copyRange, pasteClip, wholeRange, type Range } from '../src/model/range';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import {
  addOssia,
  canCross,
  crossStaff,
  dropOrphanOssias,
  hasCues,
  isCueLane,
  ossiaBars,
  ossiaPartOf,
  pasteAsCue,
  realParts,
  removeOssia,
  soundingScore,
  spareVoice,
} from '../src/model/staves';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';
import { voiceEvents, voicesOf } from '../src/model/voices';

const E8 = { base: '8', dots: 0 } as const;
const Q = { base: 'q', dots: 0 } as const;
const p = (step: Pitch['step'], octave = 4): Pitch => ({ step, alter: 0, octave });

/** Write notes from the start of bar 1 of part `partIdx`; returns the score and the notes' ids. */
function write(score: Score, partIdx: number, pitches: Pitch[], value: { base: '8' | 'q'; dots: 0 } = E8): { score: Score; ids: string[] } {
  let sel: Selection = firstSelection(score, partIdx)!;
  const ids: string[] = [];
  for (const pitch of pitches) {
    const r = enterNote(score, sel, [pitch], value)!;
    ids.push(sel.eventId);
    score = r.score;
    sel = r.selection!;
  }
  // enterNote keeps the id of the rest it writes over only sometimes: read the ids back.
  const notes = score.parts[partIdx].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
  return { score, ids: notes.slice(0, pitches.length).map((e) => e.id) };
}

const evOf = (score: Score, partIdx: number, id: string): NoteEvent => locate(score, { partId: score.parts[partIdx].id, eventId: id })!.event;
const valid = (score: Score) => expect(validate(score)).toEqual([]);
const bar1 = (_score: Score, partIds: string[], toTick = 40320): Range => ({ fromBar: 0, fromTick: 0, toBar: 0, toTick, partIds });

// --- 1. Cross-staff notes -------------------------------------------------------------------------

describe('cross-staff notes', () => {
  const piano = () => write(newScore({ instruments: ['piano'], bars: 2 }), 0, [p('C'), p('E'), p('G'), p('C', 5)]);

  it('moves a right-hand note to the lower staff and back, keeping its voice', () => {
    const { score, ids } = piano();
    const sel = { partId: score.parts[0].id, eventId: ids[0] };
    const down = crossStaff(score, sel, null, 1)!;
    expect(evOf(down, 0, ids[0]).crossStaff).toBe('down');
    expect(locate(down, sel)?.voice).toBe(1);
    expect(locate(down, sel)?.partIdx).toBe(0);
    // There is no staff below the left hand.
    expect(crossStaff(down, sel, null, 1)).toBeNull();
    const back = crossStaff(down, sel, null, -1)!;
    expect(evOf(back, 0, ids[0]).crossStaff).toBeUndefined();
    expect(crossStaff(score, sel, null, -1)).toBeNull();
    valid(down);
  });

  it('moves a left-hand note up, and a whole passage at once', () => {
    let { score } = piano();
    const lh = write(score, 1, [p('C', 3), p('G', 3)]);
    score = lh.score;
    const up = crossStaff(score, { partId: score.parts[1].id, eventId: lh.ids[1] }, null, -1)!;
    expect(evOf(up, 1, lh.ids[1]).crossStaff).toBe('up');
    const passage = crossStaff(score, null, bar1(score, [score.parts[0].id], 20160), 1)!;
    const notes = passage.parts[0].measures[0].events.filter((e) => e.pitches.length);
    expect(notes.map((e) => e.crossStaff)).toEqual(['down', 'down', 'down', 'down']);
  });

  it('works only on braced staves, and leaves rests alone', () => {
    const solo = write(newScore({ instruments: ['violin'] }), 0, [p('A')]);
    expect(canCross(solo.score, solo.score.parts[0].id)).toBe(false);
    expect(crossStaff(solo.score, { partId: solo.score.parts[0].id, eventId: solo.ids[0] }, null, 1)).toBeNull();
    const { score } = piano();
    expect(canCross(score, score.parts[1].id)).toBe(true);
    const rest = score.parts[0].measures[1].events[0];
    expect(crossStaff(score, { partId: score.parts[0].id, eventId: rest.id }, null, 1)).toBeNull();
  });

  it('plays exactly as before', () => {
    const { score } = piano();
    const crossed = crossStaff(score, null, bar1(score, [score.parts[0].id]), 1)!;
    const notes = (s: Score) => buildTimeline(s).notes.map((n) => [n.time, n.midi, n.dur]);
    expect(notes(crossed)).toEqual(notes(score));
  });

  it('keeps its staff when the note is copied or made longer', () => {
    const { score, ids } = piano();
    const crossed = crossStaff(score, { partId: score.parts[0].id, eventId: ids[0] }, null, 1)!;
    const clip = copyRange(crossed, bar1(crossed, [crossed.parts[0].id], 10080));
    const pasted = pasteClip(crossed, clip, [crossed.parts[0].id], { bar: 1, tick: 0 })!.score;
    expect(pasted.parts[0].measures[1].events[0].crossStaff).toBe('down');
    const longer = setValue(crossed, { partId: crossed.parts[0].id, eventId: ids[0] }, Q);
    expect(longer && longer.score.parts[0].measures[0].events[0].crossStaff).toBe('down');
  });

  it('goes through MusicXML as a <staff> of the other staff, in the same voice', () => {
    const { score, ids } = piano();
    const crossed = crossStaff(score, { partId: score.parts[0].id, eventId: ids[1] }, null, 1)!;
    const xml = toMusicXml(crossed);
    expect(xml).toMatch(/<step>E<\/step><octave>4<\/octave><\/pitch><duration>\d+<\/duration><voice>1<\/voice><type>eighth<\/type><staff>2<\/staff>/);
    const back = fromMusicXml(xml).score;
    valid(back);
    const rh = back.parts[0].measures[0].events.filter((e) => e.pitches.length);
    expect(rh.map((e) => [e.pitches[0].step, e.crossStaff ?? null])).toEqual([
      ['C', null],
      ['E', 'down'],
      ['G', null],
      ['C', null],
    ]);
    // Nothing was added to the left hand.
    expect(back.parts[1].measures[0].events.every((e) => !e.pitches.length)).toBe(true);
  });

  it('reads a voice that starts afresh on the other staff as that staff\u2019s own', () => {
    // Some programs number both staves' voices 1: the left hand's voice 1 starts after a <backup>.
    const { score } = piano();
    const withLh = write(score, 1, [p('C', 3)], Q).score;
    const xml = toMusicXml(withLh).replace(/<voice>5<\/voice>/g, '<voice>1</voice>');
    const back = fromMusicXml(xml).score;
    expect(back.parts[1].measures[0].events.filter((e) => e.pitches.length).map((e) => e.crossStaff ?? null)).toEqual([null]);
    expect(back.parts[0].measures[0].events.filter((e) => e.pitches.length)).toHaveLength(4);
  });
});

// --- 2. Cue notes ----------------------------------------------------------------------------------

describe('cue notes', () => {
  /** A flute with a tune in bar 1 (with a dynamic and a lyric) and a violin that rests. */
  function duet() {
    let score = newScore({ instruments: ['flute', 'violin'], bars: 3, tempo: 60 });
    score = write(score, 0, [p('C', 5), p('D', 5), p('E', 5), p('F', 5)], Q).score;
    const first = score.parts[0].measures[0].events[0];
    first.dynamic = 'f';
    first.lyric = { text: 'la' };
    const clip = copyRange(score, bar1(score, [score.parts[0].id]));
    return { score, clip };
  }

  it('pastes the passage into a spare voice, small, silent and labelled', () => {
    const { score, clip } = duet();
    const res = pasteAsCue(score, clip, score.parts[1].id, { bar: 1, tick: 0 });
    if ('error' in res) throw new Error(res.error);
    valid(res.score);
    expect(res.voice).toBe(2);
    const v2 = voiceEvents(res.score.parts[1].measures[1], 2)!;
    expect(v2.map((e) => e.pitches[0]?.step)).toEqual(['C', 'D', 'E', 'F']);
    expect(v2.every((e) => e.cue)).toBe(true);
    expect(v2[0].cueLabel).toBe('Flute');
    expect(v2.slice(1).some((e) => e.cueLabel)).toBe(false);
    // The flute's dynamic and lyric stay with the flute.
    expect(v2[0].dynamic).toBeUndefined();
    expect(v2[0].lyric).toBeUndefined();
    expect(isCueLane(v2)).toBe(true);
    expect(hasCues(res.score)).toBe(true);
    // Voice 1 of the violin is untouched.
    expect(res.score.parts[1].measures[1].events).toEqual(score.parts[1].measures[1].events);
  });

  it('is silent in playback and MIDI', () => {
    const { score, clip } = duet();
    const res = pasteAsCue(score, clip, score.parts[1].id, { bar: 1, tick: 0 });
    if ('error' in res) throw new Error(res.error);
    expect(buildTimeline(res.score).notes).toHaveLength(buildTimeline(score).notes.length);
    const ons = (s: Score) => parseSmf(toMidi(s)).tracks.flat().filter((e) => e.kind === 'on').length;
    expect(ons(res.score)).toBe(ons(score));
    expect(soundingScore(res.score).parts[1].measures[1].voice2?.every((e) => !e.pitches.length)).toBe(true);
  });

  it('marks the rests around a cue in its bars as cue rests', () => {
    const { score, clip } = duet();
    const half = copyRange(score, bar1(score, [score.parts[0].id], 20160));
    const res = pasteAsCue(score, half, score.parts[1].id, { bar: 2, tick: 0 });
    if ('error' in res) throw new Error(res.error);
    const v2 = voiceEvents(res.score.parts[1].measures[2], 2)!;
    expect(v2.filter((e) => e.pitches.length)).toHaveLength(2);
    expect(v2.filter((e) => !e.pitches.length).length).toBeGreaterThan(0);
    expect(v2.every((e) => e.cue)).toBe(true);
    void clip;
  });

  it('needs a spare voice', () => {
    const { score, clip } = duet();
    let busy = score;
    for (const v of [2, 3, 4] as const) busy.parts[1].measures[1][`voice${v}`] = [{ id: `x${v}`, base: 'w', dots: 0, pitches: [p('A')] }];
    expect(spareVoice(busy, 1, 1, 1)).toBeNull();
    const res = pasteAsCue(busy, clip, busy.parts[1].id, { bar: 1, tick: 0 });
    expect('error' in res && res.error).toMatch(/Every voice/);
    busy = score;
  });

  it('writes <cue/> notes and the label to MusicXML and reads them back', () => {
    const { score, clip } = duet();
    const res = pasteAsCue(score, clip, score.parts[1].id, { bar: 1, tick: 0 });
    if ('error' in res) throw new Error(res.error);
    const xml = toMusicXml(res.score);
    expect(xml).toContain('<note><cue/><pitch>');
    expect(xml).toContain('<type size="cue">quarter</type>');
    expect(xml).toMatch(/<direction placement="above" id="cue-label-[^"]+"><direction-type><words[^>]*>Flute<\/words>/);
    const back = fromMusicXml(xml).score;
    valid(back);
    const v2 = voicesOf(back.parts[1].measures[1]).find((v) => v.voice === 2)!.events;
    expect(v2.map((e) => [e.pitches[0]?.step, !!e.cue])).toEqual([
      ['C', true],
      ['D', true],
      ['E', true],
      ['F', true],
    ]);
    expect(v2[0].cueLabel).toBe('Flute');
    // The label is not read as expression text.
    expect(back.parts[1].measures[1].events.some((e) => e.exprText)).toBe(false);
  });
});

// --- 3. Ossia staves --------------------------------------------------------------------------------

describe('ossia staves', () => {
  function tune() {
    return write(newScore({ instruments: ['violin', 'cello'], bars: 4 }), 0, [p('G'), p('A'), p('B'), p('C', 5)], Q).score;
  }

  it('copies a passage into an ossia part over its staff', () => {
    const score = tune();
    const host = score.parts[0];
    const res = addOssia(score, host.id, 0, 1, true)!;
    valid(res.score);
    const ossia = ossiaPartOf(res.score, host.id)!;
    expect(ossia.ossiaOf).toBe(host.id);
    // Ossias come after every real staff, so braces and order stay as they were.
    expect(res.score.parts.indexOf(ossia)).toBe(res.score.parts.length - 1);
    expect(ossiaBars(res.score, host.id)).toEqual([0, 1]);
    expect(ossiaBars(res.score, ossia.id)).toEqual([0, 1]);
    expect(ossia.measures[0].events.map((e) => e.pitches[0]?.step)).toEqual(['G', 'A', 'B', 'C']);
    // Its notes are its own: new ids.
    expect(ossia.measures[0].events[0].id).not.toBe(host.measures[0].events[0].id);
    expect(res.selection).toEqual({ partId: ossia.id, eventId: ossia.measures[0].events[0].id });
    expect(realParts(res.score.parts).map((p) => p.id)).toEqual(score.parts.map((p) => p.id));
  });

  it('starts empty when asked, and adds bars to the same ossia', () => {
    const score = tune();
    const a = addOssia(score, score.parts[0].id, 0, 0, false)!;
    expect(ossiaPartOf(a.score, score.parts[0].id)!.measures[0].events.every((e) => !e.pitches.length)).toBe(true);
    const b = addOssia(a.score, score.parts[0].id, 2, 2, true)!;
    expect(b.score.parts.filter((p) => p.ossiaOf)).toHaveLength(1);
    expect(ossiaBars(b.score, score.parts[0].id)).toEqual([0, 2]);
    // Bars that already have one are left alone.
    expect(addOssia(b.score, score.parts[0].id, 0, 0, true)).toBeNull();
  });

  it('can be typed into like any staff', () => {
    const score = tune();
    const res = addOssia(score, score.parts[0].id, 0, 0, true)!;
    const sel = res.selection;
    const typed = enterNote(res.score, sel, [p('D', 5)], Q)!;
    valid(typed.score);
    const ossia = ossiaPartOf(typed.score, score.parts[0].id)!;
    expect(ossia.measures[0].events[0].pitches[0]).toEqual(p('D', 5));
    // The staff itself still has its G.
    expect(typed.score.parts[0].measures[0].events[0].pitches[0]).toEqual(p('G'));
  });

  it('is silent, and left out of MusicXML and MIDI', () => {
    const score = tune();
    const res = addOssia(score, score.parts[0].id, 0, 1, true)!;
    expect(buildTimeline(res.score).notes).toHaveLength(buildTimeline(score).notes.length);
    const xml = toMusicXml(res.score);
    expect(xml.match(/<score-part /g)).toHaveLength(2);
    expect(xml).not.toContain('ossia');
    expect(parseSmf(toMidi(res.score)).tracks).toHaveLength(parseSmf(toMidi(score)).tracks.length);
  });

  it('is removed bar by bar, and goes when no bars are left or its staff goes', () => {
    const score = tune();
    const res = addOssia(score, score.parts[0].id, 0, 1, true)!;
    const ossiaId = ossiaPartOf(res.score, score.parts[0].id)!.id;
    const one = removeOssia(res.score, score.parts[0].id, 1, 1)!;
    expect(ossiaBars(one, score.parts[0].id)).toEqual([0]);
    valid(one);
    // Removing from the ossia itself works too.
    const none = removeOssia(one, ossiaId, 0, 0)!;
    expect(none.parts.some((p) => p.ossiaOf)).toBe(false);
    expect(removeOssia(none, score.parts[0].id, 0, 3)).toBeNull();
    const orphaned = { ...res.score, parts: res.score.parts.filter((p) => p.id !== score.parts[0].id) };
    expect(dropOrphanOssias(orphaned).parts.map((p) => p.id)).toEqual([score.parts[1].id]);
  });

  it('keeps a whole-score selection off the ossia', async () => {
    const { visiblePartIds } = await import('../src/state/commands');
    const score = tune();
    const res = addOssia(score, score.parts[0].id, 0, 1, true)!;
    expect(visiblePartIds({ score: res.score, view: 'all' })).toEqual(score.parts.map((p) => p.id));
    expect(wholeRange(res.score, visiblePartIds({ score: res.score, view: 'all' })).partIds).toHaveLength(2);
  });
});

// --- 4. Through the editor commands --------------------------------------------------------------

describe('staff commands', () => {
  it('cross-staff, paste as cue and ossia, each one undo step', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    let score = newScore({ instruments: ['flute', 'piano'], bars: 3 });
    score = write(score, 0, [p('C', 5), p('D', 5)], Q).score;
    const rh = write(score, 1, [p('E'), p('F')]);
    score = rh.score;
    store.set({ score, selection: { partId: score.parts[1].id, eventId: rh.ids[0] }, past: [], future: [], range: null, rangeEnds: null, clipboard: null, view: 'all' });

    commands.crossStaff(1);
    expect(evOf(store.get().score, 1, rh.ids[0]).crossStaff).toBe('down');
    expect(store.get().past).toHaveLength(1);
    commands.undo();
    expect(evOf(store.get().score, 1, rh.ids[0]).crossStaff).toBeUndefined();

    // Copy the flute's bar, then paste it as a cue at the piano's bar 2.
    store.set({ range: bar1(store.get().score, [score.parts[0].id]), selection: firstSelection(store.get().score, 0) });
    commands.copySelection();
    store.set({ range: null, rangeEnds: null, selection: firstSelection(store.get().score, 1, 1) });
    commands.pasteAsCue();
    expect(voiceEvents(store.get().score.parts[1].measures[1], 2)?.[0].cueLabel).toBe('Flute');
    expect(store.get().notice?.text).toMatch(/Cues show in parts/);
    commands.toggleCuesInScore();
    expect(store.get().score.cuesInScore).toBe(true);

    store.set({ range: null, selection: firstSelection(store.get().score, 0, 2) });
    commands.addOssia(true);
    const ossia = store.get().score.parts.find((x) => x.ossiaOf === score.parts[0].id);
    expect(ossia?.measures[2].ossia).toBe(true);
    expect(store.get().selection?.partId).toBe(ossia?.id);
    commands.removeOssia();
    expect(store.get().score.parts.some((x) => x.ossiaOf)).toBe(false);
  });
});
