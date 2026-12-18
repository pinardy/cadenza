/**
 * Review, in the score: tints on bars that changed since the version being compared, comment
 * markers above the staves, and the box for reading and writing a comment. Laid over the
 * engraving like the cursor (layout units times zoom). Also prints comments when asked.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { allComments, commentTime, findComment } from '../model/comments';
import { barNumber } from '../model/score';
import type { Layout, MeasureBox } from '../render/engrave';
import { commitComment, currentDiff, deleteComment, editComment, getReview, resolveComment, useReview } from '../state/review';
import { store, useEditor } from '../state/store';

const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
const MARK_W = 18;

interface Marker {
  id: string;
  left: number;
  top: number;
  author: string;
  resolved: boolean;
  text: string;
}

export function ReviewLayer({ layout }: { layout: Layout }) {
  const score = useEditor((s) => s.score);
  const compare = useReview((s) => s.compare);
  const editing = useReview((s) => s.editing);
  const showResolved = useReview((s) => s.showResolved);
  const z = layout.zoom;

  const boxes = useMemo(() => {
    const map = new Map<string, MeasureBox>();
    for (const m of layout.measures) map.set(`${m.partId}:${m.measureIdx}`, m);
    return map;
  }, [layout]);

  // --- Compare: tints on changed bars ---
  const tints = useMemo(() => {
    void score;
    const diff = compare ? currentDiff() : null;
    if (!diff) return [];
    const out: { key: string; left: number; top: number; width: number; height: number; kind: string }[] = [];
    for (const c of diff.changes) {
      const kind = c.kinds[0] === 'added' ? 'added' : c.kinds[0] === 'removed' ? 'removed' : 'changed';
      const ms =
        kind === 'removed'
          ? layout.measures.filter((m) => m.measureIdx === Math.min(c.bar, score.bars.length - 1))
          : layout.measures.filter((m) => m.measureIdx === c.bar && (c.partId === null || m.partId === c.partId));
      for (const m of ms) {
        const atEnd = kind === 'removed' && c.bar >= score.bars.length;
        out.push({
          key: `${kind}:${c.partId}:${c.bar}:${m.partId}`,
          left: kind === 'removed' ? (atEnd ? m.x + m.w : m.x) - 2 : m.x,
          top: m.topLineY - 12,
          width: kind === 'removed' ? 4 : m.w,
          height: m.bottomLineY - m.topLineY + 24,
          kind,
        });
      }
    }
    return out;
  }, [compare, score, layout]);

  // --- Comment markers: above the staff, at the note they are on (or the start of the bar) ---
  const markers = useMemo(() => {
    const out: Marker[] = [];
    const used = new Map<string, number>();
    for (const { bar, comment } of allComments(score)) {
      if (comment.resolved && !showResolved) continue;
      const m = boxes.get(`${comment.partId}:${bar}`);
      if (!m) continue;
      const ev = comment.eventId ? layout.events.find((e) => e.eventId === comment.eventId && e.partId === comment.partId && !e.grace) : undefined;
      const x = ev ? ev.x + ev.w / 2 - MARK_W / 2 : m.noteStartX - 4;
      const slot = `${m.partId}:${bar}:${Math.round(x)}`;
      const n = used.get(slot) ?? 0;
      used.set(slot, n + 1);
      out.push({ id: comment.id, left: x + n * (MARK_W + 2), top: m.topLineY - 34, author: comment.author, resolved: !!comment.resolved, text: comment.text });
    }
    return out;
  }, [score, boxes, layout, showResolved]);

  // --- The comment box ---
  const box = useMemo(() => {
    if (!editing) return null;
    if ('id' in editing) {
      const found = findComment(score, editing.id);
      const mark = markers.find((k) => k.id === editing.id);
      const m = found && boxes.get(`${found.comment.partId}:${found.bar}`);
      if (!found || !m) return null;
      return { left: mark?.left ?? m.noteStartX, top: (mark?.top ?? m.topLineY - 34) + 22, comment: found.comment, bar: found.bar, partId: found.comment.partId };
    }
    const m = boxes.get(`${editing.partId}:${editing.bar}`);
    if (!m) return null;
    const ev = editing.eventId ? layout.events.find((e) => e.eventId === editing.eventId && e.partId === editing.partId && !e.grace) : undefined;
    return { left: ev ? ev.x : m.noteStartX, top: m.topLineY - 12, comment: null, bar: editing.bar, partId: editing.partId };
  }, [editing, score, markers, boxes, layout]);

  return (
    <>
      {tints.map((t) => (
        <div key={t.key} className={`compare-tint is-${t.kind}`} style={{ left: t.left * z, top: t.top * z, width: t.width * z, height: t.height * z }} />
      ))}
      {markers.map((k) => (
        <button
          key={k.id}
          type="button"
          className={`cmt-mark${k.resolved ? ' is-resolved' : ''}${editing && 'id' in editing && editing.id === k.id ? ' is-open' : ''}`}
          style={{ left: k.left * z, top: k.top * z }}
          title={`${k.author ? `${k.author}: ` : ''}${k.text}`}
          aria-label={`Comment${k.author ? ` by ${k.author}` : ''}: ${k.text}`}
          onPointerDown={stop}
          onClick={(e) => {
            e.stopPropagation();
            const now = getReview().editing;
            editComment(now && 'id' in now && now.id === k.id ? null : k.id);
          }}
        >
          {k.author || ''}
        </button>
      ))}
      {box && (
        <CommentBox
          key={box.comment?.id ?? `new:${box.bar}:${box.partId}`}
          left={box.left * z}
          top={box.top * z}
          bar={barNumber(score, box.bar)}
          staff={score.parts.find((p) => p.id === box.partId)?.name ?? 'Staff'}
          comment={box.comment}
        />
      )}
    </>
  );
}

function CommentBox({
  left,
  top,
  bar,
  staff,
  comment,
}: {
  left: number;
  top: number;
  bar: number;
  staff: string;
  comment: { id: string; text: string; author: string; at: number; resolved?: boolean } | null;
}) {
  const [draft, setDraft] = useState(comment?.text ?? '');
  const ref = useRef<HTMLDivElement>(null);
  const [shift, setShift] = useState(0);

  // Keep the box inside the paper.
  useEffect(() => {
    const el = ref.current;
    const parent = el?.offsetParent as HTMLElement | null;
    if (!el || !parent) return;
    const over = left + el.offsetWidth - parent.clientWidth + 8;
    setShift(over > 0 ? -Math.min(over, left) : 0);
  }, [left]);

  useEffect(() => {
    ref.current?.querySelector('textarea')?.focus();
  }, []);

  const save = () => commitComment(draft);
  const cancel = () => editComment(null);

  return (
    <div
      ref={ref}
      className="cmt-box"
      role="dialog"
      aria-label={comment ? 'Comment' : 'New comment'}
      style={{ left: left + shift, top }}
      onPointerDown={stop as (e: ReactPointerEvent) => void}
      onClick={stop}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') cancel();
        else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) save();
      }}
    >
      <p className="cmt-box-where">
        Bar {bar} · {staff}
        {comment && (
          <>
            {comment.author && ` · ${comment.author}`} · {commentTime(comment.at)}
          </>
        )}
      </p>
      <textarea className="field cmt-text" rows={3} value={draft} placeholder="Write a comment" aria-label="Comment text" onChange={(e) => setDraft(e.target.value)} />
      <div className="cmt-box-actions">
        <button type="button" className="btn btn-primary btn-small" onClick={save} disabled={!comment && !draft.trim()}>
          {comment ? 'Save' : 'Add comment'}
        </button>
        {comment && (
          <button
            type="button"
            className="btn btn-small"
            onClick={() => {
              if (draft !== comment.text) commitComment(draft);
              resolveComment(comment.id, !comment.resolved);
              editComment(null);
            }}
          >
            {comment.resolved ? 'Reopen' : 'Resolve'}
          </button>
        )}
        {comment && (
          <button type="button" className="btn btn-small btn-danger" onClick={() => deleteComment(comment.id)}>
            Delete
          </button>
        )}
        <button type="button" className="btn btn-small" onClick={cancel}>
          Close
        </button>
      </div>
    </div>
  );
}

// --- Printing comments: a list after the music, when chosen in Score setup ---------------------------

export function PrintComments() {
  useEffect(() => {
    const before = () => {
      if (!getReview().printComments) return;
      const host = document.querySelector('.print-pages');
      const score = store.get().score;
      const list = allComments(score).filter((c) => !c.comment.resolved);
      if (!host || !list.length) return;
      const page = document.createElement('section');
      page.className = 'print-comments';
      const h = document.createElement('h2');
      h.textContent = `Comments: ${score.title || 'Untitled score'}`;
      page.appendChild(h);
      const ul = document.createElement('ul');
      for (const { bar, comment } of list) {
        const li = document.createElement('li');
        const where = document.createElement('strong');
        where.textContent = `Bar ${barNumber(score, bar)}, ${score.parts.find((p) => p.id === comment.partId)?.name ?? 'staff'}${comment.author ? ` (${comment.author})` : ''}: `;
        li.append(where, comment.text);
        ul.appendChild(li);
      }
      page.appendChild(ul);
      host.appendChild(page);
    };
    window.addEventListener('beforeprint', before);
    return () => window.removeEventListener('beforeprint', before);
  }, []);
  return null;
}
