/**
 * Keys for a menu button and its menu (the WAI-ARIA menu button pattern): opening the menu moves
 * focus to its first item (↑ on the button: the last); ↑ ↓ Home End move between the items; Esc
 * closes the menu and returns to the button; Tab closes it and moves on from the button. Keys the
 * menu takes don't reach the score's shortcuts.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react';

const ITEM = '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

/** The items of a menu, not those of a submenu inside it. */
export const itemsOf = (menu: HTMLElement): HTMLElement[] => [...menu.querySelectorAll<HTMLElement>(ITEM)].filter((el) => el.parentElement?.closest('[role="menu"]') === menu);

function focusEnd(menu: HTMLElement | null, last: boolean): void {
  const items = menu ? itemsOf(menu) : [];
  (last ? items[items.length - 1] : items[0])?.focus();
}

/** ↑ ↓ Home End inside a menu: true when the key moved the focus. */
export function moveInMenu(menu: HTMLElement, key: string): boolean {
  const items = itemsOf(menu);
  const at = items.indexOf(document.activeElement as HTMLElement);
  const to: Record<string, number> = { ArrowDown: at + 1, ArrowUp: (at < 0 ? items.length : at) - 1, Home: 0, End: items.length - 1 };
  if (!(key in to)) return false;
  items[(to[key] + items.length) % items.length]?.focus();
  return true;
}

/** A printable character typed in a menu: focus the next item whose name starts with it. */
export function typeAhead(menu: HTMLElement, key: string): boolean {
  if (key.length !== 1 || !/\S/.test(key)) return false;
  const items = itemsOf(menu);
  const at = items.indexOf(document.activeElement as HTMLElement);
  const ch = key.toLowerCase();
  for (let i = 1; i <= items.length; i++) {
    const item = items[(at + i) % items.length];
    if ((item.textContent ?? '').trim().toLowerCase().startsWith(ch)) {
      item.focus();
      return true;
    }
  }
  return false;
}

/** Where focus goes when the menu opens: its first item, its last, or nowhere (opened with the mouse). */
export type MenuStart = 'first' | 'last' | 'none';

export function useMenuKeys(open: boolean, setOpen: (open: boolean) => void, startAt?: MenuStart) {
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const start = useRef<MenuStart>('first');

  useEffect(() => {
    if (!open) return;
    const where = startAt ?? start.current;
    if (where !== 'none') focusEnd(menu.current, where === 'last');
    start.current = 'first';
  }, [open, startAt]);

  const onButtonKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    if (open) return focusEnd(menu.current, e.key === 'ArrowUp');
    start.current = e.key === 'ArrowUp' ? 'last' : 'first';
    setOpen(true);
  };

  const onMenuKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (moveInMenu(e.currentTarget, e.key)) {
      // Moved.
    } else if (e.key === 'Enter' || e.key === ' ') {
      // The item's own click, not Play (Space) or any other shortcut.
      e.stopPropagation();
      return;
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      // Nothing to the side (no submenus), but the keys must not reach the score's shortcuts.
    } else if (e.key === 'Escape' || e.key === 'Tab') {
      button.current?.focus();
      setOpen(false);
      // Tab goes on from the button: the items are out of the tab order.
      if (e.key === 'Tab') return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return { button, menu, onButtonKeyDown, onMenuKeyDown };
}
