/**
 * Play-along practice, in the score: a small badge above each note played (below for the lower
 * voices), and a frame round the note being waited for. Each kind of badge has its own shape, so
 * nothing depends on telling the colours apart. Laid over the engraving, never part of it.
 */
import { memo, useEffect, useMemo, useRef } from 'react';
import { eventKey, type MarkKind } from '../audio/playAlong';
import type { Layout, MeasureBox } from '../render/engrave';
import { allEvents } from '../model/voices';
import { useEditor } from '../state/store';
import { usePlayAlong } from '../state/playAlongView';

export const MARK_WORDS: Record<MarkKind, string> = { right: 'Right', early: 'Early', late: 'Late', wrong: 'Wrong note', missed: 'Missed' };

/** A tick, an arrow back (early) or on (late), a cross on a full disc, an empty dashed ring: drawn round 0,0 at radius 8. */
function MarkShape({ kind }: { kind: MarkKind }) {
  switch (kind) {
    case 'right':
      return <path className="along-stroke" d="M-4.5 0.5 L-1.5 3.8 L4.8 -3.6" />;
    case 'early':
      return <path className="along-stroke" d="M4.8 0 H-4.4 M-0.8 -3.8 L-4.6 0 L-0.8 3.8" />;
    case 'late':
      return <path className="along-stroke" d="M-4.8 0 H4.4 M0.8 -3.8 L4.6 0 L0.8 3.8" />;
    case 'wrong':
      return <path className="along-stroke" d="M-3.2 -3.2 L3.2 3.2 M3.2 -3.2 L-3.2 3.2" />;
    case 'missed':
      return null;
  }
}

/** The badge by itself, for the summary's key. */
export function MarkIcon({ kind, size = 20 }: { kind: MarkKind; size?: number }) {
  return (
    <svg className={`along-mark along-${kind}`} width={size} height={size} viewBox="-9 -9 18 18" aria-hidden="true">
      <circle r="7.6" />
      <MarkShape kind={kind} />
    </svg>
  );
}

const Badge = memo(function Badge({ x, y, r, kind }: { x: number; y: number; r: number; kind: MarkKind }) {
  return (
    <g className={`along-mark along-${kind}`} data-mark={kind} transform={`translate(${x} ${y}) scale(${r / 8})`}>
      <circle r="7.6" />
      <MarkShape kind={kind} />
    </g>
  );
});

export function PlayAlongMarks({ layout }: { layout: Layout }) {
  const marks = usePlayAlong((v) => v.marks);
  const next = usePlayAlong((v) => v.nextKeys);
  const parts = useEditor((s) => s.score.parts);
  const z = layout.zoom;

  /** Notes with a chord symbol over them: the badge goes beside the symbol, not on it. */
  const chords = useMemo(() => {
    const out = new Set<string>();
    for (const p of parts) for (const m of p.measures) for (const ev of allEvents(m)) if (ev.chordSymbol) out.add(eventKey(p.id, ev.id));
    return out;
  }, [parts]);

  /** Where each note's badge goes, found once per layout. */
  const places = useMemo(() => {
    const bars = new Map<string, MeasureBox>();
    for (const m of layout.measures) bars.set(`${m.partId}:${m.measureIdx}`, m);
    // Two voices at one moment: the lower one's badge goes under the staff.
    const out = new Map<string, { x: number; above: number; below: number; low: boolean; box: Layout['events'][number] }>();
    for (const e of layout.events) {
      if (e.grace || e.isRest) continue;
      const m = bars.get(`${e.partId}:${e.measureIdx}`);
      if (!m) continue;
      out.set(eventKey(e.partId, e.eventId), {
        x: e.x + e.w / 2,
        above: Math.min(m.topLineY - 6, e.y),
        below: Math.max(m.bottomLineY + 6, e.y + e.h),
        low: e.voice === 2 || e.voice === 4,
        box: e,
      });
    }
    return out;
  }, [layout]);

  // In a tall system the cursor's line can be in view and this staff not. After the score has followed the cursor.
  const frame = useRef<SVGRectElement>(null);
  const first = next[0];
  useEffect(() => {
    if (!first) return;
    const timer = window.setTimeout(() => frame.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }), 600);
    return () => window.clearTimeout(timer);
  }, [first]);

  // Never smaller than can be made out, however small the staff.
  const r = Math.max(6.5, 7 * z);
  const lines = useMemo(() => new Map(layout.textLines.map((t) => [`${t.partId}:${t.systemIdx}`, t.chordY])), [layout]);
  const badges: { key: string; x: number; y: number; kind: MarkKind }[] = [];
  for (const [key, kind] of marks) {
    const p = places.get(key);
    if (!p) continue;
    const chordY = p.low || !chords.has(key) ? undefined : lines.get(`${p.box.partId}:${p.box.systemIdx}`);
    if (chordY !== undefined) badges.push({ key, x: p.box.x * z - r - 1, y: (chordY - 5) * z, kind });
    else badges.push({ key, x: p.x * z, y: p.low ? p.below * z + r + 1 : p.above * z - r - 1, kind });
  }
  return (
    <svg className="along-marks" width={layout.width * z} height={layout.height * z} aria-hidden="true">
      {next.map((key, i) => {
        const b = places.get(key)?.box;
        return b ? <rect key={key} ref={i === 0 ? frame : undefined} className="along-next" x={b.x * z - 5} y={b.y * z - 5} width={b.w * z + 10} height={b.h * z + 10} rx={7} /> : null;
      })}
      {badges.map((b) => (
        <Badge key={b.key} x={b.x} y={b.y} r={r} kind={b.kind} />
      ))}
    </svg>
  );
}
