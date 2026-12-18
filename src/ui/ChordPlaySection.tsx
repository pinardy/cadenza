/**
 * Chord playback controls: the Setup panel's "Chord playback" section (style, instrument, bass,
 * volume) and the Practice panel's switch. The settings live in Score.chordPlay (see chordplay.ts);
 * the volume is the mixer's Chords strip.
 */
import { CHORD_INSTRUMENTS, CHORD_STYLES, CHORDS_CHANNEL, chordCount, chordPlayOn, chordPlaySettings } from '../model/chordplay';
import { MAX_DB, MIN_DB, channelSettings } from '../model/mix';
import { setChannelMix, setChordPlay, toggleChordPlay } from '../state/commands';
import { useEditor } from '../state/store';
import { Icon } from './icons';
import { dbText } from './MixerPanel';

/** Body of the Setup panel's section. */
export function ChordPlayControls({ onMixer }: { onMixer?: () => void }) {
  const score = useEditor((s) => s.score);
  const set = chordPlaySettings(score);
  const count = chordCount(score);
  const off = set.style === 'off';
  const fixedBass = set.style === 'bass' || set.style === 'jazz';
  const volume = channelSettings(score, CHORDS_CHANNEL).volume;
  const style = CHORD_STYLES.find((s) => s.id === set.style);

  return (
    <div className="chordplay">
      <p className="setup-note">
        {count
          ? `Plays the ${count === 1 ? 'chord symbol' : `${count} chord symbols`} along with the score, slash bars included. A chord lasts until the next symbol; N.C. is silent.`
          : 'Add chord symbols (Ctrl+K on a note or rest) to hear them played.'}
      </p>
      <div className="chips" role="group" aria-label="Chord playback style">
        {CHORD_STYLES.map((o) => (
          <button key={o.id} type="button" className={`chip${set.style === o.id ? ' is-on' : ''}`} aria-pressed={set.style === o.id} onClick={() => setChordPlay({ style: o.id, ...(o.id !== 'off' ? { muted: false } : {}) })}>
            {o.label}
          </button>
        ))}
      </div>
      {style && <p className="setup-note">{style.note}</p>}
      <div className="chips" role="group" aria-label="Chord instrument">
        {CHORD_INSTRUMENTS.map((o) => (
          <button
            key={o.id}
            type="button"
            className={`chip${set.instrument === o.id ? ' is-on' : ''}`}
            aria-pressed={set.instrument === o.id}
            disabled={off}
            onClick={() => setChordPlay({ instrument: o.id })}
          >
            {o.label}
          </button>
        ))}
        <label className={`chip${set.bass ? ' is-on' : ''}${off || fixedBass ? ' is-disabled' : ''}`} title={fixedBass ? 'This style always has a bass' : undefined}>
          <input type="checkbox" checked={set.bass} disabled={off || fixedBass} onChange={(e) => setChordPlay({ bass: e.target.checked })} />
          Bass
        </label>
      </div>
      <label className="labelled chordplay-volume">
        <span>Volume {dbText(volume)}</span>
        <input
          type="range"
          min={MIN_DB}
          max={MAX_DB}
          step={0.5}
          value={volume}
          disabled={off}
          aria-valuetext={dbText(volume)}
          onChange={(e) => setChannelMix(CHORDS_CHANNEL, { volume: Number(e.target.value) })}
          onDoubleClick={() => setChannelMix(CHORDS_CHANNEL, { volume: 0 })}
        />
      </label>
      {set.muted && !off && (
        <p className="setup-note">
          Muted.{' '}
          <button type="button" className="link" onClick={() => toggleChordPlay(true)}>
            Unmute
          </button>
        </p>
      )}
      {onMixer && (
        <button type="button" className="link practice-link" onClick={onMixer}>
          <Icon name="sliders" size={16} /> Pan and reverb in the mixer
        </button>
      )}
    </div>
  );
}

/** The Practice panel's switch: hear the chord symbols or not. */
export function ChordPlaySwitch() {
  const score = useEditor((s) => s.score);
  const on = chordPlayOn(score);
  const set = chordPlaySettings(score);
  const count = chordCount(score);
  const style = CHORD_STYLES.find((s) => s.id === (set.style === 'off' ? 'piano' : set.style));
  return (
    <section className="setup-section">
      <h3>Chord symbols</h3>
      <div className="chips" role="group" aria-label="Chord playback">
        <label className={`chip${on ? ' is-on' : ''}`}>
          <input type="checkbox" checked={on} onChange={(e) => toggleChordPlay(e.target.checked)} />
          Play chord symbols
        </label>
      </div>
      <p className="setup-note">
        {count === 0
          ? 'This score has no chord symbols yet.'
          : `${style?.label ?? 'Piano comping'}${set.instrument === 'piano' || set.style === 'off' ? '' : ` on ${set.instrument === 'both' ? 'piano and guitar' : 'guitar'}`}${set.bass && set.style !== 'jazz' && set.style !== 'bass' ? ' with bass' : ''}. Change the style under Setup, Chord playback.`}
      </p>
    </section>
  );
}
