import { describe, expect, it, vi } from 'vitest';
import { roomForPiano } from '../src/state/store';

describe('the on-screen piano at first', () => {
  it('stays hidden on a phone held upright, shows on a phone on its side or a tablet', () => {
    expect(roomForPiano(390, 664)).toBe(false);
    expect(roomForPiano(844, 390)).toBe(true);
    expect(roomForPiano(820, 1180)).toBe(true);
  });

  it('follows a saved choice', async () => {
    localStorage.setItem('cadenza:prefs:v1', JSON.stringify({ showPiano: true }));
    vi.resetModules();
    const { store } = await import('../src/state/store');
    expect(store.get().showPiano).toBe(true);
    localStorage.clear();
  });
});
