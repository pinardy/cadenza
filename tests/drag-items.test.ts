import { beforeAll, describe, expect, it } from 'vitest';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { parseNative } from '../src/io/files';
import { enterNote, setValue, toggleChordPitch, transpose } from '../src/model/edit';
import { findOwner, itemKey, moveItem, offsetOf, parseItemKey, pruneOffsets, removeItem, resetItem, resetOffsets, setOffset } from '../src/model/offsets';
import { copyRange, pasteClip } from '../src/model/range';
import { clone, firstSelection, locate, newScore, validate } from '../src/model/score';
import { engrave } from '../src/render/engrave';
import { pdfPageSvgs } from '../src/render/exportGraphics';
import { COMMANDS } from '../src/ui/keymap';
import { guideText } from '../src/ui/guide';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const Q = { base: 'q', dots: 0 } as const;
const p = (step: Pitch['step'], octave = 4): Pitch => ({ step, alter: 0, octave });

/** Quarter notes from the start of bar 1; returns the score and the ids of the notes. */
function melody(steps: Pitch['step'][], score: Score = newScore({ tempo: 60 })): { score: Score; ids: string[] } {
  let sel: Selection = firstSelection(score)!;
  for (const s of steps) {
    const r = enterNote(score, sel, [p(s)], Q)!;
    score = r.score;
    sel = r.selection!;
  }
  const notes = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
  return { score, ids: notes.map((e) => e.id) };
}

const at = (score: Score, eventId: string): Selection => ({ partId: score.parts[0].id, eventId });
const ev = (score: Score, eventId: string): NoteEvent => locate(score, at(score, eventId))!.event;
/** A copy of the score with marks put straight on a note. */
function mark(score: Score, id: string, marks: Partial<NoteEvent>): Score {
  const s = clone(score);
  Object.assign(ev(s, id), marks);
  return s;
}

// jsdom has no canvas: VexFlow then measures text as best it can. Keep its warning out of the output.
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
});

// --- 1. The model -------------------------------------------------------------------------------

describe('drag items: offsets in the model', () => {
  it('stores offsets on the note in staff spaces, rounded to a twentieth, and clears them at zero', () => {
    const { score, ids } = melody(['C', 'D']);
    let s = mark(score, ids[0], { dynamic: 'f' });
    s = setOffset(s, 'dynamic', ids[0], { dx: 1.234, dy: -0.56 })!;
    expect(ev(s, ids[0]).offsets).toEqual({ dynamic: { dx: 1.25, dy: -0.55 } });
    s = moveItem(s, 'dynamic', ids[0], { dx: -1.25, dy: 0.55 })!;
    expect(ev(s, ids[0]).offsets).toBeUndefined();
    expect(validate(s)).toEqual([]);
    // Nothing to change: null.
    expect(setOffset(s, 'dynamic', ids[0], null)).toBeNull();
    expect(setOffset(s, 'dynamic', 'nobody', { dx: 1, dy: 1 })).toBeNull();
  });

  it('keeps lyrics, figured bass, Roman numerals, tuplets and lines to up and down', () => {
    const { score, ids } = melody(['C']);
    let s = mark(score, ids[0], { lyric: { text: 'la' }, roman: 'V', octave: '8va', octaveEnd: true });
    s = moveItem(s, 'lyric', ids[0], { dx: 3, dy: 1 })!;
    s = moveItem(s, 'roman', ids[0], { dx: 3, dy: -1 })!;
    s = moveItem(s, 'octave', ids[0], { dx: 3, dy: -2 })!;
    expect(ev(s, ids[0]).offsets).toEqual({ lyric: { dx: 0, dy: 1 }, roman: { dx: 0, dy: -1 }, octave: { dx: 0, dy: -2 } });
  });

  it('keeps a rehearsal mark offset on its bar, and item keys name group and owner', () => {
    const score = newScore();
    score.bars[2].rehearsal = '';
    const s = setOffset(score, 'rehearsal', 'm2', { dx: -1, dy: -2 })!;
    expect(s.bars[2].offsets).toEqual({ rehearsal: { dx: -1, dy: -2 } });
    expect(findOwner(s, 'm2')?.measureIdx).toBe(2);
    expect(parseItemKey(itemKey('rehearsal', 'm2'))).toEqual({ group: 'rehearsal', owner: 'm2' });
    expect(parseItemKey('nonsense:abc')).toBeNull();
    expect(offsetOf(s, 'rehearsal', 'm2')).toEqual({ dx: -1, dy: -2 });
  });

  it('resets a whole item (a slur: both ends and its arch), the marks of notes, and removes a mark', () => {
    const { score, ids } = melody(['C', 'D', 'E']);
    let s = mark(score, ids[0], { slurStart: true, dynamic: 'p', exprText: 'dolce' });
    s = mark(s, ids[2], { slurEnd: true });
    s = setOffset(s, 'slurStart', ids[0], { dx: 0.5, dy: 0 })!;
    s = setOffset(s, 'slurEnd', ids[0], { dx: 0, dy: 1 })!;
    s = setOffset(s, 'slurCurve', ids[0], { dx: 0, dy: -1 })!;
    s = setOffset(s, 'dynamic', ids[0], { dx: 1, dy: 1 })!;
    s = setOffset(s, 'expr', ids[0], { dx: 2, dy: 0 })!;
    const reset = resetItem(s, 'slur', ids[0])!;
    expect(ev(reset, ids[0]).offsets).toEqual({ dynamic: { dx: 1, dy: 1 }, expr: { dx: 2, dy: 0 } });
    expect(resetItem(reset, 'slur', ids[0])).toBeNull();
    expect(ev(resetOffsets(s, new Set([ids[0]]))!, ids[0]).offsets).toBeUndefined();
    const removed = removeItem(s, 'dynamic', ids[0])!;
    expect(ev(removed, ids[0]).dynamic).toBeUndefined();
    expect(ev(removed, ids[0]).offsets?.dynamic).toBeUndefined();
    expect(ev(removed, ids[0]).offsets?.expr).toEqual({ dx: 2, dy: 0 });
  });

  it('drops an offset whose mark has gone, so a mark added later starts in its own place', () => {
    const { score, ids } = melody(['C']);
    let s = mark(score, ids[0], { dynamic: 'f', chordSymbol: 'C' });
    s = setOffset(s, 'dynamic', ids[0], { dx: 1, dy: 1 })!;
    s = setOffset(s, 'chord', ids[0], { dx: 0, dy: -1 })!;
    expect(pruneOffsets(s)).toBe(s);
    delete ev(s, ids[0]).dynamic;
    const pruned = pruneOffsets(s);
    expect(ev(pruned, ids[0]).offsets).toEqual({ chord: { dx: 0, dy: -1 } });
  });

  it('loads old files unchanged, and offsets survive a save and load', () => {
    const { score, ids } = melody(['C', 'D']);
    const old = parseNative(JSON.stringify(score));
    expect(old.parts[0].measures[0].events.every((e) => e.offsets === undefined)).toBe(true);
    let s = mark(score, ids[0], { dynamic: 'mf' });
    s = setOffset(s, 'dynamic', ids[0], { dx: 0.5, dy: 2 })!;
    const back = parseNative(JSON.stringify(s));
    expect(ev(back, ids[0]).offsets).toEqual({ dynamic: { dx: 0.5, dy: 2 } });
    expect(back.version).toBe(1);
  });
});

// --- 2. Note edits keep the offsets of marks that stay ------------------------------------------

describe('drag items: note edits', () => {
  it('a note made longer, moved up or turned into a chord keeps its marks where they were dragged', () => {
    const { score, ids } = melody(['C', 'D', 'E', 'F']);
    let s = mark(score, ids[0], { dynamic: 'f', lyric: { text: 'Ah' }, fingering: '3' });
    s = setOffset(s, 'dynamic', ids[0], { dx: 1, dy: 0.5 })!;
    s = setOffset(s, 'lyric', ids[0], { dx: 0, dy: 1 })!;
    s = setOffset(s, 'fingering', ids[0], { dx: -0.5, dy: -1 })!;
    const want = { dynamic: { dx: 1, dy: 0.5 }, lyric: { dx: 0, dy: 1 }, fingering: { dx: -0.5, dy: -1 } };
    const longer = setValue(s, at(s, ids[0]), { base: 'h', dots: 0 })!;
    expect(validate(longer.score)).toEqual([]);
    expect(locate(longer.score, longer.selection)!.event.offsets).toEqual(want);
    const up = transpose(s, at(s, ids[0]), 1)!;
    expect(ev(up.score, ids[0]).offsets).toEqual(want);
    const chord = toggleChordPitch(s, at(s, ids[0]), p('E'), Q)!;
    expect(locate(chord.score, chord.selection)!.event.offsets).toEqual(want);
  });

  it('a chord symbol on a rest keeps its offset when a note is written over the rest', () => {
    const score = newScore();
    const rest = score.parts[0].measures[0].events[0];
    rest.chordSymbol = 'Am7';
    rest.offsets = { chord: { dx: 0.5, dy: -1 } };
    const r = enterNote(score, firstSelection(score)!, [p('A')], Q)!;
    const note = score.parts[0].measures[0].events[0].id;
    const written = r.score.parts[0].measures[0].events[0];
    expect(written.id === note || written.pitches.length > 0).toBe(true);
    expect(written.chordSymbol).toBe('Am7');
    expect(written.offsets).toEqual({ chord: { dx: 0.5, dy: -1 } });
  });

  it('copy and paste carry the offsets with the marks', () => {
    const { score, ids } = melody(['C', 'D']);
    let s = mark(score, ids[0], { dynamic: 'p' });
    s = setOffset(s, 'dynamic', ids[0], { dx: 0, dy: 1.5 })!;
    const partId = s.parts[0].id;
    const clip = copyRange(s, { partIds: [partId], fromBar: 0, fromTick: 0, toBar: 0, toTick: 10080 * 2 });
    const pasted = pasteClip(s, clip, [partId], { bar: 1, tick: 0 })!;
    const first = pasted.score.parts[0].measures[1].events[0];
    expect(first.dynamic).toBe('p');
    expect(first.offsets).toEqual({ dynamic: { dx: 0, dy: 1.5 } });
  });
});

// --- 3. Commands: drag, nudge, reset, delete; one undo step each ---------------------------------

describe('drag items: editor commands', () => {
  it('drags a mark as one undo step, nudges with the arrow keys and resets with Ctrl+Shift+P', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const { score, ids } = melody(['C', 'D', 'E']);
    const s = mark(mark(score, ids[0], { hairpinStart: 'cresc', dynamic: 'p' }), ids[2], { hairpinEnd: true });
    store.set({ score: s, selection: at(s, ids[1]), past: [], future: [], item: null, freeText: null, range: null, rangeEnds: null });
    const key = itemKey('hairpin', ids[0]);
    commands.selectItem(key);
    expect(store.get().item).toBe(key);
    commands.dragItem(key, 'hairpinEnd', { dx: 1.01, dy: 0.5 });
    expect(ev(store.get().score, ids[0]).offsets).toEqual({ hairpinEnd: { dx: 1, dy: 0.5 } });
    expect(store.get().past).toHaveLength(1);
    // A kind that is not part of the item is ignored.
    commands.dragItem(key, 'dynamic', { dx: 1, dy: 1 });
    expect(store.get().past).toHaveLength(1);
    // Arrow keys move the whole hairpin; presses in a row share an undo step.
    commands.nudge(1);
    commands.nudge(1);
    commands.move(1);
    commands.moveBar(-1);
    expect(ev(store.get().score, ids[0]).offsets?.hairpin).toEqual({ dx: -1.75, dy: -0.5 });
    expect(store.get().past).toHaveLength(2);
    commands.nudge(-7);
    expect(ev(store.get().score, ids[0]).offsets?.hairpin).toEqual({ dx: -1.75, dy: 1.5 });
    // The cursor did not move, and the note was not transposed.
    expect(store.get().selection?.eventId).toBe(ids[1]);
    expect(ev(store.get().score, ids[1]).pitches[0].step).toBe('D');
    commands.resetPosition();
    expect(ev(store.get().score, ids[0]).offsets).toBeUndefined();
    commands.undo();
    expect(ev(store.get().score, ids[0]).offsets?.hairpinEnd).toEqual({ dx: 1, dy: 0.5 });
    // Esc lets go of the mark first, keeping the note selected.
    commands.select(null);
    expect(store.get().item).toBeNull();
    expect(store.get().selection?.eventId).toBe(ids[1]);
  });

  it('resets every mark of the selected note, and Delete removes a selected mark only', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const { score, ids } = melody(['C', 'D']);
    let s = mark(score, ids[0], { dynamic: 'f', chordSymbol: 'C', lyric: { text: 'so' } });
    s = setOffset(setOffset(s, 'dynamic', ids[0], { dx: 1, dy: 0 })!, 'lyric', ids[0], { dx: 0, dy: 2 })!;
    store.set({ score: s, selection: at(s, ids[0]), past: [], future: [], item: null, freeText: null, range: null, rangeEnds: null });
    commands.resetPosition();
    expect(ev(store.get().score, ids[0]).offsets).toBeUndefined();
    commands.selectItem(itemKey('chord', ids[0]));
    commands.deleteSelected();
    expect(ev(store.get().score, ids[0]).chordSymbol).toBeUndefined();
    expect(ev(store.get().score, ids[0]).pitches).toHaveLength(1);
    expect(store.get().item).toBeNull();
    // Deleting a selected hairpin takes its end away too.
    const t = mark(mark(store.get().score, ids[0], { hairpinStart: 'dim' }), ids[1], { hairpinEnd: true });
    store.set({ score: t, item: itemKey('hairpin', ids[0]) });
    commands.deleteSelected();
    expect(ev(store.get().score, ids[0]).hairpinStart).toBeUndefined();
    expect(ev(store.get().score, ids[1]).hairpinEnd).toBeUndefined();
  });

  it('binds Reset position to Ctrl+Shift+P and says what is selected in the guide line', () => {
    const cmd = COMMANDS.find((c) => c.id === 'resetPosition');
    expect(cmd?.keys).toEqual([{ key: 'p', ctrl: true, shift: true }]);
    const { score, ids } = melody(['C']);
    const s = mark(score, ids[0], { slurStart: true });
    const g = { score: s, selection: at(s, ids[0]), value: Q, pencil: false, playing: false, showPiano: false, tab: 'notes' as const, touch: false };
    expect(guideText({ ...g, item: itemKey('slur', ids[0]) })).toMatch(/^Slur, bar 1 selected\. Drag it \(its arch, or either end\)/);
    expect(guideText({ ...g, touch: true, item: itemKey('dynamic', ids[0]) })).toMatch(/Hold, then drag/);
    // A mark that has gone: the usual guide.
    expect(guideText({ ...g, item: itemKey('dynamic', 'gone') })).not.toMatch(/Dynamic/);
  });
});

// --- 4. Drawing: offsets applied after automatic placement --------------------------------------

describe('drag items: drawing', () => {
  function draw(score: Score): HTMLElement {
    const host = document.createElement('div');
    document.body.appendChild(host);
    engrave(host, score, { width: 900, zoom: 1, visible: score.parts.map((x) => x.id) });
    return host;
  }
  const group = (host: HTMLElement, key: string) => host.querySelector(`g.vf-cz-item[data-item="${key}"]`);

  it('draws each mark in its item group, moved by its offset', () => {
    const { score, ids } = melody(['C', 'D', 'E', 'F']);
    let s = mark(score, ids[0], {
      dynamic: 'f',
      exprText: 'dolce',
      tempoText: 'Allegro',
      chordSymbol: 'C',
      lyric: { text: 'la' },
      fingering: '2',
      stringNo: 3,
      pedal: 'down',
      roman: 'I',
      figuredBass: '6',
      pizz: 'pizz',
    });
    s.bars[0].rehearsal = 'A';
    s = setOffset(s, 'dynamic', ids[0], { dx: 1, dy: -0.5 })!;
    s = setOffset(s, 'lyric', ids[0], { dx: 0, dy: 1 })!;
    s = setOffset(s, 'rehearsal', 'm0', { dx: -2, dy: 0 })!;
    const host = draw(s);
    expect(group(host, `dynamic:${ids[0]}`)?.getAttribute('transform')).toBe('translate(10 -5)');
    expect(group(host, `lyric:${ids[0]}`)?.getAttribute('transform')).toBe('translate(0 10)');
    expect(group(host, 'rehearsal:m0')?.getAttribute('transform')).toBe('translate(-20 0)');
    for (const k of ['expr', 'tempo', 'chord', 'fingering', 'string', 'pedal', 'roman', 'figured', 'pizz']) {
      const g = group(host, `${k}:${ids[0]}`);
      expect(g, k).not.toBeNull();
      expect(g?.hasAttribute('transform'), k).toBe(false);
    }
  });

  it('draws hairpin and slur ends where they were dragged, with a handle at each', () => {
    const { score, ids } = melody(['C', 'D', 'E', 'F']);
    let s = mark(mark(score, ids[0], { hairpinStart: 'dim', slurStart: true }), ids[3], { hairpinEnd: true, slurEnd: true });
    const plain = draw(s);
    const handle = (host: HTMLElement, key: string, kind: string) => {
      const r = host.querySelector(`rect.cz-handle[data-item="${key}"][data-kind="${kind}"]`);
      return r ? { x: Number(r.getAttribute('x')), y: Number(r.getAttribute('y')) } : null;
    };
    const hp = itemKey('hairpin', ids[0]);
    const sl = itemKey('slur', ids[0]);
    const before = { hs: handle(plain, hp, 'hairpinStart')!, he: handle(plain, hp, 'hairpinEnd')!, ss: handle(plain, sl, 'slurStart')!, sc: handle(plain, sl, 'slurCurve')! };
    expect(Object.values(before).every(Boolean)).toBe(true);
    s = setOffset(s, 'hairpinStart', ids[0], { dx: -1, dy: 0 })!;
    s = setOffset(s, 'hairpinEnd', ids[0], { dx: 0, dy: 1 })!;
    s = setOffset(s, 'slurStart', ids[0], { dx: 0.5, dy: -0.5 })!;
    s = setOffset(s, 'slurCurve', ids[0], { dx: 0, dy: -1.5 })!;
    s = setOffset(s, 'hairpin', ids[0], { dx: 0, dy: 2 })!;
    const moved = draw(s);
    expect(handle(moved, hp, 'hairpinStart')!.x).toBeCloseTo(before.hs.x - 10, 1);
    expect(handle(moved, hp, 'hairpinEnd')!.y).toBeCloseTo(before.he.y + 10, 1);
    expect(group(moved, hp)?.getAttribute('transform')).toBe('translate(0 20)');
    expect(handle(moved, sl, 'slurStart')!.x).toBeCloseTo(before.ss.x + 5, 1);
    expect(handle(moved, sl, 'slurStart')!.y).toBeCloseTo(before.ss.y - 5, 1);
    // The middle of the arch follows the drag (by 0.75 x 4/3 of the control points' move).
    expect(handle(moved, sl, 'slurCurve')!.y).toBeLessThan(before.sc.y - 10);
  });

  it('moves tuplet brackets, octave lines and trill lines up and down', () => {
    const { score, ids } = melody(['C', 'D', 'E', 'F']);
    let s = mark(score, ids[0], { octave: '8va', trillStart: true, trillEnd: true });
    s = mark(s, ids[1], { octaveEnd: true });
    s = setOffset(s, 'octave', ids[0], { dx: 0, dy: -1 })!;
    s = setOffset(s, 'trill', ids[0], { dx: 0, dy: -0.5 })!;
    const host = draw(s);
    expect(group(host, `octave:${ids[0]}`)?.getAttribute('transform')).toBe('translate(0 -10)');
    // The trill's tr and its wavy line move together.
    expect(host.querySelectorAll(`g.vf-cz-item[data-item="trill:${ids[0]}"][transform="translate(0 -5)"]`).length).toBeGreaterThanOrEqual(1);
  });
});

describe('drag items: export', () => {
  it('keeps the offset in exported pages but no handles or item markers', () => {
    const { score, ids } = melody(['C', 'D', 'E']);
    let s = mark(mark(score, ids[0], { dynamic: 'f', hairpinStart: 'cresc', slurStart: true }), ids[2], { hairpinEnd: true, slurEnd: true });
    s = setOffset(s, 'dynamic', ids[0], { dx: 1, dy: 2 })!;
    const pages = pdfPageSvgs(s, { visible: s.parts.map((x) => x.id), page: { size: 'a4', staff: 'medium' } as never });
    const all = pages.join('');
    expect(all).toContain('translate(10 20)');
    expect(all).not.toContain('cz-handle');
    expect(all).not.toContain('data-item');
  });
});

// --- 5. MusicXML -----------------------------------------------------------------------------------

describe('drag items: MusicXML', () => {
  it('writes offsets as relative-x and relative-y in tenths and reads directions back', () => {
    const { score, ids } = melody(['C', 'D', 'E']);
    let s = mark(score, ids[0], { dynamic: 'ff', exprText: 'dolce', tempoText: 'Presto', lyric: { text: 'Ah' }, chordSymbol: 'G7', hairpinStart: 'cresc', pedal: 'down' });
    s = mark(s, ids[2], { hairpinEnd: true });
    s.bars[0].rehearsal = 'A';
    s = setOffset(s, 'dynamic', ids[0], { dx: 1, dy: 0.5 })!;
    s = setOffset(s, 'expr', ids[0], { dx: -0.5, dy: 1 })!;
    s = setOffset(s, 'tempo', ids[0], { dx: 2, dy: 0 })!;
    s = setOffset(s, 'lyric', ids[0], { dx: 0, dy: 1.2 })!;
    s = setOffset(s, 'chord', ids[0], { dx: 0, dy: -1 })!;
    s = setOffset(s, 'hairpin', ids[0], { dx: 0, dy: 1 })!;
    s = setOffset(s, 'pedal', ids[0], { dx: 0.5, dy: 0 })!;
    s = setOffset(s, 'rehearsal', 'm0', { dx: -1, dy: -1 })!;
    const xml = toMusicXml(s);
    expect(xml).toContain('<dynamics relative-x="10" relative-y="-5"><ff/></dynamics>');
    expect(xml).toContain('<words font-style="italic" relative-x="-5" relative-y="-10">dolce</words>');
    expect(xml).toContain('<words font-weight="bold" relative-x="20">Presto</words>');
    expect(xml).toContain('<lyric number="1" relative-y="-12">');
    expect(xml).toContain('<harmony relative-y="10">');
    expect(xml).toMatch(/<wedge type="crescendo" number="\d+" relative-y="-10"\/>/);
    expect(xml).toContain('<rehearsal enclosure="square" relative-x="-10" relative-y="10">A</rehearsal>');
    const back = fromMusicXml(xml).score;
    const first = back.parts[0].measures[0].events.find((e) => e.pitches.length)!;
    expect(first.offsets).toMatchObject({
      dynamic: { dx: 1, dy: 0.5 },
      expr: { dx: -0.5, dy: 1 },
      tempo: { dx: 2, dy: 0 },
      lyric: { dx: 0, dy: 1.2 },
      hairpin: { dx: 0, dy: 1 },
      pedal: { dx: 0.5, dy: 0 },
    });
    expect(back.bars[0].offsets).toEqual({ rehearsal: { dx: -1, dy: -1 } });
    // A file without offsets reads as before.
    const plain = fromMusicXml(toMusicXml(score)).score;
    expect(plain.parts[0].measures[0].events.some((e) => e.offsets)).toBe(false);
  });
});
