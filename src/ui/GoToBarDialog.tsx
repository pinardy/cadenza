import { useState, type FormEvent } from 'react';
import { findBar } from '../model/barLookup';
import { hasMovements, movementAt } from '../model/movements';
import { barNumber, locate } from '../model/score';
import { rehearsalLabels } from '../model/textmarks';
import { closeGoToBar, goToBar } from '../state/commands';
import { store, useEditor } from '../state/store';
import { Modal } from './Modal';

/** Go to bar (Ctrl + Alt + G, as in Sibelius): a bar number as printed, or a rehearsal mark. */
export function GoToBarDialog() {
  const score = useEditor((s) => s.score);
  const near = useEditor((s) => locate(s.score, s.selection)?.measureIdx ?? 0);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);

  const mv = movementAt(score, near);
  const marks = [...rehearsalLabels(score).values()];
  const help = [
    `Bars ${barNumber(score, mv.first)} to ${barNumber(score, mv.last)}${hasMovements(score) ? ' of this movement; 2:5 is bar 5 of movement 2' : ''}.`,
    marks.length ? `Rehearsal marks: ${marks.slice(0, 8).join(', ')}${marks.length > 8 ? '…' : ''}.` : '',
  ].join(' ');

  function submit(e: FormEvent) {
    e.preventDefault();
    const found = findBar(store.get().score, text, near);
    if ('error' in found) {
      setError(found.error);
      return;
    }
    goToBar(found.bar);
    closeGoToBar();
    // Back to the score, wherever the dialog was opened from, so the keys work on the bar at once.
    window.setTimeout(() => document.querySelector<HTMLElement>('.sheet-inner')?.focus({ preventScroll: true }));
  }

  return (
    <Modal title="Go to bar" onClose={closeGoToBar}>
      <form className="form" onSubmit={submit} noValidate>
        <label className="labelled">
          <span>Bar number or rehearsal mark</span>
          <input
            className="field"
            value={text}
            // showModal() focuses the element with the autofocus attribute (React's autoFocus sets none).
            ref={(el) => el?.setAttribute('autofocus', '')}
            autoComplete="off"
            enterKeyHint="go"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'go-to-bar-error go-to-bar-help' : 'go-to-bar-help'}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
          />
        </label>
        {error && (
          <p id="go-to-bar-error" className="form-error" role="alert">
            {error}
          </p>
        )}
        <p id="go-to-bar-help" className="setup-note">
          {help}
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={closeGoToBar}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Go
          </button>
        </div>
      </form>
    </Modal>
  );
}
