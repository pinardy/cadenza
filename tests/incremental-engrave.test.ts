import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { clone } from '../src/model/score';
import { engrave, type EngraveOptions, type Layout } from '../src/render/engrave';
import type { NoteEvent, Score } from '../src/model/types';

// Every test here draws whole scores in jsdom: slow on small CI runners.
vi.setConfig({ testTimeout: 30_000 });

// jsdom has no canvas: VexFlow then measures text as best it can. Keep its warning out of the output.
beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];

/**
 * `parts` staves of `bars` bars of eighth notes in 4/4. With `marks`, things that run from note to
 * note and across system breaks: ties, slurs, hairpins, octave lines, dynamics, words and lyrics.
 */
function music(parts: number, bars: number, marks = false): Score {
  let s = '<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><part-list>';
  for (let p = 0; p < parts; p++) s += `<score-part id="P${p + 1}"><part-name>Violin ${p + 1}</part-name></score-part>`;
  s += '</part-list>';
  for (let p = 0; p < parts; p++) {
    s += `<part id="P${p + 1}">`;
    let wedge = false;
    let octave = false;
    for (let m = 0; m < bars; m++) {
      s += `<measure number="${m + 1}">`;
      if (m === 0) s += '<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>';
      if (marks) {
        if (m % 4 === 0) s += `<direction placement="below"><direction-type><dynamics><${['p', 'mf', 'f'][(m / 4) % 3]}/></dynamics></direction-type></direction>`;
        if (m % 6 === 1) s += `<direction placement="above"><direction-type><words>dolce</words></direction-type></direction>`;
        if (m % 5 === 2 && !wedge) {
          s += '<direction placement="below"><direction-type><wedge type="crescendo"/></direction-type></direction>';
          wedge = true;
        }
        if (p === 0 && m % 9 === 3 && !octave) {
          s += '<direction placement="above"><direction-type><octave-shift type="down" size="8"/></direction-type></direction>';
          octave = true;
        }
      }
      for (let n = 0; n < 8; n++) {
        const tieStart = marks && m % 3 === 2 && n === 7;
        const tieStop = marks && m % 3 === 0 && m > 0 && n === 0;
        const step = tieStop ? STEPS[(m - 1 + 7 + p) % 7] : STEPS[(m + n + p) % 7];
        const oct = tieStop ? 5 : 4 + ((n >> 2) & 1);
        let notations = '';
        if (tieStart) notations += '<tied type="start"/>';
        if (tieStop) notations += '<tied type="stop"/>';
        if (marks && n === 1 && m % 2 === 0) notations += '<slur type="start" number="1"/>';
        if (marks && n === 4 && m % 2 === 0) notations += '<slur type="stop" number="1"/>';
        if (marks && n === 6 && m % 7 === 5) notations += '<slur type="start" number="1"/>';
        if (marks && n === 2 && m % 7 === 6) notations += '<slur type="stop" number="1"/>';
        s += `<note><pitch><step>${step}</step><octave>${oct}</octave></pitch><duration>1</duration>`;
        s += `${tieStart ? '<tie type="start"/>' : ''}${tieStop ? '<tie type="stop"/>' : ''}<type>eighth</type>`;
        s += `${notations ? `<notations>${notations}</notations>` : ''}${marks && n % 2 === 0 ? `<lyric number="1"><syllable>single</syllable><text>la</text></lyric>` : ''}</note>`;
        if (marks && n === 5 && wedge && m % 5 === 3) {
          s += '<direction placement="below"><direction-type><wedge type="stop"/></direction-type></direction>';
          wedge = false;
        }
        if (marks && n === 5 && octave && p === 0 && m % 9 === 6) {
          s += '<direction placement="above"><direction-type><octave-shift type="stop" size="8"/></direction-type></direction>';
          octave = false;
        }
      }
      s += '</measure>';
    }
    s += '</part>';
  }
  return fromMusicXml(`${s}</score-partwise>`).score;
}

/** A copy of the score with one note of a bar moved up a step (as an edit does: the whole score is copied). */
function raise(score: Score, partIdx: number, bar: number, note = 2): Score {
  const s = clone(score);
  const ev = s.parts[partIdx].measures[bar].events[note];
  const p = ev.pitches[0];
  const i = STEPS.indexOf(p.step);
  ev.pitches[0] = { ...p, step: STEPS[(i + 1) % 7] as typeof p.step, octave: i === 6 ? p.octave + 1 : p.octave };
  return s;
}

function host(): HTMLElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
}

/** The drawing with VexFlow's own running ids (which differ from one drawing to the next) left out. */
function ink(el: HTMLElement): string {
  return el.innerHTML.replace(/ id="vf-auto\d+"/g, '');
}

/** Each system's drawing, in order. */
function drawings(el: HTMLElement): SVGSVGElement[] {
  return Array.from(el.querySelectorAll<SVGSVGElement>('svg')).filter((svg) => !svg.classList.contains('page'));
}

const views: [string, Omit<EngraveOptions, 'visible'>][] = [
  ['continuous view', { width: 900, zoom: 1 }],
  ['page view', { width: 900, zoom: 0.8, page: { size: 'a4', staff: 'medium' } }],
];

describe.each(views)('incremental engraving (%s)', (_, view) => {
  const optsFor = (score: Score): EngraveOptions => ({ ...view, visible: score.parts.map((p) => p.id) });

  /** Draw `edits` one after another in one container, and each also from scratch: both must agree. */
  function check(scores: Score[]): { el: HTMLElement; layouts: Layout[] } {
    const el = host();
    const layouts: Layout[] = [];
    for (const score of scores) {
      const layout = engrave(el, score, { ...optsFor(score), incremental: true });
      const fresh = host();
      const full = engrave(fresh, score, optsFor(score));
      expect(layout).toEqual(full);
      expect(ink(el)).toBe(ink(fresh));
      fresh.remove();
      layouts.push(layout);
    }
    return { el, layouts };
  }

  it('draws again only the system an edit changed', () => {
    // Short systems (a break every three bars) make many systems, and a second page, of few notes.
    const score = music(2, 24);
    score.bars.forEach((b, m) => {
      if (m % 3 === 2) b.breakAfter = 'system';
    });
    const el = host();
    const first = engrave(el, score, { ...optsFor(score), incremental: true });
    expect(first.systems.length).toBeGreaterThan(6);
    const before = drawings(el);
    const pagesBefore = Array.from(el.querySelectorAll('svg.page'));
    // The middle bar of its system: an edit in a system's first or last bar draws the system next to it again too.
    const bar = 19;
    const edited = raise(score, 1, bar);
    const layout = engrave(el, edited, { ...optsFor(edited), incremental: true });
    const after = drawings(el);
    // Page view: the pages stay, the system's drawing is swapped in on its page.
    expect(Array.from(el.querySelectorAll('svg.page'))).toEqual(pagesBefore);
    Array.from(el.querySelectorAll('svg.page')).forEach((page, i) => expect(page).toBe(pagesBefore[i]));
    expect(after.length).toBe(before.length);
    const changed = layout.systems.find((s) => s.firstMeasure <= bar && s.lastMeasure >= bar)!.idx;
    after.forEach((svg, i) => {
      if (i === changed) expect(svg).not.toBe(before[i]);
      else expect(svg).toBe(before[i]);
    });
    // The same as drawing everything again.
    const fresh = host();
    expect(layout).toEqual(engrave(fresh, edited, optsFor(edited)));
    expect(ink(el)).toBe(ink(fresh));
  });

  it('matches a full drawing through a series of edits with marks across system breaks', () => {
    let score = music(2, 40, true);
    const scores = [score];
    for (const [p, bar] of [
      [0, 20],
      [1, 5],
      [0, 11],
      [0, 12],
      [1, 39],
      [0, 0],
    ] as const) {
      score = raise(score, p, bar, (bar % 6) + 1);
      scores.push(score);
    }
    const { el } = check(scores);
    // When nothing changed, only systems that a slur, tie, hairpin or line runs into or out of are drawn again.
    const kept = drawings(el);
    engrave(el, clone(score), { ...optsFor(score), incremental: true });
    const again = drawings(el);
    expect(again.length).toBe(kept.length);
    expect(again.filter((svg, i) => svg === kept[i]).length).toBeGreaterThan(0);
    expect(again.filter((svg, i) => svg !== kept[i]).length).toBeGreaterThan(0);
  });

  it('draws everything again when an option or a score setting changes', () => {
    const score = music(1, 24);
    const el = host();
    engrave(el, score, { ...optsFor(score), incremental: true });
    const before = drawings(el);
    const tempo = { ...clone(score), tempo: score.tempo + 10 };
    engrave(el, tempo, { ...optsFor(tempo), incremental: true });
    for (const svg of drawings(el)) expect(before).not.toContain(svg);
    const named = engrave(el, tempo, { ...optsFor(tempo), incremental: true, noteNames: 'inside' });
    const fresh = host();
    expect(named).toEqual(engrave(fresh, tempo, { ...optsFor(tempo), noteNames: 'inside' }));
    expect(ink(el)).toBe(ink(fresh));
  });

  it('matches a full drawing of a part with multi-bar rests', () => {
    // jsdom measures VexFlow's glyphs as nothing wide, which a multi-bar rest cannot be drawn with: give text some size.
    const getContext = HTMLCanvasElement.prototype.getContext;
    const metrics = (text: string) => ({ width: 9 * text.length, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 9 * text.length, fontBoundingBoxAscent: 9, fontBoundingBoxDescent: 3 });
    HTMLCanvasElement.prototype.getContext = (() => ({ font: '', measureText: metrics })) as never;
    try {
      const score = music(2, 60, true);
      const rest = (m: number): NoteEvent => ({ id: `rest${m}`, base: 'w', dots: 0, pitches: [], measureRest: true });
      for (let m = 9; m < 26; m++) score.parts[0].measures[m] = { events: [rest(m)] };
      const part = (s: Score): EngraveOptions => ({ ...optsFor(s), visible: [s.parts[0].id], multiRests: true, partName: s.parts[0].name });
      const el = host();
      let s = score;
      for (const bar of [40, 5, 31, 50]) {
        s = raise(s, 0, bar);
        const layout = engrave(el, s, { ...part(s), incremental: true });
        const fresh = host();
        expect(layout).toEqual(engrave(fresh, s, part(s)));
        expect(ink(el)).toBe(ink(fresh));
        expect(layout.measures.filter((m) => m.measureIdx >= 9 && m.measureIdx < 26).length).toBe(17);
        fresh.remove();
      }
    } finally {
      HTMLCanvasElement.prototype.getContext = getContext;
    }
  });

  it('matches a full drawing of a part for a transposing instrument, written and at concert pitch', () => {
    const score = music(2, 60, true);
    score.parts[0].instrument = 'clarinet';
    const part = (s: Score): EngraveOptions => ({ ...optsFor(s), visible: [s.parts[0].id], partName: s.parts[0].name });
    const el = host();
    let s = score;
    for (const concertPitch of [false, true]) {
      for (const bar of [40, 5, 31]) {
        s = raise(s, 0, bar);
        const layout = engrave(el, s, { ...part(s), concertPitch, incremental: true });
        const fresh = host();
        expect(layout).toEqual(engrave(fresh, s, { ...part(s), concertPitch }));
        expect(ink(el)).toBe(ink(fresh));
        fresh.remove();
      }
    }
  });

  it('follows bars added and taken away', () => {
    const score = music(2, 30, true);
    const longer = clone(score);
    longer.bars.push(clone(longer.bars[29]));
    for (const p of longer.parts) p.measures.push(clone(p.measures[29]));
    const shorter = clone(score);
    shorter.bars.splice(3, 1);
    for (const p of shorter.parts) p.measures.splice(3, 1);
    check([score, longer, shorter, score]);
  });
});
