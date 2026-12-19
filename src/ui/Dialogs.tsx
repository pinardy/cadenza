import type { TimeSig } from '../model/types';
import { useState, type FormEvent } from 'react';
import { BASE_TICKS } from '../model/durations';
import { INSTRUMENTS, instrumentsByFamily } from '../model/instruments';
import { soundsHint } from '../model/written';
import { keyLabel } from '../model/pitch';
import { createScore } from '../state/commands';
// Score templates
import { createFromTemplate } from '../state/commands';
import { TEMPLATES, templateSummary, type ScoreTemplate } from '../model/templates';
import { TemplatePicker } from './TemplatePicker';
import { useEditor } from '../state/store';
import { touch } from './guide';
import { GROUPS, formatBinding, helpRows, type Group } from './keymap';
import { isMac, labelOptions, useBindings, useHasKeyboard } from './keymapStore';
import { Modal } from './Modal';
import { useDesktop } from './useDesktop';
import { KEY_CHOICES, TimeField } from './BarSettings';

export function NewScoreDialog({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState('');
  const [composer, setComposer] = useState('');
  const [chosen, setChosen] = useState<string[]>(['violin']);
  const [key, setKey] = useState(0);
  const [time, setTime] = useState<TimeSig>({ beats: 4, beatType: 4 });
  const [bars, setBars] = useState(16);
  const [tempo, setTempo] = useState(96);
  const library = useEditor((s) => s.library);
  // Bar structure: pickup length in beats of the time signature (0 for none).
  const [pickup, setPickup] = useState(0);
  // Score templates: the chosen one sets instruments, key, time, tempo and length; Blank leaves the chips.
  const [template, setTemplate] = useState<ScoreTemplate>(TEMPLATES[0]);
  const custom = !template.instruments.length;
  function chooseTemplate(t: ScoreTemplate) {
    setTemplate(t);
    if (!t.instruments.length) return;
    setKey(t.key ?? 0);
    setTime(t.time ?? { beats: 4, beatType: 4 });
    setTempo(t.tempo ?? 96);
    setBars(t.bars ?? 16);
    setPickup(0);
  }
  function customise() {
    // Change instruments: the template's instruments become chips (names and doubles are lost).
    setChosen([...new Set(template.instruments.map((i) => i.instrument))]);
    setTemplate(TEMPLATES[0]);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (custom && !chosen.length) return;
    const { beats, beatType } = time;
    if (!custom) {
      createFromTemplate(template, {
        title,
        composer,
        key,
        time,
        bars: Math.max(1, Math.min(400, bars || 16)),
        tempo: Math.max(20, Math.min(300, tempo || 96)),
        pickup: pickup > 0 && pickup < beats ? (pickup * BASE_TICKS.w) / beatType : 0,
      });
      onClose();
      return;
    }
    createScore({
      title: title.trim(),
      composer: composer.trim(),
      instruments: INSTRUMENTS.filter((i) => chosen.includes(i.id)).map((i) => i.id),
      key,
      time,
      bars: Math.max(1, Math.min(400, bars || 16)),
      tempo: Math.max(20, Math.min(300, tempo || 96)),
      pickup: pickup > 0 && pickup < beats ? (pickup * BASE_TICKS.w) / beatType : 0,
    });
    onClose();
  }

  const toggle = (id: string) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));

  return (
    <Modal title="New score" onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <TemplatePicker chosen={template.id} onChoose={chooseTemplate} />
        <label className="labelled">
          <span>Title</span>
          <input className="field" value={title} placeholder={template.title ?? ''} onChange={(e) => setTitle(e.target.value)} autoFocus={!touch} />
        </label>
        <label className="labelled">
          <span>Composer</span>
          <input className="field" value={composer} placeholder={custom ? '' : 'Composer'} onChange={(e) => setComposer(e.target.value)} />
        </label>
        {!custom && (
          <div className="tmpl-instruments">
            <span className="tmpl-instruments-label">Instruments</span>
            <span className="tmpl-instruments-list">{templateSummary(template, 40)}</span>
            <button type="button" className="link" onClick={customise}>
              Change instruments
            </button>
          </div>
        )}
        {custom && <fieldset className="chips chip-groups">
          <legend>Instruments</legend>
          {instrumentsByFamily().map((group) => (
            <div key={group.family} className="chip-group" role="group" aria-label={group.label}>
              <span className="chip-group-label">{group.label}</span>
              {group.instruments.map((inst) => (
                <label key={inst.id} className={`chip${chosen.includes(inst.id) ? ' is-on' : ''}`} title={soundsHint(inst.id) ?? undefined}>
                  <input type="checkbox" checked={chosen.includes(inst.id)} onChange={() => toggle(inst.id)} />
                  {inst.name}
                </label>
              ))}
            </div>
          ))}
        </fieldset>}
        {custom && !chosen.length && <p className="form-error">Choose at least one instrument.</p>}
        <div className="form-grid">
          <label className="labelled">
            <span>Key signature</span>
            <select className="field" value={key} onChange={(e) => setKey(Number(e.target.value))}>
              {KEY_CHOICES.map((k) => (
                <option key={k} value={k}>
                  {keyLabel(k)}
                </option>
              ))}
            </select>
          </label>
          <TimeField
            value={time}
            onChange={(t) => {
              setTime(t);
              setPickup((p) => Math.min(p, t.beats - 1));
            }}
          />
          <label className="labelled">
            <span>Pickup bar</span>
            <select className="field" value={pickup} onChange={(e) => setPickup(Number(e.target.value))}>
              <option value={0}>None</option>
              {Array.from({ length: time.beats - 1 }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n} {n === 1 ? 'beat' : 'beats'}
                </option>
              ))}
            </select>
          </label>
          <label className="labelled">
            <span>Bars</span>
            <input className="field" type="number" min={1} max={400} value={bars} onChange={(e) => setBars(Number(e.target.value))} />
          </label>
          <label className="labelled">
            <span>Tempo</span>
            <input className="field" type="number" min={20} max={300} value={tempo} onChange={(e) => setTempo(Number(e.target.value))} />
          </label>
        </div>
        <p className="setup-note">{library === 'off' ? 'The score you have open stays one Undo away.' : 'The score you have open stays in Scores.'}</p>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={custom && !chosen.length}>
            Create score
          </button>
        </div>
      </form>
    </Modal>
  );
}

/**
 * Rows the keymap can't hold (mouse gestures). Key shortcuts come from the keymap
 * (src/ui/keymap.ts: COMMANDS), so a rebinding shows here at once; add new shortcuts there.
 */
const SHORTCUTS: [keys: string, what: string, group: Group][] = [
  // Range selection
  ['Shift + click', 'Select a passage from the selected note', 'Selection'],
];

/** The live shortcut table, by group. */
function ShortcutTable() {
  const bindings = useBindings();
  return (
    <>
      {GROUPS.map((group) => {
        const rows = [
          ...helpRows(group, bindings, labelOptions),
          ...SHORTCUTS.filter((r) => r[2] === group).map(([keys, label]) => ({ id: keys, keys: isMac ? keys.replace('Shift + ', '⇧-') : keys, label })),
        ];
        if (!rows.length) return null;
        return (
          <section key={group} aria-label={group}>
            <h4 className="shortcuts-group">{group}</h4>
            <dl className="shortcuts">
              {rows.map((r) => (
                <div key={r.id}>
                  <dt>{r.keys}</dt>
                  <dd>{r.label}</dd>
                </div>
              ))}
            </dl>
          </section>
        );
      })}
    </>
  );
}

const QUICK_START_TOUCH = [
  'Tap a rest in the score. The blue box is where the next note goes.',
  'Pick a note length on the keypad, then tap a piano key. The cursor moves on.',
  'To change a note, tap it and use the keys. Marks has dynamics and articulations.',
  'Or turn on Write and tap the staff to place notes where you tap.',
];

const QUICK_START_KEYS = [
  'Click a rest in the score. The blue box is where the next note goes.',
  'Press 1 to 6 for a note length, then A to G for the note. The cursor moves on.',
  'Press ↑ ↓ to move a note, 7 8 9 for accidentals. Marks has dynamics and articulations.',
  'Or turn on Write (N) and click the staff to place notes where you click.',
];

export function HelpDialog({ onClose, onKeys }: { onClose: () => void; /** Opens the Keyboard shortcuts dialog. */ onKeys?: () => void }) {
  const steps = touch ? QUICK_START_TOUCH : QUICK_START_KEYS;
  const hasKeyboard = useHasKeyboard();
  const bindings = useBindings();
  const lyricKey = bindings.lyrics?.[0];
  const chordKey = bindings.chordSymbol?.[0];
  const textKeys = lyricKey && chordKey ? `${formatBinding(lyricKey, labelOptions)} and ${formatBinding(chordKey, labelOptions)}` : '';
  // Pedalling: the pedal's shortcut, as the user has it bound.
  const pedalKey = bindings.pedal?.[0];
  // Theory tools: their shortcuts, as the user has them bound.
  const keyOf = (id: string) => (bindings[id]?.[0] ? formatBinding(bindings[id][0], labelOptions) : '');
  const theoryKeys = [keyOf('figuredBass'), keyOf('romanNumeral')].filter(Boolean).join(', ');
  const respellKeys = [keyOf('respell'), keyOf('respellForKey') && `${keyOf('respellForKey')} for the key`].filter(Boolean).join('; ');
  // Live recording
  const recordKey = bindings.record?.[0];
  // Desktop layout: the menu bar, command search, panels, status bar and right-click menu.
  const desktop = useDesktop();
  return (
    <Modal title="Help" onClose={onClose}>
      <h3 className="help-head">Write your first notes</h3>
      <ol className="help-steps">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      {/* Range selection */}
      <p className="setup-note">
        {touch
          ? 'To select a passage, press and hold a note, then tap the last note you want. Buttons above the keypad copy, paste, transpose, arrange and delete it. Pinch to zoom; drag a selected note up or down to change it.'
          : 'To select a passage, click a note, then Shift + click the last note you want. Transpose… in the menu moves the passage or the whole score to another key.'}
      </p>
      {/* Desktop layout */}
      {desktop && (
        <p className="setup-note">
          On a computer, every command is in the menu bar at the top: press Alt or F10 to reach it from the keyboard, then the underlined letter of a menu
          to open it (F for File, O for Notations), and a letter inside a menu to go to the next item that starts with it. Search commands
          {keyOf('commandSearch') ? ` (${keyOf('commandSearch')})` : ''} finds any command by name. Right-click a note, rest, bar or mark for its commands, or press
          Shift + F10 for the selection. The View menu shows or hides the keypad panel and the Properties panel beside the score; the status bar at the foot of the window
          shows what is selected, the page, the zoom and whether the file is saved (click the selection to go to a bar).
        </p>
      )}
      {/* Lyrics and chord symbols */}
      <p className="setup-note">
        Lyrics and chord symbols are on the keypad's Text keys{touch || !textKeys ? '' : ` (${textKeys})`}. Select a note, then type; each word or chord moves you on.
      </p>
      {/* Text and string markings */}
      <p className="setup-note">
        Text also has tempo and expression text and rehearsal marks; Strings has bowings, pizz./arco, harmonics, tremolos, fingering and string numbers. Pizz.
        plays plucked until the next arco; rit. and accel. slow down or speed up until the next tempo text.
      </p>
      {/* Text leftovers: free text, verses, two-note tremolos */}
      <p className="setup-note">
        {touch
          ? 'Staff text and system text go where the selected note is; drag them with a finger to fine-tune, double-tap to edit. Lyrics have up to five verses: pick one above the box. A two-note tremolo joins a note and the next one: enter them at half the value first.'
          : 'Staff text (Ctrl + Shift + X) and system text (Ctrl + Alt + X) go where the selected note is; drag to fine-tune, double-click to edit, Delete removes it. Lyrics have up to five verses: pick one above the box. Alt + T makes a two-note tremolo with the next note: enter both at half the value first.'}
      </p>
      {/* Drag items: marks moved by hand */}
      <p className="setup-note">
        {touch
          ? 'Dynamics, hairpins, slurs, text, lyrics, chord symbols, fingering, pedal marks and lines can be moved by hand: tap one to select it, or press and hold it, then drag. A selected hairpin or slur shows a handle at each end. Reset position puts it back.'
          : 'Dynamics, hairpins, slurs, text, lyrics, chord symbols, fingering, pedal marks and lines can be dragged into place; a selected one moves with the arrow keys (Ctrl: further). A selected hairpin or slur shows a handle at each end. Ctrl + Shift + P resets the mark (or every mark of the selected notes).'}
      </p>
      {/* MIDI */}
      <p className="setup-note">
        Have a MIDI keyboard? Turn it on in Score setup, then play: each key writes a note at the cursor, and keys pressed together write a chord. Open file
        also reads MIDI files, and the menu can export one.
      </p>
      {/* Pedalling */}
      <p className="setup-note">
        Sustain pedal{touch || !pedalKey ? '' : ` (${formatBinding(pedalKey, labelOptions)})`}: on a note, Ped., then *, then a change, then none; on a passage, the pedal
        goes down at its start and up at its end. Playback holds the notes until the pedal comes up. MIDI files keep their voices, tempo changes, pickup and pedal.
      </p>
      {/* Theory tools */}
      <p className="setup-note">
        Theory: the Text keys add figured bass under a bass note (6/4, 7, #6, 4-3) and Roman numerals under the staff (V7/V, ii6, viio7; Suggest names the
        chord){touch || !theoryKeys ? '' : ` (${theoryKeys})`}. The menu checks part-writing for consecutive fifths and octaves and notes out of range,
        respells notes{touch || !respellKeys ? '' : ` (${respellKeys})`} and adds note names as lyrics; Score setup shows note names on the notes.
      </p>
      {/* Live recording and film scoring */}
      <p className="setup-note">
        To record, select the bar to start at, then press Record in Practice{touch || !recordKey ? '' : ` (${formatBinding(recordKey, labelOptions)})`}: after a bar of
        clicks, play along on a MIDI keyboard, the on-screen piano{touch ? '' : ' or the computer keyboard (A S D F … are the white keys)'}. Stop with Space or Esc; undo takes
        back the whole take. Video and hit points in the menu lines a film up with the score.
      </p>
      {/* Microphone input */}
      <p className="setup-note">
        Sing or play a single line into a microphone: under Practice → Microphone{touch || !keyOf('microphone') ? '' : ` (${keyOf('microphone')})`}, choose Step entry to
        write each note at the cursor with the note value chosen, Real-time take to record along with the click, or Tuner. Notes are written as they sound; a
        transposing part shows them at written pitch. Use headphones for a take, so the click is not heard as a note.
      </p>
      {/* Lines and ornaments */}
      <p className="setup-note">
        The Ornament keys add mordents, turns, trill lines (with an accidental over the tr), breath marks, caesuras, arpeggios, octave lines and jazz falls, doits,
        scoops and plops. An octave line runs from the note to the next, or over a selected passage; notes under it are shown an octave away but keep sounding as
        written, and letters typed under it land where the reader expects. Score setup can draw pedal marks as lines.
      </p>
      {/* Review: versions, comments, timeline */}
      <p className="setup-note">
        Save version… in the menu keeps the score as it is now; under Versions you can preview it, compare it with the score (changed bars are tinted) or
        restore it. Add comment puts a yellow sticky note on a bar. The timeline shows every bar at a glance: click one to go there, drag to select bars.
      </p>
      {/* Performance mode */}
      <p className="setup-note">
        Perform shows the score (or the part on screen) full screen for reading on a stand. Tap the right or left of the screen, swipe, or use the arrow keys, Page
        Up and Page Down, Space or a page-turner pedal to turn; P plays or stops, and in scroll view S starts or pauses auto-scroll. Press and hold for options (two pages, half-page turns,
        scrolling at the tempo) and Exit, or press Esc. Setlists, under Scores, play several scores one after another. Pencil marks show on the stand unless they are hidden.
      </p>
      {/* Pencil marks */}
      <p className="setup-note">
        Pencil marks: turn on Pencil (top bar or menu) and draw on the score with a finger, stylus or mouse. Choose pencil, highlighter or eraser, a colour, a
        thickness or a stamp; two fingers still scroll and zoom, and once a stylus has drawn, fingers scroll. Marks stay with their bar, show in the score or
        part they were drawn in, undo like any edit and print unless turned off in the menu. Write notes (the note tool in the palette) turns what you draw on
        a staff into notes: a filled head and stem is a quarter (add flags for eighths and 16ths), a loop with a stem a half, a loop alone a whole; a zigzag
        is a quarter rest and a dot beside a note dots it.
      </p>
      <p className="setup-note">
        Not sure what a key does? Press it: its name shows at the top of the keypad. Undo is at the top. Your scores are kept in this browser as you work (open
        Scores to switch between them); use the menu to save a file.
      </p>
      <h3 className="help-head">Keyboard shortcuts</h3>
      <p className="setup-note">The number keys follow the Sibelius keypad.</p>
      {onKeys && hasKeyboard && (
        <div className="row">
          <button type="button" className="btn" onClick={onKeys}>
            Change shortcuts…
          </button>
        </div>
      )}
      <ShortcutTable />
      {/* The instrument recordings are CC BY 3.0, which asks for credit where people use them. */}
      <h3 className="help-head">Credits</h3>
      <p className="setup-note">
        Instrument sounds: FluidR3 GM SoundFont by Frank Wen (MIT), rendered by Benjamin Gleitzman's midi-js-soundfonts
        (CC BY 3.0). Notation: VexFlow (MIT) with the Bravura, Academico, Petaluma and Petaluma Script fonts (SIL Open Font Licence). Interface
        type: Instrument Sans and EB Garamond (SIL Open Font Licence). MP3 export: lamejs, a port of LAME (LGPL-3.0). PDF export: jsPDF and svg2pdf.js (MIT).
      </p>
    </Modal>
  );
}
