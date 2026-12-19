/**
 * Drag items on screen: an invisible tap target over each mark that can be moved by hand
 * (dynamics, hairpins, slurs, text, lyrics, chord symbols, fingering, lines...). Hover shows it;
 * a click (or tap) selects it; dragging moves it. With a mouse, drag at once; on a touch screen,
 * press and hold, then drag (a quick swipe still scrolls the page). A selected hairpin shows a
 * handle at each end, a selected slur a handle at each end (its arch is its body). Each drop is one
 * undo step. Boxes are read back from the drawn SVG (render/items.ts measureItems).
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { GROUP_KINDS, ITEM_LABELS, offsetOf, parseItemKey, verticalOnly } from '../model/offsets';
import type { OffsetKind, Score } from '../model/types';
import type { Layout } from '../render/engrave';
import { measureItems, SPACE, type ItemBox, type Rect } from '../render/items';
import { dragItem, resetPosition, selectItem } from '../state/commands';
import { store, useEditor } from '../state/store';
import { touch } from './guide';
// Pencil marks win over dragging while pencil mode is on; nothing is dragged while performing.
import { usePencil } from '../state/pencilMarks';
import { usePerformance } from '../state/performance';

/** How long one slice of measuring the marks may take (ms). */
const MEASURE_SLICE_MS = 24;

/** How long a finger must rest on a mark before it drags it. */
const HOLD_MS = 320;

interface Drag {
  key: string;
  kind: OffsetKind;
  pointer: number;
  x: number;
  y: number;
  /** Mouse: at once. Touch: after the hold. */
  active: boolean;
  moved: boolean;
  timer: number | null;
  el: HTMLElement;
  touch: boolean;
}

/** The groups drawn for an item, to move while dragging. */
function groupsOf(host: HTMLElement | null, key: string): SVGGElement[] {
  return host ? Array.from(host.querySelectorAll<SVGGElement>(`g.vf-cz-item[data-item="${CSS.escape(key)}"]`)) : [];
}

export function ItemLayer({ layout, host, hidden }: { layout: Layout; host: HTMLElement | null; hidden?: boolean }) {
  const selected = useEditor((s) => s.item);
  const score = useEditor((s) => s.score);
  const pencilOn = usePencil((s) => s.on);
  const performing = usePerformance((s) => s.on);
  const [boxes, setBoxes] = useState<ItemBox[]>([]);
  const drag = useRef<Drag | null>(null);
  const z = layout.zoom;

  // Read the boxes back once the page is drawn and shown (and again once the fonts have loaded).
  // Reading them forces the browser to lay out the drawing, so it waits until the browser is idle
  // instead of holding up the frame that shows an edit; systems not drawn again are not measured again.
  useEffect(() => {
    if (!host) return;
    let live = true;
    const idle = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 1));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    // Performance: a long score is measured in slices, each in an idle moment; the boxes show after the first and the last.
    let first = true;
    let waiting = false;
    const measure = (fresh = false) => {
      if (!live) return;
      const progress = { rest: 0 };
      const found = measureItems(host, z, fresh, performance.now() + MEASURE_SLICE_MS, progress);
      if (first || !progress.rest) setBoxes(found);
      first = false;
      if (progress.rest) task = idle(() => measure(), { timeout: 500 });
      whenFontsLoad();
    };
    // Fonts still loading: everything is measured again once they are in (not when they already were).
    const whenFontsLoad = () => {
      if (waiting || document.fonts?.status !== 'loading') return;
      waiting = true;
      void document.fonts.ready.then(() => {
        waiting = false;
        cancel(task);
        first = true;
        measure(true);
      });
    };
    let task = idle(() => measure(), { timeout: 500 });
    whenFontsLoad();
    return () => {
      live = false;
      cancel(task);
    };
  }, [layout, host, z]);

  // The selected mark is drawn in the selection colour.
  useEffect(() => {
    if (!selected || pencilOn || performing) return;
    const groups = groupsOf(host, selected);
    for (const g of groups) g.classList.add('is-selected');
    return () => groups.forEach((g) => g.classList.remove('is-selected'));
  });

  // A finger that is dragging a mark keeps the page still (the listener must not be passive).
  useEffect(() => {
    const stop = (e: TouchEvent) => {
      if (drag.current?.active && e.cancelable) e.preventDefault();
    };
    document.addEventListener('touchmove', stop, { passive: false });
    return () => document.removeEventListener('touchmove', stop);
  }, []);

  const chosen = useMemo(() => boxes.find((b) => b.key === selected) ?? null, [boxes, selected]);

  function begin(d: Drag) {
    d.active = true;
    d.el.setPointerCapture?.(d.pointer);
    if (store.get().item !== d.key) selectItem(d.key);
  }

  function onPointerDown(e: PointerEvent<HTMLElement>, key: string, kind: OffsetKind) {
    e.stopPropagation();
    if (e.button > 0 || !e.isPrimary) return;
    const touch = e.pointerType !== 'mouse';
    const d: Drag = { key, kind, pointer: e.pointerId, x: e.clientX, y: e.clientY, active: false, moved: false, timer: null, el: e.currentTarget, touch };
    drag.current = d;
    if (!touch) begin(d);
    else
      d.timer = window.setTimeout(() => {
        if (drag.current !== d) return;
        d.timer = null;
        begin(d);
        navigator.vibrate?.(12);
      }, HOLD_MS);
  }

  function preview(d: Drag, dx: number, dy: number) {
    const item = parseItemKey(d.key);
    if (!item) return;
    const vertical = verticalOnly(d.kind);
    const px = vertical ? 0 : dx;
    // The whole mark moves with the pointer; an end or an arch shows where its handle goes.
    d.el.style.translate = `${px}px ${dy}px`;
    if (d.kind !== GROUP_KINDS[item.group][0] || d.kind === 'slurCurve') return;
    const now = offsetOf(store.get().score, d.kind, item.owner) ?? { dx: 0, dy: 0 };
    for (const g of groupsOf(host, d.key)) g.setAttribute('transform', `translate(${now.dx * SPACE + px / z} ${now.dy * SPACE + dy / z})`);
  }

  function clearPreview(d: Drag) {
    d.el.style.translate = '';
    const item = parseItemKey(d.key);
    if (!item) return;
    const now = offsetOf(store.get().score, GROUP_KINDS[item.group][0], item.owner);
    for (const g of groupsOf(host, d.key)) {
      if (now && GROUP_KINDS[item.group][0] !== 'slurCurve') g.setAttribute('transform', `translate(${now.dx * SPACE} ${now.dy * SPACE})`);
      else g.removeAttribute('transform');
    }
  }

  function onPointerMove(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.active) {
      // A finger that moves before the hold is scrolling, not dragging.
      if (Math.hypot(dx, dy) > 8) {
        if (d.timer) window.clearTimeout(d.timer);
        drag.current = null;
      }
      return;
    }
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    preview(d, dx, dy);
  }

  function onPointerUp(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    e.stopPropagation();
    drag.current = null;
    if (d.timer) window.clearTimeout(d.timer);
    if (d.moved) {
      clearPreview(d);
      dragItem(d.key, d.kind, { dx: (e.clientX - d.x) / z / SPACE, dy: (e.clientY - d.y) / z / SPACE });
      return;
    }
    // A tap (or a click that did not move) selects the mark.
    if (store.get().item !== d.key) selectItem(d.key);
  }

  function onPointerCancel() {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (d.timer) window.clearTimeout(d.timer);
    if (d.moved) clearPreview(d);
  }

  if (hidden || pencilOn || performing) return null;

  const target = (key: string, kind: OffsetKind, r: Rect, cls: string, label: string) => (
    <div
      key={`${key}|${kind}`}
      className={cls}
      style={{ left: r.x * z, top: r.y * z, width: Math.max(r.w, 6) * z, height: Math.max(r.h, 6) * z }}
      role="button"
      aria-label={label}
      onPointerDown={(e) => onPointerDown(e, key, kind)}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onClick={(e) => e.stopPropagation()}
      // A right-click opens the score's menu for this mark (ScoreView.tsx).
      data-item={key}
    />
  );

  const handles: { kind: OffsetKind; r: Rect }[] = [];
  if (chosen) {
    const item = parseItemKey(chosen.key);
    for (const kind of item ? GROUP_KINDS[item.group].slice(1) : []) {
      const r = chosen.handles[kind];
      // Bigger for a finger, centred on the same spot.
      const size = (touch ? 22 : 12) / z;
      if (r) handles.push({ kind, r: { x: r.x + r.w / 2 - size / 2, y: r.y + r.h / 2 - size / 2, w: size, h: size } });
    }
  }
  const moved = chosen && isMoved(score, chosen.key);

  return (
    <>
      {boxes.map((b) => {
        const item = parseItemKey(b.key);
        if (!item) return null;
        const label = `${ITEM_LABELS[item.group]}. Drag to move it`;
        const pad = 2;
        return target(b.key, GROUP_KINDS[item.group][0], { x: b.x - pad, y: b.y - pad, w: b.w + 2 * pad, h: b.h + 2 * pad }, `item-hit${b.key === selected ? ' is-selected' : ''}`, label);
      })}
      {chosen &&
        handles.map((h) => target(chosen.key, h.kind, h.r, 'item-handle', h.kind.endsWith('Start') ? 'Drag the start' : 'Drag the end'))}
      {chosen && moved && (
        <button
          type="button"
          className="item-reset"
          style={{ left: chosen.x * z, top: (chosen.y - 4) * z }}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            resetPosition();
          }}
        >
          Reset position
        </button>
      )}
    </>
  );
}

/** Whether any part of an item has been moved by hand. */
function isMoved(score: Score, key: string): boolean {
  const item = parseItemKey(key);
  if (!item) return false;
  return GROUP_KINDS[item.group].some((k) => !!offsetOf(score, k, item.owner));
}
