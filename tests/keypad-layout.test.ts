import { describe, expect, it } from 'vitest';
import * as Commands from '../src/state/commands';
import { COMMANDS } from '../src/ui/keymap';
import { KEYPAD, allKeys, categoriesFor, keyCells, resolve, type KeyCtx, type KeyDef } from '../src/ui/keypadLayout';
import { newScore } from '../src/model/score';
import type { DurationBase, VoiceNo } from '../src/model/types';

const ctx = (voice: VoiceNo, base: DurationBase = 'q') => ({ voice, shown: { base, dots: 0 } }) as KeyCtx;
const cells = (keys: KeyDef[], layout: 'phone' | 'desk' = 'phone') => keys.reduce((n, k) => n + keyCells(k, layout), 0);

/** Rows the groups take when they flow over `cols` columns, one row of keys per group. */
function rows(spans: number[], cols: number): number {
  let n = 0;
  let used = cols;
  for (const s of spans) {
    if (used + s > cols) {
      n++;
      used = 0;
    }
    used += s;
  }
  return n;
}

describe('keypad layout', () => {
  it('has categories, each with groups of keys', () => {
    expect(KEYPAD.length).toBeGreaterThanOrEqual(4);
    expect(new Set(KEYPAD.map((c) => c.id)).size).toBe(KEYPAD.length);
    for (const c of KEYPAD) {
      expect(c.name.length).toBeLessThanOrEqual(8);
      expect(c.groups.length).toBeGreaterThan(0);
      for (const g of c.groups) expect(g.keys.length).toBeGreaterThan(0);
    }
  });

  it('gives every key its own id', () => {
    const ids = allKeys().map(({ key }) => key.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('runs commands that exist', () => {
    for (const { key } of allKeys()) {
      expect(typeof (Commands as Record<string, unknown>)[key.cmd], key.id).toBe('function');
    }
  });

  it('shows hints for shortcuts that exist in the keymap', () => {
    const known = new Set(COMMANDS.map((c) => c.id));
    for (const { key } of allKeys()) {
      if (key.hint === undefined) continue;
      for (const v of [1, 2, 3, 4] as VoiceNo[]) expect(known.has(resolve(key.hint, ctx(v))), `${key.id}: ${resolve(key.hint, ctx(v))}`).toBe(true);
    }
  });

  it('gives the 64th note on the 32nd key pressed again, so the value row stays eight cells', () => {
    const key = allKeys().find(({ key }) => key.id === 'value.32')!.key;
    const at = (base: DurationBase) => ({ args: resolve(key.args, ctx(1, base)), hint: resolve(key.hint, ctx(1, base)), label: resolve(key.label, ctx(1, base)), on: key.on?.(ctx(1, base)) });
    expect(at('q')).toMatchObject({ args: ['32'], hint: 'value.32', on: false });
    expect(at('32')).toMatchObject({ args: ['64'], hint: 'value.64', on: true });
    expect(at('64')).toMatchObject({ args: ['32'], hint: 'value.32', on: true });
    expect(at('q').label).toMatch(/32nd note.*64th/);
    expect(at('64').label).toMatch(/^64th note/);
    const values = KEYPAD.find((c) => c.id === 'notes')!.groups.find((g) => g.id === 'value')!;
    expect(cells(values.keys)).toBe(8);
    expect(cells(values.keys, 'desk')).toBe(8);
  });

  it('steps the voice key through the four voices', () => {
    const voice = allKeys().find(({ key }) => key.id === 'voice')!.key;
    expect([1, 2, 3, 4].map((v) => resolve(voice.args, ctx(v as VoiceNo)))).toEqual([[2], [3], [4], [1]]);
    expect(resolve(voice.hint, ctx(1))).toBe('voice2');
  });

  it('labels every key in plain words', () => {
    for (const { key } of allKeys()) {
      const label = resolve(key.label, ctx(1));
      expect(label.length, key.id).toBeGreaterThan(2);
      expect(label).not.toMatch(/!/);
    }
  });

  it('names each key with the word it shows, for voice control', () => {
    for (const { key } of allKeys()) {
      for (const v of [1, 2, 3, 4] as VoiceNo[]) {
        const caption = resolve(key.caption, ctx(v));
        if (caption) expect(resolve(key.label, ctx(v)).toLowerCase(), key.id).toContain(caption.toLowerCase());
      }
    }
  });

  it('fits each group in one phone row, and each category in the phone dock', () => {
    for (const c of KEYPAD) {
      for (const g of c.groups) {
        expect(cells(g.keys), `${c.id}/${g.id}`).toBeLessThanOrEqual(g.phone);
        expect(g.phone).toBeLessThanOrEqual(8);
        expect(g.desk).toBeLessThanOrEqual(4);
        for (const k of g.keys) expect(keyCells(k, 'desk'), k.id).toBeLessThanOrEqual(g.desk);
      }
      // Three rows of keys, or two with group labels above them. Guitar techniques: groups shown only
      // on a fretted staff (or only on any other) are counted with the groups shown with them.
      for (const kind of ['fretted', 'other']) {
        const shown = c.groups.filter((g) => !g.staff || g.staff === kind);
        expect(rows(shown.map((g) => g.phone), 8), `${c.id} (${kind})`).toBeLessThanOrEqual(c.dense ? 3 : 2);
      }
    }
  });

  it('fills the third phone row of Notes exactly, and gives the desktop keypad seven rows', () => {
    const notes = KEYPAD[0];
    expect(notes.groups.map((g) => g.phone)).toEqual([8, 3, 1, 4, 3, 3, 2]);
    for (const g of notes.groups) expect(cells(g.keys), g.id).toBe(g.phone);
    // Desktop rows: groups flow over four columns, and a group with more keys than its width wraps (the values take two rows).
    const deskRows = rows(notes.groups.map((g) => g.desk), 4) + notes.groups.reduce((n, g) => n + Math.ceil(cells(g.keys, 'desk') / g.desk) - 1, 0);
    expect(deskRows).toBe(7);
  });

  it('puts staccato, tenuto and accent on Notes, and arrows beside the guide line on phones', () => {
    const notes = KEYPAD[0];
    const phone = notes.groups.flatMap((g) => g.keys.filter((k) => k.only !== 'desk').map((k) => k.id));
    expect(phone).toEqual(expect.arrayContaining(['notes.staccato', 'notes.tenuto', 'notes.accent']));
    expect(phone).not.toContain('prev');
    expect(phone).not.toContain('next');
    expect(notes.nav).toBe('phone');
    // Delete is first in its row on phones: in the corner, not beside the arrows.
    expect(notes.groups.find((g) => g.id === 'input')!.keys[0].id).toBe('delete');
  });

  it('keeps every trill key together, and the breath mark beside the fermata', () => {
    const ids = (cat: string) => KEYPAD.find((c) => c.id === cat)!.groups.flatMap((g) => g.keys.map((k) => k.id));
    expect(ids('marks')).toContain('breath');
    expect(ids('marks')).not.toContain('artic.trill');
    expect(ids('ornaments')).toEqual(expect.arrayContaining(['artic.trill', 'trillLine', 'trillAccidental']));
  });

  it('shows Strings and Drums only for scores with a part that uses them', () => {
    const tabs = (instruments: string[]) => categoriesFor(newScore({ instruments })).map((c) => c.id);
    expect(tabs(['flute', 'oboe'])).toEqual(['notes', 'marks', 'lines', 'text', 'ornaments']);
    expect(tabs(['violin'])).toContain('strings');
    expect(tabs(['guitar'])).toContain('strings');
    expect(tabs(['harp'])).toContain('strings');
    expect(tabs(['ukulele'])).toContain('strings');
    // Piano fingering is in Text: keyboards get no Strings category.
    expect(tabs(['piano'])).not.toContain('strings');
    expect(tabs(['organ', 'harpsichord'])).not.toContain('strings');
    expect(tabs(['piano'])).not.toContain('drums');
    expect(tabs(['piano', 'violin'])).toContain('strings');
    expect(tabs(['drum-kit'])).toContain('drums');
    expect(tabs(['drum-kit'])).not.toContain('strings');
  });

  it('puts fingering in a category every score shows, and string numbers in Strings', () => {
    const always = KEYPAD.filter((c) => !c.shows);
    const fingering = allKeys().filter(({ key }) => key.cmd === 'startText' && resolve(key.args, ctx(1))?.[0] === 'finger' && !key.only);
    expect(fingering.some(({ category }) => always.includes(category))).toBe(true);
    const text = KEYPAD.find((c) => c.id === 'text')!;
    const key = allKeys().find(({ key }) => key.id === 'fingering')!;
    expect(key.category).toBe(text);
    expect(key.key.hint).toBe('fingering');
    expect(key.group.label.toLowerCase()).toContain('fingering');
    // A piano score sees it.
    expect(categoriesFor(newScore({ instruments: ['piano'] }))).toContain(text);
    expect(allKeys().find(({ key }) => key.id === 'stringNumber')!.category.id).toBe('strings');
  });

  it('keeps the common note keys on the Notes category', () => {
    const notes = KEYPAD[0].groups.flatMap((g) => g.keys.map((k) => k.id));
    for (const id of ['value.q', 'dot', 'rest', 'flat', 'natural', 'sharp', 'tie', 'slur', 'triplet', 'chord', 'voice', 'delete', 'pencil', 'piano', 'prev', 'next', 'up', 'down']) {
      expect(notes).toContain(id);
    }
  });
});
