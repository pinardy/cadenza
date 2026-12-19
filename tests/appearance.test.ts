import { describe, expect, it } from 'vitest';
import { appearance, applyAppearance, parseAppearance, setAppearance } from '../src/state/appearance';
import { ACTIONS, MENUS, menuIds } from '../src/ui/menuModel';

describe('appearance settings', () => {
  it('reads saved settings, with System and Medium for anything missing or damaged', () => {
    expect(parseAppearance(null)).toEqual({ theme: 'system', keypad: 'medium' });
    expect(parseAppearance('not json')).toEqual({ theme: 'system', keypad: 'medium' });
    expect(parseAppearance('{"theme":"sepia","keypad":"huge"}')).toEqual({ theme: 'system', keypad: 'medium' });
    expect(parseAppearance('{"theme":"dark","keypad":"large"}')).toEqual({ theme: 'dark', keypad: 'large' });
  });

  it('sets data-theme to light or dark (System follows the system) and data-keypad except for Medium', () => {
    const root = document.createElement('html');
    applyAppearance({ theme: 'system', keypad: 'small' }, root, true);
    expect(root.dataset).toMatchObject({ theme: 'dark', keypad: 'small' });
    applyAppearance({ theme: 'light', keypad: 'medium' }, root, true);
    expect(root.dataset.theme).toBe('light');
    expect(root.dataset.keypad).toBeUndefined();
    applyAppearance({ theme: 'dark', keypad: 'large' }, root, false);
    expect(root.dataset).toMatchObject({ theme: 'dark', keypad: 'large' });
  });

  it('saves a choice, applies it to the page and offers it in the View menu', () => {
    setAppearance({ theme: 'dark' });
    expect(parseAppearance(localStorage.getItem('cadenza.appearance'))).toEqual({ theme: 'dark', keypad: 'medium' });
    expect(document.documentElement.dataset.theme).toBe('dark');
    const view = menuIds(MENUS.find((m) => m.id === 'view')?.items);
    expect(view).toEqual(expect.arrayContaining(['view.theme.system', 'view.theme.light', 'view.theme.dark', 'view.keypad.small', 'view.keypad.large']));
    ACTIONS.get('view.keypad.large')?.run?.({} as never);
    expect(appearance()).toEqual({ theme: 'dark', keypad: 'large' });
    expect(document.documentElement.dataset.keypad).toBe('large');
    setAppearance({ theme: 'system', keypad: 'medium' });
  });
});
