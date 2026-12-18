/**
 * Arrange: Explode, Reduce and the transformations of a selected passage (Invert, Retrograde,
 * Double, Halve, diatonic steps). The menu items appear in the File menu and in the range bar;
 * the tools that need choices open a small dialog. The open dialog is kept here (not in App), so
 * any menu can open one with openArrange().
 */
import { realParts } from '../model/staves';
import { useState, useSyncExternalStore, type FormEvent, type ReactNode } from 'react';
import { rangeLabel, rangeNotes, type Range } from '../model/range';
import { isGroupEnd, isGroupStart } from '../model/score';
import type { Part, Pitch, Score, Step } from '../model/types';
import { partShift } from '../model/written';
import { diatonicPassage, explodePassage, invertPassage, reducePassage, retrogradePassage, scalePassage } from '../state/commands';
import { useEditor } from '../state/store';
import { hintFor, useBindings } from './keymapStore';
import { Modal } from './Modal';

export type ArrangeDialogKind = 'explode' | 'reduce' | 'invert' | 'retrograde';

let open: ArrangeDialogKind | null = null;
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};

/** Open one of the Arrange dialogs (or close it with null). */
export function openArrange(kind: ArrangeDialogKind | null): void {
  open = kind;
  listeners.forEach((fn) => fn());
}

/** The menu entries, for the File menu and the range bar's Arrange menu. */
export function ArrangeItems({ item }: { item: (label: string, action: () => void, hint?: string) => ReactNode }) {
  const [transform, setTransform] = useState(false);
  const bindings = useBindings();
  return (
    <>
      {item('Explode…', () => openArrange('explode'))}
      {item('Reduce…', () => openArrange('reduce'))}
      <button type="button" className="menu-item menu-sub" aria-expanded={transform} onClick={() => setTransform(!transform)}>
        <span>Transform</span>
        <span className="menu-hint" aria-hidden="true">
          {transform ? '▾' : '▸'}
        </span>
      </button>
      {transform && (
        <div className="menu-group" role="group" aria-label="Transform">
          {item('Invert…', () => openArrange('invert'))}
          {item('Retrograde…', () => openArrange('retrograde'))}
          {item('Double note values', () => scalePassage(2))}
          {item('Halve note values', () => scalePassage(0.5))}
          {item('Up a step in the key', () => diatonicPassage(1), hintFor(bindings, 'stepUp'))}
          {item('Down a step in the key', () => diatonicPassage(-1), hintFor(bindings, 'stepDown'))}
        </div>
      )}
    </>
  );
}

/** Mount once: shows whichever Arrange dialog is open. */
export function ArrangeHost() {
  const kind = useSyncExternalStore(subscribe, () => open);
  const range = useEditor((s) => s.range);
  const score = useEditor((s) => s.score);
  if (!kind || !range) return null;
  const close = () => openArrange(null);
  if (kind === 'explode') return <ExplodeDialog score={score} range={range} onClose={close} />;
  if (kind === 'reduce') return <ReduceDialog score={score} range={range} onClose={close} />;
  if (kind === 'invert') return <InvertDialog score={score} range={range} onClose={close} />;
  return <RetrogradeDialog range={range} onClose={close} />;
}

/** "Violin", or "Piano (upper staff)" for a staff of a grouped instrument. */
function staffName(parts: Part[], i: number): string {
  const p = parts[i];
  if (isGroupStart(parts, i)) return `${p.name} (upper staff)`;
  if (isGroupEnd(parts, i)) return `${p.name} (lower staff)`;
  return p.name;
}

interface DialogProps {
  score: Score;
  range: Range;
  onClose: () => void;
}

function Buttons({ onClose, action }: { onClose: () => void; action: string }) {
  return (
    <div className="row end">
      <button type="button" className="btn" onClick={onClose}>
        Cancel
      </button>
      <button type="submit" className="btn btn-primary">
        {action}
      </button>
    </div>
  );
}

function Radio({ name, on, set, children }: { name: string; on: boolean; set: () => void; children: ReactNode }) {
  return (
    <label className={`chip${on ? ' is-on' : ''}`}>
      <input type="radio" name={name} checked={on} onChange={set} />
      {children}
    </label>
  );
}

// --- Explode ---

function ExplodeDialog({ score, range, onClose }: DialogProps) {
  const parts = realParts(score.parts);
  const sourceIdx = parts.findIndex((p) => p.id === range.partIds[0]);
  const [targets, setTargets] = useState<string[]>(() => {
    if (range.partIds.length > 1) return range.partIds;
    // One staff selected: it and the empty staves straight below it.
    const out = [parts[sourceIdx].id];
    for (let i = sourceIdx + 1; i < parts.length; i++) {
      if (rangeNotes(score, { ...range, partIds: [parts[i].id] }).length) break;
      out.push(parts[i].id);
    }
    return out;
  });
  const toggle = (id: string) => setTargets(targets.includes(id) ? targets.filter((t) => t !== id) : [...targets, id]);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (explodePassage(targets)) onClose();
  }
  return (
    <Modal title="Explode" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p className="setup-note">
          The chords of {staffName(parts, sourceIdx)} in {rangeLabel(range).toLowerCase()} go onto the staves you choose, from the top note down. With fewer notes than
          staves, notes are doubled; with more, the extra notes stack as chords on the upper staves.
        </p>
        <fieldset className="chips arrange-staves">
          <legend>Onto these staves</legend>
          {parts.map((p, i) => (
            <label key={p.id} className={`chip${targets.includes(p.id) ? ' is-on' : ''}`}>
              <input type="checkbox" checked={targets.includes(p.id)} onChange={() => toggle(p.id)} />
              {staffName(parts, i)}
            </label>
          ))}
        </fieldset>
        <p className="setup-note">What those staves had in the passage is replaced.</p>
        <Buttons onClose={onClose} action="Explode" />
      </form>
    </Modal>
  );
}

// --- Reduce ---

function ReduceDialog({ score, range, onClose }: DialogProps) {
  const parts = realParts(score.parts);
  // Choices: every staff, and both staves of a two-staff instrument (split at middle C).
  const options: { value: string; label: string }[] = [];
  parts.forEach((p, i) => {
    if (isGroupStart(parts, i)) {
      options.push({ value: `${p.id},${parts[i + 1].id}`, label: `${p.name}, both staves (split at middle C)` });
    }
    options.push({ value: p.id, label: staffName(parts, i) });
  });
  const outside = options.find((o) => o.value.includes(',') && o.value.split(',').every((id) => !range.partIds.includes(id))) ?? options.find((o) => !range.partIds.includes(o.value.split(',')[0]));
  const [target, setTarget] = useState((outside ?? options[0]).value);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (reducePassage(target.split(','))) onClose();
  }
  return (
    <Modal title="Reduce" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p className="setup-note">
          Every note of the {range.partIds.length === 1 ? 'staff' : `${range.partIds.length} staves`} in {rangeLabel(range).toLowerCase()} comes together on one staff.
          Notes in the same rhythm become chords; a different rhythm goes in voice 2. Where a third rhythm sounds at once, its notes join the nearest chord.
        </p>
        <label className="labelled">
          <span>Onto</span>
          <select className="field" value={target} onChange={(e) => setTarget(e.target.value)}>
            {options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
        <p className="setup-note">What that staff had in the passage is replaced. The original staves stay as they are.</p>
        <Buttons onClose={onClose} action="Reduce" />
      </form>
    </Modal>
  );
}

// --- Invert ---

const STEPS: Step[] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

function InvertDialog({ score, range, onClose }: DialogProps) {
  const first = rangeNotes(score, range)[0]?.event.pitches[0];
  const [around, setAround] = useState<'first' | 'pitch'>('first');
  const [pitch, setPitch] = useState<Pitch>(first ?? { step: 'B', alter: 0, octave: 4 });
  const [diatonic, setDiatonic] = useState(true);
  const transposing = useEditor((s) => !s.concertPitch && range.partIds.some((id) => partShift(s.score, id, false) !== null));
  function submit(e: FormEvent) {
    e.preventDefault();
    if (invertPassage({ around: around === 'first' ? 'first' : pitch, diatonic })) onClose();
  }
  return (
    <Modal title="Invert" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p className="setup-note">Every note of {rangeLabel(range).toLowerCase()} is mirrored: what went up goes down by the same amount.</p>
        <fieldset className="chips">
          <legend>Around</legend>
          <Radio name="around" on={around === 'first'} set={() => setAround('first')}>
            The first note of each staff
          </Radio>
          <Radio name="around" on={around === 'pitch'} set={() => setAround('pitch')}>
            A pitch
          </Radio>
        </fieldset>
        {around === 'pitch' && (
          <div className="form-grid arrange-pitch">
            <label className="labelled">
              <span>Note</span>
              <select className="field" value={pitch.step} onChange={(e) => setPitch({ ...pitch, step: e.target.value as Step })}>
                {STEPS.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="labelled">
              <span>Accidental</span>
              <select className="field" value={pitch.alter} onChange={(e) => setPitch({ ...pitch, alter: Number(e.target.value) })}>
                <option value={0}>Natural</option>
                <option value={1}>Sharp</option>
                <option value={-1}>Flat</option>
              </select>
            </label>
            <label className="labelled">
              <span>Octave</span>
              <select className="field" value={pitch.octave} onChange={(e) => setPitch({ ...pitch, octave: Number(e.target.value) })}>
                {[1, 2, 3, 4, 5, 6, 7].map((o) => (
                  <option key={o} value={o}>
                    {o}
                    {o === 4 ? ' (middle C)' : ''}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {around === 'pitch' && transposing && <p className="setup-note">The pitch is at concert pitch (as the notes sound).</p>}
        <fieldset className="chips">
          <legend>Steps</legend>
          <Radio name="kind" on={diatonic} set={() => setDiatonic(true)}>
            In the key (diatonic)
          </Radio>
          <Radio name="kind" on={!diatonic} set={() => setDiatonic(false)}>
            Exact semitones (chromatic)
          </Radio>
        </fieldset>
        <Buttons onClose={onClose} action="Invert" />
      </form>
    </Modal>
  );
}

// --- Retrograde ---

function RetrogradeDialog({ range, onClose }: { range: Range; onClose: () => void }) {
  const [rhythm, setRhythm] = useState(true);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (retrogradePassage(rhythm)) onClose();
  }
  return (
    <Modal title="Retrograde" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <p className="setup-note">{rangeLabel(range)} played backwards, staff by staff and voice by voice.</p>
        <fieldset className="chips">
          <legend>Reverse</legend>
          <Radio name="what" on={rhythm} set={() => setRhythm(true)}>
            Pitches and rhythm
          </Radio>
          <Radio name="what" on={!rhythm} set={() => setRhythm(false)}>
            Pitches only (keep the rhythm)
          </Radio>
        </fieldset>
        <Buttons onClose={onClose} action="Retrograde" />
      </form>
    </Modal>
  );
}
