import { describe, expect, it } from 'vitest';
import { setKeypadHeight, toggleKeypadFolded } from '../src/state/commands';
import { clampKeypadHeight, KEYPAD_HEIGHT_MIN, PROPS_HEIGHT_MIN, PROPS_HEIGHT_USUAL, store } from '../src/state/store';
import { keypadRange, usualKeypadHeight } from '../src/ui/SidePanel';

describe('desktop side panel: the split between the keypad and Properties', () => {
  it('lets the keypad take all it needs when the panel is tall, leaving Properties its share when not', () => {
    expect(keypadRange(480, 900)).toEqual({ min: KEYPAD_HEIGHT_MIN, max: 480 });
    expect(keypadRange(480, 560)).toEqual({ min: KEYPAD_HEIGHT_MIN, max: 560 - PROPS_HEIGHT_MIN });
    // A very short panel: the keypad still keeps its minimum.
    expect(keypadRange(480, 200)).toEqual({ min: KEYPAD_HEIGHT_MIN, max: KEYPAD_HEIGHT_MIN });
  });

  it('until it is dragged, gives Properties room for its first rows on a short panel', () => {
    expect(usualKeypadHeight(480, 900)).toBe(480);
    expect(usualKeypadHeight(480, 680)).toBe(680 - PROPS_HEIGHT_USUAL);
    expect(usualKeypadHeight(480, 200)).toBe(KEYPAD_HEIGHT_MIN);
  });

  it('keeps a saved height sensible, and forgets a damaged one', () => {
    expect(clampKeypadHeight(300.4)).toBe(300);
    expect(clampKeypadHeight(10)).toBe(KEYPAD_HEIGHT_MIN);
    expect(clampKeypadHeight(1e9)).toBe(2000);
    expect(clampKeypadHeight('tall')).toBeNull();
    expect(clampKeypadHeight(Number.NaN)).toBeNull();
    expect(clampKeypadHeight(undefined)).toBeNull();
  });

  it('remembers the height and the fold in this browser', () => {
    setKeypadHeight(260);
    toggleKeypadFolded(true);
    expect(store.get()).toMatchObject({ keypadHeight: 260, keypadFolded: true });
    const prefs = JSON.parse(localStorage.getItem('cadenza:prefs:v1') ?? '{}') as Record<string, unknown>;
    expect(prefs).toMatchObject({ keypadHeight: 260, keypadFolded: true });
    setKeypadHeight(null);
    toggleKeypadFolded();
    expect(store.get()).toMatchObject({ keypadHeight: null, keypadFolded: false });
  });
});
