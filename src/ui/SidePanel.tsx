/**
 * Desktop layout: the docked side panel at the right of the score. The keypad, then whatever the
 * app slots in below it (Properties). It scrolls on its own, can be hidden (View > Keypad panel, or
 * the tab at its edge) and made wider or narrower by dragging its left edge.
 */
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { setSidePanelWidth, toggleSidePanel } from '../state/commands';
import { SIDE_PANEL_MAX, SIDE_PANEL_MIN, SIDE_PANEL_WIDTH, store, useEditor } from '../state/store';
import { FreeTextBar } from './FreeTextEntry';
import { Icon } from './icons';
import { Keypad } from './Keypad';
import { TextEntryBar } from './lazyParts';
import { usePanelKeyboard } from './usePanelKeyboard';

/** The tab at the panel's edge that hides it, or (with the panel hidden) brings it back. */
export function SidePanelToggle({ open }: { open: boolean }) {
  const label = open ? 'Hide the keypad panel' : 'Show the keypad panel';
  return (
    <button type="button" className={`side-panel-toggle${open ? '' : ' is-closed'}`} aria-expanded={open} aria-controls="side-panel" aria-label={label} title={label} onClick={toggleSidePanel}>
      <Icon name={open ? 'right' : 'left'} size={14} />
    </button>
  );
}

/** Drag (or arrow keys) to change the panel's width. */
function Resizer() {
  const width = useEditor((s) => s.sidePanelWidth);
  const drag = useRef<{ x: number; w: number } | null>(null);
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, w: store.get().sidePanelWidth };
  };
  // The panel is on the right: dragging its edge leftwards makes it wider.
  const move = (e: PointerEvent<HTMLDivElement>) => drag.current && setSidePanelWidth(drag.current.w + drag.current.x - e.clientX);
  const up = () => {
    drag.current = null;
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 40 : 10;
    if (e.key === 'ArrowLeft') setSidePanelWidth(width + step);
    else if (e.key === 'ArrowRight') setSidePanelWidth(width - step);
    else if (e.key === 'Home') setSidePanelWidth(SIDE_PANEL_WIDTH);
    else return;
    e.preventDefault();
  };
  return (
    <div
      className="side-panel-resize"
      role="separator"
      aria-orientation="vertical"
      aria-label="Keypad panel width"
      aria-valuemin={SIDE_PANEL_MIN}
      aria-valuemax={SIDE_PANEL_MAX}
      aria-valuenow={width}
      tabIndex={0}
      title="Drag to resize. Double-click for the usual width."
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={() => setSidePanelWidth(SIDE_PANEL_WIDTH)}
      onKeyDown={key}
    />
  );
}

export function SidePanel({
  onHelp,
  onTranspose,
  typingText,
  typingFree,
  children,
}: {
  onHelp: () => void;
  onTranspose: () => void;
  /** Touch-screen text bars (a touch laptop): they take the keypad's place at the top of the panel. */
  typingText?: boolean;
  typingFree?: boolean;
  /** Below the keypad: Properties. */
  children?: ReactNode;
}) {
  const width = useEditor((s) => s.sidePanelWidth);
  const scroll = useRef<HTMLDivElement>(null);
  usePanelKeyboard(scroll);
  return (
    <aside id="side-panel" className="side-panel" aria-label="Tools" style={{ width }}>
      <Resizer />
      <SidePanelToggle open />
      <div className="side-panel-scroll" ref={scroll}>
        {typingText && <TextEntryBar />}
        {typingFree && <FreeTextBar />}
        <div className="side-panel-keys" hidden={typingText || typingFree}>
          <Keypad onHelp={onHelp} onTranspose={onTranspose} />
        </div>
        {children}
      </div>
    </aside>
  );
}
