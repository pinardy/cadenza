import { clearRange, copySelection, cutSelection, deleteRange, paste } from '../state/commands';
import { useEffect, useRef, useState } from 'react';
import { addOssia, crossStaff, pasteAsCue } from '../state/commands';
import { canCross } from '../model/staves';
import { useEditor } from '../state/store';
import { ArrangeItems } from './ArrangeDialog';
import { touch } from './guide';
// Filters
import { openFilter } from '../state/commands';
// Re-input pitches
import { startReinput } from '../state/commands';
import { FilterBar } from './lazyParts';
import { useMenuKeys } from './menuKeys';

/** Actions for a selected passage. It sits at the top of the keypad, so it never covers the score. */
export function RangeBar({ onTranspose }: { onTranspose: () => void }) {
  const range = useEditor((s) => s.range);
  // Arrange: a menu of Explode, Reduce and Transform over the passage.
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const arrangeRef = useRef<HTMLDivElement>(null);
  const arrangeKeys = useMenuKeys(arrangeOpen, setArrangeOpen);
  useEffect(() => {
    if (!arrangeOpen) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !arrangeRef.current?.contains(e.target as Node)) setArrangeOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [arrangeOpen]);
  // Staves: Paste as cue once something is copied; cross-staff buttons on a piano.
  const hasClip = useEditor((s) => !!s.clipboard);
  const piano = useEditor((s) => !!s.range && s.range.partIds.some((id) => canCross(s.score, id)));
  // Filters: a filtered selection takes the passage bar's place.
  const filtered = useEditor((s) => !!s.filtered);
  if (!range) return filtered ? <FilterBar /> : null;
  const menuItem = (label: string, action: () => void, keys?: string) => (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="menu-item"
      onClick={() => {
        setArrangeOpen(false);
        action();
      }}
    >
      <span>{label}</span>
      {keys && !touch && <span className="menu-hint">{keys}</span>}
    </button>
  );
  const hint = (keys: string) => (touch ? undefined : keys);
  const button = (label: string, action: () => void, keys?: string, extra = '') => (
    <button type="button" className={`range-btn${extra}`} title={keys ? `${label} (${keys})` : label} onClick={action}>
      {label}
    </button>
  );
  return (
    <div className="range-bar" role="toolbar" aria-label="Selected passage">
      {button('Copy', copySelection, hint('Ctrl C'))}
      {button('Cut', cutSelection, hint('Ctrl X'))}
      {button('Paste', () => void paste(), hint('Ctrl V'))}
      {button('Transpose…', onTranspose, undefined, ' is-wide')}
      <div className="range-arrange" ref={arrangeRef}>
        <button
          ref={arrangeKeys.button}
          type="button"
          className="range-btn"
          aria-haspopup="menu"
          aria-expanded={arrangeOpen}
          title="Explode, reduce or transform the passage"
          onClick={() => setArrangeOpen(!arrangeOpen)}
          onKeyDown={arrangeKeys.onButtonKeyDown}
        >
          Arrange
        </button>
        {arrangeOpen && (
          <div className="menu range-arrange-menu" role="menu" aria-label="Arrange" ref={arrangeKeys.menu} onKeyDown={arrangeKeys.onMenuKeyDown}>
            <ArrangeItems item={menuItem} />
          </div>
        )}
      </div>
      {hasClip && (
        <button type="button" className="range-btn" title={touch ? 'Paste as cue' : 'Paste as cue (Ctrl Shift Alt V)'} aria-label="Paste as cue" onClick={pasteAsCue}>
          Cue
        </button>
      )}
      {button('Ossia', () => addOssia(true))}
      {button('Filter…', openFilter, hint('Ctrl Shift Alt F'))}
      {button('Re-input', startReinput, hint('Ctrl Shift I'))}
      {piano && button('Staff ↑', () => crossStaff(-1), hint('Ctrl Shift ↑'))}
      {piano && button('Staff ↓', () => crossStaff(1), hint('Ctrl Shift ↓'))}
      {button('Delete', deleteRange, hint('Del'))}
      {button('Clear', clearRange, hint('Esc'), ' is-quiet')}
    </div>
  );
}
