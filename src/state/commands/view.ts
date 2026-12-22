/** What is on screen: modes and panels, zoom, the view shown, page layout, printing and engraving settings. */
import { offerUndo } from './history';
import { firstSelection, instrumentBlocks } from '../../model/score';
import type { Score, HouseStyleId, SpacingId } from '../../model/types';
import { clampKeypadHeight, clampPanelWidth, store } from '../store';
import type { PageSettings, StaffSizeId } from '../../model/pages';
import * as layouts from '../../model/layouts';
import { NO_RANGE, apply, notify, partIndex, selectedBar, visiblePartIds } from './shared';

// --- Modes and panels --------------------------------------------------------------------------

/** Show the score at sounding pitch, or transposing parts at written pitch. */
export function toggleConcertPitch(): void {
  store.set({ concertPitch: !store.get().concertPitch });
}

export function togglePencil(): void {
  store.set({ pencil: !store.get().pencil });
}

export function toggleChord(): void {
  store.set({ chord: !store.get().chord });
}

export function togglePiano(): void {
  store.set({ showPiano: !store.get().showPiano });
}

/** Show the ¼ tones keys on the keypad even while the score has no quarter-tones (it shows them by itself once it has). */
export function toggleQuarterKeys(): void {
  store.set({ quarterKeys: !store.get().quarterKeys });
}

// --- Desktop layout: the docked side panel (View > Keypad panel) ---
/** Show or hide the side panel with the keypad (and Properties) on desktop. */
export function toggleSidePanel(): void {
  store.set({ sidePanel: !store.get().sidePanel });
}

/** The side panel's width, dragged at its edge (kept between SIDE_PANEL_MIN and SIDE_PANEL_MAX). */
export function setSidePanelWidth(width: number): void {
  store.set({ sidePanelWidth: clampPanelWidth(width) });
}

/** The most room the keypad takes above Properties, dragged at the split between them (null: all it needs). */
export function setKeypadHeight(height: number | null): void {
  store.set({ keypadHeight: height === null ? null : clampKeypadHeight(height) });
}

/** Fold the keypad away, so Properties has the whole side panel, or unfold it. */
export function toggleKeypadFolded(on?: boolean): void {
  store.set({ keypadFolded: on ?? !store.get().keypadFolded });
}

export function setView(view: string): void {
  const s = store.get();
  const ids = visiblePartIds({ score: s.score, view });
  const selection = s.selection && ids.includes(s.selection.partId) ? s.selection : firstSelection(s.score, partIndex(s.score, ids[0]));
  store.set({ view, selection, ...NO_RANGE });
}

export function setZoom(zoom: number): void {
  store.set({ zoom: Math.max(0.5, Math.min(2, Math.round(zoom * 20) / 20)) });
}

/** Ctrl + = / Ctrl + - / Ctrl + 0: the same steps as the zoom buttons, and back to 100%. */
export function zoomIn(): void {
  setZoom(store.get().zoom + 0.1);
}
export function zoomOut(): void {
  setZoom(store.get().zoom - 0.1);
}
export function resetZoom(): void {
  setZoom(1);
}

// --- Page layout: view settings, breaks, printing ----------------------------------------------

export function setPageSettings(patch: Partial<PageSettings>): void {
  store.set({ page: { ...store.get().page, ...patch } });
}

/** A new system or page after the selected bar, or none, in the layout of the view on screen (the score or this part). */
export function setBreakAtSelection(kind: 'system' | 'page' | null): void {
  editLayout((score, key) => layouts.setLayoutBreak(score, key, selectedBar(), kind));
}

// --- Layout: one layout per view (the score, each part), and hand adjustments -------------------

/** The layout key of the view on screen: 'score', or the shown instrument's first part. */
export function currentLayoutKey(): string {
  const s = store.get();
  return layouts.layoutKeyOf(s.score, s.view);
}

/** One undo step for a change to the layout on screen. The selection stays where it is. */
function editLayout(change: (score: Score, key: string) => Score | null): boolean {
  const s = store.get();
  const score = change(s.score, layouts.layoutKeyOf(s.score, s.view));
  return score ? apply({ score, selection: s.selection }) : false;
}

/**
 * A system dragged up or down: the room above the system starting at `firstBar` becomes `gap`. `others`
 * holds gaps for the other systems of its page, which keep their places when a spread-out page stops spreading.
 */
export function setSystemGapAt(firstBar: number, gap: number, others: Record<number, number> = {}): void {
  editLayout((score, key) => layouts.setSystemGaps(score, key, { ...others, [firstBar]: gap }));
}

/** A staff dragged up or down: extra room above it on every system of the layout on screen. */
export function setStaffGapAt(partId: string, gap: number): void {
  editLayout((score, key) => layouts.setStaffGap(score, key, partId, gap));
}

/** This view's own staff size, or back to the default (null). */
export function setViewStaffSize(size: StaffSizeId | null): void {
  editLayout((score, key) => layouts.setLayoutStaffSize(score, key, size));
}

/** Put the moved systems and staves of the view on screen back. */
export function resetViewLayout(): void {
  const before = store.get().score;
  if (!editLayout((score, key) => layouts.resetLayout(score, key))) notify('Nothing has been moved in this layout.');
  else offerUndo('Layout reset.', before);
}

/** Take away every system and page break of the view on screen. */
export function clearViewBreaks(): void {
  const before = store.get().score;
  if (!editLayout((score, key) => layouts.clearLayoutBreaks(score, key))) notify('This layout has no breaks.');
  else offerUndo('Breaks cleared.', before);
}

/** What engraving needs to draw one view: its layout and staff size. */
export function layoutForView(score: Score, view: string, appStaff: StaffSizeId): { layout: layouts.ViewLayout; staff: StaffSizeId } {
  const key = layouts.layoutKeyOf(score, view);
  const layout = layouts.viewLayout(score, key);
  return { layout, staff: layouts.layoutStaffSize(layout, key, appStaff) };
}

/** What the next print shows: what is on screen (the score or the part shown), or every part in turn. */
let printKind: 'view' | 'parts' = 'view';

export function currentPrintKind(): 'view' | 'parts' {
  return printKind;
}

/** After printing (the browser may ask for the print copy more than once while its dialog is open). */
export function printFinished(): void {
  printKind = 'view';
}

export function printScore(kind: 'view' | 'parts' = 'view'): void {
  printKind = kind;
  window.print();
}

/** One instrument per entry (a piano's two staves count once): the part ids of each, in score order. */
export function instrumentPartIds(score: Score): { name: string; ids: string[] }[] {
  return instrumentBlocks(score.parts).map((block) => ({ name: block[0].name, ids: block.map((p) => p.id) }));
}

// --- Layout quality: hide empty staves, house style and note spacing --------------------------------

/** Hide empty staves in the full score (and whether the first system hides them too). */
export function setHideEmptyStaves(change: { hideEmpty?: boolean; hideEmptyFirst?: boolean }): void {
  const s = store.get();
  const score = layouts.setHideEmpty(s.score, layouts.SCORE_LAYOUT, change);
  if (score) apply({ score, selection: s.selection });
}

/** Always show one instrument's staves (or stop) on the full-score system that holds the selected bar. */
export function setStaffShownAtSelection(partId: string, shown: boolean): void {
  const s = store.get();
  const score = layouts.setStaffShownAt(s.score, layouts.SCORE_LAYOUT, selectedBar(), partId, shown);
  if (score) apply({ score, selection: s.selection });
}

/** The score's house style (fonts) and note spacing. Classic and Normal are the defaults and are not stored. */
export function setEngraving(change: { house?: HouseStyleId; spacing?: SpacingId; reminders?: boolean }): void {
  const s = store.get();
  const now = s.score.engraving ?? {};
  const next = { ...now, ...change };
  if (next.house === 'classic') delete next.house;
  if (next.spacing === 'normal') delete next.spacing;
  // Courtesy accidentals: reminders are off unless asked for.
  if (!next.reminders) delete next.reminders;
  if ((now.house ?? 'classic') === (next.house ?? 'classic') && (now.spacing ?? 'normal') === (next.spacing ?? 'normal') && !!now.reminders === !!next.reminders) return;
  const score = { ...s.score };
  if (Object.keys(next).length) score.engraving = next;
  else delete score.engraving;
  apply({ score, selection: s.selection });
}

// --- Properties panel (its edits are in items.ts) ---
/** Show or hide the Properties panel (View → Properties). */
export function toggleProperties(on?: boolean): void {
  store.set({ properties: on ?? !store.get().properties });
}
