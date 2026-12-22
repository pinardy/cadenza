/**
 * The box for typing lyrics and chord symbols. On a computer it sits in the score, under (or above)
 * the note. On a touch screen it sits in a bar above the on-screen keyboard instead, with buttons
 * for the keys that keyboard lacks, and the score shows the text taking shape at the note.
 */
import { useEffect, useLayoutEffect, useRef, type ChangeEvent, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent } from 'react';
import type { Layout } from '../render/engrave';
import { chooseText, chordEntryNote, commitText, setTextDraft, suggestNumeral, switchVerse } from '../state/commands';
import { EXPRESSION_WORDS, TEMPO_WORDS } from '../model/tempo';
import { VERSE_KINDS, type TextKind } from '../model/text';
import { store, useEditor } from '../state/store';
import { guideText, touch } from './guide';

const LABELS: Record<TextKind, string> = {
  lyric: 'Lyric syllable',
  chord: 'Chord symbol',
  lyric2: 'Lyric syllable, verse 2',
  lyric3: 'Lyric syllable, verse 3',
  lyric4: 'Lyric syllable, verse 4',
  lyric5: 'Lyric syllable, verse 5',
  tempo: 'Tempo text',
  expr: 'Expression text',
  finger: 'Fingering',
  // Theory tools
  figured: 'Figured bass (6/4, 7, #6, 4-3)',
  roman: 'Roman numeral (V7/V, ii6, viio7)',
};

// --- Text and string markings: quick choices above the box ---
const CHOICES: Partial<Record<TextKind, string[]>> = {
  tempo: TEMPO_WORDS,
  expr: EXPRESSION_WORDS,
  finger: ['0', '1', '2', '3', '4'],
  // Theory tools: common figures and numerals.
  figured: ['6', '6/4', '7', '6/5', '4/3', '4/2', '#', '#6', '4-3', '6/4-5/3'],
  roman: ['I', 'ii', 'IV', 'V', 'V7', 'vi', 'viio7', 'Cad64', 'V7/V', 'N6', 'Ger+6'],
};

/** Tempo and expression text may hold spaces ("a tempo"), so Space types a space there instead of moving on. */
const SPACED = new Set<TextKind>(['tempo', 'expr']);
const SUNG = new Set<TextKind>(VERSE_KINDS);

/** Keep focus in the box, and keep the tap from reaching the score under the chips (which would select a note there). */
const keepFocus = (e: PointerEvent) => {
  e.preventDefault();
  e.stopPropagation();
};
const own = (act: () => void) => (e: MouseEvent) => {
  e.stopPropagation();
  act();
};

/** Chips with common words (or fingers) that fill the box and finish; for lyrics, the verse switch. */
function TextChoices({ kind }: { kind: TextKind }) {
  const words = CHOICES[kind];
  if (SUNG.has(kind)) {
    return (
      <div className="text-chips" role="group" aria-label="Verse">
        {VERSE_KINDS.map((k, i) => (
          <button
            key={k}
            type="button"
            className={`text-chip${kind === k ? ' is-on' : ''}`}
            aria-pressed={kind === k}
            aria-label={`Verse ${i + 1}`}
            onPointerDown={keepFocus}
            onClick={own(() => kind !== k && switchVerse(i + 1))}
          >
            {i === 0 ? 'Verse 1' : i + 1}
          </button>
        ))}
      </div>
    );
  }
  if (!words) return null;
  return (
    <div className="text-chips" role="group" aria-label={`Common ${LABELS[kind].toLowerCase()}`}>
      {/* Theory tools: name the chord sounding here, in the key, and put it in the box. */}
      {kind === 'roman' && (
        <button type="button" className="text-chip text-chip-suggest" title="Name the chord sounding here, in this key" onPointerDown={keepFocus} onClick={own(suggestNumeral)}>
          Suggest
        </button>
      )}
      {words.map((w) => (
        <button key={w} type="button" className={`text-chip text-chip-${kind}`} onPointerDown={keepFocus} onClick={own(() => chooseText(w))}>
          {w}
        </button>
      ))}
    </div>
  );
}

/** Capo and number charts: where chords don't show as typed, which chord the box holds and how it will show. */
function ChordNote() {
  const note = useEditor(chordEntryNote);
  return note ? (
    <p className="chord-entry-note" id="chord-entry-note">
      {note}
    </p>
  ) : null;
}

/** After the box closes, give focus back to the score so shortcuts work again. */
function refocusScore(): void {
  window.requestAnimationFrame(() => {
    const active = document.activeElement;
    if (!active || active === document.body || !active.isConnected) {
      document.querySelector<HTMLElement>('.sheet-inner')?.focus({ preventScroll: true });
    }
  });
}

/**
 * Typing a separator commits what came before it: a space moves on, a hyphen (lyrics) moves on and
 * joins the syllables. Handled on change rather than on key press, since phone keyboards do not
 * report which key was pressed. A pasted line of lyrics fills note after note.
 */
function typed(value: string): void {
  const kind = store.get().textEntry?.kind;
  if (kind && SPACED.has(kind)) {
    setTextDraft(value);
    return;
  }
  const split = kind && SUNG.has(kind) ? /[\s-]/ : /\s/;
  let rest = value;
  for (let match = split.exec(rest); match && store.get().textEntry; match = split.exec(rest)) {
    setTextDraft(rest.slice(0, match.index));
    commitText(1, match[0] === '-');
    rest = rest.slice(match.index + 1).replace(/^\s+/, '');
    if (store.get().textEntry && !rest) return;
  }
  if (store.get().textEntry) setTextDraft(rest);
}

function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
  if (e.nativeEvent.isComposing) return;
  const input = e.currentTarget;
  const allSelected = !!input.value && input.selectionStart === 0 && input.selectionEnd === input.value.length;
  const kind = store.get().textEntry?.kind;
  const lyric = !!kind && SUNG.has(kind);
  const spaced = !!kind && SPACED.has(kind);
  // Text already there arrives selected, so typing replaces it; Space (or -) keeps it and moves on.
  if (allSelected && ((e.key === ' ' && !spaced) || (lyric && e.key === '-'))) commitText(1, e.key === '-');
  else if (e.key === 'Tab') commitText(e.shiftKey ? -1 : 1);
  else if (e.key === 'Enter' || e.key === 'Escape') commitText(0);
  // Keep the browser's own Ctrl+L / Ctrl+K (address bar, search) out of the way while typing.
  else if (lyric && (e.ctrlKey || e.metaKey) && e.altKey && e.code === 'KeyL') switchVerse();
  else if ((e.ctrlKey || e.metaKey) && /^[lke]$/i.test(e.key)) {
    /* swallowed below */
  } else return;
  e.preventDefault();
}

function TextField({ className }: { className: string }) {
  const entry = useEditor((s) => s.textEntry);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    ref.current?.focus({ preventScroll: true });
    return refocusScore;
  }, []);

  // With a keyboard, text already at the note arrives selected, ready to be typed over. Phone
  // keyboards do not report Space reliably, so there the cursor goes to the end instead.
  const eventId = useEditor((s) => s.selection?.eventId);
  useLayoutEffect(() => {
    const input = ref.current;
    if (input && !touch) input.select();
  }, [eventId]);

  if (!entry) return null;
  return (
    <input
      ref={ref}
      className={className}
      value={entry.draft}
      size={Math.max(3, entry.draft.length + 1)}
      aria-label={LABELS[entry.kind]}
      aria-describedby={entry.kind === 'chord' ? 'chord-entry-note' : undefined}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize={entry.kind === 'chord' ? 'characters' : 'off'}
      inputMode={entry.kind === 'finger' ? 'numeric' : undefined}
      spellCheck={false}
      enterKeyHint="done"
      onChange={(e: ChangeEvent<HTMLInputElement>) => typed(e.target.value)}
      onKeyDown={onKeyDown}
      // Clicking anywhere else finishes, keeping what was typed.
      onBlur={() => {
        if (store.get().textEntry) commitText(0);
      }}
    />
  );
}

/** Where the box goes in the score: centred under the note for a lyric, from the note's left edge above the staff for a chord. */
export function TextEntryInScore({ layout }: { layout: Layout }) {
  const entry = useEditor((s) => s.textEntry);
  const selection = useEditor((s) => s.selection);
  const ref = useRef<HTMLDivElement>(null);
  const box = layout.events.find((e) => e.eventId === selection?.eventId && e.partId === selection?.partId);
  const lines = box && layout.textLines.find((l) => l.systemIdx === box.systemIdx && l.partId === box.partId);

  useLayoutEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [box?.eventId]);

  if (!entry || !box || !lines) return null;
  const z = layout.zoom;
  const kind = entry.kind;
  // Centred under (or over) the note for lyrics and fingering; from the note's left edge for the rest.
  const centred = SUNG.has(kind) || kind === 'finger';
  const baseline: Record<TextKind, number> = {
    lyric: box.voice !== 1 ? lines.lyric2Y : lines.lyricY,
    chord: lines.chordY,
    lyric2: lines.verse2Y,
    lyric3: lines.verseY[3],
    lyric4: lines.verseY[4],
    lyric5: lines.verseY[5],
    tempo: lines.tempoY,
    expr: lines.exprY,
    finger: Math.min(box.y + 4, lines.chordY + 14),
    // Theory tools
    figured: lines.figuredY,
    roman: lines.romanY,
  };
  const style: CSSProperties = {
    left: (centred ? box.x + box.w / 2 : box.x + 4) * z,
    top: baseline[kind] * z,
    fontSize: `${(kind === 'chord' || kind === 'tempo' ? 16 : 14) * z}px`,
  };
  return (
    <div ref={ref} className={`text-entry text-entry-${SUNG.has(kind) && kind !== 'lyric' ? 'lyric2' : kind}${box.voice !== 1 ? ` in-voice${box.voice}` : ''}`} style={style}>
      {!touch && <TextChoices kind={kind} />}
      {!touch && <ChordNote />}
      {touch ? <span className="text-entry-preview">{entry.draft || '\u00a0'}</span> : <TextField className="text-entry-input" />}
    </div>
  );
}

const keep = (e: PointerEvent) => e.preventDefault();

/** Touch screens: the box and its buttons, in place of the keypad while typing. */
export function TextEntryBar() {
  const entry = useEditor((s) => s.textEntry);
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  if (!entry) return null;
  const guide = guideText({ score, selection, value: { base: 'q', dots: 0 }, pencil: false, playing: false, showPiano: false, tab: 'more', touch, text: entry.kind });
  const lyric = SUNG.has(entry.kind);
  return (
    <section className="text-bar" aria-label={LABELS[entry.kind]}>
      <p className="keypad-guide" role="status">
        {guide}
      </p>
      <TextChoices kind={entry.kind} />
      <ChordNote />
      <div className="text-bar-row">
        <button type="button" className="text-bar-key" aria-label="Previous note" onPointerDown={keep} onClick={() => commitText(-1)}>
          ←
        </button>
        <TextField className="text-bar-input" />
        {lyric && (
          <button type="button" className="text-bar-key" aria-label="Hyphen: join to the next syllable" onPointerDown={keep} onClick={() => commitText(1, true)}>
            -
          </button>
        )}
        <button type="button" className="text-bar-key" aria-label="Next note" onPointerDown={keep} onClick={() => commitText(1)}>
          →
        </button>
        <button type="button" className="text-bar-done" onPointerDown={keep} onClick={() => commitText(0)}>
          Done
        </button>
      </div>
    </section>
  );
}
