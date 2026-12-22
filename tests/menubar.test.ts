import { describe, expect, it } from 'vitest';
import { exampleScore } from '../src/model/example';
import { firstSelection } from '../src/model/score';
import { store } from '../src/state/store';
import { searchCommands, type SearchEntry } from '../src/ui/commandSearch';
import { COMMAND_BY_ID, COMMANDS, type CommandLayer } from '../src/ui/keymap';
import { ACTION_LIST, ACTIONS, MENUS, menuIds, paletteEntries, type MenuCtx } from '../src/ui/menuModel';

const noop = () => undefined;

function ctx(): MenuCtx {
  const score = exampleScore();
  return {
    s: { ...store.get(), score, selection: firstSelection(score) },
    timeline: false,
    pencil: { on: false, hidden: false, print: true, partsInScore: false },
    app: { newScore: noop, setup: noop, help: noop, library: noop, practice: noop, transpose: noop, keys: noop, film: noop, mixer: noop, exportDialog: noop, news: noop },
    layer: {} as CommandLayer,
    embedded: false,
    saveInPlace: false,
  };
}

describe('menu bar table', () => {
  it('names each item once, and every item is a keymap command or an action that runs', () => {
    const ids = menuIds();
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
    expect(ids.filter((id) => !ACTIONS.has(id))).toEqual([]);
    expect(new Set(ACTION_LIST.map((a) => a.id)).size).toBe(ACTION_LIST.length);
    for (const a of ACTION_LIST) {
      expect(a.run || (a.cmd && COMMAND_BY_ID.has(a.cmd)), a.id).toBeTruthy();
      if (a.hint) expect(COMMAND_BY_ID.has(a.hint), a.id).toBe(true);
    }
    // No item is left out of the menus.
    expect(ACTION_LIST.map((a) => a.id).filter((id) => !ids.includes(id))).toEqual([]);
    expect(MENUS.map((m) => m.label)).toEqual(['File', 'Edit', 'View', 'Notes', 'Notations', 'Text', 'Play', 'Layout', 'Review', 'Help']);
  });

  it('gives every menu its own access letter, one from its name', () => {
    const letters = MENUS.map((m) => m.access.toLowerCase());
    expect(new Set(letters).size).toBe(MENUS.length);
    for (const m of MENUS) expect(m.access.length === 1 && m.label.toLowerCase().includes(m.access.toLowerCase()), m.label).toBe(true);
  });

  it('the command search lists every keymap command', () => {
    const entries = paletteEntries(ctx(), () => undefined);
    const reached = new Set(entries.map((e) => e.action.cmd));
    expect(COMMANDS.filter((c) => !reached.has(c.id)).map((c) => c.id)).toEqual([]);
    expect(new Set(entries.map((e) => e.id)).size).toBe(entries.length);
  });
});

describe('command search', () => {
  const e = (label: string, terms = '', path = 'View', disabled: string | null = null): SearchEntry => ({ id: label, label, path, terms, disabled });
  const entries = [e('Zoom out'), e('Eighth note', 'duration quaver', 'Notes › Duration'), e('Zoom in', 'bigger'), e('Redo', '', 'Edit', 'Nothing to redo.'), e('Zoom to 100%')];
  const labels = (q: string) => searchCommands(entries, q).map((x) => x.label);

  it('finds labels, synonyms and paths, best match first', () => {
    expect(labels('zoom in')[0]).toBe('Zoom in');
    expect(labels('in zoom')[0]).toBe('Zoom in');
    expect(labels('quaver')).toEqual(['Eighth note']);
    expect(labels('duration')).toEqual(['Eighth note']);
    expect(labels('redo')).toEqual(['Redo']);
  });

  it('falls back to letters in order, and lists everything for no query', () => {
    expect(labels('zmin')).toEqual(['Zoom in']);
    expect(labels('')).toEqual(entries.map((x) => x.label));
    expect(labels('xylophone')).toEqual([]);
  });
});
