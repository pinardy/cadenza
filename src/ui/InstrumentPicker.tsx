/**
 * Choosing instruments for a new score: the chosen ones as removable chips, a search field, and every
 * instrument under its family heading (src/model/instruments.ts), folded until opened or searched.
 */
import { useId, useState } from 'react';
import { instrumentsByFamily, type Family } from '../model/instruments';
import { soundsHint } from '../model/written';
import { Icon } from './icons';

/** Lower case, with ♭ and ♯ spelt so "clarinet in bb" finds Clarinet in B♭. */
const fold = (s: string) => s.toLowerCase().replace(/♭/g, 'b').replace(/♯/g, '#');

export function InstrumentPicker({ chosen, onToggle }: { chosen: string[]; onToggle: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Family[]>([]);
  const baseId = useId();
  const groups = instrumentsByFamily();
  const q = fold(query.trim());
  const shown = q
    ? groups
        .map((g) => ({ ...g, instruments: fold(g.label).includes(q) ? g.instruments : g.instruments.filter((i) => fold(i.name).includes(q) || i.id.includes(q)) }))
        .filter((g) => g.instruments.length)
    : groups;
  const picked = groups.flatMap((g) => g.instruments).filter((i) => chosen.includes(i.id));

  return (
    <fieldset className="inst-picker">
      <legend>Instruments</legend>
      <div className="inst-chosen" aria-live="polite">
        {picked.length ? (
          picked.map((inst) => (
            <button key={inst.id} type="button" className="inst-chosen-chip" aria-label={`Remove ${inst.name}`} title={`Remove ${inst.name}`} onClick={() => onToggle(inst.id)}>
              {inst.name}
              <Icon name="close" size={14} />
            </button>
          ))
        ) : (
          <span className="inst-chosen-none">No instruments chosen yet.</span>
        )}
      </div>
      <label className="inst-search">
        <Icon name="search" size={18} />
        <input
          className="field"
          type="search"
          aria-label="Search instruments"
          placeholder="Search instruments"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            // Enter would submit the dialog: clear the search on Esc first rather than closing it.
            if (e.key === 'Enter') e.preventDefault();
            if (e.key === 'Escape' && query) {
              e.preventDefault();
              e.stopPropagation();
              setQuery('');
            }
          }}
        />
      </label>
      <div className="inst-families">
        {shown.map((group) => {
          const expanded = !!q || open.includes(group.family);
          const count = group.instruments.filter((i) => chosen.includes(i.id)).length;
          const panel = `${baseId}-${group.family}`;
          const head = (
            <>
              <span className="inst-family-label">{group.label}</span>
              <span className="inst-family-note">
                {count > 0 && <span className="inst-family-count">{count} chosen</span>}
                {!q && <span>{group.instruments.length}</span>}
              </span>
            </>
          );
          return (
            <div key={group.family} className={`inst-family${expanded ? ' is-open' : ''}`}>
              {q ? (
                <div className="inst-family-head">{head}</div>
              ) : (
                <button
                  type="button"
                  className="inst-family-head"
                  aria-expanded={expanded}
                  aria-controls={panel}
                  onClick={() => setOpen((o) => (o.includes(group.family) ? o.filter((f) => f !== group.family) : [...o, group.family]))}
                >
                  {head}
                </button>
              )}
              {expanded && (
                <div id={panel} className="chip-group" role="group" aria-label={group.label}>
                  {group.instruments.map((inst) => (
                    <label key={inst.id} className={`chip${chosen.includes(inst.id) ? ' is-on' : ''}`} title={soundsHint(inst.id) ?? undefined}>
                      <input type="checkbox" checked={chosen.includes(inst.id)} onChange={() => onToggle(inst.id)} />
                      {inst.name}
                    </label>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {q && !shown.length && <p className="setup-note">No instrument matches “{query.trim()}”.</p>}
      </div>
    </fieldset>
  );
}
