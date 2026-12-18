import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { parseNative } from '../src/io/files';
import { deleteEvent, enterNote, setValue, toggleTuplet, type EditResult } from '../src/model/edit';
import { addFreeText, allFreeTexts, findFreeText, moveFreeText, removeFreeText, updateFreeText } from '../src/model/freetext';
import { copyRange, pasteClip } from '../src/model/range';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { MAX_VERSES, setLyric, setTextMark, textAt, topVerse, verseKind, verseLyric, verseNo } from '../src/model/text';
import { cycleTremoloPair, isTremoloPair, tremoloPairs } from '../src/model/tremolo';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const Q = { base: 'q', dots: 0 } as const;
const H = { base: 'h', dots: 0 } as const;
const p = (step: Pitch['step'], octave = 4): Pitch => ({ step, alter: 0, octave });

/** Notes of one value from the start of bar 1; returns the score and the ids of the notes. */
function melody(steps: Pitch['step'][], value: { base: 'q' | 'h' | '8'; dots: 0 } = Q, score: Score = newScore({ tempo: 60 })): { score: Score; ids: string[] } {
  let sel: Selection = firstSelection(score)!;
  for (const s of steps) {
    const r = enterNote(score, sel, [p(s)], value)!;
    score = r.score;
    sel = r.selection!;
  }
  const notes = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
  return { score, ids: notes.map((e) => e.id) };
}

const at = (score: Score, eventId: string): Selection => ({ partId: score.parts[0].id, eventId });
const ev = (score: Score, eventId: string): NoteEvent => locate(score, at(score, eventId))!.event;
const ok = (r: EditResult | null | string): Score => {
  expect(typeof r).toBe('object');
  expect(r).not.toBeNull();
  const res = r as EditResult;
  expect(validate(res.score)).toEqual([]);
  return res.score;
};

// --- 1. Lyric verses 1 to 5 ---------------------------------------------------------------------

describe('lyrics: up to five verses', () => {
  it('sets, reads and clears verses 1 to 5 on a note', () => {
    const { score, ids } = melody(['C', 'D']);
    let s = ok(setLyric(score, at(score, ids[0]), 'one'));
    for (let n = 2; n <= MAX_VERSES; n++) s = ok(setTextMark(s, at(s, ids[0]), verseKind(n) as never, `v${n}`, n === 4));
    const e = ev(s, ids[0]);
    expect([1, 2, 3, 4, 5].map((n) => verseLyric(e, n)?.text)).toEqual(['one', 'v2', 'v3', 'v4', 'v5']);
    expect(e.lyric4).toEqual({ text: 'v4', hyphen: true });
    expect(topVerse(e)).toBe(5);
    expect(textAt(s, at(s, ids[0]), 'lyric3')).toBe('v3');
    expect(verseNo('lyric5')).toBe(5);
    expect(verseNo('chord')).toBe(0);
    s = ok(setTextMark(s, at(s, ids[0]), 'lyric5', ''));
    expect(ev(s, ids[0]).lyric5).toBeUndefined();
    expect(topVerse(ev(s, ids[0]))).toBe(4);
  });

  it('keeps old files with verse 1 and 2 readable, and verses on rests are refused', () => {
    const { score, ids } = melody(['C']);
    const old = JSON.stringify(score).replace('"pitches":[{"step":"C"', '"lyric":{"text":"la"},"lyric2":{"text":"lo"},"pitches":[{"step":"C"');
    const loaded = parseNative(old);
    expect(ev(loaded, ids[0]).lyric?.text).toBe('la');
    expect(verseLyric(ev(loaded, ids[0]), 2)?.text).toBe('lo');
    const rest = score.parts[0].measures[0].events[1];
    expect(setTextMark(score, at(score, rest.id), 'lyric3', 'x')).toBeNull();
  });

  it('keeps verses when a note is made longer', () => {
    const { score, ids } = melody(['C', 'D']);
    const s = ok(setTextMark(score, at(score, ids[0]), 'lyric3', 'three'));
    const r = ok(setValue(s, at(s, ids[0]), H));
    const first = r.parts[0].measures[0].events[0];
    expect(first.lyric3?.text).toBe('three');
  });

  it('round-trips verses 1 to 5 through MusicXML, with numbers 1 to 5 and syllables', () => {
    const { score, ids } = melody(['C', 'D', 'E', 'F']);
    let s = ok(setLyric(score, at(score, ids[0]), 'Hal', true));
    s = ok(setTextMark(s, at(s, ids[0]), 'lyric2', 'two'));
    s = ok(setLyric(s, at(s, ids[1]), 'lo'));
    s = ok(setTextMark(s, at(s, ids[0]), 'lyric3', 'Glo', true));
    s = ok(setTextMark(s, at(s, ids[1]), 'lyric3', 'ry'));
    s = ok(setTextMark(s, at(s, ids[0]), 'lyric5', 'five'));
    s = ok(setTextMark(s, at(s, ids[2]), 'lyric4', 'four'));
    const xml = toMusicXml(s);
    for (let n = 1; n <= 5; n++) expect(xml).toContain(`<lyric number="${n}">`);
    expect(xml).toContain('<lyric number="3"><syllabic>begin</syllabic><text>Glo</text></lyric>');
    expect(xml).toContain('<lyric number="3"><syllabic>end</syllabic><text>ry</text></lyric>');
    const back = fromMusicXml(xml).score;
    const notes = back.parts[0].measures[0].events;
    expect(notes[0].lyric).toEqual({ text: 'Hal', hyphen: true });
    expect(notes[0].lyric3).toEqual({ text: 'Glo', hyphen: true });
    expect(notes[1].lyric3).toEqual({ text: 'ry' });
    expect(notes[0].lyric5).toEqual({ text: 'five' });
    expect(notes[2].lyric4).toEqual({ text: 'four' });
    // A note with only verse 4 does not get it as verse 1 too.
    expect(notes[2].lyric).toBeUndefined();
  });
});

// --- 2. Free text --------------------------------------------------------------------------------

describe('free text: staff text and system text', () => {
  function withText() {
    const { score, ids } = melody(['C', 'D', 'E', 'F', 'G']);
    const partId = score.parts[0].id;
    const a = addFreeText(score, { measureIdx: 0, tick: 10080, partId, place: 'above', text: '  sul   pont. ' })!;
    const b = addFreeText(a.score, { measureIdx: 1, tick: 0, partId, place: 'below', text: 'solo' })!;
    const c = addFreeText(b.score, { measureIdx: 0, tick: 0, partId, place: 'system', text: 'Slowly, with feeling' })!;
    return { score: c.score, ids, above: a.id, below: b.id, system: c.id, partId };
  }

  it('creates text with the default style for its place, edits, moves and deletes it', () => {
    const { score, above, below, system } = withText();
    expect(validate(score)).toEqual([]);
    expect(findFreeText(score, above)?.text).toMatchObject({ text: 'sul pont.', tick: 10080, place: 'above', style: 'plain' });
    expect(findFreeText(score, below)?.text.style).toBe('italic');
    expect(findFreeText(score, system)?.text).toMatchObject({ place: 'system', style: 'bold' });
    expect(findFreeText(score, system)?.text.partId).toBeUndefined();
    let s = updateFreeText(score, above, { text: 'con sord.', style: 'boxed' })!;
    expect(findFreeText(s, above)?.text).toMatchObject({ text: 'con sord.', style: 'boxed' });
    s = moveFreeText(s, above, { dx: 1.234, dy: -2 })!;
    expect(findFreeText(s, above)?.text.offset).toEqual({ dx: 1.2, dy: -2 });
    s = moveFreeText(s, above, { dx: 0, dy: 0 })!;
    expect(findFreeText(s, above)?.text.offset).toBeUndefined();
    expect(updateFreeText(s, above, { text: 'con sord.' })).toBeNull();
    s = updateFreeText(s, below, { text: '   ' })!;
    expect(findFreeText(s, below)).toBeNull();
    s = removeFreeText(s, above)!;
    expect(allFreeTexts(s).map((f) => f.text.id)).toEqual([system]);
    s = removeFreeText(s, system)!;
    expect(s.bars[0].texts).toBeUndefined();
    expect(addFreeText(s, { measureIdx: 0, tick: 0, place: 'above', text: ' ' })).toBeNull();
  });

  it('round-trips through MusicXML: words, place, style, moment and offset', () => {
    const { score, partId } = withText();
    let s = score;
    const boxed = addFreeText(s, { measureIdx: 1, tick: 20160, partId, place: 'above', style: 'boxed', text: 'A & B', offset: { dx: 1.5, dy: -0.5 } })!;
    s = boxed.score;
    const xml = toMusicXml(s);
    expect(xml).toContain('system="only-top"');
    expect(xml).toContain('enclosure="rectangle"');
    expect(xml).toContain('relative-x="15" relative-y="5"');
    const back = fromMusicXml(xml).score;
    const texts = allFreeTexts(back).map(({ measureIdx, text }) => ({ measureIdx, text: text.text, tick: text.tick, place: text.place, style: text.style, offset: text.offset, onPart: text.partId === back.parts[0].id }));
    expect(texts).toEqual(
      expect.arrayContaining([
        { measureIdx: 0, text: 'Slowly, with feeling', tick: 0, place: 'system', style: 'bold', offset: undefined, onPart: false },
        { measureIdx: 0, text: 'sul pont.', tick: 10080, place: 'above', style: 'plain', offset: undefined, onPart: true },
        { measureIdx: 1, text: 'solo', tick: 0, place: 'below', style: 'italic', offset: undefined, onPart: true },
        { measureIdx: 1, text: 'A & B', tick: 20160, place: 'above', style: 'boxed', offset: { dx: 1.5, dy: -0.5 }, onPart: true },
      ]),
    );
    expect(texts).toHaveLength(4);
    // Free text is not read back as expression or tempo text on the notes.
    expect(back.parts[0].measures.flatMap((m) => m.events).some((e) => e.exprText || e.tempoText)).toBe(false);
  });

  it('puts staff text on its own staff of a piano, and system text once', () => {
    const score = newScore({ instruments: ['violin', 'piano'], bars: 2 });
    const lh = score.parts[2].id;
    let s = addFreeText(score, { measureIdx: 0, tick: 0, partId: lh, place: 'below', text: 'una corda' })!.score;
    s = addFreeText(s, { measureIdx: 0, tick: 0, place: 'system', text: 'Freely' })!.score;
    const back = fromMusicXml(toMusicXml(s)).score;
    const texts = allFreeTexts(back);
    expect(texts.filter((t) => t.text.place === 'system')).toHaveLength(1);
    expect(texts.find((t) => t.text.text === 'una corda')?.text.partId).toBe(back.parts[2].id);
  });

  it('creates, edits, moves and deletes through the editor commands, each one undo step', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const { score, ids } = melody(['C', 'D', 'E']);
    store.set({ score, selection: at(score, ids[1]), past: [], future: [], freeText: null, freeEntry: null, textEntry: null });
    commands.startFreeText('above');
    expect(store.get().freeEntry).toMatchObject({ id: null, measureIdx: 0, tick: 10080, place: 'above', style: 'plain' });
    commands.setFreeDraft('pizz. sempre');
    commands.setFreeEntryPlace('below');
    expect(store.get().freeEntry?.style).toBe('italic');
    commands.setFreeEntryStyle('boxed');
    commands.commitFreeText();
    const id = store.get().freeText as string;
    expect(findFreeText(store.get().score, id)?.text).toMatchObject({ text: 'pizz. sempre', place: 'below', style: 'boxed', tick: 10080 });
    expect(store.get().past).toHaveLength(1);

    commands.editFreeText(id);
    commands.setFreeDraft('arco');
    commands.commitFreeText();
    expect(findFreeText(store.get().score, id)?.text.text).toBe('arco');

    commands.dragFreeText(id, { dx: 2, dy: 1 });
    expect(findFreeText(store.get().score, id)?.text.offset).toEqual({ dx: 2, dy: 1 });
    commands.move(1);
    commands.nudge(1);
    expect(findFreeText(store.get().score, id)?.text.offset).toEqual({ dx: 2.5, dy: 0.5 });
    expect(store.get().past).toHaveLength(4);

    commands.deleteSelected();
    expect(findFreeText(store.get().score, id)).toBeNull();
    // The note under the cursor was not touched.
    expect(ev(store.get().score, ids[1]).pitches).toHaveLength(1);
    commands.undo();
    expect(findFreeText(store.get().score, id)?.text.offset).toEqual({ dx: 2.5, dy: 0.5 });
    commands.undo();
    commands.undo();
    commands.undo();
    expect(findFreeText(store.get().score, id)?.text.text).toBe('pizz. sempre');
    commands.undo();
    expect(findFreeText(store.get().score, id)).toBeNull();
    commands.redo();
    expect(findFreeText(store.get().score, id)?.text.text).toBe('pizz. sempre');
    // Escape closes the box without saving.
    commands.startFreeText('system');
    commands.setFreeDraft('nothing');
    commands.cancelFreeText();
    expect(allFreeTexts(store.get().score)).toHaveLength(1);
  });

  it('switches lyric verses 1 to 5 in the box, keeping what was typed', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const { score, ids } = melody(['C', 'D']);
    store.set({ score, selection: at(score, ids[0]), past: [], future: [], textEntry: null, freeEntry: null });
    commands.startText('lyric');
    commands.setTextDraft('one');
    commands.switchVerse(3);
    expect(store.get().textEntry?.kind).toBe('lyric3');
    commands.setTextDraft('three');
    commands.switchVerse();
    expect(store.get().textEntry?.kind).toBe('lyric4');
    commands.switchVerse(5);
    commands.setTextDraft('five');
    commands.switchVerse();
    expect(store.get().textEntry?.kind).toBe('lyric');
    commands.commitText(0);
    const e = ev(store.get().score, ids[0]);
    expect([e.lyric?.text, e.lyric3?.text, e.lyric5?.text]).toEqual(['one', 'three', 'five']);
  });
});

// --- 3. Two-note tremolos ------------------------------------------------------------------------

describe('two-note tremolos', () => {
  it('pairs two notes: written values double, the bar stays full, beams cycle 1 to 3, then off', () => {
    const { score, ids } = melody(['C', 'E', 'G', 'C'], Q);
    let r = cycleTremoloPair(score, at(score, ids[0]));
    let s = ok(r);
    const [a, b] = s.parts[0].measures[0].events;
    expect([a.base, b.base]).toEqual(['h', 'h']);
    expect(isTremoloPair(a)).toBe(true);
    expect(a.tuplet?.id).toBe(b.tuplet?.id);
    expect(a.tremolo2).toBe(1);
    expect(tremoloPairs(s)).toHaveLength(1);
    // Pressing on either note of the pair changes the beams.
    s = ok(cycleTremoloPair(s, at(s, ids[1])));
    s = ok(cycleTremoloPair(s, at(s, ids[0])));
    expect(s.parts[0].measures[0].events[0].tremolo2).toBe(3);
    r = cycleTremoloPair(s, at(s, ids[0]));
    s = ok(r);
    expect((r as { beams: number }).beams).toBe(0);
    const back = s.parts[0].measures[0].events;
    expect(back.slice(0, 2).map((e) => [e.base, e.tuplet, e.tremolo2])).toEqual([
      ['q', undefined, undefined],
      ['q', undefined, undefined],
    ]);
  });

  it('refuses notes that cannot pair, saying why', () => {
    const { score, ids } = melody(['C', 'E'], Q);
    expect(typeof cycleTremoloPair(score, at(score, ids[1]))).toBe('string');
    const mixed = ok(setValue(score, at(score, ids[1]), H));
    expect(cycleTremoloPair(mixed, at(mixed, ids[0]))).toMatch(/same value/);
  });

  it('a half-note pair in a whole bar; deleting a note undoes the pair; the tuplet key undoes it too', () => {
    const { score, ids } = melody(['C', 'E'], H);
    const s = ok(cycleTremoloPair(score, at(score, ids[0])));
    expect(s.parts[0].measures[0].events.map((e) => e.base)).toEqual(['w', 'w']);
    const del = ok(deleteEvent(s, at(s, ids[1])));
    expect(del.parts[0].measures[0].events.map((e) => [e.base, e.pitches.length, !!e.tuplet])).toEqual([
      ['h', 1, false],
      ['h', 0, false],
    ]);
    const untup = ok(toggleTuplet(s, at(s, ids[0]), Q, 3));
    expect(untup.parts[0].measures[0].events.map((e) => [e.base, e.pitches.length])).toEqual([
      ['h', 1],
      ['h', 1],
    ]);
  });

  it('a new pitch at a note of the pair keeps the pair; a different value undoes it', () => {
    const { score, ids } = melody(['C', 'E', 'G', 'C'], Q);
    const s = ok(cycleTremoloPair(score, at(score, ids[0])));
    const swapped = ok(enterNote(s, at(s, ids[1]), [p('F')], H));
    expect(tremoloPairs(swapped).map(([x, y]) => [x.pitches[0].step, y.pitches[0].step])).toEqual([['C', 'F']]);
    const longer = ok(setValue(s, at(s, ids[0]), { base: 'w', dots: 0 }));
    expect(tremoloPairs(longer)).toHaveLength(0);
  });

  it('copies and pastes with the pair intact', () => {
    const { score, ids } = melody(['C', 'E', 'G', 'C'], Q);
    const s = ok(cycleTremoloPair(score, at(score, ids[0])));
    const clip = copyRange(s, { fromBar: 0, fromTick: 0, toBar: 0, toTick: 40320, partIds: [s.parts[0].id] });
    const pasted = pasteClip(s, clip, [s.parts[0].id], { bar: 1, tick: 0 })!;
    expect(validate(pasted.score)).toEqual([]);
    expect(tremoloPairs(pasted.score)).toHaveLength(2);
  });

  it('plays the two pitches in alternation over the time of one note', () => {
    const { score, ids } = melody(['C', 'E', 'G'], Q);
    let s = ok(cycleTremoloPair(score, at(score, ids[0])));
    s = ok(cycleTremoloPair(s, at(s, ids[0]))); // two beams: 16ths
    const notes = buildTimeline(s).notes.filter((n) => n.time < 1.99);
    // At 60 bpm the pair lasts two beats: eight 16ths, C E C E ...
    expect(notes.map((n) => n.midi)).toEqual([60, 64, 60, 64, 60, 64, 60, 64]);
    expect(notes[1].time).toBeCloseTo(0.25, 5);
    // The note after the pair still starts on beat 3.
    expect(buildTimeline(s).notes.find((n) => n.midi === 67)?.time).toBeCloseTo(2, 5);
  });

  it('round-trips through MusicXML: tremolo start and stop, 2:1 time modification, written values', () => {
    const { score, ids } = melody(['C', 'E', 'G', 'C'], Q);
    let s = ok(cycleTremoloPair(score, at(score, ids[2])));
    s = ok(cycleTremoloPair(s, at(s, ids[2])));
    s = ok(cycleTremoloPair(s, at(s, ids[2])));
    const xml = toMusicXml(s);
    expect(xml).toContain('<tremolo type="start">3</tremolo>');
    expect(xml).toContain('<tremolo type="stop">3</tremolo>');
    expect(xml).toContain('<time-modification><actual-notes>2</actual-notes><normal-notes>1</normal-notes></time-modification>');
    expect(xml).not.toContain('<tuplet type="start"');
    const back = fromMusicXml(xml);
    expect(back.warnings).toEqual([]);
    expect(validate(back.score)).toEqual([]);
    const evs = back.score.parts[0].measures[0].events;
    expect(evs.map((e) => [e.base, e.pitches[0]?.step, e.tremolo2])).toEqual([
      ['q', 'C', undefined],
      ['q', 'E', undefined],
      ['h', 'G', 3],
      ['h', 'C', undefined],
    ]);
    expect(tremoloPairs(back.score)).toHaveLength(1);
  });
});
