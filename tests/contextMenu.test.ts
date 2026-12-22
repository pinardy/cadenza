import { describe, expect, it } from 'vitest';
import { exampleScore } from '../src/model/example';
import { firstSelection } from '../src/model/score';
import { store } from '../src/state/store';
import type { CommandLayer } from '../src/ui/keymap';
import { closeContextMenu, contextAction, contextMenuAt, contextNodes, selectionKind, type ContextKind } from '../src/ui/contextMenuModel';
import { shownItems, type MenuCtx, type ShownNode } from '../src/ui/menuModel';

const noop = () => undefined;

function ctx(desktop: boolean): MenuCtx {
  const score = exampleScore();
  return {
    s: { ...store.get(), score, selection: firstSelection(score) },
    timeline: false,
    pencil: { on: false, hidden: false, print: true, partsInScore: false },
    app: { newScore: noop, setup: noop, help: noop, library: noop, practice: noop, transpose: noop, keys: noop, film: noop, mixer: noop, exportDialog: noop, news: noop, properties: desktop ? { shown: true, toggle: noop } : undefined },
    layer: {} as CommandLayer,
    embedded: false,
    saveInPlace: false,
  };
}

/** The shown items, top level only: ids, and submenus by label. */
const shown = (kind: ContextKind, desktop = true) =>
  shownItems(contextNodes(kind), ctx(desktop), undefined, contextAction).map((n: ShownNode) => (n.kind === 'item' ? n.action.id : n.kind === 'sub' ? n.sub.label : '-'));

describe('right-click menu', () => {
  it('offers the commands for what was clicked, ending with Properties on desktop', () => {
    const note = shown('note');
    expect(note).toEqual(expect.arrayContaining(['cut', 'copy', 'paste', 'delete', 'tie', 'slur', 'Add to chord', 'edit.transpose', 'Accidental', 'Articulation']));
    expect(note.at(-1)).toBe('ctx.properties');
    expect(shown('bar')).toEqual(expect.arrayContaining(['edit.insertBar', 'edit.deleteBar', 'notations.time', 'notations.key']));
    expect(shown('rest')).not.toContain('tie');
    // A mark that isn't text (none is selected here) has no Edit text.
    expect(shown('mark')).toEqual(['resetPosition', 'delete', '-', 'ctx.properties']);
    // Off the desktop layout there is no Properties panel.
    expect(shown('note', false)).not.toContain('ctx.properties');
    expect(shown('note', false).at(-1)).not.toBe('-');
  });

  it('names what is selected, for Shift + F10', () => {
    const s = ctx(true).s;
    expect(selectionKind({ ...s, item: 'dyn:e1' })).toBe('mark');
    expect(selectionKind({ ...s, selection: null })).toBeNull();
    expect(['note', 'chord', 'rest']).toContain(selectionKind(s));
  });

  it('opens for the selection on Shift + F10 without the menu mounted (Firefox and Safari send no contextmenu)', () => {
    const score = exampleScore();
    store.set({ score, selection: firstSelection(score), range: null, item: null, freeText: null });
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F10', shiftKey: true }));
    expect(contextMenuAt()).toMatchObject({ kind: 'note', keyboard: true });
    closeContextMenu();
  });
});
