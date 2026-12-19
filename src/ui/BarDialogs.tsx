/**
 * The bar dialogs (Key signature…, Time signature…, Clef…, Repeat ending…, Insert bars…), opened with
 * openBarDialog() and shown by BarDialogHost (src/ui/BarDialog.tsx), which loads this module when
 * one first opens.
 */
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { keyLabel } from '../model/pitch';
import { barNumber, clefAt, isGroupEnd, isGroupStart, keyAt, pickupTicks, timeAt } from '../model/score';
import { realParts } from '../model/staves';
import type { Clef, TimeSig } from '../model/types';
import { displayShift } from '../model/written';
import { store, useEditor } from '../state/store';
import { CLEFS, ENDINGS, KEY_CHOICES, TimeField } from './BarSettings';
import { applyBarChange, endingStart, MAX_INSERT, type BarChange, type BarDialogKind, type BarTarget, type InsertWhere } from './BarDialog';
import { Modal } from './Modal';

interface Props {
  target: BarTarget;
  onClose: () => void;
}

export default function BarDialogs({ kind, target, onClose }: Props & { kind: BarDialogKind }) {
  if (kind === 'time') return <TimeDialog target={target} onClose={onClose} />;
  if (kind === 'key') return <KeyDialog target={target} onClose={onClose} />;
  if (kind === 'clef') return <ClefDialog target={target} onClose={onClose} />;
  if (kind === 'insert') return <InsertBarsDialog target={target} onClose={onClose} />;
  return <EndingDialog target={target} onClose={onClose} />;
}

/** showModal() focuses the element with the autofocus attribute (React's autoFocus sets none). */
const autofocus = (el: HTMLElement | null) => el?.setAttribute('autofocus', '');

/** A dialog's form: a note of where the change goes, the fields, Cancel and OK. */
function BarForm({ title, note, change, bar, onClose, children }: { title: string; note: string; change: () => BarChange; bar: number; onClose: () => void; children: ReactNode }) {
  const noteId = useId();
  function submit(e: FormEvent) {
    e.preventDefault();
    applyBarChange(bar, change());
    onClose();
  }
  return (
    <Modal title={title} onClose={onClose}>
      <form className="form bar-dialog" onSubmit={submit} aria-describedby={noteId}>
        <p id={noteId} className="setup-note">
          {note}
        </p>
        {children}
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            OK
          </button>
        </div>
      </form>
    </Modal>
  );
}

const onwards = (bar: number) => `From bar ${bar} until the next change.`;

function TimeDialog({ target, onClose }: Props) {
  const score = useEditor((s) => s.score);
  const [time, setTime] = useState<TimeSig>(() => timeAt(score, target.bar));
  return (
    <BarForm title="Time signature" note={onwards(barNumber(score, target.bar))} bar={target.bar} change={() => ({ kind: 'time', time })} onClose={onClose}>
      <div ref={(el) => autofocus(el?.querySelector('select') ?? null)}>
        <TimeField value={time} onChange={setTime} />
      </div>
    </BarForm>
  );
}

function KeyDialog({ target, onClose }: Props) {
  const score = useEditor((s) => s.score);
  const [key, setKey] = useState(() => keyAt(score, target.bar));
  // Transposing instruments: the key is chosen at concert pitch; their staves show it transposed.
  const concert = realParts(score.parts).some((p) => displayShift(p.instrument, true) === null && displayShift(p.instrument, false));
  return (
    <BarForm title="Key signature" note={onwards(barNumber(score, target.bar))} bar={target.bar} change={() => ({ kind: 'key', key })} onClose={onClose}>
      <label className="labelled">
        <span>Key signature{concert ? ' (concert pitch)' : ''}</span>
        <select className="field" ref={autofocus} value={key} onChange={(e) => setKey(Number(e.target.value))}>
          {KEY_CHOICES.map((k) => (
            <option key={k} value={k}>
              {keyLabel(k)}
            </option>
          ))}
        </select>
      </label>
    </BarForm>
  );
}

function ClefDialog({ target, onClose }: Props) {
  const score = useEditor((s) => s.score);
  const staves = score.parts.map((p, i) => ({ p, i })).filter(({ p }) => realParts(score.parts).includes(p));
  const [partId, setPartId] = useState(() => (staves.some(({ p }) => p.id === target.partId) ? target.partId : staves[0].p.id));
  const part = score.parts.find((p) => p.id === partId) ?? staves[0].p;
  // A note or rest further into the bar is selected: the clef can change there, just before it.
  const midBar = (target.tick ?? 0) > 0 && partId === target.partId;
  const [fromNote, setFromNote] = useState(midBar);
  const tick = midBar && fromNote ? (target.tick ?? 0) : 0;
  const [clef, setClef] = useState<Clef>(() => clefAt(part, target.bar, tick));
  const fromBar = `From the start of bar ${barNumber(score, target.bar)}`;
  const name = (i: number) => {
    const p = score.parts[i];
    return isGroupStart(score.parts, i) ? `${p.name}, upper staff` : isGroupEnd(score.parts, i) ? `${p.name}, lower staff` : p.name;
  };
  return (
    <BarForm
      title="Clef"
      note={`${midBar && fromNote ? 'From the selected note' : fromBar} until the next change.`}
      bar={target.bar}
      change={() => ({ kind: 'clef', partId, clef, tick })}
      onClose={onClose}
    >
      {staves.length > 1 && (
        <label className="labelled">
          <span>Staff</span>
          <select
            className="field"
            value={partId}
            onChange={(e) => {
              const next = score.parts.find((p) => p.id === e.target.value);
              setPartId(e.target.value);
              if (next) setClef(clefAt(next, target.bar, next.id === target.partId && fromNote ? (target.tick ?? 0) : 0));
            }}
          >
            {staves.map(({ p, i }) => (
              <option key={p.id} value={p.id}>
                {name(i)}
              </option>
            ))}
          </select>
        </label>
      )}
      {midBar && (
        <label className="labelled">
          <span>Change the clef</span>
          <select
            className="field"
            value={fromNote ? 'note' : 'bar'}
            onChange={(e) => {
              const note = e.target.value === 'note';
              setFromNote(note);
              setClef(clefAt(part, target.bar, note ? (target.tick ?? 0) : 0));
            }}
          >
            <option value="note">From the selected note</option>
            <option value="bar">{fromBar}</option>
          </select>
        </label>
      )}
      <label className="labelled">
        <span>Clef</span>
        <select className="field" ref={autofocus} value={clef} onChange={(e) => setClef(e.target.value as Clef)}>
          {CLEFS.map((c) => (
            <option key={c.id} value={c.id}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
    </BarForm>
  );
}

function EndingDialog({ target, onClose }: Props) {
  const score = useEditor((s) => s.score);
  const [start] = useState(() => endingStart(score, target));
  const [numbers, setNumbers] = useState(start.numbers.join());
  const [length, setLength] = useState(start.length);
  const max = Math.max(1, score.bars.length - start.bar);
  const choices = ENDINGS.includes(numbers) ? ENDINGS : [...ENDINGS, numbers];
  const first = barNumber(score, start.bar);
  const last = barNumber(score, start.bar + Math.min(length, max) - 1);
  return (
    <BarForm
      title="Repeat ending"
      note={numbers ? `The ending runs over ${first === last ? `bar ${first}` : `bars ${first} to ${last}`}.` : `Bar ${first} has no ending.`}
      bar={start.bar}
      change={() => ({ kind: 'ending', numbers: numbers ? numbers.split(',').map(Number) : [], length })}
      onClose={onClose}
    >
      <div className="form-grid">
        <label className="labelled">
          <span>Ending</span>
          <select className="field" ref={autofocus} value={numbers} onChange={(e) => setNumbers(e.target.value)}>
            {choices.map((v) => (
              <option key={v} value={v}>
                {v ? `${v.split(',').join(', ')}.` : 'None'}
              </option>
            ))}
          </select>
        </label>
        <label className="labelled">
          <span>Length in bars</span>
          <input
            className="field"
            type="number"
            min={1}
            max={max}
            value={length}
            disabled={!numbers}
            onChange={(e) => setLength(Math.max(1, Math.min(max, Math.round(Number(e.target.value)) || 1)))}
          />
        </label>
      </div>
    </BarForm>
  );
}

function InsertBarsDialog({ target, onClose }: Props) {
  const score = useEditor((s) => s.score);
  // With nothing selected there is no "this bar": the bars go at the end.
  const [selected] = useState(() => !!(store.get().selection || store.get().range));
  const [count, setCount] = useState('1');
  const n = Math.max(1, Math.min(MAX_INSERT, Math.round(Number(count)) || 1));
  // The passage's last bar, for "after".
  const lastBar = target.bar + target.bars - 1;
  const first = barNumber(score, target.bar);
  const last = barNumber(score, lastBar);
  // Nothing goes in front of a pickup bar.
  const noBefore = target.bar === 0 && !!pickupTicks(score);
  const [where, setWhere] = useState<InsertWhere>(!selected ? 'end' : noBefore ? 'after' : 'before');
  const bars = n === 1 ? 'One empty bar' : `${n} empty bars`;
  const note = where === 'end' ? `${bars} at the end of the score.` : where === 'after' ? `${bars} after bar ${last}.` : `${bars} before bar ${first}.`;
  return (
    <BarForm title="Insert bars" note={note} bar={where === 'after' ? lastBar : target.bar} change={() => ({ kind: 'insert', count: n, where })} onClose={onClose}>
      <div className="form-grid">
        <label className="labelled">
          <span>Number of bars</span>
          <input className="field" type="number" inputMode="numeric" min={1} max={MAX_INSERT} ref={autofocus} value={count} onChange={(e) => setCount(e.target.value)} onFocus={(e) => e.target.select()} />
        </label>
        <label className="labelled">
          <span>Where</span>
          <select className="field" value={where} onChange={(e) => setWhere(e.target.value as InsertWhere)}>
            {selected && !noBefore && <option value="before">Before bar {first}</option>}
            {selected && <option value="after">After bar {last}</option>}
            <option value="end">At the end</option>
          </select>
        </label>
      </div>
    </BarForm>
  );
}
