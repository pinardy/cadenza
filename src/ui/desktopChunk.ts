/**
 * Bundle size: the desktop-only chrome (and the right-click menu), one chunk fetched only on a desktop layout
 * or wide tablet, or at the first right-click (see
 * src/ui/desktopParts.tsx). Phones and tablets never load it.
 */
export { MenuBar } from './MenuBar';
export { ScoreContextMenu } from './ContextMenu';
export { SidePanel, SidePanelToggle } from './SidePanel';
export { StatusBar } from './StatusBar';
