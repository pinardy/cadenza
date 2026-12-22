import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACTIONS } from '../src/ui/menuModel';
import { NEWS } from '../src/ui/news';

describe("What's new", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it('opens each feature with a menu action that exists', () => {
    for (const n of NEWS) {
      if (!n.action) continue;
      expect(ACTIONS.has(n.action), n.action).toBe(true);
      expect(n.button, n.title).toBeTruthy();
    }
  });

  it('says nothing on a first visit, then or later', async () => {
    const first = await import('../src/ui/news');
    expect(first.newsDue()).toBe(false);
    localStorage.setItem('cadenza:prefs:v1', '{}');
    vi.resetModules();
    const second = await import('../src/ui/news');
    expect(second.newsDue()).toBe(false);
  });

  it('tells someone who used the app before, once', async () => {
    localStorage.setItem('cadenza:prefs:v1', '{}');
    const news = await import('../src/ui/news');
    expect(news.newsDue()).toBe(true);
    expect(news.newsDue()).toBe(false);
    vi.resetModules();
    expect((await import('../src/ui/news')).newsDue()).toBe(false);
  });
});
