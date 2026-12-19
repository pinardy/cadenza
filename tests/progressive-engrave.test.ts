import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { clone } from '../src/model/score';
import { engrave, startEngrave, type EngraveJob, type EngraveOptions } from '../src/render/engrave';
import type { Score } from '../src/model/types';

// jsdom has no canvas: VexFlow then measures text as best it can. Keep its warning out of the output.
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

/**
 * Two staves of half notes, two bars to a system, with a slur over each barline (so across every
 * system break) and an octave line over bars 3 to 12. Kept light, since every test draws it three
 * times and drawing costs by the note: the steps go by systems and pages, so short systems (a break
 * every two bars) cross as many of them with a fraction of the notes.
 */
function music(bars: number): Score {
  let s = '<score-partwise version="3.1"><part-list><score-part id="P1"><part-name>A</part-name></score-part><score-part id="P2"><part-name>B</part-name></score-part></part-list>';
  for (const p of [0, 1]) {
    s += `<part id="P${p + 1}">`;
    for (let m = 0; m < bars; m++) {
      s += `<measure number="${m + 1}">`;
      if (m === 0) s += '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>';
      if (p === 0 && m === 3) s += '<direction><direction-type><octave-shift type="down" size="8"/></direction-type></direction>';
      for (let n = 0; n < 2; n++) {
        const slur = n === 1 && m < bars - 1 ? '<slur type="start"/>' : n === 0 && m > 0 ? '<slur type="stop"/>' : '';
        s += `<note><pitch><step>${STEPS[(m + n + p) % 7]}</step><octave>5</octave></pitch><duration>2</duration><type>half</type>${slur ? `<notations>${slur}</notations>` : ''}</note>`;
        if (p === 0 && m === 12 && n === 0) s += '<direction><direction-type><octave-shift type="stop" size="8"/></direction-type></direction>';
      }
      s += '</measure>';
    }
    s += '</part>';
  }
  const { score } = fromMusicXml(`${s}</score-partwise>`);
  score.bars.forEach((bar, m) => {
    if (m % 2 === 1) bar.breakAfter = 'system';
  });
  return score;
}

/** Nine systems: seven below the first view, and (six to a page) three on a second page. */
const BARS = 18;

const host = () => document.body.appendChild(document.createElement('div'));
const ink = (el: HTMLElement) => el.innerHTML.replace(/ id="vf-auto\d+"/g, '');
const flush = (job: EngraveJob) => {
  while (!job.done) job.run(() => false);
  return job.layout;
};

describe.each([
  ['continuous view', { width: 900, zoom: 1 }],
  ['page view', { width: 900, zoom: 0.8, page: { size: 'a4', staff: 'medium' } }],
] as [string, Omit<EngraveOptions, 'visible'>][])('engraving in steps (%s)', (_, view) => {
  const opts = (s: Score): EngraveOptions => ({ ...view, visible: s.parts.map((p) => p.id), incremental: true });
  const score = music(BARS);

  /** The same layout and drawing as engraving everything at once. */
  const same = (el: HTMLElement, s: Score) => {
    const fresh = host();
    expect(engrave(fresh, s, opts(s))).toEqual(flushOf(el));
    expect(ink(el)).toBe(ink(fresh));
  };
  const jobs = new Map<HTMLElement, EngraveJob>();
  const flushOf = (el: HTMLElement) => flush(jobs.get(el)!);

  it('draws the first view now, the rest later, and ends as a full drawing', () => {
    const el = host();
    const job = startEngrave(el, score, opts(score), { y: 300 });
    jobs.set(el, job);
    expect(job.done).toBe(false);
    const first = job.layout;
    expect(first.systems.length).toBeGreaterThan(0);
    expect(first.measures.every((m) => m.systemIdx < first.systems.length)).toBe(true);
    const full = engrave(host(), score, opts(score));
    expect(first.systems.length).toBeLessThan(full.systems.length);
    // The fixture is as long as the steps need: all its systems, and on page view a second page.
    expect(full.systems.length).toBe(BARS / 2);
    if (full.pages) expect(full.pages.length).toBe(2);
    // Room is kept for what is to come, about as much as it will take.
    expect(first.height).toBeGreaterThan(full.height * 0.9);
    // Drawing through a bar settles it.
    expect(job.drawTo({ bar: BARS - 6 }).measures.some((m) => m.measureIdx === BARS - 6)).toBe(true);
    same(el, score);
  });

  it('ends correct when the score is edited while the rest is still being drawn', () => {
    const el = host();
    const old = startEngrave(el, score, opts(score), { y: 300 });
    old.run(() => false);
    const edited = clone(score);
    edited.parts[1].measures[BARS - 4].events[1].pitches[0].step = 'C';
    edited.parts[0].measures[2].events[0].pitches[0].step = 'C';
    jobs.set(el, startEngrave(el, edited, opts(edited), { y: 300 }));
    const stopped = old.layout;
    expect(old.run(() => true)).toBe(stopped);
    same(el, edited);
  });
});
