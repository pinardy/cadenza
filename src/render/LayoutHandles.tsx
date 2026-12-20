/**
 * Layout: hand adjustments. A small handle at the left margin of a system moves the system up or down
 * (extra room above it); a handle beside each lower staff moves that staff (extra room above it, on
 * every system of the layout). The handles stay out of the way: with a mouse they show faintly for the
 * system under the pointer and fully once the pointer is in the left margin; on touch they show for the
 * system of the selected note, and a long press on a handle starts the drag. Otherwise the selected
 * system's handles are there but invisible, so Tab still reaches them (focus shows them). Each drag is one
 * undo step. While dragging, the system itself moves (page and continuous view) and a guide line shows
 * where the top line of the staff will go.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import type { ViewLayout } from '../model/layouts';
import { STAFF_GAP_MAX, STAFF_GAP_MIN, SYSTEM_GAP_MAX, SYSTEM_GAP_MIN } from '../model/layouts';
import { setStaffGapAt, setSystemGapAt } from '../state/commands';
import type { Layout, SystemBox } from './engrave';

interface Props {
  layout: Layout;
  view: ViewLayout;
  zoom: number;
  /** The drawn score: systems are found in it by their data-system attribute. */
  host: RefObject<HTMLDivElement | null>;
  /** The element pointer hover is tracked on. */
  surface: RefObject<HTMLDivElement | null>;
  /** The system of the selected note. */
  selectedSystem: number | null;
  /** The last pointer was touch or a pen: the selected system's handles show (there is no hover). */
  touch: boolean;
  hidden: boolean;
}

type Target = { kind: 'system'; sys: number } | { kind: 'staff'; sys: number; partId: string };

interface Drag {
  target: Target;
  pointerId: number;
  y0: number;
  /** Units moved so far. */
  delta: number;
  active: boolean;
  timer: number | null;
}

const LONG_PRESS_MS = 420;
/** Arrow keys on a focused handle move by this much (layout units: a staff space is 10). */
const KEY_STEP = 10;
/** The pointer counts as in the margin up to this far right of a system's start (layout units). */
const NEAR_X = 30;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function LayoutHandles({ layout, view, zoom, host, surface, selectedSystem, touch, hidden }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  /** The pointer is in the left margin of the hovered system (by the names and the handles). */
  const [near, setNear] = useState(false);
  /** A handle has keyboard focus: the system's other handles show too. */
  const [focused, setFocused] = useState(false);
  const [drag, setDrag] = useState<Drag | null>(null);
  const dragRef = useRef<Drag | null>(null);
  dragRef.current = drag;
  const z = zoom;

  // Mouse hover: the system under the pointer shows its handles.
  useEffect(() => {
    const el = surface.current;
    if (!el) return;
    const onMove = (e: globalThis.PointerEvent) => {
      if (e.pointerType !== 'mouse' || dragRef.current) return;
      const rect = el.getBoundingClientRect();
      const y = (e.clientY - rect.top) / layout.zoom;
      const x = (e.clientX - rect.left) / layout.zoom;
      const found = layout.systems.find((s) => y >= s.top - 70 && y <= s.bottom + 50 && x <= s.x + s.w + 20);
      setHover(found ? found.idx : null);
      setNear(!!found && x <= found.x + NEAR_X);
    };
    const onLeave = () => {
      if (dragRef.current) return;
      setHover(null);
      setNear(false);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerleave', onLeave);
    return () => {
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerleave', onLeave);
    };
  }, [layout, surface]);

  // Hidden handles are unmounted without a blur.
  useEffect(() => {
    if (hidden) setFocused(false);
  }, [hidden]);

  const active = drag?.target.sys ?? hover ?? selectedSystem;
  const sys = active !== null && active !== undefined ? layout.systems[active] : undefined;

  // --- Moving the drawing while dragging ---
  /** The systems that move with a dragged system: the rest of its page (page view) or of the score. */
  function followers(s: SystemBox): SystemBox[] {
    return layout.systems.filter((t) => t.idx >= s.idx && (s.page === undefined || t.page === s.page));
  }

  function preview(target: Target, delta: number) {
    const root = host.current;
    if (!root || target.kind !== 'system') return;
    for (const t of followers(layout.systems[target.sys])) {
      const g = root.querySelector<SVGGElement>(`g[data-system="${t.idx}"]`);
      if (g) g.setAttribute('transform', delta ? `translate(0 ${delta})` : '');
      const div = root.querySelector<HTMLElement>(`.system[data-system="${t.idx}"]`);
      if (div) div.style.transform = delta ? `translateY(${delta * layout.zoom}px)` : '';
    }
  }

  function staffTop(s: number, partId: string): number | undefined {
    return layout.measures.find((m) => m.systemIdx === s && m.partId === partId)?.topLineY;
  }

  /** How far a target may move from where it is now, in layout units. */
  function limits(target: Target): [number, number] {
    if (target.kind === 'staff') {
      const g = view.staffGaps?.[target.partId] ?? 0;
      return [STAFF_GAP_MIN - g, STAFF_GAP_MAX - g];
    }
    const s = layout.systems[target.sys];
    const g = (s.gap ?? 0) + (s.spread ?? 0);
    return [SYSTEM_GAP_MIN - g, SYSTEM_GAP_MAX - g];
  }

  function commit(target: Target, delta: number) {
    if (Math.abs(delta) < 1) return;
    if (target.kind === 'staff') {
      setStaffGapAt(target.partId, (view.staffGaps?.[target.partId] ?? 0) + delta);
      return;
    }
    const s = layout.systems[target.sys];
    // A page that was spread out stops spreading once a system on it is moved: the other systems
    // keep their places by taking the room the spreading gave them.
    const others: Record<number, number> = {};
    if (s.page !== undefined) {
      for (const t of layout.systems) if (t.page === s.page && t.idx !== s.idx && t.spread) others[t.firstMeasure] = (t.gap ?? 0) + t.spread;
    }
    setSystemGapAt(s.firstMeasure, (s.gap ?? 0) + (s.spread ?? 0) + delta, others);
  }

  function onDown(target: Target, e: PointerEvent<HTMLButtonElement>) {
    e.stopPropagation();
    if (e.button > 0) return;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const d: Drag = { target, pointerId: e.pointerId, y0: e.clientY, delta: 0, active: e.pointerType === 'mouse', timer: null };
    if (!d.active) {
      // Touch: a long press picks the handle up.
      d.timer = window.setTimeout(() => {
        if (dragRef.current !== d) return;
        const next = { ...d, active: true, timer: null, y0: d.y0 };
        dragRef.current = next;
        setDrag(next);
        navigator.vibrate?.(12);
      }, LONG_PRESS_MS);
    }
    dragRef.current = d;
    setDrag(d);
  }

  function onMove(e: PointerEvent<HTMLButtonElement>) {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    e.stopPropagation();
    const dyPx = e.clientY - d.y0;
    if (!d.active) {
      if (Math.abs(dyPx) > 8) end(false);
      return;
    }
    const [lo, hi] = limits(d.target);
    const delta = Math.round(clamp(dyPx / layout.zoom, lo, hi));
    if (delta === d.delta) return;
    const next = { ...d, delta };
    dragRef.current = next;
    setDrag(next);
    preview(d.target, delta);
  }

  function end(keep: boolean) {
    const d = dragRef.current;
    if (!d) return;
    if (d.timer) window.clearTimeout(d.timer);
    dragRef.current = null;
    setDrag(null);
    preview(d.target, 0);
    if (keep && d.active) commit(d.target, d.delta);
  }

  function onKey(target: Target, e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    e.stopPropagation();
    const [lo, hi] = limits(target);
    commit(target, clamp(e.key === 'ArrowUp' ? -KEY_STEP : KEY_STEP, lo, hi));
  }

  if (hidden || !sys) return null;
  // How plainly the handles show: strong while used or with the pointer in the margin, faint for the
  // hovered system (or the selected one on touch), invisible otherwise (until focused).
  const shown = drag || focused || (hover === sys.idx && near) ? 'is-near' : hover === sys.idx || touch ? 'is-hint' : 'is-idle';
  // In the left margin, clear of the instrument names on the first system.
  const left = Math.max(0, Math.min(...layout.systems.map((t) => t.x)) * z - 30);
  /** A handle's top edge: centred a little above the staff's top line, so it clears the name beside the staff. */
  const above = (y: number) => y * z - Math.max(12 * z, 11) - 9;
  const moving = drag?.active ? drag : null;
  const staves = Array.from(new Set(layout.measures.filter((m) => m.systemIdx === sys.idx).map((m) => m.partId))).slice(1);

  const handle = (target: Target, top: number, label: string, kind: string) => {
    const isMoving = moving && moving.target.kind === target.kind && (target.kind === 'system' || (moving.target.kind === 'staff' && moving.target.partId === target.partId));
    const shift = isMoving ? moving.delta * z : 0;
    return (
      <button
        key={`${target.kind}-${target.kind === 'staff' ? target.partId : ''}`}
        type="button"
        className={`layout-handle is-${kind} ${shown}${isMoving ? ' is-moving' : ''}${drag && !drag.active && drag.target.kind === target.kind ? ' is-pressed' : ''}`}
        style={{ left, top: top + shift }}
        aria-label={label}
        title={`${label}: drag up or down (on touch, press and hold first). Arrow keys move it too.`}
        onPointerDown={(e) => onDown(target, e)}
        onPointerMove={onMove}
        onPointerUp={(e) => {
          e.stopPropagation();
          end(true);
        }}
        onPointerCancel={() => end(false)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => onKey(target, e)}
        onFocus={(e) => setFocused(e.currentTarget.matches(':focus-visible'))}
        onBlur={() => setFocused(false)}
        onContextMenu={(e) => e.preventDefault()}
      >
        <svg viewBox="0 0 12 16" aria-hidden="true">
          <path d="M6 1 L10 5 H2 Z M6 15 L2 11 H10 Z" />
        </svg>
      </button>
    );
  };

  // The guide: where the top line of the moved system or staff will be.
  let guide: { top: number; left: number; width: number; label: string } | null = null;
  if (moving) {
    const t = moving.target;
    const y = t.kind === 'system' ? sys.top : (staffTop(sys.idx, t.partId) ?? sys.top);
    const amount = Math.round(moving.delta / 10);
    guide = {
      top: (y + moving.delta) * z,
      left: sys.x * z,
      width: sys.w * z,
      label: amount === 0 ? '' : `${amount > 0 ? '+' : ''}${amount} sp`,
    };
  }

  return (
    <>
      {guide && (
        <div className="layout-guide" style={{ top: guide.top, left: guide.left, width: guide.width }}>
          {guide.label && <span>{guide.label}</span>}
        </div>
      )}
      {(!moving || moving.target.kind === 'system') && handle({ kind: 'system', sys: sys.idx }, above(sys.top), `Move system ${sys.idx + 1}`, 'system')}
      {staves.map((partId) => {
        // While one handle moves, the others step aside (they would stay behind a moving system).
        if (moving && (moving.target.kind !== 'staff' || moving.target.partId !== partId)) return null;
        const top = staffTop(sys.idx, partId);
        return top === undefined ? null : handle({ kind: 'staff', sys: sys.idx, partId }, above(top), 'Move this staff', 'staff');
      })}
    </>
  );
}
