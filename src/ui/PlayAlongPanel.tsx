/**
 * Play-along practice UI: the Play along section of the Practice panel (what to play, how it is
 * heard, Start), and the bar over the score while the app listens and when it sums up. The bar is
 * made to be read from a music stand: the next note, the count or the last answer in large type,
 * and few, large buttons. The marks in the score are in PlayAlongMarks.tsx.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MarkKind } from '../audio/playAlong';
import { midiName } from '../audio/pitchDetect';
import { drumKit } from '../model/percussion';
import { barNumber, instrumentBlocks, locate } from '../model/score';
import { realParts } from '../model/staves';
import { partShift } from '../model/written';
import { closePlayAlong, finishPlayAlong, playAlongAgain, skipAlong, startPlayAlong, type AlongPlace } from '../state/playAlong';
import { setAlongSettings, usePlayAlong, type AlongInput, type AlongMode, type AlongSummary } from '../state/playAlongView';
import { useMic } from '../state/micInput';
import { UNSUPPORTED_MESSAGE, midiSupported, useMidiKeyboard } from '../state/midiKeyboard';
import { store, useEditor } from '../state/store';
import { barTarget } from './barChange';
import { staffName } from './describe';
import { useHasKeyboard } from './keymapStore';
import { MARK_WORDS, MarkIcon } from './PlayAlongMarks';

const MODES: { id: AlongMode; label: string; note: string }[] = [
  { id: 'wait', label: 'Wait for me', note: 'The cursor stays on each note until you play it. Take all the time you need.' },
  { id: 'time', label: 'In time', note: 'A bar of clicks, then the music goes on while you play. Notes and timing are both checked.' },
];

const INPUTS: { id: AlongInput; label: string }[] = [
  { id: 'midi', label: 'MIDI keyboard' },
  { id: 'mic', label: 'Microphone' },
  { id: 'keys', label: 'On-screen keys' },
];

type PlaceKind = 'here' | 'passage' | 'loop';

/** In the Practice panel. `onClose` closes the panel once listening has begun, so the score shows. */
export function PlayAlongSection({ onClose }: { onClose: () => void }) {
  const settings = usePlayAlong((v) => v.settings);
  const starting = usePlayAlong((v) => v.phase === 'starting');
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const range = useEditor((s) => s.range);
  const practice = useEditor((s) => s.practice);
  const concertPitch = useEditor((s) => s.concertPitch);
  const midi = useMidiKeyboard();
  const hasKeyboard = useHasKeyboard();
  const [error, setError] = useState<string | null>(null);

  const { mode } = settings;
  // Until one is chosen: a MIDI keyboard that is plugged in, or else the on-screen keys, which need nothing.
  const input = settings.picked ? settings.input : midi.kind === 'connected' ? 'midi' : settings.input;
  const own = input === 'mic' ? 'mic' : 'keys';
  const sound = settings.sound[own];

  // --- The part: each instrument, and each staff of a braced one.
  const parts = realParts(score.parts);
  const options = instrumentBlocks(parts).flatMap((block) => [
    { id: block.map((p) => p.id).join(' '), label: block.length > 1 ? `${block[0].name}, ${block.length > 2 ? 'all' : 'both'} staves` : block[0].name },
    ...(block.length > 1 ? block.map((p) => ({ id: p.id, label: staffName(parts, parts.indexOf(p)) })) : []),
  ]);
  const loc = locate(score, selection);
  const here = loc ? score.parts[loc.partIdx].id : parts[0].id;
  const [chosen, setChosen] = useState<string | null>(null);
  const partValue = options.some((o) => o.id === chosen) ? chosen! : (options.find((o) => o.id.split(' ').includes(here)) ?? options[0]).id;
  const partIds = partValue.split(' ');
  const part = score.parts.find((p) => p.id === partIds[0])!;

  // --- The bars: from the selected bar on, the passage selected, or the loop.
  const last = score.bars.length - 1;
  const passage = range ? barTarget({ score, selection, range }) : null;
  const loopFrom = Math.min(practice.loopFrom, last);
  const bar = loc?.measureIdx ?? 0;
  const places: { id: PlaceKind; label: string; place: AlongPlace }[] = [
    ...(passage ? [{ id: 'passage' as const, label: `Passage, ${barsLabel(score, passage.bar, passage.bar + passage.bars - 1)}`, place: { from: passage.bar, to: passage.bar + passage.bars - 1 } }] : []),
    { id: 'here', label: `From bar ${barNumber(score, bar)}`, place: { from: bar, to: null } },
    ...(practice.loop ? [{ id: 'loop' as const, label: `Loop, ${barsLabel(score, loopFrom, Math.min(Math.max(practice.loopTo, loopFrom), last))}`, place: { from: loopFrom, to: Math.min(Math.max(practice.loopTo, loopFrom), last) } }] : []),
  ];
  const [placeKind, setPlaceKind] = useState<PlaceKind | null>(null);
  const place = places.find((p) => p.id === placeKind) ?? places.find((p) => p.id !== 'here') ?? places[0];

  const shift = partShift(score, part.id, concertPitch);
  const pct = Math.round(practice.speed * 100);

  const start = async () => {
    setError(null);
    if (input !== settings.input) setAlongSettings({ input });
    const problem = await startPlayAlong({ partIds, place: place.place });
    if (problem) setError(problem);
    else onClose();
  };

  return (
    <section className="setup-section along-section">
      <h3>Play along</h3>
      <div className="along-modes" role="radiogroup" aria-label="How to play along">
        {MODES.map((m) => (
          <button key={m.id} type="button" role="radio" className={`along-mode${mode === m.id ? ' is-on' : ''}`} aria-checked={mode === m.id} onClick={() => setAlongSettings({ mode: m.id })}>
            <strong>{m.label}</strong>
            <span>{m.note}</span>
          </button>
        ))}
      </div>

      {options.length > 1 && (
        <label className="along-row">
          <span className="practice-sub-label">Your part</span>
          <select className="field" value={partValue} onChange={(e) => setChosen(e.target.value)}>
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
        </label>
      )}

      <div className="chips" role="radiogroup" aria-label="Bars to play">
        <span className="practice-sub-label">Bars</span>
        {places.map((p) => (
          <button key={p.id} type="button" role="radio" className={`chip${place.id === p.id ? ' is-on' : ''}`} aria-checked={place.id === p.id} onClick={() => setPlaceKind(p.id)}>
            {p.label}
          </button>
        ))}
      </div>

      <div className="chips" role="radiogroup" aria-label="What you play on">
        <span className="practice-sub-label">Listen to</span>
        {INPUTS.map((i) => (
          <button
            key={i.id}
            type="button"
            role="radio"
            className={`chip${input === i.id ? ' is-on' : ''}`}
            aria-checked={input === i.id}
            onClick={() => {
              setError(null);
              setAlongSettings({ input: i.id, picked: true });
            }}
          >
            {i.label}
          </button>
        ))}
      </div>
      <p className="setup-note">
        {input === 'mic' ? (
          drumKit(part.instrument) ? (
            'The microphone hears pitched notes, not drums.'
          ) : (
            'The microphone hears one note at a time: for a chord, any one of its notes counts. Leave a small gap before a repeated note.'
          )
        ) : input === 'midi' ? (
          !midiSupported() ? (
            UNSUPPORTED_MESSAGE
          ) : midi.kind === 'connected' ? (
            `${midi.status}. Chords need all their notes.`
          ) : (
            'The browser may ask to use your MIDI keyboard when you press Start. Chords need all their notes.'
          )
        ) : hasKeyboard ? (
          <>
            Play the on-screen piano, or the computer keyboard: <kbd>A</kbd> is C, <kbd>W</kbd> is C♯, and so on; <kbd>Z</kbd> and <kbd>X</kbd> change octave.
          </>
        ) : (
          'Tap the on-screen piano.'
        )}
      </p>

      {mode === 'time' && (
        <>
          <div className="chips" role="group" aria-label="What you hear">
            <span className="practice-sub-label">Hear</span>
            <Toggle label="Click" on={sound.click} change={(click) => setAlongSettings({ sound: { ...settings.sound, [own]: { ...sound, click } } })} />
            {options.length > 1 && <Toggle label="Other parts" on={sound.others} change={(others) => setAlongSettings({ sound: { ...settings.sound, [own]: { ...sound, others } } })} />}
          </div>
          <p className="setup-note">
            {input === 'mic' && sound.others ? <strong>Use headphones: the microphone would hear the other parts as your playing. </strong> : null}
            Plays at {pct}% speed, set above.
          </p>
        </>
      )}

      <div className="chips" role="group" aria-label="More options">
        <Toggle label="Any octave counts" on={settings.anyOctave[own]} change={(on) => setAlongSettings({ anyOctave: { ...settings.anyOctave, [own]: on } })} />
        {input === 'midi' && <Toggle label="Sound my keys" on={settings.hearKeys} change={(hearKeys) => setAlongSettings({ hearKeys })} />}
        {input === 'midi' && shift && <Toggle label="My keys are the written notes" on={settings.keysWritten} change={(keysWritten) => setAlongSettings({ keysWritten })} />}
      </div>

      {error && (
        <p className="setup-note along-error" role="alert">
          {error}
        </p>
      )}
      {/* Kept in view at the bottom of the sheet: the choices above are a long scroll on a phone. */}
      <div className="along-start-row">
        <button type="button" className="btn btn-primary along-start" disabled={starting} onClick={() => void start()}>
          {starting ? 'Waiting for permission…' : 'Start'}
        </button>
      </div>
    </section>
  );
}

function Toggle({ label, on, change }: { label: string; on: boolean; change: (on: boolean) => void }) {
  return (
    <label className={`chip${on ? ' is-on' : ''}`}>
      <input type="checkbox" checked={on} onChange={(e) => change(e.target.checked)} />
      {label}
    </label>
  );
}

function barsLabel(score: Parameters<typeof barNumber>[0], from: number, to: number): string {
  const a = barNumber(score, from);
  return from === to ? `bar ${a}` : `bars ${a}–${barNumber(score, to)}`;
}

// --- Over the score ---------------------------------------------------------------------------------

export function PlayAlongBar() {
  const phase = usePlayAlong((v) => v.phase);
  const summary = usePlayAlong((v) => v.summary);
  const keys = usePlayAlong((v) => v.input === 'keys');
  // The bar takes its own room above the score, and the keypad gives up its own (styles/play-along.css).
  useLayoutEffect(() => {
    const body = document.body.classList;
    body.add('is-playing-along');
    body.toggle('is-along-keys', keys);
    return () => body.remove('is-playing-along', 'is-along-keys');
  }, [keys]);
  if (phase === 'off') return null;
  return phase === 'done' && summary ? <SummaryCard summary={summary} /> : <RunningBar />;
}

function RunningBar() {
  const v = usePlayAlong((s) => s);
  const midi = useMidiKeyboard();
  const stop = useRef<HTMLButtonElement>(null);
  const live = v.phase === 'counting' || v.phase === 'running';
  // Once the panel has closed: Stop is what a key press should reach.
  useEffect(() => {
    if (!live) return;
    const frame = requestAnimationFrame(() => stop.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [live]);

  const waiting = v.mode === 'wait';
  const answer = v.answer;
  return (
    <div className="along-bar" role="region" aria-label="Play along">
      <div className="along-big">
        {v.phase === 'starting' ? (
          <span className="along-word">{v.input === 'mic' ? 'Waiting for the microphone…' : 'Waiting for the MIDI keyboard…'}</span>
        ) : v.phase === 'counting' ? (
          <span className="along-count" aria-label="Count-in">
            {v.beat || 'Ready'}
          </span>
        ) : waiting ? (
          <span className={`along-notes${v.next.length > 2 ? ' is-long' : ''}`} aria-live="polite">
            <span className="along-lead">Play</span> {v.next.join(' ')}
          </span>
        ) : answer ? (
          <Answer key={answer.serial} kind={answer.kind} heard={answer.heard} />
        ) : (
          <span className="along-word">Listening…</span>
        )}
      </div>
      <div className="along-info">
        {waiting && v.phase === 'running' && (
          <span className="along-reply">{answer ? answer.kind === 'wrong' ? <Answer key={answer.serial} kind="wrong" heard={answer.heard} /> : <Answer key={answer.serial} kind="right" /> : 'Take your time.'}</span>
        )}
        {live && (
          <span className="along-where">
            Bar {v.bar} · {Math.min(v.at, v.of)} of {v.of}
          </span>
        )}
        {!live && <span className="along-where">{v.what}</span>}
        {v.input === 'mic' && v.phase !== 'starting' && <MicHearing />}
        {v.input === 'midi' && live && midi.kind !== 'connected' && <span className="along-warning">The MIDI keyboard has gone. Plug it in again.</span>}
      </div>
      <div className="along-buttons">
        {waiting && v.phase === 'running' && (
          <button type="button" className="btn along-btn" onClick={skipAlong}>
            Skip
          </button>
        )}
        <button ref={stop} type="button" className="btn along-btn along-stop" onClick={() => (live ? finishPlayAlong() : closePlayAlong())}>
          {live ? 'Stop' : 'Cancel'}
        </button>
      </div>
    </div>
  );
}

function Answer({ kind, heard }: { kind: MarkKind; heard?: string }) {
  return (
    <span className={`along-answer is-${kind}`}>
      <MarkIcon kind={kind} size={28} />
      {kind === 'wrong' && heard ? `That was ${heard}` : MARK_WORDS[kind]}
    </span>
  );
}

/** That the microphone hears something, and what. */
function MicHearing() {
  const mic = useMic();
  return (
    <span className="along-hearing">
      <span className="mic-level" role="meter" aria-label="Input level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(mic.level * 100)}>
        <span className="mic-level-fill" style={{ width: `${Math.round(mic.level * 100)}%` }} />
      </span>
      {mic.note !== null ? `Hears ${midiName(mic.note)}` : 'Listening'}
    </span>
  );
}

// --- The summary --------------------------------------------------------------------------------------

/** A kind word that is also true. */
export function kindWord(s: Pick<AlongSummary, 'right' | 'total' | 'early' | 'late' | 'silent' | 'mode' | 'input'>): string {
  if (s.silent) {
    if (s.input === 'mic') return 'Nothing was heard. Check that the right microphone is chosen, and play a little closer to it.';
    if (s.input === 'midi') return 'Nothing was heard. Check that the MIDI keyboard is switched on and connected.';
    return 'Nothing was played.';
  }
  const share = s.right / s.total;
  if (share === 1) return s.early + s.late ? 'Every note is there. Now for the timing.' : 'Every note right. Lovely playing.';
  if (share >= 0.9) return 'Very nearly there.';
  if (share >= 0.7) return 'Coming along well.';
  return s.mode === 'time' ? 'A good start. A slower speed or a few bars at a time will help.' : 'A good start. A few bars at a time will help.';
}

const COUNTS: { kind: MarkKind; wait: string; time: string }[] = [
  { kind: 'early', wait: '', time: 'early' },
  { kind: 'late', wait: '', time: 'late' },
  { kind: 'wrong', wait: 'after a wrong note', time: 'wrong' },
  { kind: 'missed', wait: 'skipped', time: 'missed' },
];

function SummaryCard({ summary: s }: { summary: AlongSummary }) {
  const what = usePlayAlong((v) => v.what);
  const score = useEditor((e) => e.score);
  const head = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    head.current?.focus({ preventScroll: true });
    // The first note to look at, with its mark.
    const frame = requestAnimationFrame(() => document.querySelector('.along-marks [data-mark]:not([data-mark="right"])')?.scrollIntoView({ block: 'center', inline: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, []);

  const again = async (bars?: { from: number; to: number }) => {
    const problem = await playAlongAgain(bars);
    // The card has gone by now, so what went wrong is said as a notice.
    if (problem) {
      setError(problem);
      store.set({ notice: { text: problem, kind: 'error' } });
    }
  };
  const onTime = s.right - s.early - s.late;
  const kinds = COUNTS.filter((c) => s[c.kind] > 0);
  const words = (b: Pick<AlongSummary, MarkKind>) =>
    COUNTS.filter((c) => b[c.kind] > 0)
      .map((c) => `${b[c.kind]} ${s.mode === 'wait' ? c.wait : c.time}`)
      .join(', ');
  const spots = s.spots;
  const one = spots.length === 1 && spots[0].from === spots[0].to;
  const list = spots.map((x) => x.label);

  return (
    <section className="along-bar along-summary" aria-label="How it went">
      <h2 ref={head} tabIndex={-1}>
        {s.right} of {s.total} {s.total === 1 ? 'note' : 'notes'}
        {s.mode === 'wait' ? ' right first time' : ' right'}
      </h2>
      <p className="along-kind">
        {kindWord(s)}
        {!s.silent && list.length > 0 && ` ${one ? 'Bar' : 'Bars'} ${list.length < 2 ? list[0] : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`} to look at.`}
      </p>
      <p className="along-what">
        {what}
        {s.stoppedAt !== null && `, stopped at bar ${s.stoppedAt}`}
      </p>
      {!s.silent && kinds.length > 0 && (
        <ul className="along-key" aria-label="Marks in the score">
          {onTime > 0 && (
            <li>
              <MarkIcon kind="right" /> {onTime} right
            </li>
          )}
          {kinds.map((c) => (
            <li key={c.kind}>
              <MarkIcon kind={c.kind} /> {s[c.kind]} {s.mode === 'wait' ? c.wait : c.time}
            </li>
          ))}
        </ul>
      )}
      {!s.silent && s.bars.length > 0 && (
        <details className="along-bars">
          <summary>Bar by bar</summary>
          <ul>
            {s.bars.map((b) => (
              <li key={b.measureIdx}>
                <strong>Bar {barNumber(score, b.measureIdx)}</strong>: {words(b)}
              </li>
            ))}
          </ul>
        </details>
      )}
      {error && (
        <p className="along-warning" role="alert">
          {error}
        </p>
      )}
      <div className="along-buttons">
        {!s.silent &&
          spots.map((x) => (
            <button key={x.from} type="button" className="btn along-btn" onClick={() => void again({ from: x.from, to: x.to })}>
              Practise {x.from === x.to ? 'bar' : 'bars'} {x.label}
            </button>
          ))}
        <button type="button" className="btn btn-primary along-btn" onClick={() => void again()}>
          Try again
        </button>
        <button type="button" className="btn along-btn" onClick={closePlayAlong}>
          Close
        </button>
      </div>
    </section>
  );
}
