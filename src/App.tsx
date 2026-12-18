import { useCallback, useEffect, useState } from 'react';
import { ScoreView } from './render/ScoreView';
import { dismissNotice } from './state/commands';
import { useEditor } from './state/store';
import { HelpDialog, NewScoreDialog } from './ui/Dialogs';
import { touch } from './ui/guide';
import { Keypad } from './ui/Keypad';
import { ScoreAnnouncer } from './ui/ScoreAnnouncer';
import { KeysDialog } from './ui/KeysDialog';
import { LibrarySheet } from './ui/LibrarySheet';
import { Piano } from './ui/Piano';
import { PracticePanel } from './ui/PracticePanel';
import { MixerPanel } from './ui/MixerPanel';
import { SetupPanel } from './ui/SetupPanel';
import { TextEntryBar } from './ui/TextEntry';
import { FreeTextBar } from './ui/FreeTextEntry';
import { TopBar } from './ui/TopBar';
import { TransposeDialog } from './ui/TransposeDialog';
import { ArrangeHost } from './ui/ArrangeDialog';
import { useShortcuts } from './ui/useShortcuts';
import { DropOverlay } from './ui/DropOverlay';
import { CheckPanel } from './ui/CheckPanel';
import { RecordingBar } from './ui/RecordPanel';
import { MicBar, MicSheet } from './ui/MicPanel';
import { VideoPanel } from './ui/VideoPanel';
import { FilmDialog } from './ui/FilmDialog';
// Performance mode
import { PerformanceView } from './ui/PerformanceView';
// Filters
import { FilterHost } from './ui/FilterDialog';

// Review: versions, comments, timeline
import { CompareBar, ReviewOverlays } from './ui/VersionsSheet';
import { PrintComments } from './ui/ReviewLayer';
import { Timeline } from './ui/Timeline';

type Overlay = 'none' | 'new' | 'setup' | 'help' | 'library' | 'practice' | 'transpose' | 'keys' | 'mixer' | 'film';

function Notice() {
  const notice = useEditor((s) => s.notice);
  useEffect(() => {
    if (!notice || notice.kind === 'error' || notice.actions?.length) return;
    const timer = window.setTimeout(dismissNotice, 7000);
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
          className={i === 0 ? 'btn btn-primary notice-action' : 'btn notice-action'}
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

export function App() {
  const [overlay, setOverlay] = useState<Overlay>('none');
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

  return (
    <div className="app">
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
      />
      <Timeline />
      <main className="stage">
        <ScoreView />
        <ScoreAnnouncer />
        <Notice />
        {/* Theory tools: the part-writing check, beside the score */}
        <CheckPanel />
        <RecordingBar />
        {/* Microphone input */}
        <MicBar />
        <CompareBar />
      </main>
      <PrintComments />
      <footer className="dock">
        <div className="dock-keys" hidden={typingText || typingFree}>
          <Keypad onHelp={help} onTranspose={transpose} />
          {showPiano && <Piano />}
        </div>
        {typingText && <TextEntryBar />}
        {typingFree && <FreeTextBar />}
      </footer>
      {overlay === 'new' && <NewScoreDialog onClose={close} />}
      {overlay === 'setup' && <SetupPanel onClose={close} onMixer={mixer} />}
      {overlay === 'help' && <HelpDialog onClose={close} onKeys={keys} />}
      {overlay === 'library' && <LibrarySheet onClose={close} onNew={() => setOverlay('new')} />}
      {overlay === 'practice' && <PracticePanel onClose={close} onMixer={mixer} />}
      {overlay === 'mixer' && <MixerPanel onClose={close} />}
      {overlay === 'transpose' && <TransposeDialog onClose={close} />}
      <ArrangeHost />
      <FilterHost />
      {overlay === 'keys' && <KeysDialog onClose={close} />}
      {overlay === 'film' && <FilmDialog onClose={close} />}
      <VideoPanel onSettings={film} />
      <ReviewOverlays />
      <MicSheet />
      <DropOverlay />
      <PerformanceView />
    </div>
  );
}
