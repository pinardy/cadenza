import { describe, expect, it } from 'vitest';
import { layoutFor } from '../src/ui/useLayout';

/** A stand-in for matchMedia: a screen of this size, held this way, with this pointer. */
function screen(width: number, height: number, pointer: 'fine' | 'coarse') {
  return (query: string) =>
    query.split(/\s+and\s+/).every((part) => {
      const [, feature, value] = /\(([\w-]+):\s*([\w]+)\)/.exec(part) ?? [];
      if (feature === 'min-width') return width >= parseInt(value, 10);
      if (feature === 'orientation') return value === (width > height ? 'landscape' : 'portrait');
      if (feature === 'pointer') return value === pointer;
      if (feature === 'hover') return value === (pointer === 'fine' ? 'hover' : 'none');
      return false;
    });
}

describe('layoutFor', () => {
  it('docks the side panel on wide landscape touch screens', () => {
    expect(layoutFor(screen(1180, 820, 'coarse'))).toBe('wide');
    expect(layoutFor(screen(1366, 1024, 'coarse'))).toBe('wide');
    expect(layoutFor(screen(1080, 810, 'coarse'))).toBe('wide');
  });

  it('keeps phones and upright tablets on the phone layout', () => {
    expect(layoutFor(screen(390, 664, 'coarse'))).toBe('phone');
    expect(layoutFor(screen(844, 390, 'coarse'))).toBe('phone');
    expect(layoutFor(screen(834, 1194, 'coarse'))).toBe('phone');
    expect(layoutFor(screen(1024, 1366, 'coarse'))).toBe('phone');
  });

  it('keeps the desktop layout for a wide screen with a mouse', () => {
    expect(layoutFor(screen(1440, 900, 'fine'))).toBe('desktop');
    expect(layoutFor(screen(1280, 1400, 'fine'))).toBe('desktop');
  });
});
