/**
 * Performance mode: the score full screen for reading on a stand, tablet or phone. Pages turn with a
 * tap on the right or left third, a swipe, the arrow keys, Page Up / Page Down, Space or a Bluetooth
 * page-turner pedal; or the score scrolls by itself at the tempo. Nothing can be edited here.
 *
 * The page maths is in src/model/performance.ts and the state in src/state/performance.ts. The score
 * is engraved here into a hidden host (page view or continuous) with the same options as the editor's
 * view; the page pictures are then cloned into place, whole or cut in two for half-page turns.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  advanceScroll,
  barStartTimes,
  clampPos,
  fitScale,
  followPage,
  halfSplit,
  lastPos,
  pageLabel,
  pageOfBar,
  pagesPerView,
  scrollAt,
  scrollKeys,
  START,
  timeAtBar,
  timeAtScroll,
  turnPage,
  visiblePages,
  type PerfPos,
  type ScrollKey,
  type TurnOptions,
} from '../model/performance';
import { titleDetails } from '../model/titlePage';
import { setlistPosition } from '../model/setlists';
import { engrave, type Layout } from '../render/engrave';
import { layoutForView, togglePlayback, visiblePartIds } from '../state/commands';
import { fullscreenLeft, setPerformSettings, stepSetlist, stopPerformance, usePerformance } from '../state/performance';
import { useEditor } from '../state/store';
import { Icon } from './icons';
// Pencil marks: the view's marks show on the stand too (unless hidden).
import { layoutKeyOf } from '../model/layouts';
import { drawPencilOnPages } from '../render/pencil';
import { usePencil } from '../state/pencilMarks';
import { PencilMarks } from './PencilLayer';

export function PerformanceView() {
  const on = usePerformance((s) => s.on);
  return on ? <Performing /> : null;
}

/** Room around the pages, in CSS pixels. */
const PAD = 8;
const GAP = 12;
/** How long a press is held to show the overlay. */
const HOLD_MS = 550;

function Performing() {
  const score = useEditor((s) => s.score);
  const view = useEditor((s) => s.view);
  const page = useEditor((s) => s.page);
  const concertPitch = useEditor((s) => s.concertPitch);
  const noteNames = useEditor((s) => s.noteNames);
  const playing = useEditor((s) => s.playing);
  const playhead = useEditor((s) => s.playhead);
  const settings = usePerformance((s) => s.settings);
  const setlist = usePerformance((s) => s.setlist);
  const index = usePerformance((s) => s.index);
  const startAt = usePerformance((s) => s.startAt);
  const opened = usePerformance((s) => s.opened);

  const rootRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [layout, setLayout] = useState<Layout | null>(null);
  const [pages, setPages] = useState<SVGSVGElement[]>([]);
  const [pos, setPos] = useState<PerfPos>(START);
  const [panel, setPanel] = useState(false);
  const [chrome, setChrome] = useState(true);
  const [flash, setFlash] = useState<string | null>(null);

  const scrolling = settings.mode === 'scroll';
  const visible = useMemo(() => visiblePartIds({ score, view }), [score, view]);
  const viewed = useMemo(() => layoutForView(score, view, page.staffSize), [score, view, page.staffSize]);
  const partName = view === 'all' ? undefined : score.parts.find((p) => p.id === view)?.name;
  const multiRests = view !== 'all' && page.multiRests;
  const marksHidden = usePencil((s) => s.hidden);
  const partsInScore = usePencil((s) => s.partsInScore);
  const markView = layoutKeyOf(score, view);

  // --- Screen size --------------------------------------------------------------------------------
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // --- Keep the screen awake while performing; leaving full screen ends performing ------------------
  useEffect(() => {
    type Sentinel = { release(): Promise<void> };
    const nav = navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } };
    let lock: Sentinel | null = null;
    let live = true;
    const ask = () => {
      if (!nav.wakeLock || document.visibilityState !== 'visible') return;
      nav.wakeLock
        .request('screen')
        .then((l) => {
          if (live) lock = l;
          else void l.release();
        })
        .catch(() => undefined);
    };
    ask();
    // The lock is let go when the tab is hidden; take it again on coming back.
    document.addEventListener('visibilitychange', ask);
    document.addEventListener('fullscreenchange', fullscreenLeft);
    document.body.classList.add('is-performing');
    // Files dropped on the window are not opened while performing (that would change the score on the stand).
    const noDrop = (e: DragEvent) => {
      e.stopPropagation();
      e.preventDefault();
    };
    for (const type of ['dragenter', 'dragover', 'drop'] as const) window.addEventListener(type, noDrop, true);
    return () => {
      for (const type of ['dragenter', 'dragover', 'drop'] as const) window.removeEventListener(type, noDrop, true);
      live = false;
      document.removeEventListener('visibilitychange', ask);
      document.removeEventListener('fullscreenchange', fullscreenLeft);
      document.body.classList.remove('is-performing');
      void lock?.release().catch(() => undefined);
    };
  }, []);

  // --- Engrave: page view for turning pages, continuous for scrolling ------------------------------
  const scrollZoom = Math.max(0.9, Math.min(1.6, size.w / 760));
  const scrollWidth = Math.min(size.w, 1400);
  // Page view does not depend on the screen size (pages are scaled to fit below), so it is not drawn again for it.
  const drawWidth = scrolling ? scrollWidth : 0;
  const drawZoom = scrolling ? scrollZoom : 0;
  const sized = size.w >= 50;
  useLayoutEffect(() => {
    const host = hostRef.current;
    if (!host || !sized) return;
    const common = { visible, multiRests, partName, concertPitch, layout: viewed.layout, noteNames: noteNames === 'off' ? undefined : noteNames } as const;
    const drawn = scrolling
      ? engrave(host, score, { ...common, width: drawWidth - 2 * PAD, zoom: drawZoom })
      : engrave(host, score, { ...common, width: 0, zoom: 1, page: { size: page.pageSize, staff: viewed.staff } });
    setLayout(drawn);
    const drawnPages = scrolling ? [] : Array.from(host.querySelectorAll<SVGSVGElement>(':scope > svg.page'));
    // Pencil marks go onto the pages before they are copied onto the screen.
    if (!marksHidden && drawnPages.length) drawPencilOnPages(drawnPages, drawn, score, markView, partsInScore);
    setPages(drawnPages);
  }, [score, visible, multiRests, partName, concertPitch, viewed, noteNames, page.pageSize, scrolling, drawWidth, drawZoom, sized, marksHidden, partsInScore, markView]);

  // --- Pages on screen ----------------------------------------------------------------------------
  const total = pages.length;
  const pw = layout?.pages?.[0]?.width ?? 1;
  const ph = layout?.pages?.[0]?.height ?? 1;
  const availW = size.w - 2 * PAD;
  const availH = size.h - 2 * PAD;
  const perView = pagesPerView(availW, availH, pw, ph, settings.layout, total);
  const opts: TurnOptions = useMemo(() => ({ perView, halfTurns: settings.halfTurns && perView === 1 }), [perView, settings.halfTurns]);
  const at = clampPos(pos, total, opts);

  // A score just opened (performing began, or a setlist moved on): its first page, or its last going back.
  const appliedOpen = useRef(-1);
  useLayoutEffect(() => {
    if (appliedOpen.current === opened || (!total && !scrolling)) return;
    appliedOpen.current = opened;
    setPos(startAt === 'end' ? lastPos(total, opts) : START);
    const el = scrollRef.current;
    if (el) el.scrollTop = startAt === 'end' ? el.scrollHeight : 0;
    setAuto((a) => ({ ...a, t: 0, running: false }));
  }, [opened, total, startAt, opts, scrolling]);

  /** Where to cut each page for a half turn. */
  const splits = useMemo(() => {
    if (!layout?.pages) return [];
    return layout.pages.map((p, pi) =>
      halfSplit(layout.systems.filter((s) => s.page === pi).map((s) => ({ top: (s.top - p.top) / p.height, bottom: (s.bottom - p.top) / p.height }))),
    );
  }, [layout]);

  const notify = useCallback((text: string) => {
    setFlash(text);
    window.setTimeout(() => setFlash((f) => (f === text ? null : f)), 1600);
  }, []);

  // --- Auto-scroll (continuous view) ------------------------------------------------------------------
  const times = useMemo(() => barStartTimes(score), [score]);
  const keys: ScrollKey[] = useMemo(() => (scrolling && layout ? scrollKeys(layout.systems, times, 40) : []), [scrolling, layout, times]);
  const [auto, setAuto] = useState({ running: false, t: 0 });
  const autoRef = useRef(auto);
  autoRef.current = auto;
  /** The scroll position this view set last, to tell it apart from a scroll by hand. */
  const ourScroll = useRef(-1);
  const scrollOffset = () => (scrollRef.current?.querySelector<HTMLElement>('.perf-flow')?.offsetTop ?? 0);
  const placeScroll = useCallback(
    (t: number) => {
      const el = scrollRef.current;
      if (!el || !layout) return;
      const y = Math.round(scrollAt(keys, t) * layout.zoom + scrollOffset());
      ourScroll.current = y;
      el.scrollTop = y;
    },
    [keys, layout],
  );

  useEffect(() => {
    if (!scrolling || !auto.running) return;
    const end = times[times.length - 1] ?? 0;
    let last = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const t = advanceScroll(autoRef.current.t, dt, settings.scrollSpeed, false, end);
      autoRef.current = { running: t < end, t };
      placeScroll(t);
      if (t >= end) {
        setAuto({ running: false, t });
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frame);
      setAuto((a) => ({ ...a, t: autoRef.current.t }));
    };
  }, [scrolling, auto.running, settings.scrollSpeed, times, placeScroll]);

  // A scroll by hand: auto-scroll carries on from there.
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el || !layout || Math.abs(el.scrollTop - ourScroll.current) <= 2) return;
    const t = timeAtScroll(keys, Math.max(0, (el.scrollTop - scrollOffset()) / layout.zoom));
    autoRef.current = { ...autoRef.current, t };
    if (!autoRef.current.running) setAuto((a) => ({ ...a, t }));
  };

  const toggleAuto = () => {
    if (!scrolling) return;
    const el = scrollRef.current;
    if (!auto.running && el && layout) {
      // Start from what is on screen.
      const t = timeAtScroll(keys, Math.max(0, (el.scrollTop - scrollOffset()) / layout.zoom));
      setAuto({ running: true, t: t >= (times[times.length - 1] ?? 0) ? 0 : t });
    } else setAuto((a) => ({ ...a, running: !a.running }));
  };

  // --- Follow playback ----------------------------------------------------------------------------
  useEffect(() => {
    if (!settings.follow || !playing || !playhead || !layout) return;
    if (scrolling) {
      placeScroll(timeAtBar(times, score, playhead.measureIdx, playhead.tick));
      return;
    }
    const target = pageOfBar(
      layout.systems.map((s) => ({ page: s.page ?? 0, firstMeasure: s.firstMeasure, lastMeasure: s.lastMeasure })),
      playhead.measureIdx,
    );
    if (target === null) return;
    const sys = layout.systems.find((s) => playhead.measureIdx >= s.firstMeasure && playhead.measureIdx <= s.lastMeasure);
    const p = layout.pages?.[target];
    const lower = !!sys && !!p && (sys.top - p.top) / p.height >= (splits[target] ?? 0.5);
    setPos((cur) => {
      const next = followPage(clampPos(cur, total, opts), target, total, opts, lower);
      return next.page === cur.page && next.half === cur.half ? cur : next;
    });
  }, [settings.follow, playing, playhead, layout, scrolling, times, score, total, opts, splits, placeScroll]);

  // --- Turning ------------------------------------------------------------------------------------
  const busy = useRef(false);
  const turn = useCallback(
    (dir: 1 | -1) => {
      if (busy.current) return;
      if (scrolling) {
        const el = scrollRef.current;
        if (!el) return;
        const atEnd = el.scrollTop + el.clientHeight >= el.scrollHeight - 2;
        const atStart = el.scrollTop <= 1;
        if ((dir > 0 && !atEnd) || (dir < 0 && !atStart)) {
          el.scrollBy({ top: dir * el.clientHeight * 0.8, behavior: 'smooth' });
          return;
        }
      } else {
        const next = turnPage(at, dir, total, opts);
        if (next) {
          setPos(next);
          return;
        }
      }
      if (!setlist) {
        notify(dir > 0 ? 'Last page' : 'First page');
        return;
      }
      busy.current = true;
      void stepSetlist(dir)
        .then((moved) => {
          if (!moved) notify(dir > 0 ? 'End of the setlist' : 'Start of the setlist');
        })
        .finally(() => {
          busy.current = false;
        });
    },
    [scrolling, at, total, opts, setlist, notify],
  );

  const jump = useCallback(
    (where: 'first' | 'last') => {
      if (scrolling) {
        const el = scrollRef.current;
        if (el) el.scrollTop = where === 'first' ? 0 : el.scrollHeight;
      } else setPos(where === 'first' ? START : lastPos(total, opts));
    },
    [scrolling, total, opts],
  );

  // --- Keys: page turns (and pedals), Esc; nothing reaches the editor's shortcuts -----------------
  const panelRef = useRef(panel);
  panelRef.current = panel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      e.stopPropagation();
      const target = e.target as HTMLElement | null;
      const inControl = !!target?.closest?.('input, select, textarea');
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (panelRef.current) setPanel(false);
        else stopPerformance();
        return;
      }
      if (mod && e.altKey && e.shiftKey && e.code === 'KeyP') {
        e.preventDefault();
        stopPerformance();
        return;
      }
      if (inControl || mod || e.altKey) return;
      // Space and Enter on a focused button press it.
      if ((e.key === ' ' || e.key === 'Enter') && target?.closest?.('button')) return;
      const forward = ['ArrowRight', 'ArrowDown', 'PageDown', 'Enter'].includes(e.key) || (e.key === ' ' && !e.shiftKey);
      const back = ['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key) || (e.key === ' ' && e.shiftKey);
      if (forward || back) {
        e.preventDefault();
        if (!e.repeat || !scrolling) turn(forward ? 1 : -1);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        jump(e.key === 'Home' ? 'first' : 'last');
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        togglePlayback();
      } else if (e.key.toLowerCase() === 's' && scrolling) {
        e.preventDefault();
        toggleAuto();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // --- The fade-in control: shows on a mouse move or a tap in the middle, then fades ---------------
  const chromeTimer = useRef<number | null>(null);
  const showChrome = useCallback(() => {
    setChrome(true);
    if (chromeTimer.current) window.clearTimeout(chromeTimer.current);
    chromeTimer.current = window.setTimeout(() => setChrome(false), 2500);
  }, []);
  useEffect(() => {
    showChrome();
    return () => {
      if (chromeTimer.current) window.clearTimeout(chromeTimer.current);
    };
  }, [showChrome]);

  // --- Taps, swipes and press-and-hold ------------------------------------------------------------
  const press = useRef<{ id: number; x: number; y: number; at: number; held: boolean; timer: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || e.button > 0 || panel) return;
    if ((e.target as HTMLElement).closest('button, input, select, .perf-panel')) return;
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY, at: Date.now(), held: false, timer: 0 };
    p.timer = window.setTimeout(() => {
      if (press.current !== p) return;
      p.held = true;
      setPanel(true);
      navigator.vibrate?.(10);
    }, HOLD_MS);
    press.current = p;
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && !press.current) showChrome();
    const p = press.current;
    if (p && e.pointerId === p.id && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) window.clearTimeout(p.timer);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    if (!p || e.pointerId !== p.id) return;
    window.clearTimeout(p.timer);
    if (p.held) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    // A swipe across: left turns forward, right turns back (pages only; continuous view scrolls).
    if (!scrolling && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      turn(dx < 0 ? 1 : -1);
      return;
    }
    if (Math.hypot(dx, dy) > 10 || Date.now() - p.at > HOLD_MS) return;
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return;
    const third = (e.clientX - rect.left) / rect.width;
    if (third < 1 / 3) turn(-1);
    else if (third > 2 / 3) turn(1);
    else showChrome();
  };
  const onPointerCancel = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };

  // --- Drawing ------------------------------------------------------------------------------------
  let slots: { page: number; from: number; to: number }[] = [];
  let scale = 1;
  if (!scrolling && total) {
    scale = fitScale(availW, availH, pw, ph, perView, GAP);
    if (at.half && at.page + 1 < total) {
      const a = splits[at.page] ?? 0.5;
      const b = splits[at.page + 1] ?? 0.5;
      scale = Math.min(fitScale(availW, availH, pw, ph, 1), availH / (ph * (1 - a + b)));
      slots = [
        { page: at.page, from: a, to: 1 },
        { page: at.page + 1, from: 0, to: b },
      ];
    } else slots = visiblePages(at, total, perView).map((p) => ({ page: p, from: 0, to: 1 }));
  }

  const title = score.title.trim() || 'Untitled score';
  const credits = titleDetails(score);
  const where = scrolling ? (layout ? `${Math.round(progress(scrollRef.current) * 100)}% through` : '') : pageLabel(at, total, perView);

  return (
    <div
      ref={rootRef}
      className={`perf${chrome ? ' show-chrome' : ''}`}
      role="region"
      aria-label={`Performing ${title}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onContextMenu={(e) => e.preventDefault()}
    >
      {scrolling ? (
        <div className="perf-scroll" ref={scrollRef} onScroll={onScroll}>
          <div className="perf-sheet" style={{ width: scrollWidth }}>
            <header className="perf-head">
              {credits.dedication && <p className="perf-credit is-italic">{credits.dedication}</p>}
              <h1>{title}</h1>
              {credits.subtitle && <p className="perf-credit">{credits.subtitle}</p>}
              {(score.composer || partName) && (
                <p>
                  {partName && <span>{partName}</span>}
                  {score.composer && <span>{score.composer}</span>}
                </p>
              )}
              {(credits.lyricist || credits.arranger) && (
                <p>
                  <span>{credits.lyricist}</span>
                  <span>{credits.arranger}</span>
                </p>
              )}
            </header>
            <div className="perf-flow-wrap">
              <div className="perf-flow" ref={hostRef} />
              {layout && !marksHidden && <PencilMarks layout={layout} score={score} view={markView} partsInScore={partsInScore} />}
            </div>
            {credits.copyright && <footer className="perf-foot">{credits.copyright}</footer>}
          </div>
        </div>
      ) : (
        <>
          <div className="perf-host" ref={hostRef} aria-hidden="true" />
          <div className={`perf-pages${at.half ? ' is-half' : ''}`} style={{ flexDirection: at.half ? 'column' : 'row', gap: at.half ? 0 : GAP }}>
            {slots.map((s) => (
              <PageSlot key={`${s.page}:${s.from}`} svg={pages[s.page]} pw={pw} ph={ph} scale={scale} from={s.from} to={s.to} label={`Page ${s.page + 1}`} />
            ))}
          </div>
        </>
      )}

      {/* The small fade-in control: always there for a mouse or a tap in the middle. */}
      <div className="perf-chrome" aria-hidden={!chrome && !panel}>
        <button type="button" className="perf-pill" onClick={() => setPanel(true)} aria-label="Performance options">
          <Icon name="more" size={20} />
        </button>
        <button type="button" className="perf-pill" onClick={stopPerformance} aria-label="Exit performance mode" title="Exit (Esc)">
          <Icon name="close" size={20} />
        </button>
      </div>

      {flash && (
        <div className="perf-flash" role="status">
          {flash}
        </div>
      )}

      {panel && (
        <PerfPanel
          title={title}
          partName={partName}
          where={where}
          setlistLine={setlist ? setlistPosition(setlist, index) : null}
          hasSetlist={!!setlist}
          canTwo={total > 1}
          perView={perView}
          playing={playing}
          autoRunning={auto.running}
          onToggleAuto={toggleAuto}
          onClose={() => setPanel(false)}
          onStep={(dir) => {
            setPanel(false);
            void stepSetlist(dir).then((moved) => !moved && notify(dir > 0 ? 'End of the setlist' : 'Start of the setlist'));
          }}
        />
      )}
    </div>
  );
}

function progress(el: HTMLElement | null): number {
  if (!el) return 0;
  const room = el.scrollHeight - el.clientHeight;
  return room > 0 ? Math.max(0, Math.min(1, el.scrollTop / room)) : 1;
}

// --- One page (or part of one) on screen --------------------------------------------------------

function PageSlot({ svg, pw, ph, scale, from, to, label }: { svg: SVGSVGElement | undefined; pw: number; ph: number; scale: number; from: number; to: number; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const width = Math.floor(pw * scale);
  const height = Math.floor(ph * scale);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !svg) return;
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.setAttribute('width', String(width));
    copy.setAttribute('height', String(height));
    copy.removeAttribute('style');
    copy.style.position = 'absolute';
    copy.style.left = '0';
    copy.style.top = `${-Math.round(from * height)}px`;
    el.replaceChildren(copy);
  }, [svg, width, height, from]);
  return <div ref={ref} className="perf-page" role="img" aria-label={label} style={{ width, height: Math.round((to - from) * height) }} />;
}

// --- The overlay: page, title, setlist place, settings and Exit ----------------------------------

interface PanelProps {
  title: string;
  partName?: string;
  where: string;
  setlistLine: string | null;
  hasSetlist: boolean;
  canTwo: boolean;
  perView: 1 | 2;
  playing: boolean;
  autoRunning: boolean;
  onToggleAuto: () => void;
  onClose: () => void;
  onStep: (dir: 1 | -1) => void;
}

function PerfPanel({ title, partName, where, setlistLine, hasSetlist, canTwo, perView, playing, autoRunning, onToggleAuto, onClose, onStep }: PanelProps) {
  const settings = usePerformance((s) => s.settings);
  const scrolling = settings.mode === 'scroll';
  return (
    <div className="perf-scrim" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="perf-panel" role="dialog" aria-label="Performance options">
        <div className="perf-panel-head">
          <div>
            <p className="perf-panel-title">{title}</p>
            <p className="perf-panel-sub">
              {[partName, where].filter(Boolean).join(' · ')}
              {setlistLine && <span className="perf-panel-set">{setlistLine}</span>}
            </p>
          </div>
          <button type="button" className="btn btn-primary" onClick={stopPerformance}>
            Exit
          </button>
        </div>

        {hasSetlist && (
          <div className="row perf-row">
            <button type="button" className="btn" onClick={() => onStep(-1)}>
              Previous score
            </button>
            <button type="button" className="btn" onClick={() => onStep(1)}>
              Next score
            </button>
          </div>
        )}

        <div className="perf-row">
          <span className="perf-label">Show</span>
          <div className="seg" role="group" aria-label="Show">
            <button type="button" className={`seg-btn${!scrolling ? ' is-on' : ''}`} aria-pressed={!scrolling} onClick={() => setPerformSettings({ mode: 'pages' })}>
              Pages
            </button>
            <button type="button" className={`seg-btn${scrolling ? ' is-on' : ''}`} aria-pressed={scrolling} onClick={() => setPerformSettings({ mode: 'scroll' })}>
              Scroll
            </button>
          </div>
        </div>

        {!scrolling && (
          <>
            {canTwo && (
              <div className="perf-row">
                <span className="perf-label">Pages at once</span>
                <div className="seg" role="group" aria-label="Pages at once">
                  {(['auto', 'one', 'two'] as const).map((m) => (
                    <button key={m} type="button" className={`seg-btn${settings.layout === m ? ' is-on' : ''}`} aria-pressed={settings.layout === m} onClick={() => setPerformSettings({ layout: m })}>
                      {m === 'auto' ? 'Auto' : m === 'one' ? 'One' : 'Two'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <label className="perf-row perf-check">
              <input type="checkbox" checked={settings.halfTurns} onChange={(e) => setPerformSettings({ halfTurns: e.target.checked })} />
              <span>
                Half-page turns
                {settings.halfTurns && perView === 2 && <span className="perf-note"> (with one page at a time)</span>}
              </span>
            </label>
          </>
        )}

        {scrolling && (
          <div className="perf-row">
            <span className="perf-label">Auto-scroll</span>
            <button type="button" className="btn" onClick={onToggleAuto}>
              {autoRunning ? 'Pause' : 'Start'}
            </button>
            <button type="button" className="tool tool-light" aria-label="Slower" onClick={() => setPerformSettings({ scrollSpeed: settings.scrollSpeed - 0.05 })}>
              <Icon name="minus" size={18} />
            </button>
            <span className="perf-speed" aria-live="polite">
              {Math.round(settings.scrollSpeed * 100)}%
            </span>
            <button type="button" className="tool tool-light" aria-label="Faster" onClick={() => setPerformSettings({ scrollSpeed: settings.scrollSpeed + 0.05 })}>
              <Icon name="plus" size={18} />
            </button>
          </div>
        )}

        <div className="perf-row">
          <button type="button" className="btn" onClick={togglePlayback}>
            <Icon name={playing ? 'stop' : 'play'} size={18} /> {playing ? 'Stop' : 'Play'}
          </button>
          <label className="perf-check">
            <input type="checkbox" checked={settings.follow} onChange={(e) => setPerformSettings({ follow: e.target.checked })} />
            <span>Follow playback</span>
          </label>
        </div>

        <p className="perf-note">
          Tap the right or left of the screen, swipe, or use the arrow keys, Space or a page-turner pedal to turn. Press and hold for this panel. Esc leaves.
        </p>
      </div>
    </div>
  );
}
