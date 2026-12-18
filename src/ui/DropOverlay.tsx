import { useEffect, useState } from 'react';
import { carriesFiles, openDropped } from '../io/drop';
import { openScoreFile } from '../state/commands';
import { restoreMessage, restoreScores } from '../state/scores';
import { store } from '../state/store';

/** Drag score files onto the window to open them: a "Drop to open" overlay shows while they are over it. */
export function DropOverlay() {
  const [over, setOver] = useState(false);

  useEffect(() => {
    // dragenter and dragleave fire for every element crossed: count them.
    let depth = 0;
    const enter = (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer?.types)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const overHandler = (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer?.types)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const leave = (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer?.types)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!carriesFiles(e.dataTransfer?.types)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (!files.length) return;
      void openDropped(files, {
        openScore: openScoreFile,
        restore: async (text) => restoreMessage(await restoreScores(text)),
        notify: (text, kind = 'info') => store.set({ notice: { text, kind } }),
      });
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragover', overHandler);
    window.addEventListener('dragleave', leave);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragover', overHandler);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('drop', drop);
    };
  }, []);

  if (!over) return null;
  return (
    <div className="drop-overlay" role="status">
      <div className="drop-overlay-card">
        Drop to open
        <small>MusicXML, MIDI, ABC, PDF or Cadenza files open as new scores</small>
      </div>
    </div>
  );
}
