/**
 * The system clipboard: MusicXML written for other apps on copy, and music (MusicXML, ABC) read
 * from other apps on paste. Internal to the command modules; the clipboard commands are in clipboard.ts.
 */
import { keyAt, locate } from '../../model/score';
import { store } from '../store';
import type { AbcResult } from '../../io/abc';
import { clipOfScore, clipScore, type Clip } from '../../model/range';

// Bundle size: MusicXML and ABC (reading other apps' music on the clipboard) are chunks of their own,
// fetched when first used.

// --- Interop: the system clipboard (MusicXML and ABC from other apps) ---
/** The MusicXML this app last put on the system clipboard, and whether that worked. */
let lastWritten: string | null = null;
let writeFailed = false;

/** The MusicXML writer, once loaded (it is fetched while the app is idle after start). */
let musicXmlWriter: typeof import('../../io/musicxmlExport') | null = null;

function loadMusicXmlWriter(): Promise<typeof import('../../io/musicxmlExport')> {
  return import('../../io/musicxmlExport').then((m) => (musicXmlWriter = m));
}

// A copy writes the clipboard inside the key press (some browsers allow no later), so the writer is
// fetched ahead; a copy made before it has arrived writes the clipboard when it does.
if (typeof window !== 'undefined') {
  const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 1000));
  idle(() => void loadMusicXmlWriter().catch(() => undefined));
}

export function writeSystemClipboard(clip: Clip): void {
  if (musicXmlWriter) writeClipboardXml(musicXmlWriter, clip);
  else
    void loadMusicXmlWriter().then(
      (m) => writeClipboardXml(m, clip),
      () => {
        writeFailed = true;
      },
    );
}

function writeClipboardXml({ toMusicXml }: typeof import('../../io/musicxmlExport'), clip: Clip): void {
  try {
    const xml = toMusicXml(clipScore(clip));
    lastWritten = xml;
    writeFailed = !navigator.clipboard;
    void navigator.clipboard?.writeText(xml).catch(() => {
      writeFailed = true;
    });
  } catch {
    // The copy inside the app still works.
    writeFailed = true;
  }
}

export async function readSystemText(): Promise<string | null> {
  try {
    return (await navigator.clipboard?.readText()) ?? null;
  } catch {
    return null;
  }
}

/** Music on the system clipboard from another app: MusicXML or ABC. */
interface Foreign {
  clip: Clip;
  /** A whole ABC tune: it can open as a score of its own. */
  tune?: AbcResult;
  warnings: string[];
}

export async function readForeign(text: string | null): Promise<Foreign | null> {
  if (!text?.trim()) return null;
  // What this app copied comes back from its own clipboard, with nothing lost.
  if (lastWritten !== null && text.trim() === lastWritten.trim()) return null;
  try {
    if (/<score-partwise/.test(text)) {
      const { fromMusicXml } = await import('../../io/musicxmlImport');
      const { score, warnings } = fromMusicXml(text);
      return { clip: clipOfScore(score), warnings };
    }
    const { fromAbc, looksLikeAbc } = await import('../../io/abc');
    if (looksLikeAbc(text)) {
      // Notes copied without the tune's K: line are read in the key at the cursor.
      const s = store.get();
      const loc = locate(s.score, s.selection);
      const bar = s.range?.fromBar ?? loc?.measureIdx ?? 0;
      const tune = fromAbc(text, { defaultKey: keyAt(s.score, bar) });
      return { clip: clipOfScore(tune.score), tune, warnings: tune.warnings };
    }
  } catch {
    return null;
  }
  return null;
}

/** Whether the last copy could not be put on the system clipboard (so the app's own copy wins on paste). */
export function clipboardWriteFailed(): boolean {
  return writeFailed;
}
