import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { guessSystems, SystemBreaker, type BreakRules } from '../src/render/breaks';
import { engrave, startEngrave, type EngraveJob, type EngraveOptions, type Layout } from '../src/render/engrave';
import { drawInSlices, PLACE_EVERY_MS, SLICE_MS, type SliceTimers } from '../src/render/slices';

// Opening a long score: its bars are measured and broken into systems as far as they are drawn, in slices.

describe('breaking systems a system at a time', () => {
  const widths = Array.from({ length: 40 }, (_, m) => 60 + ((m * 37) % 50));
  const rules = (asked: number[] = []): BreakRules => ({
    barCount: widths.length,
    natural: (m) => (asked.push(m), widths[m]),
    start: () => 30,
    inline: (m) => (m % 9 === 0 ? 12 : 0),
    firstX: 60,
    x: 20,
    pageW: 500,
    margin: 10,
    forced: (m) => m === 17,
  });

  it('finds the same systems as breaking the whole score, measuring only a system ahead', () => {
    const whole = new SystemBreaker(rules()).all();
    expect(whole.length).toBeGreaterThan(8);
    expect(whole.some((s) => s.last === 17)).toBe(true);
    const asked: number[] = [];
    const lazy = new SystemBreaker(rules(asked));
    expect(lazy.settle(2)).toBe(true);
    expect(lazy.systems.slice(0, 3)).toEqual(whole.slice(0, 3));
    // Bars measured: through the system after, and the bar that did not fit on it.
    expect(Math.max(...asked)).toBeLessThanOrEqual(whole[3].last + 1);
    expect(lazy.done).toBe(false);
    // The rest is a guess that covers every bar left, cut at the break asked for.
    const guess = guessSystems(lazy, widths.length, (m) => m === 17);
    expect(guess[0].first).toBe(lazy.nextBar);
    expect(guess.at(-1)!.last).toBe(widths.length - 1);
    expect(guess.some((g) => g.last === 17)).toBe(lazy.nextBar <= 17);
    for (let i = 0; lazy.settle(i); i++) expect(lazy.systems[i]).toEqual(whole[i]);
    expect(lazy.systems).toEqual(whole);
    expect(lazy.settle(whole.length)).toBe(false);
  });
});

describe('drawing in slices', () => {
  /** A job of `total` systems; each run draws one and takes 10 ms. */
  function fake(total: number) {
    let now = 0;
    let drawn = 0;
    let placed = 0;
    let layout = { systems: [] } as unknown as Layout;
    const idle: (() => void)[] = [];
    const soon: (() => void)[] = [];
    const queue = (list: (() => void)[]) => (run: () => void) => {
      list.push(run);
      return () => void list.splice(list.indexOf(run), 1);
    };
    const timers: SliceTimers = { now: () => now, idle: (run) => queue(idle)(() => run(20)), soon: queue(soon) };
    const job: EngraveJob = {
      get layout() {
        return layout;
      },
      get done() {
        return placed === total;
      },
      run(more, later) {
        do {
          drawn++;
          now += 10;
        } while (drawn < total && more());
        if (!later || drawn === total || (later.unless?.bar !== undefined && drawn > later.unless.bar)) {
          placed = drawn;
          layout = { systems: [] } as unknown as Layout;
        }
        return layout;
      },
      drawTo: () => layout,
      reached: (t) => placed > (t.bar ?? -1),
      setZoom: () => {},
      cancel: () => {},
    };
    return { job, timers, idle, soon, state: () => ({ drawn, placed, now }) };
  }

  it('draws when idle, puts the drawing into the page now and then, and shows it at the end', () => {
    const f = fake(60);
    const show = vi.fn();
    const drawn = vi.fn();
    drawInSlices(f.job, { show, drawn, fail: () => {} }, f.timers);
    expect(f.soon.length).toBe(0);
    f.idle.shift()!();
    // One slice: as long as the browser is idle for (20 ms), then it waits for the next idle moment.
    expect(f.state()).toMatchObject({ drawn: 2, placed: 0 });
    expect(f.idle.length).toBe(1);
    while (f.idle.length) f.idle.shift()!();
    expect(f.job.done).toBe(true);
    expect(show).toHaveBeenCalledTimes(1);
    expect(drawn.mock.calls.length).toBeGreaterThan(0);
    expect(drawn.mock.calls.length).toBeLessThanOrEqual(Math.ceil((60 * 10) / PLACE_EVERY_MS));
  });

  it('hurries to a place that is waited for in tasks of its own, and shows it when reached', () => {
    const f = fake(60);
    const show = vi.fn();
    const slices = drawInSlices(f.job, { show, drawn: () => {}, fail: () => {} }, f.timers);
    slices.hurry({ bar: 12 });
    expect(f.idle.length).toBe(0);
    let tasks = 0;
    while (f.soon.length) {
      const before = f.state().now;
      f.soon.shift()!();
      tasks++;
      // No slice holds the page up for longer than a slice and the system it ends on.
      expect(f.state().now - before).toBeLessThanOrEqual(SLICE_MS + 10);
    }
    expect(tasks).toBeGreaterThan(1);
    expect(f.state().placed).toBeGreaterThanOrEqual(13);
    expect(f.job.done).toBe(false);
    expect(show).toHaveBeenCalledTimes(1);
    // Then back to idle time; stopping leaves the rest undrawn.
    expect(f.idle.length).toBe(1);
    slices.stop();
    expect(f.idle.length).toBe(0);
  });
});

describe('engraving a score as far as it is wanted', () => {
  beforeAll(() => {
    // jsdom has no canvas: VexFlow then measures text as best it can. Keep its warning out of the output.
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  it('stops at its limit before a far bar, keeps what it drew out of the page when asked, and ends as a full drawing', () => {
    const music = (bars: number) => {
      let xml = '<score-partwise version="3.1"><part-list><score-part id="P1"><part-name>A</part-name></score-part></part-list><part id="P1">';
      for (let m = 0; m < bars; m++) {
        xml += `<measure number="${m + 1}">${m === 0 ? '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>' : ''}`;
        for (let n = 0; n < 4; n++) xml += `<note><pitch><step>${'CDEFGAB'[(m + n) % 7]}</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>`;
        xml += '</measure>';
      }
      return fromMusicXml(`${xml}</part></score-partwise>`).score;
    };
    const score = music(24);
    const opts: EngraveOptions = { width: 500, zoom: 1, visible: [score.parts[0].id], incremental: true };
    const host = () => document.body.appendChild(document.createElement('div'));
    const ink = (el: HTMLElement) => el.innerHTML.replace(/ id="vf-auto\d+"/g, '');
    const el = host();
    const job = startEngrave(el, score, opts, { y: 0 });
    expect(job.layout.systems.length).toBe(1);
    expect(el.hasAttribute('data-drawing')).toBe(true);
    // A far bar, and no time: one more system, and the bar is still to come.
    expect(job.drawTo({ bar: 23, limit: 0 }).systems.length).toBe(2);
    expect(job.reached({ bar: 23 })).toBe(false);
    // Drawn but not put into the page: the layout and the page stay as they were.
    const before = job.layout;
    const systems = el.querySelectorAll('.system').length;
    expect(job.run(() => false, {})).toBe(before);
    expect(el.querySelectorAll('.system').length).toBe(systems);
    // The next ordinary step puts in what waited.
    expect(job.run(() => false).systems.length).toBe(4);
    while (!job.done) job.run(() => true, {});
    expect(el.hasAttribute('data-drawing')).toBe(false);
    const fresh = host();
    expect(job.layout).toEqual(engrave(fresh, score, opts));
    expect(ink(el)).toBe(ink(fresh));
    // Page view, every step but the first kept out of the page until the last.
    const long = music(48);
    long.bars[20].breakAfter = 'page';
    const paged: EngraveOptions = { ...opts, visible: [long.parts[0].id], zoom: 0.8, page: { size: 'a4', staff: 'medium' } };
    const pages = host();
    const later = startEngrave(pages, long, paged, { y: 0 });
    expect(later.done).toBe(false);
    while (!later.done) later.run(() => false, {});
    const whole = host();
    expect(later.layout).toEqual(engrave(whole, long, paged));
    expect(ink(pages)).toBe(ink(whole));
  });
});
