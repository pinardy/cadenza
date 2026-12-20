/**
 * Share: hand a file to the system share sheet (Web Share API with files), or download it where this
 * browser cannot share that kind of file. Browsers differ in what they share: Chrome takes PDF and
 * MP3 but not MusicXML or MIDI; desktop Firefox shares no files at all.
 */
import { download } from './files';

export interface ShareableFile {
  name: string;
  data: string | Uint8Array;
  mime: string;
}

type ShareNavigator = Pick<Navigator, 'share' | 'canShare'>;

const nav = (): Partial<ShareNavigator> | undefined => (typeof navigator === 'undefined' ? undefined : navigator);

function asFile(f: ShareableFile): File {
  return new File([f.data as BlobPart], f.name, { type: f.mime });
}

/** Whether this browser can share a file of this name and type. */
export function canShareFile(name: string, mime: string): boolean {
  const n = nav();
  if (typeof n?.share !== 'function' || typeof n.canShare !== 'function') return false;
  try {
    return n.canShare({ files: [new File([''], name, { type: mime })] });
  } catch {
    return false;
  }
}

/** Whether this browser can share files at all (a PDF, which every browser that shares files takes). */
export function canShareFiles(): boolean {
  return canShareFile('score.pdf', 'application/pdf');
}

export type ShareResult = 'shared' | 'cancelled' | 'downloaded';

/**
 * Share the file, or download it where it cannot be shared (or sharing fails). Call it straight from
 * a click: the browser opens the share sheet only within a user gesture, so nothing is awaited first.
 * Closing the share sheet is not an error ('cancelled').
 */
export async function shareOrDownload(f: ShareableFile, title?: string): Promise<ShareResult> {
  const n = nav();
  if (n?.share && canShareFile(f.name, f.mime)) {
    try {
      await n.share({ files: [asFile(f)], title });
      return 'shared';
    } catch (err) {
      if ((err as { name?: string } | null)?.name === 'AbortError') return 'cancelled';
      // Not allowed now (the gesture ran out) or the share target failed: keep the file anyway.
    }
  }
  download(f.name, f.data, f.mime);
  return 'downloaded';
}

// --- Links (src/io/shareLink.ts makes them) ---

/** Whether this browser has a share sheet that takes a link. */
export function canShareLinks(): boolean {
  return typeof nav()?.share === 'function';
}

/** Hand a link to the share sheet. Call it straight from a click. 'failed' when the sheet would not take it. */
export async function shareLinkUrl(url: string, title?: string): Promise<'shared' | 'cancelled' | 'failed'> {
  try {
    await nav()?.share?.({ url, title });
    return 'shared';
  } catch (err) {
    return (err as { name?: string } | null)?.name === 'AbortError' ? 'cancelled' : 'failed';
  }
}

/** Copy text to the clipboard. Call it straight from a click. False when the browser would not. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard API (an insecure page, an old browser) or it was refused: the older way.
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.setAttribute('readonly', '');
  area.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(area);
  area.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    area.remove();
  }
}
