/**
 * Score templates in the New score dialog: a grid of cards, each with a small picture of its staves
 * (brackets and braces included), its name and a line about it. User templates follow the built-ins
 * and can be deleted; the open score can be kept as one.
 */
import { useState, useSyncExternalStore } from 'react';
import { instrumentById } from '../model/instruments';
import { TEMPLATES, templateStaves, templateSummary, type ScoreTemplate } from '../model/templates';
import { deleteTemplate, onTemplatesChange, saveTemplate, userTemplates } from '../state/templates';
import { store } from '../state/store';

export function useUserTemplates(): ScoreTemplate[] {
  return useSyncExternalStore(onTemplatesChange, () => userTemplates());
}

/** A miniature of the template's staves: five-line staves, brackets on the left, braces for keyboards. */
export function TemplatePreview({ template }: { template: ScoreTemplate }) {
  const W = 56;
  const H = 52;
  if (!template.instruments.length) {
    return (
      <svg className="tmpl-preview" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
        <rect x="14" y="10" width="28" height="32" rx="3" className="tmpl-blank" />
        <path d="M28 20v12M22 26h12" className="tmpl-plus" />
      </svg>
    );
  }
  // One row per staff (tab adds a row), squeezed to fit the box.
  const rows: { bracket?: string; brace?: boolean; tab?: boolean }[] = [];
  for (const ti of template.instruments) {
    const n = ti.oneStaff ? 1 : instrumentById(ti.instrument).staves.length;
    for (let i = 0; i < n; i++) rows.push({ bracket: ti.bracket, brace: n > 1 && i === 0 });
    if (ti.tab === 'with') rows.push({ bracket: ti.bracket, tab: true });
  }
  const pitch = Math.min(12, (H - 6) / rows.length);
  const staffH = pitch * 0.62;
  const top = (H - pitch * rows.length) / 2 + (pitch - staffH) / 2;
  const left = 16;
  const lines: string[] = [];
  rows.forEach((r, i) => {
    const y0 = top + i * pitch;
    const count = rows.length > 10 ? 3 : r.tab ? 6 : 5;
    for (let l = 0; l < count; l++) {
      const y = y0 + (staffH * l) / (count - 1);
      lines.push(`M${left} ${y.toFixed(2)}H${W - 4}`);
    }
  });
  const bottomOf = (i: number) => top + i * pitch + staffH;
  const brackets: { y0: number; y1: number }[] = [];
  rows.forEach((r, i) => {
    if (!r.bracket || rows[i - 1]?.bracket === r.bracket) return;
    let last = i;
    while (rows[last + 1]?.bracket === r.bracket) last++;
    brackets.push({ y0: top + i * pitch, y1: bottomOf(last) });
  });
  const braces = rows.flatMap((r, i) => (r.brace ? [{ y0: top + i * pitch, y1: bottomOf(i + 1) }] : []));
  return (
    <svg className="tmpl-preview" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <path d={lines.join('')} className="tmpl-lines" />
      <path d={`M${left} ${top.toFixed(2)}V${bottomOf(rows.length - 1).toFixed(2)}`} className="tmpl-lines" />
      {brackets.map((b, i) => (
        <path key={`b${i}`} d={`M${left - 3} ${b.y0 - 1}V${b.y1 + 1}M${left - 3} ${b.y0 - 1}h3M${left - 3} ${b.y1 + 1}h3`} className="tmpl-bracket" />
      ))}
      {braces.map((b, i) => (
        <path key={`r${i}`} d={`M${left - 2} ${b.y0}C${left - 7} ${b.y0 + 2} ${left - 2} ${(b.y0 + b.y1) / 2 - 2} ${left - 6} ${(b.y0 + b.y1) / 2}C${left - 2} ${(b.y0 + b.y1) / 2 + 2} ${left - 7} ${b.y1 - 2} ${left - 2} ${b.y1}`} className="tmpl-brace" />
      ))}
    </svg>
  );
}

export function TemplatePicker({ chosen, onChoose }: { chosen: string; onChoose: (t: ScoreTemplate) => void }) {
  const mine = useUserTemplates();
  const [naming, setNaming] = useState<string | null>(null);
  const card = (t: ScoreTemplate) => {
    const on = chosen === t.id;
    const staves = templateStaves(t);
    return (
      <div key={t.id} className={`tmpl-card${on ? ' is-on' : ''}`}>
        <button type="button" className="tmpl-choose" aria-pressed={on} title={t.instruments.length ? templateSummary(t, 40) : t.description} onClick={() => onChoose(t)}>
          <TemplatePreview template={t} />
          <span className="tmpl-text">
            <span className="tmpl-name">{t.name}</span>
            <span className="tmpl-desc">{t.description || templateSummary(t)}</span>
            {staves > 0 && <span className="tmpl-count">{staves === 1 ? '1 staff' : `${staves} staves`}</span>}
          </span>
        </button>
        {!t.builtIn && (
          <button type="button" className="tmpl-delete" aria-label={`Delete template ${t.name}`} title="Delete this template" onClick={() => deleteTemplate(t.id)}>
            ×
          </button>
        )}
      </div>
    );
  };
  return (
    <fieldset className="tmpl-picker">
      <legend>Template</legend>
      <div className="tmpl-grid" role="group" aria-label="Templates">
        {TEMPLATES.map(card)}
        {mine.length > 0 && <p className="tmpl-heading">Your templates</p>}
        {mine.map(card)}
      </div>
      {naming === null ? (
        <button type="button" className="link tmpl-save" onClick={() => setNaming(store.get().score.title || '')}>
          Save the open score as a template…
        </button>
      ) : (
        <div className="row tmpl-save-row">
          <input
            className="field"
            aria-label="Template name"
            placeholder="Template name"
            value={naming}
            autoFocus
            onChange={(e) => setNaming(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                saveOpenAsTemplate(naming);
                setNaming(null);
              }
            }}
          />
          <button
            type="button"
            className="btn"
            onClick={() => {
              saveOpenAsTemplate(naming);
              setNaming(null);
            }}
          >
            Save template
          </button>
          <button type="button" className="btn" onClick={() => setNaming(null)}>
            Cancel
          </button>
        </div>
      )}
    </fieldset>
  );
}

/** Keep the open score's set-up (not its notes) as a template. */
export function saveOpenAsTemplate(name: string): void {
  const saved = saveTemplate(store.get().score, name);
  store.set({
    notice: saved
      ? { text: `Saved “${saved.name}” as a template. It is listed under New score.`, kind: 'info' }
      : { text: 'The template could not be kept: this browser is not letting the app store anything.', kind: 'error' },
  });
}
