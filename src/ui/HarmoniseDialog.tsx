/**
 * Harmonise: suggest chords for a melody, look at others for any spot, listen, then write them as
 * chord symbols or as four-part harmony (alto, tenor and bass under the melody). It works on the
 * selected passage, or on the whole melody when nothing is selected. Opened with
 * openArrange('harmonise') and shown by ArrangeHost (src/ui/ArrangeDialog.tsx).
 */
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { chordDisplay } from '../model/chords';
import {
  alternatives,
  carriesOn,
  chordChanges,
  DEFAULT_SUGGEST,
  keyNameOf,
  melodyStaves,
  readMelody,
  suggestChords,
  swapChord,
  symbolsInPassage,
  type ChordOption,
  type Melody,
  type Proposal,
  type SuggestOptions,
} from '../model/harmonise';
import { chordsInScore, partTargets, writeParts, type PartRhythm, type PartTarget } from '../model/partwriting';
import { rangeLabel, type Range } from '../model/range';
import { keyAt } from '../model/score';
import type { Score } from '../model/types';
import { partShift, writtenChordSymbol } from '../model/written';
import { SOUND_FAILED } from '../audio/player';
import { applyHarmony, hearChord, listenToHarmony, stopListening, type Harmony } from '../state/commands/harmonise';
import { useEditor } from '../state/store';
import { Radio, staffName } from './ArrangeDialogs';
import { Modal } from './Modal';

/** The settings stay as they were left until the page is reloaded. */
let remembered: { make: 'chords' | 'parts'; options: SuggestOptions; rhythm: PartRhythm } = { make: 'chords', options: DEFAULT_SUGGEST, rhythm: 'melody' };

function targetLabel(score: Score, melody: Melody, target: PartTarget): string {
  if (target.kind === 'new') return 'Three new staves';
  const name = (id: string) => staffName(score.parts, score.parts.findIndex((p) => p.id === id));
  if (target.kind === 'own') return `Free voices of ${score.parts.find((p) => p.id === melody.partId)?.name}`;
  return `Empty staves: ${target.lanes.map((l) => name(l.partId)).join(', ')}`;
}

/** Bring the choices into view, above the buttons at the foot of the dialog. */
const showChoices = (el: HTMLElement | null) => el?.scrollIntoView({ block: 'nearest' });

export default function HarmoniseDialog({ score, range, onClose }: { score: Score; range: Range | null; onClose: () => void }) {
  const concertPitch = useEditor((s) => s.concertPitch);
  const cursor = useEditor((s) => s.selection?.partId);
  const staves = useMemo(() => melodyStaves(score, range), [score, range]);
  const [staff, setStaff] = useState(() => (cursor && staves.includes(cursor) ? cursor : (staves[0] ?? range?.partIds[0] ?? cursor ?? score.parts[0].id)));
  const melody = useMemo(() => readMelody(score, staff, range), [score, staff, range]);

  const [make, setMake] = useState(remembered.make);
  const [options, setOptions] = useState(remembered.options);
  const [rhythm, setRhythm] = useState(remembered.rhythm);
  const [targetIdx, setTargetIdx] = useState(0);
  const [alsoSymbols, setAlsoSymbols] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const base = useMemo(() => (typeof melody === 'string' ? melody : suggestChords(score, melody, options)), [score, melody, options]);
  // Chords swapped by hand hold for the suggestion they were made on.
  const [swapped, setSwapped] = useState<{ base: Proposal; now: Proposal } | null>(null);
  const proposal = typeof base === 'string' ? base : swapped?.base === base ? swapped.now : base;
  const [open, setOpen] = useState<number | null>(null);
  const [choices, setChoices] = useState<ChordOption[]>([]);

  const written = useMemo(() => (typeof melody === 'string' ? [] : chordsInScore(score, melody)), [score, melody]);
  const replaced = useMemo(() => (typeof melody === 'string' ? 0 : symbolsInPassage(score, melody)), [score, melody]);
  const targets = useMemo(() => (typeof melody === 'string' ? [] : partTargets(score, melody)), [score, melody]);
  const [source, setSource] = useState<'suggest' | 'score' | null>(null);
  const fromScore = make === 'parts' && written.length > 0 && (source ?? 'score') === 'score';

  // Listening: the tick being heard, or null. It stops with the dialog.
  const [heard, setHeard] = useState<number | null>(null);
  useEffect(() => stopListening, []);
  const stop = () => {
    stopListening();
    setHeard(null);
  };

  const set = (patch: Partial<SuggestOptions>) => {
    stop();
    setOptions({ ...options, ...patch });
    setOpen(null);
    setError(null);
  };

  const passage = range ? rangeLabel(range, score) : 'The whole melody';
  const staffSelect = staves.length > 1 && (
    <label className="labelled harm-wide">
      <span>Melody</span>
      <select
        className="field"
        value={staff}
        onChange={(e) => {
          stop();
          setStaff(e.target.value);
          setTargetIdx(0);
          setSource(null);
          setOpen(null);
          setError(null);
        }}
      >
        {score.parts.map((p, i) => staves.includes(p.id) && (
          <option key={p.id} value={p.id}>
            {staffName(score.parts, i)}
          </option>
        ))}
      </select>
    </label>
  );

  if (typeof melody === 'string' || typeof proposal === 'string') {
    return (
      <Modal title="Harmonise" onClose={onClose}>
        <div className="form">
          <p className="harm-refusal">{typeof melody === 'string' ? melody : (proposal as string)}</p>
          {staffSelect}
          <div className="row end">
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
      </Modal>
    );
  }

  const key = keyAt(score, melody.range.fromBar);
  const shift = partShift(score, melody.partId, concertPitch);
  /** A chord's name as the staff shows it. */
  const nameOf = (text: string, bar: number) => {
    const shown = writtenChordSymbol(text, shift, keyAt(score, bar));
    const d = chordDisplay(shown);
    return d ? d.root + d.quality + d.bass : shown;
  };
  const chords = fromScore ? written : chordChanges(proposal);
  const minor = proposal.slots.some((s) => s.minor);
  const mixed = proposal.slots.some((s) => s.key !== proposal.slots[0].key || s.minor !== proposal.slots[0].minor);

  /** The parts for the chords now, or null after saying why not. */
  const harmonyNow = (): Harmony | null | undefined => {
    if (make === 'chords') return null;
    const target = targets[targetIdx] ?? targets[0];
    const parts = writeParts(score, melody, chords, rhythm, target.ranges);
    if (typeof parts === 'string') {
      setError(parts);
      return undefined;
    }
    return { parts, target };
  };
  // Symbols that came from the score stay where they are.
  const symbols = fromScore || (make === 'parts' && !alsoSymbols) ? null : chords;

  const listen = (from: number) => {
    const harmony = harmonyNow();
    if (harmony === undefined) return;
    setError(null);
    setHeard(from);
    listenToHarmony(melody, symbols, harmony, from, setHeard, (failed) => {
      setHeard(null);
      if (failed) setError(SOUND_FAILED);
    });
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    const harmony = harmonyNow();
    if (harmony === undefined || typeof melody === 'string') return;
    stop();
    remembered = { make, options, rhythm };
    if (applyHarmony(melody, symbols, harmony)) onClose();
  }

  const swap = (i: number, chord: ChordOption) => {
    const now = swapChord(proposal, i, chord);
    if (typeof base !== 'string') setSwapped({ base, now });
    if (heard !== null) stop();
    hearChord(chord.text, melody);
  };

  const bars: { bar: number; slots: number[] }[] = [];
  proposal.slots.forEach((slot, i) => {
    const last = bars[bars.length - 1];
    if (last?.bar === slot.bar) last.slots.push(i);
    else bars.push({ bar: slot.bar, slots: [i] });
  });
  const openBar = open === null ? -1 : proposal.slots[open]?.bar;
  const place = (i: number) => {
    const { bar, beat } = proposal.slots[i];
    return `Bar ${bar + 1}, beat ${beat}`;
  };

  return (
    <Modal title="Harmonise" onClose={onClose}>
      <form className="form harm" onSubmit={submit}>
        <p className="setup-note">
          {passage}
          {melody.chordal ? ', reading the top note of each chord' : ''}
          {melody.quarterTones ? ', with quarter-tones read as the semitone below' : ''}. These are suggestions, not the only right answer: listen, then change what you like.
        </p>
        <fieldset className="chips">
          <legend>Write</legend>
          <Radio
            name="harm-make"
            on={make === 'chords'}
            set={() => {
              stop();
              setMake('chords');
              setError(null);
            }}
          >
            Chord symbols
          </Radio>
          <Radio
            name="harm-make"
            on={make === 'parts'}
            set={() => {
              stop();
              setMake('parts');
              setError(null);
            }}
          >
            Four-part harmony
          </Radio>
        </fieldset>
        <div className="form-grid">
          {staffSelect}
          {make === 'parts' && (
            <>
              <label className="labelled harm-wide">
                <span>Put the parts on</span>
                <select
                  className="field"
                  value={targetIdx}
                  onChange={(e) => {
                    stop();
                    setTargetIdx(Number(e.target.value));
                    setError(null);
                  }}
                >
                  {targets.map((t, i) => (
                    <option key={t.kind} value={i}>
                      {targetLabel(score, melody, t)}
                    </option>
                  ))}
                </select>
              </label>
              <label className="labelled">
                <span>Chords</span>
                <select
                  className="field"
                  value={fromScore ? 'score' : 'suggest'}
                  disabled={!written.length}
                  onChange={(e) => {
                    stop();
                    setSource(e.target.value as 'suggest' | 'score');
                    setError(null);
                  }}
                >
                  <option value="suggest">Suggested</option>
                  {written.length > 0 && <option value="score">In the score</option>}
                </select>
              </label>
              <label className="labelled">
                <span>Parts move</span>
                <select
                  className="field"
                  value={rhythm}
                  onChange={(e) => {
                    stop();
                    setRhythm(e.target.value as PartRhythm);
                  }}
                >
                  <option value="melody">With melody</option>
                  <option value="held">With chords</option>
                </select>
              </label>
            </>
          )}
          {!fromScore && (
            <>
              <label className="labelled">
                <span>Style</span>
                <select className="field" value={options.style} onChange={(e) => set({ style: e.target.value as SuggestOptions['style'] })}>
                  <option value="triads">Triads</option>
                  <option value="sevenths">Sevenths</option>
                  <option value="jazz">Jazz</option>
                </select>
              </label>
              <label className="labelled">
                <span>Change every</span>
                <select className="field" value={options.pace} onChange={(e) => set({ pace: e.target.value as SuggestOptions['pace'] })}>
                  <option value="bar">Bar</option>
                  <option value="half">Half bar</option>
                  <option value="beat">Beat</option>
                </select>
              </label>
              <label className="labelled harm-wide">
                <span>Key</span>
                <select className="field" value={options.mode} onChange={(e) => set({ mode: e.target.value as SuggestOptions['mode'] })}>
                  <option value="auto">Automatic{options.mode === 'auto' && !mixed ? ` (${keyNameOf(key, minor)})` : ''}</option>
                  <option value="major">{keyNameOf(key, false)}</option>
                  <option value="minor">{keyNameOf(key, true)}</option>
                </select>
              </label>
            </>
          )}
        </div>
        {symbols && replaced > 0 && (
          <p className="setup-note">
            {replaced === 1 ? 'The chord symbol' : `The ${replaced} chord symbols`} already on this staff here will be replaced.
          </p>
        )}
        {fromScore ? (
          <p className="setup-note">The parts follow the chord symbols already in the score, which stay as they are.</p>
        ) : (
          <div>
            <h3 className="harm-title">Suggested chords</h3>
            <p className="setup-note">Choose a chord to hear it and see others that fit.</p>
            <ol className="harm-bars">
              {bars.map(({ bar, slots }) => (
                <li key={bar} className={`harm-bar${openBar === bar ? ' is-open' : ''}`}>
                  <span className="harm-num" aria-hidden="true">
                    {bar + 1}
                  </span>
                  <div className="harm-slots">
                    {slots.map((i) => {
                      const slot = proposal.slots[i];
                      const held = carriesOn(proposal, i);
                      const name = nameOf(proposal.picked[i].text, bar);
                      const sounding = heard !== null && heard >= slot.start && heard < slot.end;
                      return (
                        <button
                          key={slot.start}
                          type="button"
                          className={`harm-chord${held ? ' is-held' : ''}${open === i ? ' is-on' : ''}${sounding ? ' is-heard' : ''}`}
                          aria-expanded={open === i}
                          aria-label={`${place(i)}: ${held ? 'still ' : ''}${name}`}
                          onClick={() => {
                            if (open === i) {
                              setOpen(null);
                              return;
                            }
                            setOpen(i);
                            setChoices(alternatives(proposal, i));
                            if (heard === null) hearChord(proposal.picked[i].text, melody);
                          }}
                        >
                          {held ? '–' : name}
                        </button>
                      );
                    })}
                  </div>
                  {open !== null && openBar === bar && (
                    <div className="harm-choices" ref={showChoices} role="group" aria-label={`Chords for ${place(open).toLowerCase()}`}>
                      <p className="setup-note">{place(open)}</p>
                      <div className="harm-options">
                        {choices.map((c) => {
                          const on = proposal.picked[open].text === c.text;
                          return (
                            <button key={c.text} type="button" className={`chip harm-option${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => swap(open, c)}>
                              {nameOf(c.text, bar)}
                            </button>
                          );
                        })}
                      </div>
                      <button type="button" className="btn" onClick={() => listen(proposal.slots[open].start)}>
                        Listen from here
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
        {make === 'parts' && !fromScore && (
          <div className="chips">
            <label className={`chip${alsoSymbols ? ' is-on' : ''}`}>
              <input type="checkbox" checked={alsoSymbols} onChange={(e) => setAlsoSymbols(e.target.checked)} />
              Write the chord symbols too
            </label>
          </div>
        )}
        <div className="dialog-foot">
          {error && (
            <p className="form-error harm-error" role="alert">
              {error}
            </p>
          )}
          <button type="button" className="btn" onClick={() => (heard === null ? listen(melody.start) : stop())}>
            {heard === null ? 'Listen' : 'Stop'}
          </button>
          <button type="submit" className="btn btn-primary">
            {make === 'parts' ? 'Write the parts' : replaced ? 'Replace chords' : 'Write chords'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
