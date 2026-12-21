/**
 * Score templates in the New score dialog: a full-height grid of cards, each with an icon for its sort
 * of line-up (choir, strings, band…), its name and a line about it. User templates follow the
 * built-ins and can be deleted; the open score can be kept as one.
 */
import { useState, useSyncExternalStore } from 'react';
import { TEMPLATES, templateKind, templateStaves, templateSummary, type ScoreTemplate } from '../model/templates';
import { Icon } from './icons';
import { deleteTemplate, onTemplatesChange, userTemplates } from '../state/templates';
import { store } from '../state/store';
import { saveOpenAsTemplate } from '../state/saveTemplate';

export function useUserTemplates(): ScoreTemplate[] {
  return useSyncExternalStore(onTemplatesChange, () => userTemplates());
}

export function TemplatePicker({ chosen, onChoose }: { chosen: string; onChoose: (t: ScoreTemplate) => void }) {
  const mine = useUserTemplates();
  const [naming, setNaming] = useState<string | null>(null);
  const card = (t: ScoreTemplate) => {
    const on = chosen === t.id;
    const staves = templateStaves(t);
    const kind = templateKind(t);
    return (
      <div key={t.id} className={`tmpl-card${on ? ' is-on' : ''}`}>
        <button type="button" className="tmpl-choose" aria-pressed={on} title={t.instruments.length ? templateSummary(t, 40) : t.description} onClick={() => onChoose(t)}>
          <span className={`tmpl-icon tmpl-icon-${kind}`}>
            <Icon name={`tmpl-${kind}`} size={24} />
          </span>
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
