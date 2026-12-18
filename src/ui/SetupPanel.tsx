import { useState, type ReactNode } from 'react';
// --- Chord playback ---
import { ChordPlayControls } from './ChordPlaySection';
import { CHORD_STYLES, chordPlaySettings } from '../model/chordplay';
import { instrumentsByFamily } from '../model/instruments';
import { drumKit, type DrumSound } from '../model/percussion';
import { displayShift, soundsHint } from '../model/written';
import { keyLabel } from '../model/pitch';
import { barNumber, clefAt, isGroupEnd, keyAt, locate, timeAt } from '../model/score';
import { barlineKind, barMarkers, endingRun, MARKER_LABELS, repeatTimes, type BarlineKind } from '../model/structure';
import { barTicks, parseTimeId, timeId } from '../model/durations';
import type { BarMarker, Clef, Score, TimeSig } from '../model/types';
import {
  addBarAtEnd,
  addInstrument,
  deleteSelectedBar,
  insertBarBefore,
  movePart,
  removePart,
  renamePart,
  setBarlineAtSelection,
  setClef,
  setClefAtSelection,
  setEndingAtSelection,
  setKeyAtSelection,
  addMarkerAtSelection,
  removeClefChangeAtSelection,
  removeMarkerAtSelection,
  setRepeatTimesAtSelection,
  setTimeAtSelection,
  setView,
  setZoom,
  toggleConcertPitch,
  toggleMute,
  drumSound,
} from '../state/commands';
import { setBreakAtSelection, setPageSettings } from '../state/commands';
import { setPedalLines } from '../state/commands';
import { clearViewBreaks, resetViewLayout, setViewStaffSize } from '../state/commands';
import { instrumentPartIds, setEngraving, setHideEmptyStaves, setStaffShownAtSelection } from '../state/commands';
import { HOUSE_STYLES, houseOf, SPACINGS, spacingOf } from '../render/house';
import type { HouseStyleId, SpacingId } from '../model/types';
import { breakAt, layoutKeyOf, layoutLabel, layoutStaffSize, SCORE_LAYOUT, viewLayout } from '../model/layouts';
import { PAGE_SIZES, STAFF_SIZES, type PageSizeId, type StaffSizeId } from '../model/pages';
import { useEditor, type NoteNamesMode } from '../state/store';
import { setNoteNames } from '../state/commands';
// Staves
import { realParts } from '../model/staves';
import { toggleCuesInScore } from '../state/commands';
import { midiSupported, toggleMidiKeyboard, UNSUPPORTED_MESSAGE, useMidiKeyboard } from '../state/midiKeyboard';
import { Icon } from './icons';
import { Modal } from './Modal';
import { isFretted, tuningOf, tuningsFor } from '../model/guitar';
import { setGuitarOption } from '../state/commands';
import type { TabMode } from '../model/types';
import { MovementsControls, useMovementSummary } from './MovementsControls';
// Review: your name for comments, and printing them
import { setReview, useReview } from '../state/review';
import { initials } from '../model/comments';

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

const CLEFS: { id: Clef; label: string }[] = [
  { id: 'treble', label: 'Treble' },
  { id: 'treble8vb', label: 'Treble 8vb' },
  { id: 'alto', label: 'Alto' },
  { id: 'tenor', label: 'Tenor' },
  { id: 'bass', label: 'Bass' },
  { id: 'percussion', label: 'Percussion' },
];

export function SetupPanel({ onClose, onMixer }: { onClose: () => void; onMixer?: () => void }) {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const view = useEditor((s) => s.view);
  const zoom = useEditor((s) => s.zoom);
  const concertPitch = useEditor((s) => s.concertPitch);
  const noteNames = useEditor((s) => s.noteNames);
  const page = useEditor((s) => s.page);
  const [toAdd, setToAdd] = useState('piano');
  const midiKeyboard = useMidiKeyboard();
  const movementSummary = useMovementSummary();

  const bar = locate(score, selection)?.measureIdx ?? 0;
  const time = timeAt(score, bar);
  const key = keyAt(score, bar);
  // Staves: ossias are not instruments.
  const parts = realParts(score.parts);
  const instruments = parts.filter((_, i) => !isGroupEnd(parts, i));

  return (
    <Modal title="Score setup" kind="sheet" onClose={onClose}>
      <SetupSection id="instruments" title="Instruments">
        <ul className="part-list">
          {parts.map((part, i) => {
            const second = isGroupEnd(parts, i);
            return (
              <li key={part.id} className={`part-row${second ? ' is-second' : ''}`}>
                {second ? (
                  <span className="part-second">lower staff</span>
                ) : (
                  <input
                    className="field part-name"
                    value={part.name}
                    aria-label="Instrument name"
                    onChange={(e) => renamePart(part.id, e.target.value)}
                  />
                )}
                <select className="field part-clef" aria-label={`Clef for ${part.name}`} value={part.clef} onChange={(e) => setClef(part.id, e.target.value as Clef)}>
                  {CLEFS.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
                {!second && (
                  <div className="part-actions">
                    {/* Icons with a short word under them on phones (no hover there); icons with tooltips on wide screens. */}
                    <button
                      type="button"
                      className={`tool tool-light part-action${part.muted ? ' is-warn' : ''}`}
                      aria-label={`Mute ${part.name}`}
                      title={part.muted ? `${part.name} is muted: unmute it` : `Mute ${part.name}`}
                      aria-pressed={!!part.muted}
                      onClick={() => toggleMute(part.id)}
                    >
                      <Icon name={part.muted ? 'mute' : 'speaker'} size={18} />
                      <span className="part-action-text">{part.muted ? 'Muted' : 'Mute'}</span>
                    </button>
                    <button
                      type="button"
                      className="tool tool-light part-action"
                      aria-label={`Move ${part.name} up`}
                      title={`Move ${part.name} up`}
                      disabled={i === 0}
                      onClick={() => movePart(part.id, -1)}
                    >
                      <Icon name="up" size={18} />
                      <span className="part-action-text">Up</span>
                    </button>
                    <button
                      type="button"
                      className="tool tool-light part-action"
                      aria-label={`Move ${part.name} down`}
                      title={`Move ${part.name} down`}
                      disabled={instruments[instruments.length - 1].id === part.id}
                      onClick={() => movePart(part.id, 1)}
                    >
                      <Icon name="down" size={18} />
                      <span className="part-action-text">Down</span>
                    </button>
                    <button
                      type="button"
                      className="tool tool-light part-action"
                      aria-label={`Remove ${part.name}`}
                      title={`Remove ${part.name}`}
                      disabled={instruments.length < 2}
                      onClick={() => removePart(part.id)}
                    >
                      <Icon name="trash" size={18} />
                      <span className="part-action-text">Remove</span>
                    </button>
                  </div>
                )}
                {!second && soundsHint(part.instrument) && <p className="part-hint">{soundsHint(part.instrument)}</p>}
              </li>
            );
          })}
        </ul>
        <div className="row">
          <select className="field grow" aria-label="Instrument to add" value={toAdd} onChange={(e) => setToAdd(e.target.value)}>
            {instrumentsByFamily().map((group) => (
              <optgroup key={group.family} label={group.label}>
                {group.instruments.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          <button type="button" className="btn" onClick={() => addInstrument(toAdd)}>
            Add instrument
          </button>
        </div>
      </SetupSection>

      <DrumMapSection />

      <SetupSection id="bar" title={`Bar ${barNumber(score, bar)} onwards`}>
        <p className="setup-note">Changes start at the selected bar and run until the next change.</p>
        <TimeField key={bar} value={time} onChange={setTimeAtSelection} />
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
        <BarStructure key={bar} score={score} bar={bar} tick={locate(score, selection)?.tick ?? 0} partId={selection?.partId ?? parts[0].id} />
      </SetupSection>

      {/* --- Movements --- */}
      <SetupSection id="movements" title="Movements" summary={movementSummary}>
        <MovementsControls />
      </SetupSection>

      <SetupSection id="view" title="View">
        <label className="labelled">
          <span>Show</span>
          <select className="field" value={view} onChange={(e) => setView(e.target.value)}>
            <option value="all">Full score</option>
            {instruments.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} part
              </option>
            ))}
          </select>
        </label>
        {/* Transposing instruments */}
        <div className="concert-row">
          <label className={`chip${concertPitch ? ' is-on' : ''}`}>
            <input type="checkbox" checked={concertPitch} onChange={toggleConcertPitch} />
            Concert pitch
          </label>
          <p className="setup-note">
            {concertPitch
              ? 'Every part shows the notes as they sound.'
              : 'Clarinets, saxophones, horns and other transposing instruments show the notes their players read.'}
          </p>
        </div>
        {/* Theory tools: letter names on the notes, for beginners */}
        <label className="labelled">
          <span>Note names</span>
          <select className="field" value={noteNames} onChange={(e) => setNoteNames(e.target.value as NoteNamesMode)}>
            <option value="off">Off</option>
            <option value="inside">In the noteheads</option>
            <option value="beside">Beside the notes</option>
          </select>
        </label>
        {/* Page layout */}
        <label className="labelled">
          <span>Layout</span>
          <select className="field" value={page.pageView ? 'page' : 'continuous'} onChange={(e) => setPageSettings({ pageView: e.target.value === 'page' })}>
            <option value="page">Page view</option>
            <option value="continuous">Continuous (fits the screen)</option>
          </select>
        </label>
        <div className="form-grid">
          <label className="labelled">
            <span>Paper</span>
            <select className="field" value={page.pageSize} onChange={(e) => setPageSettings({ pageSize: e.target.value as PageSizeId })}>
              {(Object.keys(PAGE_SIZES) as PageSizeId[]).map((id) => (
                <option key={id} value={id}>
                  {PAGE_SIZES[id].label}
                </option>
              ))}
            </select>
          </label>
          <label className="labelled">
            <span>Staff size</span>
            <select className="field" value={page.staffSize} onChange={(e) => setPageSettings({ staffSize: e.target.value as StaffSizeId })}>
              {(Object.keys(STAFF_SIZES) as StaffSizeId[]).map((id) => (
                <option key={id} value={id}>
                  {STAFF_SIZES[id].label} ({STAFF_SIZES[id].mm} mm)
                </option>
              ))}
            </select>
          </label>
        </div>
        <div className="chips">
          <label className={`chip${page.multiRests ? ' is-on' : ''}`}>
            <input type="checkbox" checked={page.multiRests} onChange={(e) => setPageSettings({ multiRests: e.target.checked })} />
            Multi-bar rests in parts
          </label>
          {/* Staves: cue notes always show in parts; in the full score only when asked. */}
          <label className={`chip${score.cuesInScore ? ' is-on' : ''}`}>
            <input type="checkbox" checked={!!score.cuesInScore} onChange={toggleCuesInScore} />
            Cues in the full score
          </label>
        </div>
        <p className="setup-note">Paper and staff size are used in page view and when printing. Parts are one staff size larger unless you choose otherwise in the part.</p>
        {/* Lines and ornaments: how the score draws pedal marks (saved with the score). */}
        <div className="chips">
          <label className={`chip${score.pedalLines ? ' is-on' : ''}`}>
            <input type="checkbox" checked={!!score.pedalLines} onChange={(e) => setPedalLines(e.target.checked)} />
            Pedal lines
          </label>
        </div>
        <p className="setup-note">{score.pedalLines ? 'Pedal marks are drawn as brackets, with a notch where the pedal changes.' : 'Pedal marks are drawn as Ped. and *.'}</p>
        {/* Layout quality: house style and note spacing, kept with the score */}
        <EngravingControls />
        {/* Layout: the score and each part have a layout of their own */}
        <ViewLayoutControls />
        <label className="labelled">
          <span>Zoom {Math.round(zoom * 100)}%</span>
          <input type="range" min={0.5} max={2} step={0.05} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        </label>
      </SetupSection>

      {/* --- Guitar and rhythm section --- */}
      <GuitarSection instruments={instruments} />

      {/* --- Chord playback --- */}
      <SetupSection id="chordplay" title="Chord playback" summary={chordPlaySummary(score)}>
        <ChordPlayControls onMixer={onMixer} />
      </SetupSection>

      {/* --- MIDI keyboard --- */}
      <SetupSection id="midi" title="MIDI keyboard" summary={midiKeyboard.on ? 'On' : undefined}>
        <p className="setup-note">Play notes on a keyboard plugged into this device. Keys pressed together write a chord.</p>
        {midiSupported() ? (
          <div className="row wrap">
            <button
              type="button"
              className={`btn${midiKeyboard.on ? '' : ' btn-primary'}`}
              aria-pressed={midiKeyboard.on}
              onClick={toggleMidiKeyboard}
            >
              {midiKeyboard.on ? 'Turn off MIDI keyboard' : 'Use a MIDI keyboard'}
            </button>
            {midiKeyboard.status && (
              <span className={`midi-status is-${midiKeyboard.kind}`} role="status">
                {midiKeyboard.status}
              </span>
            )}
          </div>
        ) : (
          <p className="midi-status is-error">{UNSUPPORTED_MESSAGE}</p>
        )}
      </SetupSection>

      {/* --- Review: comments --- */}
      <ReviewSection />
    </Modal>
  );
}

// --- Guitar and rhythm section: tablature, tuning, chord diagrams --------------------------------------

function GuitarSection({ instruments }: { instruments: Score['parts'] }) {
  const fretted = instruments.filter((p) => isFretted(p.instrument));
  const shown = instruments.filter((p) => isFretted(p.instrument) || p.chordDiagrams);
  const others = instruments.filter((p) => !isFretted(p.instrument) && !p.chordDiagrams);
  const tabs = fretted.filter((p) => p.tab).length;
  return (
    <SetupSection id="guitar" title="Guitar and chord charts" summary={tabs ? `Tablature on ${tabs}` : undefined}>
      <p className="setup-note">
        Guitar and bass guitar can show tablature, worked out from the notes (a string number on a note picks its string). Chord diagrams go above the chord symbols of
        any staff. To show a bar or passage as slashes, select it and use the Slashes keys under Lines.
      </p>
      {shown.length === 0 && <p className="setup-note">Add a guitar or bass guitar under Instruments for tablature.</p>}
      <ul className="guitar-parts">
        {shown.map((part) => (
          <li key={part.id} className="guitar-part">
            <span className="guitar-part-name">{part.name}</span>
            {isFretted(part.instrument) && (
              <div className="form-grid">
                <label className="labelled">
                  <span>Tablature</span>
                  <select
                    className="field"
                    aria-label={`Tablature for ${part.name}`}
                    value={part.tab ?? 'off'}
                    onChange={(e) => setGuitarOption(part.id, { tab: e.target.value === 'off' ? null : (e.target.value as TabMode) })}
                  >
                    <option value="off">No tablature</option>
                    <option value="with">Show tablature</option>
                    <option value="only">Tablature only</option>
                  </select>
                </label>
                <label className="labelled">
                  <span>Tuning</span>
                  <select
                    className="field"
                    aria-label={`Tuning for ${part.name}`}
                    value={tuningOf(part).id}
                    onChange={(e) => setGuitarOption(part.id, { tuning: e.target.value })}
                  >
                    {tuningsFor(part.instrument).map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
            <div className="chips">
              <label className={`chip${part.chordDiagrams ? ' is-on' : ''}`}>
                <input type="checkbox" checked={!!part.chordDiagrams} onChange={(e) => setGuitarOption(part.id, { chordDiagrams: e.target.checked })} />
                Chord diagrams
              </label>
            </div>
          </li>
        ))}
      </ul>
      {others.length > 0 && (
        <label className="labelled">
          <span>Chord diagrams on another staff</span>
          <select className="field" value="" onChange={(e) => e.target.value && setGuitarOption(e.target.value, { chordDiagrams: true })}>
            <option value="">Choose a staff…</option>
            {others.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </SetupSection>
  );
}

// --- Review: your name (for the initials on comments) and printing comments ---------------------------

function ReviewSection() {
  const author = useReview((s) => s.author);
  const printComments = useReview((s) => s.printComments);
  return (
    <SetupSection id="review" title="Comments" summary={author ? initials(author) : undefined}>
      <label className="labelled">
        <span>Your name</span>
        <input className="field" value={author} placeholder="Name or initials" autoComplete="name" onChange={(e) => setReview({ author: e.target.value })} />
      </label>
      <p className="setup-note">Comments you write are signed with your initials{author ? ` (${initials(author)})` : ''}. The name is kept in this browser only.</p>
      <label className={`chip${printComments ? ' is-on' : ''}`}>
        <input type="checkbox" checked={printComments} onChange={(e) => setReview({ printComments: e.target.checked })} />
        Print open comments after the music
      </label>
    </SetupSection>
  );
}

// --- Collapsible sections ---------------------------------------------------------------------------

/** Which sections are open. The most used start open; the choice lasts while the app is open. */
const sectionOpen: Record<string, boolean> = { instruments: true, bar: true, view: false, midi: false, movements: false };
// Guitar and rhythm section: folded until opened.
sectionOpen.guitar = false;

/** A setup section that folds away under its heading (a native details element: keyboard and screen readers get it for free). */
// --- Percussion: the selected staff's drum map, each sound a button that writes it --------------------

const HEAD_NAMES: Record<string, string> = { x: 'cross', 'circle-x': 'circled cross', diamond: 'diamond', slash: 'slash', triangle: 'triangle' };

function DrumMapSection() {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const part = score.parts.find((p) => p.id === selection?.partId);
  const kit = drumKit(part?.instrument);
  if (!part || !kit) return null;
  const place = (s: DrumSound) => (kit.lines === 1 ? 'on the line' : `${s.step}${s.octave}`);
  return (
    <SetupSection id="drums" title={`Drum map (${part.name})`}>
      <p className="setup-note">Tap a sound to write it at the cursor. Letters A to G write the sound at that place on the staff.</p>
      <ul className="drum-map">
        {kit.sounds.map((s, i) => (
          <li key={s.id}>
            <button type="button" className="drum-map-row" onClick={() => drumSound(i)}>
              <span className="drum-map-name">{s.name}</span>
              <span className="drum-map-place">
                {place(s)}
                {s.head ? `, ${HEAD_NAMES[s.head]}` : ''}
                {s.feet ? ', feet' : ''}
              </span>
              <span className="drum-map-key">{i < 10 ? `Shift + ${(i + 1) % 10}` : ''}</span>
            </button>
          </li>
        ))}
      </ul>
    </SetupSection>
  );
}

function SetupSection({ id, title, summary, children }: { id: string; title: string; summary?: string; children: ReactNode }) {
  return (
    <details
      className="setup-section"
      open={sectionOpen[id] ?? true}
      onToggle={(e) => {
        sectionOpen[id] = e.currentTarget.open;
      }}
    >
      <summary className="setup-summary">
        <h3>{title}</h3>
        {summary && <span className="setup-summary-note">{summary}</span>}
      </summary>
      <div className="setup-section-body">{children}</div>
    </details>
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

const ENDINGS = ['', '1', '2', '3', '4', '1,2', '1,2,3', '2,3'];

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
          <span id="bar-markers-label">Markers</span>
          <div className="bar-marker-list" role="group" aria-labelledby="bar-markers-label">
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

// --- Layout: the layout of the view on screen (the full score, or one part) ------------------------

function ViewLayoutControls() {
  const score = useEditor((s) => s.score);
  const view = useEditor((s) => s.view);
  const appStaff = useEditor((s) => s.page.staffSize);
  const key = layoutKeyOf(score, view);
  const own = score.layouts?.[key];
  const layout = viewLayout(score, key);
  const where = layoutLabel(score, key);
  const isPart = key !== SCORE_LAYOUT;
  const breaks = Object.keys(layout.breaks ?? {}).length;
  const moved = Object.keys(layout.systemGaps ?? {}).length + Object.keys(layout.staffGaps ?? {}).length;
  const defaultSize = layoutStaffSize(undefined, key, appStaff);
  return (
    <div className="view-layout">
      <h3>Layout {where}</h3>
      {isPart && (
        <label className="labelled">
          <span>Staff size {where}</span>
          <select className="field" value={own?.staffSize ?? ''} onChange={(e) => setViewStaffSize((e.target.value || null) as StaffSizeId | null)}>
            <option value="">
              Default: {STAFF_SIZES[defaultSize].label} ({STAFF_SIZES[defaultSize].mm} mm)
            </option>
            {(Object.keys(STAFF_SIZES) as StaffSizeId[]).map((id) => (
              <option key={id} value={id}>
                {STAFF_SIZES[id].label} ({STAFF_SIZES[id].mm} mm)
              </option>
            ))}
          </select>
        </label>
      )}
      <p className="setup-note">
        {isPart ? 'Breaks and moved systems here apply to this part only. ' : 'Breaks and moved systems here apply to the full score only; each part has its own. '}
        Drag the handle at the left of a system to move it, or the one beside a staff to move that staff (on touch, press and hold the handle first).
      </p>
      {!isPart && <HideEmptyControls />}
      <div className="row wrap">
        <button type="button" className="btn" onClick={resetViewLayout} disabled={!moved}>
          Reset layout
        </button>
        <button type="button" className="btn" onClick={clearViewBreaks} disabled={!breaks}>
          Remove breaks{breaks ? ` (${breaks})` : ''}
        </button>
      </div>
    </div>
  );
}

// --- Layout quality: house style, note spacing, hide empty staves --------------------------------------

function EngravingControls() {
  const engraving = useEditor((s) => s.score.engraving);
  return (
    <div className="form-grid">
      <label className="labelled">
        <span>Style</span>
        <select className="field" value={houseOf(engraving)} onChange={(e) => setEngraving({ house: e.target.value as HouseStyleId })}>
          {(Object.keys(HOUSE_STYLES) as HouseStyleId[]).map((id) => (
            <option key={id} value={id}>
              {HOUSE_STYLES[id].label}
            </option>
          ))}
        </select>
      </label>
      <label className="labelled">
        <span>Note spacing</span>
        <select className="field" value={spacingOf(engraving)} onChange={(e) => setEngraving({ spacing: e.target.value as SpacingId })}>
          {(Object.keys(SPACINGS) as SpacingId[]).map((id) => (
            <option key={id} value={id}>
              {SPACINGS[id].label}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function HideEmptyControls() {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const layout = viewLayout(score, SCORE_LAYOUT);
  const on = !!layout.hideEmpty;
  const bar = locate(score, selection)?.measureIdx;
  // Staves: an ossia comes and goes with its staff, so it is not offered on its own.
  const instruments = instrumentPartIds({ ...score, parts: realParts(score.parts) });
  if (instruments.length < 2) return null;
  return (
    <div className="hide-empty">
      <div className="chips">
        <label className={`chip${on ? ' is-on' : ''}`}>
          <input type="checkbox" checked={on} onChange={(e) => setHideEmptyStaves({ hideEmpty: e.target.checked })} />
          Hide empty staves
        </label>
        {on && (
          <label className={`chip${layout.hideEmptyFirst ? ' is-on' : ''}`}>
            <input type="checkbox" checked={!!layout.hideEmptyFirst} onChange={(e) => setHideEmptyStaves({ hideEmptyFirst: e.target.checked })} />
            On the first system too
          </label>
        )}
      </div>
      {on && bar !== undefined && (
        <>
          <p className="setup-note">A staff with only rests on a system is left out there. Always show on the system with bar {barNumber(score, bar)}:</p>
          <div className="chips">
            {instruments.map(({ name, ids }) => {
              const kept = !!layout.shownStaves?.[bar]?.includes(ids[0]);
              return (
                <label key={ids[0]} className={`chip${kept ? ' is-on' : ''}`}>
                  <input type="checkbox" checked={kept} onChange={(e) => setStaffShownAtSelection(ids[0], e.target.checked)} />
                  {name}
                </label>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

// --- Chord playback ---

function chordPlaySummary(score: Score): string | undefined {
  const set = chordPlaySettings(score);
  if (set.style === 'off') return undefined;
  const label = CHORD_STYLES.find((s) => s.id === set.style)?.label;
  return set.muted ? `${label}, muted` : label;
}
