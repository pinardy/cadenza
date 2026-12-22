import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTimeline } from '../src/audio/timeline';
import { canRepeat, clearBarRepeats, playedRepeats, repeatWords, signAt, signLooks, sourceBar, writeOutRepeats } from '../src/model/barRepeats';
import { setBarRepeat, settleBarRepeats, type BarRepeatResult } from '../src/model/barRepeatEdits';
import { addMovement } from '../src/model/movements';
import { appendBars, deleteBar, deleteEvent, enterNote, enterNoteAt, insertBar, setPickup, setTime } from '../src/model/edit';
import { setSlashes } from '../src/model/guitar';
import { multiRestGroups } from '../src/model/pages';
import { clearPassage, copyRange, copyWithSigns, pasteClip, rangeSemitones, repeatRange, type Range } from '../src/model/range';
import { checkSharing, clone, newScore, validate } from '../src/model/score';
import { setChordSymbol } from '../src/model/text';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { toMusicXml } from '../src/io/musicxmlExport';
import { toMidi } from '../src/io/midi';
import * as cmd from '../src/state/commands';
import { store } from '../src/state/store';
import { describeSelection } from '../src/ui/describe';
import { selectionStatus } from '../src/ui/StatusBar';
import type { Pitch, Score, Selection } from '../src/model/types';
import { engrave, type EngraveOptions } from '../src/render/engrave';
import { voicesOf } from '../src/model/voices';

const Q = { base: 'q', dots: 0 } as const;
const QUARTER = 10080;
const p = (step: Pitch['step'], octave = 4, alter = 0): Pitch => ({ step, alter, octave });

beforeAll(() => {
  checkSharing(true);
  // jsdom has no canvas: VexFlow then measures text as best it can. Keep its warning out of the output.
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(() => checkSharing(false));

/** A score with the given notes, bar by bar ("C D E F", one quarter note each; "" is an empty bar), the same on every staff. */
function music(bars: string[], instruments = ['violin']): Score {
  let score = newScore({ bars: bars.length, instruments });
  score.parts.forEach((part) =>
    bars.forEach((notes, m) =>
      notes.split(' ').forEach((n, beat) => {
        if (n && n !== '-') score = enterNoteAt(score, part.id, m, beat * QUARTER, [p(n as Pitch['step'])], Q, false)!.score;
      }),
    ),
  );
  expect(score.bars).toHaveLength(bars.length);
  return clone(score);
}

/** What every bar plays, written as `music` takes it. */
function plays(score: Score, partIdx = 0): string[] {
  return playedRepeats(score).parts[partIdx].measures.map((m) => m.events.map((e) => e.pitches.map((q) => q.step).join('+') || '-').join(' ').replace(/^-( -)*$/, ''));
}

/** The bars as written: % for a sign of one bar, %2a and %2b for the halves of a two-bar one. */
function written(score: Score, partIdx = 0): string[] {
  const part = score.parts[partIdx];
  return part.measures.map((m, i) => {
    const sign = signAt(part, i);
    if (sign) return `%${sign.span > 1 ? `${sign.span}${'abcd'[i - sign.first]}` : ''}`;
    expect(m.barRepeat).toBeUndefined();
    return m.events.map((e) => e.pitches.map((q) => q.step).join('+') || '-').join(' ').replace(/^-( -)*$/, '');
  });
}

const ids = (score: Score) => score.parts.map((q) => q.id);
function sign(score: Score, from: number, to = from, span: 1 | 2 | 4 = 1, partIds = ids(score)): Score {
  const res = setBarRepeat(score, partIds, from, to, span);
  if ('problem' in res) throw new Error(res.problem);
  expect(validate(res.score)).toEqual([]);
  return settleBarRepeats(score, res.score);
}
/** An edit as the app commits it: signs are settled after it. */
function edit(score: Score, res: { score: Score } | null): Score {
  const out = settleBarRepeats(score, res!.score);
  expect(validate(out)).toEqual([]);
  return out;
}
const at = (score: Score, m: number, i = 0, partIdx = 0): Selection => ({ partId: score.parts[partIdx].id, eventId: score.parts[partIdx].measures[m].events[i].id });
const bars = (score: Score, from: number, to = from): Range => ({ fromBar: from, fromTick: 0, toBar: to, toTick: 4 * QUARTER, partIds: ids(score) });

const ABCD = 'A B C D';
const EFGA = 'E F G A';

describe('a bar repeat sign', () => {
  it('plays the bar before, through a chain, and follows its changes', () => {
    let score = sign(music([ABCD, '', '', EFGA, '']), 1, 2);
    score = sign(score, 4);
    expect(written(score)).toEqual([ABCD, '%', '%', EFGA, '%']);
    expect(plays(score)).toEqual([ABCD, ABCD, ABCD, EFGA, EFGA]);
    expect(sourceBar(score, score.parts[0], 2)).toBe(0);
    const next = edit(score, enterNote(score, at(score, 0, 1), [p('G')], Q));
    expect(written(next)).toEqual(['A G C D', '%', '%', EFGA, '%']);
    expect(plays(next)).toEqual(['A G C D', 'A G C D', 'A G C D', EFGA, EFGA]);
  });

  it('of two bars plays the two before, and of four the four before', () => {
    const two = sign(music([ABCD, EFGA, '', '', '', '']), 2, 5, 2);
    expect(written(two)).toEqual([ABCD, EFGA, '%2a', '%2b', '%2a', '%2b']);
    expect(plays(two)).toEqual([ABCD, EFGA, ABCD, EFGA, ABCD, EFGA]);
    const four = sign(music(['A', 'B', 'C', 'D', '', '', '', '']), 4, 4, 4);
    expect(plays(four).slice(4)).toEqual(plays(four).slice(0, 4));
  });

  it('of one selected bar and two bars takes the next bar too', () => {
    expect(written(sign(music([ABCD, EFGA, '', '', '']), 2, 2, 2))).toEqual([ABCD, EFGA, '%2a', '%2b', '']);
  });

  it('is put on and taken off by the same command, passing over the first bar', () => {
    const score = sign(music([ABCD, EFGA, 'C', '']), 0, 3);
    expect(written(score)).toEqual([ABCD, '%', '%', '%']);
    expect(written(sign(score, 0, 3))).toEqual([ABCD, '', '', '']);
    // Another length replaces the signs there.
    expect(written(sign(score, 2, 3, 2))).toEqual([ABCD, '%', '%2a', '%2b']);
  });

  it('says why a bar cannot have one', () => {
    const score = music([ABCD, EFGA, '']);
    expect(setBarRepeat(score, ids(score), 0, 0, 1)).toEqual({ problem: 'first' });
    expect(setBarRepeat(score, ids(score), 1, 1, 2)).toEqual({ problem: 'first' });
    expect(setBarRepeat(score, ids(score), 2, 2, 2)).toEqual({ problem: 'room' });
    const waltz = setTime(score, 1, { beats: 3, beatType: 4 })!.score;
    expect(setBarRepeat(waltz, ids(waltz), 1, 1, 1)).toEqual({ problem: 'time' });
    expect((setBarRepeat(waltz, ids(waltz), 2, 2, 1) as BarRepeatResult).made).toBe(1);
  });

  it('goes on the chosen staves only', () => {
    const score = music([ABCD, ''], ['piano']);
    const one = sign(score, 1, 1, 1, [score.parts[1].id]);
    expect(written(one, 0)).toEqual([ABCD, '']);
    expect(written(one, 1)).toEqual([ABCD, '%']);
    const both = sign(score, 1);
    expect([written(both, 0)[1], written(both, 1)[1]]).toEqual(['%', '%']);
  });

  it('is counted over every fourth bar of a run', () => {
    const score = sign(music([ABCD, ...Array(9).fill('')]), 1, 9);
    expect(signLooks(score.parts[0]).map((s) => s?.number)).toEqual([undefined, 0, 0, 4, 0, 0, 0, 8, 0, 0]);
  });

  it('is described by the bars it repeats', () => {
    const score = sign(sign(music([ABCD, '', '', '', '']), 1, 2), 3, 4, 2);
    const words = (m: number) => repeatWords(score, score.parts[0], m);
    expect([0, 1, 2, 3, 4].map(words)).toEqual([null, 'Repeat of bar 1', 'Repeat of bar 1', 'Repeat of bar 1', 'Repeat of bar 1']);
    const pickup = setPickup(music(['A', EFGA, '']), QUARTER)!.score;
    expect(repeatWords(sign(pickup, 2), sign(pickup, 2).parts[0], 2)).toBe('Repeat of bar 1');
  });
});

describe('writing into, deleting and writing out', () => {
  it('a note written into a sign makes it a normal bar, and later signs repeat that', () => {
    const score = sign(music([ABCD, '', '']), 1, 2);
    const next = edit(score, enterNote(score, at(score, 1), [p('G')], Q));
    expect(written(next)).toEqual([ABCD, 'G - -', '%']);
    expect(plays(next)[2]).toBe('G - -');
  });

  it('writing into half of a two-bar sign writes the other half out', () => {
    const score = sign(music([ABCD, EFGA, '', '']), 2, 3, 2);
    const next = edit(score, enterNote(score, at(score, 2), [p('G')], Q));
    expect(written(next)).toEqual([ABCD, EFGA, 'G - -', EFGA]);
  });

  it('Delete takes a whole sign off', () => {
    const score = sign(music([ABCD, EFGA, '', '']), 2, 3, 2);
    expect(written(edit(score, deleteEvent(score, at(score, 3))))).toEqual([ABCD, EFGA, '', '']);
    const one = sign(music([ABCD, '', '']), 1, 2);
    expect(written(edit(one, clearPassage(one, bars(one, 1))))).toEqual([ABCD, '', '%']);
    expect(clearBarRepeats(one, ids(one), 0, 2).removed).toBe(2);
  });

  it('writes signs out as notes with ids of their own', () => {
    const score = sign(music([ABCD, EFGA, '', '', '']), 2, 3, 2);
    const chain = sign(score, 4);
    const res = writeOutRepeats(chain, ids(chain), 0, 4);
    expect(res.removed).toBe(3);
    expect(written(res.score)).toEqual([ABCD, EFGA, ABCD, EFGA, EFGA]);
    const all = res.score.parts[0].measures.flatMap((m) => m.events.map((e) => e.id));
    expect(new Set(all).size).toBe(all.length);
    expect(all.some((id) => id.includes('~'))).toBe(false);
    // The cursor stays on the bar.
    expect(res.score.parts[0].measures[2].events[0].id).toBe(chain.parts[0].measures[2].events[0].id);
  });

  it('slashes take the place of a sign, and a sign that of slashes', () => {
    const score = sign(music([ABCD, '']), 1);
    const slashed = setSlashes(score, ids(score), 1, 1, 'beat')!;
    expect(slashed.parts[0].measures[1].barRepeat).toBeUndefined();
    expect(sign(slashed, 1).parts[0].measures[1].slash).toBeUndefined();
  });
});

describe('when the bars around it change', () => {
  it('bars put in or taken out before both change nothing', () => {
    const score = sign(music([EFGA, ABCD, '', '']), 2, 3);
    expect(written(edit(score, insertBar(score, 1)))).toEqual([EFGA, '', ABCD, '%', '%']);
    expect(written(edit(score, deleteBar(score, 0)))).toEqual([ABCD, '%', '%']);
    expect(written(edit(score, appendBars(score, 1)))).toEqual([EFGA, ABCD, '%', '%', '']);
  });

  it('a bar put in between turns the sign after it into the notes it played', () => {
    const score = sign(music([ABCD, '', '']), 1, 2);
    expect(written(edit(score, insertBar(score, 1)))).toEqual([ABCD, '', ABCD, '%']);
    expect(written(edit(score, insertBar(score, 2)))).toEqual([ABCD, '%', '', ABCD]);
  });

  it('deleting the bar repeated leaves its notes in the sign', () => {
    const score = sign(music([EFGA, ABCD, '', '']), 2, 3);
    expect(written(edit(score, deleteBar(score, 1)))).toEqual([EFGA, ABCD, '%']);
    // A sign deleted from the middle of a chain changes nothing.
    expect(written(edit(score, deleteBar(score, 2)))).toEqual([EFGA, ABCD, '%']);
    const first = sign(music([ABCD, '']), 1);
    expect(written(edit(first, deleteBar(first, 0)))).toEqual([ABCD]);
  });

  it('a bar put into, or taken from, a two-bar sign writes it out', () => {
    const score = sign(music([ABCD, EFGA, '', '']), 2, 3, 2);
    expect(written(edit(score, insertBar(score, 3)))).toEqual([ABCD, EFGA, ABCD, '', EFGA]);
    expect(written(edit(score, deleteBar(score, 2)))).toEqual([ABCD, EFGA, EFGA]);
  });

  it('never repeats a bar of another length', () => {
    const score = sign(music([ABCD, '', '', '']), 1, 3);
    const waltz = edit(score, setTime(score, 2, { beats: 3, beatType: 4 }));
    expect(written(waltz)).toEqual([ABCD, '%', 'A B C', '%']);
    // The whole piece: the signs follow the shorter bar.
    const all = edit(score, setTime(score, 0, { beats: 3, beatType: 4 }));
    expect(written(all)).toEqual(['A B C', '%', '%', '%']);
    expect(plays(all)[3]).toBe('A B C');
    // The same length under another name is fine.
    expect(written(edit(score, setTime(score, 2, { beats: 2, beatType: 2 })))).toEqual([ABCD, '%', '%', '%']);
    // A pickup in front.
    expect(written(edit(score, setPickup(score, QUARTER)))).toEqual(['A', ABCD, '%', '%']);
  });

  it('never repeats across the start of a movement', () => {
    const score = addMovement(music([ABCD, EFGA]), 1, 'Two', 3)!.score;
    expect(canRepeat(score, 2, 1)).toBe(false);
    expect(canRepeat(score, 3, 1)).toBe(true);
    expect(setBarRepeat(score, ids(score), 2, 2, 1)).toEqual({ problem: 'first' });
  });

  it('is not part of a multi-bar rest', () => {
    const score = sign(music([ABCD, '', '', '', '', '']), 1, 2);
    const groups = JSON.stringify(multiRestGroups(score, score.parts));
    expect(groups).toContain('3');
    expect(groups).not.toContain('"first":1');
  });
});

describe('copying and moving', () => {
  it('a passage with signs pastes as signs where they can repeat, else as notes', () => {
    const score = sign(music([ABCD, '', EFGA, '', '']), 1);
    const both = copyWithSigns(score, bars(score, 0, 1));
    expect(written(pasteClip(score, both, ids(score), { bar: 3, tick: 0 })!.score)).toEqual([ABCD, '%', EFGA, ABCD, '%']);
    // A sign alone repeats what is before it in its new place.
    const alone = copyWithSigns(score, bars(score, 1));
    const pasted = pasteClip(score, alone, ids(score), { bar: 3, tick: 0 })!.score;
    expect(written(pasted)).toEqual([ABCD, '%', EFGA, '%', '']);
    expect(plays(pasted)[3]).toBe(EFGA);
    // At the start of the score, and off the barline: the notes.
    expect(written(pasteClip(score, alone, ids(score), { bar: 0, tick: 0 })!.score)[0]).toBe(ABCD);
    expect(written(pasteClip(score, alone, ids(score), { bar: 3, tick: QUARTER })!.score).slice(3)).toEqual(['- A B C', 'D - -']);
    // The R key.
    expect(written(repeatRange(score, bars(score, 0, 1))!.score)).toEqual([ABCD, '%', ABCD, '%', '']);
  });

  it('other commands that move music around get the notes', () => {
    const score = sign(music([ABCD, '']), 1);
    expect(copyRange(score, bars(score, 1)).staves[0].lanes[0].notes).toHaveLength(4);
  });

  it('follows its source when that is transposed, and is left alone itself', () => {
    const score = sign(music([ABCD, '']), 1);
    const up = rangeSemitones(score, bars(score, 0), 2)!;
    expect(plays(up)[1]).toBe(plays(up)[0]);
    expect(plays(up)[0]).not.toBe(ABCD);
    expect(rangeSemitones(score, bars(score, 1), 2)).toBeNull();
  });
});

describe('what is played', () => {
  it('sounds in playback, with every repeat of the form', () => {
    const score = sign(music([ABCD, '', '']), 1, 2);
    const notes = buildTimeline(score).notes;
    expect(notes).toHaveLength(12);
    const looped = clone(score);
    looped.bars[1].repeatStart = true;
    looped.bars[1].repeatEnd = true;
    // The sign means the bar written before it, also the second time round.
    expect(buildTimeline(looped).notes).toHaveLength(16);
  });

  it('plays every voice, and says a dynamic only once', () => {
    const score = clone(music([ABCD, '']));
    score.parts[0].measures[0].events[0].dynamic = 'f';
    score.parts[0].measures[0].voice2 = clone(score.parts[0].measures[0].events).map((e) => ({ ...e, id: `${e.id}v2`, dynamic: undefined }));
    const out = playedRepeats(sign(score, 1)).parts[0].measures[1];
    expect(voicesOf(out).map((v) => v.events.length)).toEqual([4, 4]);
    expect(out.events[0].dynamic).toBeUndefined();
    const louder = clone(score);
    louder.parts[0].measures[0].events[2].dynamic = 'p';
    expect(playedRepeats(sign(louder, 1)).parts[0].measures[1].events.map((e) => e.dynamic)).toEqual(['f', undefined, 'p', undefined]);
  });

  it('keeps ties into the next repeat and drops lines cut in half', () => {
    const score = clone(music(['A B C A', '', EFGA]));
    const [a, , , d] = score.parts[0].measures[0].events;
    d.tie = true;
    a.slurEnd = true;
    d.slurStart = true;
    const one = playedRepeats(sign(score, 1)).parts[0].measures[1].events;
    expect([one[0].slurEnd, one[3].slurStart, one[3].tie]).toEqual([undefined, undefined, undefined]);
    const two = playedRepeats(sign(score, 1, 2)).parts[0].measures;
    expect([two[1].events[3].tie, two[2].events[3].tie]).toEqual([true, undefined]);
  });

  it('its own chord symbols win over the ones repeated, and stay when it is made or written out', () => {
    let score = music([ABCD, '', '']);
    score = setChordSymbol(score, at(score, 0), 'C')!.score;
    score = setChordSymbol(score, at(score, 0, 2), 'G7')!.score;
    score = setChordSymbol(score, at(score, 1), 'F')!.score;
    const signs = sign(score, 1, 2);
    const chords = (s: Score) => s.parts[0].measures.map((m) => m.events.map((e) => e.chordSymbol).filter(Boolean).join(' '));
    expect(chords(signs)).toEqual(['C G7', 'F', '']);
    expect(chords(playedRepeats(signs))).toEqual(['C G7', 'F', 'F']);
    expect(chords(writeOutRepeats(signs, ids(signs), 1, 1).score)[1]).toBe('F');
  });

  it('a chord symbol in the middle of a repeated bar keeps its beat', () => {
    let score = music([ABCD, ABCD]);
    score = setChordSymbol(score, at(score, 1, 2), 'G7')!.score;
    const signs = sign(score, 1);
    expect(written(signs)).toEqual([ABCD, '%']);
    expect(playedRepeats(signs).parts[0].measures[1].events.map((e) => e.chordSymbol)).toEqual([undefined, undefined, 'G7', undefined]);
  });
});

describe('drawing', () => {
  const draw = (score: Score, host = document.createElement('div'), incremental = false, extra: Partial<EngraveOptions> = {}) => {
    const layout = engrave(host, score, { width: 1100, zoom: 1, visible: ids(score), incremental, ...extra });
    return { host, layout };
  };
  const svg = (host: HTMLElement) => [...host.querySelectorAll('svg')].map((s) => s.outerHTML.replace(/vf-auto\d+|auto\d+/g, '')).join('\n');
  const GLYPH = { 1: '\uE500', 2: '\uE501', 4: '\uE502' } as const;
  const count = (host: HTMLElement, span: 1 | 2 | 4) => [...host.querySelectorAll('.vf-bar-repeat > text')].filter((t) => t.textContent === GLYPH[span]).length;

  it('draws one sign for each, and no rests under them', () => {
    const one = sign(music([ABCD, '', '', '']), 1, 2);
    const { host, layout } = draw(one);
    expect([count(host, 1), count(host, 2)]).toEqual([2, 0]);
    // The empty last bar keeps its rest; every bar can still be selected.
    expect(host.querySelectorAll('.vf-stavenote')).toHaveLength(5);
    expect(layout.events.filter((e) => e.measureIdx === 1)).toHaveLength(1);
    expect(host.querySelector(`#vf-${one.parts[0].measures[1].events[0].id}`)?.textContent).toBe(GLYPH[1]);
    const two = sign(music([ABCD, EFGA, '', ''], ['piano']), 2, 2, 2);
    const piano = draw(two).host;
    expect(count(piano, 2)).toBe(2);
    // One number for both staves of the piano, over the upper one.
    expect([...piano.querySelectorAll('.vf-bar-repeat > text')].filter((t) => t.textContent === '\uE882')).toHaveLength(1);
  });

  it('centres a two-bar sign on the barline', () => {
    const { layout } = draw(sign(music([ABCD, EFGA, '', '']), 2, 2, 2));
    const [a, b] = [2, 3].map((m) => layout.events.find((e) => e.measureIdx === m)!);
    const barline = layout.measures.find((m) => m.measureIdx === 3)!.x;
    expect(a.x + a.w / 2).toBeCloseTo(barline);
    expect(b.x).toBe(a.x);
  });

  it('keeps a two-bar sign on one line, or draws it on both when a break is asked for inside it', () => {
    for (let width = 500; width < 900; width += 50) {
      const score = sign(music([ABCD, EFGA, ...Array(8).fill('')]), 2, 9, 2);
      const { host, layout } = draw(score, undefined, false, { width });
      expect(count(host, 2)).toBe(4);
      const system = (m: number) => layout.measures.find((x) => x.measureIdx === m)!.systemIdx;
      for (const m of [2, 4, 6, 8]) expect(system(m)).toBe(system(m + 1));
    }
    const cut = clone(sign(music([ABCD, EFGA, '', '']), 2, 2, 2));
    cut.bars[2].breakAfter = 'system';
    expect(count(draw(cut).host, 2)).toBe(2);
  });

  it('drawn again after an edit, it looks as when drawn from nothing', () => {
    const base = sign(music([ABCD, EFGA, ...Array(14).fill('')]), 1, 12);
    const host = document.createElement('div');
    draw(base, host, true);
    const steps: ((s: Score) => Score)[] = [
      // The count over bars 4, 8 and 12 moves; a run broken in the first line changes later lines.
      (s) => edit(s, enterNote(s, at(s, 2), [p('G')], Q)),
      (s) => edit(s, enterNote(s, at(s, 0), [p('G', 4, 1)], Q)),
      (s) => sign(s, 5, 6, 2),
      (s) => sign(s, 13, 13, 1),
      (s) => sign(s, 13, 13, 1),
      (s) => edit(s, insertBar(s, 4)),
    ];
    let score = base;
    for (const step of steps) {
      score = step(score);
      draw(score, host, true);
      expect(svg(host)).toBe(svg(draw(score).host));
    }
  });

  it('a reminder accidental after a sign follows the bar it repeats', () => {
    const score = clone(sign(music(['F', '', 'F']), 1));
    score.engraving = { ...score.engraving, reminders: true } as Score['engraving'];
    const host = document.createElement('div');
    draw(score, host, true);
    const plain = svg(host);
    const sharp = edit(score, enterNote(score, at(score, 0), [p('F', 4, 1)], Q));
    draw(sharp, host, true);
    expect(svg(host)).toBe(svg(draw(sharp).host));
    expect(svg(host)).not.toBe(plain);
    const bar3 = (s: string) => (s.match(/\uE261/g) ?? []).length;
    expect(bar3(svg(host))).toBe(bar3(plain) + 1);
  });
});

describe('files', () => {
  const again = (score: Score) => fromMusicXml(toMusicXml(score)).score;

  it('MusicXML keeps the signs, with the notes they stand for', () => {
    const score = sign(music([ABCD, EFGA, '', '', '', '', ''], ['piano']), 2, 5, 2);
    const xml = toMusicXml(score);
    expect(xml.match(/<measure-repeat type="start"[^>]*>/g)).toHaveLength(2);
    expect(xml.match(/<note[ >]/g)).toHaveLength(2 * (6 * 4 + 1));
    const back = again(score);
    expect(validate(back)).toEqual([]);
    for (const pi of [0, 1]) {
      expect(written(back, pi)).toEqual(written(score, pi));
      expect(plays(back, pi)).toEqual(plays(score, pi));
    }
  });

  it('MusicXML keeps signs on one staff of a piano, and where they stop', () => {
    const base = music([ABCD, '', '', EFGA], ['piano']);
    const score = sign(base, 1, 2, 1, [base.parts[1].id]);
    const xml = toMusicXml(score);
    expect(xml).toContain('<measure-style number="2"><measure-repeat type="start">1</measure-repeat></measure-style>');
    expect(xml).toContain('<measure-style number="2"><measure-repeat type="stop"/></measure-style>');
    expect([written(again(score), 0), written(again(score), 1)]).toEqual([written(score, 0), written(score, 1)]);
  });

  it('MusicXML keeps chord symbols over a sign, on their beats, also for a transposing instrument', () => {
    let score = music([ABCD, ABCD, ''], ['clarinet']);
    score = setChordSymbol(score, at(score, 0), 'Am')!.score;
    score = setChordSymbol(score, at(score, 1), 'C')!.score;
    score = setChordSymbol(score, at(score, 1, 2), 'G7')!.score;
    const signs = sign(score, 1, 2);
    const seen = (s: Score) => s.parts[0].measures.map((m) => m.events.map((e) => `${e.base}${e.dots}${e.chordSymbol ?? ''}`).join(' '));
    const back = again(signs);
    expect(seen(back)).toEqual(seen(signs));
    expect(written(back)).toEqual([ABCD, '%', '%']);
  });

  it('reads the signs of other apps, and keeps the notes where a sign cannot be read', () => {
    const bar = (n: number, inner: string) => `<measure number="${n}">${inner}</measure>`;
    const note = (step: string) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration><type>whole</type></note>`;
    const rest = '<note><rest measure="yes"/><duration>4</duration></note>';
    const style = (type: string, n = '') => `<attributes><measure-style><measure-repeat type="${type}">${n}</measure-repeat></measure-style></attributes>`;
    const file = (...bars: string[]) =>
      fromMusicXml(
        `<score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1">${bars.map((b, i) => bar(i + 1, (i ? '' : '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>') + b)).join('')}</part></score-partwise>`,
      ).score;
    // Notes written out, rests, or no notes at all under the signs.
    const score = file(note('A'), style('start', '1') + note('A'), rest, '', style('stop') + note('B'));
    expect(written(score)).toEqual(['A', '%', '%', '%', 'B']);
    expect(plays(score)).toEqual(['A', 'A', 'A', 'A', 'B']);
    expect(written(file(note('A'), note('B'), style('start', '2') + note('A'), note('B'), note('A'), note('B')))).toEqual(['A', 'B', '%2a', '%2b', '%2a', '%2b']);
    // A sign over the first bar, half of a two-bar sign, and a length there is no sign for.
    expect(written(file(style('start', '1') + note('A'), note('B')))).toEqual(['A', '%']);
    expect(written(file(note('A'), note('B'), style('start', '2') + note('A'), style('stop') + note('C')))).toEqual(['A', 'B', 'A', 'C']);
    expect(written(file(note('A'), style('start', '3') + note('B')))).toEqual(['A', 'B']);
  });

  it('MIDI holds the notes a sign plays', () => {
    const score = sign(music([ABCD, '', '']), 1, 2);
    const full = writeOutRepeats(score, ids(score), 0, 2).score;
    expect(toMidi(score)).toEqual(toMidi(full));
  });

  it('a score with no signs has no trace of them', () => {
    const score = music([ABCD, '']);
    expect(playedRepeats(score)).toBe(score);
    expect(settleBarRepeats(score, score)).toBe(score);
    expect(toMusicXml(score)).not.toContain('measure-repeat');
  });
});

describe('commands and words', () => {
  const open = (score: Score, m: number) => store.set({ score, selection: at(score, m), range: null, past: [], future: [], view: 'all', notice: null, clipboard: null });
  const notice = () => store.get().notice?.text;

  it('puts a sign on the selected bar, keeps the cursor there, and takes it off again', () => {
    open(music([ABCD, EFGA, '']), 1);
    cmd.barRepeat(1);
    const s = store.get();
    expect(written(s.score)).toEqual([ABCD, '%', '']);
    expect(notice()).toBe('Repeat of bar 1.');
    expect(selectionStatus(s)).toBe('Bar 2 · Repeat of bar 1 · Violin');
    expect(describeSelection(s)).toBe('Bar 2: repeat of bar 1, Violin.');
    cmd.barRepeat(1);
    expect(written(store.get().score)).toEqual([ABCD, '', '']);
    cmd.undo();
    cmd.undo();
    expect(written(store.get().score)).toEqual([ABCD, EFGA, '']);
  });

  it('says why nothing happened', () => {
    open(music([ABCD, EFGA, '']), 0);
    cmd.barRepeat(1);
    expect(notice()).toBe('There is no bar before this one to repeat.');
    expect(store.get().past).toHaveLength(0);
    cmd.writeOutBarRepeats();
    expect(notice()).toContain('Select a repeat sign');
  });

  it('typing a note, copying, pasting and writing out act on signs as on any bar', () => {
    open(sign(music([ABCD, '', '', EFGA, '']), 1, 2), 2);
    cmd.copySelection();
    store.set({ selection: at(store.get().score, 4) });
    void cmd.pasteText(null);
    return vi.waitFor(() => expect(written(store.get().score)).toEqual([ABCD, '%', '%', EFGA, '%'])).then(() => {
      store.set({ selection: at(store.get().score, 1), range: null });
      cmd.writeOutBarRepeats();
      expect(written(store.get().score)).toEqual([ABCD, ABCD, '%', EFGA, '%']);
      expect(notice()).toBe('Bar 2 is written out.');
      store.set({ selection: at(store.get().score, 2) });
      cmd.deleteSelected();
      expect(written(store.get().score)[2]).toBe('');
    });
  });
});
