/**
 * The right-click menu on the score, as data. It is made of the menu bar's own items (menuModel.ts),
 * so each command, its shortcut hint and why it can't run now are written once, plus three items
 * only this menu has: Edit text, Properties and the Delete of a mark.
 */
import { findOwner, parseItemKey } from '../model/offsets';
import { editFreeText, ITEM_TEXT_KINDS, select, startText, toggleProperties, toggleSidePanel } from '../state/commands';
import { store, type EditorState } from '../state/store';
import { ACTIONS, MENUS, SEP, type MenuAction, type MenuCtx, type MenuNode, type SubMenu } from './menuModel';

import type { ContextKind } from './contextMenuState';

export * from './contextMenuState';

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
const NOTE = [...CLIPBOARD, SEP, 'tie', 'slur', sub('chordLetters'), 'reinput', 'edit.transpose', SEP, sub('accidentals'), sub('articulations'), sub('stemsBeams')];

/** The items for what was clicked, ending with Properties (left out off the desktop layout). */
export function contextNodes(kind: ContextKind): MenuNode[] {
  const body: Record<ContextKind, MenuNode[]> = {
    note: NOTE,
    chord: NOTE,
    rest: [...CLIPBOARD, SEP, sub('letters'), sub('values'), sub('barRepeats'), SEP, 'edit.insertBar', 'edit.insertBars', 'edit.deleteBar'],
    bar: ['edit.insertBar', 'addBar', 'edit.insertBars', 'edit.deleteBar', SEP, 'notations.time', 'notations.key', sub('barlines'), sub('barRepeats'), SEP, 'layout.systemBreak', 'layout.pageBreak'],
    mark: ['ctx.editText', 'resetPosition', 'delete'],
    text: ['ctx.editText', 'resetPosition', 'delete'],
    range: [...CLIPBOARD, SEP, 'tie', 'slur', sub('articulations'), sub('stemsBeams'), SEP, 'edit.transpose', 'courtesyAccidental', sub('arrange'), sub('barRepeats'), 'reinput', 'resetPosition'],
  };
  return [...body[kind], SEP, 'ctx.properties'];
}
