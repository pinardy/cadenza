/**
 * The right-click menu on the score (mouse users): the commands for the note, rest, chord, bar,
 * mark or passage that was clicked, drawn with the menu bar's items (menuModel.ts, MenuBar.tsx).
 * Shift + F10 or the menu key opens it for the selection. Keys as in the menu bar: ↑ ↓ Home End
 * move, → opens a submenu, a letter goes to the next item starting with it, Esc or a click
 * elsewhere closes it. A long press on a touch screen still starts a passage (ScoreView.tsx).
 */
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useBindings } from './keymapStore';
import { Items, scoreFocus, useMenuCtx } from './MenuBar';
import { itemsOf, moveInMenu, typeAhead } from './menuKeys';
import { runAction, shownItems, type AppActions, type MenuAction } from './menuModel';
import { closeContextMenu, contextAction, contextMenuAt, contextNodes, onContextMenuChange, openForSelection, type ContextKind, type ContextMenuAt } from './contextMenuModel';

const LABELS: Record<ContextKind, string> = { note: 'Note', chord: 'Chord', rest: 'Rest', bar: 'Bar', mark: 'Mark', text: 'Text', range: 'Passage' };

const isTyping = (el: Element | null) => !!el && (el.matches('input, textarea, select') || (el as HTMLElement).isContentEditable);

export function ScoreContextMenu({ app }: { app: AppActions }) {
  const at = useSyncExternalStore(onContextMenuChange, contextMenuAt, () => null);

  // Shift + F10 or the menu key, with focus on the score.
  useEffect(() => {
    const down = (e: globalThis.KeyboardEvent) => {
      const key = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey);
      if (!key || document.querySelector('dialog[open]')) return;
      const active = document.activeElement;
      if (isTyping(active) || (active && active !== document.body && !active.closest('.sheet-inner'))) return;
      if (openForSelection()) e.preventDefault();
    };
    window.addEventListener('keydown', down, true);
    return () => window.removeEventListener('keydown', down, true);
  }, []);

  if (!at) return null;
  return createPortal(<OpenContextMenu key={`${at.x},${at.y},${at.kind}`} at={at} app={app} />, document.body);
}

function OpenContextMenu({ at, app }: { at: ContextMenuAt; app: AppActions }) {
  const ctx = useMenuCtx(app);
  const bindings = useBindings();
  const [sub, setSub] = useState<{ id: string; focus: boolean } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const nodes = shownItems(contextNodes(at.kind), ctx, undefined, contextAction);

  /** Close; with `back`, focus goes back to the score. */
  const close = (back: boolean) => {
    closeContextMenu();
    if (back) scoreFocus()?.focus({ preventScroll: true });
  };

  // At the pointer, kept on screen (flipped up or left when there is no room).
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = at.x + w + 4 > window.innerWidth ? Math.max(4, at.x - w) : at.x;
    const top = at.y + h + 4 > window.innerHeight ? Math.max(4, Math.min(at.y - h, window.innerHeight - h - 4)) : at.y;
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = 'visible';
    if (at.keyboard) itemsOf(el)[0]?.focus();
    else el.focus({ preventScroll: true });
  }, [at]);

  // A press elsewhere, a scroll of the page or a resize closes it.
  useEffect(() => {
    const away = (e: Event) => {
      if (!ref.current?.contains(e.target as Node)) closeContextMenu();
    };
    const gone = () => closeContextMenu();
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('scroll', away, true);
    window.addEventListener('resize', gone);
    window.addEventListener('blur', gone);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('scroll', away, true);
      window.removeEventListener('resize', gone);
      window.removeEventListener('blur', gone);
    };
  }, []);

  const run = (action: MenuAction) => {
    close(true);
    runAction(action, ctx);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Ctrl / ⌘ shortcuts still work (Undo, Save) and close the menu; every other key stays here.
    if (e.ctrlKey || e.metaKey) return close(false);
    e.stopPropagation();
    // Enter and Space press the item itself.
    if (e.key === 'Enter' || e.key === ' ') return;
    const active = document.activeElement as HTMLElement | null;
    if (e.key === 'Escape' || e.key === 'Tab') close(true);
    else if (e.key === 'ArrowRight' && active?.dataset.sub && active.getAttribute('aria-disabled') !== 'true') setSub({ id: active.dataset.sub, focus: true });
    else if (!moveInMenu(e.currentTarget, e.key) && !e.key.startsWith('Arrow') && !(!e.altKey && typeAhead(e.currentTarget, e.key))) return;
    e.preventDefault();
  };

  return (
    <div
      ref={ref}
      className="menubar-menu ctx-menu"
      role="menu"
      aria-label={LABELS[at.kind]}
      tabIndex={-1}
      style={{ visibility: 'hidden' }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
      onBlur={(e) => {
        if (e.relatedTarget && !ref.current?.contains(e.relatedTarget as Node)) closeContextMenu();
      }}
    >
      <Items nodes={nodes} ctx={ctx} bindings={bindings} run={run} sub={sub} setSub={setSub} prefix="ctx" />
    </div>
  );
}
