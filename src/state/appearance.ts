/**
 * Appearance: the colour theme (light, dark, or as the system) and the size of the keypad's keys.
 * Kept in this browser. They are applied to <html> as data-theme ('light' or 'dark': a System choice
 * is resolved here, and followed while the app is open) and data-keypad ('small' or 'large'; none for
 * medium), which the styles read (src/styles/base.css, keypad.css). main.tsx applies them before the
 * first render, so the app never shows in the wrong theme.
 */
import { useSyncExternalStore } from 'react';

export type ThemeChoice = 'system' | 'light' | 'dark';
export type KeypadSize = 'small' | 'medium' | 'large';
export interface Appearance {
  theme: ThemeChoice;
  keypad: KeypadSize;
}

export const THEME_LABELS: Record<ThemeChoice, string> = { system: 'System', light: 'Light', dark: 'Dark' };
export const KEYPAD_SIZE_LABELS: Record<KeypadSize, string> = { small: 'Small', medium: 'Medium', large: 'Large' };

const KEY = 'cadenza.appearance';
const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Saved settings, with anything missing or unknown at its default (System, Medium). */
export function parseAppearance(raw: string | null): Appearance {
  let saved: Partial<Appearance> = {};
  try {
    saved = (JSON.parse(raw ?? '{}') as Partial<Appearance> | null) ?? {};
  } catch {
    // A damaged value: the defaults.
  }
  return {
    theme: saved.theme === 'light' || saved.theme === 'dark' ? saved.theme : 'system',
    keypad: saved.keypad === 'small' || saved.keypad === 'large' ? saved.keypad : 'medium',
  };
}

/** Set the attributes the styles read on `root` (the <html> element). */
export function applyAppearance(a: Appearance, root: HTMLElement, systemDark: boolean): void {
  root.dataset.theme = a.theme === 'system' ? (systemDark ? 'dark' : 'light') : a.theme;
  if (a.keypad === 'medium') delete root.dataset.keypad;
  else root.dataset.keypad = a.keypad;
}

function load(): Appearance {
  try {
    return parseAppearance(localStorage.getItem(KEY));
  } catch {
    return parseAppearance(null);
  }
}

let current: Appearance = typeof localStorage !== 'undefined' ? load() : parseAppearance(null);
const listeners = new Set<() => void>();
const systemDark = () => typeof window !== 'undefined' && !!window.matchMedia?.(DARK_QUERY).matches;
const apply = () => {
  if (typeof document !== 'undefined') applyAppearance(current, document.documentElement, systemDark());
};

export function appearance(): Appearance {
  return current;
}

export function setAppearance(patch: Partial<Appearance>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // Private mode: keep it for this visit.
  }
  apply();
  for (const fn of listeners) fn();
}

export function subscribeAppearance(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useAppearance(): Appearance {
  return useSyncExternalStore(subscribeAppearance, appearance);
}

/** Apply the saved choice now, and follow the system's light or dark while the choice is System. */
export function startAppearance(): void {
  apply();
  window.matchMedia?.(DARK_QUERY).addEventListener?.('change', apply);
}
