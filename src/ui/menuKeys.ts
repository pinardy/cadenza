/**
 * Keys for a menu button and its menu (the WAI-ARIA menu button pattern): opening the menu moves
 * focus to its first item (↑ on the button: the last); ↑ ↓ Home End move between the items; Esc
 * closes the menu and returns to the button; Tab closes it and moves on from the button. Keys the
 * menu takes don't reach the score's shortcuts.
 */
import { useEffect, useRef, type KeyboardEvent } from 'react';

const itemsOf = (menu: HTMLElement): HTMLElement[] => [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];

function focusEnd(menu: HTMLElement | null, last: boolean): void {
  const items = menu ? itemsOf(menu) : [];
  (last ? items[items.length - 1] : items[0])?.focus();
}

export function useMenuKeys(open: boolean, setOpen: (open: boolean) => void) {
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const start = useRef<'first' | 'last'>('first');

  useEffect(() => {
    if (!open) return;
    focusEnd(menu.current, start.current === 'last');
    start.current = 'first';
  }, [open]);

  const onButtonKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    if (open) return focusEnd(menu.current, e.key === 'ArrowUp');
    start.current = e.key === 'ArrowUp' ? 'last' : 'first';
    setOpen(true);
  };

  const onMenuKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const items = itemsOf(e.currentTarget);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const to: Record<string, number> = { ArrowDown: at + 1, ArrowUp: (at < 0 ? items.length : at) - 1, Home: 0, End: items.length - 1 };
    if (e.key in to) {
      items[(to[e.key] + items.length) % items.length]?.focus();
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
