import { describe, expect, it } from 'vitest';
import { newScore } from '../src/model/score';
import {
  ScoreClock,
  addHitPoint,
  findTempo,
  formatTimecode,
  hitPosition,
  parseTimecode,
  removeHitPoint,
  scaleTempi,
  sortedHits,
  updateHitPoint,
  videoTimeAt,
} from '../src/model/timecode';
import type { Score } from '../src/model/types';

const Q = 10080;

/** 4/4 at ♩ = 120: a bar lasts two seconds. */
const plain = (bars = 8): Score => newScore({ tempo: 120, bars });

describe('timecode text', () => {
  it('formats seconds as hh:mm:ss:ff', () => {
    expect(formatTimecode(0)).toBe('00:00:00:00');
    expect(formatTimecode(5 + 12 / 25)).toBe('00:00:05:12');
    expect(formatTimecode(3723.5, 24)).toBe('01:02:03:12');
    expect(formatTimecode(59.999, 30)).toBe('00:00:59:29');
    expect(formatTimecode(-1)).toBe('-00:00:01:00');
  });

  it('reads timecode, minutes and seconds, or plain seconds', () => {
    expect(parseTimecode('00:00:05:12')).toBeCloseTo(5.48, 6);
    expect(parseTimecode('01:02:03:12', 24)).toBeCloseTo(3723.5, 6);
    expect(parseTimecode('1:30')).toBe(90);
    expect(parseTimecode('1:02:03')).toBe(3723);
    expect(parseTimecode('5.5')).toBe(5.5);
    expect(parseTimecode('00:00:05:25')).toBeNull();
    expect(parseTimecode('00:61')).toBeNull();
    expect(parseTimecode('soon')).toBeNull();
    expect(parseTimecode('')).toBeNull();
  });

  it('round-trips every frame', () => {
    for (const fps of [24, 25, 30]) {
      for (let f = 0; f < fps * 3; f += 7) {
        const s = 61 + f / fps;
        expect(parseTimecode(formatTimecode(s, fps), fps)).toBeCloseTo(s, 6);
      }
    }
  });
});

describe('score time and the tempo map', () => {
  it('times bars at a steady tempo, and finds the bar at a time', () => {
    const clock = new ScoreClock(plain());
    expect(clock.secondsAt(0)).toBe(0);
    expect(clock.secondsAt(3)).toBeCloseTo(6, 9);
    expect(clock.secondsAt(3, Q * 2)).toBeCloseTo(7, 9);
    expect(clock.positionAt(7)).toEqual({ bar: 3, tick: 2 * Q });
    expect(clock.positionAt(0)).toEqual({ bar: 0, tick: 0 });
    // Past the end, bars carry on at the last tempo.
    expect(clock.secondsAt(10)).toBeCloseTo(20, 9);
    expect(clock.positionAt(21)).toEqual({ bar: 10, tick: 2 * Q });
  });

  it('follows metronome marks and rit.', () => {
    const score = plain();
    // Bar 3 at ♩ = 60 (four seconds a bar); bar 5 rit. to the end of bar 6.
    score.parts[0].measures[2].events[0].tempoText = '♩ = 60';
    const clock = new ScoreClock(score);
    expect(clock.secondsAt(2)).toBeCloseTo(4, 9);
    expect(clock.secondsAt(3)).toBeCloseTo(8, 9);
    expect(clock.positionAt(10)).toEqual({ bar: 3, tick: 2 * Q });
    const slowing = plain();
    slowing.parts[0].measures[4].events[0].tempoText = 'rit.';
    const c2 = new ScoreClock(slowing);
    const before = c2.secondsAt(4);
    expect(before).toBeCloseTo(8, 9);
    // The rit. makes the rest of the piece longer than at a steady tempo.
    expect(c2.secondsAt(8)).toBeGreaterThan(16);
    // And the inverse lands back on the bar.
    const t = c2.secondsAt(6, Q);
    const pos = c2.positionAt(t);
    expect(pos.bar).toBe(6);
    expect(Math.abs(pos.tick - Q)).toBeLessThanOrEqual(1);
  });

  it('counts a pickup bar at its own length, and 6/8 by eighths', () => {
    const pick = newScore({ tempo: 120, bars: 4, pickup: Q });
    const clock = new ScoreClock(pick);
    expect(clock.secondsAt(1)).toBeCloseTo(0.5, 9);
    expect(clock.secondsAt(2)).toBeCloseTo(2.5, 9);
    const compound = new ScoreClock(newScore({ tempo: 120, bars: 4, time: { beats: 6, beatType: 8 } }));
    expect(compound.secondsAt(1)).toBeCloseTo(1.5, 9);
  });
});

describe('video time and hit points', () => {
  it('adds the offset: the score starts that far into the video', () => {
    const score = plain();
    score.film = { offset: parseTimecode('00:00:05:12') as number };
    const clock = new ScoreClock(score);
    expect(formatTimecode(videoTimeAt(clock, score.film, 0))).toBe('00:00:05:12');
    expect(videoTimeAt(clock, score.film, 2)).toBeCloseTo(9.48, 9);
  });

  it('places hit points in the score through the tempo map', () => {
    const score = plain();
    score.parts[0].measures[2].events[0].tempoText = '♩ = 60';
    score.film = { offset: 2 };
    const clock = new ScoreClock(score);
    // 2 s offset + 4 s of bars 1–2 + 2 s (two beats at 60) = bar 3, beat 3.
    expect(hitPosition(clock, score.film, { time: 8 })).toEqual({ bar: 2, tick: 2 * Q });
    expect(hitPosition(clock, score.film, { time: 1 })).toBeNull();
    expect(hitPosition(clock, score.film, { time: 2 })).toEqual({ bar: 0, tick: 0 });
  });

  it('keeps hit points in time order as they are added, moved and removed', () => {
    let film = addHitPoint(undefined, { id: 'b', name: 'Door', time: 9 });
    film = addHitPoint(film, { id: 'a', name: 'Cut', time: 3 });
    expect(film.offset).toBe(0);
    expect(sortedHits(film).map((h) => h.id)).toEqual(['a', 'b']);
    film = updateHitPoint(film, 'a', { time: 12, name: 'Late cut' });
    expect(film.hitPoints?.map((h) => `${h.id}:${h.name}`)).toEqual(['b:Door', 'a:Late cut']);
    film = removeHitPoint(film, 'b');
    expect(film.hitPoints?.map((h) => h.id)).toEqual(['a']);
  });
});

describe('find tempo', () => {
  it('suggests the tempo that puts a bar on a hit point', () => {
    const score = plain();
    score.film = { offset: 1 };
    // Bar 5 starts 8 s in at 120; to land at 11 s (10 s of score) the tempo must be 96.
    const s = findTempo(score, 4, 11);
    expect(s?.bpm).toBe(96);
    expect(s?.factor).toBeCloseTo(0.8, 9);
    expect(Math.abs(s?.error ?? 1)).toBeLessThan(0.01);
  });

  it('scales metronome marks before the bar too, keeping the shape of the music', () => {
    const score = plain();
    score.parts[0].measures[0].events[0].tempoText = 'Allegro ♩ = 120';
    score.parts[0].measures[2].events[0].tempoText = '♩ = 60';
    score.parts[0].measures[6].events[0].tempoText = '♩ = 90';
    // Bar 4 starts at 2 + 2 + 4 = 8 s. Want it at 10 s.
    const s = findTempo(score, 3, 10);
    expect(s).not.toBeNull();
    expect(s?.bpm).toBe(96);
    const applied = scaleTempi(score, s?.factor as number, 3);
    expect(applied.parts[0].measures[0].events[0].tempoText).toBe('Allegro ♩ = 96');
    expect(applied.parts[0].measures[2].events[0].tempoText).toBe('♩ = 48');
    // Marks from the bar on stay.
    expect(applied.parts[0].measures[6].events[0].tempoText).toBe('♩ = 90');
    expect(new ScoreClock(applied).secondsAt(3)).toBeCloseTo(10, 6);
  });

  it('gives up when the hit comes before the score starts or needs an impossible tempo', () => {
    const score = plain();
    score.film = { offset: 5 };
    expect(findTempo(score, 2, 4)).toBeNull();
    expect(findTempo(score, 0, 9)).toBeNull();
    expect(findTempo(score, 2, 5.01)).toBeNull();
  });
});

describe('movements', () => {
  it('runs straight on through movements, each starting again at the score tempo', () => {
    const score = plain(4);
    score.parts[0].measures[0].events[0].tempoText = '♩ = 60';
    score.bars[2] = { ...score.bars[2], movement: { title: 'II' } } as typeof score.bars[2];
    const clock = new ScoreClock(score);
    // Two bars at 60 (8 s), then the second movement back at 120 (2 s a bar).
    expect(clock.secondsAt(2)).toBeCloseTo(8, 9);
    expect(clock.secondsAt(3)).toBeCloseTo(10, 9);
  });
});
