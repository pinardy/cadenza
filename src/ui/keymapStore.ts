/**
 * The user's keyboard shortcuts: overrides kept in localStorage, the merged bindings, and React
 * hooks so the Help dialog and keypad hints follow a rebinding at once.
 */
import { useSyncExternalStore } from 'react';
import { version } from '../../package.json';
import {
  ariaShortcut,
  detectMac,
  exportShortcuts,
  formatBinding,
  mergeBindings,
  parseOverrides,
  Sequencer,
  type Binding,
  type Bindings,
  type LabelOptions,
  type Overrides,
} from './keymap';

export const KEYS_STORAGE_KEY = 'cadenza:keys:v1';

function read(): Overrides {
  try {
    return parseOverrides(localStorage.getItem(KEYS_STORAGE_KEY));
  } catch {
    return {};
  }
}

let overrides: Overrides = typeof localStorage !== 'undefined' ? read() : {};
let bindings: Bindings = mergeBindings(overrides);
const listeners = new Set<() => void>();

export const keymap = {
  overrides: (): Overrides => overrides,
  bindings: (): Bindings => bindings,
  /** Replace the overrides (from the keymap.ts helpers) and save them. */
  set(next: Overrides): void {
    overrides = next;
    bindings = mergeBindings(overrides);
    try {
      if (Object.keys(overrides).length) localStorage.setItem(KEYS_STORAGE_KEY, JSON.stringify(overrides));
      else localStorage.removeItem(KEYS_STORAGE_KEY);
    } catch {
      // Private mode or storage full: the change lasts until the page closes.
    }
    listeners.forEach((l) => l());
  },
  /** Re-read storage (tests, or another tab). */
  reload(): void {
    keymap.set(read());
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

if (typeof window !== 'undefined') {
  // Another tab changed the shortcuts.
  window.addEventListener('storage', (e) => {
    if (e.key === KEYS_STORAGE_KEY) {
      overrides = read();
      bindings = mergeBindings(overrides);
      listeners.forEach((l) => l());
    }
  });
}

export function useBindings(): Bindings {
  return useSyncExternalStore(keymap.subscribe, keymap.bindings);
}

export const isMac = detectMac();

/** The browser's own print shortcut, in the same form as the keymap's hints (Ctrl+P, ⌘P). */
export const PRINT_HINT = formatBinding({ key: 'p', ctrl: true }, { mac: isMac, compact: true });
export const labelOptions: LabelOptions = { mac: isMac };

// --- Two-key sequences: the press waiting for its second key, shown in the guide line ---

let waiting: string | null = null;
const waitListeners = new Set<() => void>();
let missListener: ((text: string) => void) | null = null;

/** The keyboard dispatcher's sequence state (one per page). */
export const sequencer = new Sequencer(
  (first) => {
    waiting = first ? formatBinding(first, labelOptions) : null;
    waitListeners.forEach((l) => l());
  },
  (first, second) => missListener?.(`${formatBinding(first, labelOptions)}${second ? ` then ${formatBinding(second, labelOptions)}` : ''} is not a shortcut.`),
);

/** Hear a second press that completes no sequence (to say so). */
export function onSequenceMiss(listener: ((text: string) => void) | null): void {
  missListener = listener;
}

/** "Ctrl + J" while it waits for the second key of a sequence, else null. */
export function usePendingSequence(): string | null {
  return useSyncExternalStore(
    (l) => {
      waitListeners.add(l);
      return () => waitListeners.delete(l);
    },
    () => waiting,
  );
}

// --- Sharing shortcut sets ---

export const APP_VERSION: string = version;

/** The user's shortcuts as a file's text. */
export function shortcutsFileText(): string {
  return JSON.stringify(exportShortcuts(overrides, APP_VERSION), null, 2);
}

/** The keypad hint for a command: its first key, short ('T', '⇧H', 'Ctrl+L', '⌘L'), or undefined. */
export function useKeyHint(id: string): string | undefined {
  const b = useBindings()[id]?.[0];
  return b ? formatBinding(b, { mac: isMac, compact: true }) : undefined;
}

/** A hint looked up in bindings already read (for lists of keys). */
export function hintFor(all: Bindings, id: string): string | undefined {
  const b: Binding | undefined = all[id]?.[0];
  return b ? formatBinding(b, { mac: isMac, compact: true }) : undefined;
}

/** The same key for aria-keyshortcuts ('Control+L', 'Meta+L'). */
export function ariaShortcutFor(all: Bindings, id: string): string | undefined {
  const b: Binding | undefined = all[id]?.[0];
  return b ? ariaShortcut(b, isMac) : undefined;
}

// --- Is there a keyboard? ------------------------------------------------------------------------

const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
let keyboardSeen = false;
const kbListeners = new Set<() => void>();

if (typeof window !== 'undefined' && coarse) {
  const seen = (e: KeyboardEvent) => {
    // A tablet with a keyboard attached: shortcuts work, so they can be changed too.
    // On-screen keyboards send keys too, but only while a field has focus (and often as 'Unidentified').
    const el = e.target as HTMLElement | null;
    const inField = !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
    if (e.isTrusted === false || keyboardSeen || inField || e.key === 'Unidentified' || e.keyCode === 229) return;
    keyboardSeen = true;
    window.removeEventListener('keydown', seen, true);
    kbListeners.forEach((l) => l());
  };
  window.addEventListener('keydown', seen, true);
}

/** False on a touch screen until a key is pressed on a hardware keyboard. */
export function useHasKeyboard(): boolean {
  return useSyncExternalStore(
    (l) => {
      kbListeners.add(l);
      return () => kbListeners.delete(l);
    },
    () => !coarse || keyboardSeen,
  );
}
