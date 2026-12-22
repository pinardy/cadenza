import { useEffect, useState, type CSSProperties, type MouseEvent } from 'react';
import { markTarget } from '../model/cursor';
import { keyAlter } from '../model/pitch';
import { locate } from '../model/score';
import { displayKeyAt } from '../model/written';
import { locateGrace } from '../model/grace';
import { move } from '../state/commands';
import { useEditor } from '../state/store';
import { guideText, touch } from './guide';
import { Icon } from './icons';
import { ariaShortcutFor, hintFor, useBindings } from './keymapStore';
import { KEYPAD, categoriesFor, groupsFor, resolve, runKey, type Face, type KeyCtx, type KeyDef, type KeyGroup } from './keypadLayout';
import { RangeBar } from './RangeBar';
import { useShownScore } from './useShown';

/** A bracketed number, the way a tuplet is printed. */
function TupletMark({ n }: { n: number }) {
  return (
    <span className="tuplet-mark" aria-hidden="true">
      {n}
    </span>
  );
}

function KeyFace({ face, c }: { face: Face; c: KeyCtx }) {
  if ('glyph' in face) {
    return (
      <span className={`glyph ${face.cls}`} aria-hidden="true">
        {resolve(face.glyph, c)}
      </span>
    );
  }
  if ('icon' in face) return <Icon name={face.icon} size={face.size} />;
  if ('tuplet' in face) return <TupletMark n={face.tuplet} />;
  const text = resolve(face.sample, c);
  // A picture of what the key writes ('dolce', 'C7'), drawn from data-face in CSS like the key hint:
  // not text of the key, so voice control goes by the key's name and caption.
  return (
    <span className={`key-sample ${face.cls}`} aria-hidden="true" data-face={face.stack ? undefined : text}>
      {face.stack && [...text].map((ch, i) => <span key={i} data-face={ch} />)}
      {face.sup && <sup data-face={face.sup} />}
    </span>
  );
}

function Key({ def, c, hint, shortcut }: { def: KeyDef; c: KeyCtx; hint?: string; shortcut?: string }) {
  const label = resolve(def.label, c);
  const on = def.on?.(c);
  const caption = resolve(def.caption, c);
  const extra = resolve(def.className, c);
  // Spans as variables: the floating desktop keypad may give a key another width (keypad.css).
  const spans = def.span || def.deskSpan ? ({ '--key-span': def.span ?? 1, '--key-desk-span': def.deskSpan ?? def.span ?? 1 } as CSSProperties) : undefined;
  return (
    <button
      type="button"
      className={`key${on ? ' is-on' : ''}${def.span ? ' is-wide' : ''}${extra ? ` ${extra}` : ''}`}
      style={spans}
      data-only={def.only}
      aria-label={label}
      aria-keyshortcuts={shortcut}
      aria-pressed={def.on ? !!on : undefined}
      title={hint ? `${label} (${hint})` : label}
      disabled={def.disabled?.(c)}
      data-key={def.id}
      data-quiet={def.quiet || undefined}
      // The key hint is drawn from data-hint in CSS: not text in the key, so voice control and the
      // accessible name go by the label alone (aria-keyshortcuts carries the key for assistive tech).
      data-hint={hint}
      data-hint-long={(hint && hint.length > 3) || undefined}
      onClick={() => runKey(def, c)}
    >
      {def.face && <KeyFace face={def.face} c={c} />}
      {caption && <span className="key-text">{caption}</span>}
    </button>
  );
}

/** Where each group starts a row, on the 8 phone columns and the 4 desktop ones: no divider there. */
function rowStarts(groups: KeyGroup[], cols: number, span: (g: KeyGroup) => number): boolean[] {
  let used = 0;
  return groups.map((g) => {
    const s = Math.min(span(g), cols);
    const start = used === 0 || used + s > cols;
    if (start) used = 0;
    used += s;
    if (used >= cols) used = 0;
    return start;
  });
}

export function Keypad({
  onHelp,
  onTranspose,
  collapsed,
  onCollapse,
}: {
  onHelp: () => void;
  onTranspose?: () => void;
  /** Short screens: the keypad and piano folded down to the guide line (the button shows only there). */
  collapsed?: boolean;
  onCollapse?: (collapsed: boolean) => void;
}) {
  // Transposing instruments: the keypad and guide line name the notes as shown (written pitch).
  const score = useShownScore();
  const concertPitch = useEditor((s) => s.concertPitch);
  const selection = useEditor((s) => s.selection);
  const value = useEditor((s) => s.value);
  const pencil = useEditor((s) => s.pencil);
  const reinput = useEditor((s) => !!s.reinput);
  const chord = useEditor((s) => s.chord);
  const showPiano = useEditor((s) => s.showPiano);
  const quarterKeys = useEditor((s) => s.quarterKeys);
  const playing = useEditor((s) => s.playing);
  const textEntry = useEditor((s) => s.textEntry);
  // Key hints follow the keymap (src/ui/keymap.ts), so a rebinding shows on the keys too.
  const bindings = useBindings();
  const range = useEditor((s) => s.range);
  // Drag items: a selected mark leads the guide line.
  const item = useEditor((s) => s.item);
  const [catId, setCatId] = useState(KEYPAD[0].id);
  // Strings and Drums show only when the score has a part that uses them; a category that goes
  // (its instrument removed) falls back to Notes.
  const categories = categoriesFor(score, quarterKeys);
  const cat = categories.find((k) => k.id === catId) ?? categories[0];
  // The name of the key just pressed, shown briefly: on touch there is no hover to reveal it.
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    if (!flash) return;
    const timer = window.setTimeout(() => setFlash(null), 1800);
    return () => window.clearTimeout(timer);
  }, [flash]);

  // Opening the lyric or chord box: its instructions replace any key name on show.
  useEffect(() => setFlash(null), [textEntry?.kind]);

  const pressedKey = (e: MouseEvent<HTMLElement>) => (e.target as Element).closest<HTMLButtonElement>('.key');
  const onKeyTap = (e: MouseEvent<HTMLElement>) => {
    const key = pressedKey(e);
    if (key?.ariaLabel && !key.disabled) setFlash(key.dataset.quiet ? null : key.ariaLabel);
  };
  // A disabled key gets no click, so explain it on the press instead.
  const onDisabledTap = (e: MouseEvent<HTMLElement>) => {
    const key = pressedKey(e);
    if (key?.ariaLabel && key.disabled) setFlash(`${key.ariaLabel}: select a note first.`);
  };

  const guide = flash ?? guideText({ score, selection, value, pencil, playing, showPiano, tab: cat.guide, touch, text: textEntry?.kind, range, item, reinput });

  const loc = locate(score, selection);
  const note = loc && loc.event.pitches.length ? loc.event : null;
  // With a grace note selected, the value and accidental keys show (and change) the grace note.
  const grace = locateGrace(score, selection)?.grace ?? null;
  const top = grace ? grace.pitches[grace.pitches.length - 1] : note ? note.pitches[note.pitches.length - 1] : null;
  const markSel = markTarget(score, selection);
  const c: KeyCtx = {
    score,
    selection,
    range,
    loc,
    note,
    grace,
    shown: grace ? { base: grace.base, dots: 0 } : note ? { base: note.base, dots: note.dots } : value,
    alter: top ? top.alter : null,
    fromKey: top && loc ? keyAlter(top.step, displayKeyAt(score, score.parts[loc.partIdx], loc.measureIdx, concertPitch)) : 0,
    markSel,
    marked: markSel ? (locate(score, markSel)?.event ?? null) : null,
    pencil,
    chord,
    showPiano,
    text: textEntry?.kind ?? null,
    voice: loc?.voice ?? 1,
  };

  // Guitar techniques: some groups show only on a fretted staff (or only on any other).
  const groups = groupsFor(cat, c);
  const phoneStarts = rowStarts(groups, 8, (g) => g.phone);
  const deskStarts = rowStarts(groups, 4, (g) => g.desk);

  return (
    <section className="keypad" aria-label="Keypad">
      {onTranspose && <RangeBar onTranspose={onTranspose} />}
      <div className="keypad-head">
        {/* Not a live region: ScoreAnnouncer speaks selections and edits; the score points here (aria-describedby) for what keys do. */}
        <p id="keypad-guide" className={`keypad-guide${flash ? ' is-flash' : ''}`}>
          {guide}
        </p>
        {/* Previous and next note, for categories without arrow keys of their own. */}
        {cat.nav && (
          <div className={`keypad-nav${cat.nav === 'phone' ? ' is-phone-only' : ''}`} role="group" aria-label="Move the selection">
            <button type="button" className="keypad-round" aria-label="Previous note" title="Previous note (←)" onClick={() => move(-1)}>
              <Icon name="left" size={18} />
            </button>
            <button type="button" className="keypad-round" aria-label="Next note" title="Next note (→)" onClick={() => move(1)}>
              <Icon name="right" size={18} />
            </button>
          </div>
        )}
        <button type="button" className="keypad-help keypad-round" aria-label="Help" title="Help (?)" onClick={onHelp}>
          ?
        </button>
        {onCollapse && (
          <button
            type="button"
            className="dock-toggle keypad-round"
            aria-expanded={!collapsed}
            aria-controls="keypad-panel"
            aria-label={collapsed ? 'Show the keypad' : 'Hide the keypad'}
            title={collapsed ? 'Show the keypad' : 'Hide the keypad'}
            onClick={() => onCollapse(!collapsed)}
          >
            <Icon name={collapsed ? 'up' : 'down'} size={16} />
          </button>
        )}
      </div>

      <div className="keypad-tabs keypad-cats" role="tablist" aria-label="Keypad categories">
        {categories.map((k) => (
          <button
            key={k.id}
            type="button"
            role="tab"
            id={`keypad-tab-${k.id}`}
            aria-selected={k.id === cat.id}
            aria-controls="keypad-panel"
            title={k.title}
            className={`keypad-tab${k.id === cat.id ? ' is-on' : ''}`}
            onClick={() => setCatId(k.id)}
          >
            {k.name}
          </button>
        ))}
      </div>

      <div
        id="keypad-panel"
        className={`keys keys-${cat.id}${cat.dense ? ' is-dense' : ''}`}
        role="tabpanel"
        aria-labelledby={`keypad-tab-${cat.id}`}
        onClick={onKeyTap}
        onPointerDown={onDisabledTap}
      >
        {groups.map((g, i) => (
          <div
            key={g.id}
            className="key-group"
            role="group"
            aria-label={g.label}
            data-group={g.id}
            data-phone-start={phoneStarts[i] || undefined}
            data-desk-start={deskStarts[i] || undefined}
            style={{ '--phone-span': g.phone, '--desk-span': g.desk } as CSSProperties}
          >
            <span className="key-group-label" aria-hidden="true">
              {g.label}
            </span>
            {g.keys.map((k) => {
              const id = resolve(k.hint, c);
              return <Key key={k.id} def={k} c={c} hint={k.hintText ?? (id ? hintFor(bindings, id) : undefined)} shortcut={id ? ariaShortcutFor(bindings, id) : undefined} />;
            })}
          </div>
        ))}
      </div>
    </section>
  );
}
