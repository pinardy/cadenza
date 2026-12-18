/**
 * Live recording UI: the Record section of the Practice panel (settings and the Record button),
 * the Record button of the top bar, and the bar shown over the score while a take runs.
 */
import { barNumber, locate } from '../model/score';
import { realParts } from '../model/staves';
import { setRecordSettings, toggleRecording, useRecorder } from '../state/recorder';
import { QWERTY_HINT } from '../state/recordKeys';
import { midiSupported, toggleMidiKeyboard, useMidiKeyboard } from '../state/midiKeyboard';
import { useEditor } from '../state/store';
import { hintFor, useBindings, useHasKeyboard } from './keymapStore';

/** A filled circle, the usual record sign. */
export function RecordDot({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" className="rec-dot">
      <circle cx="8" cy="8" r="6" fill="currentColor" />
    </svg>
  );
}

const noteName = (c: number) => `C${Math.floor(c / 12) - 1}`;

/** Practice panel: how takes are quantised, what plays along, and the Record button. */
export function RecordSection({ onClose }: { onClose: () => void }) {
  const rec = useRecorder();
  const { settings } = rec;
  const midiKb = useMidiKeyboard();
  const bindings = useBindings();
  const hasKeyboard = useHasKeyboard();
  const hint = hintFor(bindings, 'record');
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const loc = locate(score, selection);
  const part = loc ? score.parts[loc.partIdx] : null;
  const piano = !!part?.group && !part.ossiaOf && realParts(score.parts).filter((p) => p.group === part.group).length === 2;

  const chip = (label: string, on: boolean, change: (on: boolean) => void) => (
    <label className={`chip${on ? ' is-on' : ''}`}>
      <input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  );

  return (
    <section className="setup-section record-section">
      <div className="row practice-head">
        <h3>Record</h3>
        <button
          type="button"
          className="btn record-btn"
          disabled={!loc}
          title={hint ? `Record (${hint})` : 'Record'}
          onClick={() => {
            onClose();
            toggleRecording();
          }}
        >
          <RecordDot />
          Record
        </button>
      </div>
      <p className="setup-note">
        {part ? `Plays a bar of clicks, then writes what you play into ${part.name} from bar ${loc ? barNumber(score, loc.measureIdx) : 1}.` : 'Select a bar to record into first.'} Press Space or Esc to stop. Undo takes back the whole take.
      </p>
      <div className="chips" role="group" aria-label="Note values">
        <button type="button" className={`chip${settings.grid === 16 ? ' is-on' : ''}`} aria-pressed={settings.grid === 16} onClick={() => setRecordSettings({ grid: 16 })}>
          16ths
        </button>
        <button type="button" className={`chip${settings.grid === 8 ? ' is-on' : ''}`} aria-pressed={settings.grid === 8} onClick={() => setRecordSettings({ grid: 8 })}>
          Eighths
        </button>
        {chip('Triplets', settings.triplets, (on) => setRecordSettings({ triplets: on }))}
      </div>
      <div className="chips" role="group" aria-label="While recording">
        {chip('Hear the other instruments', settings.playAlong, (on) => setRecordSettings({ playAlong: on }))}
        {piano && chip('Both piano staves (split by hand)', settings.split, (on) => setRecordSettings({ split: on }))}
      </div>
      <p className="setup-note">
        {midiKb.kind === 'connected'
          ? `${midiKb.status}. `
          : midiSupported()
            ? 'No MIDI keyboard? '
            : ''}
        {hasKeyboard && (
          <>
            Play the computer keyboard ({QWERTY_HINT.white.split(' ')[0]} is C, {QWERTY_HINT.octave} change octave) or the on-screen piano.
          </>
        )}
        {!hasKeyboard && <>Play the on-screen piano.</>}
        {midiSupported() && !midiKb.on && (
          <>
            {' '}
            <button type="button" className="link" onClick={toggleMidiKeyboard}>
              Use a MIDI keyboard
            </button>
          </>
        )}
      </p>
    </section>
  );
}

/** The top bar's Record button: lit while recording. */
export function RecordButton() {
  const rec = useRecorder();
  const bindings = useBindings();
  const hint = hintFor(bindings, 'record');
  const on = rec.phase !== 'idle';
  return (
    <button
      type="button"
      className={`tool tool-record wide-only${on ? ' is-on' : ''}`}
      aria-label={on ? 'Stop recording' : 'Record from the selected bar'}
      aria-pressed={on}
      title={on ? 'Stop recording (Space)' : `Record from the selected bar${hint ? ` (${hint})` : ''}`}
      onClick={toggleRecording}
    >
      <RecordDot size={16} />
    </button>
  );
}

/** Over the score while a take runs: where it goes, the count-in, the keys to play and Stop. */
export function RecordingBar() {
  const rec = useRecorder();
  const hasKeyboard = useHasKeyboard();
  if (rec.phase === 'idle') return null;
  return (
    <div className={`recording-bar${rec.phase === 'counting' ? ' is-counting' : ''}`} role="status">
      <span className="recording-light" aria-hidden="true">
        <RecordDot size={12} />
      </span>
      <span className="recording-what">
        {rec.phase === 'counting' ? 'Count-in…' : `Recording bar ${rec.atBar}`}
        <span className="recording-where">
          {' '}
          into {rec.staff} from bar {rec.fromBar}
        </span>
      </span>
      {hasKeyboard && (
        <span className="recording-keys">
          Keys <kbd>{QWERTY_HINT.white.replace(/ /g, '')}</kbd> from {noteName(rec.qwertyC)}, <kbd>Z</kbd> <kbd>X</kbd> octave
        </span>
      )}
      <button type="button" className="btn recording-stop" onClick={toggleRecording}>
        Stop
      </button>
    </div>
  );
}
