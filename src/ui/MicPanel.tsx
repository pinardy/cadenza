/**
 * Microphone input UI: the Microphone section (in Practice and in its own sheet, opened from the
 * File menu), and the bar over the score while listening: input level, the note heard, a cents
 * needle (so it works as a tuner too), what is being written and Stop.
 */
import { midiName, nearestNote, MAX_REF_A, MIN_REF_A } from '../audio/pitchDetect';
import { closeMicPanel, micUnavailable, setMicSettings, startMic, stopMic, useMic, type MicMode } from '../state/micInput';
import { useRecorder } from '../state/recorder';
import { locate } from '../model/score';
import { useEditor } from '../state/store';
import { hintFor, useBindings } from './keymapStore';
import { Modal } from './Modal';

/** A microphone. */
export function MicIcon({ size = 18 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" />
    </svg>
  );
}

const MODES: { id: MicMode; label: string }[] = [
  { id: 'step', label: 'Step entry' },
  { id: 'take', label: 'Real-time take' },
  { id: 'tuner', label: 'Tuner' },
];

/** Settings and Start: in Practice and in the Microphone sheet. `onClose` closes the sheet it is in, so the score shows. */
export function MicSection({ onClose }: { onClose: () => void }) {
  const mic = useMic();
  const bindings = useBindings();
  const hint = hintFor(bindings, 'microphone');
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const loc = locate(score, selection);
  const part = loc ? score.parts[loc.partIdx] : null;
  const { mode, refA } = mic.settings;
  const on = mic.phase !== 'off';
  const missing = micUnavailable();

  const what =
    mode === 'step'
      ? part
        ? `Each note you sing or play is written at the cursor in ${part.name}, with the note value chosen on the keypad, as if you had typed its letter.`
        : 'Select a note or rest to write from first.'
      : mode === 'take'
        ? part
          ? `Plays a bar of clicks, then writes what you sing or play into ${part.name} from the selected bar, quantised as a recorded take. Use headphones so the click is not heard as a note.`
          : 'Select a bar to record into first.'
        : 'Shows the note you sing or play and how far it is from in tune. Nothing is written.';

  return (
    <section className="setup-section mic-section">
      <div className="row practice-head">
        <h3>Microphone</h3>
        <button
          type="button"
          className={`btn mic-start${on ? '' : ' btn-primary'}`}
          disabled={!on && (!!missing || (mode !== 'tuner' && !loc))}
          title={hint ? `${on ? 'Stop' : 'Start'} (${hint})` : undefined}
          onClick={() => {
            if (on) stopMic();
            else {
              onClose();
              void startMic();
            }
          }}
        >
          <MicIcon />
          {on ? 'Stop' : 'Start'}
        </button>
      </div>
      <div className="chips" role="radiogroup" aria-label="Microphone mode">
        {MODES.map((m) => (
          <button key={m.id} type="button" role="radio" className={`chip${mode === m.id ? ' is-on' : ''}`} aria-checked={mode === m.id} disabled={on} onClick={() => setMicSettings({ mode: m.id })}>
            {m.label}
          </button>
        ))}
      </div>
      <p className="setup-note">{what}</p>
      <label className="row mic-tuning">
        <span>Tuning: A =</span>
        <input
          className="field mic-ref"
          type="number"
          inputMode="decimal"
          min={MIN_REF_A}
          max={MAX_REF_A}
          step={1}
          value={refA}
          aria-label="Tuning reference: the A above middle C, in hertz"
          onChange={(e) => {
            const n = Number(e.target.value);
            if (Number.isFinite(n) && n >= MIN_REF_A && n <= MAX_REF_A) setMicSettings({ refA: n });
          }}
          onBlur={(e) => setMicSettings({ refA: Number(e.target.value) })}
        />
        <span>Hz</span>
        {refA !== 440 && (
          <button type="button" className="link" onClick={() => setMicSettings({ refA: 440 })}>
            Back to 440
          </button>
        )}
      </label>
      <p className="setup-note">
        One line at a time. Notes are written as they sound; a transposing part shows them at written pitch. The browser asks to use the microphone when you
        press Start.
      </p>
      {(missing || mic.error) && (
        <p className="setup-note mic-error" role="alert">
          {missing ?? mic.error}
        </p>
      )}
    </section>
  );
}

/** The Microphone sheet, opened from the File menu. */
export function MicSheet() {
  const mic = useMic();
  if (!mic.panel) return null;
  return (
    <Modal title="Microphone" kind="sheet" onClose={closeMicPanel}>
      <MicSection onClose={closeMicPanel} />
    </Modal>
  );
}

/** The cents needle: −50 to +50 cents, green when within 5. */
export function CentsNeedle({ cents }: { cents: number | null }) {
  const c = cents === null ? 0 : Math.max(-50, Math.min(50, cents));
  const tuned = cents !== null && Math.abs(cents) <= 5;
  return (
    <div className={`mic-needle${cents === null ? ' is-idle' : ''}${tuned ? ' is-tuned' : ''}`} role="meter" aria-label="Cents from the note" aria-valuemin={-50} aria-valuemax={50} aria-valuenow={cents ?? 0}>
      <span className="mic-needle-scale" aria-hidden="true">
        <span>♭</span>
        <span>♯</span>
      </span>
      <span className="mic-needle-mark" style={{ left: `${50 + c}%` }} />
    </div>
  );
}

/** Over the score while the microphone listens. */
export function MicBar() {
  const mic = useMic();
  const rec = useRecorder();
  if (mic.phase === 'off') return null;
  const near = mic.reading !== null ? nearestNote(mic.reading) : null;
  const label = mic.running === 'take' ? (rec.phase === 'counting' ? 'Take: count-in' : 'Take') : mic.running === 'tuner' ? 'Tuner' : 'Step entry';
  return (
    <div className={`mic-bar${rec.phase !== 'idle' ? ' is-below' : ''}`} role="status" aria-label="Microphone">
      <span className="mic-bar-icon" aria-hidden="true">
        <MicIcon size={16} />
      </span>
      <span className="mic-bar-mode">{mic.phase === 'asking' ? 'Waiting for the microphone…' : label}</span>
      <span className="mic-level" role="meter" aria-label="Input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(mic.level * 100)}>
        <span className="mic-level-fill" style={{ width: `${Math.round(mic.level * 100)}%` }} />
      </span>
      <span className="mic-note" aria-live="off">
        {near ? midiName(near.note) : '–'}
      </span>
      <span className="mic-cents">{near ? `${near.cents > 0 ? '+' : near.cents < 0 ? '−' : '±'}${Math.abs(near.cents)}¢` : ''}</span>
      <CentsNeedle cents={near ? near.cents : null} />
      {mic.running === 'step' && <span className="mic-written">{mic.written ? `${mic.written} written` : 'Sing or play a note'}</span>}
      <button type="button" className="btn recording-stop mic-stop" onClick={stopMic}>
        Stop
      </button>
    </div>
  );
}
