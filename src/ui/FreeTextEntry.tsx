/**
 * Staff text and system text on screen: a tap target over each drawn text (select, drag with the
 * mouse or a finger, double-click or double-tap to edit), and the box for typing one, with chips for
 * where it goes (above, below, system) and how it looks (plain, italic, bold, boxed). On a computer
 * the box sits in the score; on a touch screen it sits in a bar above the on-screen keyboard.
 */
import { useEffect, useRef, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { FREE_TEXT_PLACES, FREE_TEXT_STYLES, findFreeText, type FreeTextPlace, type FreeTextStyle } from '../model/freetext';
import type { Layout } from '../render/engrave';
import {
  cancelFreeText,
  commitFreeText,
  deleteFreeText,
  dragFreeText,
  editFreeText,
  selectFreeText,
  setFreeDraft,
  setFreeEntryPlace,
  setFreeEntryStyle,
} from '../state/commands';
import { store, useEditor } from '../state/store';
import { touch } from './guide';

const PLACE_LABELS: Record<FreeTextPlace, string> = { above: 'Above', below: 'Below', system: 'System' };
const STYLE_LABELS: Record<FreeTextStyle, string> = { plain: 'Plain', italic: 'Italic', bold: 'Bold', boxed: 'Boxed' };
/** Layout units in a staff space: offsets are stored in staff spaces. */
const SPACE = 10;

/** The guide line while the box is open. */
export function freeTextGuide(place: FreeTextPlace, editing: boolean): string {
  const what = place === 'system' ? 'System text' : place === 'below' ? 'Staff text below' : 'Staff text above';
  const done = touch ? 'Done' : 'Enter';
  return `${what}: type the words, then pick where it goes and how it looks. ${done} to finish${editing ? '; empty removes it' : ''}.`;
}

// --- Tap targets over the drawn text -------------------------------------------------------------

/** Invisible boxes over each staff and system text: tap to select, drag to move, double-tap to edit. */
export function FreeTextLayer({ layout, host }: { layout: Layout; host: HTMLElement | null }) {
  const selected = useEditor((s) => s.freeText);
  const editing = useEditor((s) => s.freeEntry?.id);
  const drag = useRef<{ id: string; pointer: number; x: number; y: number; moved: boolean; el: HTMLElement } | null>(null);
  const lastTap = useRef<{ id: string; at: number } | null>(null);
  const z = layout.zoom;

  const svgGroup = (id: string) => host?.querySelector<SVGGElement>(`#${CSS.escape(`vf-ft-${id}`)}`) ?? null;

  // The selected text is drawn in the accent colour.
  useEffect(() => {
    const g = selected ? svgGroup(selected) : null;
    g?.classList.add('is-selected');
    return () => g?.classList.remove('is-selected');
  });

  function onPointerDown(e: PointerEvent<HTMLDivElement>, id: string) {
    e.stopPropagation();
    if (e.button > 0) return;
    if (store.get().freeText !== id) selectFreeText(id);
    drag.current = { id, pointer: e.pointerId, x: e.clientX, y: e.clientY, moved: false, el: e.currentTarget };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 4) return;
    d.moved = true;
    d.el.style.translate = `${dx}px ${dy}px`;
    svgGroup(d.id)?.setAttribute('transform', `translate(${dx / z} ${dy / z})`);
  }

  function onPointerUp(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    drag.current = null;
    if (!d || d.pointer !== e.pointerId) return;
    e.stopPropagation();
    if (d.moved) {
      d.el.style.translate = '';
      svgGroup(d.id)?.removeAttribute('transform');
      const found = findFreeText(store.get().score, d.id);
      const now = found?.text.offset ?? { dx: 0, dy: 0 };
      dragFreeText(d.id, { dx: now.dx + (e.clientX - d.x) / z / SPACE, dy: now.dy + (e.clientY - d.y) / z / SPACE });
      lastTap.current = null;
      return;
    }
    // Two taps on the same text in quick succession edit it (double-click does too).
    const t = performance.now();
    if (lastTap.current?.id === d.id && t - lastTap.current.at < 400) {
      lastTap.current = null;
      editFreeText(d.id);
    } else lastTap.current = { id: d.id, at: t };
  }

  return (
    <>
      {layout.freeTexts.map((b) =>
        b.id === editing ? null : (
          <div
            key={b.id}
            className={`free-text-hit${b.id === selected ? ' is-selected' : ''}`}
            data-free-text={b.id}
            style={{ left: b.x * z, top: b.y * z, width: b.w * z, height: b.h * z }}
            role="button"
            aria-label={`Text: ${findFreeText(store.get().score, b.id)?.text.text ?? ''}. Drag to move, double-click to edit`}
            onPointerDown={(e) => onPointerDown(e, b.id)}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={() => (drag.current = null)}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => {
              e.stopPropagation();
              editFreeText(b.id);
            }}
          />
        ),
      )}
    </>
  );
}

// --- The box -----------------------------------------------------------------------------------

const keepFocus = (e: PointerEvent) => {
  e.preventDefault();
  e.stopPropagation();
};

/** Where the text goes and how it looks. */
function FreeTextChips() {
  const entry = useEditor((s) => s.freeEntry);
  if (!entry) return null;
  return (
    <div className="text-chips free-chips">
      <span className="free-chip-group" role="group" aria-label="Where the text goes">
        {FREE_TEXT_PLACES.map((p) => (
          <button
            key={p}
            type="button"
            className={`text-chip${entry.place === p ? ' is-on' : ''}`}
            aria-pressed={entry.place === p}
            onPointerDown={keepFocus}
            onClick={(e) => {
              e.stopPropagation();
              setFreeEntryPlace(p);
            }}
          >
            {PLACE_LABELS[p]}
          </button>
        ))}
      </span>
      <span className="free-chip-group" role="group" aria-label="How the text looks">
        {FREE_TEXT_STYLES.map((st) => (
          <button
            key={st}
            type="button"
            className={`text-chip free-chip-${st}${entry.style === st ? ' is-on' : ''}`}
            aria-pressed={entry.style === st}
            onPointerDown={keepFocus}
            onClick={(e) => {
              e.stopPropagation();
              setFreeEntryStyle(st);
            }}
          >
            {STYLE_LABELS[st]}
          </button>
        ))}
      </span>
    </div>
  );
}

function onKeyDown(e: KeyboardEvent<HTMLInputElement>): void {
  if (e.nativeEvent.isComposing) return;
  if (e.key === 'Enter') commitFreeText();
  else if (e.key === 'Escape') cancelFreeText();
  else return;
  e.preventDefault();
  e.stopPropagation();
}

function FreeTextField({ className }: { className: string }) {
  const entry = useEditor((s) => s.freeEntry);
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const input = ref.current;
    input?.focus({ preventScroll: true });
    if (input && !touch) input.select();
    return () => {
      window.requestAnimationFrame(() => {
        const active = document.activeElement;
        if (!active || active === document.body || !active.isConnected) document.querySelector<HTMLElement>('.sheet-inner')?.focus({ preventScroll: true });
      });
    };
  }, []);
  if (!entry) return null;
  return (
    <input
      ref={ref}
      className={`${className} free-input-${entry.style}`}
      value={entry.draft}
      size={Math.max(8, entry.draft.length + 1)}
      aria-label={entry.place === 'system' ? 'System text' : 'Staff text'}
      placeholder={entry.place === 'system' ? 'Slowly, with feeling' : 'Text'}
      autoComplete="off"
      spellCheck={false}
      enterKeyHint="done"
      onChange={(e) => setFreeDraft(e.target.value)}
      onKeyDown={onKeyDown}
      // Clicking anywhere else finishes, keeping what was typed.
      onBlur={() => {
        if (store.get().freeEntry && !touch) commitFreeText();
      }}
    />
  );
}

/** Computers: the box in the score, where the text is (or will be). */
export function FreeTextEntryInScore({ layout }: { layout: Layout }) {
  const entry = useEditor((s) => s.freeEntry);
  const selection = useEditor((s) => s.selection);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [entry?.id, entry?.measureIdx]);
  if (!entry || touch) return null;
  const z = layout.zoom;
  let x: number;
  let y: number;
  const drawn = entry.id ? layout.freeTexts.find((b) => b.id === entry.id) : undefined;
  if (drawn) {
    x = drawn.x;
    y = drawn.y + drawn.h - 4;
  } else {
    const box = layout.events.find((e) => e.eventId === selection?.eventId && e.partId === selection?.partId && !e.grace);
    const bar = layout.measures.find((m) => m.partId === entry.partId && m.measureIdx === entry.measureIdx);
    if (!box || !bar) return null;
    x = box.x;
    const system = layout.systems[box.systemIdx];
    y = entry.place === 'system' ? system.top - 34 : entry.place === 'below' ? bar.bottomLineY + 36 : bar.topLineY - 16;
  }
  const style: CSSProperties = { left: x * z, top: y * z, fontSize: `${14 * z}px` };
  return (
    <div ref={ref} className="text-entry free-entry" style={style} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      <FreeTextChips />
      <FreeTextField className="text-entry-input free-entry-input" />
    </div>
  );
}

const keep = (e: PointerEvent) => e.preventDefault();

/** Touch screens: the box and its chips, in place of the keypad while typing. */
export function FreeTextBar() {
  const entry = useEditor((s) => s.freeEntry);
  if (!entry) return null;
  return (
    <section className="text-bar" aria-label={entry.place === 'system' ? 'System text' : 'Staff text'}>
      <p className="keypad-guide" role="status">
        {freeTextGuide(entry.place, !!entry.id)}
      </p>
      <FreeTextChips />
      <div className="text-bar-row">
        <FreeTextField className="text-bar-input" />
        {entry.id && (
          <button type="button" className="text-bar-key" aria-label="Remove the text" onPointerDown={keep} onClick={() => entry.id && deleteFreeText(entry.id)}>
            ✕
          </button>
        )}
        <button type="button" className="text-bar-done" onPointerDown={keep} onClick={() => commitFreeText()}>
          Done
        </button>
      </div>
    </section>
  );
}
