/** Drum groove…: what the dialog (src/ui/GrooveDialog.tsx) does. Loaded with it. */
import { player } from '../audio/player';
import { DEFAULT_PRACTICE } from '../audio/practice';
import { fillGroove, type GrooveOptions, type GrooveSpot } from '../model/grooveFill';
import type { Score } from '../model/types';
import { applyRange, stopPlayback, visiblePartIds } from './commands/shared';
import { store } from './store';

/** Loop a preview score from its first bar until stopHearing(), as written, whatever the practice settings are. `onFail`: the sound could not start. */
export function hear(preview: Score, onFail: () => void): void {
  stopPlayback();
  player.play(preview, 0, () => undefined, onFail, { ...DEFAULT_PRACTICE, loop: true, loopFrom: 0, loopTo: preview.bars.length - 1 });
}

export function stopHearing(): void {
  player.stop();
}

/** Write the groove (one undo step) and leave its bars selected. False when nothing was written. */
export function writeGroove(spot: GrooveSpot, opts: GrooveOptions): boolean {
  const s = store.get();
  const done = fillGroove(s.score, spot, opts);
  if (!done || !applyRange(done.score, done.range)) return false;
  // The bars just written must be on screen.
  if (!visiblePartIds(store.get()).includes(spot.partId)) store.set({ view: 'all' });
  return true;
}
