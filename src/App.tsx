import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { ScoreView } from './render/ScoreView';
import { closeGoToBar, closeGrooves, dismissNotice, toggleProperties, toggleSidePanel } from './state/commands';
import { useEditor } from './state/store';
import { touch } from './ui/guide';
import { Keypad } from './ui/Keypad';
import { ScoreAnnouncer } from './ui/ScoreAnnouncer';
import { Piano } from './ui/Piano';
import { Tour } from './ui/Tour';
import { TextEntryBar } from './ui/lazyParts';
import { FreeTextBar } from './ui/FreeTextEntry';
import { TopBar } from './ui/TopBar';
import { ArrangeHost } from './ui/ArrangeDialog';
import { BarDialogHost } from './ui/BarDialog';
import { TitlePageHost } from './ui/TitlePage';
import { useShortcuts } from './ui/useShortcuts';
import { DropOverlay } from './ui/DropOverlay';
import { OverlayBoundary, ScoreBoundary } from './ui/ErrorBoundary';
import { CheckPanel } from './ui/lazyParts';
import { FindReplacePanel } from './ui/lazyParts';
import { RecordingBar } from './ui/RecordPanel';
// Filters
import { FilterHost } from './ui/lazyParts';
import { PrintComments } from './ui/ReviewLayer';
import { Timeline } from './ui/lazyParts';
// Desktop layout: docked side panel and status bar
import { SidePanel, SidePanelToggle, StatusBar } from './ui/desktopParts';
import { useLayout } from './ui/useLayout';
// The lazily loaded parts below show behind small shells that read only whether they are open.
import { useMic } from './state/micInput';
import { usePerformance } from './state/performance';
import { usePlayAlong } from './state/playAlongView';
import { useReview } from './state/review';
import { useVideo } from './state/video';

// Bundle size: dialogs, sheets and panels that are not on screen at first load come in chunks of
// their own, fetched when first opened (the service worker precaches them for offline use).
const NewScoreDialog = lazy(() => import('./ui/Dialogs').then((m) => ({ default: m.NewScoreDialog })));
const HelpDialog = lazy(() => import('./ui/HelpDialog').then((m) => ({ default: m.HelpDialog })));
const SetupPanel = lazy(() => import('./ui/SetupPanel').then((m) => ({ default: m.SetupPanel })));
const LibrarySheet = lazy(() => import('./ui/LibrarySheet').then((m) => ({ default: m.LibrarySheet })));
const PracticePanel = lazy(() => import('./ui/PracticePanel').then((m) => ({ default: m.PracticePanel })));
const MixerPanel = lazy(() => import('./ui/MixerPanel').then((m) => ({ default: m.MixerPanel })));
const TransposeDialog = lazy(() => import('./ui/TransposeDialog').then((m) => ({ default: m.TransposeDialog })));
const KeysDialog = lazy(() => import('./ui/KeysDialog').then((m) => ({ default: m.KeysDialog })));
const FilmDialog = lazy(() => import('./ui/FilmDialog').then((m) => ({ default: m.FilmDialog })));
const VideoPanel = lazy(() => import('./ui/VideoPanel').then((m) => ({ default: m.VideoPanel })));
// Microphone input
const MicBar = lazy(() => import('./ui/MicPanel').then((m) => ({ default: m.MicBar })));
const MicSheet = lazy(() => import('./ui/MicPanel').then((m) => ({ default: m.MicSheet })));
// Play-along practice
const PlayAlongBar = lazy(() => import('./ui/PlayAlongPanel').then((m) => ({ default: m.PlayAlongBar })));
// Performance mode
const PerformanceView = lazy(() => import('./ui/PerformanceView').then((m) => ({ default: m.PerformanceView })));
// Go to bar
const GrooveDialog = lazy(() => import('./ui/GrooveDialog').then((m) => ({ default: m.GrooveDialog })));
const GoToBarDialog = lazy(() => import('./ui/GoToBarDialog').then((m) => ({ default: m.GoToBarDialog })));
// Properties panel (desktop, and wide tablets): a chunk of its own, since phones never show it.
const PropertiesPanel = lazy(() => import('./ui/PropertiesPanel').then((m) => ({ default: m.PropertiesPanel })));
// Review: versions, comments, timeline
const CompareBar = lazy(() => import('./ui/VersionsSheet').then((m) => ({ default: m.CompareBar })));
const ReviewOverlays = lazy(() => import('./ui/VersionsSheet').then((m) => ({ default: m.ReviewOverlays })));

function VideoShell({ onSettings }: { onSettings: () => void }) {
  const video = useVideo();
  return video.url && video.shown ? <VideoPanel onSettings={onSettings} /> : null;
}

function MicBarShell() {
  // Playing along shows its own bar.
  const mic = useMic();
  return mic.phase !== 'off' && mic.running !== 'along' ? <MicBar /> : null;
}

function PlayAlongShell() {
  return usePlayAlong((v) => v.phase !== 'off') ? <PlayAlongBar /> : null;
}

function MicSheetShell() {
  return useMic().panel ? <MicSheet /> : null;
}

function PerformanceShell() {
  return usePerformance((s) => s.on) ? <PerformanceView /> : null;
}

function GrooveShell() {
  const open = useEditor((s) => s.grooveDialog);
  return (
    <OverlayBoundary resetKey={open} onError={closeGrooves}>
      {open && <GrooveDialog />}
    </OverlayBoundary>
  );
}

function GoToBarShell() {
  const open = useEditor((s) => s.goToBarDialog);
  return (
    <OverlayBoundary resetKey={open} onError={closeGoToBar}>
      {open && <GoToBarDialog />}
    </OverlayBoundary>
  );
}

function CompareShell() {
  return useReview((s) => !!s.compare) ? <CompareBar /> : null;
}

function ReviewShell() {
  return useReview((s) => !!(s.sheet || s.naming || s.preview)) ? <ReviewOverlays /> : null;
}

type Overlay = 'none' | 'new' | 'setup' | 'help' | 'library' | 'practice' | 'transpose' | 'keys' | 'mixer' | 'film';

function Notice() {
  const notice = useEditor((s) => s.notice);
  useEffect(() => {
    if (!notice || notice.kind === 'error' || (notice.actions?.length && !notice.brief)) return;
    const timer = window.setTimeout(dismissNotice, notice.brief ? 10000 : 7000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  if (!notice) return null;
  return (
    <div className={`notice notice-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}>
      <span>{notice.text}</span>
      {notice.actions?.map((a, i) => (
        <button
          key={a.label}
          type="button"
          className={i === 0 && !notice.brief ? 'btn btn-primary notice-action' : 'btn notice-action'}
          onClick={() => {
            dismissNotice();
            a.run();
          }}
        >
          {a.label}
        </button>
      ))}
      {!(notice.kind === 'error' && notice.actions?.length) && (
        <button type="button" className="link" onClick={dismissNotice}>
          Dismiss
        </button>
      )}
    </div>
  );
}

/** The page's heading, for screen readers: the score's title on the page is a field, not a heading. */
function ScoreHeading() {
  const title = useEditor((s) => s.score.title);
  return <h1 className="visually-hidden">Cadenza — {title || 'Untitled score'}</h1>;
}

const DOCK_KEY = 'cadenza:dock-collapsed';

function loadCollapsed(): boolean {
  try {
    return localStorage.getItem(DOCK_KEY) === '1';
  } catch {
    return false;
  }
}

export function App() {
  const [overlay, setOverlay] = useState<Overlay>('none');
  // Phones (on their side or upright): the keypad and piano fold down to a slim bar (src/styles/text.css).
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const collapse = useCallback((on: boolean) => {
    setCollapsed(on);
    try {
      localStorage.setItem(DOCK_KEY, on ? '1' : '0');
    } catch {
      // Private mode: the choice lasts for this visit.
    }
  }, []);
  const showPiano = useEditor((s) => s.showPiano);
  // On touch screens, typing lyrics or chords swaps the keypad for a text bar above the on-screen keyboard.
  const typingText = useEditor((s) => !!s.textEntry) && touch;
  // Text leftovers: staff and system text are typed in a bar of their own on touch screens.
  const typingFree = useEditor((s) => !!s.freeEntry) && touch;
  const close = useCallback(() => setOverlay('none'), []);
  const help = useCallback(() => setOverlay('help'), []);
  const transpose = useCallback(() => setOverlay('transpose'), []);
  const keys = useCallback(() => setOverlay('keys'), []);
  const film = useCallback(() => setOverlay('film'), []);
  useShortcuts(help);
  const setOpenPractice = useCallback(() => setOverlay('practice'), []);
  const mixer = useCallback(() => setOverlay('mixer'), []);
  // --- Desktop layout: the score column with the piano under it, the docked side panel and the status bar ---
  const layout = useLayout();
  const desktop = layout === 'desktop';
  // Wide touch screens (an iPad held sideways): the docked side panel too, with Properties at touch size, but no status bar.
  const docked = layout !== 'phone';
  const sidePanel = useEditor((s) => s.sidePanel);

  const stage = (
    <main className="stage">
      <ScoreHeading />
      <ScoreBoundary>
        <ScoreView />
      </ScoreBoundary>
      <ScoreAnnouncer />
      <Notice />
      <Tour />
      {/* Theory tools: the part-writing check, beside the score */}
      <CheckPanel />
      <FindReplacePanel />
      <RecordingBar />
      {/* Microphone input */}
      <Suspense fallback={null}>
        <MicBarShell />
        <PlayAlongShell />
        <CompareShell />
      </Suspense>
    </main>
  );

  const properties = useEditor((s) => s.properties);
  const colourVoices = useEditor((s) => s.colourVoices);
  const sidePanelMenu = useMemo(() => ({ shown: sidePanel, toggle: () => toggleSidePanel() }), [sidePanel]);
  const propertiesMenu = useMemo(() => ({ shown: properties, toggle: () => toggleProperties() }), [properties]);

  return (
    <div className={colourVoices ? 'app colour-voices' : 'app'}>
      <TopBar
        onNew={() => setOverlay('new')}
        onSetup={() => setOverlay('setup')}
        onHelp={help}
        onLibrary={() => setOverlay('library')}
        onPractice={setOpenPractice}
        onTranspose={transpose}
        onKeys={keys}
        onFilm={film}
        onMixer={mixer}
        sidePanel={docked ? sidePanelMenu : undefined}
        properties={docked ? propertiesMenu : undefined}
      />
      <Timeline />
      <PrintComments />
      {docked ? (
        <>
          <div className={desktop ? 'workspace' : 'workspace is-wide'}>
            <div className="score-column">
              {stage}
              {showPiano && <Piano />}
            </div>
            {sidePanel ? (
              <SidePanel onHelp={help} onTranspose={transpose} typingText={typingText} typingFree={typingFree}>
                <Suspense fallback={null}>
                  <PropertiesPanel onTranspose={transpose} touchLayout={!desktop} />
                </Suspense>
              </SidePanel>
            ) : (
              <SidePanelToggle open={false} />
            )}
          </div>
          {desktop && <StatusBar />}
        </>
      ) : (
        <>
          {stage}
          <footer className={collapsed ? 'dock is-collapsed' : 'dock'}>
            <div className="dock-keys" hidden={typingText || typingFree}>
              <Keypad onHelp={help} onTranspose={transpose} collapsed={collapsed} onCollapse={collapse} />
              {showPiano && <Piano />}
            </div>
            {typingText && <TextEntryBar />}
            {typingFree && <FreeTextBar />}
          </footer>
        </>
      )}
      <OverlayBoundary resetKey={overlay} onError={close}>
        {overlay === 'new' && <NewScoreDialog onClose={close} />}
        {overlay === 'setup' && <SetupPanel onClose={close} onMixer={mixer} />}
        {overlay === 'help' && <HelpDialog onClose={close} onKeys={keys} />}
        {overlay === 'library' && <LibrarySheet onClose={close} onNew={() => setOverlay('new')} />}
        {overlay === 'practice' && <PracticePanel onClose={close} onMixer={mixer} />}
        {overlay === 'mixer' && <MixerPanel onClose={close} />}
        {overlay === 'transpose' && <TransposeDialog onClose={close} />}
      </OverlayBoundary>
      <ArrangeHost />
      <BarDialogHost />
      <TitlePageHost />
      <FilterHost />
      <GrooveShell />
      <GoToBarShell />
      <OverlayBoundary resetKey={overlay} onError={close}>
        {overlay === 'keys' && <KeysDialog onClose={close} />}
        {overlay === 'film' && <FilmDialog onClose={close} />}
        <VideoShell onSettings={film} />
        <ReviewShell />
        <MicSheetShell />
      </OverlayBoundary>
      <DropOverlay />
      <Suspense fallback={null}>
        <PerformanceShell />
      </Suspense>
    </div>
  );
}
