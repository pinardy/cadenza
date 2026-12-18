/**
 * Theory tools: the part-writing check. A panel beside the score lists what the check found
 * (consecutive fifths and octaves, hidden ones, notes out of range) with Go to buttons, and the
 * score shows each fault in colour, with lines along the two voices that move in parallel.
 */
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Layout } from '../render/engrave';
import { ISSUE_TITLES, type CheckIssue, type CheckOptions } from '../model/theory';
import { rangeLabel } from '../model/range';
import { clearCheck, goToIssue, runCheck, toggleCheckHighlights } from '../state/commands';
import { useEditor } from '../state/store';
import { Icon } from './icons';

const OPTIONS: { id: keyof CheckOptions; label: string; title: string }[] = [
  { id: 'fifths', label: 'Fifths', title: 'Consecutive (parallel) fifths between any two voices' },
  { id: 'octaves', label: 'Octaves', title: 'Consecutive octaves and unisons between any two voices' },
  { id: 'hidden', label: 'Hidden', title: 'Hidden fifths and octaves: the outer voices move the same way into one, the upper voice leaping' },
  { id: 'ranges', label: 'Ranges', title: 'Notes outside the usual range of the instrument or voice' },
];

/** The panel: options, what was checked, the list of faults. Shown while a check is open. */
export function CheckPanel() {
  const check = useEditor((s) => s.check);
  const range = useEditor((s) => s.range);
  const listRef = useRef<HTMLOListElement>(null);
  /** Small screens: after Go to, the panel folds to one line with previous and next, so the score shows. */
  const [compact, setCompact] = useState(false);

  useEffect(() => {
    listRef.current?.querySelector('.is-focus')?.scrollIntoView({ block: 'nearest' });
  }, [check?.focus]);
  useEffect(() => {
    if (!check) setCompact(false);
  }, [check]);

  if (!check) return null;
  const { issues, options } = check;
  const count = issues.length;
  const summary = count === 0 ? 'No problems found.' : `${count} ${count === 1 ? 'problem' : 'problems'} found.`;
  const goTo = (i: number) => {
    goToIssue(i);
    if (window.matchMedia?.('(max-width: 699px)').matches) setCompact(true);
  };
  const focus = issues[check.focus];
  if (compact && focus) {
    return (
      <aside className="check-panel is-compact" aria-label="Part-writing check">
        <div className="check-compact">
          <span className={`check-dot check-dot-${focus.kind}`} aria-hidden="true" />
          <span className="check-text">
            <strong>
              {check.focus + 1} of {count}:
            </strong>{' '}
            {focus.text}
          </span>
          <button type="button" className="tool" aria-label="Previous problem" disabled={check.focus <= 0} onClick={() => goTo(check.focus - 1)}>
            ‹
          </button>
          <button type="button" className="tool" aria-label="Next problem" disabled={check.focus >= count - 1} onClick={() => goTo(check.focus + 1)}>
            ›
          </button>
          <button type="button" className="btn check-go" onClick={() => setCompact(false)}>
            List
          </button>
        </div>
      </aside>
    );
  }
  return (
    <aside className="check-panel" aria-label="Part-writing check">
      <header className="check-head">
        <h2>Part-writing check</h2>
        <button type="button" className="tool" aria-label="Close the check and clear its highlights" title="Close and clear highlights" onClick={clearCheck}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="chips check-options" role="group" aria-label="What to check">
        {OPTIONS.map((o) => (
          <label key={o.id} className={`chip${options[o.id] ? ' is-on' : ''}`} title={o.title}>
            <input type="checkbox" checked={options[o.id]} onChange={(e) => runCheck({ ...options, [o.id]: e.target.checked }, true)} />
            <span className={`check-dot check-dot-${o.id === 'hidden' ? 'hidden-fifths' : o.id === 'ranges' ? 'range' : o.id}`} aria-hidden="true" />
            {o.label}
          </label>
        ))}
      </div>
      <p className="check-summary" role="status">
        {summary} <span className="check-scope">{check.scope === 'passage' ? 'Checked the selected passage.' : 'Checked the whole score.'}</span>
      </p>
      {count > 0 && (
        <ol className="check-list" ref={listRef}>
          {issues.map((issue, i) => (
            <li key={i} className={i === check.focus ? 'is-focus' : undefined}>
              <span className={`check-dot check-dot-${issue.kind}`} aria-hidden="true" />
              <span className="check-text">
                <strong>{ISSUE_TITLES[issue.kind]}</strong> {issueDetail(issue)}
              </span>
              <button type="button" className="btn check-go" onClick={() => goTo(i)} aria-label={`Go to: ${issue.text}`}>
                Go to
              </button>
            </li>
          ))}
        </ol>
      )}
      <div className="check-actions">
        <button type="button" className="btn btn-primary" onClick={() => runCheck(options)}>
          {range ? `Check ${rangeLabel(range).toLowerCase()}` : 'Check the score'}
        </button>
        {count > 0 && (
          <button type="button" className="btn" onClick={toggleCheckHighlights}>
            {check.hidden ? 'Show highlights' : 'Hide highlights'}
          </button>
        )}
        <button type="button" className="btn" onClick={clearCheck}>
          Clear
        </button>
      </div>
    </aside>
  );
}

/** The issue's text without its title: "between Soprano and Bass, bar 3". */
function issueDetail(issue: CheckIssue): string {
  const t = issue.text;
  const title = ISSUE_TITLES[issue.kind];
  for (const lead of [title, 'Consecutive unisons', 'Hidden fifth', 'Hidden octave']) {
    if (t.startsWith(lead)) return t.slice(lead.length).replace(/^:\s*/, '').trim();
  }
  return t;
}

/** Coloured rings round the notes of each fault and lines along the moving voices, behind the music. */
export function CheckMarks({ layout, host }: { layout: Layout; host: HTMLElement | null }) {
  const check = useEditor((s) => s.check);
  const focusRef = useRef<HTMLDivElement>(null);
  const z = layout.zoom;

  const marks = useMemo(() => {
    if (!check || check.hidden) return [];
    const boxOf = (partId: string, eventId: string) => layout.events.find((e) => e.eventId === eventId && e.partId === partId && !e.grace) ?? null;
    return check.issues.map((issue, index) => ({ issue, index, boxes: issue.notes.map((n) => boxOf(n.partId, n.eventId)) }));
  }, [check, layout]);

  // Colour the notes themselves too.
  useEffect(() => {
    if (!host) return;
    const touched: [Element, string[]][] = [];
    for (const { issue, index, boxes } of marks) {
      for (const b of boxes) {
        const node = b && host.querySelector(`#${CSS.escape(`vf-${b.eventId}`)}`);
        if (!node) continue;
        const classes = ['check-note', `check-${issue.kind}`, ...(index === check?.focus ? ['is-check-focus'] : [])];
        node.classList.add(...classes);
        touched.push([node, classes]);
      }
    }
    return () => touched.forEach(([n, c]) => n.classList.remove(...c));
  }, [marks, host, check?.focus]);

  useLayoutEffect(() => {
    focusRef.current?.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
  }, [check?.focus]);

  if (!marks.length) return null;
  const pad = 4;
  return (
    <>
      <svg className="check-lines" width={layout.width * z} height={layout.height * z} aria-hidden="true">
        {marks.map(({ issue, index, boxes }) => {
          if (boxes.length < 4) return null;
          const [a0, b0, a1, b1] = boxes;
          const line = (p: typeof a0, q: typeof a0, k: number) =>
            p && q && p.systemIdx === q.systemIdx ? (
              <line key={k} className={`check-line check-${issue.kind}`} x1={(p.x + p.w / 2) * z} y1={(p.y + p.h / 2) * z} x2={(q.x + q.w / 2) * z} y2={(q.y + q.h / 2) * z} />
            ) : null;
          return (
            <g key={index} className={index === check?.focus ? 'is-focus' : undefined}>
              {line(a0, a1, 0)}
              {line(b0, b1, 1)}
            </g>
          );
        })}
      </svg>
      {marks.flatMap(({ issue, index, boxes }) =>
        boxes.map((b, k) =>
          b ? (
            <div
              key={`${index}-${k}`}
              ref={index === check?.focus && k === boxes.length - 1 ? focusRef : undefined}
              className={`check-mark check-${issue.kind}${index === check?.focus ? ' is-focus' : ''}`}
              style={{ left: (b.x - pad) * z, top: (b.y - pad) * z, width: (b.w + pad * 2) * z, height: (b.h + pad * 2) * z }}
              title={issue.text}
            />
          ) : null,
        ),
      )}
    </>
  );
}
