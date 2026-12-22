/**
 * Properties panel (desktop): what is selected, and its settings, beside the score, like Sibelius's
 * Inspector or Dorico's Properties panel. It never covers the score.
 *
 * Its sections follow the selection: a note or chord, a rest, a grace note, a selected mark (a
 * dynamic, a slur, a lyric...), a staff or system text, or a passage; and always the selected bar.
 * Every control goes through the command layer (src/state/commands.ts), one undo step per change,
 * so the score redraws as it is changed.
 */
import { useId, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { repeatWords } from '../model/barRepeats';
import { BASE_TICKS, tupletStack } from '../model/durations';
import { FREE_TEXT_PLACES, FREE_TEXT_STYLES, findFreeText, type FreeTextPlace, type FreeTextStyle } from '../model/freetext';
import { findOwner, GROUP_KINDS, ITEM_LABELS, parseItemKey, verticalOnly, type ItemGroup } from '../model/offsets';
import { drumKit, NOTEHEADS } from '../model/percussion';
import { pitchLabel } from '../model/pitch';
import { rangeLabel, rangeNotes, type Range } from '../model/range';
import { barNumber, keyAt, locate } from '../model/score';
import { canCross } from '../model/staves';
import { rehearsalLabels } from '../model/textmarks';
import { textAt } from '../model/text';
import { partShift, toWritten } from '../model/written';
import { canBeam, type BeamMode, type StemDir } from '../model/stems';
import type { Articulation, Courtesy, DurationBase, Dynamic, NoteEvent, NoteHead, Offset, Pitch, Score, Selection } from '../model/types';
import {
  accidental,
  addGrace,
  articulation,
  barTempoText,
  chooseBase,
  courtesyAccidental,
  crossStaff,
  deleteFreeText,
  deleteSelected,
  diatonicPassage,
  dynamic,
  ITEM_TEXT_KINDS,
  notehead,
  openFilter,
  rehearsalMark,
  resetPosition,
  scalePassage,
  setFreeTextOffset,
  setFreeTextProps,
  setItemDynamic,
  setItemOffset,
  setItemText,
  setBeam,
  setStem,
  setTempoAtBar,
  tie,
  toggleDot,
  toggleProperties,
} from '../state/commands';
import { useEditor } from '../state/store';
import { openArrange } from './ArrangeDialog';
import { BarSettings } from './BarSettings';
import { placeLabel, staffName } from './describe';

const COLLAPSED_KEY = 'cadenza:properties-collapsed';

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * The Properties panel. `onTranspose` opens the Transpose dialog (the passage section offers it).
 * `touchLayout`: a wide tablet (no menu bar), where the File menu shows the panel again and unfolding
 * it scrolls it into view under the keypad.
 */
export function PropertiesPanel({ onTranspose, touchLayout }: { onTranspose?: () => void; touchLayout?: boolean }) {
  const shown = useEditor((s) => s.properties);
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const bodyId = useId();
  if (!shown) return null;
  const collapse = (e: MouseEvent<HTMLElement>) => {
    // Tablets: the keypad fills most of the panel, so an unfolded Properties comes up to the top.
    const section = e.currentTarget.closest('section');
    if (touchLayout && collapsed) requestAnimationFrame(() => section?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }));
    setCollapsed(!collapsed);
    try {
      localStorage.setItem(COLLAPSED_KEY, collapsed ? '0' : '1');
    } catch {
      // Private mode: the choice lasts for this visit.
    }
  };
  return (
    <section className={`props${collapsed ? ' is-collapsed' : ''}`} aria-label="Properties" onKeyDown={keepKeys}>
      <header className="props-head">
        <h2 className="props-title">
          <button type="button" className="props-toggle" aria-expanded={!collapsed} aria-controls={bodyId} onClick={collapse}>
            Properties
          </button>
        </h2>
        <button type="button" className="props-close" aria-label="Hide Properties" title={`Hide Properties (${touchLayout ? 'the File menu' : 'View → Properties'} shows it again)`} onClick={() => toggleProperties(false)}>
          ×
        </button>
      </header>
      <div id={bodyId} className="props-body" hidden={collapsed}>
        {!collapsed && <Sections onTranspose={onTranspose} />}
      </div>
    </section>
  );
}

/**
 * Keys pressed on the panel's buttons stay in the panel: Space and Enter press the button, not Play,
 * and letters do not write notes. Fields are already left alone by the score's shortcuts (ignoreKey).
 * Ctrl and ⌘ combinations (Undo, Save) still reach the editor; Esc goes back to the score.
 */
function keepKeys(e: KeyboardEvent<HTMLElement>): void {
  const target = e.target as HTMLElement;
  if (e.ctrlKey || e.metaKey) {
    // A list or tick box has no undo of its own: Ctrl + Z after choosing a key undoes it in the score.
    // The score's shortcuts leave fields alone, so the press is passed on from the panel itself.
    if (target.tagName === 'SELECT' || (target as HTMLInputElement).type === 'checkbox') {
      e.preventDefault();
      e.stopPropagation();
      const { key, code, ctrlKey, metaKey, shiftKey, altKey } = e;
      e.currentTarget.dispatchEvent(new globalThis.KeyboardEvent('keydown', { key, code, ctrlKey, metaKey, shiftKey, altKey, bubbles: true, cancelable: true }));
    }
    return;
  }
  if (e.key === 'Escape') {
    if ((e.target as HTMLElement).closest('input, select, textarea')) return;
    document.querySelector<HTMLElement>('.sheet-inner')?.focus();
    return;
  }
  e.stopPropagation();
}

function Sections({ onTranspose }: { onTranspose?: () => void }) {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const range = useEditor((s) => s.range);
  const filtered = useEditor((s) => s.filtered);
  const item = useEditor((s) => s.item);
  const freeText = useEditor((s) => s.freeText);
  const loc = locate(score, selection);
  const itemKey = parseItemKey(item);
  const text = findFreeText(score, freeText);

  let main: ReactNode;
  if (itemKey && item && findOwner(score, itemKey.owner)) main = <MarkSection key={item} score={score} itemKey={item} group={itemKey.group} owner={itemKey.owner} />;
  else if (text && freeText) main = <FreeTextSection key={freeText} id={freeText} />;
  else if (range || filtered) main = <PassageSection score={score} range={(range ?? filtered?.range) as Range} filterLabel={filtered?.label} onTranspose={onTranspose} />;
  else if (loc && selection?.grace) main = <GraceSection score={score} selection={selection} />;
  else if (loc && loc.event.pitches.length) main = <NoteSection score={score} selection={selection as Selection} />;
  else if (loc) main = <RestSection score={score} selection={selection as Selection} />;
  else main = <p className="props-empty">Select a note, rest, mark or bar to see its properties here.</p>;

  return (
    <>
      {main}
      {loc && <BarSection key={loc.measureIdx} score={score} bar={loc.measureIdx} />}
    </>
  );
}

// --- Building blocks ----------------------------------------------------------------------------------

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section className="props-section" aria-labelledby={id}>
      <h3 id={id} className="props-section-title">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** A labelled row: the name on the left, the value or control on the right. */
function Row({ label, children, htmlFor }: { label: string; children: ReactNode; htmlFor?: string }) {
  return (
    <div className="props-row">
      {htmlFor ? (
        <label className="props-label" htmlFor={htmlFor}>
          {label}
        </label>
      ) : (
        <span className="props-label">{label}</span>
      )}
      <div className="props-value">{children}</div>
    </div>
  );
}

function SelectRow<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { id: T; label: string; disabled?: boolean }[]; onChange: (v: T) => void }) {
  const id = useId();
  return (
    <Row label={label} htmlFor={id}>
      <select id={id} className="field props-field" value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.id} value={o.id} disabled={o.disabled}>
            {o.label}
          </option>
        ))}
      </select>
    </Row>
  );
}

function CheckRow({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <label className="props-check">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/**
 * A text field that applies what is typed when it is left or Enter is pressed (one undo step), and
 * goes back to the score's text with Esc.
 */
function TextRow({ label, value, onCommit, placeholder }: { label: string; value: string; onCommit: (text: string) => void; placeholder?: string }) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <Row label={label} htmlFor={id}>
      <input
        id={id}
        className="field props-field"
        value={draft ?? value}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
          else if (e.key === 'Escape') {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
      />
    </Row>
  );
}

/** A number field that applies each number as it is typed or stepped (changes in a row share an undo step). */
function NumberField({ label, value, step, onChange, disabled }: { label: string; value: number; step: number; onChange: (n: number) => void; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className="props-num">
      <span>{label}</span>
      <input
        className="field props-field"
        type="number"
        step={step}
        value={draft ?? String(value)}
        disabled={disabled}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value.trim() !== '' && Number.isFinite(n)) onChange(n);
        }}
        onBlur={() => setDraft(null)}
      />
    </label>
  );
}

/** Offset from the automatic place, in staff spaces (right and up positive, as read on the page), with Reset position. */
function OffsetRows({ offset, vertical, onChange }: { offset: Offset | undefined; vertical: boolean; onChange: (o: Offset) => void }) {
  const o = offset ?? { dx: 0, dy: 0 };
  return (
    <>
      <div className="props-row">
        <span className="props-label">Offset</span>
        <div className="props-value props-offset" role="group" aria-label="Offset in staff spaces">
          <NumberField label="X" step={0.25} value={o.dx} disabled={vertical} onChange={(dx) => onChange({ dx, dy: o.dy })} />
          {/* Up is positive here, as on the page; the score stores down as positive. */}
          <NumberField label="Y" step={0.25} value={-o.dy || 0} onChange={(y) => onChange({ dx: o.dx, dy: -y })} />
        </div>
      </div>
      <div className="props-actions">
        <button type="button" className="btn props-btn" disabled={!offset} onClick={resetPosition}>
          Reset position
        </button>
      </div>
    </>
  );
}

// --- Notes, rests and grace notes ---------------------------------------------------------------------

const VALUES: { id: DurationBase; label: string }[] = [
  { id: 'w', label: 'Whole' },
  { id: 'h', label: 'Half' },
  { id: 'q', label: 'Quarter' },
  { id: '8', label: 'Eighth' },
  { id: '16', label: '16th' },
  { id: '32', label: '32nd' },
  { id: '64', label: '64th' },
];

const ACCIDENTALS = [
  { id: '-2', label: 'Double flat 𝄫' },
  { id: '-1', label: 'Flat ♭' },
  { id: '0', label: 'Natural ♮' },
  { id: '1', label: 'Sharp ♯' },
  { id: '2', label: 'Double sharp 𝄪' },
  // Quarter-tones, after the everyday ones.
  { id: '0.5', label: 'Half sharp ½♯' },
  { id: '1.5', label: 'Sharp and a half ♯½' },
  { id: '-0.5', label: 'Half flat ½♭' },
  { id: '-1.5', label: 'Flat and a half ♭½' },
];

const ARTICULATIONS: { id: Articulation; label: string; sign: string }[] = [
  { id: 'staccato', label: 'Staccato', sign: '\uE4A2' },
  { id: 'tenuto', label: 'Tenuto', sign: '\uE4A4' },
  { id: 'accent', label: 'Accent', sign: '\uE4A0' },
  { id: 'marcato', label: 'Marcato', sign: '\uE4AC' },
  { id: 'fermata', label: 'Fermata', sign: '\uE4C0' },
  { id: 'trill', label: 'Trill', sign: '\uE566' },
  { id: 'upbow', label: 'Up bow', sign: '\uE612' },
  { id: 'downbow', label: 'Down bow', sign: '\uE610' },
];

// Stems and beams
const STEMS: { id: '' | StemDir; label: string }[] = [
  { id: '', label: 'Automatic' },
  { id: 'up', label: 'Up' },
  { id: 'down', label: 'Down' },
];
const BEAMS: { id: '' | BeamMode; label: string }[] = [
  { id: '', label: 'Automatic' },
  { id: 'break', label: 'Start a new beam' },
  { id: 'join', label: 'Join to the beam before' },
  { id: 'none', label: 'No beam' },
];
const DYNAMICS: Dynamic[] = ['pppp', 'ppp', 'pp', 'p', 'mp', 'mf', 'f', 'ff', 'fff', 'ffff', 'sf', 'sfz', 'rfz', 'fp'];

function valueName(base: DurationBase, dots: number): string {
  const name = VALUES.find((v) => v.id === base)?.label ?? base;
  return `${dots === 2 ? 'Double dotted ' : dots ? 'Dotted ' : ''}${dots ? name.toLowerCase() : name}`;
}

/** The pitches as the staff shows them (written pitch for a transposing part), lowest first. */
function shownPitches(score: Score, partId: string, bar: number, pitches: Pitch[], concert: boolean): Pitch[] {
  const t = partShift(score, partId, concert);
  return pitches.map((p) => toWritten(p, t, keyAt(score, bar)));
}

function NoteSection({ score, selection }: { score: Score; selection: Selection }) {
  const loc = locate(score, selection)!;
  const ev = loc.event;
  const part = score.parts[loc.partIdx];
  const kit = drumKit(part.instrument);
  const concert = useEditor((s) => s.concertPitch);
  const pitches = shownPitches(score, part.id, loc.measureIdx, ev.pitches, concert);
  const alters = new Set(pitches.map((p) => p.alter));
  const alter = alters.size === 1 ? String(pitches[0].alter) : 'mixed';
  const heads = new Set(ev.pitches.map((p) => p.head ?? ev.head ?? ''));
  const head = heads.size === 1 ? [...heads][0] : 'mixed';
  const tuplets = tupletStack(ev);
  return (
    <Section title={ev.pitches.length > 1 ? 'Chord' : 'Note'}>
      <p className="props-where">
        {placeLabel(score, loc.measureIdx, loc.tick)} · {staffName(score.parts, loc.partIdx)}
      </p>
      <Row label={ev.pitches.length > 1 ? 'Pitches' : 'Pitch'}>
        <span className="props-text">{[...pitches].reverse().map(pitchLabel).join(' ')}</span>
      </Row>
      <SelectRow label="Duration" value={ev.base} options={VALUES} onChange={(b) => chooseBase(b)} />
      <div className="props-checks">
        <CheckRow label="Dotted" checked={ev.dots > 0} onChange={toggleDot} />
        <CheckRow label="Tied to next" checked={!!ev.tie} onChange={tie} />
      </div>
      <Row label="Voice">
        <span className="props-text">Voice {loc.voice}</span>
      </Row>
      {tuplets.length > 0 && (
        <Row label="Tuplet">
          <span className="props-text">{tuplets.map((t) => (t.actual === 3 && t.normal === 2 ? 'Triplet' : `${t.actual}:${t.normal}`)).join(' in ')}</span>
        </Row>
      )}
      {!kit && (
        <SelectRow
          label="Accidental"
          value={alter}
          options={[...(alter === 'mixed' ? [{ id: 'mixed', label: 'Mixed', disabled: true }] : []), ...ACCIDENTALS]}
          onChange={(a) => accidental(Number(a))}
        />
      )}
      {!kit && <CourtesyRow pitches={ev.pitches} />}
      <SelectRow
        label="Notehead"
        value={head}
        options={[...(head === 'mixed' ? [{ id: 'mixed', label: 'Mixed', disabled: true }] : []), { id: '', label: 'Normal' }, ...NOTEHEADS]}
        onChange={(h) => notehead((h || null) as NoteHead | null)}
      />
      <SelectRow label="Stem" value={ev.stem ?? ''} options={STEMS} onChange={(d) => setStem(d || null)} />
      {(canBeam(ev) || ev.beam) && <SelectRow label="Beam" value={ev.beam ?? ''} options={BEAMS} onChange={(b) => setBeam(b || null)} />}
      <div className="props-row props-row-wide">
        <span className="props-label" id={`${ev.id}-artics`}>
          Articulations
        </span>
        <div className="props-toggles" role="group" aria-labelledby={`${ev.id}-artics`}>
          {ARTICULATIONS.map((a) => {
            const on = !!ev.artics?.includes(a.id);
            return (
              <button key={a.id} type="button" className={`props-toggle-btn${on ? ' is-on' : ''}`} aria-pressed={on} aria-label={a.label} title={a.label} onClick={() => articulation(a.id)}>
                <span className="glyph props-glyph" aria-hidden="true">
                  {a.sign}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <SelectRow
        label="Dynamic"
        value={ev.dynamic ?? ''}
        options={[{ id: '', label: 'None' }, ...DYNAMICS.map((d) => ({ id: d, label: d }))]}
        onChange={(d) => {
          if (d) dynamic(d as Dynamic);
          else if (ev.dynamic) dynamic(ev.dynamic);
        }}
      />
      <NoteStates score={score} ev={ev} partId={part.id} />
    </Section>
  );
}

// --- Courtesy accidentals ---
const COURTESIES: { id: 'auto' | Courtesy; label: string }[] = [
  { id: 'auto', label: 'Where needed' },
  { id: 'show', label: 'Always' },
  { id: 'bracketed', label: 'In brackets' },
];

/** When the accidental shows: where the key and bar need it, always, or in brackets. */
function CourtesyRow({ pitches }: { pitches: Pitch[] }) {
  const set = new Set(pitches.map((p) => p.courtesy ?? 'auto'));
  const value = set.size === 1 ? [...set][0] : 'mixed';
  return (
    <SelectRow
      label="Show accidental"
      value={value}
      options={[...(value === 'mixed' ? [{ id: 'mixed' as const, label: 'Mixed', disabled: true }] : []), ...COURTESIES]}
      onChange={(c) => c !== 'mixed' && courtesyAccidental(c)}
    />
  );
}

/** Grace notes before it, cue, and cross-staff (with the moves on a piano). */
function NoteStates({ score, ev, partId }: { score: Score; ev: NoteEvent; partId: string }) {
  const piano = canCross(score, partId);
  const graces = ev.graces?.length ?? 0;
  return (
    <>
      {graces > 0 && (
        <Row label="Grace notes">
          <span className="props-text">
            {graces} before it ({ev.graces?.[0].slash ? 'acciaccatura' : 'appoggiatura'})
          </span>
        </Row>
      )}
      {ev.cue && (
        <Row label="Cue">
          <span className="props-text">Cue note{ev.cueLabel ? ` (${ev.cueLabel})` : ''}: small and silent</span>
        </Row>
      )}
      {piano && (
        <>
          <Row label="Staff">
            <span className="props-text">{ev.crossStaff === 'up' ? 'Crossed to the staff above' : ev.crossStaff === 'down' ? 'Crossed to the staff below' : 'Its own staff'}</span>
          </Row>
          <div className="props-actions">
            <button type="button" className="btn props-btn" disabled={ev.crossStaff === 'up'} onClick={() => crossStaff(-1)}>
              Staff above
            </button>
            <button type="button" className="btn props-btn" disabled={ev.crossStaff === 'down'} onClick={() => crossStaff(1)}>
              Staff below
            </button>
          </div>
        </>
      )}
    </>
  );
}

function RestSection({ score, selection }: { score: Score; selection: Selection }) {
  const loc = locate(score, selection)!;
  const ev = loc.event;
  const sign = repeatWords(score, score.parts[loc.partIdx], loc.measureIdx);
  if (sign) {
    return (
      <Section title="Repeat sign">
        <p className="props-where">
          {placeLabel(score, loc.measureIdx, loc.tick, ev.measureRest)} · {staffName(score.parts, loc.partIdx)}
        </p>
        <Row label="Plays">
          <span className="props-text">{sign.startsWith('Repeat of ') ? sign.slice(10).replace(/^b/, 'B') : 'Nothing: there are no bars to repeat'}</span>
        </Row>
        <p className="props-hint">Type a letter A to G to write a note in place of the sign.</p>
      </Section>
    );
  }
  return (
    <Section title="Rest">
      <p className="props-where">
        {placeLabel(score, loc.measureIdx, loc.tick, ev.measureRest)} · {staffName(score.parts, loc.partIdx)}
      </p>
      <Row label="Duration">
        <span className="props-text">{ev.measureRest ? 'Whole bar' : valueName(ev.base, ev.dots)}</span>
      </Row>
      <Row label="Bar rest">
        <span className="props-text">{ev.measureRest ? 'Yes: fills the bar' : 'No'}</span>
      </Row>
      <Row label="Voice">
        <span className="props-text">Voice {loc.voice}</span>
      </Row>
      <p className="props-hint">Type a letter A to G to write a note here.</p>
    </Section>
  );
}

function GraceSection({ score, selection }: { score: Score; selection: Selection }) {
  const loc = locate(score, selection)!;
  const grace = loc.event.graces?.find((g) => g.id === selection.grace);
  const concert = useEditor((s) => s.concertPitch);
  if (!grace) return null;
  const pitches = shownPitches(score, selection.partId, loc.measureIdx, grace.pitches, concert);
  // Grace notes are an eighth or shorter.
  const values = VALUES.filter((v) => BASE_TICKS[v.id] <= BASE_TICKS['8']);
  return (
    <Section title="Grace note">
      <p className="props-where">
        Before the note at {placeLabel(score, loc.measureIdx, loc.tick).toLowerCase()} · {staffName(score.parts, loc.partIdx)}
      </p>
      <Row label="Pitch">
        <span className="props-text">{[...pitches].reverse().map(pitchLabel).join(' ')}</span>
      </Row>
      <SelectRow label="Duration" value={grace.base} options={values.some((v) => v.id === grace.base) ? values : VALUES} onChange={(b) => chooseBase(b)} />
      <CheckRow label="Slashed (acciaccatura)" checked={!!grace.slash} onChange={(on) => addGrace(on)} />
      <CourtesyRow pitches={grace.pitches} />
    </Section>
  );
}

// --- A selected mark: a dynamic, hairpin, slur, text, lyric, chord symbol, rehearsal mark... ---------

function MarkSection({ score, itemKey, group, owner }: { score: Score; itemKey: string; group: ItemGroup; owner: string }) {
  const found = findOwner(score, owner)!;
  const kind = GROUP_KINDS[group][0];
  const offsets = found.kind === 'event' ? found.ev.offsets : found.bar.offsets;
  const moved = GROUP_KINDS[group].some((k) => offsets?.[k]);
  const textKind = ITEM_TEXT_KINDS[group];
  const sel = found.kind === 'event' ? { partId: found.partId, eventId: found.ev.id } : null;
  const partIdx = sel ? score.parts.findIndex((p) => p.id === sel.partId) : -1;
  return (
    <Section title={ITEM_LABELS[group]}>
      <p className="props-where">
        {found.kind === 'bar' ? `Bar ${barNumber(score, found.measureIdx)}` : `Bar ${barNumber(score, found.measureIdx)} · ${staffName(score.parts, partIdx)}`}
      </p>
      {group === 'dynamic' && found.kind === 'event' && (
        <SelectRow label="Dynamic" value={found.ev.dynamic ?? 'p'} options={DYNAMICS.map((d) => ({ id: d, label: d }))} onChange={(d) => setItemDynamic(d)} />
      )}
      {group === 'hairpin' && found.kind === 'event' && (
        <Row label="Kind">
          <span className="props-text">{found.ev.hairpinStart === 'dim' ? 'Diminuendo' : 'Crescendo'}</span>
        </Row>
      )}
      {textKind && sel && <TextRow key={itemKey} label="Text" value={textAt(score, sel, textKind)} onCommit={(t) => setItemText(t, itemKey)} />}
      {group === 'rehearsal' && found.kind === 'bar' && (
        <Row label="Mark">
          <span className="props-text">{rehearsalLabels(score).get(found.measureIdx) ?? ''}</span>
        </Row>
      )}
      <OffsetRows offset={moved ? (offsets?.[kind] ?? { dx: 0, dy: 0 }) : undefined} vertical={verticalOnly(kind)} onChange={setItemOffset} />
      <div className="props-actions">
        <button type="button" className="btn btn-danger props-btn" disabled={group === 'tuplet' || group === 'tuplet2'} onClick={deleteSelected}>
          Delete
        </button>
      </div>
      <p className="props-hint">Drag it on the score, or move it with the arrow keys (Ctrl for bigger steps).</p>
    </Section>
  );
}

const PLACE_LABELS: Record<FreeTextPlace, string> = { above: 'Above the staff', below: 'Below the staff', system: 'System text (top of the system)' };
const STYLE_LABELS: Record<FreeTextStyle, string> = { plain: 'Plain', italic: 'Italic', bold: 'Bold', boxed: 'Boxed' };

function FreeTextSection({ id }: { id: string }) {
  const score = useEditor((s) => s.score);
  const found = findFreeText(score, id);
  if (!found) return null;
  const { text, measureIdx } = found;
  const partIdx = score.parts.findIndex((p) => p.id === text.partId);
  return (
    <Section title={text.place === 'system' ? 'System text' : 'Staff text'}>
      <p className="props-where">
        {placeLabel(score, measureIdx, text.tick)}
        {partIdx >= 0 && text.place !== 'system' ? ` · ${staffName(score.parts, partIdx)}` : ''}
      </p>
      <TextRow label="Text" value={text.text} onCommit={(t) => setFreeTextProps({ text: t }, id)} />
      <SelectRow label="Placement" value={text.place} options={FREE_TEXT_PLACES.map((p) => ({ id: p, label: PLACE_LABELS[p] }))} onChange={(place) => setFreeTextProps({ place }, id)} />
      <SelectRow label="Style" value={text.style} options={FREE_TEXT_STYLES.map((s) => ({ id: s, label: STYLE_LABELS[s] }))} onChange={(style) => setFreeTextProps({ style }, id)} />
      <OffsetRows offset={text.offset} vertical={false} onChange={setFreeTextOffset} />
      <div className="props-actions">
        <button type="button" className="btn btn-danger props-btn" onClick={() => deleteFreeText(id)}>
          Delete
        </button>
      </div>
    </Section>
  );
}

// --- A passage --------------------------------------------------------------------------------------

const ARRANGE: { id: string; label: string; run: () => void }[] = [
  { id: 'explode', label: 'Explode…', run: () => openArrange('explode') },
  { id: 'reduce', label: 'Reduce…', run: () => openArrange('reduce') },
  { id: 'harmonise', label: 'Harmonise…', run: () => openArrange('harmonise') },
  { id: 'invert', label: 'Invert…', run: () => openArrange('invert') },
  { id: 'retrograde', label: 'Retrograde…', run: () => openArrange('retrograde') },
  { id: 'double', label: 'Double note values', run: () => void scalePassage(2) },
  { id: 'halve', label: 'Halve note values', run: () => void scalePassage(0.5) },
  { id: 'up', label: 'Up a step in the key', run: () => void diatonicPassage(1) },
  { id: 'down', label: 'Down a step in the key', run: () => void diatonicPassage(-1) },
];

function PassageSection({ score, range, filterLabel, onTranspose }: { score: Score; range: Range; filterLabel?: string; onTranspose?: () => void }) {
  const notes = rangeNotes(score, range).length;
  const staves = range.partIds.length;
  const first = score.parts.findIndex((p) => p.id === range.partIds[0]);
  const arrangeId = useId();
  return (
    <Section title={filterLabel ? 'Filtered selection' : 'Passage'}>
      <p className="props-where">
        {rangeLabel(range, score)} · {staves > 1 ? `${staves} staves` : first >= 0 ? staffName(score.parts, first) : ''}
      </p>
      <Row label="Contains">
        <span className="props-text">{filterLabel ?? `${notes} ${notes === 1 ? 'note' : 'notes'}`}</span>
      </Row>
      <div className="props-actions">
        {onTranspose && (
          <button type="button" className="btn props-btn" onClick={onTranspose}>
            Transpose…
          </button>
        )}
        <button type="button" className="btn props-btn" onClick={openFilter}>
          Filter…
        </button>
      </div>
      {!filterLabel && (
        <Row label="Arrange" htmlFor={arrangeId}>
          <select
            id={arrangeId}
            className="field props-field"
            value=""
            onChange={(e) => {
              ARRANGE.find((a) => a.id === e.target.value)?.run();
              e.target.value = '';
            }}
          >
            <option value="">Choose…</option>
            {ARRANGE.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        </Row>
      )}
    </Section>
  );
}

// --- The selected bar ------------------------------------------------------------------------------

function BarSection({ score, bar }: { score: Score; bar: number }) {
  const label = rehearsalLabels(score).get(bar);
  return (
    <Section title={`Bar ${barNumber(score, bar)}`}>
      <div className="props-bar">
        <BarSettings />
      </div>
      <TextRow label="Tempo" value={barTempoText(score, bar)} placeholder="Allegro, q = 120" onCommit={(t) => setTempoAtBar(t, bar)} />
      <CheckRow label={`Rehearsal mark${label ? ` (${label})` : ''}`} checked={score.bars[bar]?.rehearsal !== undefined} onChange={rehearsalMark} />
    </Section>
  );
}
