import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/timeline';
import { fromMidi, parseSmf, toMidi } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { barTicks, eventTicks, TICKS_PER_QUARTER } from '../src/model/durations';
import { enterNoteAt } from '../src/model/edit';
import { DEFAULT_GROOVE, eighthsAt, fillGroove, fillsFor, formFor, isSwung, planGroove, previewGroove, variationsOf, type GrooveOptions } from '../src/model/grooveFill';
import { GROOVE_FILLS, GROOVES, type Groove } from '../src/model/grooves';
import { beatTicks, readTab, type Stroke } from '../src/model/grooveTab';
import { DRUM_KITS, drumKit, drumSoundFor, headOf, isGhost, soundPitch } from '../src/model/percussion';
import { checkSharing, newScore, validate } from '../src/model/score';
import { setChordSymbol } from '../src/model/text';
import type { NoteEvent, Part, Score, TimeSig } from '../src/model/types';
import { voicesOf } from '../src/model/voices';
import { engrave } from '../src/render/engrave';

const KIT = DRUM_KITS['drum-kit'];
const time = (t: string): TimeSig => ({ beats: parseInt(t), beatType: Number(t.split('/')[1]) as TimeSig['beatType'] });

function kitScore(t = '4/4', bars = 4, extra: Partial<Score> = {}, pickup?: number): Score {
  return { ...newScore({ instruments: ['drum-kit'], bars, time: time(t), ...(pickup ? { pickup } : {}) }), ...extra };
}

const opts = (o: Partial<GrooveOptions>): GrooveOptions => ({ ...DEFAULT_GROOVE, fillEvery: 0, ...o });
const whole = (score: Score) => ({ partId: score.parts[0].id, from: 0, to: score.bars.length - 1 });
const fill = (score: Score, o: Partial<GrooveOptions>) => fillGroove(score, whole(score), opts(o))!;

/** Every groove in every time signature it comes in. */
const FORMS: [string, Groove, TimeSig][] = GROOVES.flatMap((g) => Object.keys(g.forms).map((t): [string, Groove, TimeSig] => [`${g.name} in ${t}`, g, time(t)]));

/** What a bar plays, as "tick:sound" in order, by its written notes (a swung pair by its written place). */
function strokes(part: Part, bar: number, cap: number): string[] {
  const out: string[] = [];
  for (const { events } of voicesOf(part.measures[bar])) {
    let tick = 0;
    for (const ev of events) {
      for (const p of ev.pitches) out.push(`${Math.round(tick)}:${drumSoundFor(KIT, p, headOf(p, ev))?.id}`);
      tick += eventTicks(ev, cap);
    }
  }
  return out.sort();
}
/** When each note of the MIDI file starts, in quarters. */
function midiStarts(score: Score): number[] {
  const smf = parseSmf(toMidi(score));
  return smf.tracks.flatMap((tr) => tr.filter((e) => e.kind === 'on' && e.vel > 0).map((e) => e.tick / smf.division)).sort((a, b) => a - b);
}
const tabbed = (bar: Stroke[]) => bar.map((s) => `${Math.round(s.at)}:${s.sound}`).sort();
const events = (part: Part): NoteEvent[] => part.measures.flatMap((m) => voicesOf(m).flatMap((v) => v.events));

// Every edit here must leave the score it starts from alone, and share the bars it does not touch.
beforeAll(() => checkSharing(true));
afterAll(() => checkSharing(false));

describe('groove data', () => {
  it('has 20 to 25 grooves with unique ids and names, covering the common time signatures', () => {
    expect(GROOVES.length).toBeGreaterThanOrEqual(20);
    expect(GROOVES.length).toBeLessThanOrEqual(25);
    expect(new Set(GROOVES.map((g) => g.id)).size).toBe(GROOVES.length);
    expect(new Set(GROOVES.map((g) => g.name)).size).toBe(GROOVES.length);
    for (const t of ['2/4', '3/4', '4/4', '5/4', '6/8', '12/8', '2/2']) expect(GROOVES.some((g) => formFor(g, time(t))), t).toBe(true);
    expect(GROOVES.some((g) => formFor(g, time('7/8')))).toBe(false);
  });

  it('uses only sounds of the drum kit, and offers a fill for every groove', () => {
    const ids = new Set(KIT.sounds.map((s) => s.id));
    const check = (bars: Stroke[][]) => bars.forEach((bar) => bar.forEach((s) => expect(ids.has(s.sound), s.sound).toBe(true)));
    for (const [, g, t] of FORMS) {
      const beats = barTicks(t) / beatTicks(t);
      const form = formFor(g, t)!;
      for (const v of variationsOf(form)) {
        const bars = readTab(form[v]!, beats, beatTicks(t));
        expect([1, 2]).toContain(bars.length);
        check(bars);
      }
      expect(fillsFor(g, t).length).toBeGreaterThan(0);
      for (const f of fillsFor(g, t)) check(readTab(f.tab, f.beats, beatTicks(t)));
    }
    // Every fill is used by some groove.
    const used = new Set(FORMS.flatMap(([, g, t]) => fillsFor(g, t)));
    expect(Object.values(GROOVE_FILLS).flat().filter((f) => !used.has(f))).toEqual([]);
  });

  it('keeps ghost notes off the hi-hat and ride, whose brackets they would share', () => {
    for (const [name, g, t] of FORMS) {
      const form = formFor(g, t)!;
      for (const v of variationsOf(form))
        for (const bar of readTab(form[v]!, barTicks(t) / beatTicks(t), beatTicks(t)))
          for (const s of bar.filter((x) => x.ghost)) expect(bar.filter((x) => x.at === s.at && !KIT.sounds.find((k) => k.id === x.sound)?.feet), `${name} ${v}`).toHaveLength(1);
    }
  });

  it('refuses a tab that does not fill the bar or has an unknown mark', () => {
    expect(() => readTab('S oooo ooo', 4, TICKS_PER_QUARTER)).toThrow();
    expect(() => readTab('S o.?.', 4, TICKS_PER_QUARTER)).toThrow();
    expect(() => readTab('Z o.o.', 4, TICKS_PER_QUARTER)).toThrow();
  });
});

describe.each(FORMS)('%s', (_name, groove, t) => {
  const key = `${t.beats}/${t.beatType}`;
  const beats = barTicks(t) / beatTicks(t);

  it('fills its bars exactly, hands and feet in their voices, and plays what the tab says', () => {
    for (const variation of variationsOf(formFor(groove, t)!)) {
      const src = kitScore(key);
      const { score } = fill(src, { groove: groove.id, variation });
      expect(validate(score)).toEqual([]);
      const tab = readTab(formFor(groove, t)![variation]!, beats, beatTicks(t));
      score.bars.forEach((_, m) => expect(strokes(score.parts[0], m, barTicks(t))).toEqual(tabbed(tab[m % tab.length])));
      for (const m of score.parts[0].measures)
        for (const { voice, events: evs } of voicesOf(m))
          for (const ev of evs) for (const p of ev.pitches) expect(!!drumSoundFor(KIT, p, headOf(p, ev))?.feet).toBe(voice === 2);
    }
  });

  it('writes every fill, with the groove up to it and a crash after it', () => {
    fillsFor(groove, t).forEach((f, i) => {
      const { score, plan } = fill(kitScore(key, 5), { groove: groove.id, fillEvery: 4, fill: i });
      expect(validate(score)).toEqual([]);
      expect(plan.bars.map((b) => b.kind)).toEqual(['groove', 'groove', 'groove', 'fill', 'groove']);
      const cut = (beats - f.beats) * beatTicks(t);
      const want = readTab(f.tab, f.beats, beatTicks(t))[0].map((s) => ({ ...s, at: s.at + cut }));
      expect(strokes(score.parts[0], 3, barTicks(t)).filter((s) => parseInt(s) >= cut)).toEqual(tabbed(want));
      expect(strokes(score.parts[0], 4, barTicks(t))).toEqual(expect.arrayContaining(['0:crash', '0:kick']));
    });
  });

  it('goes out to MusicXML and back, and to MIDI', () => {
    for (const variation of variationsOf(formFor(groove, t)!)) {
      const { score } = fill(kitScore(key), { groove: groove.id, variation, fillEvery: 4 });
      const back = fromMusicXml(toMusicXml(score)).score;
      expect(validate(back)).toEqual([]);
      // Notes only: the import puts rests together its own way.
      const shape = (s: Score) => events(s.parts[0]).filter((e) => e.pitches.length).map((e) => [e.base, e.dots, e.pitches.map((p) => [p.step, p.octave, headOf(p, e)]), e.artics ?? [], isGhost(e), e.graces?.length ?? 0, e.tuplet?.actual]);
      expect(shape(back)).toEqual(shape(score));
      score.bars.forEach((_, m) => expect(strokes(back.parts[0], m, barTicks(t))).toEqual(strokes(score.parts[0], m, barTicks(t))));
      const notes = midiStarts(score);
      const written = events(score.parts[0]).reduce((n, e) => n + e.pitches.length + (e.graces?.length ?? 0), 0);
      expect(notes).toHaveLength(written);
      expect(validate(fromMidi(toMidi(score)).score)).toEqual([]);
    }
  });
});

describe('swing', () => {
  const swungGrooves = FORMS.filter(([, g, t]) => isSwung(g, t));

  it('knows which grooves go in triplets', () => {
    expect(new Set(swungGrooves.map(([, g]) => g.id))).toEqual(new Set(['shuffle', 'blues-shuffle', 'swing', 'up-swing', 'jazz-waltz', 'brushes']));
  });

  it.each(swungGrooves)('%s sounds in triplets, once, in a straight score and in one that swings', (_name, groove, t) => {
    const key = `${t.beats}/${t.beatType}`;
    const beats = barTicks(t) / beatTicks(t);
    for (const mix of [undefined, { swing: 'swing' as const }, { swing: 'swing' as const, swingUnit: '16' as const }]) {
      for (const variation of variationsOf(formFor(groove, t)!)) {
        const { score } = fill(kitScore(key, 2, mix ? { mix } : {}), { groove: groove.id, variation });
        const tab = readTab(formFor(groove, t)![variation]!, beats, beatTicks(t));
        const quarter = 60 / score.tempo;
        const want = [0, 1].flatMap((m) => tab[m % tab.length].map((s) => ((m * barTicks(t) + s.at) / TICKS_PER_QUARTER) * quarter)).sort((a, b) => a - b);
        const got = buildTimeline(score).notes.map((n) => n.time).sort((a, b) => a - b);
        expect(got).toHaveLength(want.length);
        got.forEach((g, i) => expect(g).toBeCloseTo(want[i], 3));
        // And the MIDI file has the same swing.
        const midi = midiStarts(score).map((beats) => beats * quarter);
        expect(midi).toHaveLength(want.length);
        midi.forEach((g, i) => expect(g).toBeCloseTo(want[i], 2));
      }
    }
  });

  it('writes plain eighths where the score swings and triplets where it does not', () => {
    const tuplets = (s: Score) => events(s.parts[0]).filter((e) => e.tuplet).length;
    expect(tuplets(fill(kitScore('4/4', 1), { groove: 'swing' }).score)).toBe(4);
    expect(tuplets(fill(kitScore('4/4', 1, { mix: { swing: 'swing' } }), { groove: 'swing' }).score)).toBe(0);
    // The middle of a triplet cannot be written in eighths.
    expect(tuplets(fill(kitScore('4/4', 1, { mix: { swing: 'swing' } }), { groove: 'shuffle', variation: 'busy' }).score)).toBeGreaterThan(0);
    expect(eighthsAt(kitScore(), 0)).toBe('straight');
    expect(eighthsAt(kitScore('4/4', 1, { mix: { swing: 'light' } }), 0)).toBe('swung');
    expect(eighthsAt(kitScore('12/8', 1, { mix: { swing: 'swing' } }), 0)).toBe('compound');
  });
});

describe('planning', () => {
  it('ends every fourth or eighth bar with a fill, taking turns, or only the last bar', () => {
    const score = kitScore('4/4', 10);
    const kinds = (o: Partial<GrooveOptions>) => planGroove(score, whole(score), opts(o)).bars.map((b) => (b.kind === 'fill' ? 'F' : b.crash ? 'C' : b.kind === 'count' ? 's' : '.')).join('');
    expect(kinds({})).toBe('..........');
    expect(kinds({ fillEvery: 4 })).toBe('...FC..FC.');
    expect(kinds({ fillEvery: 4, crash: false })).toBe('...F...F..');
    expect(kinds({ fillEvery: 8 })).toBe('.......FC.');
    expect(kinds({ fillEvery: 'end' })).toBe('.........F');
    expect(kinds({ fillEvery: 4, countIn: true })).toBe('s...FC..FC');
    const used = planGroove(score, whole(score), opts({ fillEvery: 4 })).bars.filter((b) => b.fill).map((b) => b.fill);
    expect(new Set(used).size).toBe(2);
  });

  it('counts in on the beats, marked for sticks', () => {
    const { score } = fill(kitScore('4/4', 3), { countIn: true });
    expect(strokes(score.parts[0], 0, barTicks(time('4/4')))).toHaveLength(4);
    expect(score.parts[0].measures[0].events[0].exprText).toBe('sticks');
    // One bar only: there is nowhere for the groove, so no count-in.
    expect(planGroove(kitScore('4/4', 1), { ...whole(kitScore('4/4', 1)), partId: '' }, opts({ countIn: true })).bars).toEqual([]);
    expect(fill(kitScore('4/4', 1), { countIn: true }).plan.bars[0].kind).toBe('groove');
  });

  it('leaves a pickup and bars in other time signatures alone', () => {
    const src = kitScore('4/4', 6, {}, TICKS_PER_QUARTER);
    const score: Score = { ...src, bars: src.bars.map((b, i) => (i === 3 ? { ...b, time: time('7/8') } : i === 4 ? { ...b, time: time('4/4') } : b)) };
    const plan = planGroove(score, whole(score), opts({}));
    expect(plan.unfit).toEqual([0, 3]);
    expect(plan.bars.map((b) => b.bar)).toEqual([1, 2, 4, 5]);
    expect(previewGroove(score, { partId: score.parts[0].id, from: 3, to: 3 }, opts({}))).toBeNull();
  });

  it('writes over notes only when asked, and shares every bar it leaves', () => {
    const empty = kitScore('4/4', 4);
    const snare = soundPitch(KIT.sounds.find((s) => s.id === 'snare')!);
    const src = enterNoteAt(empty, empty.parts[0].id, 1, 0, [snare], { base: 'q', dots: 0 }, false)!.score;
    const kept = fill(src, {});
    expect(kept.plan.busy).toEqual([1]);
    expect(kept.score.parts[0].measures[1]).toBe(src.parts[0].measures[1]);
    expect(kept.score.parts[0].measures[0]).not.toBe(src.parts[0].measures[0]);
    const replaced = fill(src, { replace: true });
    expect(replaced.plan.bars).toHaveLength(4);
    expect(strokes(replaced.score.parts[0], 1, barTicks(time('4/4')))).toHaveLength(13);
    // All bars busy: nothing to write.
    expect(fillGroove(replaced.score, whole(src), opts({}))).toBeNull();
  });

  it('drops a tie from the bar before into a bar that no longer has the note', () => {
    const empty = kitScore('4/4', 2);
    const tom = soundPitch(KIT.sounds.find((s) => s.id === 'tom-mid')!);
    const src = structuredClone(empty);
    src.parts[0].measures[0].events = [{ id: 'tied', base: 'w', dots: 0, pitches: [tom], tie: true }];
    const { score } = fill(src, {});
    expect(score.parts[0].measures[0].events[0].tie).toBeUndefined();
    expect(src.parts[0].measures[0].events[0].tie).toBe(true);
  });

  it('keeps chord symbols, and takes an old groove’s texts away', () => {
    const empty = kitScore('4/4', 2);
    const first = empty.parts[0].measures[0].events[0];
    const src = setChordSymbol(empty, { partId: empty.parts[0].id, measureIdx: 0, eventId: first.id } as never, 'Am7')!.score;
    const brushes = fill(src, { groove: 'brushes' }).score;
    expect(brushes.parts[0].measures[0].events[0]).toMatchObject({ chordSymbol: 'Am7', exprText: 'brushes' });
    const rock = fill(brushes, { groove: 'rock', replace: true }).score;
    expect(rock.parts[0].measures[0].events[0].chordSymbol).toBe('Am7');
    expect(rock.parts[0].measures[0].events[0].exprText).toBeUndefined();
  });

  it('previews with the tempo and swing in force, on the same staff', () => {
    const src = kitScore('4/4', 4, { tempo: 140, mix: { swing: 'swing' } });
    const preview = previewGroove(src, whole(src), opts({ groove: 'pop' }))!;
    expect(preview.tempo).toBeCloseTo(140, 5);
    expect(preview.bars).toHaveLength(2);
    expect(preview.parts[0].id).toBe(src.parts[0].id);
    expect(preview.mix?.swing).toBe('swing');
    expect(validate(preview)).toEqual([]);
  });
});

describe('ghost notes on a drum staff', () => {
  it('are bracketed on the page and soft in playback', () => {
    const { score } = fill(kitScore('4/4', 1), { groove: 'funk' });
    const drawn = (s: Score) => {
      const div = document.createElement('div');
      engrave(div, s, { width: 900, zoom: 1, visible: [s.parts[0].id] });
      return div.querySelectorAll('svg text, svg path').length;
    };
    const plain = structuredClone(score);
    for (const ev of events(plain.parts[0])) delete ev.gtr;
    // A pair of brackets for each of the three ghost notes.
    expect(drawn(score) - drawn(plain)).toBe(6);
    const ghosts = events(score.parts[0]).filter(isGhost);
    expect(ghosts).toHaveLength(3);
    const notes = buildTimeline(score).notes;
    const snares = notes.filter((n) => n.midi === 38).map((n) => n.gain);
    expect(Math.min(...snares)).toBeLessThan(0.5 * Math.max(...snares));
    expect(drumKit(score.parts[0].instrument)).toBe(KIT);
  });
});
