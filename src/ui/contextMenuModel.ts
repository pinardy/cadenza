/**
 * The right-click menu on the score, as data. It is made of the menu bar's own items (menuModel.ts),
 * so each command, its shortcut hint and why it can't run now are written once, plus three items
 * only this menu has: Edit text, Properties and the Delete of a mark.
 */
import { findOwner, parseItemKey } from '../model/offsets';
import { locate } from '../model/score';
import { editFreeText, ITEM_TEXT_KINDS, select, startText, toggleProperties, toggleSidePanel } from '../state/commands';
import { store, type EditorState } from '../state/store';
import { ACTIONS, MENUS, SEP, type MenuAction, type MenuCtx, type MenuNode, type SubMenu } from './menuModel';

/** What was right-clicked (or is selected, for Shift + F10). */
export type ContextKind = 'note' | 'chord' | 'rest' | 'bar' | 'mark' | 'text' | 'range';

/** A text mark's kind and the note it belongs to, when the selected mark is text that can be typed. */
function textItem(s: EditorState) {
  const item = parseItemKey(s.item);
  const kind = item && ITEM_TEXT_KINDS[item.group];
  const owner = item && kind ? findOwner(s.score, item.owner) : null;
  return kind && owner?.kind === 'event' ? { kind, sel: { partId: owner.partId, eventId: owner.ev.id } } : null;
}

/** Show the Properties panel (and the side panel it lives in), then put focus in it. */
export function focusProperties(): void {
  if (!store.get().sidePanel) toggleSidePanel();
  toggleProperties(true);
  // The panel loads on demand: wait a few frames for it.
  let tries = 30;
  const tryFocus = () => {
    const el = document.querySelector<HTMLElement>('section.props .props-toggle');
    if (el) el.focus();
    else if (--tries > 0) requestAnimationFrame(tryFocus);
  };
  requestAnimationFrame(tryFocus);
}

/** Items only the right-click menu has. */
export const CONTEXT_ACTIONS: Map<string, MenuAction> = new Map(
  [
    {
      id: 'ctx.editText',
      label: 'Edit text',
      run: (c: MenuCtx) => {
        if (c.s.freeText) return editFreeText(c.s.freeText);
        const t = textItem(c.s);
        if (!t) return;
        select(t.sel);
        startText(t.kind);
      },
      hidden: (c: MenuCtx) => !c.s.freeText && !textItem(c.s),
    },
    { id: 'ctx.properties', label: 'Properties', run: () => focusProperties(), hidden: (c: MenuCtx) => !c.app.properties, detail: 'Show the Properties panel for what is selected' },
  ].map((x) => [x.id, x]),
);

export const contextAction = (id: string): MenuAction | undefined => CONTEXT_ACTIONS.get(id) ?? ACTIONS.get(id);

/** A submenu of the menu bar, by its id (Accidental, Articulation...), shared as it is. */
function sub(id: string): SubMenu {
  const find = (nodes: MenuNode[]): SubMenu | undefined => {
    for (const n of nodes) {
      if (typeof n === 'string') continue;
      const hit = n.sub === id ? n : find(n.items ?? []);
      if (hit) return hit;
    }
    return undefined;
  };
  const found = find(MENUS.flatMap((m) => m.items));
  if (!found) throw new Error(`No submenu ${id}`);
  return found;
}

const CLIPBOARD = ['cut', 'copy', 'paste', 'delete'];
const NOTE = [...CLIPBOARD, SEP, 'tie', 'slur', sub('chordLetters'), 'edit.transpose', SEP, sub('accidentals'), sub('articulations')];

/** The items for what was clicked, ending with Properties (left out off the desktop layout). */
export function contextNodes(kind: ContextKind): MenuNode[] {
  const body: Record<ContextKind, MenuNode[]> = {
    note: NOTE,
    chord: NOTE,
    rest: [...CLIPBOARD, SEP, sub('letters'), sub('values'), SEP, 'edit.insertBar', 'edit.deleteBar'],
    bar: ['edit.insertBar', 'addBar', 'edit.deleteBar', SEP, 'notations.time', 'notations.key', sub('barlines'), SEP, 'layout.systemBreak', 'layout.pageBreak'],
    mark: ['ctx.editText', 'resetPosition', 'delete'],
    text: ['ctx.editText', 'resetPosition', 'delete'],
    range: [...CLIPBOARD, SEP, 'tie', 'slur', sub('articulations'), SEP, 'edit.transpose', sub('arrange'), 'resetPosition'],
  };
  return [...body[kind], SEP, 'ctx.properties'];
}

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
