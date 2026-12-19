/**
 * The right-click menu's open/close state, apart from its items (contextMenuModel.ts) so the score
 * view can open it without loading the menus: those come with the menu, on the first right-click.
 */
import { locate } from '../model/score';
import { store, type EditorState } from '../state/store';

/** What was right-clicked (or is selected, for Shift + F10). */
export type ContextKind = 'note' | 'chord' | 'rest' | 'bar' | 'mark' | 'text' | 'range';

/** What the selection is, for a menu opened from the keyboard (null: nothing is selected). */
export function selectionKind(s: Pick<EditorState, 'score' | 'selection' | 'range' | 'item' | 'freeText'>): ContextKind | null {
  if (s.freeText) return 'text';
  if (s.item) return 'mark';
  if (s.range) return 'range';
  const loc = locate(s.score, s.selection);
  if (!loc) return null;
  const n = s.selection?.grace ? 1 : loc.event.pitches.length;
  return n > 1 ? 'chord' : n ? 'note' : 'rest';
}

// --- Which menu is open --------------------------------------------------------------------------

export interface ContextMenuAt {
  x: number;
  y: number;
  kind: ContextKind;
  /** Opened from the keyboard (Shift + F10): focus goes to the first item. */
  keyboard: boolean;
}

let openAt: ContextMenuAt | null = null;
const listeners = new Set<() => void>();

export function openContextMenu(at: ContextMenuAt | null): void {
  openAt = at;
  listeners.forEach((l) => l());
}
export const closeContextMenu = () => openContextMenu(null);
export const contextMenuAt = () => openAt;
export function onContextMenuChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** The last pointer pressed: a right-click with a mouse opens the menu; a long press on a touch screen does not. */
let lastPointerType = 'mouse';
if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => (lastPointerType = e.pointerType || 'mouse'), true);
export const pointerIsMouse = () => lastPointerType === 'mouse';

const SELECTED: Record<ContextKind, string> = {
  mark: '.item-hit.is-selected',
  text: '.free-text-hit.is-selected',
  range: '.range-band',
  note: '.cursor',
  chord: '.cursor',
  rest: '.cursor',
  bar: '.cursor',
};

/** Shift + F10 or the menu key: the menu for the selection, placed at it. False when nothing is selected. */
export function openForSelection(): boolean {
  const kind = selectionKind(store.get());
  if (!kind) return false;
  const el = document.querySelector<HTMLElement>(`.sheet-inner ${SELECTED[kind]}`) ?? document.querySelector<HTMLElement>('.sheet');
  const r = el?.getBoundingClientRect();
  openContextMenu({ x: r ? r.left + Math.min(r.width, 24) : 40, y: r ? r.bottom + 2 : 80, kind, keyboard: true });
  return true;
}

const isTyping = (el: Element | null) => !!el && (el.matches('input, textarea, select') || (el as HTMLElement).isContentEditable);

/**
 * Shift + F10 or the menu key, with focus on the score. Listened for here, not in the menu: the menu
 * is only mounted (and its chunk only fetched) once open. Chromium also fires contextmenu for these
 * keys; Firefox and Safari don't.
 */
if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      const key = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey);
      if (!key || openAt || document.querySelector('dialog[open]')) return;
      const active = document.activeElement;
      if (isTyping(active) || (active && active !== document.body && !active.closest('.sheet-inner'))) return;
      if (openForSelection()) e.preventDefault();
    },
    true,
  );
}
