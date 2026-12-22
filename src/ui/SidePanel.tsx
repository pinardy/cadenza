/**
 * Desktop layout: the docked side panel at the right of the score. The keypad, then whatever the
 * app slots in below it (Properties). It can be hidden (View > Keypad panel, or the tab at its edge)
 * and made wider or narrower by dragging its left edge.
 *
 * With a mouse (useDesktop) the keypad and Properties each scroll on their own, split by a bar that
 * drags (or takes arrow keys) to give one more room than the other, and that folds the keypad away so
 * Properties has the whole panel. Both choices are kept in this browser. Wide touch screens keep one
 * scrolling column, Properties under the keypad.
 */
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from 'react';
import { setKeypadHeight, setSidePanelWidth, toggleKeypadFolded, toggleSidePanel } from '../state/commands';
import { KEYPAD_HEIGHT_MAX, KEYPAD_HEIGHT_MIN, PROPS_HEIGHT_MIN, PROPS_HEIGHT_USUAL, SIDE_PANEL_MAX, SIDE_PANEL_MIN, SIDE_PANEL_WIDTH, store, useEditor } from '../state/store';
import { FreeTextBar } from './FreeTextEntry';
import { Icon } from './icons';
import { Keypad } from './Keypad';
import { TextEntryBar } from './lazyParts';
import { useDesktop } from './useDesktop';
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
    // The key is the splitter's: not the score's too (an arrow would also move the selection).
    e.preventDefault();
    e.stopPropagation();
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

/** The room the keypad may take: between KEYPAD_HEIGHT_MIN and all it needs, leaving Properties PROPS_HEIGHT_MIN. */
export function keypadRange(natural: number, panel: number): { min: number; max: number } {
  const max = Math.max(KEYPAD_HEIGHT_MIN, Math.min(natural, panel - PROPS_HEIGHT_MIN));
  return { min: Math.min(KEYPAD_HEIGHT_MIN, max), max };
}

/** The keypad's height until the split is dragged: all it needs, or on a short panel less, so Properties shows its first rows. */
export function usualKeypadHeight(natural: number, panel: number): number {
  const { min, max } = keypadRange(natural, panel);
  return Math.max(min, Math.min(max, panel - PROPS_HEIGHT_USUAL));
}

/** Measure an element's height as it changes (0 until measured, or where ResizeObserver is missing). */
function useHeight(ref: RefObject<HTMLElement | null>): number {
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setHeight(Math.round(el.getBoundingClientRect().height));
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return height;
}

/**
 * The bar between the keypad and Properties: drag it (or use the arrow keys) to share the panel's
 * height between them, double-click it for the usual split, and fold the keypad with its
 * button (or Enter). Folded, it is a header that brings the keypad back.
 */
function SplitBar({ height, min, max, folded }: { height: number; min: number; max: number; folded: boolean }) {
  const drag = useRef<{ y: number; h: number } | null>(null);
  const set = (h: number) => setKeypadHeight(h >= max ? KEYPAD_HEIGHT_MAX : Math.max(min, Math.round(h)));
  if (folded) {
    return (
      <div className="side-panel-split is-folded">
        <button type="button" className="side-panel-fold" aria-expanded={false} aria-controls="side-panel-keys" title="Show the keypad above Properties" onClick={() => toggleKeypadFolded(false)}>
          <Icon name="down" size={14} />
          <span>Keypad</span>
        </button>
      </div>
    );
  }
  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, h: height };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => drag.current && set(drag.current.h + e.clientY - drag.current.y);
  const up = () => {
    drag.current = null;
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 64 : 16;
    if (e.key === 'ArrowUp') set(Math.min(height, max) - step);
    else if (e.key === 'ArrowDown') set(height + step);
    else if (e.key === 'Home') set(min);
    else if (e.key === 'End') set(max);
    else if (e.key === 'Enter') toggleKeypadFolded(true);
    else return;
    // The key is the splitter's: not the score's too (an arrow would also move the selection).
    e.preventDefault();
    e.stopPropagation();
  };
  return (
    <div className="side-panel-split">
      <div
        className="side-panel-split-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Keypad height"
        aria-controls="side-panel-keys"
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.min(height, max)}
        tabIndex={0}
        title="Drag to share the panel between the keypad and Properties. Double-click for the usual split."
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={() => setKeypadHeight(null)}
        onKeyDown={key}
      />
      <button type="button" className="side-panel-fold" aria-expanded aria-controls="side-panel-keys" aria-label="Fold the keypad" title="Fold the keypad, so Properties has the whole panel" onClick={() => toggleKeypadFolded(true)}>
        <Icon name="up" size={16} />
      </button>
    </div>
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
  const desktop = useDesktop();
  if (desktop) return <SplitPanel {...{ onHelp, onTranspose, typingText, typingFree, children }} />;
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

/** The desktop side panel: the keypad above, Properties below, each scrolling on its own, split by SplitBar. */
function SplitPanel({ onHelp, onTranspose, typingText, typingFree, children }: { onHelp: () => void; onTranspose: () => void; typingText?: boolean; typingFree?: boolean; children?: ReactNode }) {
  const width = useEditor((s) => s.sidePanelWidth);
  const saved = useEditor((s) => s.keypadHeight);
  // Nothing to share the panel with when Properties is hidden: the keypad has it all.
  const split = useEditor((s) => s.properties) && !!children;
  const folded = useEditor((s) => s.keypadFolded) && split;
  const panel = useRef<HTMLElement>(null);
  const keys = useRef<HTMLDivElement>(null);
  const panelHeight = useHeight(panel);
  const natural = useHeight(keys);
  const { min, max } = keypadRange(natural, panelHeight);
  const measured = natural > 0 && panelHeight > 0;
  const height = Math.max(min, Math.min(saved ?? usualKeypadHeight(natural, panelHeight), max));
  return (
    <aside id="side-panel" className={`side-panel is-split${folded ? ' is-folded' : ''}`} aria-label="Tools" style={{ width }} ref={panel}>
      <Resizer />
      <SidePanelToggle open />
      <div id="side-panel-keys" className="side-panel-keys-pane" hidden={folded} style={split && measured ? { maxHeight: height } : undefined}>
        <div ref={keys}>
          {typingText && <TextEntryBar />}
          {typingFree && <FreeTextBar />}
          <div className="side-panel-keys" hidden={typingText || typingFree}>
            <Keypad onHelp={onHelp} onTranspose={onTranspose} />
          </div>
        </div>
      </div>
      {split && <SplitBar height={height} min={min} max={max} folded={folded} />}
      {split && <div className="side-panel-scroll side-panel-props">{children}</div>}
    </aside>
  );
}
