/**
 * The timeline: a strip of the score's bars, each as wide as it lasts, with rehearsal marks, key,
 * time and tempo changes, repeats, endings, jumps and comments, the cursor and the playback line.
 * Click a bar to go to it, drag across bars to select them (on touch: press and hold, then drag).
 * Below the top bar on wider screens; a sheet on phones.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { locate } from '../model/score';
import { barAtOffset, timelineBars, timelineOffsets } from '../model/timeline';
import { changedBarKeys } from '../model/versions';
import { goToBar, selectBars } from '../state/commands';
import { currentDiff, setReview, useReview } from '../state/review';
import { useEditor } from '../state/store';
import { Icon } from './icons';
import { Modal } from './Modal';

/** Pixels per quarter note: enough to fill the strip when the score is short, never less than this. */
const MIN_PER_QUARTER = 9;
const MAX_PER_QUARTER = 36;

function useNarrow(): boolean {
  const query = '(max-width: 699px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches);
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
}

function Strip({ onPick }: { onPick?: () => void }) {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const range = useEditor((s) => s.range);
  const playhead = useEditor((s) => s.playhead);
  const compare = useReview((s) => s.compare);
  const bars = useMemo(() => timelineBars(score), [score]);
  const scroller = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const measure = () => setRoom(el.clientWidth);
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const quarters = useMemo(() => bars.reduce((n, b) => n + b.ticks / 10080, 0), [bars]);
  const perQuarter = Math.max(MIN_PER_QUARTER, Math.min(MAX_PER_QUARTER, (room - 24) / Math.max(1, quarters)));
  const { starts, widths, total } = useMemo(() => timelineOffsets(bars, perQuarter), [bars, perQuarter]);
  const changed = useMemo(() => {
    void score;
    const diff = compare ? currentDiff() : null;
    const keys = diff ? changedBarKeys(diff) : null;
    const out = new Set<number>();
    if (keys) for (const k of keys) out.add(Number(k.slice(k.lastIndexOf(':') + 1)));
    return out;
  }, [compare, score]);
  const cursorBar = locate(score, selection)?.measureIdx ?? null;
  const drag = useRef<{ id: number; from: number; moved: boolean; mouse: boolean; holding: boolean; timer: number | null } | null>(null);

  const barAt = (clientX: number) => {
    const el = scroller.current!;
    const rect = el.getBoundingClientRect();
    return barAtOffset(starts, clientX - rect.left + el.scrollLeft - 8);
  };

  // Keep the cursor's bar, or the bar playing, in view.
  const follow = playhead?.measureIdx ?? cursorBar;
  useEffect(() => {
    const el = scroller.current;
    if (!el || follow === null || follow >= starts.length) return;
    const x = starts[follow] + 8;
    if (x < el.scrollLeft + 24 || x + widths[follow] > el.scrollLeft + el.clientWidth - 24) el.scrollTo({ left: Math.max(0, x - el.clientWidth / 3), behavior: 'smooth' });
  }, [follow, starts, widths]);

  // Touch: once a press is held, moving selects bars instead of scrolling the strip.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onMove = (e: TouchEvent) => {
      if (drag.current?.holding && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchmove', onMove, { passive: false });
    return () => el.removeEventListener('touchmove', onMove);
  }, []);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button > 0) return;
    const from = barAt(e.clientX);
    const mouse = e.pointerType === 'mouse';
    const d = { id: e.pointerId, from, moved: false, mouse, holding: mouse, timer: null as number | null };
    if (mouse) e.currentTarget.setPointerCapture?.(e.pointerId);
    else
      d.timer = window.setTimeout(() => {
        d.holding = true;
        d.moved = true;
        selectBars(from, from);
        navigator.vibrate?.(12);
      }, 450);
    drag.current = d;
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !d.holding) return;
    const to = barAt(e.clientX);
    if (to !== d.from || d.moved) {
      d.moved = true;
      selectBars(d.from, to);
    }
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.id !== e.pointerId) return;
    if (d.timer) window.clearTimeout(d.timer);
    if (!d.moved) {
      goToBar(barAt(e.clientX));
      onPick?.();
    }
  };
  const cancel = () => {
    if (drag.current?.timer) window.clearTimeout(drag.current.timer);
    drag.current = null;
  };

  const playX = playhead && playhead.measureIdx < starts.length ? starts[playhead.measureIdx] + (widths[playhead.measureIdx] * playhead.tick) / Math.max(1, bars[playhead.measureIdx].ticks) : null;
  const numberEvery = bars.length > 80 ? 10 : 5;

  return (
    <div
      ref={scroller}
      className="tl-scroll"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={cancel}
      role="group"
      aria-label={`Timeline: ${bars.length} bars. Click a bar to go to it, drag to select bars.`}
    >
      <div className="tl-track" style={{ width: total + 16 }}>
        {bars.map((b, i) => {
          const inRange = !!range && i >= range.fromBar && i <= range.toBar;
          const marks: string[] = [];
          if (b.key) marks.push(b.key);
          if (b.time) marks.push(b.time);
          marks.push(...b.tempo, ...b.markers);
          return (
            <div
              key={i}
              className={`tl-bar${i === cursorBar ? ' is-cursor' : ''}${inRange ? ' is-range' : ''}${changed.has(i) ? ' is-changed' : ''}${b.repeatStart ? ' rep-start' : ''}${b.repeatEnd ? ' rep-end' : ''}`}
              style={{ left: starts[i] + 8, width: widths[i] }}
              title={[`Bar ${b.number}`, b.rehearsal && `Rehearsal mark ${b.rehearsal}`, ...marks, b.ending && `Ending ${b.ending}`, b.comments && `${b.comments} comment${b.comments === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}
            >
              {b.rehearsal && <span className="tl-rehearsal">{b.rehearsal}</span>}
              {marks.length > 0 && <span className="tl-mark">{marks.join(' · ')}</span>}
              {b.ending && <span className="tl-ending">{b.ending}</span>}
              {b.comments > 0 && <span className={`tl-comment${b.openComments ? '' : ' is-resolved'}`} aria-hidden="true" />}
              <span className="tl-cell" />
              {(i === 0 || b.number % numberEvery === 0) && <span className="tl-num">{b.number}</span>}
            </div>
          );
        })}
        {playX !== null && <div className="tl-play" style={{ left: playX + 8 }} />}
      </div>
    </div>
  );
}

/** Below the top bar (wider screens), or a sheet (phones). Shown while the timeline is on. */
export function Timeline() {
  const on = useReview((s) => s.timeline);
  const narrow = useNarrow();
  if (!on) return null;
  const close = () => setReview({ timeline: false });
  if (narrow) {
    return (
      <Modal title="Timeline" onClose={close} kind="sheet">
        <p className="setup-note">Tap a bar to go to it. Press and hold, then drag, to select bars.</p>
        <div className="tl tl-in-sheet">
          <Strip onPick={close} />
        </div>
      </Modal>
    );
  }
  return (
    <section className="tl" aria-label="Timeline">
      <Strip />
      <button type="button" className="tool tl-close" aria-label="Hide the timeline" title="Hide the timeline (Ctrl Alt M)" onClick={close}>
        <Icon name="up" size={18} />
      </button>
    </section>
  );
}
