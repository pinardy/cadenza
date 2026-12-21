import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { embedded } from '../env';
import { normalizeGliss } from '../model/gliss';
import { instrumentParts } from '../model/score';
import { normalizeSpans } from '../model/spans';
import type { Score } from '../model/types';
import { engrave } from '../render/engrave';
import { openExample, openFile } from '../state/commands';
import { editedAgo, instrumentSummary, orderRecords, SCORE_SORTS, searchRecords, type ScoreRecord, type ScoreSort } from '../state/library';
import {
  backupScores,
  deleteScore,
  duplicateScore,
  exportScore,
  listScores,
  onLibraryChange,
  openScoreById,
  renameScore,
  restoreMessage,
  restoreScore,
  restoreScores,
  type Removed,
} from '../state/scores';
import { pickFile } from '../io/files';
import { formatBytes, storageUse } from '../state/persistence';
import { linkFolder, reconnectFolder, startFolderSync, syncFolderNow, unlinkFolder, useFolderStatus } from '../state/folderLink';
import { store, useEditor } from '../state/store';
import { Icon } from './icons';
import { Modal } from './Modal';
// Performance mode: setlists
import { SetlistsTab } from './SetlistsTab';

/** Show search and sort above the list once it holds more scores than this. */
const LIST_TOOLS_FROM = 6;
const THUMB_BARS = 2;

// --- Thumbnails: the first bars of the top instrument, drawn once per saved version -------------

const thumbs = new Map<string, string>();
/** The open score before its first save has no edit time; its thumbnail is keyed by the score object instead. */
const liveKeys = new WeakMap<Score, string>();
let liveCount = 0;

function thumbKey(record: ScoreRecord, live: boolean): string {
  if (!live) return `${record.id}:${record.updatedAt}`;
  let key = liveKeys.get(record.score);
  if (!key) liveKeys.set(record.score, (key = `live:${++liveCount}`));
  return key;
}

function thumbScore(score: Score): Score {
  const bars = Math.min(THUMB_BARS, score.bars.length);
  const top = instrumentParts(score.parts, score.parts[0].id);
  const trimmed: Score = {
    ...score,
    bars: score.bars.slice(0, bars),
    parts: top.map((p) => ({
      ...p,
      measures: p.measures.slice(0, bars).map((m) => ({ ...m, events: m.events.map((e) => ({ ...e, lyric: undefined, chordSymbol: undefined })) })),
    })),
  };
  return normalizeGliss(normalizeSpans(trimmed));
}

function Thumb({ record, live = false }: { record: ScoreRecord; live?: boolean }) {
  const key = thumbKey(record, live);
  const [svg, setSvg] = useState(() => thumbs.get(key) ?? null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (thumbs.has(key)) return setSvg(thumbs.get(key) ?? null);
    let cancelled = false;
    // Draw when the card scrolls into view, a moment later, so opening the sheet stays quick.
    const draw = () => {
      if (cancelled) return;
      const host = document.createElement('div');
      host.className = 'lib-thumb-host';
      document.body.appendChild(host);
      try {
        const score = thumbScore(record.score);
        engrave(host, score, { width: 150, zoom: 0.45, visible: score.parts.map((p) => p.id) });
        const out = host.querySelector('svg');
        thumbs.set(key, out ? out.outerHTML : '');
      } catch {
        thumbs.set(key, '');
      } finally {
        host.remove();
      }
      setSvg(thumbs.get(key) ?? '');
    };
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      const t = window.setTimeout(draw, 30);
      return () => {
        cancelled = true;
        window.clearTimeout(t);
      };
    }
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        io.disconnect();
        window.setTimeout(draw, 30);
      }
    });
    io.observe(el);
    return () => {
      cancelled = true;
      io.disconnect();
    };
  }, [key, record.score]);

  return <div ref={ref} className="lib-thumb" aria-hidden="true" dangerouslySetInnerHTML={svg ? { __html: svg } : undefined} />;
}

// --- One score in the list ----------------------------------------------------------------------

interface CardProps {
  record: ScoreRecord;
  isOpen: boolean;
  /** The open score has no record until its first edit. */
  unsaved?: boolean;
  libraryOn: boolean;
  expanded: boolean;
  onToggle: () => void;
  onOpen: () => void;
  onRename: (title: string) => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function ScoreCard({ record, isOpen, unsaved, libraryOn, expanded, onToggle, onOpen, onRename, onDuplicate, onDelete }: CardProps) {
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(record.title);
  const title = record.title.trim() || 'Untitled score';

  const submit = (e: FormEvent) => {
    e.preventDefault();
    setRenaming(false);
    if (draft.trim() !== record.title) onRename(draft.trim());
  };

  return (
    <li className={`lib-card${isOpen ? ' is-open' : ''}`}>
      <button type="button" className="lib-main" onClick={onOpen} aria-label={isOpen ? `${title} (open now)` : `Open ${title}`}>
        <Thumb record={record} live={unsaved} />
        <span className="lib-text">
          <span className="lib-title">{title}</span>
          {record.composer && <span className="lib-line">{record.composer}</span>}
          <span className="lib-line">{instrumentSummary(record.score)}</span>
          <span className="lib-line lib-when">
            {isOpen && <span className="lib-badge">Open</span>}
            {unsaved ? (libraryOn ? 'Not edited yet' : 'Kept in this browser') : editedAgo(record.updatedAt)}
          </span>
        </span>
      </button>
      <button type="button" className="tool tool-light lib-more" aria-label={`More for ${title}`} aria-expanded={expanded} onClick={onToggle}>
        <Icon name="more" />
      </button>
      {expanded && !renaming && (
        <div className="lib-actions" role="group" aria-label={`Actions for ${title}`}>
          <button
            type="button"
            className="btn"
            onClick={() => {
              setDraft(record.title);
              setRenaming(true);
            }}
          >
            Rename
          </button>
          {libraryOn && !unsaved && (
            <button type="button" className="btn" onClick={onDuplicate}>
              Duplicate
            </button>
          )}
          {!embedded && (
            <>
              <button type="button" className="btn" onClick={() => void exportScore(record.score, 'file')}>
                Save file
              </button>
              <button type="button" className="btn" onClick={() => void exportScore(record.score, 'musicxml')}>
                Export MusicXML
              </button>
            </>
          )}
          {libraryOn && !unsaved && (
            <button type="button" className="btn btn-danger" onClick={onDelete}>
              Delete
            </button>
          )}
        </div>
      )}
      {renaming && (
        <form className="lib-rename" onSubmit={submit}>
          <input
            className="field grow"
            aria-label="Title"
            value={draft}
            placeholder="Untitled score"
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setRenaming(false);
              }
            }}
          />
          <button type="submit" className="btn btn-primary">
            Rename
          </button>
        </form>
      )}
    </li>
  );
}

// --- The sheet ----------------------------------------------------------------------------------

export function LibrarySheet({ onClose, onNew }: { onClose: () => void; onNew: () => void }) {
  const libraryState = useEditor((s) => s.library);
  const scoreId = useEditor((s) => s.scoreId);
  const openScore = useEditor((s) => s.score);
  const [records, setRecords] = useState<ScoreRecord[] | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<ScoreSort>('recent');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Removed | null>(null);
  const on = libraryState === 'on';
  // Performance mode: the sheet has a Setlists tab beside the scores (when the library is on).
  const [tab, setTab] = useState<'scores' | 'setlists'>('scores');

  const refresh = useCallback(async () => setRecords(await listScores()), []);
  useEffect(() => {
    void refresh();
  }, [refresh, libraryState]);
  // Another tab saved, renamed or deleted a score: the list follows at once.
  useEffect(() => onLibraryChange(() => void refresh()), [refresh]);

  // How much the browser holds for the app, and whether it keeps it when space runs low.
  const [use, setUse] = useState<{ usage: number; kept: boolean } | null>(null);
  useEffect(() => {
    void storageUse().then(setUse);
  }, [records]);

  // --- The library kept in a folder (only where the browser can write to folders) ---
  const folder = useFolderStatus();
  useEffect(() => {
    if (on) void startFolderSync();
  }, [on]);

  // --- Backup and restore ---
  const [backupNote, setBackupNote] = useState<{ text: string; error?: boolean } | null>(null);
  const backup = async () => {
    const n = await backupScores();
    setBackupNote({ text: `Saved a backup of ${n} score${n === 1 ? '' : 's'}. Open it on the other device with Restore from backup.` });
  };
  const restore = async () => {
    const file = await pickFile('.json,application/json');
    if (!file) return;
    try {
      setBackupNote({ text: restoreMessage(await restoreScores(await file.text())) });
      await refresh();
    } catch (err) {
      setBackupNote({ text: err instanceof Error ? err.message : 'This backup could not be read.', error: true });
    }
  };

  // The "Deleted. Undo" bar stays for a while, then the delete is final.
  useEffect(() => {
    if (!removed) return;
    const t = window.setTimeout(() => setRemoved(null), 8000);
    return () => window.clearTimeout(t);
  }, [removed]);

  const open = async (id: string) => {
    if (id !== scoreId) await openScoreById(id);
    onClose();
  };

  const importFile = async () => {
    const before = store.get().score;
    await openFile();
    if (store.get().score !== before) onClose();
  };

  const all = records ?? [];
  // The open score shows even before its first save (and always when the library is off).
  const openRecord: ScoreRecord | null =
    scoreId && all.some((r) => r.id === scoreId)
      ? null
      : { id: scoreId ?? 'open', title: openScore.title, composer: openScore.composer, createdAt: 0, updatedAt: 0, score: openScore };
  const listed = openRecord ? [openRecord, ...all] : all;
  const tools = listed.length > LIST_TOOLS_FROM;
  // The open score, before its first save, stays at the top whatever the order.
  const ordered = tools && sort !== 'recent' ? (openRecord ? [openRecord, ...orderRecords(all, sort)] : orderRecords(all, sort)) : listed;
  const shown = tools ? searchRecords(ordered, query) : ordered;

  return (
    <Modal title="Scores" onClose={onClose} kind="sheet">
      {on && (
        <div className="ver-tabs lib-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === 'scores'} className={`ver-tab${tab === 'scores' ? ' is-on' : ''}`} onClick={() => setTab('scores')}>
            Scores
          </button>
          <button type="button" role="tab" aria-selected={tab === 'setlists'} className={`ver-tab${tab === 'setlists' ? ' is-on' : ''}`} onClick={() => setTab('setlists')}>
            Setlists
          </button>
        </div>
      )}
      {on && tab === 'setlists' && <SetlistsTab records={all} onPerform={onClose} />}
      <div className="lib-scores" hidden={on && tab === 'setlists'}>
      <div className="lib-head">
        <button type="button" className="btn btn-primary" onClick={onNew}>
          New score
        </button>
        <button type="button" className="btn" onClick={() => void importFile()}>
          Import file
        </button>
      </div>
      {libraryState === 'off' && (
        <p className="setup-note lib-off">This browser is not keeping a score library here (a private window or an embedded page), so only the open score is kept.</p>
      )}
      {tools && (
        <div className="lib-tools" role="search">
          <input
            className="field lib-search"
            type="search"
            placeholder="Search scores"
            aria-label="Search scores"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <label className="lib-sort">
            <span className="visually-hidden">Sort scores</span>
            <select className="field" value={sort} onChange={(e) => setSort(e.target.value as ScoreSort)}>
              {SCORE_SORTS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {records !== null && (
        <ul className="lib-list" aria-label="Your scores">
          {shown.map((r) => (
            <ScoreCard
              key={r.id}
              record={r}
              isOpen={r === openRecord || r.id === scoreId}
              unsaved={r === openRecord}
              libraryOn={on}
              expanded={expanded === r.id}
              onToggle={() => setExpanded(expanded === r.id ? null : r.id)}
              onOpen={() => void open(r.id)}
              onRename={(title) => void renameScore(r.id, title).then(refresh)}
              onDuplicate={() =>
                void duplicateScore(r.id).then(async (copy) => {
                  await refresh();
                  if (copy) setExpanded(copy.id);
                })
              }
              onDelete={() =>
                void deleteScore(r.id).then(async (gone) => {
                  setExpanded(null);
                  if (gone) setRemoved(gone);
                  await refresh();
                })
              }
            />
          ))}
        </ul>
      )}
      {shown.length === 0 && query && <p className="setup-note lib-empty">No scores match “{query}”.</p>}
      {on && all.length === 0 && records !== null && (
        <p className="setup-note lib-empty">
          Scores you write, import or create are kept here, in this browser.{' '}
          <button
            type="button"
            className="link"
            onClick={() => {
              openExample();
              onClose();
            }}
          >
            Open the example score
          </button>{' '}
          to try it.
        </p>
      )}
      {on && (
        <footer className="lib-foot" aria-label="Storage and backup">
          <p className="lib-foot-note">
            {folder.folder ? <>Kept in this browser and in the folder “{folder.folder}”</> : 'Kept in this browser only'}
            {use && <> · <span title="Scores, the offline app and sounds">{formatBytes(use.usage)} used</span></>}.{' '}
            {folder.folder
              ? 'Deleting a score here leaves its file in the folder, and deleting a file leaves the score here.'
              : use && !use.kept
                ? 'The browser may clear it when space runs low, so back up now and then.'
                : 'Back up to move scores to another device.'}
          </p>
          {folder.supported && folder.folder && folder.needsPermission && (
            <p className="lib-foot-note lib-foot-ask">
              The browser needs your go-ahead to use the folder again.{' '}
              <button type="button" className="btn btn-small" onClick={() => void reconnectFolder()}>
                Reconnect folder
              </button>
            </p>
          )}
          <div className="lib-foot-actions">
            {!embedded && (
              <button type="button" className="btn btn-small" onClick={() => void backup()}>
                Back up all scores
              </button>
            )}
            <button type="button" className="btn btn-small" onClick={() => void restore()}>
              Restore from backup
            </button>
            {folder.supported && !embedded && !folder.folder && (
              <button type="button" className="btn btn-small" title="One file per score, in a folder you choose (for example inside Dropbox or iCloud Drive)" onClick={() => void linkFolder()}>
                Keep scores in a folder…
              </button>
            )}
            {folder.supported && folder.folder && (
              <>
                {!folder.needsPermission && (
                  <button type="button" className="btn btn-small" aria-busy={folder.busy} onClick={() => void syncFolderNow()}>
                    Sync now
                  </button>
                )}
                <button type="button" className="btn btn-small" onClick={() => void unlinkFolder()}>
                  Stop using the folder
                </button>
              </>
            )}
          </div>
          {folder.note && (
            <p className={folder.note.error ? 'form-error' : 'lib-foot-note'} role={folder.note.error ? 'alert' : 'status'}>
              {folder.note.text}
            </p>
          )}
          {backupNote && (
            <p className={backupNote.error ? 'form-error' : 'lib-foot-note'} role={backupNote.error ? 'alert' : 'status'}>
              {backupNote.text}
            </p>
          )}
        </footer>
      )}
      {removed && (
        <div className="lib-toast" role="status">
          <span>Deleted “{removed.record.title.trim() || 'Untitled score'}”.</span>
          <button
            type="button"
            className="link"
            onClick={() => {
              const back = removed;
              setRemoved(null);
              void restoreScore(back).then(refresh);
            }}
          >
            Undo
          </button>
        </div>
      )}
      </div>
    </Modal>
  );
}
