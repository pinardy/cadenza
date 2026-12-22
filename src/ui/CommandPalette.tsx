/**
 * Command search: type a few letters of any command, see its shortcut, press Enter to run it.
 * Loaded the first time it opens (Ctrl + /, Help → Search commands…, or the toolbar's search button).
 *
 * A combobox with a listbox (aria-activedescendant): focus stays in the field while ↑ ↓ move the
 * highlighted command. Commands that can't run now stay listed, greyed, with the reason.
 */
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { closeCommandSearch, searchCommands } from './commandSearch';
import { hintFor, PRINT_HINT, useBindings } from './keymapStore';
import { useMenuCtx } from './MenuBar';
import { restoreFocus } from './Modal';
import { paletteEntries, runAction, type AppActions, type PaletteEntry } from './menuModel';
import { menuIcon } from './menuIcons';

export function CommandPalette({ app }: { app: AppActions }) {
  const ref = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const ctx = useMenuCtx(app);
  const bindings = useBindings();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const base = useId();
  const entries = useMemo(() => paletteEntries(ctx, (id) => hintFor(bindings, id), PRINT_HINT), [ctx, bindings]);
  const found = useMemo(() => searchCommands(entries, query), [entries, query]);
  const at = Math.min(active, Math.max(0, found.length - 1));
  const optionId = (i: number) => `${base}-opt-${i}`;

  useEffect(() => {
    const el = ref.current;
    // Focus goes back where it was, unless that was the menu bar or the toolbar: then to the score.
    const was = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const opener = was?.closest('.menubar, .topbar') ? null : was;
    if (el && !el.open) el.showModal();
    return () => restoreFocus(opener);
  }, []);

  // Keep the highlighted command in view.
  useEffect(() => {
    list.current?.querySelector(`#${CSS.escape(optionId(at))}`)?.scrollIntoView({ block: 'nearest' });
  });

  const run = (e: PaletteEntry | undefined) => {
    if (!e || e.disabled) return;
    closeCommandSearch();
    runAction(e.action, ctx);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    const last = found.length - 1;
    const to: Record<string, number> = { ArrowDown: at + 1 > last ? 0 : at + 1, ArrowUp: at - 1 < 0 ? last : at - 1, PageDown: Math.min(last, at + 8), PageUp: Math.max(0, at - 8) };
    if (e.key in to) {
      e.preventDefault();
      setActive(Math.max(0, to[e.key]));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(found[at]);
    }
  };

  const current = found[at];
  return (
    <dialog
      ref={ref}
      className="palette"
      aria-label="Search commands"
      onClose={closeCommandSearch}
      onClick={(e) => {
        if (e.target === ref.current) closeCommandSearch();
      }}
    >
      <div className="palette-body">
        <input
          className="palette-input"
          type="text"
          role="combobox"
          aria-label="Search commands"
          aria-expanded="true"
          aria-controls={`${base}-list`}
          aria-autocomplete="list"
          aria-activedescendant={current ? optionId(at) : undefined}
          placeholder="Search commands…"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <ul ref={list} className="palette-list" role="listbox" id={`${base}-list`} aria-label="Commands">
          {found.map((e, i) => (
            <li
              key={e.id}
              id={optionId(i)}
              role="option"
              aria-selected={i === at}
              aria-disabled={e.disabled ? true : undefined}
              className={`palette-option${i === at ? ' is-active' : ''}${e.disabled ? ' is-disabled' : ''}`}
              title={e.disabled ?? undefined}
              onPointerMove={() => i !== at && setActive(i)}
              onClick={() => run(e)}
            >
              <span className="menubar-icon palette-icon" aria-hidden="true">
                {menuIcon(e.id) ?? menuIcon(e.id.replace(/^key\./, ''))}
              </span>
              <span className="palette-label">{e.label}</span>
              <span className="palette-path">{e.disabled ? e.disabled : e.path}</span>
              {e.hint && <kbd className="palette-hint">{e.hint}</kbd>}
            </li>
          ))}
        </ul>
        {!found.length && <p className="palette-empty">No command matches “{query}”.</p>}
        <p className="visually-hidden" role="status">
          {query ? `${found.length} command${found.length === 1 ? '' : 's'}` : ''}
        </p>
      </div>
    </dialog>
  );
}
