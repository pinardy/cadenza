import type React from 'react';
import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  openExample,
  openFile,
  redo,
  rewind,
  saveFile,
  saveFileAs,
  selectAll,
  setMeta,
  setView,
  setZoom,
  toggleConcertPitch,
  togglePlayback,
  undo,
} from '../state/commands';
import { exportPdfView, printScore } from '../state/commands';
import { noteNamesAsLyrics, respell, respellToKey, runCheck, toggleQuarterKeys } from '../state/commands';
import { addOssia, crossStaff, pasteAsCue, removeOssia } from '../state/commands';
// Filters and templates
import { guitarTech, openFilter, openGrooves } from '../state/commands';
import { openFindReplace } from '../state/commands';
// Go to bar
import { openGoToBar } from '../state/commands';
// Re-input pitches
import { toggleReinput } from '../state/commands';
import { saveOpenAsTemplate } from '../state/saveTemplate';
import { realParts } from '../model/staves';
import { isPercussion } from '../model/percussion';
import { embedded } from '../env';
import { canSaveInPlace } from '../io/fileAccess';
import { isGroupEnd } from '../model/score';
import { displayShift } from '../model/written';
import { NOTE_GLYPHS } from '../render/glyphs';
import { useFileStatus } from '../state/fileStatus';
import { store, useEditor } from '../state/store';
import { newsDue } from './news';
import { startTour } from '../state/tour';
import { ArrangeItems, openArrange } from './ArrangeDialog';
import { Icon } from './icons';
import { phoneMenuIcon } from './menuIcons';
import { MovementSwitcher } from './lazyParts';
import { ExportDialog } from './ExportDialog';
import { openShare, ShareDialogHost } from './ShareDialog';
import { openTitlePage } from './TitlePage';
import { canShareFiles } from '../io/share';
import { hintFor, isMac, PRINT_HINT, useBindings, useHasKeyboard, useKeyHint } from './keymapStore';
import { useMenuKeys } from './menuKeys';
import { RecordButton } from './RecordPanel';
import { openMicPanel } from '../state/micInput';
// Review: versions, comments, timeline
import { addCommentHere, openReview, saveVersionPrompt, toggleTimeline, useReview } from '../state/review';
// Performance mode
import { startPerformance } from '../state/performance';
// Pencil marks
import { clearViewMarks, setPencil, togglePencilHidden, togglePencilMarks, usePencil } from '../state/pencilMarks';
import { PencilMarkIcon, PencilToggle } from './PencilLayer';
// Desktop: menu bar and command search
import { useDesktop } from './useDesktop';
import { MenuBar, ScoreContextMenu } from './desktopParts';
import { contextMenuAt, onContextMenuChange } from './contextMenuState';
import type { AppActions } from './menuModel';
import { openCommandSearch, useCommandSearchOpen } from './commandSearch';

// Command search: loaded the first time it opens.
const NewsDialog = lazy(() => import('./NewsDialog').then((m) => ({ default: m.NewsDialog })));
const CommandPalette = lazy(() => import('./CommandPalette').then((m) => ({ default: m.CommandPalette })));

/** Performance mode: a music stand. */
function PerformIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4.5 4h15l-1.5 8h-12zM12 12v8M8 20h8M8 7.5h8M8.5 9.8h7" />
    </svg>
  );
}

interface TopBarProps {
  onNew: () => void;
  onSetup: () => void;
  onHelp: () => void;
  /** Open the Scores sheet (the score library). */
  onLibrary: () => void;
  onPractice: () => void;
  /** Opens the Transpose dialog. */
  onTranspose?: () => void;
  /** Opens the Keyboard shortcuts dialog. */
  onKeys?: () => void;
  /** Film scoring: opens Video and hit points. */
  onFilm?: () => void;
  /** Opens the Mixer. */
  onMixer?: () => void;
  /** Desktop: the docked side panel (keypad), for View → Keypad panel. */
  sidePanel?: AppActions['sidePanel'];
  /** Desktop: the Properties panel, for View → Properties. */
  properties?: AppActions['properties'];
}

/** The menu group left open last time. */
let lastGroup: string | null = null;

function FileMenu({ onNews, onNew, onSetup, onHelp, onLibrary, onTranspose, onKeys, onMixer, onFilm, onExport, properties }: Pick<TopBarProps, 'onNew' | 'onSetup' | 'onHelp' | 'onLibrary' | 'onTranspose' | 'onKeys' | 'onMixer' | 'onFilm' | 'properties'> & { onExport: () => void; onNews: () => void }) {
  const [open, setOpen] = useState(false);
  // Menu hints follow the keymap (src/ui/keymap.ts), so a rebinding shows here too.
  const bindings = useBindings();
  const hasKeyboard = useHasKeyboard();
  const hint = (id: string) => hintFor(bindings, id);
  const ref = useRef<HTMLDivElement>(null);
  // Page layout: printing follows the view; every part can be printed in one go.
  const partView = useEditor((s) => s.view !== 'all');
  const manyParts = useEditor((s) => realParts(s.score.parts).filter((_, i, all) => !isGroupEnd(all, i)).length > 1);
  const hasRange = useEditor((s) => !!s.range);
  const timeline = useReview((s) => s.timeline);
  // Staves: cross-staff notes, cues and ossias work on the selected note or passage.
  const hasTarget = useEditor((s) => !!s.selection || !!s.range);
  // Drum grooves: phones have no key for ghost notes.
  const onDrums = useEditor((s) => s.score.parts.some((p) => p.id === s.selection?.partId && isPercussion(p.instrument)));
  const hasClip = useEditor((s) => !!s.clipboard);
  const reinputOn = useEditor((s) => !!s.reinput);
  const quarterKeys = useEditor((s) => s.quarterKeys);
  // Pencil marks
  const pencilOn = usePencil((s) => s.on);
  const pencilHidden = usePencil((s) => s.hidden);
  const pencilPrint = usePencil((s) => s.print);
  const partsInScore = usePencil((s) => s.partsInScore);

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  // A WAI-ARIA menu: everything in it is a menu item (group headings and notes too), reached with the arrow keys.
  const keys = useMenuKeys(open, setOpen);

  const item = (label: string, action: () => void, hint?: string, describedBy?: string) => (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="menu-item"
      aria-describedby={describedBy}
      onClick={() => {
        setOpen(false);
        action();
      }}
    >
      <span className="menu-item-icon" aria-hidden="true">
        {phoneMenuIcon(label)}
      </span>
      <span className="menu-item-label">{label}</span>
      {/* Touch screens without a keyboard: no shortcut hints, they only take room. */}
      {hint && hasKeyboard && <span className="menu-hint">{hint}</span>}
    </button>
  );
  // A note where items can't be used yet: a disabled item, so it's read out with the others.
  const note = (text: string) => (
    <p role="menuitem" aria-disabled="true" tabIndex={-1} className="menu-note">
      {text}
    </p>
  );

  // Menu groups: one open at a time; the last one opened stays open next time (this visit only).
  const [openGroup, setOpenGroupState] = useState<string | null>(lastGroup);
  const setOpenGroup = (id: string | null) => {
    lastGroup = id;
    setOpenGroupState(id);
  };
  const group = (id: string, label: string, body: React.ReactNode) => {
    const shown = openGroup === id;
    return (
      <div className={`menu-group-box${shown ? ' is-open' : ''}`} data-menu-group={id}>
        <button type="button" role="menuitem" tabIndex={-1} id={`file-menu-${id}`} className="menu-item menu-group-head" aria-expanded={shown} onClick={() => setOpenGroup(shown ? null : id)}>
          <span className="menu-item-icon" aria-hidden="true">
            {phoneMenuIcon(label)}
          </span>
          <span className="menu-item-label">{label}</span>
          <span className="menu-chevron" aria-hidden="true">{shown ? '▾' : '▸'}</span>
        </button>
        {shown && (
          <div className="menu-group-body" role="group" aria-labelledby={`file-menu-${id}`}>
            {body}
          </div>
        )}
      </div>
    );
  };
  // → opens a group from its heading, ← closes the group around the focus and goes to its heading.
  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const box = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>('[data-menu-group]');
    const id = box?.dataset.menuGroup;
    if (id && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'ArrowRight') {
        if (openGroup !== id) setOpenGroup(id);
      } else {
        setOpenGroup(null);
        box.querySelector<HTMLElement>('.menu-group-head')?.focus();
      }
      return;
    }
    keys.onMenuKeyDown(e);
  };

  return (
    <div className="menu-wrap" ref={ref}>
      <button
        ref={keys.button}
        type="button"
        className="tool"
        aria-label="File menu"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? 'file-menu' : undefined}
        onClick={() => setOpen(!open)}
        onKeyDown={keys.onButtonKeyDown}
      >
        <Icon name="menu" />
      </button>
      {open && (
        <div className="menu" role="menu" id="file-menu" aria-label="File" ref={keys.menu} onKeyDown={onMenuKeyDown}>
          {item('Scores…', onLibrary)}
          {item('New score…', onNew)}
          {item('Open file…', () => void openFile(), hint('open'))}
          {/* Phones have no Setup button in the top bar: it's here. */}
          {item('Score setup…', onSetup)}
          {item('Title page…', () => openTitlePage())}
          {item('Save as template', () => saveOpenAsTemplate(''))}
          {item('Go to bar…', openGoToBar, hint('goToBar'))}
          {/* Performance mode */}
          {item('Perform (full screen)', startPerformance, hint('perform'))}
          {/* Wide tablets: the Properties panel under the keypad (there is no View menu to hold it). */}
          {properties && item(properties.shown ? 'Hide Properties' : 'Show Properties', properties.toggle)}
          <hr />
          {embedded ? (
            note('Your scores are kept in this browser as you work. To save or export files, or print, open the app in its own tab.')
          ) : (
            <>
              {/* Not an item: it describes the Save items under it. */}
              <p className="menu-note" role="none" id="file-menu-save-note">
                Your scores are kept in this browser as you work. Save a file to keep a copy or share it.
              </p>
              {canSaveInPlace() ? (
                <>
                  {item('Save', saveFile, hint('save'), 'file-menu-save-note')}
                  {item('Save as…', saveFileAs, hint('saveAs'), 'file-menu-save-note')}
                </>
              ) : (
                item('Save a copy as a file', saveFile, hint('save'), 'file-menu-save-note')
              )}
              {item('Export…', onExport)}
              {item(partView ? 'Export part as PDF' : 'Export PDF', exportPdfView, hint('exportPdf'))}
              {canShareFiles() && item('Share…', () => openShare())}
              {item('Copy link…', () => openShare(true, 'link'))}
              {item(partView ? 'Print part…' : 'Print…', () => printScore('view'), PRINT_HINT)}
              {manyParts && item('Print all parts', () => printScore('parts'))}
            </>
          )}
          {/* The rest folds into groups, one open at a time, so the menu stays short. */}
          <hr />
          {group('edit', 'Edit and arrange', (
            <>
              {item('Select all', selectAll, hint('selectAll'))}
              {onTranspose && item('Transpose…', onTranspose)}
              {item('Find and replace…', openFindReplace, hint('findReplace'))}
              {item(hasRange ? 'Filter the passage…' : 'Filter…', openFilter, hint('filter'))}
              {item('Drum groove…', openGrooves)}
              {onDrums && item('Ghost note', () => guitarTech('ghost'))}
              {(hasTarget || reinputOn) && item(reinputOn ? 'Stop re-input' : 'Re-input pitches', toggleReinput, hint('reinput'))}
              {!hasRange && item('Harmonise…', () => openArrange('harmonise'))}
              {hasRange ? <ArrangeItems item={item} /> : note('Select a passage to explode, reduce or transform it.')}
            </>
          ))}
          {group('theory', 'Spelling and theory', (
            <>
              {item('Check part-writing', () => runCheck())}
              {item('Respell', respell, hint('respell'))}
              {item('Respell for key', respellToKey, hint('respellForKey'))}
              {item('Add note names as lyrics', noteNamesAsLyrics)}
              {/* Quarter-tones: this is also how they are found on a phone. */}
              {item(quarterKeys ? 'Hide quarter-tone keys' : 'Show quarter-tone keys', toggleQuarterKeys)}
            </>
          ))}
          {group('staves', 'Cues, ossias and cross-staff', hasTarget ? (
            <>
              {hasClip && item('Paste as cue', pasteAsCue, hint('pasteAsCue'))}
              {item('Ossia from passage', () => addOssia(true))}
              {item('Empty ossia', () => addOssia(false))}
              {item('Remove ossia', removeOssia)}
              {item('Note to staff above', () => crossStaff(-1), hint('crossStaffUp'))}
              {item('Note to staff below', () => crossStaff(1), hint('crossStaffDown'))}
            </>
          ) : note('Select a note or passage first.'))}
          {group('play', 'Mixer and video', (
            <>
              {onMixer && item('Mixer…', onMixer)}
              {onFilm && item('Video and hit points…', onFilm)}
              {/* Microphone input */}
              {item('Microphone…', openMicPanel)}
            </>
          ))}
          {group('pencil', 'Pencil marks', (
            <>
              {item(pencilOn ? 'Leave pencil mode' : 'Draw pencil marks', togglePencilMarks, hint('pencilMarks'))}
              {item(pencilHidden ? 'Show pencil marks' : 'Hide pencil marks', togglePencilHidden)}
              {!partView && item(partsInScore ? 'Hide part marks in the score' : 'Show part marks in the score', () => setPencil({ partsInScore: !partsInScore }))}
              {item(pencilPrint ? 'Print pencil marks: on' : 'Print pencil marks: off', () => setPencil({ print: !pencilPrint }))}
              {item(partView ? 'Clear pencil marks in this part' : 'Clear pencil marks in the score', clearViewMarks)}
            </>
          ))}
          {group('review', 'Versions and comments', (
            <>
              {item('Save version…', saveVersionPrompt, hint('saveVersion'))}
              {item('Versions and comments…', () => openReview('versions'))}
              {item('Add comment', addCommentHere, hint('addComment'))}
              {item(timeline ? 'Hide timeline' : 'Show timeline', toggleTimeline, hint('timeline'))}
            </>
          ))}
          <hr />
          {item('Help and shortcuts', onHelp, hint('help'))}
          {item('Take the tour', () => startTour())}
          {item('What’s new…', onNews)}
          {item('Open the example score', openExample)}
          {onKeys && hasKeyboard && item('Keyboard shortcuts…', onKeys)}
          {/* Command search */}
          {hasKeyboard && item('Search commands…', openCommandSearch, hint('commandSearch'))}
        </div>
      )}
    </div>
  );
}

/** The score's title (it opens the score library), with the unsaved-changes dot and the movement switcher. */
function TitleBlock({ onLibrary }: { onLibrary: () => void }) {
  const title = useEditor((s) => s.score.title);
  // The score's own file, and whether it has unsaved changes.
  const file = useFileStatus();
  return (
    <div className="topbar-title">
      <button type="button" className="topbar-title-btn" title={`${title || 'Untitled score'}${file ? ` (${file.name}${file.edited ? ', unsaved changes' : ''})` : ''}: show your scores`} onClick={onLibrary}>
        <span className="topbar-title-text">{title || 'Untitled score'}</span>
        {/* Saved to (or opened from) a file, and changed since: Ctrl+S writes the changes to it. */}
        {file?.edited && <span className="topbar-title-edited" role="img" aria-label={`Unsaved changes to ${file.name}`} />}
      </button>
      <MovementSwitcher />
    </div>
  );
}

/** Back to the start, play, record, tempo and practice: one rounded control. */
function Transport({ onPractice }: { onPractice: () => void }) {
  const tempo = useEditor((s) => s.score.tempo);
  const playing = useEditor((s) => s.playing);
  const practising = useEditor((s) => s.practice.loop || s.practice.metronome || s.practice.speed !== 1 || s.practice.countIn > 0);
  return (
    <div className="transport">
      <button type="button" className="tool" aria-label="Back to the start" title="Back to the start" onClick={rewind}>
        <Icon name="rewind" />
      </button>
      <button
        type="button"
        className={`tool tool-play${playing ? ' is-on' : ''}`}
        aria-label={playing ? 'Pause' : 'Play from the selected bar'}
        title={playing ? 'Pause (Space): the cursor stops where the music is, and Play carries on from there' : 'Play from the selected bar (Space)'}
        onClick={togglePlayback}
      >
        <Icon name={playing ? 'stop' : 'play'} size={22} />
      </button>
      {/* Live recording */}
      <RecordButton />
      <label className="tempo" title="Tempo: quarter notes per minute">
        <span className="glyph tempo-glyph" aria-hidden="true">
          {NOTE_GLYPHS.q}
        </span>
        <span aria-hidden="true">=</span>
        <input
          type="number"
          inputMode="numeric"
          min={20}
          max={300}
          value={tempo}
          aria-label="Tempo in quarter notes per minute"
          onChange={(e) => setMeta({ tempo: Number(e.target.value) })}
        />
      </label>
      <button
        type="button"
        className={`tool tool-practice${practising ? ' is-active' : ''}`}
        aria-label={practising ? 'Practice (settings on)' : 'Practice'}
        title="Practice: speed, loop, metronome"
        onClick={onPractice}
      >
        <Icon name="metronome" />
      </button>
    </div>
  );
}

/** Which part is shown: the full score or one instrument (only with more than one). */
function ViewSelect({ className }: { className: string }) {
  const parts = realParts(useEditor((s) => s.score.parts));
  const view = useEditor((s) => s.view);
  // One entry per instrument: a piano's two staves count once.
  const instruments = parts.filter((_, i) => !isGroupEnd(parts, i));
  if (instruments.length < 2) return null;
  return (
    <select className={className} aria-label="Show" value={view} onChange={(e) => setView(e.target.value)}>
      <option value="all">Full score</option>
      {instruments.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name} part
        </option>
      ))}
    </select>
  );
}

function Zoom({ className }: { className: string }) {
  const zoom = useEditor((s) => s.zoom);
  const bindings = useBindings();
  const zoomTip = (label: string, id: string) => (hintFor(bindings, id) ? `${label} (${hintFor(bindings, id)}, or ${isMac ? '⌘' : 'Ctrl'} + scroll)` : label);
  return (
    <div className={className}>
      <button type="button" className="tool" aria-label="Zoom out" title={zoomTip('Zoom out', 'zoomOut')} onClick={() => setZoom(zoom - 0.1)}>
        <Icon name="minus" size={18} />
      </button>
      <button type="button" className="zoom-value" aria-label={`Zoom ${Math.round(zoom * 100)}%: back to 100%`} title={zoomTip('Back to 100%', 'resetZoom')} onClick={() => setZoom(1)}>
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className="tool" aria-label="Zoom in" title={zoomTip('Zoom in', 'zoomIn')} onClick={() => setZoom(zoom + 0.1)}>
        <Icon name="plus" size={18} />
      </button>
    </div>
  );
}

function UndoRedo() {
  const canUndo = useEditor((s) => s.past.length > 0);
  const canRedo = useEditor((s) => s.future.length > 0);
  const undoKey = useKeyHint('undo');
  const redoKey = useKeyHint('redo');
  return (
    <>
      <button type="button" className="tool" aria-label="Undo" title={undoKey ? `Undo (${undoKey})` : 'Undo'} disabled={!canUndo} onClick={undo}>
        <Icon name="undo" />
      </button>
      <button type="button" className="tool" aria-label="Redo" title={redoKey ? `Redo (${redoKey})` : 'Redo'} disabled={!canRedo} onClick={redo}>
        <Icon name="redo" />
      </button>
    </>
  );
}

/** Review: versions and comments. */
function VersionsIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 7v5l3 2M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v3h3" />
    </svg>
  );
}

/** "Label (shortcut)" for a toolbar tooltip. */
const withKey = (label: string, key: string | undefined) => (key ? `${label} (${key})` : label);

/**
 * The desktop toolbar, under the menu bar. Every command is in the menus too, so it keeps only
 * what is used all the time, in order: the score's title (with room to read it), then playing,
 * then editing, what is shown, and the modes and panels. The modes and Setup carry a word beside
 * their icon on wide screens (from 1280px); every button is named in its tooltip, with the shortcut.
 * Zoom is in the status bar.
 */
function DesktopToolbar({ onLibrary, onPractice, onSetup }: Pick<TopBarProps, 'onLibrary' | 'onPractice' | 'onSetup'>) {
  const bindings = useBindings();
  const pencilOn = usePencil((s) => s.on);
  return (
    <div className="topbar topbar-desk">
      <TitleBlock onLibrary={onLibrary} />
      <Transport onPractice={onPractice} />
      <div className="tool-group" role="group" aria-label="Undo and redo">
        <UndoRedo />
      </div>
      <ViewSelect className="field" />
      <div className="tool-group" role="group" aria-label="Modes">
        <button
          type="button"
          className={`tool pencil-toggle${pencilOn ? ' is-on' : ''}`}
          aria-pressed={pencilOn}
          aria-label="Pencil marks"
          title={withKey('Pencil marks: draw on the score', hintFor(bindings, 'pencilMarks'))}
          onClick={togglePencilMarks}
        >
          <PencilMarkIcon />
          <span className="desk-label">Pencil</span>
        </button>
        <button type="button" className="tool" aria-label="Versions and comments" title="Versions, comparing and comments" onClick={() => openReview('versions')}>
          <VersionsIcon />
          <span className="desk-label">Versions</span>
        </button>
        <button type="button" className="tool" aria-label="Perform" title={withKey('Perform: the score full screen for reading on a stand', hintFor(bindings, 'perform'))} onClick={startPerformance}>
          <PerformIcon />
          <span className="desk-label">Perform</span>
        </button>
      </div>
      <div className="tool-group" role="group" aria-label="Search and setup">
        <button type="button" className="tool" aria-label="Search commands" title={withKey('Search commands', hintFor(bindings, 'commandSearch'))} onClick={openCommandSearch}>
          <Icon name="search" />
        </button>
        <button type="button" className="tool" aria-label="Score setup" title="Score setup: instruments, bars, key and time" onClick={onSetup}>
          <Icon name="gear" />
          <span className="desk-label">Setup</span>
        </button>
      </div>
    </div>
  );
}

export function TopBar({ onNew, onSetup, onHelp, onLibrary, onPractice, onTranspose, onKeys, onMixer, onFilm, sidePanel, properties }: TopBarProps) {
  const desktop = useDesktop();
  const contextOpen = useSyncExternalStore(onContextMenuChange, () => contextMenuAt() !== null, () => false);
  // Export: one dialog for every format.
  const [exporting, setExporting] = useState(false);
  const [news, setNews] = useState(false);
  // Once after an update with new features, for someone who has used the app before.
  const libraryReady = useEditor((s) => s.library !== 'starting');
  useEffect(() => {
    if (!libraryReady || !newsDue()) return;
    store.set({ notice: { text: 'Cadenza has new features since your last visit.', kind: 'info', actions: [{ label: 'See what’s new', run: () => setNews(true) }] } });
  }, [libraryReady]);
  const searching = useCommandSearchOpen();
  const app = useMemo<AppActions>(
    () => ({
      newScore: onNew,
      setup: onSetup,
      help: onHelp,
      library: onLibrary,
      practice: onPractice,
      transpose: onTranspose ?? (() => undefined),
      keys: onKeys ?? (() => undefined),
      film: onFilm ?? (() => undefined),
      mixer: onMixer ?? (() => undefined),
      exportDialog: () => setExporting(true),
      news: () => setNews(true),
      sidePanel,
      properties,
    }),
    [onNew, onSetup, onHelp, onLibrary, onPractice, onTranspose, onKeys, onFilm, onMixer, sidePanel, properties],
  );
  // Staves: ossias are not instruments.
  const parts = realParts(useEditor((s) => s.score.parts));
  const concertPitch = useEditor((s) => s.concertPitch);
  // Transposing instruments: the concert pitch switch shows when a part reads other notes than it sounds.
  const transposing = parts.some((p) => displayShift(p.instrument, true) === null && displayShift(p.instrument, false) !== null);

  const overlays = (
    <>
      {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      {news && (
        <Suspense fallback={null}>
          <NewsDialog app={app} onClose={() => setNews(false)} />
        </Suspense>
      )}
      <ShareDialogHost />
      {/* The right-click menu on the score (mouse users), fetched with the desktop chunk on first use. */}
      {contextOpen && <ScoreContextMenu app={app} />}
      {searching && (
        <Suspense fallback={null}>
          <CommandPalette app={app} />
        </Suspense>
      )}
    </>
  );

  // Desktop: a menu bar with every command, and a tidier toolbar under it.
  if (desktop) {
    return (
      <header className="desk-head">
        <MenuBar app={app} />
        <DesktopToolbar onLibrary={onLibrary} onPractice={onPractice} onSetup={onSetup} />
        {overlays}
      </header>
    );
  }

  return (
    <header className="topbar">
      <FileMenu onNew={onNew} onSetup={onSetup} onHelp={onHelp} onLibrary={onLibrary} onTranspose={onTranspose} onKeys={onKeys} onMixer={onMixer} onFilm={onFilm} onExport={() => setExporting(true)} onNews={() => setNews(true)} properties={properties} />
      {/* Score library: a Scores button (wider screens) and the title, which opens it too. */}
      <button type="button" className="tool tool-labelled lib-open" aria-label="Scores" title="Your scores" onClick={onLibrary}>
        <Icon name="library" />
        <span className="wide-only">Scores</span>
      </button>
      <TitleBlock onLibrary={onLibrary} />

      <Transport onPractice={onPractice} />

      <div className="topbar-end">
        <UndoRedo />
        <PencilToggle />
        {transposing && (
          <button
            type="button"
            className={`tool tool-labelled tool-concert wide-only${concertPitch ? ' is-on' : ''}`}
            aria-pressed={concertPitch}
            title={concertPitch ? 'Showing concert pitch: every part as it sounds' : 'Showing transposed score: parts as their players read them'}
            onClick={toggleConcertPitch}
          >
            Concert pitch
          </button>
        )}
        <ViewSelect className="field wide-only" />
        <Zoom className="zoom wide-only" />
        {/* Review: versions and comments, on wider screens */}
        <button type="button" className="tool tool-labelled wide-only review-open" aria-label="Versions and comments" title="Versions, comparing and comments" onClick={() => openReview('versions')}>
          <VersionsIcon />
          <span>Versions</span>
        </button>
        {/* Performance mode, on wider screens (the menu has it too) */}
        <button type="button" className="tool tool-labelled wide-only perf-open" aria-label="Perform" title="Perform: the score full screen for reading on a stand" onClick={startPerformance}>
          <PerformIcon />
          <span>Perform</span>
        </button>
        {/* Not on phones (it's in the File menu): their last top-bar slot goes to Record, in the transport. */}
        <button type="button" className="tool tool-labelled tool-setup" aria-label="Score setup" title="Instruments, bars, key and time" onClick={onSetup}>
          <Icon name="gear" />
          <span className="wide-only">Setup</span>
        </button>
      </div>
      {overlays}
    </header>
  );
}
