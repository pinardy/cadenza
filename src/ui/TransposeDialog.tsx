import { useState, type FormEvent } from 'react';
import { keyLabel } from '../model/pitch';
import { coversScore, rangeLabel } from '../model/range';
import { keyAt } from '../model/score';
import { INTERVALS, transposeKey } from '../model/transpose';
import { transposeBy } from '../state/commands';
import { useEditor } from '../state/store';
import { Modal } from './Modal';

/** Transpose the selected passage, or the whole score, by an interval. */
export function TransposeDialog({ onClose }: { onClose: () => void }) {
  const score = useEditor((s) => s.score);
  const range = useEditor((s) => s.range);
  const [scope, setScope] = useState<'range' | 'score'>(range && !coversScore(score, range) ? 'range' : 'score');
  const [interval, setIntervalIdx] = useState(1);
  const [up, setUp] = useState(true);

  const chosen = INTERVALS[interval];
  const whole = scope === 'score' || (!!range && coversScore(score, range));
  const fromKey = keyAt(score, 0);
  const toKey = transposeKey(fromKey, chosen, up).key;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (transposeBy(chosen, up, scope)) onClose();
  }

  return (
    <Modal title="Transpose" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        {range && (
          <fieldset className="chips">
            <legend>What to transpose</legend>
            <label className={`chip${scope === 'range' ? ' is-on' : ''}`}>
              <input type="radio" name="scope" checked={scope === 'range'} onChange={() => setScope('range')} />
              Selection ({rangeLabel(range, score).toLowerCase()})
            </label>
            <label className={`chip${scope === 'score' ? ' is-on' : ''}`}>
              <input type="radio" name="scope" checked={scope === 'score'} onChange={() => setScope('score')} />
              Whole score
            </label>
          </fieldset>
        )}
        <div className="form-grid transpose-grid">
          <label className="labelled">
            <span>Direction</span>
            <select className="field" value={up ? 'up' : 'down'} onChange={(e) => setUp(e.target.value === 'up')}>
              <option value="up">Up</option>
              <option value="down">Down</option>
            </select>
          </label>
          <label className="labelled">
            <span>Interval</span>
            <select className="field" value={interval} onChange={(e) => setIntervalIdx(Number(e.target.value))}>
              {INTERVALS.map((iv, i) => (
                <option key={iv.name} value={i}>
                  {iv.name} ({iv.semitones} semitone{iv.semitones > 1 ? 's' : ''})
                </option>
              ))}
            </select>
          </label>
        </div>
        <p className="setup-note">
          {whole
            ? fromKey === toKey
              ? 'The key signature stays the same.'
              : `The key changes from ${keyLabel(fromKey)} to ${keyLabel(toKey)}. Later key changes move with it.`
            : 'Key signatures stay as they are; notes get the accidentals they need.'}
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Transpose
          </button>
        </div>
      </form>
    </Modal>
  );
}
