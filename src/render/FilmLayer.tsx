/**
 * Film scoring over the score: the video timecode above the first bar of each system (when
 * turned on) and each hit point as a flag above the system at the moment it falls, worked out
 * from the tempo map. Drawn on screen only, over the engraving.
 */
import { useMemo } from 'react';
import { capacityAt } from '../model/score';
import { ScoreClock, formatTimecode, fpsOf, hitPosition, videoTimeAt } from '../model/timecode';
import type { Score } from '../model/types';
import type { Layout } from './engrave';

/** Layout units above a system's top line for the timecode, and for the foot of a hit point's flag. */
const CODE_RISE = 26;
const HIT_RISE = 12;

/** x of a moment in a bar, between the notes drawn around it (straight steps between them). */
function xAt(layout: Layout, bar: number, tick: number, cap: number): { x: number; systemIdx: number } | null {
  const boxes = layout.measures.filter((m) => m.measureIdx === bar);
  if (!boxes.length) return null;
  const box = boxes[0];
  // The left edge of the notes at each moment (the first note of the bar's moment 0 included).
  const points = new Map<number, number>();
  for (const e of layout.events) {
    if (e.measureIdx !== bar || e.grace || e.systemIdx !== box.systemIdx || e.tick >= cap) continue;
    points.set(e.tick, Math.min(points.get(e.tick) ?? Infinity, e.x));
  }
  if (!points.has(0)) points.set(0, box.noteStartX);
  points.set(cap, box.noteEndX);
  const pts = [...points.entries()].sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < pts.length; i++) {
    const [t0, x0] = pts[i - 1];
    const [t1, x1] = pts[i];
    if (tick <= t1) return { x: t1 === t0 ? x0 : x0 + ((x1 - x0) * (tick - t0)) / (t1 - t0), systemIdx: box.systemIdx };
  }
  return { x: box.noteEndX, systemIdx: box.systemIdx };
}

export function FilmLayer({ score, layout }: { score: Score; layout: Layout }) {
  const film = score.film;
  const clock = useMemo(() => new ScoreClock(score), [score]);
  const marks = useMemo(() => {
    if (!film) return { codes: [], hits: [] };
    const fps = fpsOf(film);
    const codes = film.timecodes
      ? layout.systems.map((sys) => {
          const first = layout.measures.find((m) => m.systemIdx === sys.idx && m.measureIdx === sys.firstMeasure);
          return { key: sys.idx, x: first?.x ?? sys.x, y: sys.top - CODE_RISE, text: formatTimecode(videoTimeAt(clock, film, sys.firstMeasure), fps) };
        })
      : [];
    const hits = (film.hitPoints ?? []).flatMap((h) => {
      const pos = hitPosition(clock, film, h);
      if (!pos || pos.bar >= score.bars.length) return [];
      const at = xAt(layout, pos.bar, pos.tick, capacityAt(score, pos.bar));
      if (!at) return [];
      const sys = layout.systems[at.systemIdx];
      return [{ key: h.id, x: at.x, top: sys.top - HIT_RISE, bottom: sys.bottom, name: h.name, text: formatTimecode(h.time, fps) }];
    });
    return { codes, hits };
  }, [film, clock, layout, score]);

  if (!film || (!marks.codes.length && !marks.hits.length)) return null;
  const z = layout.zoom;
  return (
    <div className="film-layer" aria-hidden="true">
      {marks.codes.map((c) => (
        <span key={c.key} className="film-code" style={{ left: c.x * z, top: c.y * z, fontSize: Math.max(10, 11 * z) }}>
          {c.text}
        </span>
      ))}
      {marks.hits.map((h) => (
        <div key={h.key} className="film-hitmark" style={{ left: h.x * z, top: h.top * z, height: (h.bottom - h.top) * z }}>
          <span className="film-hitlabel" style={{ fontSize: Math.max(10, 11 * z) }}>
            {h.name} <span className="film-hittc">{h.text}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
