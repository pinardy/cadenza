/**
 * The desktop menu bar (the WAI-ARIA menubar pattern), drawn from the table in menuModel.ts.
 *
 * Keys: ← → move between the menus (also with one open); ↓ ↑ Enter Space open one; inside a menu
 * ↑ ↓ Home End move, → opens a submenu (or the next menu), ← closes it (or opens the menu before),
 * a letter goes to the next item starting with it, Esc closes. Alt alone (pressed and let go with no
 * other key; not on a Mac, not while typing) or F10 puts focus on the menu bar, and again takes it
 * back to the score. Once a menu is open, pointing at another title opens that one instead.
 *
 * Keys pressed in the menu bar don't reach the score's shortcuts, apart from Ctrl / ⌘ combinations
 * (Ctrl + S still saves), which close the menu first.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type Ref } from 'react';
import { embedded } from '../env';
import { canSaveInPlace } from '../io/fileAccess';
import { useEditor } from '../state/store';
import { usePencil } from '../state/pencilMarks';
import { useReview } from '../state/review';
import { formatBinding } from './keymap';
import { ariaShortcutFor, hintFor, isMac, useBindings } from './keymapStore';
import { itemsOf, moveInMenu, typeAhead, useMenuKeys, type MenuStart } from './menuKeys';
import { hintIdOf, labelOf, MENUS, runAction, shownItems, type AppActions, type MenuAction, type MenuCtx, type ShownNode, type TopMenu } from './menuModel';
import { commandLayer } from './useShortcuts';

/** The browser's own print shortcut, in the same form as the keymap's hints (Ctrl+P, ⌘P). */
export const PRINT_HINT = formatBinding({ key: 'p', ctrl: true }, { mac: isMac, compact: true });

/** What the menu items read: subscribed only while a menu (or the command search) is open. */
export function useMenuCtx(app: AppActions): MenuCtx {
  const s = useEditor((x) => x);
  const timeline = useReview((r) => r.timeline);
  const on = usePencil((p) => p.on);
  const hidden = usePencil((p) => p.hidden);
  const print = usePencil((p) => p.print);
  const partsInScore = usePencil((p) => p.partsInScore);
  const layer = useMemo(() => commandLayer(app.help), [app.help]);
  return { s, timeline, pencil: { on, hidden, print, partsInScore }, app, layer, embedded, saveInPlace: canSaveInPlace() };
}

/** The score, where focus goes back to when nothing else should have it. */
export const scoreFocus = () => document.querySelector<HTMLElement>('.sheet-inner');

/**
 * A real move of the mouse: a menu opened from the keyboard under a resting pointer must not take
 * the highlight to the item that happens to be under it.
 */
let lastPointer = '';
function moved(e: PointerEvent<HTMLElement>): boolean {
  const at = `${e.clientX},${e.clientY}`;
  if (e.pointerType !== 'mouse' || at === lastPointer) return false;
  lastPointer = at;
  return true;
}

const isTyping = (el: EventTarget | null) => {
  const t = el as HTMLElement | null;
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
};

export function MenuBar({ app }: { app: AppActions }) {
  const [open, setOpen] = useState<{ id: string; start: MenuStart } | null>(null);
  const [current, setCurrent] = useState(0);
  const bar = useRef<HTMLDivElement>(null);
  /** Where focus was before it came to the menu bar: it goes back there afterwards. */
  const before = useRef<HTMLElement | null>(null);

  const tops = () => (bar.current ? [...bar.current.querySelectorAll<HTMLElement>('.menubar-top')] : []);
  const focusTop = (i: number): number => {
    const j = ((i % MENUS.length) + MENUS.length) % MENUS.length;
    setCurrent(j);
    tops()[j]?.focus();
    return j;
  };
  const openMenu = (id: string | null, start: MenuStart = 'first') => {
    setOpen(id ? { id, start } : null);
    if (id) setCurrent(MENUS.findIndex((m) => m.id === id));
  };
  /** Close the menus and give focus back. */
  const leave = () => {
    setOpen(null);
    const back = before.current?.isConnected && !bar.current?.contains(before.current) ? before.current : scoreFocus();
    before.current = null;
    back?.focus({ preventScroll: true });
  };
  const leaveRef = useRef(leave);
  useEffect(() => {
    leaveRef.current = leave;
  });

  // A press outside closes the menu.
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  }, [open]);

  // Alt alone, or F10: to the menu bar and back.
  useEffect(() => {
    let alone = false;
    const toggle = () => {
      if (document.querySelector('dialog[open]')) return false;
      if (bar.current?.contains(document.activeElement)) leaveRef.current();
      else bar.current?.querySelector<HTMLElement>('.menubar-top[tabindex="0"]')?.focus();
      return true;
    };
    const down = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Alt') {
        if (!e.repeat) alone = !e.ctrlKey && !e.metaKey && !e.shiftKey;
        return;
      }
      alone = false;
      if (e.key === 'F10' && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && toggle()) e.preventDefault();
    };
    const up = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Alt' || !alone) return;
      alone = false;
      // Not on a Mac (Option types characters), and not while typing lyrics or a title.
      if (isMac || isTyping(e.target)) return;
      // Firefox would show its own menu bar.
      if (toggle()) e.preventDefault();
    };
    const reset = () => {
      alone = false;
    };
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', reset, true);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', down, true);
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('pointerdown', reset, true);
      window.removeEventListener('blur', reset);
    };
  }, []);

  return (
    <div
      className="menubar"
      role="menubar"
      aria-label="Menu bar"
      ref={bar}
      onFocus={(e) => {
        if (!bar.current?.contains(e.relatedTarget as Node | null)) before.current = e.relatedTarget as HTMLElement | null;
      }}
      onBlur={(e) => {
        if (!bar.current?.contains(e.relatedTarget as Node | null)) setOpen(null);
      }}
      onKeyDown={(e) => {
        // Ctrl / ⌘ shortcuts still work (Save, Undo); every other key stays in the menus.
        if (e.ctrlKey || e.metaKey) setOpen(null);
        else e.stopPropagation();
      }}
    >
      {MENUS.map((menu, i) => (
        <MenuSlot
          key={menu.id}
          menu={menu}
          app={app}
          tabbable={i === current}
          open={open?.id === menu.id}
          start={open?.id === menu.id ? open.start : undefined}
          anyOpen={!!open}
          onOpen={openMenu}
          onMove={(dir, andOpen) => {
            const j = focusTop(i + dir);
            if (andOpen) openMenu(MENUS[j].id, andOpen);
          }}
          onEnds={(last) => focusTop(last ? MENUS.length - 1 : 0)}
          onLeave={leave}
        />
      ))}
    </div>
  );
}

interface SlotProps {
  menu: TopMenu;
  app: AppActions;
  tabbable: boolean;
  open: boolean;
  start?: MenuStart;
  anyOpen: boolean;
  onOpen: (id: string | null, start?: MenuStart) => void;
  /** Go to the menu before or after; open it (focus where `andOpen` says) when given. */
  onMove: (dir: 1 | -1, andOpen?: MenuStart) => void;
  onEnds: (last: boolean) => void;
  onLeave: () => void;
}

function MenuSlot({ menu, app, tabbable, open, start, anyOpen, onOpen, onMove, onEnds, onLeave }: SlotProps) {
  const keys = useMenuKeys(open, (o) => onOpen(o ? menu.id : null), start);

  const onButtonKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    const move: Record<string, () => void> = {
      ArrowDown: () => (open && keys.menu.current ? moveInMenu(keys.menu.current, 'Home') : onOpen(menu.id, 'first')),
      ArrowUp: () => (open && keys.menu.current ? moveInMenu(keys.menu.current, 'End') : onOpen(menu.id, 'last')),
      ArrowRight: () => onMove(1, anyOpen ? 'none' : undefined),
      ArrowLeft: () => onMove(-1, anyOpen ? 'none' : undefined),
      Home: () => onEnds(false),
      End: () => onEnds(true),
      Escape: () => (open ? onOpen(null) : onLeave()),
    };
    if (!move[e.key]) return;
    e.preventDefault();
    move[e.key]();
  };

  return (
    <div className="menubar-slot" role="none">
      <button
        ref={keys.button}
        type="button"
        role="menuitem"
        className={`menubar-top${open ? ' is-open' : ''}`}
        tabIndex={tabbable ? 0 : -1}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? `menubar-${menu.id}` : undefined}
        onClick={(e) => {
          if (open) return onOpen(null);
          e.currentTarget.focus();
          // A click opens the menu without picking an item; Enter or Space goes to its first item.
          onOpen(menu.id, e.detail === 0 ? 'first' : 'none');
        }}
        onPointerMove={(e) => {
          if (anyOpen && !open && moved(e)) {
            e.currentTarget.focus();
            onOpen(menu.id, 'none');
          }
        }}
        onKeyDown={onButtonKeyDown}
      >
        {menu.label}
      </button>
      {open && (
        <OpenMenu
          menu={menu}
          app={app}
          menuRef={keys.menu}
          onMenuKeyDown={keys.onMenuKeyDown}
          onMove={(dir) => onMove(dir, 'first')}
          onDone={onLeave}
        />
      )}
    </div>
  );
}

interface OpenMenuProps {
  menu: TopMenu;
  app: AppActions;
  menuRef: Ref<HTMLDivElement>;
  onMenuKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
  onMove: (dir: 1 | -1) => void;
  onDone: () => void;
}

/** An open menu: reads the editor while it is open, to enable, check and name its items. */
function OpenMenu({ menu, app, menuRef, onMenuKeyDown, onMove, onDone }: OpenMenuProps) {
  const ctx = useMenuCtx(app);
  const bindings = useBindings();
  const [sub, setSub] = useState<{ id: string; focus: boolean } | null>(null);
  const nodes = shownItems(menu.items, ctx);

  const run = (action: MenuAction) => {
    onDone();
    runAction(action, ctx);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const active = document.activeElement as HTMLElement | null;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      if (active?.dataset.sub && active.getAttribute('aria-disabled') !== 'true') setSub({ id: active.dataset.sub, focus: true });
      else onMove(1);
      return;
    }
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      onMove(-1);
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && typeAhead(e.currentTarget, e.key)) {
      e.preventDefault();
      return;
    }
    onMenuKeyDown(e);
  };

  return (
    <div className="menubar-menu" role="menu" id={`menubar-${menu.id}`} aria-label={menu.label} ref={menuRef} onKeyDown={onKeyDown}>
      <Items nodes={nodes} ctx={ctx} bindings={bindings} run={run} sub={sub} setSub={setSub} prefix={menu.id} />
    </div>
  );
}

interface ItemsProps {
  nodes: ShownNode[];
  ctx: MenuCtx;
  bindings: ReturnType<typeof useBindings>;
  run: (action: MenuAction) => void;
  /** The submenu open in this menu (submenus go one level deep). */
  sub?: { id: string; focus: boolean } | null;
  setSub?: (sub: { id: string; focus: boolean } | null) => void;
  prefix: string;
}

/** A menu's items and their submenus (the right-click menu, ContextMenu.tsx, draws its items with it too). */
export function Items({ nodes, ctx, bindings, run, sub, setSub, prefix }: ItemsProps) {
  return (
    <>
      {nodes.map((n, i) => {
        if (n.kind === 'sep') return <div key={`sep${i}`} role="separator" className="menubar-sep" />;
        if (n.kind === 'sub') {
          const id = `${prefix}-${n.sub.sub}`;
          const shown = sub?.id === n.sub.sub;
          return (
            <div key={id} className="menubar-subwrap" role="none">
              <button
                type="button"
                role="menuitem"
                id={id}
                tabIndex={-1}
                className={`menubar-item menubar-subhead${shown ? ' is-open' : ''}`}
                aria-haspopup="menu"
                aria-expanded={shown}
                data-sub={n.sub.sub}
                onClick={(e) => setSub?.(shown ? null : { id: n.sub.sub, focus: e.detail === 0 })}
                onPointerMove={(e) => {
                  if (!moved(e)) return;
                  if (document.activeElement !== e.currentTarget) e.currentTarget.focus({ preventScroll: true });
                  if (!shown) setSub?.({ id: n.sub.sub, focus: false });
                }}
              >
                <span className="menubar-check" aria-hidden="true" />
                <span className="menubar-label">{n.sub.label}</span>
                <span className="menubar-chevron" aria-hidden="true">
                  ›
                </span>
              </button>
              {shown && <SubMenu triggerId={id} nodes={n.items} ctx={ctx} bindings={bindings} run={run} focusFirst={sub.focus} onClose={() => setSub?.(null)} />}
            </div>
          );
        }
        return <Item key={n.action.id} action={n.action} ctx={ctx} bindings={bindings} run={run} onHover={() => setSub?.(null)} />;
      })}
    </>
  );
}

function Item({ action, ctx, bindings, run, onHover }: { action: MenuAction; ctx: MenuCtx; bindings: ReturnType<typeof useBindings>; run: (a: MenuAction) => void; onHover: () => void }) {
  const why = action.disabled?.(ctx) ?? null;
  const checked = action.checked?.(ctx);
  const hintId = hintIdOf(action);
  const hint = action.hintText === 'print' ? PRINT_HINT : hintId ? hintFor(bindings, hintId) : undefined;
  return (
    <button
      type="button"
      role={checked === undefined ? 'menuitem' : action.radio ? 'menuitemradio' : 'menuitemcheckbox'}
      aria-checked={checked}
      aria-disabled={why ? true : undefined}
      aria-keyshortcuts={hintId ? ariaShortcutFor(bindings, hintId) : undefined}
      tabIndex={-1}
      className="menubar-item"
      title={why ?? action.detail}
      data-action={action.id}
      onClick={() => {
        if (!why) run(action);
      }}
      onPointerMove={(e) => {
        if (!moved(e) || document.activeElement === e.currentTarget) return;
        e.currentTarget.focus({ preventScroll: true });
        onHover();
      }}
    >
      <span className="menubar-check" aria-hidden="true">
        {checked ? (action.radio ? '●' : '✓') : ''}
      </span>
      <span className="menubar-label">{labelOf(action, ctx)}</span>
      {hint && <span className="menubar-hint">{hint}</span>}
    </button>
  );
}

interface SubMenuProps {
  triggerId: string;
  nodes: ShownNode[];
  ctx: MenuCtx;
  bindings: ReturnType<typeof useBindings>;
  run: (a: MenuAction) => void;
  focusFirst: boolean;
  onClose: () => void;
}

/** A submenu beside its item (fixed, so the scrolling menu around it doesn't clip it). */
function SubMenu({ triggerId, nodes, ctx, bindings, run, focusFirst, onClose }: SubMenuProps) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const trigger = document.getElementById(triggerId);
    if (!el || !trigger) return;
    const r = trigger.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = r.right + w + 4 > window.innerWidth ? Math.max(4, r.left - w) : r.right;
    const top = Math.max(4, Math.min(r.top - 5, window.innerHeight - h - 4));
    el.style.left = `${left}px`;
    el.style.top = `${top}px`;
    el.style.visibility = 'visible';
    if (focusFirst) itemsOf(el)[0]?.focus();
  }, [triggerId, focusFirst]);

  const back = () => {
    onClose();
    document.getElementById(triggerId)?.focus();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (moveInMenu(e.currentTarget, e.key)) {
      // Moved.
    } else if (e.key === 'ArrowLeft' || e.key === 'Escape') {
      back();
    } else if (e.key === 'Enter' || e.key === ' ') {
      // The item's own click.
      e.stopPropagation();
      return;
    } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      typeAhead(e.currentTarget, e.key);
    } else return;
    e.preventDefault();
    e.stopPropagation();
  };

  return (
    <div ref={ref} className="menubar-menu menubar-submenu" role="menu" aria-labelledby={triggerId} onKeyDown={onKeyDown} style={{ visibility: 'hidden' }}>
      <Items nodes={nodes} ctx={ctx} bindings={bindings} run={run} prefix={triggerId} />
    </div>
  );
}
