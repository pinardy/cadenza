import { describe, expect, it } from 'vitest';
import { impose, sheetLayout } from '../src/io/imposition';

describe('ordering pages on sheets', () => {
  it('leaves single pages as they are', () => {
    expect(impose(0, 'single')).toEqual([]);
    expect(impose(3, 'single')).toEqual([
      [1, null],
      [2, null],
      [3, null],
    ]);
  });

  it('puts two pages side by side in reading order', () => {
    expect(impose(0, 'two-up')).toEqual([]);
    expect(impose(1, 'two-up')).toEqual([[1, null]]);
    expect(impose(2, 'two-up')).toEqual([[1, 2]]);
    expect(impose(3, 'two-up')).toEqual([
      [1, 2],
      [3, null],
    ]);
    expect(impose(4, 'two-up')).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(impose(5, 'two-up')).toEqual([
      [1, 2],
      [3, 4],
      [5, null],
    ]);
    expect(impose(8, 'two-up')).toEqual([
      [1, 2],
      [3, 4],
      [5, 6],
      [7, 8],
    ]);
    expect(impose(9, 'two-up')).toHaveLength(5);
    expect(impose(9, 'two-up')[4]).toEqual([9, null]);
  });

  it('orders a booklet for saddle stitching, padded to a multiple of four with blanks at the end', () => {
    expect(impose(0, 'booklet')).toEqual([]);
    expect(impose(1, 'booklet')).toEqual([
      [null, 1],
      [null, null],
    ]);
    expect(impose(2, 'booklet')).toEqual([
      [null, 1],
      [2, null],
    ]);
    expect(impose(3, 'booklet')).toEqual([
      [null, 1],
      [2, 3],
    ]);
    expect(impose(4, 'booklet')).toEqual([
      [4, 1],
      [2, 3],
    ]);
    expect(impose(5, 'booklet')).toEqual([
      [null, 1],
      [2, null],
      [null, 3],
      [4, 5],
    ]);
    expect(impose(8, 'booklet')).toEqual([
      [8, 1],
      [2, 7],
      [6, 3],
      [4, 5],
    ]);
    expect(impose(9, 'booklet')).toEqual([
      [null, 1],
      [2, null],
      [null, 3],
      [4, 9],
      [8, 5],
      [6, 7],
    ]);
  });

  it('makes a booklet that reads in order once folded', () => {
    for (let n = 1; n <= 40; n++) {
      const sides = impose(n, 'booklet');
      const padded = Math.ceil(n / 4) * 4;
      expect(sides).toHaveLength(padded / 2);
      // Every page once.
      expect(sides.flat().filter((p) => p !== null).sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
      // Folded: the right halves of the fronts and the left halves of the backs, sheet by sheet, then
      // back out through the other halves, read 1, 2, 3, ...
      const blank = (p: number | null, at: number) => p ?? at;
      const read: number[] = [];
      for (let k = 0; k < sides.length; k += 2) read.push(blank(sides[k][1], read.length + 1), blank(sides[k + 1][0], read.length + 2));
      for (let k = sides.length - 2; k >= 0; k -= 2) read.push(blank(sides[k + 1][1], read.length + 1), blank(sides[k][0], read.length + 2));
      expect(read).toEqual(Array.from({ length: padded }, (_, i) => i + 1));
    }
  });
});

describe('the sheet for two pages', () => {
  const a4 = { w: 210, h: 297 };
  const letter = { w: 215.9, h: 279.4 };

  it('is twice the page, with the pages at full size', () => {
    expect(sheetLayout(a4, 'double')).toEqual({
      w: 420,
      h: 297,
      scale: 1,
      slots: [
        { x: 0, y: 0, w: 210, h: 297 },
        { x: 210, y: 0, w: 210, h: 297 },
      ],
    });
  });

  it('fits A4 pages at A5 size on A4 turned on its side', () => {
    const s = sheetLayout(a4, 'fit');
    expect([s.w, s.h]).toEqual([297, 210]);
    expect(s.scale).toBeCloseTo(Math.SQRT1_2, 3);
    // A4 is a hair narrower than half of itself turned: the height decides, and the pages are centred.
    expect(s.slots[0].h).toBeCloseTo(210, 6);
    expect(s.slots[0].y).toBeCloseTo(0, 6);
    expect(s.slots[0].w).toBeCloseTo(148.48, 2);
    expect(s.slots[0].x).toBeCloseTo(0.01, 2);
    expect(s.slots[1].x).toBeCloseTo(148.51, 2);
  });

  it('keeps the shape of Letter pages and centres them in their halves', () => {
    const s = sheetLayout(letter, 'fit');
    expect([s.w, s.h]).toEqual([279.4, 215.9]);
    for (const [k, slot] of s.slots.entries()) {
      expect(slot.w / slot.h).toBeCloseTo(letter.w / letter.h, 6);
      expect(slot.w).toBeCloseTo(139.7, 6);
      expect(slot.x).toBeCloseTo(k * 139.7, 6);
      expect(slot.y).toBeCloseTo((215.9 - slot.h) / 2, 6);
      expect(slot.y).toBeGreaterThan(15);
    }
    expect(s.scale).toBeCloseTo(139.7 / 215.9, 6);
  });
});
