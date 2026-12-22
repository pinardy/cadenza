import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
// Capo and number charts
import { ChordViewControls, useChordViewSummary } from './ChordViewControls';
import { clearSetupTarget, setupTarget } from './setupTarget';
// --- Chord playback ---
import { ChordPlayControls } from './ChordPlaySection';
import { CHORD_STYLES, chordPlaySettings } from '../model/chordplay';
import { instrumentsByFamily } from '../model/instruments';
import { drumKit, type DrumSound } from '../model/percussion';
import { soundsHint } from '../model/written';
import { barNumber, isGroupEnd, keyAt, locate, timeAt } from '../model/score';
import { keyLabel, keyName } from '../model/pitch';
import { timeId } from '../model/durations';
import { openBarDialog } from './BarDialog';
import { openTitlePage } from './TitlePage';
import type { Clef, Score, TimeSig } from '../model/types';
import { addInstrument, movePart, removePart, renamePart, setClef, setView, setZoom, toggleConcertPitch, toggleMute, drumSound } from '../state/commands';
// Properties panel: the selected bar's settings (shared with Properties on desktop)
import { BarSettings, CLEFS } from './BarSettings';
import { toggleProperties } from '../state/commands';
import { useDesktop } from './useDesktop';
import { setPageSettings } from '../state/commands';
import { setPedalLines } from '../state/commands';
import { AppearanceControls } from './AppearanceControls';
import { clearViewBreaks, resetViewLayout, setViewStaffSize } from '../state/commands';
import { instrumentPartIds, setEngraving, setHideEmptyStaves, setStaffShownAtSelection } from '../state/commands';
import { HOUSE_STYLES, houseOf, SPACINGS, spacingOf } from '../render/house';
import type { HouseStyleId, SpacingId } from '../model/types';
import { layoutKeyOf, layoutLabel, layoutStaffSize, SCORE_LAYOUT, viewLayout } from '../model/layouts';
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

/** With more instruments than this, each takes one line and its actions open on request. */
const COMPACT_FROM = 4;

export function SetupPanel({ onClose, onMixer }: { onClose: () => void; onMixer?: () => void }) {
  const score = useEditor((s) => s.score);
  const view = useEditor((s) => s.view);
  const zoom = useEditor((s) => s.zoom);
  const concertPitch = useEditor((s) => s.concertPitch);
  const noteNames = useEditor((s) => s.noteNames);
  const page = useEditor((s) => s.page);
  const [toAdd, setToAdd] = useState('piano');
  // Opened by a command for one section (Capo…): that one is unfolded and brought into view.
  const [target] = useState(() => {
    const id = setupTarget();
    if (id) sectionOpen[id] = true;
    return id;
  });
  useEffect(() => {
    clearSetupTarget();
    if (!target) return;
    const frame = requestAnimationFrame(() => {
      const section = document.querySelector<HTMLElement>(`.setup-section[data-section="${target}"]`);
      section?.scrollIntoView({ block: 'start' });
      section?.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [target]);
  const midiKeyboard = useMidiKeyboard();
  const movementSummary = useMovementSummary();
  // Search: the sections decide for themselves whether they match; this only notices when none does.
  const [query, setQuery] = useState('');
  const [none, setNone] = useState(false);
  const matches = useRef(new Map<string, boolean>());
  const filter = useMemo(
    () => ({
      query,
      report: (id: string, match: boolean | null) => {
        if (match === null) matches.current.delete(id);
        else matches.current.set(id, match);
        setNone(![...matches.current.values()].some(Boolean));
      },
    }),
    [query],
  );

  // Properties panel
  const desktop = useDesktop();
  // Staves: ossias are not instruments.
  const parts = realParts(score.parts);
  const instruments = parts.filter((_, i) => !isGroupEnd(parts, i));
  // A long list keeps to one line an instrument; its actions open under the one being changed.
  const compact = instruments.length > COMPACT_FROM;
  const [openPart, setOpenPart] = useState<string | null>(null);

  return (
    <Modal title="Score setup" kind="sheet" onClose={onClose}>
      <SetupFilter.Provider value={filter}>
      <input className="field setup-search" type="search" placeholder="Search setup" aria-label="Search setup" value={query} onChange={(e) => setQuery(e.target.value)} />
      {query.trim() && none && <p className="setup-note" role="status">No setting matches “{query.trim()}”.</p>}
      <SetupSection id="instruments" icon="piano" title="Instruments">
        <ul className="part-list">
          {parts.map((part, i) => {
            const second = isGroupEnd(parts, i);
            const open = !compact || openPart === part.id;
            return (
              <li key={part.id} className={`part-row${second ? ' is-second' : ''}${compact ? ' is-compact' : ''}`}>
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
                {!second && compact && (
                  <button
                    type="button"
                    className={`tool tool-light part-more${part.muted ? ' is-warn' : ''}`}
                    aria-expanded={open}
                    aria-label={`Actions for ${part.name}${part.muted ? ' (muted)' : ''}`}
                    title={part.muted ? `${part.name} is muted. Unmute, move or remove it` : `Mute, move or remove ${part.name}`}
                    onClick={() => setOpenPart(open ? null : part.id)}
                  >
                    <Icon name={part.muted ? 'mute' : 'more'} size={18} />
                  </button>
                )}
                {!second && open && (
                  <div className="part-actions">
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
                {!second && open && soundsHint(part.instrument) && <p className="part-hint">{soundsHint(part.instrument)}</p>}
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
            <Icon name="plus" size={16} />
            Add instrument
          </button>
        </div>
      </SetupSection>

      <DrumMapSection />

      {/* Key and time: the selected bar's key and time signature, with a way into the bar settings
          (in Properties beside the score on desktop, right here on phones and tablets). */}
      <KeyTimeSection
        desktop={desktop}
        onBarSettings={() => {
          toggleProperties(true);
          onClose();
          // Bring the bar's settings into view in Properties once it has drawn.
          requestAnimationFrame(() => requestAnimationFrame(scrollToBarSettings));
        }}
      />

      {/* --- Title page: a dialog of its own, where all its lines can be read together --- */}
      <SetupSection id="titlepage" icon="fileLines" title="Title page">
        <p className="setup-note">Title, subtitle, composer, arranger, lyricist, dedication and copyright, printed on the first page.</p>
        <div className="row wrap">
          <button
            type="button"
            className="btn"
            onClick={() => {
              onClose();
              openTitlePage();
            }}
          >
            <Icon name="fileLines" size={16} />
            Edit title page…
          </button>
        </div>
      </SetupSection>

      {/* --- Movements --- */}
      <SetupSection id="movements" icon="list" title="Movements" summary={movementSummary}>
        <MovementsControls />
      </SetupSection>

      <SetupSection id="view" icon="eye" title="View">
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
        <AppearanceControls />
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
        <CourtesyControls />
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
      <SetupSection id="chordplay" icon="chord" title="Chord playback" summary={chordPlaySummary(score)}>
        <ChordPlayControls onMixer={onMixer} />
      </SetupSection>

      {/* --- MIDI keyboard --- */}
      <SetupSection id="midi" icon="keyboard" title="MIDI keyboard" summary={midiKeyboard.on ? 'On' : undefined}>
        <p className="setup-note">Play notes on a keyboard plugged into this device. Keys pressed together write a chord.</p>
        {midiSupported() ? (
          <div className="row wrap">
            <button
              type="button"
              className={`btn${midiKeyboard.on ? '' : ' btn-primary'}`}
              aria-pressed={midiKeyboard.on}
              onClick={toggleMidiKeyboard}
            >
              <Icon name="keyboard" size={16} />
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
      </SetupFilter.Provider>
    </Modal>
  );
}

// --- Key and time: the selected bar's key and time signature, and the way to the bar settings ---------

function KeyTimeSection({ desktop, onBarSettings }: { desktop: boolean; onBarSettings: () => void }) {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const bar = locate(score, selection)?.measureIdx ?? 0;
  const key = keyAt(score, bar);
  const time = timeAt(score, bar);
  const shortKey = `${pretty(keyName(key))} major`;
  return (
    <SetupSection id="keytime" icon="barlineDouble" title="Key and time" summary={`${shortKey}, ${timeId(time)}`}>
      {desktop ? (
        <>
          <p className="setup-note">At bar {barNumber(score, bar)}. A change starts at the selected bar and runs until the next change.</p>
          <dl className="keytime">
            <div className="keytime-item">
              <dt>Key signature</dt>
              <dd>{keyLabel(key)}</dd>
              <button type="button" className="btn keytime-change" aria-label="Change key signature" onClick={() => openBarDialog('key')}>
                <Icon name="pencil" size={16} />
                Change…
              </button>
            </div>
            <div className="keytime-item">
              <dt>Time signature</dt>
              <dd>{timeLabel(time)}</dd>
              <button type="button" className="btn keytime-change" aria-label="Change time signature" onClick={() => openBarDialog('time')}>
                <Icon name="pencil" size={16} />
                Change…
              </button>
            </div>
          </dl>
          <div className="keytime-more">
            <button type="button" className="btn" onClick={onBarSettings}>
              <Icon name="panelRight" size={16} />
              Open bar settings
            </button>
            <p className="setup-note">Barlines, repeats, endings, clef changes and breaks, in the Properties panel beside the score.</p>
          </div>
        </>
      ) : (
        // Phones and tablets have no Properties panel: the selected bar's settings are here, key and time first.
        <BarSettings />
      )}
    </SetupSection>
  );
}

/** Scroll Properties (only its own scrolling area, not the page) so the bar's settings are at the top. */
function scrollToBarSettings() {
  const target = document.querySelector<HTMLElement>('.props-bar')?.closest<HTMLElement>('.props-section');
  let box = target?.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (!target || !box) return;
  box.scrollTo({ top: box.scrollTop + target.getBoundingClientRect().top - box.getBoundingClientRect().top, behavior: 'smooth' });
}

const pretty = (s: string) => s.replace('#', '♯').replace('b', '♭');

function timeLabel(t: TimeSig): string {
  return t.symbol === 'common' ? 'Common time (4/4)' : t.symbol === 'cut' ? 'Cut time (2/2)' : `${t.beats}/${t.beatType}`;
}

// --- Guitar and rhythm section: tablature, tuning, chord diagrams --------------------------------------

function GuitarSection({ instruments }: { instruments: Score['parts'] }) {
  const fretted = instruments.filter((p) => isFretted(p.instrument));
  const shown = instruments.filter((p) => isFretted(p.instrument) || p.chordDiagrams);
  const others = instruments.filter((p) => !isFretted(p.instrument) && !p.chordDiagrams);
  const tabs = fretted.filter((p) => p.tab).length;
  const summary = [useChordViewSummary(), tabs ? `Tablature on ${tabs}` : ''].filter(Boolean).join(', ');
  return (
    <SetupSection id="guitar" icon="textT" title="Guitar and chord charts" summary={summary || undefined}>
      <ChordViewControls />
      <h3 className="setup-subhead">Tablature and diagrams</h3>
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
    <SetupSection id="review" icon="comment" title="Comments" summary={author ? initials(author) : undefined}>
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

/** Which sections are open: Instruments starts open and the rest folded; the choice lasts while the app is open. */
const sectionOpen: Record<string, boolean> = { instruments: true };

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
    <SetupSection id="drums" icon="drum" title={`Drum map (${part.name})`}>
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

/** What is typed in the search box at the top of Score setup ('' when nothing is). */
const SetupFilter = createContext<{ query: string; report: (id: string, match: boolean | null) => void }>({ query: '', report: () => {} });

/** Whether every word of `query` is somewhere in `text`. */
export const setupMatches = (text: string, query: string): boolean => {
  const hay = text.toLowerCase();
  return query.toLowerCase().split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
};

function SetupSection({ id, icon, title, summary, children }: { id: string; icon: string; title: string; summary?: string; children: ReactNode }) {
  const filter = useContext(SetupFilter);
  const query = filter.query.trim();
  const box = useRef<HTMLDetailsElement>(null);
  // Searching: a section whose heading or settings name what was typed opens, the others step aside.
  const [match, setMatch] = useState(true);
  useEffect(() => {
    const found = !query || setupMatches(`${title} ${box.current?.textContent ?? ''}`, query);
    setMatch(found);
    filter.report(id, found);
    return () => filter.report(id, null);
  }, [filter, query, title, id]);
  return (
    <details
      ref={box}
      className="setup-section"
      data-section={id}
      hidden={!!query && !match}
      open={query ? match : (sectionOpen[id] ?? false)}
      onToggle={(e) => {
        if (!query) sectionOpen[id] = e.currentTarget.open;
      }}
    >
      <summary className="setup-summary">
        <span className="setup-summary-icon" aria-hidden="true">
          <Icon name={icon} size={20} />
        </span>
        <h3>{title}</h3>
        {summary && <span className="setup-summary-note">{summary}</span>}
      </summary>
      <div className="setup-section-body">{children}</div>
    </details>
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
          <Icon name="restore" size={16} />
          Reset layout
        </button>
        <button type="button" className="btn" onClick={clearViewBreaks} disabled={!breaks}>
          <Icon name="erase" size={16} />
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

// --- Courtesy accidentals: reminders after a bar that altered a note (off unless asked for) ---------

function CourtesyControls() {
  const on = useEditor((s) => !!s.score.engraving?.reminders);
  return (
    <>
      <div className="chips">
        <label className={`chip${on ? ' is-on' : ''}`}>
          <input type="checkbox" checked={on} onChange={(e) => setEngraving({ reminders: e.target.checked })} />
          Courtesy accidentals
        </label>
      </div>
      <p className="setup-note">{on ? 'A note altered in one bar shows its accidental again the first time it comes back in the next.' : 'Accidentals show where the key and the bar need them, and where a note asks for it.'}</p>
    </>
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
