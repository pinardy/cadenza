/**
 * Performance mode: the Setlists tab of the Scores sheet. A setlist is an ordered list of library
 * scores (each in the full score or one part) to perform one after another; see src/model/setlists.ts.
 */
import { useCallback, useEffect, useState } from 'react';
import { isGroupEnd } from '../model/score';
import { addEntry, makeSetlist, moveEntry, removeEntry, renameSetlist, setEntryView, type Setlist } from '../model/setlists';
import { realParts } from '../model/staves';
import { newId, type ScoreRecord } from '../state/library';
import { performSetlist } from '../state/performance';
import { deleteSetlist, listSetlists, onLibraryChange, saveSetlist } from '../state/scores';
import { Icon } from './icons';

/** One entry per instrument (a piano's two staves count once). */
function instrumentsOf(record: ScoreRecord): { id: string; name: string }[] {
  const parts = realParts(record.score.parts);
  return parts.filter((_, i) => !isGroupEnd(parts, i)).map((p) => ({ id: p.id, name: p.name || 'Instrument' }));
}

const titleOf = (r: ScoreRecord | undefined) => (r ? r.title.trim() || 'Untitled score' : 'Score no longer in your library');

export function SetlistsTab({ records, onPerform }: { records: ScoreRecord[]; onPerform: () => void }) {
  const [lists, setLists] = useState<Setlist[] | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Setlist | null>(null);
  const byId = new Map(records.map((r) => [r.id, r]));

  const refresh = useCallback(async () => setLists(await listSetlists()), []);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  // Another tab changed a setlist (or a restore brought some): the list follows.
  useEffect(() => onLibraryChange(() => void refresh()), [refresh]);
  useEffect(() => {
    if (!removed) return;
    const t = window.setTimeout(() => setRemoved(null), 8000);
    return () => window.clearTimeout(t);
  }, [removed]);

  const change = async (list: Setlist) => {
    // Show the change at once; the store catches up.
    setLists((all) => all && all.map((l) => (l.id === list.id ? list : l)));
    await saveSetlist(list);
  };

  const create = async () => {
    const n = (lists?.length ?? 0) + 1;
    const list = makeSetlist(newId(), `Setlist ${n}`, Date.now());
    await saveSetlist(list);
    await refresh();
    setExpanded(list.id);
  };

  const perform = async (list: Setlist, index = 0) => {
    if (await performSetlist(list, index)) onPerform();
  };

  return (
    <div className="setlists">
      <div className="lib-head">
        <button type="button" className="btn btn-primary" onClick={() => void create()}>
          New setlist
        </button>
      </div>
      {lists !== null && lists.length === 0 && (
        <p className="setup-note lib-empty">A setlist is a list of your scores in the order you play them. In performance mode the last page of one score turns to the first page of the next.</p>
      )}
      <ul className="set-list" aria-label="Your setlists">
        {lists?.map((list) => {
          const open = expanded === list.id;
          const count = list.entries.length;
          return (
            <li key={list.id} className={`set-card${open ? ' is-open' : ''}`}>
              <div className="set-top">
                <button type="button" className="set-name" aria-expanded={open} onClick={() => setExpanded(open ? null : list.id)}>
                  <span className="lib-title">{list.name}</span>
                  <span className="lib-line">
                    {count} score{count === 1 ? '' : 's'}
                  </span>
                </button>
                <button type="button" className="btn btn-primary" disabled={!count} onClick={() => void perform(list)}>
                  Perform
                </button>
                <button type="button" className="tool tool-light" aria-label={open ? `Close ${list.name}` : `Edit ${list.name}`} aria-expanded={open} onClick={() => setExpanded(open ? null : list.id)}>
                  <Icon name="more" />
                </button>
              </div>
              {open && <SetlistEditor list={list} byId={byId} records={records} onChange={(l) => void change(l)} onPerform={(i) => void perform(list, i)} onDelete={() => void deleteSetlist(list.id).then(async (gone) => {
                setExpanded(null);
                if (gone) setRemoved(gone);
                await refresh();
              })} />}
            </li>
          );
        })}
      </ul>
      {removed && (
        <div className="lib-toast" role="status">
          <span>Deleted “{removed.name}”.</span>
          <button
            type="button"
            className="link"
            onClick={() => {
              const back = removed;
              setRemoved(null);
              void saveSetlist(back).then(refresh);
            }}
          >
            Undo
          </button>
        </div>
      )}
    </div>
  );
}

interface EditorProps {
  list: Setlist;
  byId: Map<string, ScoreRecord>;
  records: ScoreRecord[];
  onChange: (list: Setlist) => void;
  onPerform: (index: number) => void;
  onDelete: () => void;
}

function SetlistEditor({ list, byId, records, onChange, onPerform, onDelete }: EditorProps) {
  const [name, setName] = useState(list.name);
  useEffect(() => setName(list.name), [list.name]);
  const commitName = () => {
    if (name.trim() && name.trim() !== list.name) onChange(renameSetlist(list, name, Date.now()));
    else setName(list.name);
  };
  const last = list.entries.length - 1;

  return (
    <div className="set-edit">
      <label className="set-field">
        <span>Name</span>
        <input
          className="field grow"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
      </label>
      <ol className="set-entries">
        {list.entries.map((entry, i) => {
          const record = byId.get(entry.scoreId);
          const parts = record ? instrumentsOf(record) : [];
          return (
            <li key={entry.id} className={`set-entry${record ? '' : ' is-missing'}`}>
              <span className="set-num">{i + 1}</span>
              <span className="set-entry-main">
                <span className="set-entry-title">{titleOf(record)}</span>
                {parts.length > 1 && (
                  <select
                    className="field set-part"
                    aria-label={`Show for ${titleOf(record)}`}
                    value={entry.view && parts.some((p) => p.id === entry.view) ? entry.view : 'all'}
                    onChange={(e) => onChange(setEntryView(list, entry.id, e.target.value, Date.now()))}
                  >
                    <option value="all">Full score</option>
                    {parts.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} part
                      </option>
                    ))}
                  </select>
                )}
              </span>
              <span className="set-entry-tools">
                {record && (
                  <button type="button" className="tool tool-light" aria-label={`Perform from ${titleOf(record)}`} title="Perform from here" onClick={() => onPerform(i)}>
                    <Icon name="play" size={18} />
                  </button>
                )}
                <button type="button" className="tool tool-light" aria-label={`Move ${titleOf(record)} up`} disabled={i === 0} onClick={() => onChange(moveEntry(list, entry.id, i - 1, Date.now()))}>
                  <Icon name="up" size={18} />
                </button>
                <button type="button" className="tool tool-light" aria-label={`Move ${titleOf(record)} down`} disabled={i === last} onClick={() => onChange(moveEntry(list, entry.id, i + 1, Date.now()))}>
                  <Icon name="down" size={18} />
                </button>
                <button type="button" className="tool tool-light" aria-label={`Remove ${titleOf(record)} from the setlist`} onClick={() => onChange(removeEntry(list, entry.id, Date.now()))}>
                  <Icon name="close" size={18} />
                </button>
              </span>
            </li>
          );
        })}
      </ol>
      <label className="set-field">
        <span>Add a score</span>
        <select
          className="field grow"
          value=""
          aria-label="Add a score to the setlist"
          onChange={(e) => {
            if (e.target.value) onChange(addEntry(list, { id: newId(), scoreId: e.target.value }, Date.now()));
          }}
        >
          <option value="">Choose a score…</option>
          {records.map((r) => (
            <option key={r.id} value={r.id}>
              {titleOf(r)}
            </option>
          ))}
        </select>
      </label>
      <div className="row wrap">
        <button type="button" className="btn btn-danger" onClick={onDelete}>
          Delete setlist
        </button>
      </div>
    </div>
  );
}
