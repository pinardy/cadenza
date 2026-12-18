/**
 * Film scoring: attach a video, line the score up with it, and keep a list of hit points, each
 * with "Find tempo" to put a bar on it.
 */
import { useEffect, useMemo, useState } from 'react';
import { beatsOf } from '../audio/practice';
import { barTicks } from '../model/durations';
import { barNumber, capacityAt, pickupTicks, timeAt } from '../model/score';
import { FRAME_RATES, ScoreClock, findTempo, formatTimecode, fpsOf, hitPosition, parseTimecode, sortedHits, type TempoSuggestion } from '../model/timecode';
import type { HitPoint, Score } from '../model/types';
import { useEditor } from '../state/store';
import { addHit, applyTempo, attachVideo, currentVideoTime, removeHit, removeVideo, setFilm, showVideo, updateHit, useVideo } from '../state/video';
import { Icon } from './icons';
import { Modal } from './Modal';
import { barInMovement, hasMovements, movementAt, movementLabel } from '../model/movements';
import { NOTE_GLYPHS } from '../render/glyphs';

/** A timecode box: typed freely, read when it loses focus or on Enter; a time it cannot read is put back. */
function TimeField({ value, fps, label, onCommit }: { value: number; fps: number; label: string; onCommit: (seconds: number) => void }) {
  const shown = formatTimecode(value, fps);
  const [draft, setDraft] = useState(shown);
  const [editing, setEditing] = useState(false);
  useEffect(() => {
    if (!editing) setDraft(shown);
  }, [shown, editing]);
  const commit = () => {
    setEditing(false);
    const t = parseTimecode(draft, fps);
    if (t === null || t < 0) setDraft(shown);
    else onCommit(t);
  };
  return (
    <input
      className="field film-time"
      value={draft}
      aria-label={label}
      inputMode="decimal"
      spellCheck={false}
      onFocus={(e) => {
        setEditing(true);
        e.target.select();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

/** "bar 5, beat 3" for a hit point, or where it falls before the score. */
function whereText(score: Score, clock: ScoreClock, hit: HitPoint): string {
  const pos = hitPosition(clock, score.film, hit);
  if (!pos) return 'Before the score starts';
  const time = timeAt(score, Math.min(pos.bar, score.bars.length - 1));
  const { ticks } = beatsOf(time);
  // A pickup bar's beats are counted as in a full bar.
  const off = pos.bar === 0 ? barTicks(time) - (pickupTicks(score) ?? barTicks(time)) : 0;
  const beat = Math.round(((pos.tick + off) / ticks + 1) * 10) / 10;
  const past = pos.bar >= score.bars.length ? ' (past the end)' : '';
  const inMovement = hasMovements(score) && pos.bar < score.bars.length ? `${movementLabel(movementAt(score, pos.bar))}, b` : 'B';
  return `${inMovement}ar ${barNumber(score, pos.bar)}, beat ${beat}${past}`;
}

/** The bar whose start is nearest a hit point (never the first, which always starts at the offset). */
function nearestBar(score: Score, clock: ScoreClock, hit: HitPoint): number {
  const pos = hitPosition(clock, score.film, hit);
  if (!pos) return 1;
  const cap = capacityAt(score, Math.min(pos.bar, score.bars.length - 1));
  return Math.max(1, pos.tick > cap / 2 ? pos.bar + 1 : pos.bar);
}

function FindTempo({ score, clock, hit }: { score: Score; clock: ScoreClock; hit: HitPoint }) {
  // Movements: bar numbers start again in each movement, so the number typed is read in the hit's movement.
  const near = Math.min(nearestBar(score, clock, hit), score.bars.length - 1);
  const mv = movementAt(score, near);
  const pickup = mv.first === 0 && !!pickupTicks(score);
  const [shownBar, setShownBar] = useState(() => barNumber(score, near));
  const idx = pickup ? Math.min(mv.last, shownBar) : barInMovement(mv, shownBar);
  const suggestion: TempoSuggestion | null = useMemo(() => (idx >= 1 ? findTempo(score, idx, hit.time) : null), [idx, hit.time, score]);
  const fps = fpsOf(score.film);
  return (
    <div className="film-find">
      <label className="row">
        <span>Put bar</span>
        <input
          className="field practice-bar"
          type="number"
          inputMode="numeric"
          min={pickup ? 1 : 2}
          value={shownBar}
          aria-label="Bar to put on the hit point"
          onChange={(e) => setShownBar(Math.max(1, Math.round(Number(e.target.value)) || 1))}
        />
        <span>on {hit.name}</span>
      </label>
      {suggestion ? (
        <div className="row wrap">
          <span className="film-suggest">
            <span className="glyph film-glyph" aria-label="quarter note">
              {NOTE_GLYPHS.q}
            </span>{' '}
            = {suggestion.bpm} puts bar {shownBar} at {formatTimecode(suggestion.lands, fps)}
            {Math.abs(suggestion.error) >= 1 / fps ? ` (${Math.round(Math.abs(suggestion.error) * 1000)} ms ${suggestion.error > 0 ? 'late' : 'early'})` : ''}.
          </span>
          <button type="button" className="btn btn-primary" onClick={() => applyTempo(idx, suggestion)}>
            Use this tempo
          </button>
        </div>
      ) : (
        <p className="setup-note">No tempo between 10 and 400 puts that bar there. Try another bar.</p>
      )}
    </div>
  );
}

export function FilmDialog({ onClose }: { onClose: () => void }) {
  const score = useEditor((s) => s.score);
  const video = useVideo();
  const film = score.film ?? { offset: 0 };
  const fps = fpsOf(film);
  const clock = useMemo(() => new ScoreClock(score), [score]);
  const hits = sortedHits(film);
  const [finding, setFinding] = useState<string | null>(null);

  return (
    <Modal title="Video and hit points" kind="sheet" onClose={onClose}>
      <section className="setup-section">
        <h3>Video</h3>
        {video.url ? (
          <div className="row wrap">
            <span className="film-file" title={video.name}>
              {video.name}
            </span>
            {!video.shown && (
              <button type="button" className="btn" onClick={() => showVideo(true)}>
                Show video
              </button>
            )}
            <button type="button" className="btn" onClick={removeVideo}>
              Remove video
            </button>
          </div>
        ) : (
          <label className="btn btn-primary film-attach">
            Attach a video…
            <input
              type="file"
              accept="video/*"
              className="visually-hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) attachVideo(file);
                e.target.value = '';
              }}
            />
          </label>
        )}
        <p className="setup-note">
          The video plays in step with the score. It stays in this tab only and is not saved with the score
          {film.videoName && !video.url ? `: attach ${film.videoName} again to see it.` : '.'}
        </p>
      </section>

      <section className="setup-section">
        <h3>Timing</h3>
        <div className="row wrap film-row">
          <span>Score starts at</span>
          <TimeField value={film.offset} fps={fps} label="Video time where the score starts" onCommit={(t) => setFilm({ offset: t })} />
          {video.url && (
            <button type="button" className="link" onClick={() => setFilm({ offset: currentVideoTime() ?? film.offset })}>
              Use the frame shown
            </button>
          )}
        </div>
        <div className="row wrap film-row">
          <span>Frames per second</span>
          <div className="chips" role="group" aria-label="Frames per second">
            {FRAME_RATES.map((r) => (
              <button key={r} type="button" className={`chip${fps === r ? ' is-on' : ''}`} aria-pressed={fps === r} onClick={() => setFilm({ fps: r })}>
                {r}
              </button>
            ))}
          </div>
        </div>
        <div className="chips">
          <label className={`chip${film.timecodes ? ' is-on' : ''}`}>
            <input type="checkbox" checked={!!film.timecodes} onChange={(e) => setFilm({ timecodes: e.target.checked })} />
            Timecode above each system
          </label>
        </div>
      </section>

      <section className="setup-section">
        <div className="row practice-head">
          <h3>Hit points</h3>
          <button
            type="button"
            className="btn film-add"
            onClick={() => {
              setFinding(null);
              addHit();
            }}
          >
            <Icon name="plus" size={16} />
            Add hit point
          </button>
        </div>
        {hits.length === 0 && <p className="setup-note">Mark moments in the film the music should hit. They show above the score where they fall.</p>}
        <ul className="film-hits">
          {hits.map((h) => (
            <li key={h.id} className="film-hit">
              <div className="row wrap">
                <input
                  className="field film-name"
                  value={h.name}
                  aria-label="Hit point name"
                  onChange={(e) => updateHit(h.id, { name: e.target.value }, `hit-name-${h.id}`)}
                />
                <TimeField value={h.time} fps={fps} label={`Time of ${h.name}`} onCommit={(t) => updateHit(h.id, { time: t })} />
                <button type="button" className="tool" aria-label={`Delete ${h.name}`} title="Delete" onClick={() => removeHit(h.id)}>
                  <Icon name="trash" size={18} />
                </button>
              </div>
              <div className="row wrap film-hit-foot">
                <span className="film-where">{whereText(score, clock, h)}</span>
                <button type="button" className="link" aria-expanded={finding === h.id} onClick={() => setFinding(finding === h.id ? null : h.id)}>
                  Find tempo
                </button>
              </div>
              {finding === h.id && <FindTempo score={score} clock={clock} hit={h} />}
            </li>
          ))}
        </ul>
      </section>
    </Modal>
  );
}
