/**
 * Movements (Dorico "flows"): the Score setup section that lists them, and the movement switcher in
 * the top bar. A movement is a run of bars that starts on a new system with its own title, bar
 * numbers from 1, key, time and tempo (see src/model/movements.ts).
 */
import { locate } from '../model/score';
import { hasMovements, movementAt, movementLabel, movementList } from '../model/movements';
import {
  addMovementAfterSelection,
  addMovementAtEnd,
  deleteMovement,
  exportMovementMusicXml,
  goToMovement,
  moveMovement,
  movementTempoText,
  playMovement,
  renameMovement,
  setMovementsOnNewPage,
  setMovementTempo,
  setWholeScorePlayback,
} from '../state/commands';
import { useState } from 'react';
import { useEditor } from '../state/store';
import { embedded } from '../env';
import { Icon } from './icons';

/** One line for the Setup section heading: "3 movements". */
export function useMovementSummary(): string | undefined {
  const count = useEditor((s) => (hasMovements(s.score) ? movementList(s.score).length : 0));
  return count ? `${count} movements` : undefined;
}

/** Score setup → Movements. */
export function MovementsControls() {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const wholeScore = useEditor((s) => !!s.practice.wholeScore);
  const list = movementList(score);
  const many = list.length > 1;
  const bar = locate(score, selection)?.measureIdx ?? 0;
  const current = movementAt(score, bar).index;

  return (
    <>
      <p className="setup-note">
        {many
          ? 'Each movement starts a new system with its own title, bar numbers, key, time and tempo. The instruments are the same in every movement.'
          : 'Split the score into movements, such as the parts of a sonata or suite. Each starts a new system with its own title and bar numbers.'}
      </p>
      {many && (
        <ol className="movement-list">
          {list.map((mv) => (
            <li key={mv.first} className={`movement-row${mv.index === current ? ' is-current' : ''}`}>
              <span className="movement-no" aria-hidden="true">
                {mv.index + 1}
              </span>
              <div className="movement-fields">
                <input
                  className="field movement-title"
                  value={mv.title}
                  placeholder={`Movement ${mv.index + 1} title`}
                  aria-label={`Title of movement ${mv.index + 1}`}
                  onChange={(e) => renameMovement(mv.index, e.target.value)}
                />
                <TempoField key={`${mv.first}:${movementTempoText(score, mv.index)}`} index={mv.index} value={movementTempoText(score, mv.index)} />
                <span className="movement-bars">
                  {mv.last - mv.first + 1} bar{mv.last === mv.first ? '' : 's'}
                </span>
              </div>
              <div className="part-actions">
                <button type="button" className="tool tool-light part-action" aria-label={`Go to ${movementLabel(mv)}`} title={`Go to ${movementLabel(mv)}`} onClick={() => goToMovement(mv.index)}>
                  <Icon name="right" size={18} />
                  <span className="part-action-text">Go</span>
                </button>
                <button type="button" className="tool tool-light part-action" aria-label={`Move ${movementLabel(mv)} earlier`} title="Move earlier" disabled={mv.index === 0} onClick={() => moveMovement(mv.index, -1)}>
                  <Icon name="up" size={18} />
                  <span className="part-action-text">Up</span>
                </button>
                <button
                  type="button"
                  className="tool tool-light part-action"
                  aria-label={`Move ${movementLabel(mv)} later`}
                  title="Move later"
                  disabled={mv.index === list.length - 1}
                  onClick={() => moveMovement(mv.index, 1)}
                >
                  <Icon name="down" size={18} />
                  <span className="part-action-text">Down</span>
                </button>
                <button
                  type="button"
                  className="tool tool-light part-action"
                  aria-label={`Delete ${movementLabel(mv)} (its bars join the movement before)`}
                  title="Delete: its bars join the movement before"
                  disabled={mv.index === 0}
                  onClick={() => deleteMovement(mv.index)}
                >
                  <Icon name="trash" size={18} />
                  <span className="part-action-text">Merge</span>
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="row wrap">
        <button type="button" className="btn" onClick={addMovementAfterSelection}>
          <Icon name="plus" size={16} />
          New movement after this bar
        </button>
        <button type="button" className="btn" onClick={addMovementAtEnd}>
          <Icon name="plus" size={16} />
          New movement at the end
        </button>
      </div>
      {many && (
        <>
          <div className="row wrap">
            <button type="button" className="btn" onClick={() => playMovement()}>
              <Icon name="play" size={16} />
              Play this movement from the start
            </button>
            {!embedded && (
              <button type="button" className="btn" onClick={() => void exportMovementMusicXml()}>
                <Icon name="exportOut" size={16} />
                Export this movement as MusicXML
              </button>
            )}
          </div>
          <div className="chips">
            <label className={`chip${wholeScore ? ' is-on' : ''}`}>
              <input type="checkbox" checked={wholeScore} onChange={(e) => setWholeScorePlayback(e.target.checked)} />
              Play on into the next movements
            </label>
            <label className={`chip${score.movementsOnNewPage ? ' is-on' : ''}`}>
              <input type="checkbox" checked={!!score.movementsOnNewPage} onChange={(e) => setMovementsOnNewPage(e.target.checked)} />
              Start each movement on a new page
            </label>
          </div>
          <p className="setup-note">Playback stops at the end of the movement it starts in, unless you play on. Repeats and jumps stay inside their movement.</p>
        </>
      )}
    </>
  );
}

/** A movement's opening tempo text, written to the score when the field is left or Enter is pressed. */
function TempoField({ index, value }: { index: number; value: string }) {
  const [text, setText] = useState(value);
  const commit = () => {
    if (text.trim() !== value) setMovementTempo(index, text);
  };
  return (
    <input
      className="field movement-tempo"
      value={text}
      placeholder="Tempo, such as Andante q=76"
      aria-label={`Tempo of movement ${index + 1}`}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
    />
  );
}

/** Top bar: the movement the cursor is in; pick another to go to its start. Only in scores with movements. */
export function MovementSwitcher() {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const playhead = useEditor((s) => s.playhead);
  if (!hasMovements(score)) return null;
  const list = movementList(score);
  const bar = playhead?.measureIdx ?? locate(score, selection)?.measureIdx ?? 0;
  const current = movementAt(score, bar);
  return (
    <select
      className="field movement-switch"
      aria-label="Movement"
      title="The movement you are in: pick another to go to it"
      value={current.index}
      onChange={(e) => goToMovement(Number(e.target.value))}
    >
      {list.map((mv) => (
        <option key={mv.first} value={mv.index}>
          {movementLabel(mv)}
        </option>
      ))}
    </select>
  );
}
