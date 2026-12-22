import { useSyncExternalStore } from 'react';
import type { PlayPosition } from '../audio/player';
import { DEFAULT_PRACTICE, clampSpeed, type PracticeSettings } from '../audio/practice';
import { clampClickVolume, isClickSound } from '../audio/clickSounds';
import type { NoteValue } from '../model/durations';
import { parseNative } from '../io/files';
import { CURRENT_KEY, LEGACY_KEY, readTabCopy, TAB_KEY, type QuickOrigin } from './library';
import { firstSelection, newScore } from '../model/score';
import type { Clip, Range } from '../model/range';
import type { TextKind } from '../model/text';
import type { Score, Selection } from '../model/types';
import type { PageSettings } from '../model/pages';
import type { FreeTextPlace, FreeTextStyle } from '../model/freetext';
import type { CheckIssue, CheckOptions } from '../model/theory';
import type { FilterSpec } from '../model/filters';

export interface Snapshot {
  score: Score;
  selection: Selection | null;
}

// --- Interop: notices with buttons (Reload / Keep mine, Open as a new score) ---
export interface NoticeAction {
  label: string;
  run: () => void;
}

export interface EditorState {
  score: Score;
  selection: Selection | null;
  past: Snapshot[];
  future: Snapshot[];
  /** Consecutive edits with the same key (typing a title) share one undo step. */
  coalesce: string | null;
  /** The note value the next entered note gets. */
  value: NoteValue;
  /** Write mode: tapping the staff places notes. */
  pencil: boolean;
  /** Chord mode: entered pitches stack on the selected note instead of moving on. */
  chord: boolean;
  /** Re-input pitches: pitches typed replace the notes' own in turn, keeping the rhythm. Null when off; never kept. */
  reinput: ReinputState | null;
  /** 'all' for the full score, or a part id to show that instrument alone. */
  view: string;
  zoom: number;
  playing: boolean;
  playhead: PlayPosition | null;
  showPiano: boolean;
  /** Quarter-tones: the ¼ tones keys are on the keypad even in a score without any. */
  quarterKeys: boolean;
  /** A message over the score. `actions` are buttons beside it (a notice with actions stays until one is chosen or it is dismissed). */
  /** `brief`: it goes away by itself even though it has actions (Undo after a removal). */
  notice: { text: string; kind: 'info' | 'error'; actions?: NoticeAction[]; brief?: boolean } | null;
  /** The lyric or chord symbol box being typed in, at the selected note, and its text so far. */
  textEntry: { kind: TextKind; draft: string } | null;
  /** Library id of the open score (null until the library has started, or when it is off). */
  scoreId: string | null;
  /** The score library: starting up, on, or off (IndexedDB unavailable: one score, kept as before). */
  library: 'starting' | 'on' | 'off';
  /** Practice playback: speed, loop, metronome, count-in, solo. Kept in this browser. */
  practice: PracticeSettings;
  // --- Range selection ---
  /** A passage selected with Shift (or a long press on touch). `selection` stays a single note. */
  range: Range | null;
  /** The note the range was started from and the note its far end is on, for extending it. */
  rangeEnds: { anchor: Selection; focus: Selection } | null;
  /** What Copy or Cut last kept, inside the app. */
  clipboard: Clip | null;
  // --- Transposing instruments ---
  /** Show every part at sounding pitch instead of written pitch (a "transposed score"). Kept in this browser. */
  concertPitch: boolean;
  // --- Page layout ---
  /** Page or continuous view, paper and staff size, multi-bar rests in parts. Kept in this browser. */
  page: PageSettings;
  // --- Text leftovers: free text ---
  /** The staff or system text that is selected (by id), for dragging, editing or deleting it. */
  freeText: string | null;
  /** The box for typing staff or system text: an existing text (id) or a new one at a moment. */
  freeEntry: FreeEntry | null;
  // --- Drag items ---
  /** The mark selected for dragging (a dynamic, a slur, a lyric...), by item key `group:owner` (see offsets.ts). */
  item: string | null;
  // --- Theory tools ---
  /** Letter names on the notes, for teaching: off, inside the noteheads, or beside them. Kept in this browser. */
  noteNames: NoteNamesMode;
  /** Draw the notes of voices 2 to 4 in their voice colours while editing (never in print or export). Kept in this browser. */
  colourVoices: boolean;
  /** The part-writing check last run: what it found, which checks, and the one gone to. Null when the panel is closed. */
  check: CheckState | null;
  // --- Filters (Edit > Filter) ---
  /** What a filter picked out of a passage: ids of events and texts, beside the score (never saved in it). */
  filtered: FilteredSelection | null;
  /** The Filter dialog is open. */
  filterDialog: boolean;
  /** The Drum groove dialog is open. */
  grooveDialog: boolean;
  /** The Go to bar dialog is open. */
  goToBarDialog: boolean;
  // --- Find and replace ---
  /** The Find and replace panel is open (src/ui/FindReplacePanel.tsx). */
  findReplace: boolean;
  // --- Desktop layout: the docked side panel (src/ui/SidePanel.tsx) ---
  /** The side panel (keypad, Properties) is shown on desktop. Kept in this browser. */
  sidePanel: boolean;
  /** Its width in CSS pixels, dragged at its edge. Kept in this browser. */
  sidePanelWidth: number;
  /** The most room the keypad takes at the top of the side panel, in CSS pixels, dragged at the split
   * between it and Properties; null for all it needs. Kept in this browser. */
  keypadHeight: number | null;
  /** The keypad is folded away, so Properties has the whole side panel. Kept in this browser. */
  keypadFolded: boolean;
  // --- Properties panel ---
  /** The Properties panel is shown (desktop layout only; View → Properties). Kept in this browser. */
  properties: boolean;
}

/** Re-input pitches: where it stops, and the note last re-input. */
export interface ReinputState {
  /** The passage it started from: it stops at its end. Null: on to the end of the staff. */
  passage: Range | null;
  /** The note just re-input (the first of its ties): chord notes, accidentals and ↑ ↓ act on it. */
  last: Selection | null;
}

/** Re-input pitches: where it stops, and the note last re-input. */
export interface ReinputState {
  /** The passage it started from: it stops at its end. Null: on to the end of the staff. */
  passage: Range | null;
  /** The note just re-input (the first of its ties): chord notes, accidentals and ↑ ↓ act on it. */
  last: Selection | null;
}

/** The side panel's width: dragged between these, 340 px at first (six keypad categories in a row, with room between them). */
export const SIDE_PANEL_MIN = 288;
export const SIDE_PANEL_MAX = 480;
export const SIDE_PANEL_WIDTH = 340;
/** The usual width before: saved with every preference, so a saved 320 is not a width someone chose. */
const OLD_SIDE_PANEL_WIDTH = 320;

export function clampPanelWidth(w: number): number {
  return Math.round(Math.max(SIDE_PANEL_MIN, Math.min(SIDE_PANEL_MAX, Number.isFinite(w) ? w : SIDE_PANEL_WIDTH)));
}

/** The split between the keypad and Properties: each keeps at least this much of the side panel. */
export const KEYPAD_HEIGHT_MIN = 120;
export const PROPS_HEIGHT_MIN = 160;
/** Until the split is dragged, Properties gets this much: enough for its first few rows. */
export const PROPS_HEIGHT_USUAL = 250;
/** Taller than any keypad: a saved height is kept below this (the panel clamps it to what fits). */
export const KEYPAD_HEIGHT_MAX = 2000;

/** A saved keypad height: null (the usual split) for anything missing or damaged. */
export function clampKeypadHeight(h: unknown): number | null {
  if (typeof h !== 'number' || !Number.isFinite(h)) return null;
  return Math.round(Math.max(KEYPAD_HEIGHT_MIN, Math.min(KEYPAD_HEIGHT_MAX, h)));
}

/** A filtered selection: the filter, the passage it ran over, what it found and how to say it ("12 dynamics"). */
export interface FilteredSelection {
  spec: FilterSpec;
  range: Range;
  ids: string[];
  label: string;
}

export type NoteNamesMode = 'off' | 'inside' | 'beside';

export interface CheckState {
  issues: CheckIssue[];
  options: CheckOptions;
  /** 'passage' when a passage was checked, else the whole score (as shown). */
  scope: 'passage' | 'score';
  /** The passage checked, to check again with other options. */
  range: Range | null;
  /** Index of the issue gone to last, or -1. */
  focus: number;
  /** Highlights off (the list stays). */
  hidden: boolean;
}

/** Staff or system text being typed: where it goes and how it looks, and the words so far. */
export interface FreeEntry {
  /** The text being edited, or null for new text. */
  id: string | null;
  measureIdx: number;
  tick: number;
  partId: string;
  place: FreeTextPlace;
  style: FreeTextStyle;
  draft: string;
}

const STORAGE_KEY = LEGACY_KEY;
/** Autosave: this long after the last change... */
export const SAVE_DELAY = 400;
/** ...and never later than this after the first change not yet saved. */
export const SAVE_MAX_WAIT = 5000;
/** After the pause the save waits for an idle moment, at most this long. */
export const SAVE_IDLE_TIMEOUT = 300;
const PREFS_KEY = 'cadenza:prefs:v1';
const PRACTICE_KEY = 'cadenza:practice:v1';

function loadPractice(): PracticeSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(PRACTICE_KEY) ?? '{}') as Partial<PracticeSettings>;
    const p = { ...DEFAULT_PRACTICE, ...saved };
    return {
      speed: clampSpeed(Number(p.speed)),
      loop: !!p.loop,
      loopFrom: Number(p.loopFrom) || 0,
      loopTo: Number(p.loopTo) || 0,
      metronome: !!p.metronome,
      countIn: p.countIn ? 1 : 0,
      solo: Array.isArray(p.solo) ? p.solo.filter((id) => typeof id === 'string') : [],
      ...(isClickSound(p.clickSound) ? { clickSound: p.clickSound } : {}),
      ...(p.clickVolume !== undefined ? { clickVolume: clampClickVolume(Number(p.clickVolume)) } : {}),
    };
  } catch {
    return { ...DEFAULT_PRACTICE };
  }
}

/** The open score as last saved in localStorage (the quick copy kept beside the library). */
export function loadSaved(): Score | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? parseNative(raw) : null;
  } catch {
    return null;
  }
}

// --- Interop: each tab keeps its own open score (sessionStorage), so tabs don't fight over it ---
/** When the localStorage quick copy was last written (beside CURRENT_KEY). */
const SAVED_AT_KEY = 'cadenza:library:savedAt';

function sessionStore(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** This tab's own quick copy (after a reload), else the localStorage one, with the score it belongs to. */
function loadStart(): { score: Score | null; origin: QuickOrigin } {
  const tab = readTabCopy(sessionStore());
  if (tab) {
    try {
      return { score: parseNative(JSON.stringify(tab.score)), origin: { id: tab.id, at: tab.at } };
    } catch {
      // A damaged copy: fall back to the shared one.
    }
  }
  try {
    const at = Number(localStorage.getItem(SAVED_AT_KEY)) || null;
    return { score: loadSaved(), origin: { id: localStorage.getItem(CURRENT_KEY), at } };
  } catch {
    return { score: null, origin: { id: null, at: null } };
  }
}

function loadPrefs(): Partial<Pick<EditorState, 'zoom' | 'showPiano' | 'quarterKeys' | 'concertPitch' | 'noteNames' | 'colourVoices' | 'sidePanel' | 'sidePanelWidth' | 'keypadHeight' | 'keypadFolded' | 'properties'>> & { page?: Partial<PageSettings> } {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Pick<EditorState, 'zoom' | 'showPiano' | 'quarterKeys' | 'concertPitch' | 'noteNames' | 'colourVoices' | 'sidePanel' | 'sidePanelWidth' | 'keypadHeight' | 'keypadFolded' | 'properties'>> & { page?: Partial<PageSettings> };
  } catch {
    return {};
  }
}

/**
 * The on-screen piano shows at first on touch screens, but not on a phone held upright: there the
 * keypad and piano together would leave about one staff of music in view. A saved choice wins.
 */
export function roomForPiano(width: number, height: number): boolean {
  return !(width < 700 && height > width);
}

function initialState(): EditorState {
  const score = startScore ?? newScore();
  const narrow = typeof window !== 'undefined' && window.innerWidth < 700;
  const coarse = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;
  const prefs = loadPrefs();
  return {
    score,
    selection: firstSelection(score),
    past: [],
    future: [],
    coalesce: null,
    value: { base: 'q', dots: 0 },
    pencil: false,
    chord: false,
    reinput: null,
    view: 'all',
    zoom: prefs.zoom ?? (narrow ? 0.8 : 1),
    playing: false,
    playhead: null,
    showPiano: prefs.showPiano ?? (coarse && roomForPiano(window.innerWidth, window.innerHeight)),
    quarterKeys: prefs.quarterKeys === true,
    notice: null,
    textEntry: null,
    scoreId: null,
    library: 'starting',
    practice: loadPractice(),
    range: null,
    rangeEnds: null,
    clipboard: null,
    concertPitch: !!prefs.concertPitch,
    page: loadPage(prefs.page, narrow),
    freeText: null,
    freeEntry: null,
    item: null,
    // Theory tools
    noteNames: prefs.noteNames === 'inside' || prefs.noteNames === 'beside' ? prefs.noteNames : 'off',
    colourVoices: prefs.colourVoices !== false,
    check: null,
    filtered: null,
    filterDialog: false,
    grooveDialog: false,
    goToBarDialog: false,
    findReplace: false,
    sidePanel: prefs.sidePanel !== false,
    sidePanelWidth: clampPanelWidth(!prefs.sidePanelWidth || prefs.sidePanelWidth === OLD_SIDE_PANEL_WIDTH ? SIDE_PANEL_WIDTH : prefs.sidePanelWidth),
    keypadHeight: clampKeypadHeight(prefs.keypadHeight),
    keypadFolded: prefs.keypadFolded === true,
    properties: prefs.properties !== false,
  };
}

/** Page layout settings: saved choices, else page view on wider screens and continuous on phones. */
function loadPage(saved: Partial<PageSettings> | undefined, narrow: boolean): PageSettings {
  const p = saved ?? {};
  return {
    pageView: typeof p.pageView === 'boolean' ? p.pageView : !narrow,
    pageSize: p.pageSize === 'letter' ? 'letter' : 'a4',
    staffSize: p.staffSize === 'small' || p.staffSize === 'large' ? p.staffSize : 'medium',
    multiRests: p.multiRests !== false,
  };
}

/** The score found in localStorage at start-up, if any; the library start-up reconciles it with its records. */
const start = typeof localStorage !== 'undefined' ? loadStart() : { score: null, origin: { id: null, at: null } };
const startScore = start.score;
export const savedAtStart = startScore;
/** Which score the start-up copy belongs to, and when it was written. */
export const savedAtStartOrigin: QuickOrigin = start.origin;

type Listener = () => void;

class Store {
  private state: EditorState = initialState();
  private listeners = new Set<Listener>();
  private saveTimer: number | null = null;
  /** The idle callback about to save (after the pause), if any. */
  private saveIdle: number | null = null;
  /** When the first change not yet saved was made (null: nothing waits). */
  private unsavedSince: number | null = null;
  /** The score the quick copy holds as this tab last wrote (or read) it, and when. */
  private quick: { score: Score; at: number | null } | null = startScore && start.origin.id ? { score: startScore, at: start.origin.at } : null;
  /** The library id the quick copy was last written for (or read as, at start-up). */
  private quickFor: string | null = startScore ? start.origin.id : null;
  /** Writing to the library is failing: the quick copy is written at every save meanwhile. */
  private libraryFailing = false;
  /** The score last handed to the library, so unchanged scores are not written again. */
  private persisted: Score | null = null;
  /** Writes the open score into its library record; set by the library (src/state/scores.ts). */
  persist: ((id: string, score: Score) => void) | null = null;
  /** True while another tab's change to the open score waits for the user (Reload / Keep mine): nothing is saved meanwhile. */
  paused = false;

  get = (): EditorState => this.state;

  /** Show a score that is already saved as it is (another tab's version): no save follows. */
  setSaved = (patch: Partial<EditorState> & { score: Score }): void => {
    this.persisted = patch.score;
    this.set(patch);
  };

  set = (patch: Partial<EditorState>): void => {
    const prev = this.state;
    if (patch.scoreId !== undefined && patch.scoreId !== prev.scoreId) {
      // Switching scores: finish saving the one being left, then treat the new one as saved.
      if (this.unsavedSince !== null) this.saveNow(prev);
      this.state = { ...prev, ...patch };
      this.persisted = this.state.score;
      // Performance: writing a long score out takes a while: after it shows (leaving the page saves at once).
      this.scheduleSave();
    } else {
      this.state = { ...prev, ...patch };
      if (this.state.score !== prev.score) this.scheduleSave();
    }
    if (this.state.zoom !== prev.zoom || this.state.showPiano !== prev.showPiano || this.state.quarterKeys !== prev.quarterKeys || this.state.concertPitch !== prev.concertPitch || this.state.page !== prev.page || this.state.noteNames !== prev.noteNames || this.state.colourVoices !== prev.colourVoices || this.state.sidePanel !== prev.sidePanel || this.state.sidePanelWidth !== prev.sidePanelWidth || this.state.keypadHeight !== prev.keypadHeight || this.state.keypadFolded !== prev.keypadFolded || this.state.properties !== prev.properties) this.savePrefs();
    if (this.state.practice !== prev.practice) this.savePractice();
    for (const l of this.listeners) l();
  };

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Autosave. What is written, where and when:
   *
   * - The library record (IndexedDB, asynchronous) is the autosave: a moment after every change
   *   (SAVE_DELAY after the last one, in idle time where the browser has it), and at the latest
   *   SAVE_MAX_WAIT after the first unsaved change, so typing without a pause still saves.
   * - The quick copy (localStorage, and this tab's own in sessionStorage) is written synchronously,
   *   which holds up typing on a long score. So with the library working it is only written when
   *   the page is hidden or closed (the record's write may not finish then) and when another score
   *   is opened (so a reload opens that one). It carries its time: at start-up the record wins
   *   unless the quick copy is newer (startLibrary), so a quick copy left behind never replaces
   *   later work.
   * - With no library (no IndexedDB), or while writing to it fails, the quick copy is the only
   *   copy and is written at every save, as it always was.
   */
  private scheduleSave(): void {
    const now = Date.now();
    this.unsavedSince ??= now;
    this.cancelSave();
    const left = this.unsavedSince + SAVE_MAX_WAIT - now;
    if (left <= 0) {
      // Edits have kept coming for SAVE_MAX_WAIT: save now, not at the next pause.
      this.saveTimer = window.setTimeout(() => this.saveNow(), 0);
      return;
    }
    this.saveTimer = window.setTimeout(
      () => {
        this.saveTimer = null;
        if (left <= SAVE_DELAY) this.saveNow();
        else this.saveWhenIdle();
      },
      Math.min(SAVE_DELAY, left),
    );
  }

  /** The pause after the last edit is over: save when the browser has a moment (soon in any case). */
  private saveWhenIdle(): void {
    const w = window as { requestIdleCallback?: (run: () => void, options?: { timeout: number }) => number };
    if (typeof w.requestIdleCallback !== 'function' || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
      this.saveNow();
      return;
    }
    this.saveIdle = w.requestIdleCallback(
      () => {
        this.saveIdle = null;
        this.saveNow();
      },
      { timeout: SAVE_IDLE_TIMEOUT },
    );
  }

  private cancelSave(): void {
    if (this.saveTimer !== null) window.clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (this.saveIdle !== null) (window as { cancelIdleCallback?: (handle: number) => void }).cancelIdleCallback?.(this.saveIdle);
    this.saveIdle = null;
  }

  /**
   * Save the open score now: into its library record, and into the quick copy when that is due.
   * `leaving`: the page is being hidden or closed, so the quick copy is brought up to date too.
   */
  saveNow(state: EditorState = this.state, leaving = false): void {
    this.cancelSave();
    this.unsavedSince = null;
    const { score, scoreId } = state;
    if (this.paused) return;
    const toLibrary = !!scoreId && !!this.persist;
    if (leaving ? !this.quickIsCurrent(state) : !toLibrary || this.libraryFailing || scoreId !== this.quickFor) this.saveQuick(state);
    if (scoreId && this.persist && score !== this.persisted) {
      this.persisted = score;
      this.persist(scoreId, score);
    }
  }

  /** Writing the open score to the library failed (scores.ts): the quick copy is the only copy until a write works again. */
  libraryFailed(): void {
    this.libraryFailing = true;
    if (!this.paused && !this.quickIsCurrent(this.state)) this.saveQuick(this.state);
  }

  /** A write to the library worked. */
  libraryWorked(): void {
    this.libraryFailing = false;
  }

  /** The quick copy holds this very score, and no other tab has written over the shared one since. */
  private quickIsCurrent({ score, scoreId }: EditorState): boolean {
    const q = this.quick;
    if (!q || q.score !== score || this.quickFor !== scoreId) return false;
    try {
      return !scoreId || localStorage.getItem(SAVED_AT_KEY) === (q.at === null ? null : String(q.at));
    } catch {
      return true;
    }
  }

  /** Write the quick copy: the score once as JSON, into localStorage and this tab's sessionStorage. */
  private saveQuick({ score, scoreId, library }: EditorState): void {
    // Tried for this score, even if it fails (storage full): not again at every edit while the library works.
    this.quickFor = scoreId;
    try {
      const json = JSON.stringify(score);
      const at = Date.now();
      localStorage.setItem(STORAGE_KEY, json);
      if (scoreId) {
        localStorage.setItem(CURRENT_KEY, scoreId);
        localStorage.setItem(SAVED_AT_KEY, String(at));
        sessionStore()?.setItem(TAB_KEY, `{"id":${JSON.stringify(scoreId)},"at":${at},"score":${json}}`);
      } else if (library === 'off') {
        // No library on this visit, but this tab may have a copy from a visit with one (IndexedDB can
        // fail from one load to the next): it would be opened instead of the score just saved, so it goes.
        sessionStore()?.removeItem(TAB_KEY);
      }
      this.quick = { score, at: scoreId ? at : null };
    } catch {
      // Storage can be full or blocked; the library and the file menu still save.
    }
  }

  private savePrefs(): void {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ zoom: this.state.zoom, showPiano: this.state.showPiano, quarterKeys: this.state.quarterKeys, concertPitch: this.state.concertPitch, page: this.state.page, noteNames: this.state.noteNames, colourVoices: this.state.colourVoices, sidePanel: this.state.sidePanel, sidePanelWidth: this.state.sidePanelWidth, keypadHeight: this.state.keypadHeight, keypadFolded: this.state.keypadFolded, properties: this.state.properties }));
    } catch {
      // Preferences are a convenience only.
    }
  }

  private savePractice(): void {
    try {
      localStorage.setItem(PRACTICE_KEY, JSON.stringify(this.state.practice));
    } catch {
      // Preferences are a convenience only.
    }
  }
}

export const store = new Store();

if (typeof window !== 'undefined') {
  // Hidden or closing: the library write may not finish (a phone can end a hidden page without a
  // word), so the quick copy is written too, synchronously.
  window.addEventListener('pagehide', () => store.saveNow(undefined, true));
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') store.saveNow(undefined, true);
    });
  }
}

/** Subscribe a component to one slice of editor state. The selector must return a stored value, not a new object. */
export function useEditor<T>(selector: (s: EditorState) => T): T {
  return useSyncExternalStore(store.subscribe, () => selector(store.get()));
}
