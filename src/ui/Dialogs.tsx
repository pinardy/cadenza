import type { TimeSig } from '../model/types';
import { useState, type FormEvent, type ReactNode } from 'react';
import { BASE_TICKS } from '../model/durations';
import { INSTRUMENTS } from '../model/instruments';
import { keyLabel } from '../model/pitch';
import { createScore } from '../state/commands';
// Score templates
import { createFromTemplate } from '../state/commands';
import { TEMPLATES, templateSummary, type ScoreTemplate } from '../model/templates';
import { TemplatePicker } from './TemplatePicker';
import { InstrumentPicker } from './InstrumentPicker';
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
      <form className="form new-score" onSubmit={submit}>
        <TemplatePicker chosen={template.id} onChoose={chooseTemplate} />
        <div className="new-score-names">
          <label className="labelled">
            <span>Title</span>
            <input className="field" value={title} placeholder={template.title ?? ''} onChange={(e) => setTitle(e.target.value)} autoFocus={!touch} />
          </label>
          <label className="labelled">
            <span>Composer</span>
            <input className="field" value={composer} placeholder={custom ? '' : 'Composer'} onChange={(e) => setComposer(e.target.value)} />
          </label>
        </div>
        {!custom && (
          <div className="tmpl-instruments">
            <span className="tmpl-instruments-label">Instruments</span>
            <span className="tmpl-instruments-list">{templateSummary(template, 40)}</span>
            <button type="button" className="link" onClick={customise}>
              Change instruments
            </button>
          </div>
        )}
        {custom && <InstrumentPicker chosen={chosen} onToggle={toggle} />}
        {custom && !chosen.length && <p className="form-error">Choose at least one instrument.</p>}
        <div className="form-grid new-score-grid">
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
        {/* Kept in view at the foot of the dialog, however far the templates and instruments scroll. */}
        <div className="dialog-foot">
          <p className="setup-note">{library === 'off' ? 'The score you have open stays one Undo away.' : 'The score you have open stays in Scores.'}</p>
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
          <HelpFold key={group} title={group} note={String(rows.length)} name="help-shortcuts">
            <dl className="shortcuts">
              {rows.map((r) => (
                <div key={r.id}>
                  <dt>{r.keys}</dt>
                  <dd>{r.label}</dd>
                </div>
              ))}
            </dl>
          </HelpFold>
        );
      })}
    </>
  );
}

const QUICK_START_TOUCH = [
  'Tap a rest in the score. The blue box is where the next note goes.',
  'Pick a note length on the keypad, then tap a piano key. The cursor moves on.',
  'To change a note, tap it and use the keys. Staccato, tenuto and accent are on the Notes keys; Marks has the rest.',
  'Or turn on Write and tap the staff to place notes where you tap.',
];

const QUICK_START_KEYS = [
  'Click a rest in the score. The blue box is where the next note goes.',
  'Press 1 to 6 for a note length, then A to G for the note. The cursor moves on.',
  'Press ↑ ↓ to move a note, 7 8 9 for accidentals. Staccato, tenuto and accent are on the Notes keys; Marks has the rest.',
  'Or turn on Write (N) and click the staff to place notes where you click.',
];

/** One folded Help topic: a short title and a few one-line points. */
type HelpTopic = { title: string; points: string[] };

/** A folding Help section. Sections that share a `name` close one another, so only one is open. */
function HelpFold({ title, note, name, children }: { title: string; note?: string; name: string; children: ReactNode }) {
  return (
    <details className="help-fold" name={name}>
      <summary className="help-fold-summary">
        <span>{title}</span>
        {note && <span className="help-fold-note">{note}</span>}
      </summary>
      <div className="help-fold-body">{children}</div>
    </details>
  );
}

export function HelpDialog({ onClose, onKeys }: { onClose: () => void; /** Opens the Keyboard shortcuts dialog. */ onKeys?: () => void }) {
  const steps = touch ? QUICK_START_TOUCH : QUICK_START_KEYS;
  const hasKeyboard = useHasKeyboard();
  const bindings = useBindings();
  // Shortcuts as the user has them bound, in brackets; nothing on touch or when unbound.
  const keyOf = (id: string) => (!touch && bindings[id]?.[0] ? ` (${formatBinding(bindings[id][0], labelOptions)})` : '');
  // Desktop layout: the menu bar, command search, panels, status bar and right-click menu.
  const desktop = useDesktop();

  const topics: HelpTopic[] = [
    {
      title: 'Select and change a passage',
      points: touch
        ? [
            'Press and hold a note, then tap the last note you want.',
            'The buttons above the keypad copy, paste, transpose, arrange and delete it.',
            'Pinch to zoom. Drag a selected note up or down to change it.',
          ]
        : ['Click a note, then Shift + click the last note you want.', 'Transpose… in the menu moves the passage, or the whole score, to another key.'],
    },
    ...(desktop
      ? [
          {
            title: 'Menus and command search',
            points: [
              'Every command is in the menu bar. Press Alt or F10 to reach it, then a menu’s underlined letter.',
              `Search commands${keyOf('commandSearch')} finds any command by name.`,
              'Right-click a note, rest, bar or mark for its commands (Shift + F10 for the selection).',
              'The View menu shows or hides the keypad and Properties panels.',
              'The status bar shows the selection, page, zoom and whether the file is saved.',
            ],
          },
        ]
      : []),
    {
      title: 'Lyrics, chords and text',
      points: [
        `Lyrics${keyOf('lyrics')} and chord symbols${keyOf('chordSymbol')} are on the keypad’s Text keys. Select a note, then type; each word or chord moves you on.`,
        'Score setup, under Guitar and chord charts, shows chords as capo shapes, numbers (1, 4, 5) or Roman numerals, and finds the easiest capo.',
        'Lyrics have up to five verses: pick one above the box.',
        `Text also has tempo text, expression text, rehearsal marks and fingering${keyOf('fingering')} (for any instrument, piano too). Rit. and accel. change the speed until the next tempo text.`,
        touch
          ? 'Staff text and system text go where the selected note is. Double-tap to edit.'
          : 'Staff text (Ctrl + Shift + X) and system text (Ctrl + Alt + X) go where the selected note is. Double-click to edit.',
      ],
    },
    {
      title: 'Strings, ornaments and lines',
      points: [
        'Strings has bowings, pizz. and arco, harmonics, tremolos, string numbers and fingering again. It shows when the score has strings, harp or guitars; Drums, when it has percussion: its Groove key fills bars with a beat.',
        `A two-note tremolo${touch ? '' : ' (Alt + T)'} joins a note and the next one: enter both at half the value first.`,
        'Ornament has mordents, turns, trills, arpeggios, octave lines and jazz falls, doits, scoops and plops. Breath marks are in Marks, beside the fermata.',
        'An octave line runs to the next note, or over a selected passage. The notes still sound as written.',
      ],
    },
    {
      title: 'Move marks by hand',
      points: [
        'Dynamics, hairpins, slurs, text, lyrics, chord symbols, fingering, pedal marks and lines can be dragged into place.',
        touch ? 'Tap a mark to select it, or press and hold it, then drag.' : 'A selected mark also moves with the arrow keys (hold Ctrl to move further).',
        'A selected hairpin or slur has a handle at each end.',
        touch ? 'Reset position puts a mark back.' : 'Ctrl + Shift + P puts a mark back.',
      ],
    },
    {
      title: 'Sustain pedal',
      points: [
        `On a note, Pedal${keyOf('pedal')} steps through Ped., *, a pedal change and none.`,
        'On a passage, the pedal goes down at the start and up at the end.',
        'Playback holds the notes until the pedal comes up. Score setup can draw pedal marks as lines.',
      ],
    },
    {
      title: 'Re-input pitches',
      points: [
        `Keep a rhythm and give it new notes: select a note or passage, then Re-input pitches${touch ? ' in the menu' : keyOf('reinput')}.`,
        touch ? 'Each piano key changes the next note; rests are skipped.' : 'Each letter, piano key or MIDI key changes the next note; rests are skipped. Keys played together make a chord.',
        touch ? 'Tied notes change together. Tap the score to stop.' : 'Tied notes change together. Shift + letter, sharps, flats and ↑ ↓ change the note just re-input. Esc stops.',
      ],
    },
    {
      title: 'MIDI keyboard and files',
      points: [
        'Turn the MIDI keyboard on in Score setup, then play: each key writes a note at the cursor, and keys pressed together write a chord.',
        'Open file reads MIDI files, and the menu exports one. Voices, tempo changes, pickup and pedal are kept.',
        'Copy link… in the menu packs the whole score into a link to send. Nothing is uploaded; whoever opens it gets a copy. Long scores are better sent as a file.',
      ],
    },
    {
      title: 'Record a take',
      points: [
        `Select the bar to start at, then press Record in Practice${keyOf('record')}.`,
        `After a bar of clicks, play on a MIDI keyboard${touch ? ' or the on-screen piano' : ', the on-screen piano or the computer keyboard (A S D F … are the white keys)'}.`,
        'Stop with Space or Esc. Undo takes back the whole take.',
        'Video and hit points in the menu lines a film up with the score.',
      ],
    },
    {
      title: 'Sing or play into a microphone',
      points: [
        `Open Practice → Microphone${keyOf('microphone')}. It hears one line at a time.`,
        'Step entry writes each note at the cursor. Real-time take records along with the click. Tuner shows the pitch.',
        'Use headphones for a take, so the click is not heard as a note.',
      ],
    },
    {
      title: 'Play along with the score',
      points: [
        'Open Practice → Play along. Choose your part, the bars, and a MIDI keyboard, the microphone or the on-screen keys.',
        'Wait for me stays on each note until you play it. In time counts you in and plays on.',
        'Marks show which notes were right, early, late, wrong or missed. They are never saved in the score.',
      ],
    },
    {
      title: 'Theory tools',
      points: [
        `The Text keys add figured bass${keyOf('figuredBass')} under a bass note and Roman numerals${keyOf('romanNumeral')} under the staff. Suggest names the chord.`,
        'The menu checks part-writing for consecutive fifths and octaves, and for notes out of range.',
        `It also respells notes${keyOf('respell')} and adds note names as lyrics. Score setup shows note names on the notes.`,
      ],
    },
    {
      title: 'Versions, comments and the timeline',
      points: [
        'Save version… keeps the score as it is now. Under Versions you can preview it, compare it or restore it.',
        'Add comment puts a sticky note on a bar.',
        'The timeline shows every bar: click one to go there, drag to select bars.',
      ],
    },
    {
      title: 'Perform from the score',
      points: [
        'Perform shows the score, or the part on screen, full screen.',
        'Turn pages with a tap at the side, a swipe, the arrow keys, Space or a page-turner pedal.',
        'P plays or stops. In scroll view, S starts or pauses auto-scroll.',
        'Press and hold for options and Exit, or press Esc.',
        'Setlists, under Scores, play several scores one after another.',
      ],
    },
    {
      title: 'Pencil marks and handwriting',
      points: [
        'Turn on Pencil and draw on the score with a finger, stylus or mouse. Two fingers still scroll and zoom.',
        'Choose pencil, highlighter or eraser, a colour, a thickness or a stamp.',
        'Marks stay with their bar, undo like any edit, and print unless turned off in the menu.',
        'Write notes turns what you draw on a staff into notes: a filled head with a stem is a quarter, a loop with a stem a half, a loop alone a whole.',
        'Add flags for eighths and 16ths. A zigzag is a quarter rest. A dot beside a note dots it.',
      ],
    },
    {
      title: 'Saving your work',
      points: ['Scores are kept in this browser as you work. Open Scores to switch between them.', 'Use the menu to save a file.'],
    },
  ];

  return (
    <Modal title="Help" onClose={onClose}>
      <h3 className="help-head">Write your first notes</h3>
      <ol className="help-steps">
        {steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p className="setup-note">Not sure what a key does? Press it: its name shows at the top of the keypad.</p>

      <h3 className="help-head">How to…</h3>
      {topics.map((topic) => (
        <HelpFold key={topic.title} title={topic.title} name="help-topic">
          <ul className="help-points">
            {topic.points.map((point) => (
              <li key={point}>{point}</li>
            ))}
          </ul>
        </HelpFold>
      ))}

      <h3 className="help-head">Keyboard shortcuts</h3>
      <p className="setup-note">The number keys follow the Sibelius keypad.</p>
      <ShortcutTable />
      {onKeys && hasKeyboard && (
        <div className="row help-keys">
          <button type="button" className="btn" onClick={onKeys}>
            Change shortcuts…
          </button>
        </div>
      )}

      {/* The instrument recordings are CC BY 3.0, which asks for credit where people use them. */}
      <h3 className="help-head">About</h3>
      <HelpFold title="Credits" name="help-about">
        <ul className="help-points">
          <li>Instrument sounds: FluidR3 GM SoundFont by Frank Wen (MIT), rendered by Benjamin Gleitzman's midi-js-soundfonts (CC BY 3.0).</li>
          <li>Notation: VexFlow (MIT) with the Bravura, Academico, Petaluma and Petaluma Script fonts (SIL Open Font Licence).</li>
          <li>Interface type: Instrument Sans and EB Garamond (SIL Open Font Licence).</li>
          <li>MP3 export: lamejs, a port of LAME (LGPL-3.0). PDF export: jsPDF and svg2pdf.js (MIT).</li>
        </ul>
      </HelpFold>
    </Modal>
  );
}
