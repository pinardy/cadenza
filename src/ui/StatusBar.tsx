/**
 * Desktop layout: a slim status bar along the foot of the window. What is selected (or where
 * playback is), the view, concert pitch, the page in view, the zoom and whether the score's file has
 * unsaved changes. Most items act: the selection opens Go to bar, the view opens a menu (page or
 * continuous view, the full score or a part, zoom to fit), the pitch item switches concert pitch, the
 * page opens a small Go to page box, and the zoom has − and + buttons, a slider and its percentage,
 * which goes back to 100%.
 */
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import type { PlayPosition } from '../audio/player';
import { repeatWords } from '../model/barRepeats';
import { pitchLabel } from '../model/pitch';
import { rangeLabel, type Range } from '../model/range';
import { barNumber, isGroupEnd, locate } from '../model/score';
import { realParts } from '../model/staves';
import { findOwner, ITEM_LABELS, parseItemKey } from '../model/offsets';
import type { Score, Selection, VoiceNo } from '../model/types';
import { nextVoice } from '../model/voices';
import { displayShift } from '../model/written';
import { openGoToBar, resetZoom, stopReinput, setPageSettings, setView, setVoice, setZoom, toggleConcertPitch, zoomIn, zoomOut } from '../state/commands';
import { useFileStatus, type FileStatus } from '../state/fileStatus';
import { useMenuHint } from '../state/menuHint';
import { store, useEditor } from '../state/store';
import { placeLabel, staffName, valueWords } from './describe';
import { useMenuKeys } from './menuKeys';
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
  /** Re-input pitches is on. */
  reinput?: boolean;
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
    : (repeatWords(score, score.parts[loc.partIdx], loc.measureIdx) ??
      (ev.measureRest
        ? 'Whole-bar rest'
        : ev.pitches.length
          ? `${ev.pitches.map(pitchLabel).join(' ')} ${valueWords(ev.base, ev.dots)} note`
          : `${valueWords(ev.base, ev.dots)} rest`.replace(/^./, (c) => c.toUpperCase())));
  // The voice has its own chip beside this text (see StatusBar).
  return `${placeLabel(score, loc.measureIdx, loc.tick, ev.measureRest)} · ${what} · ${staffName(score.parts, loc.partIdx)}`;
}

/** The voice the selected note or rest is in (null with no single note or rest selected), for the voice chip. */
export function selectedVoice({ score, selection, range, item }: Pick<StatusState, 'score' | 'selection' | 'range' | 'item'>): VoiceNo | null {
  if (item || range) return null;
  return locate(score, selection)?.voice ?? null;
}

/** Every item's text, for the bar and for tests. `page` is null outside page view (or before the pages are drawn). */
export function statusText(s: StatusState, page: PagePosition | null = null, file: FileStatus | null = null) {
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
    page: page && page.of > 0 ? `Page ${page.at} of ${page.about ? 'about ' : ''}${page.of}` : null,
    zoom: `${Math.round(s.zoom * 100)}%`,
    file: file ? (file.edited ? 'Unsaved changes' : 'Saved') : null,
    // Re-input pitches: the mode is on (the chip leaves it).
    mode: s.reinput ? 'Re-input pitches' : null,
  };
}

/** `about`: a long score is still being drawn, so the count of pages is a guess for now. */
interface PagePosition {
  at: number;
  of: number;
  about?: boolean;
}

/** Page view: which page is in view, from the pages drawn on the desk (svg.page), as the score scrolls or is drawn again. */
function usePagePosition(on: boolean): PagePosition | null {
  const [pos, setPos] = useState<PagePosition | null>(null);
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
      // Pages follow one another down the desk: halve the search (a long score has hundreds).
      let lo = 0;
      let hi = pages.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (pages[mid].getBoundingClientRect().top <= line) lo = mid;
        else hi = mid - 1;
      }
      const at = lo + 1;
      const of = pages.length;
      const about = !!desk.querySelector('[data-drawing]');
      setPos((p) => (p?.at === at && p.of === of && !!p.about === about ? p : { at, of, about }));
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    // Scrolling the desk (scroll does not bubble: listen in the capture phase) and pages drawn again.
    stage.addEventListener('scroll', later, { capture: true, passive: true });
    window.addEventListener('resize', later);
    const observer = new MutationObserver(later);
    observer.observe(stage, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-drawing'] });
    return () => {
      stage.removeEventListener('scroll', later, { capture: true });
      window.removeEventListener('resize', later);
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [on]);
  return pos;
}

/** The zoom's range, in percent (as setZoom keeps it). */
const ZOOM_MIN = 50;
const ZOOM_MAX = 200;
const ZOOM_STEP = 5;

const pagesOnDesk = (): Element[] => [...document.querySelectorAll('.stage .desk svg.page')];

/** Page view: scroll page `n` (from 1) to the top of the desk. False when there is no such page. */
export function goToPage(n: number): boolean {
  const page = pagesOnDesk()[n - 1];
  if (!page) return false;
  page.scrollIntoView({ block: 'start' });
  return true;
}

/** The zoom at which a page `page` wide and high, drawn at `zoom`, fills a desk of `desk` (less a margin): the 5% step at or under it. */
export function fitZoom(kind: 'width' | 'page', zoom: number, page: { width: number; height: number }, desk: { width: number; height: number }): number {
  const MARGIN = 24;
  const across = (desk.width - MARGIN) / page.width;
  const ratio = kind === 'width' ? across : Math.min(across, (desk.height - MARGIN) / page.height);
  return Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.floor(zoom * ratio * 20 + 1e-6) * ZOOM_STEP)) / 100;
}

/** Page view: zoom so a page's width, or a whole page, fits the desk. */
function zoomToFit(kind: 'width' | 'page'): void {
  const page = pagesOnDesk()[0]?.getBoundingClientRect();
  const desk = document.querySelector('.stage .desk');
  if (!page?.width || !desk) return;
  setZoom(fitZoom(kind, store.get().zoom, page, { width: desk.clientWidth, height: desk.clientHeight }));
}

/** Close a status bar popup at a press outside its slot. */
function useCloseOutside(slot: RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (!slot.current?.contains(e.target as Node)) close();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [slot, open, close]);
}

/** The view item: a menu button for page or continuous view, the full score or one part, and zoom to fit. */
function ViewMenu({ label }: { label: string }) {
  const parts = realParts(useEditor((s) => s.score.parts));
  const view = useEditor((s) => s.view);
  const pageView = useEditor((s) => s.page.pageView);
  const [open, setOpen] = useState(false);
  const keys = useMenuKeys(open, setOpen);
  const slot = useRef<HTMLDivElement>(null);
  useCloseOutside(slot, open, () => setOpen(false));
  // One entry per instrument: a piano's two staves count once (as the toolbar's Show list).
  const instruments = parts.filter((_, i) => !isGroupEnd(parts, i));

  const item = (key: string, text: string, run: () => void, checked?: boolean): ReactNode => (
    <button
      key={key}
      type="button"
      role={checked === undefined ? 'menuitem' : 'menuitemradio'}
      aria-checked={checked}
      tabIndex={-1}
      className="menubar-item is-plain"
      onClick={() => {
        run();
        setOpen(false);
        keys.button.current?.focus();
      }}
    >
      <span className="menubar-check" aria-hidden="true">
        {checked ? '●' : ''}
      </span>
      <span className="menubar-label">{text}</span>
    </button>
  );
  const sep = (key: string) => <div key={key} role="separator" className="menubar-sep" />;

  return (
    <div className="status-slot" ref={slot}>
      <button
        ref={keys.button}
        type="button"
        className={`status-item status-menu-button${open ? ' is-open' : ''}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`View: ${label}, ${pageView ? 'page view' : 'continuous view'}`}
        title="Change the view"
        onClick={() => setOpen(!open)}
        onKeyDown={keys.onButtonKeyDown}
      >
        {/* The part shown is named by the toolbar's Show list: here, how the score is laid out. */}
        {pageView ? 'Page view' : 'Continuous view'}
      </button>
      {open && (
        <div className="menubar-menu status-popup" role="menu" aria-label="View" ref={keys.menu} onKeyDown={keys.onMenuKeyDown}>
          {item('page', 'Page view', () => setPageSettings({ pageView: true }), pageView)}
          {item('continuous', 'Continuous view', () => setPageSettings({ pageView: false }), !pageView)}
          {instruments.length > 1 && [
            sep('sep-parts'),
            item('all', 'Full score', () => setView('all'), view === 'all'),
            ...instruments.map((p) => item(p.id, `${p.name} part`, () => setView(p.id), view === p.id)),
          ]}
          {pageView && [sep('sep-fit'), item('fit-width', 'Zoom to fit the width', () => zoomToFit('width')), item('fit-page', 'Zoom to fit the page', () => zoomToFit('page'))]}
        </div>
      )}
    </div>
  );
}

/** The page item: a button that opens a small box with a page number field; Enter goes to that page. */
function PageJump({ label, page }: { label: string; page: { at: number; of: number } }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const slot = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const id = useId();
  useCloseOutside(slot, open, () => setOpen(false));
  // As the box opens: the number is selected, so typing replaces it.
  useEffect(() => {
    if (open) field.current?.select();
  }, [open]);

  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  function submit(e: FormEvent) {
    e.preventDefault();
    const n = Math.round(Number(text));
    // A number past either end goes to the first or last page.
    if (text.trim() && Number.isFinite(n)) goToPage(Math.max(1, Math.min(page.of, n)));
    close();
  }

  return (
    <div className="status-slot" ref={slot}>
      <button
        ref={button}
        type="button"
        className={`status-item${open ? ' is-open' : ''}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Go to a page"
        onClick={() => {
          setText(String(page.at));
          setOpen(!open);
        }}
      >
        {label}
      </button>
      {open && (
        <form
          className="status-popup status-page-form"
          role="dialog"
          aria-label="Go to page"
          onSubmit={submit}
          noValidate
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            close();
          }}
        >
          <label htmlFor={id}>Go to page</label>
          <input
            id={id}
            className="field"
            type="number"
            inputMode="numeric"
            min={1}
            max={page.of}
            step={1}
            value={text}
            autoComplete="off"
            enterKeyHint="go"
            ref={field}
            onChange={(e) => setText(e.target.value)}
          />
          <span aria-hidden="true">of {page.of}</span>
          <button type="submit" className="btn btn-primary">
            Go
          </button>
        </form>
      )}
    </div>
  );
}

/** Zoom: − and + (the steps of Ctrl + − and Ctrl + =), a slider, and the percentage, which goes back to 100%. */
function ZoomControl({ zoom, label }: { zoom: number; label: string }) {
  const pct = Math.round(zoom * 100);
  return (
    <div className="status-zoom" role="group" aria-label="Zoom">
      <button type="button" className="status-item status-zoom-step" aria-label="Zoom out" title="Zoom out (Ctrl + −)" disabled={pct <= ZOOM_MIN} onClick={zoomOut}>
        −
      </button>
      <input
        type="range"
        className="status-zoom-slider"
        aria-label="Zoom"
        aria-valuetext={label}
        title={`Zoom: ${label}`}
        min={ZOOM_MIN}
        max={ZOOM_MAX}
        step={ZOOM_STEP}
        value={pct}
        onChange={(e) => setZoom(Number(e.target.value) / 100)}
      />
      <button type="button" className="status-item status-zoom-step" aria-label="Zoom in" title="Zoom in (Ctrl + =)" disabled={pct >= ZOOM_MAX} onClick={zoomIn}>
        +
      </button>
      <button type="button" className="status-item status-zoom-value" title="Zoom: back to 100% (Ctrl + 0)" aria-label={`${label} zoom: back to 100%`} onClick={resetZoom}>
        {label}
      </button>
    </div>
  );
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
  const reinput = useEditor((s) => !!s.reinput);
  const pageView = useEditor((s) => s.page.pageView);
  const page = usePagePosition(pageView);
  const file = useFileStatus();
  const menuHint = useMenuHint();
  const t = statusText({ score, selection, range, item, view, concertPitch, zoom, playing, playhead, reinput }, page, file);
  const voice = playing ? null : selectedVoice({ score, selection, range, item });

  return (
    // Not a live region: ScoreAnnouncer already speaks the selection; this is for the eye.
    <footer className="status-bar" aria-label="Status">
      <button type="button" className="status-item status-selection" title="Go to bar (Ctrl + Alt + G)" onClick={openGoToBar}>
        {t.playing ?? t.selection}
      </button>
      {menuHint && <span className="status-item status-hint">{menuHint}</span>}
      {voice && (
        <button type="button" className={`status-item status-voice in-voice${voice}`} title={`Writing in voice ${voice}. Click for voice ${nextVoice(voice)} (Alt + 1 to 4)`} onClick={() => setVoice(nextVoice(voice))}>
          Voice {voice}
        </button>
      )}
      {t.mode && (
        <button type="button" className="status-item is-on" title="Re-input pitches is on: type or play the new pitches. Click (or Esc) to stop" onClick={stopReinput}>
          {t.mode}
        </button>
      )}
      <span className="status-gap" />
      <ViewMenu label={t.view} />
      {t.pitch && (
        <button type="button" className={`status-item${concertPitch ? ' is-on' : ''}`} title={concertPitch ? 'Showing concert pitch. Click for the transposed score' : 'Showing the transposed score. Click for concert pitch'} onClick={toggleConcertPitch}>
          {t.pitch}
        </button>
      )}
      {t.page && page && <PageJump label={t.page} page={page} />}
      <ZoomControl zoom={zoom} label={t.zoom} />
      {t.file && (
        <span className={`status-item${file?.edited ? ' is-edited' : ''}`} title={file?.name}>
          {t.file}
        </span>
      )}
    </footer>
  );
}
