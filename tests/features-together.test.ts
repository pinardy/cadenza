/** Features that meet in one score: each has tests of its own, these are for where they touch. */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { duesOf, WaitFollower } from '../src/audio/playAlong';
import { DEFAULT_PRACTICE, practicePlan } from '../src/audio/practice';
import { stemSources } from '../src/audio/stemPlan';
import { buildTimeline } from '../src/audio/timeline';
import { fromAbc } from '../src/io/abc';
import { fromMidi, toMidi } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { setBarRepeat, settleBarRepeats } from '../src/model/barRepeatEdits';
import { playedRepeats, signAt } from '../src/model/barRepeats';
import { chordMarks } from '../src/model/chordplay';
import { DEFAULT_GROOVE, fillGroove, planGroove } from '../src/model/grooveFill';
import { chordChanges, DEFAULT_SUGGEST, readMelody, suggestChords, writeChordSymbols, type Melody, type PlacedChord } from '../src/model/harmonise';
import { SCORE_LAYOUT, setLayoutChords } from '../src/model/layouts';
import { chordsInScore, partTargets } from '../src/model/partwriting';
import { midi } from '../src/model/pitch';
import { hasQuarterTones, nudgeQuarter } from '../src/model/quarterTones';
import { capacityAt, checkSharing, newScore, validate } from '../src/model/score';
import { setChordSymbol } from '../src/model/text';
import type { Score } from '../src/model/types';
import { engrave } from '../src/render/engrave';

beforeAll(() => {
  checkSharing(true);
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

const abc = (body: string, key = 'C'): Score => fromAbc(`X:1\nT:Tune\nM:4/4\nL:1/4\nK:${key}\n${body}\n`).score;
const sign = (score: Score, from: number, to = from, span: 1 | 2 | 4 = 1): Score => {
  const res = setBarRepeat(score, score.parts.map((p) => p.id), from, to, span);
  if ('problem' in res) throw new Error(res.problem);
  return settleBarRepeats(score, res.score);
};
/** Bar 1's second note up a quarter-tone. */
const bent = (score: Score): Score => nudgeQuarter(score, { partId: score.parts[0].id, eventId: score.parts[0].measures[0].events[1].id }, 1)!.score;

describe('bar repeat signs and drum grooves', () => {
  it('counts a sign as music, and takes it off when the groove is written over it', () => {
    const empty = newScore({ instruments: ['drum-kit'], bars: 8 });
    const spot = { partId: empty.parts[0].id, from: 0, to: 7 };
    const one = fillGroove(empty, { ...spot, to: 0 }, { ...DEFAULT_GROOVE, fillEvery: 0 as never })!.score;
    const signs = sign(one, 1, 3);
    expect(planGroove(signs, spot, DEFAULT_GROOVE).busy).toEqual([0, 1, 2, 3]);
    // Left alone unless asked.
    const kept = settleBarRepeats(signs, fillGroove(signs, spot, DEFAULT_GROOVE)!.score);
    expect([1, 2, 3].map((m) => !!signAt(kept.parts[0], m))).toEqual([true, true, true]);
    const over = settleBarRepeats(signs, fillGroove(signs, spot, { ...DEFAULT_GROOVE, replace: true })!.score);
    expect(validate(over)).toEqual([]);
    expect(over.parts[0].measures.some((m) => m.barRepeat)).toBe(false);
    expect(over.parts[0].measures.every((m) => m.events.some((e) => e.pitches.length))).toBe(true);
  });

  it('plays a groove through its signs', () => {
    const empty = newScore({ instruments: ['drum-kit'], bars: 4 });
    const one = fillGroove(empty, { partId: empty.parts[0].id, from: 0, to: 0 }, { ...DEFAULT_GROOVE, fillEvery: 0 as never })!.score;
    const count = buildTimeline(one).notes.length;
    expect(buildTimeline(sign(one, 1, 3)).notes).toHaveLength(count * 4);
  });
});

describe('bar repeat signs and harmony', () => {
  /** The chords heard, change by change. */
  const heard = (score: Score): [number, string][] => {
    const out: [number, string][] = [];
    let start = 0;
    chordMarks(playedRepeats(score)).forEach((marks, m) => {
      for (const { tick, text } of marks) if (out[out.length - 1]?.[1] !== text) out.push([start + tick, text]);
      start += capacityAt(score, m);
    });
    return out;
  };
  const changes = (chords: PlacedChord[]) => chords.map((c): [number, string] => [c.start, c.text]);

  it('reads the notes a sign plays', () => {
    const plain = abc('C E G E|C E G E|F A c A|G B d B|c4||');
    const signs = sign(plain, 1);
    const read = (s: Score) => (readMelody(s, s.parts[0].id, null) as Melody).notes.map((n) => [n.start, n.midi]);
    expect(read(signs)).toEqual(read(plain));
  });

  it('writes chords that sound as they were suggested, whatever the bar repeated had', () => {
    for (const body of ['C E G E|C E G E|F A c A|G B d B|c4||', 'C E G F|C E G F|C E G F|C E G F|C4||', 'E G F D|E G F D|C D E F|C D E F|C4||']) {
      for (const pace of ['bar', 'half', 'beat'] as const) {
        for (const span of [1, 2] as const) {
          const base = abc(body);
          const score = span === 1 ? sign(sign(base, 1), 3) : sign(base, 2, 3, 2);
          const melody = readMelody(score, score.parts[0].id, null) as Melody;
          const proposal = suggestChords(score, melody, { ...DEFAULT_SUGGEST, pace });
          if (typeof proposal === 'string') throw new Error(proposal);
          const chords = chordChanges(proposal);
          const written = settleBarRepeats(score, writeChordSymbols(score, melody, chords)!);
          expect(validate(written)).toEqual([]);
          expect(!!signAt(written.parts[0], 3)).toBe(true);
          expect(heard(written)).toEqual(changes(chords));
          // Again changes nothing.
          expect(writeChordSymbols(written, readMelody(written, written.parts[0].id, null) as Melody, chords)).toBeNull();
        }
      }
    }
  });

  it('reads the chords a sign plays, and keeps new parts out of a staff with signs', () => {
    let score = abc('C E G E|C E G E|c4||');
    const { events } = score.parts[0].measures[0];
    score = setChordSymbol(score, { partId: score.parts[0].id, eventId: events[0].id }, 'C')!.score;
    score = setChordSymbol(score, { partId: score.parts[0].id, eventId: events[2].id }, 'G7')!.score;
    const signs = sign(score, 1);
    expect(chordsInScore(signs, readMelody(signs, signs.parts[0].id, null) as Melody).map((c) => c.text)).toEqual(['C', 'G7', 'C', 'G7']);

    const piano = newScore({ instruments: ['piano'], bars: 3 });
    piano.parts[0].measures = abc('C E G E|C E G E|c4||').parts[0].measures;
    const own = (s: Score) => partTargets(s, readMelody(s, s.parts[0].id, null) as Melody).some((t) => t.kind === 'own');
    expect(own(piano)).toBe(true);
    expect(own(sign(piano, 1))).toBe(false);
  });
});

describe('quarter-tones with the rest', () => {
  const score = () => sign(bent(abc('C E G E|C E G E|c4||')), 1);

  it('plays them through a bar repeat sign, and every stem has its notes', () => {
    const s = score();
    const { notes } = buildTimeline(s);
    expect(notes.map((n) => n.midi)).toEqual([60, 64.5, 67, 64, 60, 64.5, 67, 64, 72]);
    expect(stemSources(s, notes)).toHaveLength(1);
  });

  it('asks for them in play-along, taking the key on either side', () => {
    const s = score();
    const dues = duesOf(s, [s.parts[0].id], practicePlan(s, 0, { ...DEFAULT_PRACTICE }));
    expect(dues).toHaveLength(9);
    const f = new WaitFollower(dues, { oneLine: false, anyOctave: false });
    for (const [i, n] of [60, 65, 67, 64, 60, 64, 67, 64, 72].entries()) f.hit(n, i);
    expect(f.done).toBe(true);
    expect(f.marks.every((m) => m?.status === 'right')).toBe(true);
  });

  it('reads a melody that has them', () => {
    const s = score();
    const melody = readMelody(s, s.parts[0].id, null) as Melody;
    expect(melody.quarterTones).toBe(true);
    expect(typeof suggestChords(s, melody)).toBe('object');
  });
});

describe('everything in one score', () => {
  const everything = (): Score => {
    let s = sign(bent(abc('C E G E|C E G E|F A c A|c4||', 'F')), 1);
    s = { ...s, title: 'All', composer: 'A. Composer', subtitle: 'A subtitle', lyricist: 'L. Words', arranger: 'A. Ranger', dedication: 'To all', copyright: '© 2026 Someone' };
    s = setChordSymbol(s, { partId: s.parts[0].id, eventId: s.parts[0].measures[0].events[0].id }, 'Bb')!.score;
    return setLayoutChords(s, SCORE_LAYOUT, { capo: 3 })!;
  };

  it('goes through MusicXML and back', () => {
    const src = everything();
    const xml = toMusicXml(src);
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    // The order the MusicXML schema asks for.
    const order = ['creator', 'rights', 'encoding', 'source', 'relation', 'miscellaneous'];
    const places = [...doc.querySelector('identification')!.children].map((el) => order.indexOf(el.tagName));
    expect(places).toEqual([...places].sort((a, b) => a - b));
    const top = ['work', 'movement-number', 'movement-title', 'identification', 'defaults', 'credit', 'part-list', 'part'];
    const heads = [...doc.documentElement.children].map((el) => top.indexOf(el.tagName));
    expect(heads).toEqual([...heads].sort((a, b) => a - b));

    const back = fromMusicXml(xml).score;
    expect(validate(back)).toEqual([]);
    for (const k of ['title', 'composer', 'subtitle', 'lyricist', 'arranger', 'dedication', 'copyright'] as const) expect(back[k]).toBe(src[k]);
    expect(signAt(back.parts[0], 1)?.span).toBe(1);
    expect(hasQuarterTones(back)).toBe(true);
    expect(back.parts[0].measures[0].events[0].chordSymbol).toBe('Bb');
    expect(back.layouts?.[SCORE_LAYOUT]?.chords?.capo).toBe(3);
    expect(buildTimeline(back).notes.map((n) => n.midi)).toEqual(buildTimeline(src).notes.map((n) => n.midi));
  });

  it('goes through MIDI and back with its quarter-tones', () => {
    const src = everything();
    const back = fromMidi(toMidi(src)).score;
    const sounds = (s: Score) => playedRepeats(s).parts[0].measures.flatMap((m) => m.events.flatMap((e) => e.pitches.map(midi)));
    expect(sounds(back)).toEqual(sounds(src));
  });

  it('is drawn the same from the cache as from nothing', () => {
    const src = everything();
    const svg = (host: HTMLElement) => host.innerHTML.replace(/vf-auto\d+|auto\d+/g, '');
    const opts = { width: 1100, zoom: 1, visible: src.parts.map((p) => p.id), incremental: true };
    const host = document.createElement('div');
    engrave(host, sign(abc('C E G E|C E G E|F A c A|c4||', 'F'), 1), opts);
    engrave(host, src, opts);
    const fresh = document.createElement('div');
    engrave(fresh, src, { ...opts, incremental: false });
    expect(svg(host).length).toBeGreaterThan(1000);
    expect(svg(host)).toBe(svg(fresh));
  });
});
