/**
 * Undo history kept across reloads: one record per library score, in IndexedDB beside the library
 * (a database of its own, 'cadenza-history', so the scores database keeps its version).
 * No React and no editor state here; src/state/scores.ts saves and restores it.
 *
 * How it is stored. In memory the undo snapshots share almost everything: an edit replaces one
 * measure (and the arrays above it), so 200 snapshots cost little more than one score. JSON would
 * write every snapshot out in full. So each snapshot is cut into pieces — the score's top level
 * (without its parts), each part's header (without its measures), and each measure — and every
 * distinct piece is kept once, as JSON text, in a shared table (`chunks`). A snapshot is then a few
 * indexes into that table. Pieces are matched by their text, not by object identity, so the record
 * stays small after a reload too, and restoring rebuilds the sharing (one object per piece).
 * This is simpler and sturdier than diffs between consecutive snapshots: any snapshot can be
 * rebuilt on its own, and a damaged one is never needed to read the next.
 *
 * Size cap: a record holds at most HISTORY_MAX_CHARS characters of JSON (about 8 MB). The steps
 * farthest from the present are left out first, so a huge score keeps fewer undo steps across a
 * reload (all of them stay undoable until then).
 */
import { parseNative } from '../io/files';
import { migrateLayouts } from '../model/layouts';
import type { Score, Selection } from '../model/types';
import type { Snapshot } from './store';

export const HISTORY_MAX_CHARS = 4_000_000;

/** One snapshot: the score's top-level chunk, each part as [header chunk, measure chunks], and the selection. */
export interface StoredSnap {
  s: number;
  p: [number, number[]][];
  sel: Selection | null;
}

export interface StoredHistory {
  /** The library id of the score. */
  id: string;
  format: 1;
  /** When it was written (milliseconds since 1970). */
  at: number;
  chunks: string[];
  /** The score as it was when the history was saved: the history only fits that score. */
  present: StoredSnap;
  /** Oldest first, as in the editor. */
  past: StoredSnap[];
  /** Next first, as in the editor. */
  future: StoredSnap[];
}

export interface History {
  present: Snapshot;
  past: Snapshot[];
  future: Snapshot[];
}

// --- Encoding ---------------------------------------------------------------------------------

/** The JSON text of each piece, by object: scores are immutable, so unchanged pieces are not stringified again. */
const texts = new WeakMap<object, string>();

function textOf(obj: object, make: () => string): string {
  let t = texts.get(obj);
  if (t === undefined) {
    t = make();
    texts.set(obj, t);
  }
  return t;
}

/** The history in its stored form, the steps nearest the present first until `maxChars` is reached. */
export function encodeHistory(id: string, history: History, maxChars = HISTORY_MAX_CHARS, now = Date.now()): StoredHistory {
  const chunks: string[] = [];
  const index = new Map<string, number>();
  let size = 0;
  const chunk = (text: string): number => {
    let i = index.get(text);
    if (i === undefined) {
      i = chunks.length;
      chunks.push(text);
      index.set(text, i);
      size += text.length + 3;
    }
    return i;
  };
  const encode = (snap: Snapshot): StoredSnap => {
    const { score } = snap;
    // `parts: 0` keeps the key where it was, so the rebuilt score has its keys in the same order.
    const s = chunk(textOf(score, () => JSON.stringify({ ...score, parts: 0 })));
    const p = score.parts.map((part): [number, number[]] => {
      size += 8 + part.measures.length * 6;
      return [chunk(textOf(part, () => JSON.stringify({ ...part, measures: 0 }))), part.measures.map((m) => chunk(textOf(m, () => JSON.stringify(m))))];
    });
    size += 24 + (snap.selection ? JSON.stringify(snap.selection).length : 4);
    return { s, p, sel: snap.selection ?? null };
  };
  /** Encode a step, or leave it out (and everything it added to the table) when it does not fit. */
  const tryEncode = (snap: Snapshot): StoredSnap | null => {
    const mark = { chunks: chunks.length, size };
    const out = encode(snap);
    if (size <= maxChars) return out;
    for (const text of chunks.splice(mark.chunks)) index.delete(text);
    size = mark.size;
    return null;
  };
  const present = encode(history.present);
  const past: StoredSnap[] = [];
  const future: StoredSnap[] = [];
  let pastOpen = true;
  let futureOpen = true;
  for (let k = 0; pastOpen || futureOpen; k++) {
    if (pastOpen) {
      const snap = history.past[history.past.length - 1 - k];
      const out = snap && tryEncode(snap);
      if (out) past.unshift(out);
      else pastOpen = false;
    }
    if (futureOpen) {
      const snap = history.future[k];
      const out = snap && tryEncode(snap);
      if (out) future.push(out);
      else futureOpen = false;
    }
  }
  return { id, format: 1, at: now, chunks, present, past, future };
}

// --- Decoding ---------------------------------------------------------------------------------

const isIndex = (n: unknown, length: number): n is number => Number.isInteger(n) && (n as number) >= 0 && (n as number) < length;

function cleanSelection(sel: unknown): Selection | null {
  if (sel === null || sel === undefined) return null;
  const s = sel as Partial<Selection>;
  if (typeof s !== 'object' || typeof s.partId !== 'string' || typeof s.eventId !== 'string') throw new Error('Bad selection.');
  if (s.grace !== undefined && typeof s.grace !== 'string') throw new Error('Bad selection.');
  return { partId: s.partId, eventId: s.eventId, ...(s.grace !== undefined ? { grace: s.grace } : {}) };
}

/**
 * Rebuild a stored history. Every snapshot is checked with the score file parser (parseNative);
 * anything damaged or unexpected and the whole history is dropped (null): undo then starts afresh.
 */
export function decodeHistory(raw: unknown, check: (json: string) => Score = parseNative): History | null {
  try {
    const h = raw as Partial<StoredHistory> | null;
    if (!h || h.format !== 1 || !Array.isArray(h.chunks) || !h.present || !Array.isArray(h.past) || !Array.isArray(h.future)) return null;
    const chunks = h.chunks;
    if (!chunks.every((c) => typeof c === 'string')) return null;
    const parsed = new Map<number, unknown>();
    const value = (i: unknown): unknown => {
      if (!isIndex(i, chunks.length)) throw new Error('Bad index.');
      if (!parsed.has(i)) parsed.set(i, JSON.parse(chunks[i]));
      return parsed.get(i);
    };
    // Identical pieces become one object again, as they were in memory.
    const parts = new Map<string, unknown>();
    const scores = new Map<string, Score>();
    const rebuild = (snap: StoredSnap): Snapshot => {
      if (!snap || typeof snap !== 'object' || !Array.isArray(snap.p)) throw new Error('Bad snapshot.');
      const key = JSON.stringify([snap.s, snap.p]);
      let score = scores.get(key);
      if (!score) {
        const top = value(snap.s) as Record<string, unknown>;
        if (!top || typeof top !== 'object' || Array.isArray(top)) throw new Error('Bad score.');
        const built = {
          ...top,
          parts: snap.p.map((entry) => {
            if (!Array.isArray(entry) || !Array.isArray(entry[1])) throw new Error('Bad part.');
            const partKey = JSON.stringify(entry);
            if (!parts.has(partKey)) {
              const head = value(entry[0]) as Record<string, unknown>;
              if (!head || typeof head !== 'object' || Array.isArray(head)) throw new Error('Bad part.');
              parts.set(partKey, { ...head, measures: entry[1].map(value) });
            }
            return parts.get(partKey);
          }),
        } as unknown as Score;
        check(JSON.stringify(built));
        score = migrateLayouts(built);
        scores.set(key, score);
      }
      return { score, selection: cleanSelection(snap.sel) };
    };
    return { present: rebuild(h.present), past: h.past.map(rebuild), future: h.future.map(rebuild) };
  } catch {
    return null;
  }
}

/**
 * The history to use with `current`, the score as it is now (from its record): the stored one
 * when its present is that same score. A score renamed since (from the Scores sheet) keeps its
 * history, the rename becoming one more step to undo. Anything else (another tab's version, a
 * restored backup): null, and the history is dropped.
 */
export function fitHistory(history: History, current: Score, selection: Selection | null): { past: Snapshot[]; future: Snapshot[] } | null {
  const now = JSON.stringify(current);
  const head = history.present.score;
  if (JSON.stringify(head) === now) return { past: history.past, future: history.future };
  if (head.title !== current.title && JSON.stringify({ ...head, title: current.title }) === now) {
    return { past: [...history.past, { score: head, selection: history.present.selection ?? selection }], future: [] };
  }
  return null;
}

// --- Backends ---------------------------------------------------------------------------------

/** Where histories live: IndexedDB in the app, a Map in tests. */
export interface HistoryBackend {
  get(id: string): Promise<StoredHistory | undefined>;
  put(history: StoredHistory): Promise<void>;
  delete(id: string): Promise<void>;
}

export function memoryHistories(): HistoryBackend & { map: Map<string, StoredHistory> } {
  const map = new Map<string, StoredHistory>();
  const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  return {
    map,
    get: async (id) => {
      const h = map.get(id);
      return h && copy(h);
    },
    put: async (h) => {
      map.set(h.id, copy(h));
    },
    delete: async (id) => {
      map.delete(id);
    },
  };
}

const HISTORY_DB = 'cadenza-history';
const HISTORY_STORE = 'histories';

/** Open the IndexedDB histories. Rejects where IndexedDB is missing or blocked. */
export async function indexedDbHistories(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<HistoryBackend> {
  if (!factory) throw new Error('IndexedDB is not available.');
  const open = factory.open(HISTORY_DB, 1);
  open.onupgradeneeded = () => {
    if (!open.result.objectStoreNames.contains(HISTORY_STORE)) open.result.createObjectStore(HISTORY_STORE, { keyPath: 'id' });
  };
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
    open.onblocked = () => reject(new Error('IndexedDB is blocked.'));
  });
  const run = <T>(mode: IDBTransactionMode, body: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    new Promise((resolve, reject) => {
      const tx = db.transaction(HISTORY_STORE, mode);
      const req = body(tx.objectStore(HISTORY_STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      // Commit at once rather than at the end of the task: a write made as the page goes away still lands.
      tx.commit?.();
    });
  return {
    get: (id) => run('readonly', (s) => s.get(id) as IDBRequest<StoredHistory | undefined>),
    put: async (h) => {
      await run('readwrite', (s) => s.put(h));
    },
    delete: async (id) => {
      await run('readwrite', (s) => s.delete(id));
    },
  };
}
