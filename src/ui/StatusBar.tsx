/**
 * Desktop layout: a slim status bar along the foot of the window. What is selected (or where
 * playback is), the view, concert pitch, the page in view, the zoom and whether the score's file has
 * unsaved changes. Some items are buttons: the selection opens Go to bar, the pitch item switches
 * concert pitch, the zoom goes back to 100%.
 */
import { useEffect, useState } from 'react';
import type { PlayPosition } from '../audio/player';
import { pitchLabel } from '../model/pitch';
import { rangeLabel, type Range } from '../model/range';
import { barNumber, locate } from '../model/score';
import { findOwner, ITEM_LABELS, parseItemKey } from '../model/offsets';
import type { Score, Selection } from '../model/types';
import { displayShift } from '../model/written';
import { openGoToBar, resetZoom, toggleConcertPitch } from '../state/commands';
import { useFileStatus, type FileStatus } from '../state/fileStatus';
import { useEditor } from '../state/store';
import { placeLabel, staffName, valueWords } from './describe';
import { useShownScore } from './useShown';

export interface StatusState {
  /** The score as shown (written or concert pitch). */
  score: Score;
  selection: Selection | null;
  range: Range | null;
  item: string | null;
  view: string;
  concertPitch: boolean;
  zoom: number;
  playing: boolean;
  playhead: PlayPosition | null;
}

/** "Bar 5, beat 2 · F♯5 quarter note · Soprano", "Bars 3–6, 2 staves selected", "No selection". */
export function selectionStatus({ score, selection, range, item }: Pick<StatusState, 'score' | 'selection' | 'range' | 'item'>): string {
  if (item) {
    const it = parseItemKey(item);
    const owner = it && findOwner(score, it.owner);
    if (it && owner) return `${ITEM_LABELS[it.group]} · Bar ${barNumber(score, owner.measureIdx)}`;
  }
  if (range) {
    const bars = rangeLabel(range, score);
    if (range.partIds.length > 1) return `${bars}, ${range.partIds.length} staves selected`;
    const idx = score.parts.findIndex((p) => p.id === range.partIds[0]);
    return idx >= 0 ? `${bars} selected · ${staffName(score.parts, idx)}` : `${bars} selected`;
  }
  const loc = locate(score, selection);
  if (!loc) return 'No selection';
  const ev = loc.event;
  const grace = selection?.grace ? ev.graces?.find((g) => g.id === selection.grace) : undefined;
  const what = grace
    ? `Grace note ${grace.pitches.map(pitchLabel).join(' ')}`
    : ev.measureRest
      ? 'Whole-bar rest'
      : ev.pitches.length
        ? `${ev.pitches.map(pitchLabel).join(' ')} ${valueWords(ev.base, ev.dots)} note`
        : `${valueWords(ev.base, ev.dots)} rest`.replace(/^./, (c) => c.toUpperCase());
  const voice = loc.voice !== 1 ? ` · Voice ${loc.voice}` : '';
  return `${placeLabel(score, loc.measureIdx, loc.tick, ev.measureRest)} · ${what} · ${staffName(score.parts, loc.partIdx)}${voice}`;
}

/** Every item's text, for the bar and for tests. `page` is null outside page view (or before the pages are drawn). */
export function statusText(s: StatusState, page: { at: number; of: number } | null = null, file: FileStatus | null = null) {
  return {
    selection: selectionStatus(s),
    playing: s.playing && s.playhead ? `Playing · ${placeLabel(s.score, s.playhead.measureIdx, s.playhead.tick)}` : null,
    view: s.view === 'all' ? 'Full score' : (s.score.parts.find((p) => p.id === s.view)?.name ?? 'Part'),
    // Only for scores with a part that reads other notes than it sounds (as the toolbar's switch).
    pitch: s.score.parts.some((p) => displayShift(p.instrument, true) === null && displayShift(p.instrument, false) !== null)
      ? s.concertPitch
        ? 'Concert pitch'
        : 'Transposed score'
      : null,
    page: page && page.of > 0 ? `Page ${page.at} of ${page.of}` : null,
    zoom: `${Math.round(s.zoom * 100)}%`,
    file: file ? (file.edited ? 'Unsaved changes' : 'Saved') : null,
  };
}

/** Page view: which page is in view, from the pages drawn on the desk (svg.page), as the score scrolls or is drawn again. */
function usePagePosition(on: boolean): { at: number; of: number } | null {
  const [pos, setPos] = useState<{ at: number; of: number } | null>(null);
  useEffect(() => {
    if (!on) {
      setPos(null);
      return;
    }
    const stage = document.querySelector('.stage');
    if (!stage) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const desk = stage.querySelector('.desk');
      const pages = desk ? [...desk.querySelectorAll('svg.page')] : [];
      if (!desk || !pages.length) {
        setPos((p) => (p ? null : p));
        return;
      }
      // The page in view: the last one whose top is above a point 40% down the desk.
      const box = desk.getBoundingClientRect();
      const line = box.top + box.height * 0.4;
      let at = 1;
      pages.forEach((page, i) => {
        if (page.getBoundingClientRect().top <= line) at = i + 1;
      });
      const of = pages.length;
      setPos((p) => (p?.at === at && p.of === of ? p : { at, of }));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    // Scrolling the desk (scroll does not bubble: listen in the capture phase) and pages drawn again.
    stage.addEventListener('scroll', later, { capture: true, passive: true });
    window.addEventListener('resize', later);
    const observer = new MutationObserver(later);
    observer.observe(stage, { childList: true, subtree: true });
    return () => {
      stage.removeEventListener('scroll', later, { capture: true });
      window.removeEventListener('resize', later);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [on]);
  return pos;
}

export function StatusBar() {
  const score = useShownScore();
  const selection = useEditor((s) => s.selection);
  const range = useEditor((s) => s.range);
  const item = useEditor((s) => s.item);
  const view = useEditor((s) => s.view);
  const concertPitch = useEditor((s) => s.concertPitch);
  const zoom = useEditor((s) => s.zoom);
  const playing = useEditor((s) => s.playing);
  const playhead = useEditor((s) => s.playhead);
  const pageView = useEditor((s) => s.page.pageView);
  const page = usePagePosition(pageView);
  const file = useFileStatus();
  const t = statusText({ score, selection, range, item, view, concertPitch, zoom, playing, playhead }, page, file);

  return (
    // Not a live region: ScoreAnnouncer already speaks the selection; this is for the eye.
    <footer className="status-bar" aria-label="Status">
      <button type="button" className="status-item status-selection" title="Go to bar (Ctrl + Alt + G)" onClick={openGoToBar}>
        {t.playing ?? t.selection}
      </button>
      <span className="status-gap" />
      <span className="status-item">{t.view}</span>
      {t.pitch && (
        <button type="button" className={`status-item${concertPitch ? ' is-on' : ''}`} title={concertPitch ? 'Showing concert pitch. Click for the transposed score' : 'Showing the transposed score. Click for concert pitch'} onClick={toggleConcertPitch}>
          {t.pitch}
        </button>
      )}
      {t.page && <span className="status-item">{t.page}</span>}
      <button type="button" className="status-item" title="Zoom: back to 100% (Ctrl + 0)" aria-label={`${t.zoom} zoom: back to 100%`} onClick={resetZoom}>
        {t.zoom}
      </button>
      {t.file && (
        <span className={`status-item${file?.edited ? ' is-edited' : ''}`} title={file?.name}>
          {t.file}
        </span>
      )}
    </footer>
  );
}
