import { describe, expect, it } from 'vitest';
import { hasIcon } from '../src/ui/icons';
import { CONTEXT_ACTIONS } from '../src/ui/contextMenuModel';
import { menuIconKind } from '../src/ui/menuIcons';
import { ACTION_LIST, MENUS, type MenuNode } from '../src/ui/menuModel';

const subs = (nodes: MenuNode[]): string[] => nodes.flatMap((n) => (typeof n === 'string' ? [] : [n.sub, ...subs(n.items ?? [])]));

describe('menu icons', () => {
  it('every menu command has an icon', () => {
    const ids = [...ACTION_LIST.map((x) => x.id), ...CONTEXT_ACTIONS.keys(), 'view.full', 'view.part.p1'];
    expect(ids.filter((id) => !menuIconKind(id))).toEqual([]);
  });

  it('every submenu has an icon', () => {
    const ids = MENUS.flatMap((m) => subs(m.items)).map((s) => `sub:${s}`);
    expect(ids.length).toBeGreaterThan(20);
    expect(ids.filter((id) => !menuIconKind(id))).toEqual([]);
  });

  it('every SVG icon a command names exists', () => {
    const ids = [...ACTION_LIST.map((x) => x.id), ...CONTEXT_ACTIONS.keys(), ...MENUS.flatMap((m) => subs(m.items)).map((s) => `sub:${s}`)];
    const missing = ids.filter((id) => {
      const kind = menuIconKind(id);
      return kind && kind !== 'glyph' && kind !== 'text' && !hasIcon(kind);
    });
    expect(missing).toEqual([]);
  });
});
