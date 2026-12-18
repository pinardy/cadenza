/**
 * Review: the Versions sheet (versions, comparing, comments), the Save version box, the read-only
 * preview of a version and the bar that shows while comparing. State and actions: state/review.ts.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { allComments, commentTime } from '../model/comments';
import { barNumber, locate } from '../model/score';
import { changeLabel, describeKinds, groupByStaff, type BarChange, type ScoreVersion } from '../model/versions';
import { engrave } from '../render/engrave';
import {
  closeReview,
  compareWith,
  currentDiff,
  goToChange,
  goToComment,
  keepVersion,
  openReview,
  removeVersion,
  resolveComment,
  restoreVersion,
  saveVersionPrompt,
  setReview,
  suggestVersionName,
  toggleTimeline,
  useReview,
  type ReviewSheet,
} from '../state/review';
import { canKeepVersions, listVersions, onLibraryChange } from '../state/scores';
import { useEditor } from '../state/store';
import { Modal } from './Modal';

// --- Save version ---------------------------------------------------------------------------------

export function SaveVersionDialog() {
  const [name, setName] = useState('');
  const [ready, setReady] = useState(false);
  useEffect(() => {
    void suggestVersionName().then((n) => {
      setName(n);
      setReady(true);
    });
  }, []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void keepVersion(name);
  };
  return (
    <Modal title="Save version" onClose={() => setReview({ naming: false })}>
      <form className="ver-form" onSubmit={submit}>
        <p className="setup-note">Keep the score as it is now. You can go back to it, or compare the score with it, under Versions.</p>
        <label className="labelled">
          <span>Name</span>
          {ready && <input className="field" value={name} autoFocus onFocus={(e) => e.currentTarget.select()} onChange={(e) => setName(e.target.value)} aria-label="Version name" />}
        </label>
        <div className="row">
          <button type="submit" className="btn btn-primary" disabled={!ready}>
            Save version
          </button>
          <button type="button" className="btn" onClick={() => setReview({ naming: false })}>
            Cancel
          </button>
        </div>
      </form>
    </Modal>
  );
}

// --- Read-only preview ------------------------------------------------------------------------------

export function VersionPreview({ version }: { version: ScoreVersion }) {
  const host = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () => setWidth(Math.floor(el.clientWidth));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || width < 100) return;
    try {
      engrave(el, version.score, { width, zoom: width < 500 ? 0.6 : 0.8, visible: version.score.parts.map((p) => p.id) });
    } catch {
      el.textContent = 'This version could not be drawn.';
    }
  }, [version, width]);
  const close = () => setReview({ preview: null });
  return (
    <Modal title={version.name} onClose={close}>
      <div className="ver-preview-head">
        <p className="setup-note">
          {version.score.title || 'Untitled score'} as it was on {commentTime(version.at)}. Read only.
        </p>
        <div className="row wrap">
          <button type="button" className="btn btn-primary" onClick={() => void restoreVersion(version)}>
            Restore this version
          </button>
          <button type="button" className="btn" onClick={() => compareWith(version)}>
            Compare with the score
          </button>
        </div>
      </div>
      <div className="ver-preview-paper">
        <div ref={host} className="ver-preview-score" aria-label={`Score of ${version.name}`} />
      </div>
    </Modal>
  );
}

// --- Comparing ------------------------------------------------------------------------------------

function CompareList({ version }: { version: ScoreVersion }) {
  const score = useEditor((s) => s.score);
  // currentDiff caches the diff of the version and the score, and the component renders again when either changes.
  const diff = currentDiff();
  if (!diff) return null;
  const groups = groupByStaff(diff);
  const staffName = (id: string | null) => (id === null ? 'All staves' : (score.parts.find((p) => p.id === id)?.name ?? 'Staff'));
  return (
    <section className="ver-compare" aria-label="Changes">
      <div className="ver-compare-head">
        <p>
          <strong>Comparing with “{version.name}”.</strong>{' '}
          {diff.changes.length ? `${new Set(diff.changes.map((c) => `${c.bar}`)).size} bars changed since then.` : 'No bars have changed since then.'}
        </p>
        <button type="button" className="btn" onClick={() => compareWith(null)}>
          Stop comparing
        </button>
      </div>
      {diff.notes.length > 0 && (
        <ul className="ver-notes">
          {diff.notes.map((n) => (
            <li key={n}>{n}</li>
          ))}
        </ul>
      )}
      {[...groups.entries()].map(([partId, list]) => (
        <div key={partId ?? '*'} className="ver-group">
          <h3>{staffName(partId)}</h3>
          <ul className="ver-changes">
            {list.map((c, i) => (
              <li key={i}>
                <button type="button" className={`ver-change is-${c.kinds[0]}`} onClick={() => goToChange(c)}>
                  <span className="ver-change-bar">{changeLabel(c, version.score, score)}</span>
                  <span>{describeKinds(c.kinds)}</span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

/** Over the score while comparing: how many changes, previous and next, back to the list, stop. */
export function CompareBar() {
  const version = useReview((s) => s.compare);
  const score = useEditor((s) => s.score);
  const selection = useEditor((s) => s.selection);
  const diff = useMemo(() => {
    void score;
    return version ? currentDiff() : null;
  }, [score, version]);
  if (!version || !diff) return null;
  const stops: BarChange[] = diff.changes.filter((c, i, all) => all.findIndex((d) => d.bar === c.bar) === i);
  const here = locate(score, selection)?.measureIdx ?? -1;
  const step = (dir: 1 | -1) => {
    const next = dir === 1 ? stops.find((c) => c.bar > here) : [...stops].reverse().find((c) => c.bar < here);
    const target = next ?? (dir === 1 ? stops[0] : stops[stops.length - 1]);
    if (target) goToChange(target);
  };
  return (
    <div className="compare-bar" role="status">
      <span className="compare-swatch" aria-hidden="true" />
      <span className="compare-text">
        Changes since “{version.name}”: {stops.length ? `${stops.length} bar${stops.length === 1 ? '' : 's'}` : 'none'}
      </span>
      {stops.length > 0 && (
        <>
          <button type="button" className="btn btn-small" onClick={() => step(-1)} aria-label="Previous change">
            ‹
          </button>
          <button type="button" className="btn btn-small" onClick={() => step(1)} aria-label="Next change">
            ›
          </button>
        </>
      )}
      <button type="button" className="btn btn-small" onClick={() => openReview('versions')}>
        List
      </button>
      <button type="button" className="btn btn-small" onClick={() => compareWith(null)}>
        Stop
      </button>
    </div>
  );
}

// --- The sheet --------------------------------------------------------------------------------------

function VersionsTab() {
  const scoreId = useEditor((s) => s.scoreId);
  const compare = useReview((s) => s.compare);
  const timeline = useReview((s) => s.timeline);
  const naming = useReview((s) => s.naming);
  const [versions, setVersions] = useState<ScoreVersion[] | null>(null);
  const refresh = useCallback(async () => setVersions(await listVersions().catch(() => [])), []);
  useEffect(() => {
    void refresh();
  }, [refresh, scoreId, naming]);
  useEffect(() => onLibraryChange(() => void refresh()), [refresh]);
  const on = canKeepVersions();
  const list = [...(versions ?? [])].sort((a, b) => b.at - a.at);

  return (
    <>
      <div className="lib-head">
        <button type="button" className="btn btn-primary" onClick={saveVersionPrompt} disabled={!on}>
          Save version…
        </button>
        <button type="button" className={`btn${timeline ? ' is-on' : ''}`} aria-pressed={timeline} onClick={toggleTimeline}>
          {timeline ? 'Hide timeline' : 'Show timeline'}
        </button>
      </div>
      {!on && <p className="setup-note">This browser is not keeping a score library here, so versions cannot be kept. Save a copy as a file instead.</p>}
      {compare && <CompareList version={compare} />}
      {on && versions !== null && list.length === 0 && (
        <p className="setup-note lib-empty">No versions yet. Save one before a big change, so you can compare with it or go back to it.</p>
      )}
      <ul className="lib-list ver-list" aria-label="Versions">
        {list.map((v) => (
          <li key={v.id} className={`ver-card${compare?.id === v.id ? ' is-open' : ''}`}>
            <div className="ver-text">
              <span className="ver-name">{v.name}</span>
              <span className="lib-line">
                {v.auto && <span className="lib-badge ver-auto">Automatic</span>}
                {commentTime(v.at)} · {v.score.bars.length} bar{v.score.bars.length === 1 ? '' : 's'}
              </span>
            </div>
            <div className="ver-actions" role="group" aria-label={`Actions for ${v.name}`}>
              <button type="button" className="btn" onClick={() => setReview({ preview: v })}>
                Preview
              </button>
              <button type="button" className={`btn${compare?.id === v.id ? ' is-on' : ''}`} aria-pressed={compare?.id === v.id} onClick={() => compareWith(compare?.id === v.id ? null : v)}>
                Compare
              </button>
              <button type="button" className="btn" onClick={() => void restoreVersion(v)}>
                Restore
              </button>
              <button type="button" className="btn btn-danger" onClick={() => void removeVersion(v).then(refresh)}>
                Delete
              </button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function CommentsTab() {
  const score = useEditor((s) => s.score);
  const author = useReview((s) => s.author);
  const showResolved = useReview((s) => s.showResolved);
  const comments = useMemo(() => allComments(score).filter((c) => score.parts.some((p) => p.id === c.comment.partId)), [score]);
  const open = comments.filter((c) => !c.comment.resolved).length;
  const listed = showResolved ? comments : comments.filter((c) => !c.comment.resolved);
  return (
    <>
      <p className="setup-note ver-comments-note">
        Select a note and press <kbd>Alt</kbd> + <kbd>C</kbd> (or choose Add comment in the menu) to stick a note on its bar.{' '}
        {author ? `Your comments are signed ${author}.` : 'Set your name in Score setup to sign them.'}
      </p>
      <div className="row wrap ver-comments-opts">
        <label className={`chip${showResolved ? ' is-on' : ''}`}>
          <input type="checkbox" checked={showResolved} onChange={(e) => setReview({ showResolved: e.target.checked })} />
          Show resolved comments
        </label>
      </div>
      {listed.length === 0 && <p className="setup-note lib-empty">{comments.length ? 'Every comment is resolved.' : 'No comments yet.'}</p>}
      <ul className="lib-list" aria-label={`Comments: ${open} open`}>
        {listed.map(({ bar, comment }) => (
          <li key={comment.id} className={`cmt-card${comment.resolved ? ' is-resolved' : ''}`}>
            <button type="button" className="cmt-main" onClick={() => goToComment(comment.id)}>
              <span className="cmt-where">
                Bar {barNumber(score, bar)} · {score.parts.find((p) => p.id === comment.partId)?.name ?? 'Staff'}
                {comment.author && ` · ${comment.author}`} · {commentTime(comment.at)}
              </span>
              <span className="cmt-body">{comment.text}</span>
            </button>
            <label className="cmt-resolve">
              <input type="checkbox" checked={!!comment.resolved} onChange={(e) => resolveComment(comment.id, e.target.checked)} />
              Resolved
            </label>
          </li>
        ))}
      </ul>
    </>
  );
}

export function VersionsSheet({ tab }: { tab: ReviewSheet }) {
  const score = useEditor((s) => s.score);
  const open = useMemo(() => allComments(score).filter((c) => !c.comment.resolved).length, [score]);
  return (
    <Modal title="Versions and comments" onClose={closeReview} kind="sheet">
      <div className="ver-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'versions'} className={`ver-tab${tab === 'versions' ? ' is-on' : ''}`} onClick={() => openReview('versions')}>
          Versions
        </button>
        <button type="button" role="tab" aria-selected={tab === 'comments'} className={`ver-tab${tab === 'comments' ? ' is-on' : ''}`} onClick={() => openReview('comments')}>
          Comments{open ? ` (${open})` : ''}
        </button>
      </div>
      {tab === 'versions' ? <VersionsTab /> : <CommentsTab />}
    </Modal>
  );
}

/** The review sheet and dialogs, whichever are open (mounted once, in App). */
export function ReviewOverlays() {
  const sheet = useReview((s) => s.sheet);
  const naming = useReview((s) => s.naming);
  const preview = useReview((s) => s.preview);
  return (
    <>
      {sheet && <VersionsSheet tab={sheet} />}
      {naming && <SaveVersionDialog />}
      {preview && <VersionPreview version={preview} />}
    </>
  );
}
