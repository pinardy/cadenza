/**
 * Film scoring: the floating video panel. It plays in step with score playback (from the bar
 * playback starts at, after the count-in, at the practice speed), shows the frame at the selected
 * bar when the score is not playing, and can mark a hit point at the frame shown. Drag it by its
 * title bar; resize it from its corner.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { PlayPosition } from '../audio/player';
import { locate } from '../model/score';
import { ScoreClock, formatTimecode, fpsOf } from '../model/timecode';
import { store, useEditor } from '../state/store';
import { addHit, registerVideoElement, setVideoVolume, showVideo, useVideo } from '../state/video';
import { Icon } from './icons';

/** Seconds the video may drift from the score before it is moved back into step. */
const DRIFT = 0.12;

export function VideoPanel({ onSettings }: { onSettings: () => void }) {
  const video = useVideo();
  const score = useEditor((s) => s.score);
  const playing = useEditor((s) => s.playing);
  const playhead = useEditor((s) => s.playhead);
  const selection = useEditor((s) => s.selection);
  const speed = useEditor((s) => s.practice.speed);
  const ref = useRef<HTMLVideoElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const clock = useMemo(() => new ScoreClock(score), [score]);
  const offset = score.film?.offset ?? 0;
  const fps = fpsOf(score.film);
  const [time, setTime] = useState(0);
  const startHead = useRef<PlayPosition | null>(null);
  const lastSeek = useRef(0);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    registerVideoElement(ref.current);
    return () => registerVideoElement(null);
  }, [video.url, video.shown]);

  useEffect(() => {
    if (ref.current) ref.current.volume = video.volume;
  }, [video.volume, video.url, video.shown]);

  const seek = (el: HTMLVideoElement, at: number) => {
    lastSeek.current = performance.now();
    el.currentTime = Math.max(0, Number.isFinite(el.duration) ? Math.min(el.duration, at) : at);
  };

  // The timing as it is now, for the effect below, which runs only when playback starts or stops.
  const timing = useRef({ clock, offset });
  timing.current = { clock, offset };

  // Playback starts: show the frame where it starts and wait for the count-in.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (playing) {
      const head = store.get().playhead;
      startHead.current = head;
      el.pause();
      const { clock, offset } = timing.current;
      if (head) seek(el, offset + clock.secondsAt(head.measureIdx, head.tick));
    } else {
      el.pause();
      startHead.current = null;
    }
    // Only when playback starts or stops.
  }, [playing]);

  // While playing: run with the music, moving back into step when it drifts.
  useEffect(() => {
    const el = ref.current;
    if (!el || !playing || !playhead || playhead === startHead.current) return;
    const want = offset + clock.secondsAt(playhead.measureIdx, playhead.tick);
    if (want < 0 || (Number.isFinite(el.duration) && want >= el.duration)) {
      el.pause();
      return;
    }
    el.playbackRate = speed > 0 ? speed : 1;
    if (Math.abs(el.currentTime - want) > DRIFT && performance.now() - lastSeek.current > 400) seek(el, want);
    if (el.paused) void el.play().catch(() => undefined);
  }, [playhead, playing, clock, offset, speed]);

  // Not playing (and when playback stops): the frame at the start of the selected bar.
  const bar = locate(score, selection)?.measureIdx ?? null;
  useEffect(() => {
    const el = ref.current;
    if (!el || playing || bar === null) return;
    seek(el, offset + clock.secondsAt(bar));
  }, [bar, playing, offset, clock, video.url, video.shown]);

  if (!video.url || !video.shown) return null;

  const drag = (e: ReactPointerEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest('button, input')) return;
    const box = panel.current?.getBoundingClientRect();
    if (!box) return;
    const dx = e.clientX - box.left;
    const dy = e.clientY - box.top;
    const target = e.currentTarget;
    target.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const x = Math.max(0, Math.min(window.innerWidth - 80, ev.clientX - dx));
      const y = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - dy));
      setPos({ x, y });
    };
    const up = () => {
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', up);
      target.removeEventListener('pointercancel', up);
    };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
    target.addEventListener('pointercancel', up);
  };

  return (
    <div className="video-panel" ref={panel} style={pos ? { left: pos.x, top: pos.y, right: 'auto' } : undefined} aria-label="Video">
      <header className="video-head" onPointerDown={drag}>
        <span className="video-tc" title="Video timecode">
          {formatTimecode(time, fps)}
        </span>
        <span className="video-name" title={video.name}>
          {video.name}
        </span>
        <button type="button" className="tool video-tool" title="Video and hit points" aria-label="Video and hit points" onClick={onSettings}>
          <Icon name="sliders" size={18} />
        </button>
        <button type="button" className="tool video-tool" aria-label="Hide video" title="Hide video" onClick={() => showVideo(false)}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <video
        ref={ref}
        src={video.url}
        playsInline
        preload="auto"
        controls={!playing}
        onTimeUpdate={(e) => setTime(e.currentTarget.currentTime)}
        onSeeked={(e) => setTime(e.currentTarget.currentTime)}
      />
      <footer className="video-foot">
        <button type="button" className="btn video-hit" onClick={() => addHit()} title="Add a hit point at the frame shown">
          Hit point here
        </button>
        <label className="video-volume">
          <Icon name="speaker" size={18} />
          <input type="range" min={0} max={1} step={0.05} value={video.volume} aria-label="Video volume" onChange={(e) => setVideoVolume(Number(e.target.value))} />
        </label>
      </footer>
    </div>
  );
}
