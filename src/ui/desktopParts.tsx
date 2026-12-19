/**
 * Bundle size: the desktop layout's menu bar, side panel and status bar come in a chunk of their own
 * (src/ui/desktopChunk.ts). main.tsx fetches it before the first paint when the desktop layout
 * applies, so they show on that paint; a window that grows into the desktop layout later shows
 * same-sized placeholders for the moment it takes.
 */
import { useEditor } from '../state/store';
import { preloadable } from './preloadable';

const chunk = () => import('./desktopChunk');

export const MenuBar = preloadable(
  () => chunk().then((m) => m.MenuBar),
  () => <div className="menubar" />,
);

export const StatusBar = preloadable(
  () => chunk().then((m) => m.StatusBar),
  () => <footer className="status-bar" aria-label="Status" />,
);

function SidePanelPlaceholder() {
  const width = useEditor((s) => s.sidePanelWidth);
  return <aside className="side-panel" style={{ width }} />;
}

export const SidePanel = preloadable(
  () => chunk().then((m) => m.SidePanel),
  () => <SidePanelPlaceholder />,
);

/** The right-click menu: rendered only while open, so a phone never fetches it. */
export const ScoreContextMenu = preloadable(() => chunk().then((m) => m.ScoreContextMenu));

export const SidePanelToggle = preloadable(() => chunk().then((m) => m.SidePanelToggle));

/** Fetch the desktop chrome (all of it is in one chunk). */
export function preloadDesktop(): Promise<unknown> {
  return Promise.all([MenuBar.preload(), StatusBar.preload(), SidePanel.preload(), SidePanelToggle.preload()]);
}
