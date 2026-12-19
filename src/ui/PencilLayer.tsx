/**
 * Pencil marks on the score: an SVG laid over the engraving in layout units (like the cursor and the
 * review markers), and, in pencil mode, the surface that draws them. A finger, stylus or mouse draws;
 * a stylus draws with its pressure, and once a stylus has been used, fingers scroll instead of drawing
 * (palm rejection). Two fingers always scroll and pinch.
 *
 * PencilMarks is the read-only picture of a view's marks, for reuse (a performance view can show the
 * marks over its own engraving by passing its layout).
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { layoutKeyOf } from '../model/layouts';
import { anchorAt, makeStamp, makeStroke, marksAt, marksForView, PENCIL_STAMPS, PENCIL_WIDTHS, type Pt } from '../model/pencil';
import type { Score } from '../model/types';
import type { Layout, MeasureBox } from '../render/engrave';
import { drawMarks, HIGHLIGHTER_COLOUR, PENCIL_COLOURS, smoothPath, stampDrawing, type DrawnMark } from '../render/pencil';
import { choosePencilStamp, choosePencilTool, commitMark, eraseMarks, getPencil, setPencil, togglePencilHidden, togglePencilMarks, usePencil, type PencilSize, type PencilTool } from '../state/pencilMarks';
import { GLYPH_PAUSE, joinsGlyph, readGlyph } from '../model/handwriting';
import { writeReading } from '../state/handwriting';
import { store, useEditor } from '../state/store';

// --- The picture -----------------------------------------------------------------------------------

/** Drawn marks as SVG elements (layout units). */
function MarkShapes({ marks }: { marks: DrawnMark[] }) {
  return (
    <>
      {marks.map((m) => (
        <g key={m.id} data-mark={m.id} opacity={m.opacity} style={m.highlighter ? { mixBlendMode: 'multiply' } : undefined}>
          {m.shapes.map((s, i) =>
            s.fill ? (
              <path key={i} d={s.d} fill={m.colour} stroke="none" transform={s.transform} />
            ) : (
              <path key={i} d={s.d} fill="none" stroke={m.colour} strokeWidth={s.width} strokeLinecap={m.highlighter ? 'butt' : 'round'} strokeLinejoin="round" transform={s.transform} />
            ),
          )}
        </g>
      ))}
    </>
  );
}

/**
 * The pencil marks of one view over an engraving: `view` is a layout key ('score' or a part's), the
 * layout the one the engraving was drawn with. Read-only; place it inside the element that holds the
 * engraving, at its top-left.
 */
export function PencilMarks({ layout, score, view, partsInScore = false }: { layout: Layout; score: Score; view: string; partsInScore?: boolean }) {
  const marks = useMemo(() => drawMarks(layout, marksForView(score, view, partsInScore)), [layout, score, view, partsInScore]);
  if (!marks.length) return null;
  const z = layout.zoom;
  return (
    <svg className="pencil-layer" width={layout.width * z} height={layout.height * z} viewBox={`0 0 ${layout.width} ${layout.height}`} aria-hidden="true">
      <MarkShapes marks={marks} />
    </svg>
  );
}

// --- Drawing -----------------------------------------------------------------------------------------

interface Stroke {
  id: number;
  pen: boolean;
  points: Pt[];
  pressures: number[];
  /** Where the pointer was last, on screen (to turn a finger's line into a scroll). */
  client: { x: number; y: number };
  /** Erasing: the gesture key, so one sweep undoes in one step. */
  erase?: string;
}

/** Write notes: the strokes of the glyph being drawn, kept until it is read. */
interface Glyph {
  strokes: Pt[][];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  spacing: number;
}

/** How long a glyph that could not be read stays on the score, in red, before it fades (ms). */
const FAILED_INK_MS = 1600;

/** Pencil marks on the score, with the drawing surface in pencil mode. */
export function PencilLayer({ layout }: { layout: Layout }) {
  const score = useEditor((s) => s.score);
  const editorView = useEditor((s) => s.view);
  const writeMode = useEditor((s) => s.pencil);
  const on = usePencil((s) => s.on);
  const hidden = usePencil((s) => s.hidden);
  const partsInScore = usePencil((s) => s.partsInScore);
  const tool = usePencil((s) => s.tool);
  const colour = usePencil((s) => s.colour);
  const size = usePencil((s) => s.size);
  const view = layoutKeyOf(score, editorView);
  const z = layout.zoom;

  const svgRef = useRef<SVGSVGElement>(null);
  const liveRef = useRef<SVGPathElement>(null);
  const stroke = useRef<Stroke | null>(null);
  /** Touches that scroll rather than draw, with where each was last. */
  const pans = useRef(new Map<number, { x: number; y: number }>());
  const penSeen = useRef(false);
  const [live, setLive] = useState<{ colour: string; width: number; opacity: number } | null>(null);
  // Write notes: the glyph being drawn, the ink on screen, and the pause that ends the glyph.
  const glyph = useRef<Glyph | null>(null);
  const pause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [ink, setInk] = useState<{ strokes: Pt[][]; width: number; failed: boolean } | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const placed = useMemo(() => marksForView(score, view, partsInScore), [score, view, partsInScore]);
  const marks = useMemo(() => (hidden ? [] : drawMarks(layout, placed)), [layout, placed, hidden]);
  const boxes = useMemo(() => {
    const map = new Map<string, MeasureBox>();
    for (const m of layout.measures) map.set(`${m.partId}:${m.measureIdx}`, m);
    return map;
  }, [layout]);

  /** Read the glyph drawn so far and write it into the score; one that cannot be read shows in red, then fades. */
  function finishGlyph() {
    clearTimeout(pause.current);
    const g = glyph.current;
    glyph.current = null;
    if (!g) return;
    const lay = layoutRef.current;
    const box = anchorAt(lay.measures, (g.minX + g.maxX) / 2, (g.minY + g.maxY) / 2);
    const problem = box ? writeReading(readGlyph(g.strokes, box), box, lay.events) : 'Draw notes on a staff.';
    if (!problem) {
      setInk(null);
      return;
    }
    store.set({ notice: { text: problem, kind: 'error' } });
    setInk({ strokes: g.strokes, width: g.spacing * 0.2, failed: true });
    pause.current = setTimeout(() => setInk(null), FAILED_INK_MS);
  }
  const finishRef = useRef(finishGlyph);
  finishRef.current = finishGlyph;

  // Leaving the tool or pencil mode reads what was drawn; unmounting drops it.
  useEffect(() => {
    if (!on || tool !== 'write') finishRef.current();
  }, [on, tool]);
  useEffect(() => () => clearTimeout(pause.current), []);

  // Write mode (note entry) and pencil mode take turns.
  useEffect(() => {
    if (writeMode && getPencil().on) setPencil({ on: false });
  }, [writeMode]);

  // Escape leaves pencil mode (before the keymap sees it).
  useEffect(() => {
    if (!on) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== 'Escape' || t?.closest('input, textarea, select, [contenteditable="true"]') || document.querySelector('.modal, [role="dialog"]')) return;
      e.stopPropagation();
      e.preventDefault();
      togglePencilMarks();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [on]);

  const toLayout = (clientX: number, clientY: number): Pt => {
    const rect = svgRef.current!.getBoundingClientRect();
    return { x: (clientX - rect.left) / z, y: (clientY - rect.top) / z };
  };

  const width = () => {
    const s = getPencil();
    return PENCIL_WIDTHS[s.tool === 'highlighter' ? 'highlighter' : 'pencil'][s.size];
  };

  function eraseAt(p: Pt, key: string) {
    const ids = marksAt(placed, (partId, m) => boxes.get(`${partId}:${m}`), p, Math.max(3, 10 / z));
    if (ids.length) eraseMarks(ids, key);
  }

  function cancelStroke() {
    stroke.current = null;
    setLive(null);
  }

  function onPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    e.stopPropagation();
    if (e.button > 0) return;
    const isPen = e.pointerType === 'pen';
    if (isPen) {
      penSeen.current = true;
      // A palm that started a line before the pen came down: drop it.
      if (stroke.current && !stroke.current.pen) cancelStroke();
    }
    const touch = e.pointerType === 'touch';
    // Palm rejection: with a stylus about, fingers scroll. A second finger turns a line into a scroll.
    if (touch && (penSeen.current || stroke.current || pans.current.size)) {
      if (stroke.current && !stroke.current.pen && !stroke.current.erase) {
        const first = stroke.current;
        cancelStroke();
        pans.current.set(first.id, first.client);
      }
      pans.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      return;
    }
    if (stroke.current) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Synthetic or already-ended pointers cannot be captured; drawing still works.
    }
    const p = toLayout(e.clientX, e.clientY);
    const s = getPencil();
    if (s.tool === 'write') {
      clearTimeout(pause.current);
      const g = glyph.current;
      // A stroke far from the glyph so far starts the next one.
      if (g && !joinsGlyph(g, p, g.spacing)) finishGlyph();
      else if (!g) setInk(null);
      const spacing = glyph.current?.spacing ?? anchorAt(layout.measures, p.x, p.y)?.spacing ?? 10;
      stroke.current = { id: e.pointerId, pen: isPen, points: [p], pressures: [], client: { x: e.clientX, y: e.clientY } };
      setLive({ colour: PENCIL_COLOURS[s.colour], width: spacing * 0.2, opacity: 0.9 });
      glyph.current ??= { strokes: [], minX: p.x, maxX: p.x, minY: p.y, maxY: p.y, spacing };
      return;
    }
    if (s.tool === 'eraser') {
      const key = `pencil-erase-${Date.now()}`;
      stroke.current = { id: e.pointerId, pen: isPen, points: [p], pressures: [], client: { x: e.clientX, y: e.clientY }, erase: key };
      eraseAt(p, key);
      return;
    }
    stroke.current = { id: e.pointerId, pen: isPen, points: [p], pressures: [isPen ? e.pressure : 0.5], client: { x: e.clientX, y: e.clientY } };
    if (s.tool === 'stamp') return;
    const hl = s.tool === 'highlighter';
    const box = anchorAt(layout.measures, p.x, p.y);
    setLive({ colour: hl ? HIGHLIGHTER_COLOUR : PENCIL_COLOURS[s.colour], width: width() * (box?.spacing ?? 10), opacity: hl ? 0.42 : 0.88 });
  }

  function onPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    const pan = pans.current.get(e.pointerId);
    if (pan) {
      const desk = svgRef.current?.closest('.desk');
      const n = Math.max(1, pans.current.size);
      desk?.scrollBy((pan.x - e.clientX) / n, (pan.y - e.clientY) / n);
      pans.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      return;
    }
    const st = stroke.current;
    if (!st || st.id !== e.pointerId) return;
    st.client = { x: e.clientX, y: e.clientY };
    const events = (e.nativeEvent as PointerEvent).getCoalescedEvents?.() ?? [];
    const list = events.length ? events : [e.nativeEvent as PointerEvent];
    for (const ev of list) {
      const p = toLayout(ev.clientX, ev.clientY);
      if (st.erase) {
        eraseAt(p, st.erase);
        continue;
      }
      st.points.push(p);
      st.pressures.push(st.pen ? ev.pressure : 0.5);
    }
    if (!st.erase && getPencil().tool !== 'stamp') liveRef.current?.setAttribute('d', smoothPath(st.points));
  }

  function onPointerUp(e: ReactPointerEvent<SVGSVGElement>) {
    e.stopPropagation();
    if (pans.current.delete(e.pointerId)) return;
    const st = stroke.current;
    if (!st || st.id !== e.pointerId) return;
    stroke.current = null;
    setLive(null);
    if (st.erase) return;
    const s = getPencil();
    if (s.tool === 'write') {
      const g = glyph.current;
      if (!g) return;
      g.strokes.push(st.points);
      for (const q of st.points) {
        g.minX = Math.min(g.minX, q.x);
        g.maxX = Math.max(g.maxX, q.x);
        g.minY = Math.min(g.minY, q.y);
        g.maxY = Math.max(g.maxY, q.y);
      }
      setInk({ strokes: [...g.strokes], width: g.spacing * 0.2, failed: false });
      pause.current = setTimeout(() => finishRef.current(), GLYPH_PAUSE);
      return;
    }
    const first = st.points[0];
    const box = anchorAt(layout.measures, first.x, first.y);
    if (!box) return;
    if (s.tool === 'stamp') {
      const last = st.points[st.points.length - 1];
      commitMark(box.partId, box.measureIdx, makeStamp(box, view, s.stamp, s.colour, PENCIL_WIDTHS.pencil[s.size], last));
      return;
    }
    const pen = s.tool === 'highlighter' ? 'highlighter' : 'pencil';
    commitMark(box.partId, box.measureIdx, makeStroke(box, { view, pen, colour: s.colour, width: width(), points: st.points, pressures: st.pen ? st.pressures : undefined }));
  }

  function onPointerCancel(e: ReactPointerEvent<SVGSVGElement>) {
    pans.current.delete(e.pointerId);
    if (stroke.current?.id === e.pointerId) cancelStroke();
    // A glyph cut short by a scroll or a palm is read with what it has (if anything).
    if (glyph.current && !stroke.current) pause.current = setTimeout(() => finishRef.current(), GLYPH_PAUSE);
  }

  if (!on && !marks.length && !ink) return null;
  return (
    <svg
      ref={svgRef}
      className={`pencil-layer${on ? ` is-drawing tool-${tool}` : ''}`}
      width={layout.width * z}
      height={layout.height * z}
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      aria-hidden={!on}
      aria-label={on ? 'Pencil marks: draw on the score' : undefined}
      data-colour={colour}
      data-size={size}
      onPointerDown={on ? onPointerDown : undefined}
      onPointerMove={on ? onPointerMove : undefined}
      onPointerUp={on ? onPointerUp : undefined}
      onPointerCancel={on ? onPointerCancel : undefined}
      onClick={on ? (e) => e.stopPropagation() : undefined}
      onContextMenu={on ? (e) => e.preventDefault() : undefined}
    >
      {on && <rect className="pencil-surface" x={0} y={0} width={layout.width} height={layout.height} fill="transparent" />}
      <MarkShapes marks={marks} />
      {ink && (
        <g className={`handwriting-ink${ink.failed ? ' is-failed' : ''}`} fill="none" strokeWidth={ink.width} strokeLinecap="round" strokeLinejoin="round">
          {ink.strokes.map((pts, i) => (
            <path key={i} d={smoothPath(pts)} stroke={ink.failed ? undefined : PENCIL_COLOURS[colour]} />
          ))}
        </g>
      )}
      {live && <path ref={liveRef} fill="none" stroke={live.colour} strokeWidth={live.width} strokeLinecap="round" strokeLinejoin="round" opacity={live.opacity} />}
    </svg>
  );
}

// --- The palette ---------------------------------------------------------------------------------

const TOOL_LABELS: Record<Exclude<PencilTool, 'stamp'>, string> = { pencil: 'Pencil', highlighter: 'Highlighter', eraser: 'Eraser', write: 'Write notes: draw notes and rests on a staff' };
const SIZE_LABELS = ['Fine', 'Medium', 'Bold'];

function ToolIcon({ tool }: { tool: Exclude<PencilTool, 'stamp'> }) {
  const common = { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, 'aria-hidden': true };
  if (tool === 'pencil') return <svg {...common}><path d="M4 20l1-4.5L16.5 4a2 2 0 0 1 2.8 0l.7.7a2 2 0 0 1 0 2.8L8.5 19zM14.5 6l3.5 3.5" /></svg>;
  if (tool === 'highlighter')
    return (
      <svg {...common}>
        <path d="M9 15l-3 5h6l1-2M9 15l7.5-11 3.5 2.5L13 17.5z" />
        <path d="M3 21h18" stroke="#e8c200" strokeWidth={3} opacity={0.7} />
      </svg>
    );
  if (tool === 'write')
    return (
      <svg {...common}>
        <ellipse cx="8" cy="17.5" rx="3.2" ry="2.4" transform="rotate(-20 8 17.5)" fill="currentColor" stroke="none" />
        <path d="M11 17V4c1.5 2.5 5 3.5 6 7" />
      </svg>
    );
  return <svg {...common}><path d="M8 20h12M5 15l8.5-8.5a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L12 18H8z" /><path d="M9.5 10.5l5 5" /></svg>;
}

function StampIcon({ kind }: { kind: (typeof PENCIL_STAMPS)[number]['kind'] }) {
  return (
    <svg width="22" height="22" viewBox="-1.8 -1.6 3.6 3.2" aria-hidden="true">
      {stampDrawing(kind).map(([d, fill], i) => (fill ? <path key={i} d={d} fill="currentColor" /> : <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth={0.2} strokeLinecap="round" strokeLinejoin="round" />))}
    </svg>
  );
}

/** The pencil tools, shown over the score while pencil mode is on. */
export function PencilPalette() {
  const on = usePencil((s) => s.on);
  const tool = usePencil((s) => s.tool);
  const colour = usePencil((s) => s.colour);
  const size = usePencil((s) => s.size);
  const stamp = usePencil((s) => s.stamp);
  if (!on) return null;
  const btn = (pressed: boolean, label: string, onClick: () => void, body: ReactNode, extra = '') => (
    <button type="button" className={`pencil-btn${pressed ? ' is-on' : ''}${extra}`} aria-pressed={pressed} aria-label={label} title={label} onClick={onClick}>
      {body}
    </button>
  );
  return (
    <div className="pencil-palette" role="toolbar" aria-label="Pencil marks" onPointerDown={(e) => e.stopPropagation()}>
      <div className="pencil-group">
        {(['pencil', 'highlighter', 'eraser', 'write'] as const).map((t) => btn(tool === t, TOOL_LABELS[t], () => choosePencilTool(t), <ToolIcon tool={t} />))}
      </div>
      <div className="pencil-group" aria-label="Colour">
        {(['graphite', 'red', 'blue'] as const).map((c) =>
          btn(colour === c, c === 'graphite' ? 'Graphite' : c === 'red' ? 'Red' : 'Blue', () => setPencil({ colour: c, tool: tool === 'eraser' || tool === 'highlighter' ? 'pencil' : tool }), <span className="pencil-swatch" style={{ background: PENCIL_COLOURS[c] }} />, ' is-swatch'),
        )}
      </div>
      <div className="pencil-group" aria-label="Thickness">
        {([0, 1, 2] as PencilSize[]).map((n) =>
          btn(size === n, SIZE_LABELS[n], () => setPencil({ size: n }), <span className="pencil-size" style={{ width: 4 + n * 4, height: 4 + n * 4 }} />, ' is-size'),
        )}
      </div>
      <div className="pencil-group" aria-label="Stamps">
        {PENCIL_STAMPS.map((s) => btn(tool === 'stamp' && stamp === s.kind, `Stamp: ${s.label}`, () => choosePencilStamp(s.kind), <StampIcon kind={s.kind} />))}
      </div>
      <div className="pencil-group pencil-end">
        <button type="button" className="pencil-btn pencil-text" title="Hide pencil marks" onClick={togglePencilHidden}>
          Hide
        </button>
        <button type="button" className="pencil-btn pencil-text pencil-done" title="Leave pencil mode (Esc)" onClick={togglePencilMarks}>
          Done
        </button>
      </div>
    </div>
  );
}

/** Pencil-mode switch for the top bar (wider screens). */
export function PencilToggle() {
  const on = usePencil((s) => s.on);
  return (
    <button type="button" className={`tool tool-labelled wide-only pencil-toggle${on ? ' is-on' : ''}`} aria-pressed={on} aria-label="Pencil marks" title="Pencil marks: draw on the score" onClick={togglePencilMarks}>
      <PencilMarkIcon />
      <span>Pencil</span>
    </button>
  );
}

export function PencilMarkIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M13 14l-1.5.5.5-1.5 7-7a.7.7 0 0 1 1 1z" />
      <path d="M3 18c2-3 3.5-3 4 0s2.5 2 4-1" />
    </svg>
  );
}
