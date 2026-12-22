/**
 * Drum groove… (Notes menu, the phone's menu and the keypad's Drums category): choose a groove, see
 * and hear it, and fill bars of a drum kit staff with it. The grooves are in src/model/grooves.ts;
 * writing them is in src/model/grooveFill.ts.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { DEFAULT_GROOVE, eighthsAt, fillsFor, formFor, isSwung, planGroove, previewGroove, variationsOf, type FillEvery, type GrooveOptions, type GrooveSpot, type Variation } from '../model/grooveFill';
import { GROOVES, GROOVE_STYLES } from '../model/grooves';
import { barNumber, locate, pickupTicks, timeAt } from '../model/score';
import { realParts } from '../model/staves';
import type { Score, TimeSig } from '../model/types';
import { engrave } from '../render/engrave';
import { addInstrument, closeGrooves, visiblePartIds } from '../state/commands';
import { SOUND_FAILED } from '../audio/player';
import { hear, stopHearing, writeGroove } from '../state/grooves';
import { useEditor } from '../state/store';
import { Choice } from './Choice';
import { Icon } from './icons';
import { Modal } from './Modal';

/** The last choices, kept while the app is open. */
let last: GrooveOptions = DEFAULT_GROOVE;

const VARIATIONS: Record<Variation, string> = { simple: 'Simpler', main: 'Standard', busy: 'Busier' };
const TIMES = [...new Set(GROOVES.flatMap((g) => Object.keys(g.forms)))].sort((a, b) => parseInt(a) - parseInt(b));

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const timeName = (t: TimeSig) => `${t.beats}/${t.beatType}`;

/** "Bar 5", "Bars 5–8 and 12": bars by their printed numbers, runs put together. */
function barList(score: Score, bars: number[]): string {
  const runs: [number, number][] = [];
  for (const b of bars) {
    const run = runs[runs.length - 1];
    if (run && run[1] === b - 1) run[1] = b;
    else runs.push([b, b]);
  }
  const names = runs.map(([a, b]) => (a === b ? `${barNumber(score, a)}` : `${barNumber(score, a)}–${barNumber(score, b)}`));
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more places`] : names;
  return `${bars.length > 1 ? 'Bars' : 'Bar'} ${shown.length > 1 ? `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}` : shown[0]}`;
}

/** The first bar after a pickup. */
const firstBar = (score: Score, from: number, to: number) => (from === 0 && to > 0 && pickupTicks(score) ? 1 : from);

/** The first bar any groove can go in (the last bar when there is none). */
function leadBar(score: Score, from: number, to: number): number {
  for (let bar = from; bar < to; bar++) if (GROOVES.some((g) => formFor(g, timeAt(score, bar)))) return bar;
  return to;
}

/** The little score to show and play, the same one until a choice that changes it. */
function usePreview(score: Score, partId: string, bar: number, { groove, variation, fillEvery, fill, crash, countIn, replace }: GrooveOptions): Score | null {
  return useMemo(
    () => previewGroove(score, { partId, from: bar, to: bar }, { groove, variation, fillEvery, fill, crash, countIn, replace }),
    [score, partId, bar, groove, variation, fillEvery, fill, crash, countIn, replace],
  );
}

export function GrooveDialog() {
  const hasKit = useEditor((s) => realParts(s.score.parts).some((p) => p.instrument === 'drum-kit'));
  return (
    <Modal title="Drum groove" onClose={closeGrooves}>
      {hasKit ? <GrooveForm /> : <NoKit />}
    </Modal>
  );
}

function NoKit() {
  return (
    <div className="form">
      <p className="setup-note">Grooves are written on a drum kit staff, and this score has none yet.</p>
      <div className="row end">
        <button type="button" className="btn" onClick={closeGrooves}>
          Cancel
        </button>
        <button type="button" className="btn btn-primary" onClick={() => addInstrument('drum-kit')}>
          Add a drum kit
        </button>
      </div>
    </div>
  );
}

function GrooveForm() {
  const score = useEditor((s) => s.score);
  const range = useEditor((s) => s.range);
  const cursor = useEditor((s) => s.selection);
  const shown = useEditor((s) => visiblePartIds(s).join()).split(',');
  const kits = realParts(score.parts).filter((p) => p.instrument === 'drum-kit');

  // The staff: the one selected, else one in the passage, else one on screen, else the first.
  const [partId, setPartId] = useState(() => (kits.find((p) => p.id === cursor?.partId) ?? kits.find((p) => range?.partIds.includes(p.id)) ?? kits.find((p) => shown.includes(p.id)) ?? kits[0]).id);
  const from = range ? range.fromBar : (locate(score, cursor)?.measureIdx ?? 0);
  const end = score.bars.length - 1;
  const to = range ? range.toBar : from;
  const [where, setWhere] = useState<'selection' | 'end'>(range ? 'selection' : 'end');
  const [opts, setOpts] = useState<GrooveOptions>(() => ({ ...last, countIn: false, replace: false }));
  const set = (change: Partial<GrooveOptions>) => setOpts((o) => ({ ...o, ...change }));

  const spot: GrooveSpot = { partId, from, to: where === 'end' ? end : to };
  const start = firstBar(score, from, spot.to);
  // Its time signature picks the grooves offered.
  const lead = leadBar(score, start, spot.to);
  const time = timeAt(score, lead);
  const styles = GROOVE_STYLES.map((s) => ({ ...s, grooves: s.grooves.filter((g) => formFor(g, time)) })).filter((s) => s.grooves.length);
  const offered = styles.flatMap((s) => s.grooves);
  const groove = offered.find((g) => g.id === opts.groove) ?? offered[0];
  const form = groove && formFor(groove, time);
  const variations = form ? variationsOf(form) : [];
  const fills = groove ? fillsFor(groove, time) : [];
  // What is chosen, kept to what this groove has.
  const variation = variations.includes(opts.variation) ? opts.variation : 'main';
  const fill = opts.fill !== 'turns' && opts.fill >= fills.length ? 'turns' : opts.fill;
  const { fillEvery, crash, countIn, replace } = opts;
  const now: GrooveOptions = { groove: groove?.id ?? '', variation, fillEvery, fill, crash, countIn, replace };
  const preview = usePreview(score, partId, lead, now);

  // Hear it: what is shown, looped; a change of choices starts the new one.
  const [hearing, setHearing] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!hearing || !preview) return;
    hear(preview, () => {
      setHearing(false);
      setFailed(true);
    });
    return stopHearing;
  }, [hearing, preview]);

  const everyBar = planGroove(score, spot, { ...now, replace: true });
  const plan = replace ? everyBar : planGroove(score, spot, now);
  const count = plan.bars.length;
  const pickup = everyBar.unfit.includes(0) && !!pickupTicks(score);
  const otherTime = everyBar.unfit.filter((b) => !(b === 0 && pickup));
  const noteId = useId();

  function submit(e: FormEvent) {
    e.preventDefault();
    last = now;
    if (writeGroove(spot, now)) closeGrooves();
  }

  const places = (
    <Choice
      legend="Where"
      value={where}
      onChange={setWhere}
      options={[
        { id: 'selection', label: barList(score, Array.from({ length: to - from + 1 }, (_, i) => from + i)) },
        { id: 'end', label: `Bar ${barNumber(score, from)} to the end` },
      ]}
    />
  );
  const staff = kits.length > 1 && (
    <label className="labelled">
      Staff
      <select className="field" value={partId} onChange={(e) => setPartId(e.target.value)}>
        {kits.map((p, i) => (
          <option key={p.id} value={p.id}>
            {kits.some((q) => q !== p && q.name === p.name) ? `${p.name}, staff ${i + 1}` : p.name}
          </option>
        ))}
      </select>
    </label>
  );

  if (!groove || !preview) {
    return (
      <form className="form groove-form" onSubmit={(e) => e.preventDefault()}>
        <p className="setup-note">
          There is no groove for {timeName(time)} here. Grooves come in {TIMES.slice(0, -1).join(', ')} and {TIMES[TIMES.length - 1]}: choose bars in one of those.
        </p>
        {to < end && places}
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={closeGrooves}>
            Close
          </button>
        </div>
      </form>
    );
  }

  const swung = isSwung(groove, time);
  const eighths = eighthsAt(score, lead);
  const swingNote =
    eighths === 'swung' && swung
      ? 'This score swings its eighths, so the groove is written in plain eighths and playback swings them.'
      : eighths === 'straight' && swung
        ? 'This score plays its eighths straight, so the groove is written in triplets.'
        : eighths === 'swung'
          ? 'This score swings its eighths, so this groove will swing too.'
          : '';
  return (
    <form className="form groove-form" onSubmit={submit}>
      {staff}
      <div className="labelled">
        <label htmlFor={`${noteId}-groove`}>Groove</label>
        <select id={`${noteId}-groove`} ref={(el) => el?.setAttribute('autofocus', '')} className="field" value={groove.id} aria-describedby={`${noteId}-about`} onChange={(e) => set({ groove: e.target.value })}>
          {styles.map((s) => (
            <optgroup key={s.label} label={s.label}>
              {s.grooves.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <p id={`${noteId}-about`} className="setup-note groove-about">
          {groove.about}
        </p>
      </div>
      <Preview score={preview} label={`${groove.name}, ${VARIATIONS[variation].toLowerCase()}${fillEvery ? ', then a fill' : ''}`} />
      <div className="row wrap groove-hear">
        <button
          type="button"
          className="btn"
          onClick={() => {
            setFailed(false);
            setHearing(!hearing);
          }}
        >
          <Icon name={hearing ? 'stop' : 'play'} />
          {hearing ? 'Stop' : 'Hear it'}
        </button>
        {swingNote && <p className="setup-note">{swingNote}</p>}
        {failed && (
          <p className="form-error" role="alert">
            {SOUND_FAILED}
          </p>
        )}
      </div>
      {variations.length > 1 && (
        <Choice legend="Pattern" value={variation} onChange={(v) => set({ variation: v })} options={(['simple', 'main', 'busy'] as const).filter((v) => variations.includes(v)).map((v) => ({ id: v, label: VARIATIONS[v] }))} />
      )}
      <Choice<FillEvery>
        legend="Fills"
        value={fillEvery}
        onChange={(v) => set({ fillEvery: v })}
        options={[
          { id: 0, label: 'None' },
          { id: 4, label: 'Every 4 bars' },
          { id: 8, label: 'Every 8 bars' },
          { id: 'end', label: 'In the last bar' },
        ]}
      />
      {fillEvery !== 0 && fills.length > 1 && (
        <label className="labelled">
          Which fill
          <select className="field" value={String(fill)} onChange={(e) => set({ fill: e.target.value === 'turns' ? 'turns' : Number(e.target.value) })}>
            <option value="turns">Take turns (the first is shown)</option>
            {fills.map((f, i) => (
              <option key={i} value={i}>
                {`Fill ${i + 1}, ${plural(f.beats, 'beat')}`}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="chips">
        {(fillEvery === 4 || fillEvery === 8) && <Check checked={crash} onChange={(v) => set({ crash: v })} label="Crash after each fill" />}
        <Check checked={countIn} onChange={(v) => set({ countIn: v })} label="Count in with sticks for a bar" disabled={spot.to <= start} />
      </div>
      {to < end ? places : null}
      {everyBar.busy.length > 0 && (
        <div className="groove-busy">
          <Choice
            legend={`${barList(score, everyBar.busy)} ${everyBar.busy.length === 1 ? 'has' : 'have'} notes already`}
            value={replace ? 'replace' : 'keep'}
            onChange={(v) => set({ replace: v === 'replace' })}
            options={[
              { id: 'keep', label: everyBar.busy.length === 1 ? 'Keep them' : 'Fill only the empty bars' },
              { id: 'replace', label: 'Replace them' },
            ]}
          />
        </div>
      )}
      {pickup && <p className="setup-note">The pickup bar is left as it is.</p>}
      {otherTime.length > 0 && (
        <p className="setup-note">
          {barList(score, otherTime)} {otherTime.length === 1 ? 'is' : 'are'} left as {otherTime.length === 1 ? 'it is' : 'they are'}: this groove does not come in {[...new Set(otherTime.map((b) => timeName(timeAt(score, b))))].join(' or ')}.
        </p>
      )}
      <div className="dialog-foot">
        {!count && <p className="setup-note">Every bar here has notes already. Choose “Replace them” above to write over them.</p>}
        <button type="button" className="btn" onClick={closeGrooves}>
          Cancel
        </button>
        <button type="submit" className="btn btn-primary" disabled={!count}>
          {count ? `Fill ${plural(count, 'bar')}` : 'No empty bars'}
        </button>
      </div>
    </form>
  );
}

function Check({ checked, onChange, label, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <label className={`chip${checked && !disabled ? ' is-on' : ''}${disabled ? ' is-disabled' : ''}`}>
      <input type="checkbox" checked={checked && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

/** The groove as it will be written, on paper as wide as the dialog. */
function Preview({ score, label }: { score: Score; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || width < 100) return;
    engrave(el, score, { width, zoom: 0.7, visible: score.parts.map((p) => p.id) });
    // engrave() names what it draws "Score".
    el.setAttribute('aria-label', label);
  }, [score, width, label]);
  return (
    <div className="groove-paper">
      <div ref={host} className="groove-score" />
    </div>
  );
}

