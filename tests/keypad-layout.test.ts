import { describe, expect, it } from 'vitest';
import * as Commands from '../src/state/commands';
import { COMMANDS } from '../src/ui/keymap';
import { KEYPAD, allKeys, resolve, type KeyCtx } from '../src/ui/keypadLayout';
import type { VoiceNo } from '../src/model/types';

const ctx = (voice: VoiceNo) => ({ voice }) as KeyCtx;
const cells = (keys: { span?: number }[]) => keys.reduce((n, k) => n + (k.span ?? 1), 0);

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
        for (const k of g.keys) expect(k.span ?? 1, k.id).toBeLessThanOrEqual(g.desk);
      }
      // Three rows of keys, or two with group labels above them. Guitar techniques: groups shown only
      // on a fretted staff (or only on any other) are counted with the groups shown with them.
      for (const kind of ['fretted', 'other']) {
        const shown = c.groups.filter((g) => !g.staff || g.staff === kind);
        expect(rows(shown.map((g) => g.phone), 8), `${c.id} (${kind})`).toBeLessThanOrEqual(c.dense ? 3 : 2);
      }
    }
  });

  it('keeps the common note keys on the Notes category', () => {
    const notes = KEYPAD[0].groups.flatMap((g) => g.keys.map((k) => k.id));
    for (const id of ['value.q', 'dot', 'rest', 'flat', 'natural', 'sharp', 'tie', 'slur', 'triplet', 'chord', 'voice', 'delete', 'pencil', 'piano', 'prev', 'next', 'up', 'down']) {
      expect(notes).toContain(id);
    }
  });
});
