import { useEffect, useMemo, useRef } from 'react';
import { referencePitch } from '../model/cursor';
import { midi } from '../model/pitch';
import { locateGrace } from '../model/grace';
import { locate } from '../model/score';
import { useShownScore } from './useShown';
import { enterMidi } from '../state/commands';
import { useEditor } from '../state/store';
import { pianoDown, pianoUp, useRecorder } from '../state/recorder';

const LOW = 36; // C2
const HIGH = 96; // C7
const WHITE_W = 38;
const BLACK = new Set([1, 3, 6, 8, 10]);

interface PianoKey {
  note: number;
  black: boolean;
  left: number;
}

function buildKeys(): PianoKey[] {
  const keys: PianoKey[] = [];
  let whites = 0;
  for (let n = LOW; n <= HIGH; n++) {
    const black = BLACK.has(n % 12);
    keys.push({ note: n, black, left: black ? whites * WHITE_W - WHITE_W * 0.3 : whites * WHITE_W });
    if (!black) whites += 1;
  }
  return keys;
}

const KEYS = buildKeys();
const WIDTH = KEYS.filter((k) => !k.black).length * WHITE_W;
const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

/** An on-screen piano for entering notes by touch. Scrolls sideways; opens near the part's register. */
export function Piano() {
  // Transposing instruments: keys stand for written notes, so the lit keys are the written ones.
  const score = useShownScore();
  const selection = useEditor((s) => s.selection);
  const scroller = useRef<HTMLDivElement>(null);
  const recording = useRecorder().phase !== 'idle';

  const loc = locate(score, selection);
  // A selected grace note lights its own key, not the main note's.
  const shown = locateGrace(score, selection)?.grace ?? loc?.event;
  // A quarter-tone lies between two keys: both light up.
  const sounding = useMemo(() => new Set((shown?.pitches ?? []).map(midi).flatMap((n) => [Math.floor(n), Math.ceil(n)])), [shown]);
  const partId = selection?.partId;

  // Centre the keyboard on the register of the part being written. Only when the part changes:
  // following every note would make the keys slide around under the finger.
  const latest = useRef({ score, selection });
  latest.current = { score, selection };
  useEffect(() => {
    const el = scroller.current;
    const now = latest.current;
    if (!el || !now.selection) return;
    const centre = Math.max(LOW, Math.min(HIGH, Math.floor(midi(referencePitch(now.score, now.selection)))));
    const key = KEYS.find((k) => k.note === centre);
    if (key) el.scrollLeft = key.left - el.clientWidth / 2 + WHITE_W / 2;
  }, [partId]);

  return (
    <div className="piano" ref={scroller} role="group" aria-label="Piano keys">
      <div className="piano-keys" style={{ width: WIDTH }}>
        {KEYS.map((k) => (
          <button
            key={k.note}
            type="button"
            className={`pkey ${k.black ? 'is-black' : 'is-white'}${sounding.has(k.note) ? ' is-sounding' : ''}`}
            style={{ left: k.left, width: k.black ? WHITE_W * 0.6 : WHITE_W }}
            aria-label={`${NAMES[k.note % 12]}${Math.floor(k.note / 12) - 1}`}
            onClick={() => {
              if (!recording) enterMidi(k.note);
            }}
            // Live recording: a key sounds for as long as it is held.
            onPointerDown={recording ? (e) => pianoDown(e.pointerId, k.note, e.timeStamp) : undefined}
            onPointerUp={recording ? (e) => pianoUp(e.pointerId, e.timeStamp) : undefined}
            onPointerCancel={recording ? (e) => pianoUp(e.pointerId, e.timeStamp) : undefined}
            onPointerLeave={recording ? (e) => pianoUp(e.pointerId, e.timeStamp) : undefined}
          >
            {k.note % 12 === 0 && <span className="pkey-label">C{Math.floor(k.note / 12) - 1}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
