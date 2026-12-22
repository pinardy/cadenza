/**
 * Settings of the selected bar: time and key signature from here on, inserting and deleting bars,
 * the barline, repeats and endings, markers, clef changes and breaks. One implementation, shown in
 * Score setup on phones and tablets, and in the Properties panel on desktop.
 */
import { useId, useState } from 'react';
import { displayShift } from '../model/written';
import { keyLabel } from '../model/pitch';
import { barNumber, clefAt, isGroupEnd, keyAt, locate, timeAt } from '../model/score';
import { repeatWords, signAt } from '../model/barRepeats';
import { barlineKind, barMarkers, endingRun, MARKER_LABELS, repeatTimes, type BarlineKind } from '../model/structure';
import { barTicks, parseTimeId, timeId } from '../model/durations';
import type { BarMarker, BarRepeat, Clef, Score, TimeSig } from '../model/types';
import { breakAt, layoutKeyOf, layoutLabel, viewLayout } from '../model/layouts';
import { realParts } from '../model/staves';
import {
  addBarAtEnd,
  addMarkerAtSelection,
  deleteSelectedBar,
  insertBarBefore,
  removeClefChangeAtSelection,
  removeMarkerAtSelection,
  setBarlineAtSelection,
  setBarRepeatAtSelection,
  setBreakAtSelection,
  setClefAtSelection,
  setEndingAtSelection,
  setKeyAtSelection,
  setRepeatTimesAtSelection,
  setTimeAtSelection,
  writeOutBarRepeats,
} from '../state/commands';
import { useEditor } from '../state/store';

export const TIME_CHOICES: TimeSig[] = [
  { beats: 2, beatType: 4 },
  { beats: 3, beatType: 4 },
  { beats: 4, beatType: 4 },
  { beats: 4, beatType: 4, symbol: 'common' },
  { beats: 5, beatType: 4 },
  { beats: 6, beatType: 4 },
  { beats: 2, beatType: 2 },
  { beats: 2, beatType: 2, symbol: 'cut' },
  { beats: 3, beatType: 2 },
  { beats: 3, beatType: 8 },
  { beats: 6, beatType: 8 },
  { beats: 9, beatType: 8 },
  { beats: 12, beatType: 8 },
  { beats: 5, beatType: 8 },
  { beats: 7, beatType: 8 },
];

const BEAT_TYPES = [1, 2, 4, 8, 16, 32];
const OTHER = 'other';

function timeName(t: TimeSig): string {
  return t.symbol === 'common' ? 'C (common time)' : t.symbol === 'cut' ? '¢ (cut time)' : timeId(t);
}

/** Time signature: the usual ones, or any other (1 to 32 beats over 1, 2, 4, 8, 16 or 32). */
export function TimeField({ value, onChange }: { value: TimeSig; onChange: (t: TimeSig) => void }) {
  const listed = TIME_CHOICES.some((t) => timeId(t) === timeId(value));
  const [picked, setOther] = useState(false);
  const other = picked || !listed;
  return (
    <>
      <label className="labelled">
        <span>Time signature</span>
        <select
          className="field"
          value={other ? OTHER : timeId(value)}
          onChange={(e) => {
            const t = parseTimeId(e.target.value);
            setOther(!t);
            if (t) onChange(t);
          }}
        >
          {TIME_CHOICES.map((t) => (
            <option key={timeId(t)} value={timeId(t)}>
              {timeName(t)}
            </option>
          ))}
          <option value={OTHER}>Other…</option>
        </select>
      </label>
      {other && (
        <div className="row">
          <label className="labelled">
            <span>Beats</span>
            <input
              className="field"
              type="number"
              min={1}
              max={32}
              value={value.beats}
              onChange={(e) => {
                const t = parseTimeId(`${Math.round(Number(e.target.value))}/${value.beatType}`);
                if (t) onChange(t);
              }}
            />
          </label>
          <label className="labelled">
            <span>Beat value</span>
            <select className="field" value={value.beatType} onChange={(e) => onChange({ beats: value.beats, beatType: Number(e.target.value) })}>
              {BEAT_TYPES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </>
  );
}

export const KEY_CHOICES = [-7, -6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7];

export const CLEFS: { id: Clef; label: string }[] = [
  { id: 'treble', label: 'Treble' },
  { id: 'treble8vb', label: 'Treble 8vb' },
  { id: 'alto', label: 'Alto' },
  { id: 'tenor', label: 'Tenor' },
  { id: 'bass', label: 'Bass' },
  { id: 'percussion', label: 'Percussion' },
];

/** The selected bar's settings (the body of Score setup's "Bar N onwards" and of the Properties panel's Bar section). */
export function BarSettings() {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const loc = locate(score, selection);
  const bar = loc?.measureIdx ?? 0;
  const time = timeAt(score, bar);
  const key = keyAt(score, bar);
  // Staves: ossias are not instruments.
  const parts = realParts(score.parts);
  return (
    <>
      <p className="setup-note">Changes start at the selected bar and run until the next change.</p>
      <TimeField key={`time-${bar}`} value={time} onChange={setTimeAtSelection} />
      <label className="labelled">
        {/* Transposing instruments: the key is chosen at concert pitch; their staves show it transposed. */}
        <span>Key signature{parts.some((p) => displayShift(p.instrument, true) === null && displayShift(p.instrument, false)) ? ' (concert pitch)' : ''}</span>
        <select className="field" value={key} onChange={(e) => setKeyAtSelection(Number(e.target.value))}>
          {KEY_CHOICES.map((k) => (
            <option key={k} value={k}>
              {keyLabel(k)}
            </option>
          ))}
        </select>
      </label>
      <div className="row wrap">
        <button type="button" className="btn" onClick={insertBarBefore}>
          Insert bar before
        </button>
        <button type="button" className="btn" onClick={addBarAtEnd}>
          Add bar at end
        </button>
        <button type="button" className="btn btn-danger" onClick={deleteSelectedBar}>
          Delete bar {barNumber(score, bar)}
        </button>
      </div>
      <BarStructure key={`structure-${bar}`} score={score} bar={bar} tick={loc?.tick ?? 0} partId={selection?.partId ?? parts[0].id} />
    </>
  );
}

// --- Bar structure: barline, ending, marker and clef of the selected bar -----------------------------

const BARLINES: { id: BarlineKind; label: string }[] = [
  { id: 'normal', label: 'Normal' },
  { id: 'double', label: 'Double' },
  { id: 'start', label: 'Start repeat' },
  { id: 'end', label: 'End repeat' },
  { id: 'both', label: 'Start and end repeat' },
];

export const ENDINGS = ['', '1', '2', '3', '4', '1,2', '1,2,3', '2,3'];

const MARKERS: BarMarker[] = ['segno', 'coda', 'fine', 'tocoda', 'dc', 'dcalfine', 'dcalcoda', 'ds', 'dsalfine', 'dsalcoda'];

/** "3", "2.5": the beat a tick falls on, counted from 1. */
function beatLabel(score: Score, bar: number, tick: number): string {
  const time = timeAt(score, bar);
  const beat = barTicks(time) / time.beats;
  return String(Math.round((tick / beat + 1) * 100) / 100);
}

function BarStructure({ score, bar, tick, partId }: { score: Score; bar: number; tick: number; partId: string }) {
  const attrs = score.bars[bar];
  const run = endingRun(score, bar);
  const current = attrs.ending?.numbers.join() ?? '';
  const [length, setLength] = useState(run ? run[1] - bar + 1 : 1);
  const partIdx = Math.max(0, score.parts.findIndex((p) => p.id === partId));
  const part = score.parts[partIdx];
  const staffName = isGroupEnd(score.parts, partIdx) ? `${part.name}, lower staff` : part.name;
  const endings = ENDINGS.includes(current) ? ENDINGS : [...ENDINGS, current];
  const numbers = (v: string) => (v ? v.split(',').map(Number) : []);
  const layoutKey = layoutKeyOf(score, useEditor((s) => s.view));
  const markers = barMarkers(attrs);
  const midBar = tick > 0;
  const changeHere = midBar && !!part.measures[bar]?.clefChanges?.some((c) => c.tick === tick);
  const markersLabel = useId();
  const sign = signAt(part, bar);

  return (
    <div className="bar-structure">
      <h3>Bar {barNumber(score, bar)}</h3>
      <div className="form-grid">
        <label className="labelled">
          <span>Barline</span>
          <select className="field" value={barlineKind(attrs)} onChange={(e) => setBarlineAtSelection(e.target.value as BarlineKind)}>
            {BARLINES.map((b) => (
              <option key={b.id} value={b.id}>
                {b.label}
              </option>
            ))}
          </select>
        </label>
        {attrs.repeatEnd ? (
          <label className="labelled">
            <span>Times played</span>
            <input
              className="field"
              type="number"
              min={2}
              max={9}
              value={repeatTimes(attrs)}
              onChange={(e) => setRepeatTimesAtSelection(Number(e.target.value))}
            />
          </label>
        ) : (
          <span />
        )}
        <label className="labelled">
          <span>Ending</span>
          <select className="field" value={current} onChange={(e) => setEndingAtSelection(numbers(e.target.value), length)}>
            {endings.map((v) => (
              <option key={v} value={v}>
                {v ? `${v.split(',').join(', ')}.` : 'None'}
              </option>
            ))}
          </select>
        </label>
        <label className="labelled">
          <span>Ending length in bars</span>
          <input
            className="field"
            type="number"
            min={1}
            max={Math.max(1, score.bars.length - bar)}
            value={length}
            onChange={(e) => {
              const n = Math.max(1, Math.min(score.bars.length - bar, Number(e.target.value) || 1));
              setLength(n);
              if (current) setEndingAtSelection(numbers(current), n);
            }}
          />
        </label>
        {/* Bar structure: a bar can hold several markers (a segno at its start and To Coda at its end). */}
        <div className="labelled bar-markers">
          <span id={markersLabel}>Markers</span>
          <div className="bar-marker-list" role="group" aria-labelledby={markersLabel}>
            {markers.length ? (
              markers.map((m) => (
                <button key={m} type="button" className="chip bar-marker" aria-label={`Remove ${MARKER_LABELS[m]}`} onClick={() => removeMarkerAtSelection(m)}>
                  {MARKER_LABELS[m]}
                  <span aria-hidden="true" className="bar-marker-x">×</span>
                </button>
              ))
            ) : (
              <span className="bar-marker-none">None</span>
            )}
            <select
              className="field bar-marker-add"
              aria-label="Add a marker"
              value=""
              onChange={(e) => e.target.value && addMarkerAtSelection(e.target.value as BarMarker)}
            >
              <option value="">Add marker…</option>
              {MARKERS.filter((m) => !markers.includes(m)).map((m) => (
                <option key={m} value={m}>
                  {MARKER_LABELS[m]}
                </option>
              ))}
            </select>
          </div>
          <small className="bar-hint">Segno and Coda sit at the start of the bar; the others at its end.</small>
        </div>
        <div className="labelled bar-clef">
          <label className="labelled">
            <span>{midBar ? 'Clef from the selected note' : 'Clef from this bar'} ({staffName})</span>
            <select className="field" value={clefAt(part, bar, tick)} onChange={(e) => setClefAtSelection(part.id, e.target.value as Clef)}>
              {CLEFS.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <small className="bar-hint">
            {midBar
              ? `Changes at beat ${beatLabel(score, bar, tick)} of bar ${barNumber(score, bar)}, in the middle of the bar.`
              : `Changes at the start of bar ${barNumber(score, bar)}.`}
            {changeHere ? (
              <>
                {' '}
                <button type="button" className="link-button" onClick={() => removeClefChangeAtSelection()}>
                  Remove this clef change
                </button>
              </>
            ) : null}
          </small>
        </div>
        {/* Bar repeats: a sign on the selected staff only */}
        <div className="labelled bar-repeat">
          <label className="labelled">
            <span>Repeat sign ({staffName})</span>
            <select className="field" value={sign?.span ?? ''} onChange={(e) => setBarRepeatAtSelection((Number(e.target.value) || null) as BarRepeat['span'] | null)}>
              <option value="">None</option>
              <option value="1">One bar (%)</option>
              <option value="2">Two bars</option>
              <option value="4">Four bars</option>
            </select>
          </label>
          {sign ? (
            <small className="bar-hint">
              {repeatWords(score, part, bar)}.{' '}
              <button type="button" className="link-button" onClick={() => writeOutBarRepeats()}>
                Write out the notes
              </button>
            </small>
          ) : null}
        </div>
        {/* Page layout: a system or page break after this bar, in the layout on screen (the score or this part) */}
        <label className="labelled">
          <span>Break after this bar {layoutLabel(score, layoutKey)}</span>
          <select
            className="field"
            value={breakAt(viewLayout(score, layoutKey), bar) ?? ''}
            onChange={(e) => setBreakAtSelection((e.target.value || null) as 'system' | 'page' | null)}
          >
            <option value="">None</option>
            <option value="system">System break</option>
            <option value="page">Page break</option>
          </select>
        </label>
      </div>
    </div>
  );
}
