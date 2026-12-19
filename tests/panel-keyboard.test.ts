import { describe, expect, it } from 'vitest';
import { keyboardInset, scrollToShow } from '../src/ui/usePanelKeyboard';

describe('side panel fields and the on-screen keyboard (wide tablets)', () => {
  it('reads the keyboard height from the visual viewport, ignoring small differences', () => {
    expect(keyboardInset(820, 820)).toBe(0);
    expect(keyboardInset(820, 790)).toBe(0);
    expect(keyboardInset(820, 420.4)).toBe(400);
  });

  it('scrolls a field into the room left above the keyboard, and leaves one already there', () => {
    const view = { top: 100, bottom: 400 };
    expect(scrollToShow({ top: 200, bottom: 244 }, view)).toBe(0);
    expect(scrollToShow({ top: 500, bottom: 544 }, view)).toBe(144);
    expect(scrollToShow({ top: 40, bottom: 84 }, view)).toBe(-60);
    // Taller than the view: its top shows.
    expect(scrollToShow({ top: 300, bottom: 700 }, view)).toBe(200);
  });
});
