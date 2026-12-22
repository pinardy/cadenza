import { useEffect, useState, type ReactNode } from 'react';
import { MAX_SPEED, MIN_SPEED } from '../audio/practice';
import { CLICK_SOUNDS, DEFAULT_CLICK_SOUND, DEFAULT_CLICK_VOLUME, MAX_CLICK_VOLUME } from '../audio/clickSounds';
import { barNumber, isGroupEnd, locate } from '../model/score';
import { hasMovements, movementAt, movementLabel, movementList } from '../model/movements';
import { setClickSound, setClickVolume, setLoopBars, setPractice, togglePlayback, toggleSolo } from '../state/commands';
import { store, useEditor } from '../state/store';
import { Icon } from './icons';
import { Modal } from './Modal';
import { realParts } from '../model/staves';
import { SoundsSection } from './SoundsSection';
import { RecordSection } from './RecordPanel';
import { ChordPlaySwitch } from './ChordPlaySection';
import { MicSection } from './MicPanel';
import { PlayAlongSection } from './PlayAlongPanel';
import { takePlayAlongAsked } from '../state/playAlongView';
import { chordPlayOn } from '../model/chordplay';
import { manifest } from '../audio/sounds';

const SPEED_PRESETS = [0.5, 0.75, 1];

/** Practice tools: speed, loop, metronome, count-in and solo. Settings are kept in this browser. */
export function PracticePanel({ onClose, onMixer }: { onClose: () => void; onMixer?: () => void }) {
  const practice = useEditor((s) => s.practice);
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const playing = useEditor((s) => s.playing);
  const bars = score.bars.length;
  const bar = locate(score, selection)?.measureIdx ?? 0;

  // Play → Play along… opens this panel at that section.
  useState(() => {
    if (takePlayAlongAsked()) foldOpen.along = true;
  });

  // With the loop off, offer the selected bar as the loop: only when the panel opens, so read the store then.
  useEffect(() => {
    const s = store.get();
    const at = locate(s.score, s.selection)?.measureIdx ?? 0;
    if (!s.practice.loop) setPractice({ loopFrom: at, loopTo: at });
  }, []);

  const from = Math.min(practice.loopFrom, bars - 1);
  const to = Math.min(Math.max(practice.loopTo, from), bars - 1);
  // Staves: ossias are not instruments.
  const parts = realParts(score.parts);
  const instruments = parts.filter((_, i) => !isGroupEnd(parts, i));
  const soloed = practice.solo.filter((id) => instruments.some((p) => p.id === id));
  const pct = Math.round(practice.speed * 100);
  const clickSound = practice.clickSound ?? DEFAULT_CLICK_SOUND;
  const clickVolume = practice.clickVolume ?? DEFAULT_CLICK_VOLUME;
  const clickPct = Math.round(clickVolume * 100);

  // Movements: the loop's bars are numbered within the movement it starts in, as printed.
  const split = hasMovements(score);
  const loopMovement = movementAt(score, from);
  const base = split ? loopMovement.first : 0;
  const top = split ? loopMovement.last : bars - 1;
  const barInput = (value: number, label: string, onChange: (bar: number) => void) => (
    <input
      className="field practice-bar"
      type="number"
      inputMode="numeric"
      min={1}
      max={top - base + 1}
      value={value - base + 1}
      aria-label={label}
      onChange={(e) => {
        const n = Number(e.target.value);
        if (Number.isFinite(n) && n >= 1) onChange(Math.min(top, base + n - 1));
      }}
    />
  );

  const loopRange = from === to ? `bar ${from - base + 1}` : `bars ${from - base + 1}\u2013${to - base + 1}`;
  const soundLabel = CLICK_SOUNDS.find((o) => o.id === clickSound)?.label ?? '';

  return (
    <Modal title="Practice" kind="sheet" onClose={onClose}>
      {/* Transport: the controls used every time, always in view. */}
      <section className="setup-section practice-transport" aria-label="Practice transport">
        <div className="row practice-transport-row">
          <button type="button" className={`btn${playing ? '' : ' btn-primary'} practice-play`} onClick={togglePlayback}>
            <Icon name={playing ? 'stop' : 'play'} size={18} />
            {playing ? 'Stop' : 'Play'}
          </button>
          <div className="chips practice-toggles" role="group" aria-label="Loop and metronome">
            <label className={`chip${practice.loop ? ' is-on' : ''}`}>
              <input type="checkbox" checked={practice.loop} onChange={(e) => setPractice({ loop: e.target.checked, loopFrom: from, loopTo: to })} />
              Loop <span className="practice-chip-note">{loopRange}</span>
            </label>
            <label className={`chip${practice.metronome ? ' is-on' : ''}`}>
              <input type="checkbox" checked={practice.metronome} onChange={(e) => setPractice({ metronome: e.target.checked })} />
              Click
            </label>
          </div>
        </div>
        <div className="row practice-speed-row">
          <h3 className="practice-speed-label">Speed {pct}%</h3>
          <div className="chips" role="group" aria-label="Speed presets">
            {SPEED_PRESETS.map((v) => (
              <button key={v} type="button" className={`chip${practice.speed === v ? ' is-on' : ''}`} aria-pressed={practice.speed === v} onClick={() => setPractice({ speed: v })}>
                {Math.round(v * 100)}%
              </button>
            ))}
          </div>
        </div>
        <input
          type="range"
          min={MIN_SPEED}
          max={MAX_SPEED}
          step={0.05}
          value={practice.speed}
          aria-label="Playback speed"
          aria-valuetext={`${pct}%`}
          onChange={(e) => setPractice({ speed: Number(e.target.value) })}
        />
        <p className="setup-note">Changes playback only. The tempo in the score stays at {score.tempo}.</p>
      </section>

      {/* Play along: the app listens to a part being played */}
      <PracticeFold id="along" title="Play along" summary="Listens as you play">
        <PlayAlongSection onClose={onClose} />
      </PracticeFold>

      <PracticeFold id="loop" title="Loop" summary={practice.loop ? loopRange : 'Off'}>
        <div className="row wrap practice-loop">
          <span>Bars</span>
          {barInput(from, 'First bar of the loop', (b) => setLoopBars(b, Math.max(b, to)))}
          <span>to</span>
          {barInput(Math.min(to, top), 'Last bar of the loop', (b) => setLoopBars(Math.min(from, b), b))}
          {split && (
            <select
              className="field practice-movement"
              aria-label="Movement of the loop"
              value={loopMovement.index}
              onChange={(e) => {
                const mv = movementList(score)[Number(e.target.value)];
                if (mv) setLoopBars(mv.first, mv.first);
              }}
            >
              {movementList(score).map((mv) => (
                <option key={mv.first} value={mv.index}>
                  in {movementLabel(mv)}
                </option>
              ))}
            </select>
          )}
        </div>
        <button type="button" className="link practice-link" onClick={() => setLoopBars(bar, bar)}>
          Loop the selected bar ({split ? `${movementLabel(movementAt(score, bar))}, bar ${barNumber(score, bar)}` : bar + 1})
        </button>
      </PracticeFold>

      <PracticeFold id="metronome" title="Metronome" summary={`${soundLabel}, ${clickPct}%${practice.countIn ? ', count-in' : ''}`}>
        <div className="chips" role="group" aria-label="Count-in">
          <label className={`chip${practice.countIn ? ' is-on' : ''}`}>
            <input type="checkbox" checked={!!practice.countIn} onChange={(e) => setPractice({ countIn: e.target.checked ? 1 : 0 })} />
            Count in one bar
          </label>
        </div>
        <div className="chips" role="group" aria-label="Metronome sound">
          <span className="practice-sub-label">Sound</span>
          {CLICK_SOUNDS.map((o) => (
            <button key={o.id} type="button" className={`chip${clickSound === o.id ? ' is-on' : ''}`} aria-pressed={clickSound === o.id} onClick={() => setClickSound(o.id)}>
              {o.label}
            </button>
          ))}
        </div>
        <label className="practice-click-volume">
          <span className="practice-sub-label">Click volume {clickPct}%</span>
          <input
            type="range"
            min={0}
            max={MAX_CLICK_VOLUME}
            step={0.05}
            value={clickVolume}
            aria-label="Click volume"
            aria-valuetext={`${clickPct}%`}
            onChange={(e) => setClickVolume(Number(e.target.value))}
            onDoubleClick={() => setClickVolume(DEFAULT_CLICK_VOLUME)}
          />
        </label>
        <p className="setup-note">The first beat of each bar is accented. In 6/8, 9/8 and 12/8 it clicks dotted quarters.</p>
      </PracticeFold>

      {instruments.length > 1 && (
        <PracticeFold id="solo" title="Solo" summary={soloed.length ? `${soloed.length} soloed` : 'Off'}>
          <div className="chips" role="group" aria-label="Solo instruments">
            {instruments.map((p) => {
              const on = soloed.includes(p.id);
              return (
                <button key={p.id} type="button" className={`chip${on ? ' is-on' : ''}`} aria-pressed={on} onClick={() => toggleSolo(p.id)}>
                  {p.name}
                </button>
              );
            })}
          </div>
          <p className="setup-note">{soloed.length ? 'Only the soloed instruments play.' : 'Pick instruments to hear them alone.'}</p>
          {soloed.length > 0 && (
            <button type="button" className="link practice-link" onClick={() => setPractice({ solo: [] })}>
              Clear solo
            </button>
          )}
        </PracticeFold>
      )}

      {/* Chord playback: the switch's own section sits inside the fold, its heading hidden. */}
      <PracticeFold id="chords" title="Chord symbols" summary={chordPlayOn(score) ? 'On' : 'Off'}>
        <ChordPlaySwitch />
      </PracticeFold>

      {/* Live recording */}
      <PracticeFold id="record" title="Record">
        <RecordSection onClose={onClose} />
      </PracticeFold>
      {/* Microphone input: sing or play notes in, or tune */}
      <PracticeFold id="mic" title="Microphone">
        <MicSection onClose={onClose} />
      </PracticeFold>
      {/* Playback mix: volume, pan, reverb, swing and feel */}
      {onMixer && (
        <PracticeFold id="mixer" title="Mixer">
          <p className="setup-note">Volume, pan and reverb for each instrument, swing and a natural or exact feel.</p>
          <button type="button" className="btn practice-mixer" onClick={onMixer}>
            <Icon name="sliders" size={18} />
            Open the mixer
          </button>
        </PracticeFold>
      )}

      {manifest.packs.length > 0 && (
        <PracticeFold id="sounds" title="Sounds">
          <SoundsSection score={score} />
        </PracticeFold>
      )}
    </Modal>
  );
}

/** Which folds are open, kept for the session (like Score setup's sections). All start folded. */
const foldOpen: Record<string, boolean> = {};

function PracticeFold({ id, title, summary, children }: { id: string; title: string; summary?: string; children: ReactNode }) {
  return (
    <details
      className="setup-section practice-fold"
      data-fold={id}
      open={foldOpen[id] ?? false}
      onToggle={(e) => {
        foldOpen[id] = e.currentTarget.open;
      }}
    >
      <summary className="setup-summary">
        <h3>{title}</h3>
        {summary && <span className="setup-summary-note">{summary}</span>}
      </summary>
      <div className="setup-section-body practice-fold-body">{children}</div>
    </details>
  );
}
