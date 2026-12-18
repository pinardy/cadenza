/**
 * Command search: whether the palette is open, and how it finds commands.
 *
 * The palette (CommandPalette.tsx, loaded when first opened) lists every command of the menu bar
 * (menuModel.ts) and of the keymap, with its shortcut. Opened with Ctrl + / (⌘/), Help → Search
 * commands… or the toolbar's search button.
 */
import { useSyncExternalStore } from 'react';

let open = false;
const listeners = new Set<() => void>();

function set(next: boolean): void {
  if (open === next) return;
  open = next;
  listeners.forEach((l) => l());
}

export function openCommandSearch(): void {
  set(true);
}

export function closeCommandSearch(): void {
  set(false);
}

export function useCommandSearchOpen(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => open,
    () => false,
  );
}

// --- Finding commands ------------------------------------------------------------------------------

export interface SearchEntry {
  id: string;
  label: string;
  /** Where it lives: 'Notations › Articulation', or the keymap group for commands not in a menu. */
  path: string;
  /** Other words it answers to: synonyms, and the keymap's longer description. */
  terms: string;
  /** Its shortcut, as the menus show it. */
  hint?: string;
  /** Why it can't be used now, or null. */
  disabled: string | null;
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[…]/g, '');

/** True when the letters of `q` come in order in `s` ("zin" in "zoom in"). */
function inOrder(q: string, s: string): boolean {
  let i = 0;
  for (const ch of s) if (ch === q[i]) i++;
  return i === q.length;
}

/**
 * How well an entry answers a query, or -1. Every word of the query must be in the label, the path
 * or the terms (in any order); failing that, the query's letters in order in the label count, weakly.
 */
export function matchScore(e: SearchEntry, query: string): number {
  const q = norm(query).trim();
  if (!q) return 0;
  const label = norm(e.label);
  const hay = `${label} ${norm(e.path)} ${norm(e.terms)}`;
  const words = q.split(/\s+/);
  if (words.every((w) => hay.includes(w))) {
    let score = 100;
    if (label.startsWith(q)) score += 60;
    else if (label.includes(q)) score += 30;
    for (const w of words) {
      if (new RegExp(`(^|[^a-z0-9])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(label)) score += 12;
      else if (label.includes(w)) score += 6;
    }
    // Commands that can run now come first, then shorter labels.
    return score - (e.disabled ? 20 : 0) - label.length / 100;
  }
  const squashed = q.replace(/\s+/g, '');
  return squashed.length > 1 && inOrder(squashed, label) ? 20 - label.length / 100 - (e.disabled ? 10 : 0) : -1;
}

/** The entries that match, best first (all of them, in menu order, for an empty query). */
export function searchCommands<T extends SearchEntry>(entries: T[], query: string): T[] {
  if (!query.trim()) return entries;
  return entries
    .map((e, i) => ({ e, i, s: matchScore(e, query) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.e);
}
