/**
 * Setlists: ordered lists of library scores to perform one after another. Pure data and changes;
 * src/state/library.ts keeps them (IndexedDB, backups, tab sync).
 */

export interface SetlistEntry {
  /** Its own id, so the same score can be in a setlist twice. */
  id: string;
  /** The library record of the score. */
  scoreId: string;
  /** A part to show (its id), or none for the full score. */
  view?: string;
}

export interface Setlist {
  id: string;
  name: string;
  entries: SetlistEntry[];
  /** Milliseconds since 1970. */
  createdAt: number;
  updatedAt: number;
}

export function makeSetlist(id: string, name: string, now: number, scoreIds: string[] = [], entryId: () => string = () => id): Setlist {
  return { id, name: name.trim() || 'Setlist', entries: scoreIds.map((scoreId) => ({ id: entryId(), scoreId })), createdAt: now, updatedAt: now };
}

const touched = (list: Setlist, now: number, patch: Partial<Setlist>): Setlist => ({ ...list, ...patch, updatedAt: Math.max(now, list.updatedAt + 1) });

export function renameSetlist(list: Setlist, name: string, now: number): Setlist {
  return touched(list, now, { name: name.trim() || 'Setlist' });
}

/** Add a score at the end (or at `at`). */
export function addEntry(list: Setlist, entry: SetlistEntry, now: number, at = list.entries.length): Setlist {
  const entries = [...list.entries];
  entries.splice(Math.max(0, Math.min(entries.length, at)), 0, entry);
  return touched(list, now, { entries });
}

export function removeEntry(list: Setlist, entryId: string, now: number): Setlist {
  return touched(list, now, { entries: list.entries.filter((e) => e.id !== entryId) });
}

/** Move an entry to another place in the list (clamped to the list). */
export function moveEntry(list: Setlist, entryId: string, to: number, now: number): Setlist {
  const from = list.entries.findIndex((e) => e.id === entryId);
  if (from < 0) return list;
  const entries = [...list.entries];
  const [entry] = entries.splice(from, 1);
  const at = Math.max(0, Math.min(entries.length, to));
  if (at === from) return list;
  entries.splice(at, 0, entry);
  return touched(list, now, { entries });
}

/** Show a part of the entry's score (or the full score with no view). */
export function setEntryView(list: Setlist, entryId: string, view: string | undefined, now: number): Setlist {
  return touched(list, now, {
    entries: list.entries.map((e) => {
      if (e.id !== entryId) return e;
      const next: SetlistEntry = { id: e.id, scoreId: e.scoreId };
      if (view && view !== 'all') next.view = view;
      return next;
    }),
  });
}

/** Entries whose score is still in the library, in order. */
export function playableEntries(list: Setlist, has: (scoreId: string) => boolean): SetlistEntry[] {
  return list.entries.filter((e) => has(e.scoreId));
}

/** The next (dir 1) or previous (dir -1) entry index whose score can be opened, or null. */
export function stepEntry(list: Setlist, index: number, dir: 1 | -1, has: (scoreId: string) => boolean): number | null {
  for (let i = index + dir; i >= 0 && i < list.entries.length; i += dir) if (has(list.entries[i].scoreId)) return i;
  return null;
}

/** Setlists by name, then newest first. */
export function sortSetlists(lists: Setlist[]): Setlist[] {
  return [...lists].sort((a, b) => a.name.localeCompare(b.name) || b.updatedAt - a.updatedAt);
}

/** "2 of 5 · Sunday service". */
export function setlistPosition(list: Setlist, index: number): string {
  return `${index + 1} of ${list.entries.length} · ${list.name}`;
}

/** A setlist read from a file (a backup): null when it is not one. Bad entries are left out. */
export function cleanSetlist(raw: unknown): Setlist | null {
  const d = raw as Partial<Setlist> | null;
  if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id) return null;
  const entries: SetlistEntry[] = [];
  for (const e of Array.isArray(d.entries) ? (d.entries as Partial<SetlistEntry>[]) : []) {
    if (!e || typeof e.id !== 'string' || typeof e.scoreId !== 'string' || !e.scoreId) continue;
    const entry: SetlistEntry = { id: e.id, scoreId: e.scoreId };
    if (typeof e.view === 'string' && e.view && e.view !== 'all') entry.view = e.view;
    entries.push(entry);
  }
  const updatedAt = Number(d.updatedAt) || 0;
  return {
    id: d.id,
    name: typeof d.name === 'string' && d.name.trim() ? d.name : 'Setlist',
    entries,
    createdAt: Number(d.createdAt) || updatedAt,
    updatedAt,
  };
}

/** Restoring a backup: a setlist already here is replaced only by a more recently changed copy. */
export function setlistVerdict(existing: Setlist | undefined, incoming: Setlist): 'add' | 'replace' | 'skip' {
  if (!existing) return 'add';
  return incoming.updatedAt > existing.updatedAt ? 'replace' : 'skip';
}
