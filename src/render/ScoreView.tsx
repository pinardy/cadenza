import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { CLEF_BOTTOM_LINE } from '../model/pitch';
import { openExample, select, setMeta, tapScore, visiblePartIds, type ScoreTap } from '../state/commands';
import { currentPrintKind, instrumentPartIds, printFinished } from '../state/commands';
import { pageGeometry, PAGE_SIZES, type PageSettings, type StaffSizeId } from '../model/pages';
import { layoutForView } from '../state/commands';
import { LayoutHandles } from './LayoutHandles';
import { extendRangeTo, nudge, setZoom, startRange } from '../state/commands';
import { rangeContains, type Range } from '../model/range';
import { capacityAt, locate } from '../model/score';
import { hasExtraVoices } from '../model/voices';
import { store, useEditor } from '../state/store';
import { touch } from '../ui/guide';
import { Icon } from '../ui/icons';
import { startTour } from '../state/tour';
// Theory tools: the part-writing check's marks on the score (and typing text under a note), loaded when shown.
import { CheckMarks, PlayAlongMarks, TextEntryInScore } from '../ui/lazyParts';
import { FreeTextEntryInScore, FreeTextLayer } from '../ui/FreeTextEntry';
import { engravePrint, setPageZoom, startEngrave, type DrawTarget, type EngraveJob, type EngraveOptions, type Layout } from './engrave';
import { drawInSlices, type SliceDriver } from './slices';
import { HOUSE_STYLES, houseFontsReady, houseOf, loadHouseFonts } from './house';
import { hasTitleDetails } from '../model/titlePage';
import { HeadDetail, PageDetailFields } from '../ui/TitleDetails';
import { FilmLayer } from './FilmLayer';
import { ReviewLayer } from '../ui/ReviewLayer';
// --- Drag items (feat/dragx): marks moved by hand ---
import { ItemLayer } from '../ui/ItemLayer';
// Pencil marks: freehand annotations over the score, drawn in pencil mode and printed.
import { PencilLayer, PencilPalette } from '../ui/PencilLayer';
import { drawPencilOnPages } from './pencil';
import { getPencil } from '../state/pencilMarks';
import { layoutKeyOf } from '../model/layouts';
import { scoreSurfaceProps } from '../ui/ScoreAnnouncer';
// The right-click menu (mouse users).
import { openContextMenu, openForSelection, pointerIsMouse, selectionKind, type ContextKind } from '../ui/contextMenuState';
import { selectFreeText, selectItem } from '../state/commands';

/** CSS pixels per millimetre: a page at 100% is shown at its real size. */
const PX_PER_MM = 96 / 25.4;

/** Page view: CSS pixels per layout unit. 100% is the real size, or the width of the screen when that is narrower. */
function pageScale(page: PageSettings, staff: StaffSizeId, width: number, zoom: number): number {
  const g = pageGeometry(page.pageSize, staff);
  return zoom * Math.min(PX_PER_MM * g.mm, Math.max(120, width - 12) / g.width);
}

export function ScoreView() {
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const view = useEditor((s) => s.view);
  const zoom = useEditor((s) => s.zoom);
  const showPiano = useEditor((s) => s.showPiano);
  const playhead = useEditor((s) => s.playhead);
  const pencil = useEditor((s) => s.pencil);
  const reinput = useEditor((s) => !!s.reinput);
  const range = useEditor((s) => s.range);
  const concertPitch = useEditor((s) => s.concertPitch);
  const page = useEditor((s) => s.page);
  const noteNames = useEditor((s) => s.noteNames);

  const sheetRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const playRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [layout, setLayout] = useState<Layout | null>(null);
  const printRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const layoutRef = useRef<Layout | null>(null);
  layoutRef.current = layout;
  /** A pinch that has just been committed: the scale shown until the new layout is drawn, and the scroll to restore. */
  const pinchDone = useRef<{ fx: number; fy: number; ratio: number } | null>(null);

  const visible = useMemo(() => visiblePartIds({ score, view }), [score, view]);
  // --- Page layout: a part shows its name and, if wanted, multi-bar rests.
  const partName = view === 'all' ? undefined : score.parts.find((p) => p.id === view)?.name;
  const multiRests = view !== 'all' && page.multiRests;
  // Layout: the score and each part have their own breaks, staff size and dragged gaps.
  const viewed = useMemo(() => layoutForView(score, view, page.staffSize), [score, view, page.staffSize]);
  const viewStaff = viewed.staff;
  // Layout quality: the Jazz house style's fonts load the first time a score asks for them; then draw again.
  const house = houseOf(score.engraving);
  const [fontsLoaded, setFontsLoaded] = useState(0);
  useEffect(() => {
    if (houseFontsReady(house)) return;
    let live = true;
    void loadHouseFonts(house).then(() => live && setFontsLoaded((n) => n + 1));
    return () => {
      live = false;
    };
  }, [house]);
  // Title page: long lines are broken by their width, so they are laid out again once the title font has loaded.
  const measured = !!page.pageView && hasTitleDetails(score);
  useEffect(() => {
    const font = `16px ${HOUSE_STYLES[house].fonts.title}`;
    if (!measured || !document.fonts || document.fonts.check(font)) return;
    let live = true;
    void document.fonts.load(font).then(
      () => live && setFontsLoaded((n) => n + 1),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [measured, house]);
  const pageOpts = useMemo(() => (page.pageView ? { size: page.pageSize, staff: viewStaff } : undefined), [page.pageView, page.pageSize, viewStaff]);
  const scale = pageOpts ? pageScale(page, viewStaff, width, zoom) : zoom;
  /** Page view does not engrave again for a new zoom or window width: the pages are only resized. */
  const engraveKey = pageOpts ? 'page' : `${width}|${zoom}`;
  const drawnRef = useRef<Layout | null>(null);
  // Performance: a big score is drawn in steps, the first view first and the rest while the browser is idle.
  const jobRef = useRef<EngraveJob | null>(null);
  const slicesRef = useRef<SliceDriver | null>(null);
  /** A far place (gone to, scrolled to, played) is being drawn to in slices: said on screen while it lasts. */
  const [reaching, setReaching] = useState(false);
  // Drawing later runs outside React (idle callbacks, scroll, taps): an error there is thrown again while rendering,
  // so an error boundary around the view still catches it.
  const [, setFailed] = useState(0);
  const fail = useCallback(
    (err: unknown) =>
      setFailed(() => {
        throw err;
      }),
    [],
  );
  /** Show what is drawn so far. */
  const show = useCallback((next: Layout) => {
    drawnRef.current = next;
    layoutRef.current = next;
    setLayout(next);
    // The slices show the layout when they arrive (or are done); until then they show nothing while hurrying.
    setReaching(false);
  }, []);
  /**
   * Draw on down to `target`: now when it is near, else in slices that follow one another (the layout
   * shows once it is reached). Nothing to do once it is drawn and shown.
   */
  const drawTo = useCallback(
    (target: DrawTarget) => {
      const job = jobRef.current;
      if (!job) return;
      try {
        if (!job.reached(target)) {
          drawnRef.current = job.drawTo({ ...target, limit: DRAW_NOW_MS });
          if (!job.reached(target) && slicesRef.current) {
            slicesRef.current.hurry(target);
            setReaching(true);
            return;
          }
        }
        // What the slices drew since the layout was last shown is looked at now: show it.
        const drawn = drawnRef.current;
        if (drawn && drawn !== layoutRef.current && !covers(layoutRef.current, target)) show(drawn);
      } catch (err) {
        job.cancel();
        fail(err);
      }
    },
    [show, fail],
  );
  /** The bar the selection or the playhead is in, which is drawn before anything else is shown. */
  const selectedBar = useMemo(() => locate(score, selection)?.measureIdx ?? -1, [score, selection]);
  const wantedBar = Math.max(selectedBar, playhead?.measureIdx ?? -1);

  useLayoutEffect(() => {
    const el = sheetRef.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Printing always uses the page layout, whatever the screen shows: the score or the part on screen, or every part in turn.
  useEffect(() => {
    const before = () => {
      const host = printRef.current;
      if (!host) return;
      const s = store.get();
      const p = s.page;
      const shown = s.view === 'all' ? undefined : s.score.parts.find((x) => x.id === s.view)?.name;
      // Layout: each part prints with its own layout and staff size, the score with the score's.
      const laid = (view: string) => {
        const { layout, staff } = layoutForView(s.score, view, p.staffSize);
        return { layout, page: { size: p.pageSize, staff } };
      };
      // Theory tools: note names print too (a teaching handout).
      const named = s.noteNames === 'off' ? undefined : s.noteNames;
      const jobs: Omit<EngraveOptions, 'width' | 'zoom'>[] =
        currentPrintKind() === 'parts'
          ? instrumentPartIds(s.score).map(({ name, ids }) => ({ visible: ids, ...laid(ids[0]), multiRests: p.multiRests, partName: name, concertPitch: s.concertPitch, noteNames: named }))
          : [{ visible: visiblePartIds(s), ...laid(s.view), multiRests: s.view !== 'all' && p.multiRests, partName: shown, concertPitch: s.concertPitch, noteNames: named }];
      // Pencil marks print with the view they were drawn in (unless printing them is turned off).
      const pencil = getPencil();
      const markViews = currentPrintKind() === 'parts' ? instrumentPartIds(s.score).map(({ ids }) => layoutKeyOf(s.score, ids[0])) : [layoutKeyOf(s.score, s.view)];
      engravePrint(host, s.score, jobs, pencil.print ? (pages, laid, i) => drawPencilOnPages(pages, laid, s.score, markViews[i], pencil.partsInScore) : undefined);
      let style = document.getElementById('cadenza-page-style');
      if (!style) {
        style = document.createElement('style');
        style.id = 'cadenza-page-style';
        document.head.appendChild(style);
      }
      style.textContent = `@page { size: ${PAGE_SIZES[p.pageSize].css}; margin: 0; }`;
    };
    const after = () => {
      printFinished();
      printRef.current?.replaceChildren();
    };
    window.addEventListener('beforeprint', before);
    window.addEventListener('afterprint', after);
    return () => {
      window.removeEventListener('beforeprint', before);
      window.removeEventListener('afterprint', after);
    };
  }, []);

  // Read when engraving, but not a reason to engrave again: a new zoom or width is (engraveKey, or the page view
  // effect below), and the selected bar is drawn to by the effect after that.
  const engraveWith = useRef({ width, scale, wantedBar });
  engraveWith.current = { width, scale, wantedBar };
  const sized = width >= 50;

  useLayoutEffect(() => {
    if (!hostRef.current || !sized) return;
    const { width, scale, wantedBar } = engraveWith.current;
    // Performance: only the systems an edit changed are drawn again.
    const opts: EngraveOptions = { width, zoom: scale, visible, page: pageOpts, multiRests, partName, concertPitch, layout: viewed.layout, noteNames: noteNames === 'off' ? undefined : noteNames, incremental: true, voiceClasses: true };
    // Performance: draw what shows (and a little more) and the selected bar now, the rest in slices (see drawInSlices).
    const host = hostRef.current;
    const desk = host.closest('.desk')?.getBoundingClientRect();
    const below = (desk ? desk.bottom + desk.height / 4 : 1.25 * window.innerHeight) - host.getBoundingClientRect().top;
    const job = startEngrave(host, score, opts, { y: Math.max(0, below / scale), bar: wantedBar >= 0 ? wantedBar : undefined, budget: 30 });
    jobRef.current = job;
    show(job.layout);
    restorePinch();
    if (job.done) return;
    // The rest in slices. What a slice draws is kept, and shown (which costs: the layers over the score follow) when it is needed.
    const slices = drawInSlices(job, {
      drawn: (next) => (drawnRef.current = next),
      show,
      fail: (err) => {
        setReaching(false);
        fail(err);
      },
    });
    slicesRef.current = slices;
    return () => {
      slices.stop();
      slicesRef.current = null;
      job.cancel();
    };
  }, [score, visible, pageOpts, multiRests, partName, engraveKey, sized, concertPitch, viewed, noteNames, fontsLoaded, show, fail]);

  // Page view: a new zoom or window width only resizes the pages.
  useLayoutEffect(() => {
    const drawn = drawnRef.current;
    if (!pageOpts || !hostRef.current || !drawn?.pages || drawn.zoom === scale) return;
    // A zoom from the keys, buttons or slider keeps the middle of the screen in place (a pinch or the
    // wheel has already set its own spot).
    const inner = innerRef.current;
    const desk = inner?.closest('.desk');
    if (!pinchDone.current && inner && desk) {
      const r = inner.getBoundingClientRect();
      const d = desk.getBoundingClientRect();
      pinchDone.current = { fx: d.left + d.width / 2 - r.left, fy: d.top + d.height / 2 - r.top, ratio: scale / drawn.zoom };
    }
    const next = setPageZoom(hostRef.current, drawn, scale);
    jobRef.current?.setZoom(scale);
    drawnRef.current = next;
    setLayout(next);
    restorePinch();
  }, [scale, pageOpts]);

  function restorePinch() {
    // --- Pinch zoom: the new layout replaces the scaled picture; keep the pinched spot in place.
    const done = pinchDone.current;
    const inner = innerRef.current;
    if (done && inner) {
      pinchDone.current = null;
      inner.style.transform = '';
      const desk = inner.closest('.desk');
      if (desk) {
        desk.scrollLeft = done.fx * done.ratio - (done.fx - desk.scrollLeft);
        desk.scrollTop = done.fy * done.ratio - (done.fy - desk.scrollTop);
      }
    }
  }

  // Performance: the selection or playhead moved into bars not drawn yet: draw down to them now.
  useLayoutEffect(() => {
    if (wantedBar >= 0) drawTo({ bar: wantedBar });
  }, [wantedBar, drawTo]);

  // Performance: scrolled past what is drawn: draw down to the bottom of the screen now.
  useEffect(() => {
    const host = hostRef.current;
    const desk = host?.closest('.desk');
    if (!host || !desk) return;
    let frame = 0;
    const onScroll = () => {
      if (frame || !jobRef.current || (jobRef.current.done && drawnRef.current === layoutRef.current)) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const bottom = desk.getBoundingClientRect().bottom - host.getBoundingClientRect().top;
        drawTo({ y: bottom / (layoutRef.current?.zoom ?? 1) });
      });
    };
    desk.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      desk.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
    };
  }, [drawTo]);

  /** A tap below what is drawn so far draws down to it first. */
  function drawDownTo(clientY: number) {
    const host = hostRef.current;
    if (host && jobRef.current) drawTo({ y: (clientY - host.getBoundingClientRect().top) / (layoutRef.current?.zoom ?? 1) + 40 });
  }

  const selectedBox = useMemo(
    () => layout?.events.find((e) => e.eventId === selection?.eventId && e.partId === selection?.partId && e.grace === selection?.grace) ?? null,
    [layout, selection],
  );

  // Colour the selected note itself, on top of the highlight behind it.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !selectedBox) return;
    const node = host.querySelector(`#${CSS.escape(`vf-${selectedBox.grace ?? selectedBox.eventId}`)}`);
    const classes = selectedBox.voice !== 1 ? ['is-selected', `in-voice${selectedBox.voice}`] : ['is-selected'];
    node?.classList.add(...classes);
    return () => node?.classList.remove(...classes);
  }, [layout, selectedBox]);

  // Bring the selection into view when it moves to another note, not when the same note is drawn again:
  // a pencil mark or a zoom lays the score out again, and must not pull the view back to the selection.
  const selectedKey = selectedBox ? `${selectedBox.partId}:${selectedBox.eventId}:${selectedBox.grace ?? ''}` : null;
  useEffect(() => {
    if (selectedKey) cursorRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selectedKey]);

  const playLine = useMemo(() => {
    if (!layout || !playhead) return null;
    let best: (typeof layout.events)[number] | null = null;
    for (const e of layout.events) {
      if (e.grace || e.measureIdx !== playhead.measureIdx || e.tick > playhead.tick) continue;
      if (!best || e.tick > best.tick) best = e;
    }
    if (!best) return null;
    const system = layout.systems[best.systemIdx];
    return { x: best.x + best.w / 2, top: system.top - 12, height: system.bottom - system.top + 24, systemIdx: best.systemIdx };
  }, [layout, playhead]);

  const playSystem = playLine?.systemIdx;
  useEffect(() => {
    if (playSystem !== undefined) playRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [playSystem]);

  /** What is under a point of the screen: a note or rest to select, 'none' away from every staff, or null. */
  function hitAt(clientX: number, clientY: number): ScoreTap | 'none' | null {
    drawDownTo(clientY);
    const layout = layoutRef.current;
    if (!layout || !hostRef.current) return null;
    const rect = hostRef.current.getBoundingClientRect();
    const x = (clientX - rect.left) / layout.zoom;
    const y = (clientY - rect.top) / layout.zoom;
    // Which staff, in which bar?
    let bar: (typeof layout.measures)[number] | null = null;
    let barDistance = Infinity;
    for (const m of layout.measures) {
      if (x < m.x || x > m.x + m.w) continue;
      const mid = (m.topLineY + m.bottomLineY) / 2;
      const d = Math.abs(y - mid);
      if (d < barDistance) {
        bar = m;
        barDistance = d;
      }
    }
    if (!bar || barDistance > 62) return 'none';
    const hit = bar;
    let target: (typeof layout.events)[number] | null = null;
    let distance = Infinity;
    for (const e of layout.events) {
      if (e.partId !== hit.partId || e.measureIdx !== hit.measureIdx) continue;
      // Where two voices stand at one moment, the height of the tap decides between them.
      const d = Math.abs(x - (e.x + e.w / 2)) + Math.max(0, e.y - y, y - (e.y + e.h)) * 0.5;
      if (d < distance) {
        target = e;
        distance = d;
      }
    }
    if (!target) return null;
    const steps = Math.round((hit.bottomLineY - y) / (hit.spacing / 2));
    // A clef change in the middle of the bar: notes from its moment on read in the new clef.
    let clef = hit.clef;
    for (const c of hit.clefChanges ?? []) if (target.tick >= c.tick) clef = c.clef;
    return {
      partId: hit.partId,
      measureIdx: hit.measureIdx,
      eventId: target.eventId,
      grace: target.grace,
      diatonic: CLEF_BOTTOM_LINE[clef] + steps,
      across: Math.max(0, Math.min(0.999, (x - hit.noteStartX) / Math.max(1, hit.noteEndX - hit.noteStartX))),
    };
  }

  function onClick(event: MouseEvent<HTMLDivElement>) {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    const hit = hitAt(event.clientX, event.clientY);
    if (hit === 'none') {
      select(null);
      return;
    }
    if (!hit) return;
    // Shift + click stretches a range; on touch, while a range shows, a tap stretches it too.
    if (event.shiftKey || (range && lastPointer.current !== 'mouse')) {
      extendRangeTo({ partId: hit.partId, eventId: hit.eventId });
      return;
    }
    tapScore(hit);
  }

  // --- The right-click menu: select what was clicked (keeping a passage clicked inside), then show its commands.
  function onContextMenu(e: MouseEvent<HTMLDivElement>) {
    const el = e.target as HTMLElement;
    // Text fields keep the browser's own menu.
    if (el.closest('input, textarea, select, [contenteditable="true"]')) return;
    // Touch: a long press starts a passage, with no menu.
    if (!pointerIsMouse()) {
      e.preventDefault();
      return;
    }
    // From the keyboard (the menu key): the menu for the selection. (Ctrl + click on a Mac is a right-click.)
    if (e.button !== 2 && !e.ctrlKey) {
      if (openForSelection()) e.preventDefault();
      return;
    }
    const kind = contextTarget(el, e.clientX, e.clientY);
    if (!kind) return;
    e.preventDefault();
    openContextMenu({ x: e.clientX, y: e.clientY, kind, keyboard: false });
  }

  /** Select what is under the pointer for the right-click menu, and say what it is (null: nothing there). */
  function contextTarget(el: HTMLElement, clientX: number, clientY: number): ContextKind | null {
    const s = store.get();
    const free = el.closest<HTMLElement>('[data-free-text]')?.dataset.freeText;
    if (free) {
      if (s.freeText !== free) selectFreeText(free);
      return 'text';
    }
    const item = el.closest<HTMLElement>('[data-item]')?.dataset.item;
    if (item) {
      if (s.item !== item) selectItem(item);
      return 'mark';
    }
    const hit = hitAt(clientX, clientY);
    const layout = layoutRef.current;
    if (!hit || hit === 'none' || !layout || !hostRef.current) return null;
    const box = layout.events.find((b) => b.eventId === hit.eventId && b.partId === hit.partId && b.grace === hit.grace);
    if (s.range && box && rangeContains(s.range, hit.partId, hit.measureIdx, box.tick, box.voice)) return 'range';
    const same = s.selection?.eventId === hit.eventId && s.selection.partId === hit.partId && s.selection.grace === hit.grace;
    if (!same || s.item || s.freeText || s.range) select({ partId: hit.partId, eventId: hit.eventId, grace: hit.grace });
    // Away from every note and rest (by the barline, in an empty stretch): the bar.
    const x = (clientX - hostRef.current.getBoundingClientRect().left) / layout.zoom;
    if (box && Math.max(box.x - x, x - (box.x + box.w)) > 14) return 'bar';
    return selectionKind(store.get());
  }

  // --- Range selection: a light band behind the staves, one per staff per system ----------------
  const bands = useMemo(() => (layout && range ? rangeBands(layout, range, (m) => capacityAt(score, m)) : []), [layout, range, score]);

  // Notes inside the range are coloured like the selected note.
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !layout || !range) return;
    const nodes: Element[] = [];
    for (const e of layout.events) {
      if (e.grace || !rangeContains(range, e.partId, e.measureIdx, e.tick, e.voice)) continue;
      const node = host.querySelector(`#${CSS.escape(`vf-${e.eventId}`)}`);
      if (node) nodes.push(node);
    }
    for (const n of nodes) n.classList.add('in-range');
    return () => nodes.forEach((n) => n.classList.remove('in-range'));
  }, [layout, range]);

  // --- Filters: the filtered notes and marks' notes are coloured as a selection -----------------
  const filteredIds = useEditor((s) => s.filtered?.ids);
  useEffect(() => {
    const host = hostRef.current;
    if (!host || !layout || !filteredIds) return;
    const nodes: Element[] = [];
    for (const id of filteredIds) {
      const node = host.querySelector(`#${CSS.escape(`vf-${id}`)}`);
      if (node) nodes.push(node);
    }
    for (const n of nodes) n.classList.add('in-filter');
    return () => nodes.forEach((n) => n.classList.remove('in-filter'));
  }, [layout, filteredIds]);

  // --- Touch gestures: long press starts a range, a selected note drags up and down, two fingers zoom.
  const lastPointer = useRef<string>('mouse');
  const suppressClick = useRef(false);
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    hit: ScoreTap | null;
    onSelected: boolean;
    dragging: boolean;
    steps: number;
    timer: number | null;
  } | null>(null);

  function endPress() {
    const p = press.current;
    if (p?.timer) window.clearTimeout(p.timer);
    if (p?.dragging) suppressClick.current = true;
    press.current = null;
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    lastPointer.current = e.pointerType;
    suppressClick.current = false;
    endPress();
    if (!e.isPrimary || e.button > 0) return;
    const found = hitAt(e.clientX, e.clientY);
    const hit = found && found !== 'none' ? found : null;
    const s = store.get();
    const box = hit && layoutRef.current?.events.find((b) => b.eventId === hit.eventId && b.partId === hit.partId && !b.grace);
    const onSelected = !!hit && !!box && !box.isRest && !hit.grace && !s.range && s.selection?.eventId === hit.eventId && !s.selection.grace;
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY, hit, onSelected, dragging: false, steps: 0, timer: null as number | null };
    if (hit && e.pointerType !== 'mouse') {
      p.timer = window.setTimeout(() => {
        if (press.current !== p || p.dragging) return;
        p.timer = null;
        suppressClick.current = true;
        startRange({ partId: hit.partId, eventId: hit.eventId });
        navigator.vibrate?.(12);
      }, 480);
    }
    press.current = p;
  }

  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const p = press.current;
    if (!p || e.pointerId !== p.id) return;
    const dx = e.clientX - p.x;
    const dy = e.clientY - p.y;
    if (!p.dragging) {
      if (Math.hypot(dx, dy) < 8) return;
      if (p.timer) window.clearTimeout(p.timer);
      p.timer = null;
      if (!p.onSelected || Math.abs(dy) < Math.abs(dx)) {
        press.current = null;
        return;
      }
      p.dragging = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    const m = layout?.measures.find((b) => b.partId === p.hit?.partId && b.measureIdx === p.hit?.measureIdx);
    const stepPx = ((m?.spacing ?? 10) / 2) * (layout?.zoom ?? 1);
    const steps = Math.round(-dy / stepPx);
    if (steps !== p.steps) {
      nudge(steps - p.steps);
      p.steps = steps;
    }
  }

  // Native listeners: a touchmove must be cancelled before the page scrolls, which React's passive listeners cannot do.
  useEffect(() => {
    const el = innerRef.current;
    if (!el) return;
    let pinch: { d0: number; zoom0: number; scale: number; cx: number; cy: number } | null = null;
    const dist = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    const onStart = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      endPress();
      const rect = el.getBoundingClientRect();
      const cx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
      const cy = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
      pinch = { d0: Math.max(10, dist(e.touches)), zoom0: store.get().zoom, scale: 1, cx, cy };
      el.style.transformOrigin = `${cx}px ${cy}px`;
    };
    const onMove = (e: TouchEvent) => {
      if (pinch && e.touches.length === 2) {
        e.preventDefault();
        pinch.scale = Math.max(0.5 / pinch.zoom0, Math.min(2 / pinch.zoom0, dist(e.touches) / pinch.d0));
        el.style.transform = `scale(${pinch.scale})`;
        return;
      }
      // Dragging the selected note: keep the page still.
      if (press.current?.onSelected && e.cancelable) e.preventDefault();
    };
    const onEnd = (e: TouchEvent) => {
      if (!pinch || e.touches.length >= 2) return;
      const { zoom0, scale, cx, cy } = pinch;
      pinch = null;
      suppressClick.current = true;
      const before = store.get().zoom;
      setZoom(zoom0 * scale);
      const after = store.get().zoom;
      if (after === before) el.style.transform = '';
      else pinchDone.current = { fx: cx, fy: cy, ratio: after / before };
    };
    // Ctrl + scroll wheel (and a trackpad pinch, which browsers send as Ctrl + wheel) zooms the
    // score, not the page: scaled at once like a pinch, drawn again once the wheel rests.
    const desk = el.closest('.desk') as HTMLElement | null;
    let wheel: { zoom0: number; scale: number; cx: number; cy: number; timer: number } | null = null;
    const commitWheel = () => {
      if (!wheel) return;
      const { zoom0, scale, cx, cy } = wheel;
      wheel = null;
      const before = store.get().zoom;
      setZoom(zoom0 * scale);
      const after = store.get().zoom;
      if (after === before) el.style.transform = '';
      else pinchDone.current = { fx: cx, fy: cy, ratio: after / before };
    };
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (!wheel) {
        const rect = el.getBoundingClientRect();
        wheel = { zoom0: store.get().zoom, scale: 1, cx: e.clientX - rect.left, cy: e.clientY - rect.top, timer: 0 };
        el.style.transformOrigin = `${wheel.cx}px ${wheel.cy}px`;
      }
      // Lines (Firefox) and pages to pixels; a mouse notch (about 100 px) is about 20%.
      const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
      wheel.scale = Math.max(0.5 / wheel.zoom0, Math.min(2 / wheel.zoom0, wheel.scale * Math.exp(-px * 0.002)));
      el.style.transform = `scale(${wheel.scale})`;
      window.clearTimeout(wheel.timer);
      wheel.timer = window.setTimeout(commitWheel, 200);
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    desk?.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
      desk?.removeEventListener('wheel', onWheel);
      if (wheel) window.clearTimeout(wheel.timer);
    };
  }, []);

  const isEmpty = useMemo(() => score.parts.every((p) => p.measures.every((m) => !hasExtraVoices(m) && m.events.every((e) => !e.pitches.length))), [score]);
  const z = layout?.zoom ?? zoom;

  // First run: two short sentences, what to do now and where to look for more. In page view it
  // goes above the page, which would otherwise push it a whole sheet down, out of sight.
  const hint = isEmpty ? (
          <p className="paper-hint">
            {touch ? (
              showPiano ? (
                <>Tap a piano key to write your first note. </>
              ) : (
                <>
                  Tap <span className="paper-hint-key"><Icon name="piano" size={20} /></span> below for piano keys, then tap a key to write your first note.{' '}
                </>
              )
            ) : (
              <>
                Press <kbd>A</kbd>–<kbd>G</kbd> to write your first note, <kbd>?</kbd> for help.{' '}
              </>
            )}
            Or{' '}
            <button type="button" className="link" onClick={openExample}>
              open the example score
            </button>
            {touch ? '.' : ' to see a finished page.'}{' '}
            <button type="button" className="link" onClick={() => startTour()}>
              Take the tour
            </button>
            .
          </p>
  ) : null;
  // The Piano key shows only a symbol: it is ringed while the hint points at it (keypad.css).
  const pointAtPiano = isEmpty && touch && !showPiano;
  useEffect(() => {
    if (!pointAtPiano) return;
    document.body.classList.add('is-first-note');
    return () => document.body.classList.remove('is-first-note');
  }, [pointAtPiano]);

  return (
    <div className="desk">
      {reaching && (
        <div className="drawing-note" role="status">
          <span>Drawing the score…</span>
        </div>
      )}
      <PencilPalette />
      <div className={`paper${pageOpts ? ' is-pages' : ''}`}>
        {pageOpts ? null : (
        <header className="paper-head">
          <HeadDetail field="dedication" />
          <input
            className="paper-title"
            value={score.title}
            placeholder="Untitled score"
            aria-label="Title"
            onChange={(e) => setMeta({ title: e.target.value })}
          />
          <HeadDetail field="subtitle" />
          <input
            className="paper-composer"
            value={score.composer}
            placeholder="Composer"
            aria-label="Composer"
            onChange={(e) => setMeta({ composer: e.target.value })}
          />
          <div className="paper-names">
            <HeadDetail field="lyricist" />
            <HeadDetail field="arranger" />
          </div>
          {partName && <p className="paper-part">{partName}</p>}
        </header>
        )}
        {pageOpts && hint}
        <div className="sheet" ref={sheetRef}>
          <div
            ref={innerRef}
            className={`sheet-inner${pencil ? ' is-writing' : ''}${reinput ? ' is-reinput' : ''}`}
            {...scoreSurfaceProps(score.title)}
            onClick={onClick}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={endPress}
            onPointerCancel={endPress}
            onContextMenu={onContextMenu}
          >
            {bands.map((b, i) => (
              <div key={i} className="range-band" style={{ left: b.left * z, top: b.top * z, width: (b.right - b.left) * z, height: (b.bottom - b.top) * z }} />
            ))}
            {selectedBox && !playLine && (
              <div
                ref={cursorRef}
                className={`cursor${selectedBox.isRest ? ' on-rest' : ''}${selectedBox.voice !== 1 ? ` in-voice${selectedBox.voice}` : ''}${range ? ' is-ranged' : selectedBox.isRest || selectedBox.grace ? '' : ' is-draggable'}`}
                style={{ left: selectedBox.x * z, top: selectedBox.y * z, width: selectedBox.w * z, height: selectedBox.h * z }}
              />
            )}
            {playLine && (
              <div ref={playRef} className="playline" style={{ left: playLine.x * z, top: playLine.top * z, height: playLine.height * z }} />
            )}
            {layout && <CheckMarks layout={layout} host={hostRef.current} />}
            <div className="engraving" ref={hostRef} aria-hidden="true" />
            {layout?.header && <PageTitleFields header={layout.header} zoom={z} title={score.title} composer={score.composer} />}
            {layout?.header && <PageDetailFields header={layout.header} zoom={z} />}
            {layout && <TextEntryInScore layout={layout} />}
            {/* Text leftovers: staff and system text: tap targets and the box for typing one. */}
            {layout && <FreeTextLayer layout={layout} host={hostRef.current} />}
            {layout && <FreeTextEntryInScore layout={layout} />}
            {/* Film scoring: timecode and hit points above the systems. */}
            {layout && score.film && <FilmLayer score={score} layout={layout} />}
            {/* --- Drag items (feat/dragx): tap targets and handles over each mark that can be dragged --- */}
            {layout && <ItemLayer layout={layout} host={hostRef.current} hidden={!!playLine} />}
            {/* --- end Drag items --- */}
            {/* Play-along practice: right, early, late, wrong and missed notes */}
            {layout && <PlayAlongMarks layout={layout} />}
            {/* Review: compare tints, comment markers and the comment box */}
            {layout && <ReviewLayer layout={layout} />}
            {layout && (
              <LayoutHandles
                layout={layout}
                view={viewed.layout}
                zoom={z}
                host={hostRef}
                surface={innerRef}
                selectedSystem={selectedBox?.systemIdx ?? null}
                touch={lastPointer.current !== 'mouse'}
                hidden={!!playLine || !!range}
              />
            )}
            {/* Pencil marks: over everything, so in pencil mode touches draw. */}
            {layout && <PencilLayer layout={layout} />}
          </div>
        </div>
        {!pageOpts && <HeadDetail field="copyright" />}
        {!pageOpts && hint}
      </div>
      {createPortal(<div className="print-pages" ref={printRef} aria-hidden="true" />, document.body)}
    </div>
  );
}

// --- Page view: the title and composer on page 1 stay editable --------------------------------

/** Boxes laid over the title block drawn on page 1: invisible until hovered or focused, then typed in place. */
function PageTitleFields({ header, zoom, title, composer }: { header: NonNullable<Layout['header']>; zoom: number; title: string; composer: string }) {
  const z = zoom;
  return (
    <>
      <input
        className="page-field page-title"
        value={title}
        placeholder="Untitled score"
        aria-label="Title"
        style={{ left: header.x * z, width: header.w * z, top: (header.titleY - header.titleSize) * z, height: header.titleSize * 1.25 * z, fontSize: header.titleSize * z }}
        onChange={(e) => setMeta({ title: e.target.value })}
      />
      <input
        className="page-field page-composer"
        value={composer}
        placeholder="Composer"
        aria-label="Composer"
        style={{
          left: (header.x + header.w * 0.55) * z,
          width: header.w * 0.45 * z,
          top: (header.composerY - header.composerSize * 1.05) * z,
          height: header.composerSize * 1.4 * z,
          fontSize: header.composerSize * z,
        }}
        onChange={(e) => setMeta({ composer: e.target.value })}
      />
    </>
  );
}

// --- Range selection ----------------------------------------------------------------------------

interface Band {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** One rectangle per staff per system, from the range's first note to the end of its last. */
function rangeBands(layout: Layout, range: Range, capacity: (measureIdx: number) => number): Band[] {
  const out: Band[] = [];
  const events = layout.events.filter((e) => !e.grace && range.partIds.includes(e.partId));
  /** Left edge of the first note at or after `tick` in a bar, or null when none starts there. */
  const xAt = (bar: number, tick: number): number | null => {
    let best: { tick: number; x: number } | null = null;
    for (const e of events) {
      if (e.measureIdx !== bar || e.tick < tick) continue;
      if (!best || e.tick < best.tick || (e.tick === best.tick && e.x < best.x)) best = { tick: e.tick, x: e.x };
    }
    return best?.x ?? null;
  };
  for (const sys of layout.systems) {
    const first = Math.max(sys.firstMeasure, range.fromBar);
    const last = Math.min(sys.lastMeasure, range.toBar);
    if (first > last) continue;
    const startX = first === range.fromBar && range.fromTick > 0 ? xAt(first, range.fromTick) : null;
    const endX = last === range.toBar && range.toTick < capacity(last) ? xAt(last, range.toTick) : null;
    for (const partId of range.partIds) {
      const a = layout.measures.find((m) => m.partId === partId && m.measureIdx === first);
      const b = layout.measures.find((m) => m.partId === partId && m.measureIdx === last);
      if (!a || !b) continue;
      const left = startX !== null ? startX - 6 : first === sys.firstMeasure ? a.noteStartX - 8 : a.x;
      const right = endX !== null ? endX - 6 : b.x + b.w;
      out.push({ left, right: Math.max(left + 8, right), top: a.topLineY - 14, bottom: a.bottomLineY + 14 });
    }
  }
  return out;
}

// --- Performance: drawing the rest of a big score in steps ---------------------------------------

/** How long drawing down to a place wanted now (scrolled to, gone to, played) may hold the page up; past that it goes on in slices. */
const DRAW_NOW_MS = 40;

/** Whether the layout shown reaches `target`. */
function covers(layout: Layout | null, target: DrawTarget): boolean {
  const last = layout?.systems.at(-1);
  if (!last) return false;
  return (target.bar === undefined || last.lastMeasure >= target.bar) && (target.y === undefined || last.bottom >= target.y);
}
