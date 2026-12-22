import type { TimeSig } from '../model/types';
import { useState, type FormEvent } from 'react';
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
import { Modal } from './Modal';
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
