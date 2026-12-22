import { useLayoutEffect } from 'react';
import { embedded } from '../env';
import * as cmd from '../state/commands';
import { store } from '../state/store';
import { toggleRecording } from '../state/recorder';
import { toggleMic } from '../state/micInput';
import * as review from '../state/review';
import { togglePerformance } from '../state/performance';
import { togglePencilMarks } from '../state/pencilMarks';
import { dispatch, ignoreKey, type CommandLayer } from './keymap';
import { keymap, onSequenceMiss, sequencer } from './keymapStore';
import { openCommandSearch } from './commandSearch';

/** What the keymap's commands run against (also used by the menu bar and command search). */
export function commandLayer(onHelp: () => void): CommandLayer {
  return {
    ...cmd,
    ...review,
    togglePencilMarks,
    toggleRecording,
    toggleMic,
    state: () => filteredAsRange(store.get()),
    help: onHelp,
    perform: togglePerformance,
    commandSearch: openCommandSearch,
    embedded,
  };
}

/**
 * Desktop keyboard entry, modelled on Sibelius where it has a convention.
 *
 * Every shortcut lives in the keymap (src/ui/keymap.ts: COMMANDS), where users can rebind it from
 * Help → Change shortcuts. Add new shortcuts there, not here.
 */
export function useShortcuts(onHelp: () => void): void {
  // Before the first paint: a key pressed as soon as the score shows is not lost.
  useLayoutEffect(() => {
    const layer = commandLayer(onHelp);
    onSequenceMiss((text) => store.set({ notice: { text, kind: 'info' } }));
    function onKey(e: KeyboardEvent) {
      if (dispatch(e, layer, keymap.bindings(), undefined, sequencer)) return;
      if (ignoreKey(e)) return;

      // --- Shortcuts not yet in the keymap -------------------------------------------------
      // Legacy chain, kept so a branch that added `else if` lines to the old chain merges as is:
      // paste them below (Ctrl/Alt ones above the `mod || e.altKey` line, plain keys under it),
      // then move each into COMMANDS in keymap.ts so it can be rebound and shows in Help.
      // Keys bound in the keymap never reach this chain.
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key;
      const lower = key.toLowerCase();
      let handled = true;
      void lower; // for pasted lines

      if (key === '\u0000') handled = false; // never true: an anchor for the `else if` lines below
      // (Ctrl / Alt shortcuts here)
      else if (mod || e.altKey) handled = false;
      // (plain-key shortcuts here; `lower` is the key in lower case)
      else handled = false;

      if (handled) e.preventDefault();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onHelp]);
}

// --- Filters: a filtered selection counts as a passage for Esc (clears it) and Shift + ↑ ↓ ---
function filteredAsRange(s: ReturnType<typeof store.get>): ReturnType<typeof store.get> {
  return s.filtered && !s.range ? { ...s, range: s.filtered.range } : s;
}
