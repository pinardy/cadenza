/**
 * Filters (Edit > Filter): the dialog that picks what to select, and the bar that shows the filtered
 * selection with what can be done to it ("12 dynamics selected · Delete · Clear").
 */
import { useState, type FormEvent } from 'react';
import { copiesAsLine, FILTER_GROUPS, picksNotes, type FilterCategory, type FilterSpec } from '../model/filters';
import { pitchLabel, spellMidi } from '../model/pitch';
import { rangeLabel } from '../model/range';
import type { Articulation, NoteHead } from '../model/types';
import {
  articulateFilteredSelection,
  clearFilter,
  closeFilter,
  copyFilteredLine,
  deleteFilteredSelection,
  nudgeFiltered,
  openFilter,
  runFilter,
} from '../state/commands';
import { useEditor } from '../state/store';
import { touch } from './guide';
import { hintFor, useBindings } from './keymapStore';
import { useMenuKeys } from './menuKeys';
import { Modal } from './Modal';

const ARTICS: [Articulation, string][] = [
  ['staccato', 'Staccato'],
  ['tenuto', 'Tenuto'],
  ['accent', 'Accent'],
  ['marcato', 'Marcato'],
  ['fermata', 'Fermata'],
  ['trill', 'Trill'],
  ['upbow', 'Up-bow'],
  ['downbow', 'Down-bow'],
  ['mordent', 'Mordent'],
  ['turn', 'Turn'],
];

const HEADS: [NoteHead | 'normal', string][] = [
  ['normal', 'Normal'],
  ['x', 'Cross'],
  ['circle-x', 'Circled cross'],
  ['diamond', 'Diamond'],
  ['slash', 'Slash'],
  ['triangle', 'Triangle'],
];

/** MIDI notes offered for the pitch range: C1 to C8. */
const PITCHES = Array.from({ length: 85 }, (_, i) => 24 + i);

/** The filter last run (this visit), offered again next time. */
let last: FilterSpec = { categories: ['dynamics'], low: 60, high: 72, head: 'normal' };

export function FilterHost() {
  const open = useEditor((s) => s.filterDialog);
  return open ? <FilterDialog /> : null;
}

function FilterDialog() {
  const [spec, setSpec] = useState<FilterSpec>(last);
  const scope = useEditor((s) => s.range ?? s.filtered?.range ?? null);
  const score = useEditor((s) => s.score);
  const has = (c: FilterCategory) => spec.categories.includes(c);
  const toggle = (c: FilterCategory) =>
    setSpec((s) => ({ ...s, categories: s.categories.includes(c) ? s.categories.filter((x) => x !== c) : [...s.categories, c] }));
  const where = scope ? `${rangeLabel(scope, score)}, ${scope.partIds.length === 1 ? 'one staff' : `${scope.partIds.length} staves`}` : 'The whole score';

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!spec.categories.length) return;
    last = spec;
    runFilter(spec);
  }

  const name = (m: number) => pitchLabel(spellMidi(m, 0));
  return (
    <Modal title="Filter" onClose={closeFilter}>
      <form className="form filter-form" onSubmit={submit}>
        <p className="setup-note">{where}: select only what is ticked. Note choices narrow each other; marks and text add up.</p>
        {FILTER_GROUPS.map((g) => (
          <fieldset key={g.label} className="chips filter-group">
            <legend>{g.label}</legend>
            {g.items.map((item) => (
              <label key={item.id} className={`chip${has(item.id) ? ' is-on' : ''}`}>
                <input type="checkbox" checked={has(item.id)} onChange={() => toggle(item.id)} />
                {item.label}
              </label>
            ))}
          </fieldset>
        ))}
        {(has('pitch') || has('notehead') || has('articulations')) && (
          <div className="form-grid">
            {has('pitch') && (
              <>
                <label className="labelled">
                  <span>Lowest note</span>
                  <select className="field" value={spec.low ?? 60} onChange={(e) => setSpec({ ...spec, low: Number(e.target.value) })}>
                    {PITCHES.map((m) => (
                      <option key={m} value={m}>
                        {name(m)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="labelled">
                  <span>Highest note</span>
                  <select className="field" value={spec.high ?? 72} onChange={(e) => setSpec({ ...spec, high: Number(e.target.value) })}>
                    {PITCHES.map((m) => (
                      <option key={m} value={m}>
                        {name(m)}
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {has('notehead') && (
              <label className="labelled">
                <span>Notehead</span>
                <select className="field" value={spec.head ?? 'normal'} onChange={(e) => setSpec({ ...spec, head: e.target.value as NoteHead | 'normal' })}>
                  {HEADS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {has('articulations') && (
              <label className="labelled">
                <span>Articulation</span>
                <select
                  className="field"
                  value={spec.articulation ?? ''}
                  onChange={(e) => setSpec({ ...spec, articulation: (e.target.value || undefined) as Articulation | undefined })}
                >
                  <option value="">Any</option>
                  {ARTICS.map(([id, label]) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
        {has('pitch') && (spec.low ?? 60) > (spec.high ?? 72) && <p className="form-error">The lowest note is above the highest.</p>}
        <div className="row end">
          <button type="button" className="btn" onClick={closeFilter}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!spec.categories.length || (has('pitch') && (spec.low ?? 60) > (spec.high ?? 72))}>
            Select
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** The filtered selection, over the keypad where the passage bar sits. */
export function FilterBar() {
  const filtered = useEditor((s) => s.filtered);
  const bindings = useBindings();
  const [artics, setArtics] = useState(false);
  const articKeys = useMenuKeys(artics, setArtics);
  if (!filtered) return null;
  const notes = picksNotes(filtered.spec) || filtered.spec.categories.includes('graces');
  const hint = (id: string) => (touch ? '' : hintFor(bindings, id));
  const button = (label: string, action: () => void, title?: string, extra = '') => (
    <button type="button" className={`range-btn${extra}`} title={title ?? label} onClick={action}>
      {label}
    </button>
  );
  return (
    <div className="range-bar filter-bar" role="toolbar" aria-label="Filtered selection">
      <span className="filter-count" role="status">
        {filtered.label} selected
      </span>
      {button('Delete', deleteFilteredSelection, `Delete just these${hint('delete') ? ` (${hint('delete')})` : ''}`)}
      {notes && button('↑', () => nudgeFiltered(1), 'Move the filtered notes up a step')}
      {notes && button('↓', () => nudgeFiltered(-1), 'Move the filtered notes down a step')}
      {copiesAsLine(filtered.spec) && button('Copy line', copyFilteredLine, 'Copy the filtered notes as one line, to paste on another staff', ' is-wide')}
      {picksNotes(filtered.spec) && (
        <div className="range-arrange">
          <button ref={articKeys.button} type="button" className="range-btn" aria-haspopup="menu" aria-expanded={artics} onClick={() => setArtics(!artics)} onKeyDown={articKeys.onButtonKeyDown}>
            Artic.
          </button>
          {artics && (
            <div className="menu range-arrange-menu" role="menu" aria-label="Articulation" ref={articKeys.menu} onKeyDown={articKeys.onMenuKeyDown}>
              {ARTICS.slice(0, 6).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className="menu-item"
                  onClick={() => {
                    setArtics(false);
                    articulateFilteredSelection(id);
                  }}
                >
                  <span>{label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {button('Filter…', openFilter, 'Filter again')}
      {button('Clear', clearFilter, 'Clear the filtered selection (Esc)', ' is-quiet')}
    </div>
  );
}
