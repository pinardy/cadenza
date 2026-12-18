import { realParts } from '../model/staves';
import { instrumentBlocks } from '../model/score';
import {
  MAX_DB,
  MIN_DB,
  SWING_STYLES,
  channelSettings,
  masterDb,
  playFeel,
  roomAmount,
  swingStyle,
  swingUnit,
  type PlayFeel,
  type SwingUnit,
} from '../model/mix';
import { resetMixer, setChannelMix, setScoreMix, toggleMuteLive, toggleSolo, togglePlayback } from '../state/commands';
import { useEditor } from '../state/store';
import { Icon } from './icons';
import { Modal } from './Modal';
// --- Chord playback ---
import { CHORDS_CHANNEL, chordPlaySettings } from '../model/chordplay';
import { toggleChordPlay } from '../state/commands';

/** "-3.5 dB", "0 dB" or "Off" at the bottom of the fader. */
export function dbText(db: number): string {
  if (db <= MIN_DB) return 'Off';
  const r = Math.round(db * 10) / 10;
  return `${r > 0 ? '+' : r < 0 ? '−' : ''}${Math.abs(r).toFixed(r % 1 ? 1 : 0)} dB`;
}

/** "C", "L40" or "R25". */
export function panText(pan: number): string {
  const v = Math.round(Math.abs(pan) * 100);
  return v === 0 ? 'C' : `${pan < 0 ? 'L' : 'R'}${v}`;
}

interface SliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  text: string;
  /** Double-click (or double-tap) puts it back here. */
  reset: number;
  onChange: (v: number) => void;
}

function Slider({ label, value, min, max, step, text, reset, onChange }: SliderProps) {
  return (
    <label className="mix-slider">
      <span className="mix-slider-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-valuetext={text}
        onChange={(e) => onChange(Number(e.target.value))}
        onDoubleClick={() => onChange(reset)}
      />
      <output className="mix-slider-value">{text}</output>
    </label>
  );
}

/**
 * The mixer: a channel strip per instrument (fader, pan, reverb send, mute and solo), a master strip,
 * and the playback style (swing and feel). Saved with the score; changes are heard while playing.
 */
export function MixerPanel({ onClose }: { onClose: () => void }) {
  const score = useEditor((s) => s.score);
  const solo = useEditor((s) => s.practice.solo);
  const playing = useEditor((s) => s.playing);
  const blocks = instrumentBlocks(realParts(score.parts));
  const soloed = solo.filter((id) => blocks.some((b) => b.some((p) => p.id === id)));
  const style = swingStyle(score);
  const unit = swingUnit(score);
  const feel = playFeel(score);
  const master = masterDb(score);
  const room = roomAmount(score);
  // Chord playback
  const chords = chordPlaySettings(score);
  const chordStrip = channelSettings(score, CHORDS_CHANNEL);

  return (
    <Modal title="Mixer" kind="sheet" onClose={onClose}>
      <div className="mixer">
        <section className="setup-section">
          <div className="row practice-head">
            <h3>Instruments</h3>
            <button type="button" className={`btn${playing ? '' : ' btn-primary'} practice-play`} onClick={togglePlayback}>
              <Icon name={playing ? 'stop' : 'play'} size={18} />
              {playing ? 'Stop' : 'Play'}
            </button>
          </div>
          <div className="mix-strips">
            {blocks.map((block) => {
              const key = block[0].id;
              const s = channelSettings(score, key);
              const muted = block.every((p) => p.muted);
              const isSolo = block.some((p) => soloed.includes(p.id));
              const silent = muted || (soloed.length > 0 && !isSolo);
              return (
                <div key={key} className={`mix-strip${silent ? ' is-silent' : ''}`} role="group" aria-label={`${block[0].name} channel`}>
                  <div className="mix-strip-head">
                    <span className="mix-strip-name">{block[0].name}</span>
                    <button
                      type="button"
                      className={`mix-toggle mix-mute${muted ? ' is-on' : ''}`}
                      aria-pressed={muted}
                      title={muted ? `Unmute ${block[0].name}` : `Mute ${block[0].name}`}
                      onClick={() => toggleMuteLive(key)}
                    >
                      M
                    </button>
                    {blocks.length > 1 && (
                      <button
                        type="button"
                        className={`mix-toggle mix-solo${isSolo ? ' is-on' : ''}`}
                        aria-pressed={isSolo}
                        title={isSolo ? `Take ${block[0].name} out of the solo` : `Solo ${block[0].name}`}
                        onClick={() => toggleSolo(key)}
                      >
                        S
                      </button>
                    )}
                  </div>
                  <Slider label="Volume" min={MIN_DB} max={MAX_DB} step={0.5} value={s.volume} text={dbText(s.volume)} reset={0} onChange={(v) => setChannelMix(key, { volume: v })} />
                  <Slider label="Pan" min={-1} max={1} step={0.05} value={s.pan} text={panText(s.pan)} reset={0} onChange={(v) => setChannelMix(key, { pan: v })} />
                  <Slider
                    label="Reverb"
                    min={0}
                    max={1}
                    step={0.05}
                    value={s.reverb}
                    text={`${Math.round(s.reverb * 100)}%`}
                    reset={0.5}
                    onChange={(v) => setChannelMix(key, { reverb: v })}
                  />
                </div>
              );
            })}
            {/* Chord playback: its own strip, mute only (it keeps playing through a solo) */}
            {chords.style !== 'off' && (
              <div className={`mix-strip mix-chords${chords.muted ? ' is-silent' : ''}`} role="group" aria-label="Chords channel">
                <div className="mix-strip-head">
                  <span className="mix-strip-name">Chords</span>
                  <button
                    type="button"
                    className={`mix-toggle mix-mute${chords.muted ? ' is-on' : ''}`}
                    aria-pressed={chords.muted}
                    title={chords.muted ? 'Unmute the chords' : 'Mute the chords'}
                    onClick={() => toggleChordPlay()}
                  >
                    M
                  </button>
                </div>
                <Slider label="Volume" min={MIN_DB} max={MAX_DB} step={0.5} value={chordStrip.volume} text={dbText(chordStrip.volume)} reset={0} onChange={(v) => setChannelMix(CHORDS_CHANNEL, { volume: v })} />
                <Slider label="Pan" min={-1} max={1} step={0.05} value={chordStrip.pan} text={panText(chordStrip.pan)} reset={0} onChange={(v) => setChannelMix(CHORDS_CHANNEL, { pan: v })} />
                <Slider
                  label="Reverb"
                  min={0}
                  max={1}
                  step={0.05}
                  value={chordStrip.reverb}
                  text={`${Math.round(chordStrip.reverb * 100)}%`}
                  reset={0.5}
                  onChange={(v) => setChannelMix(CHORDS_CHANNEL, { reverb: v })}
                />
              </div>
            )}
            <div className="mix-strip mix-master" role="group" aria-label="Master channel">
              <div className="mix-strip-head">
                <span className="mix-strip-name">Master</span>
              </div>
              <Slider label="Volume" min={MIN_DB} max={MAX_DB} step={0.5} value={master} text={dbText(master)} reset={0} onChange={(v) => setScoreMix({ master: v })} />
              <Slider label="Room" min={0} max={1} step={0.05} value={room} text={`${Math.round(room * 100)}%`} reset={0.5} onChange={(v) => setScoreMix({ reverb: v })} />
            </div>
          </div>
          <p className="setup-note">
            {soloed.length ? `Only the soloed instruments play${chords.style !== 'off' && !chords.muted ? ' (and the chords)' : ''}. ` : ''}Double-click a slider to put it back. Saved with the score and used by audio and MIDI export.
          </p>
          <button type="button" className="link practice-link" onClick={resetMixer}>
            Reset the mixer
          </button>
        </section>

        <section className="setup-section">
          <h3>Swing</h3>
          <div className="chips" role="group" aria-label="Swing">
            {SWING_STYLES.map((o) => (
              <button key={o.id} type="button" className={`chip${style === o.id ? ' is-on' : ''}`} aria-pressed={style === o.id} onClick={() => setScoreMix({ swing: o.id })}>
                {o.label}
              </button>
            ))}
          </div>
          <div className="chips" role="group" aria-label="Notes that swing">
            {(['8', '16'] as SwingUnit[]).map((u) => (
              <button
                key={u}
                type="button"
                className={`chip${unit === u ? ' is-on' : ''}`}
                aria-pressed={unit === u}
                disabled={style === 'straight'}
                onClick={() => setScoreMix({ swingUnit: u })}
              >
                {u === '8' ? 'Swing 8ths' : 'Swing 16ths'}
              </button>
            ))}
          </div>
          <p className="setup-note">Tempo text such as “Swing”, “Hard swing” or “Straight 8ths” changes it from that point. Triplets and 6/8 stay as written; the metronome stays on the beat.</p>
        </section>

        <section className="setup-section">
          <h3>Feel</h3>
          <div className="chips" role="group" aria-label="Feel">
            {(
              [
                ['natural', 'Natural'],
                ['exact', 'Exact'],
              ] as [PlayFeel, string][]
            ).map(([id, label]) => (
              <button key={id} type="button" className={`chip${feel === id ? ' is-on' : ''}`} aria-pressed={feel === id} onClick={() => setScoreMix({ feel: id })}>
                {label}
              </button>
            ))}
          </div>
          <p className="setup-note">
            {feel === 'natural'
              ? 'Notes are a few milliseconds early or late and a little louder or softer, and phrases swell toward their highest notes. The same every time you play.'
              : 'Every note plays exactly on the beat at its written loudness.'}
          </p>
        </section>
      </div>
    </Modal>
  );
}
