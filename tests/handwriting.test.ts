import { describe, expect, it } from 'vitest';
import { diatonicAt, readGlyph, type InkPt } from '../src/model/handwriting';
import { diatonic } from '../src/model/pitch';

// A staff with its top line at 100 and a staff space of 10: lines at 100, 110, 120, 130, 140.
const staff = { topLineY: 100, bottomLineY: 140, spacing: 10 };

const line = (x1: number, y1: number, x2: number, y2: number, n = 12): InkPt[] => Array.from({ length: n + 1 }, (_, i) => ({ x: x1 + ((x2 - x1) * i) / n, y: y1 + ((y2 - y1) * i) / n }));
/** A blob scribbled back and forth. */
const blob = (cx: number, cy: number, w = 12, h = 9): InkPt[] => Array.from({ length: 9 }, (_, i) => ({ x: cx + (i % 2 ? w / 2 : -w / 2), y: cy - h / 2 + (h * i) / 8 }));
const loop = (cx: number, cy: number, rx = 6, ry = 4.5): InkPt[] => Array.from({ length: 25 }, (_, i) => ({ x: cx + rx * Math.cos((i / 24) * 2 * Math.PI), y: cy + ry * Math.sin((i / 24) * 2 * Math.PI) }));
const zigzag = (x: number, y: number): InkPt[] => [{ x: x - 3, y }, { x: x + 4, y: y + 7 }, { x: x - 3, y: y + 14 }, { x: x + 4, y: y + 21 }, { x: x - 2, y: y + 28 }];

describe('handwriting', () => {
  it('reads a filled head with a stem as a quarter, at the head', () => {
    const r = readGlyph([blob(50, 120), line(56, 120, 56, 85)], staff);
    expect(r).toMatchObject({ kind: 'note', base: 'q' });
    if (r.kind === 'note') expect(r.heads[0].y).toBeCloseTo(120, 0);
  });

  it('counts flags: eighth and 16th', () => {
    const stem = line(56, 120, 56, 85);
    expect(readGlyph([blob(50, 120), stem, line(56, 85, 64, 97)], staff)).toMatchObject({ kind: 'note', base: '8' });
    expect(readGlyph([blob(50, 120), stem, line(56, 85, 64, 97), line(56, 92, 64, 104)], staff)).toMatchObject({ kind: 'note', base: '16' });
  });

  it('reads hollow heads: half with a stem, whole without', () => {
    expect(readGlyph([loop(50, 130), line(56, 130, 56, 95)], staff)).toMatchObject({ kind: 'note', base: 'h' });
    expect(readGlyph([loop(50, 125)], staff)).toMatchObject({ kind: 'note', base: 'w', dots: 0 });
    // A dot beside the head dots it.
    expect(readGlyph([loop(50, 130), line(56, 130, 56, 95), [{ x: 62, y: 129 }]], staff)).toMatchObject({ kind: 'note', base: 'h', dots: 1 });
  });

  it('reads a chord: two heads on one stem', () => {
    const r = readGlyph([blob(50, 130), blob(50, 120), line(56, 130, 56, 90)], staff);
    expect(r.kind === 'note' && r.heads.length).toBe(2);
  });

  it('reads rests', () => {
    expect(readGlyph([zigzag(50, 104)], staff)).toMatchObject({ kind: 'rest', base: 'q' });
    // Sits on the middle line: half rest; hangs from the line above: whole rest.
    expect(readGlyph([blob(50, 117.5, 12, 4)], staff)).toMatchObject({ kind: 'rest', base: 'h' });
    expect(readGlyph([blob(50, 112.5, 12, 4)], staff)).toMatchObject({ kind: 'rest', base: 'w' });
    expect(readGlyph([line(48, 135, 56, 112)], staff)).toMatchObject({ kind: 'rest', base: '8' });
  });

  it('reads a lone dot, and gives up on a scribble', () => {
    expect(readGlyph([[{ x: 70, y: 125 }, { x: 71, y: 126 }]], staff)).toMatchObject({ kind: 'dot' });
    expect(readGlyph([line(20, 100, 90, 140), line(20, 140, 90, 100)], staff).kind).toBe('unknown');
  });

  it('snaps a head to the nearest line or space in the clef', () => {
    expect(diatonicAt(staff, 'treble', 141)).toBe(diatonic({ step: 'E', alter: 0, octave: 4 }));
    expect(diatonicAt(staff, 'treble', 116)).toBe(diatonic({ step: 'C', alter: 0, octave: 5 }));
    expect(diatonicAt(staff, 'bass', 122)).toBe(diatonic({ step: 'D', alter: 0, octave: 3 }));
    expect(diatonicAt(staff, 'treble', 150)).toBe(diatonic({ step: 'C', alter: 0, octave: 4 }));
  });
});
