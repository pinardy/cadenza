/**
 * Share a score as a link: the whole score travels in the link's fragment, so nothing is uploaded
 * (there is no server) and the fragment never leaves the browser that opens it.
 *
 *   https://…/cadenza/#score=1.<base64url of the deflated score file>
 *
 * The score is what Save writes (the score's JSON, with no undo history or versions), deflated and
 * written in the URL-safe base64 alphabet. The `1.` is the link format's version: a link in a format
 * this build does not know is turned down with a message rather than misread.
 *
 * A link is untrusted input. Reading one checks its size before and while it is unpacked, and the
 * score goes through the same validation and migration as an opened score file (parseNative).
 *
 * Bundle size: this module (with fflate's deflate) is loaded with the Share dialog, or when the app
 * is opened with a link (src/state/launch.ts).
 */
import { deflateSync, Inflate, strToU8 } from 'fflate';
import type { Score } from '../model/types';
import { NewerFormatError, scoreText } from '../model/format';
import { parseNative } from './files';

/** The fragment's key: `#score=…`. */
export const SHARE_LINK_KEY = 'score';
/** The link format written now. */
export const SHARE_LINK_VERSION = 1;
/** Past this many characters, some apps (chat and mail apps, QR codes) cut a link short: the dialog warns. */
export const SHARE_LINK_WARN_LENGTH = 8_000;
/** Past this many characters no link is made: browsers and apps get unreliable, and a file is the better way. */
export const SHARE_LINK_MAX_LENGTH = 100_000;
/** The most a link may unpack to (bytes of score JSON): a guard against a link made to exhaust memory. */
export const SHARE_LINK_MAX_SCORE_BYTES = 16 * 1024 * 1024;

export type ShareLinkSize = 'ok' | 'long' | 'tooLong';

export interface ShareLink {
  /** The whole link. Not to be used when `size` is 'tooLong'. */
  url: string;
  /** Its length in characters. */
  length: number;
  size: ShareLinkSize;
}

/** Why a link could not be read: `message` is fit to show. */
export class ShareLinkError extends Error {
  constructor(
    message: string,
    readonly reason: 'version' | 'damaged' | 'tooBig' | 'notAScore',
  ) {
    super(message);
    this.name = 'ShareLinkError';
  }
}

const DAMAGED = 'This link is damaged or was cut short, so its score could not be opened. Ask for the link again, or for the score as a file.';
const NEWER = 'This link was made with a newer version of Cadenza. Update the app (reload it while online), then open the link again.';
const TOO_BIG = 'The score in this link is too big to open from a link. Ask for the score as a file instead.';

// --- base64url (RFC 4648 §5, no padding) ---

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  // In pieces: String.fromCharCode takes only so many arguments.
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  // A length of 1 mod 4 is never whole bytes: the link was cut.
  if (!/^[A-Za-z0-9_-]+$/.test(text) || text.length % 4 === 1) throw new ShareLinkError(DAMAGED, 'damaged');
  let binary: string;
  try {
    binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  } catch {
    throw new ShareLinkError(DAMAGED, 'damaged');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Unpack, stopping as soon as the output passes the limit (rather than after making all of it). */
function inflateWithin(data: Uint8Array, limit: number): Uint8Array {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const inflate = new Inflate((chunk) => {
    size += chunk.length;
    if (size > limit) throw new ShareLinkError(TOO_BIG, 'tooBig');
    chunks.push(chunk);
  });
  try {
    // In pieces, so the limit is checked as the output grows.
    for (let i = 0; i < data.length; i += 4096) inflate.push(data.subarray(i, i + 4096), i + 4096 >= data.length);
  } catch (err) {
    if (err instanceof ShareLinkError) throw err;
    throw new ShareLinkError(DAMAGED, 'damaged');
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

// --- Writing ---

/** The fragment for a score, without the `#`: `score=1.<data>`. */
export function scoreFragment(score: Score): string {
  // The same text Save writes to a Cadenza file.
  const packed = deflateSync(strToU8(scoreText(score)), { level: 9 });
  return `${SHARE_LINK_KEY}=${SHARE_LINK_VERSION}.${toBase64Url(packed)}`;
}

/** How a link of this length fares. */
export function linkSize(length: number): ShareLinkSize {
  if (length > SHARE_LINK_MAX_LENGTH) return 'tooLong';
  return length > SHARE_LINK_WARN_LENGTH ? 'long' : 'ok';
}

/**
 * The link for a score. `page` is the app's own address (location.href): its query and fragment are
 * dropped, its path kept, so the link works wherever the app is served from (a sub-path too).
 */
export function scoreLink(score: Score, page: string): ShareLink {
  const base = page.replace(/[?#].*$/, '');
  const url = `${base}#${scoreFragment(score)}`;
  return { url, length: url.length, size: linkSize(url.length) };
}

// --- Reading ---

/** The `score=` value in a fragment (with or without its `#`) or a whole link; null when there is none. */
function fragmentValue(link: string): string | null {
  const hash = link.includes('#') ? link.slice(link.indexOf('#') + 1) : link;
  for (const part of hash.split('&')) {
    if (part.startsWith(`${SHARE_LINK_KEY}=`)) return part.slice(SHARE_LINK_KEY.length + 1);
  }
  return null;
}

/** Whether a fragment (location.hash) or link carries a score. */
export function hasScoreLink(link: string): boolean {
  return fragmentValue(link) !== null;
}

/**
 * The score in a link or fragment. Throws a ShareLinkError (with a message to show) when the link is
 * damaged, cut short, too big, from a newer format, or does not hold a valid score.
 */
export function readScoreLink(link: string): Score {
  const value = fragmentValue(link)?.trim();
  if (!value) throw new ShareLinkError(DAMAGED, 'damaged');
  const dot = value.indexOf('.');
  const version = dot > 0 ? value.slice(0, dot) : '';
  if (!/^\d+$/.test(version)) throw new ShareLinkError(DAMAGED, 'damaged');
  if (Number(version) !== SHARE_LINK_VERSION) throw new ShareLinkError(NEWER, 'version');
  const data = value.slice(dot + 1);
  if (data.length > SHARE_LINK_MAX_LENGTH) throw new ShareLinkError(TOO_BIG, 'tooBig');
  const bytes = inflateWithin(fromBase64Url(data), SHARE_LINK_MAX_SCORE_BYTES);
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ShareLinkError(DAMAGED, 'damaged');
  }
  try {
    JSON.parse(text);
  } catch {
    throw new ShareLinkError(DAMAGED, 'damaged');
  }
  try {
    return parseNative(text);
  } catch (err) {
    if (err instanceof NewerFormatError) throw new ShareLinkError(NEWER, 'version');
    const why = err instanceof Error ? err.message.replace(/^This (score )?file/, 'It') : '';
    throw new ShareLinkError(`This link does not hold a score Cadenza can open.${why ? ` ${why}` : ''}`, 'notAScore');
  }
}
