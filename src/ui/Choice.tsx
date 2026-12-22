import { useId, type ReactNode } from 'react';

/** Pick one of a few: a row of chips. */
export function Choice<T extends string | number>({ legend, value, options, onChange }: { legend: string; value: T; options: { id: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  // One name for the group: the arrow keys move between its options, as in any radio group.
  const name = useId();
  return (
    <fieldset className="chips">
      <legend>{legend}</legend>
      {options.map((o) => (
        <label key={String(o.id)} className={`chip${value === o.id ? ' is-on' : ''}${o.disabled ? ' is-disabled' : ''}`}>
          <input type="radio" name={name} checked={value === o.id} disabled={o.disabled} onChange={() => onChange(o.id)} />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}

/** Turn one thing on or off: a chip. */
export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className={`chip${checked ? ' is-on' : ''}`}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}
