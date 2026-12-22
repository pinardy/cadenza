/**
 * Bundle size: parts of the page that show only once something is opened or switched on (the
 * part-writing check, the filter, the timeline, movements, typing lyrics and chords) come in chunks
 * of their own. Each is drawn behind a small shell that reads only whether it is shown, and all of
 * them (and the recorder's arithmetic) are fetched once the page is idle after start
 * (preloadOnIdle), so the first use is instant;
 * the service worker precaches them for offline use.
 */
import type { Layout } from '../render/engrave';
import { hasMovements } from '../model/movements';
import { usePlayAlong } from '../state/playAlongView';
import { loadRecording } from '../state/recorder';
import { useReview } from '../state/review';
import { useEditor } from '../state/store';
import { preloadable } from './preloadable';

const LazyCheckPanel = preloadable(() => import('./CheckPanel').then((m) => m.CheckPanel));
const LazyCheckMarks = preloadable(() => import('./CheckPanel').then((m) => m.CheckMarks));
const LazyPlayAlongMarks = preloadable(() => import('./PlayAlongMarks').then((m) => m.PlayAlongMarks));
const LazyFilterHost = preloadable(() => import('./FilterDialog').then((m) => m.FilterHost));
const LazyFilterBar = preloadable(() => import('./FilterDialog').then((m) => m.FilterBar));
const LazyTimeline = preloadable(() => import('./Timeline').then((m) => m.Timeline));
const LazyMovementSwitcher = preloadable(() => import('./MovementsControls').then((m) => m.MovementSwitcher));
const LazyTextEntryInScore = preloadable(() => import('./TextEntry').then((m) => m.TextEntryInScore));
const LazyFindReplacePanel = preloadable(() => import('./FindReplacePanel').then((m) => m.FindReplacePanel));
const LazyTextEntryBar = preloadable(() => import('./TextEntry').then((m) => m.TextEntryBar));

/** The part-writing check's panel, while a check is open. */
export function CheckPanel() {
  return useEditor((s) => !!s.check) ? <LazyCheckPanel /> : null;
}

/** The check's marks on the score, while a check is open. */
export function CheckMarks(props: { layout: Layout; host: HTMLElement | null }) {
  return useEditor((s) => !!s.check) ? <LazyCheckMarks {...props} /> : null;
}

/** Play-along practice's marks on the notes, while there are any (or a next note to point at). */
export function PlayAlongMarks(props: { layout: Layout }) {
  return usePlayAlong((v) => v.marks.size > 0 || v.nextKeys.length > 0) ? <LazyPlayAlongMarks {...props} /> : null;
}

/** The Filter dialog, while open. */
export function FilterHost() {
  return useEditor((s) => s.filterDialog) ? <LazyFilterHost /> : null;
}

/** The bar shown while a filter's notes are selected. */
export function FilterBar() {
  return useEditor((s) => !!s.filtered) ? <LazyFilterBar /> : null;
}

/** The versions timeline, while switched on. */
export function Timeline() {
  return useReview((s) => s.timeline) ? <LazyTimeline /> : null;
}

/** The toolbar's movement switcher, for a score with movements. */
export function MovementSwitcher() {
  return useEditor((s) => hasMovements(s.score)) ? <LazyMovementSwitcher /> : null;
}

/** Typing lyrics, chords and other text under a note: the field on the score. */
export function TextEntryInScore(props: { layout: Layout }) {
  return useEditor((s) => !!s.textEntry) ? <LazyTextEntryInScore {...props} /> : null;
}

/** Typing text on a touch screen: the bar above the on-screen keyboard (shown by its parent). */
export function TextEntryBar() {
  return <LazyTextEntryBar />;
}

/** Find and replace, beside the score while open. */
export function FindReplacePanel() {
  return useEditor((s) => s.findReplace) ? <LazyFindReplacePanel /> : null;
}

const ALL = [LazyCheckPanel, LazyCheckMarks, LazyPlayAlongMarks, LazyFilterHost, LazyFilterBar, LazyTimeline, LazyMovementSwitcher, LazyTextEntryInScore, LazyTextEntryBar, LazyFindReplacePanel];

/** Fetch every part above once the page has nothing else to do. */
export function preloadOnIdle(): void {
  const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1500));
  idle(() => {
    for (const p of ALL) void p.preload().catch(() => undefined);
    void loadRecording().catch(() => undefined);
  });
}
