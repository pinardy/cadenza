import { describe, expect, it } from 'vitest';
import { DETACHED, buildTimeline } from '../src/audio/player';
import { partNotes, toMidi, parseSmf, PPQ } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import {
  BASE_TICKS,
  GRID,
  TICKS_PER_QUARTER as TPQ,
  TUPLET_RATIOS,
  eventTicks,
  scaleByTuplets,
  tupletStack,
  tupletsFit,
  unsupportedNestings,
  type NoteValue,
} from '../src/model/durations';
import { deleteEvent, enterNote, nestTuplet, toggleTie, toggleTuplet, tupletProblem, type EditResult } from '../src/model/edit';
import { clearPassage, copyRange, pasteClip, type Range } from '../src/model/range';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const p = (step: Pitch['step'], octave = 4): Pitch => ({ step, alter: 0, octave });
const S: NoteValue = { base: '16', dots: 0 };
const T: NoteValue = { base: '32', dots: 0 };
const E: NoteValue = { base: '8', dots: 0 };
const Q: NoteValue = { base: 'q', dots: 0 };

/** "5:3:32C" = a C 32nd in a triplet inside a quintuplet. */
function shape(events: NoteEvent[] | undefined): string {
  return (events ?? [])
    .map((e) => {
      const stack = tupletStack(e).map((r) => `${r.actual}:`).join('');
      const body = e.measureRest ? 'R' : `${e.base}${'.'.repeat(e.dots)}${e.pitches.map((x) => x.step).join('') || 'r'}`;
      return `${stack}${body}${e.tie ? '~' : ''}`;
    })
    .join(' ');
}

/** Every tuplet group, at every depth, must be one run of events filling whole written values. */
function groupsWellFormed(events: NoteEvent[]): void {
  const seen = new Set<string>();
  events.forEach((ev, i) => {
    tupletStack(ev).forEach((ref, d) => {
      const prev = events[i - 1] && tupletStack(events[i - 1])[d]?.id;
      if (prev !== ref.id) {
        expect(seen.has(ref.id)).toBe(false);
        seen.add(ref.id);
      }
      // The enclosing tuplets match all the way out.
      if (prev === ref.id) expect(tupletStack(events[i - 1]).slice(0, d).map((r) => r.id)).toEqual(tupletStack(ev).slice(0, d).map((r) => r.id));
    });
  });
}

class Session {
  score: Score;
  sel: Selection;
  constructor(score = newScore({ bars: 2, tempo: 60 })) {
    this.score = score;
    this.sel = firstSelection(score) as Selection;
  }
  do(result: EditResult | null): this {
    expect(result).not.toBeNull();
    this.score = (result as EditResult).score;
    this.sel = ((result as EditResult).selection ?? this.sel) as Selection;
    expect(validate(this.score)).toEqual([]);
    for (const part of this.score.parts) for (const m of part.measures) groupsWellFormed(m.events);
    return this;
  }
  type(pitches: Pitch[], value: NoteValue): this {
    for (const x of pitches) this.do(enterNote(this.score, this.sel, [x], value));
    return this;
  }
  at(bar: number, index: number): this {
    const part = this.score.parts[0];
    this.sel = { partId: part.id, eventId: part.measures[bar].events[index].id };
    return this;
  }
  bar(i = 0): NoteEvent[] {
    return this.score.parts[0].measures[i].events;
  }
}

/** A quintuplet of 16ths on beat 1 with a triplet of 32nds on its first slot, filled with notes. */
function quintupletWithTriplet(): Session {
  const s = new Session();
  s.do(toggleTuplet(s.score, s.sel, S, 5));
  s.do(toggleTuplet(s.score, s.sel, T, 3));
  s.type([p('C'), p('D'), p('E')], T).type([p('F'), p('G'), p('A'), p('B')], S);
  return s;
}

describe('nested tuplet arithmetic', () => {
  it('multiplies the ratios out and stays on whole ticks for every pair it accepts', () => {
    const sizes = Object.keys(TUPLET_RATIOS).map(Number);
    let accepted = 0;
    for (const o of sizes) {
      for (const i of sizes) {
        const stack = [
          { actual: o, normal: TUPLET_RATIOS[o] },
          { actual: i, normal: TUPLET_RATIOS[i] },
        ];
        if (!tupletsFit(stack)) continue;
        accepted += 1;
        // Every value of a 32nd or longer, plain or dotted, under the pair lands on a whole tick.
        for (let w = BASE_TICKS['32']; w <= BASE_TICKS.w * 1.5; w += BASE_TICKS['32']) expect(Number.isInteger(scaleByTuplets(w, stack))).toBe(true);
        // 64ths have one factor of 2 fewer: they are asked about separately, and fit fewer pairs.
        expect(tupletsFit(stack, '64')).toBe(Number.isInteger(scaleByTuplets(GRID, stack)));
      }
    }
    expect(accepted).toBe(39);
    expect(unsupportedNestings().map(([o, i]) => `${i} in ${o}`).sort()).toEqual(
      ['4 in 2', '9 in 3', '2 in 4', '4 in 4', '5 in 5', '9 in 6', '7 in 7', '3 in 9', '6 in 9', '9 in 9'].sort(),
    );
    // A triplet 32nd inside a 16th quintuplet: 1260 × 4/5 × 2/3.
    const ev: NoteEvent = { id: 'x', base: '32', dots: 0, pitches: [], tuplet: { id: 'a', actual: 5, normal: 4 }, innerTuplets: [{ id: 'b', actual: 3, normal: 2 }] };
    expect(eventTicks(ev, 0)).toBe(672);
    // Old scores with one tuplet read the same as before.
    expect(tupletStack({ tuplet: { id: 'a', actual: 3, normal: 2 } })).toEqual([{ id: 'a', actual: 3, normal: 2 }]);
    expect(tupletsFit([{ actual: 3, normal: 2 }, { actual: 3, normal: 2 }, { actual: 3, normal: 2 }])).toBe(false);
  });
});

describe('making and writing nested tuplets', () => {
  it('nests a triplet in a quintuplet with a different tuplet key, and fills it by typing', () => {
    const s = new Session();
    s.do(toggleTuplet(s.score, s.sel, S, 5));
    expect(shape(s.bar())).toBe('5:16r 5:16r 5:16r 5:16r 5:16r qr hr');
    s.do(toggleTuplet(s.score, s.sel, T, 3));
    expect(shape(s.bar())).toBe('5:3:32r 5:3:32r 5:3:32r 5:16r 5:16r 5:16r 5:16r qr hr');
    s.type([p('C'), p('D'), p('E')], T);
    // Out of the triplet, the cursor is on the quintuplet's second slot.
    expect(locate(s.score, s.sel)?.tick).toBe(TPQ / 5);
    s.type([p('F'), p('G'), p('A'), p('B')], S);
    expect(shape(s.bar())).toBe('5:3:32C 5:3:32D 5:3:32E 5:16F 5:16G 5:16A 5:16B qr hr');
    expect(locate(s.score, s.sel)?.tick).toBe(TPQ);
  });

  it('nests a triplet in a triplet with nestTuplet, while the same tuplet key removes', () => {
    const s = new Session();
    s.do(toggleTuplet(s.score, s.sel, Q, 3));
    s.do(nestTuplet(s.score, s.sel, E, 3));
    expect(shape(s.bar())).toBe('3:3:8r 3:3:8r 3:3:8r 3:qr 3:qr hr');
    s.type([p('C'), p('D'), p('E')], E).type([p('F'), p('G')], Q);
    expect(shape(s.bar())).toBe('3:3:8C 3:3:8D 3:3:8E 3:qF 3:qG hr');
    const times = buildTimeline(s.score).notes.map((n) => Number(n.time.toFixed(4)));
    // Each inner eighth is two ninths of a beat; the outer quarters two thirds.
    expect(times).toEqual([0, 0.2222, 0.4444, 0.6667, 1.3333]);
    // The triplet key on a note of the inner triplet removes the innermost triplet.
    s.at(0, 1).do(toggleTuplet(s.score, s.sel, E, 3));
    expect(shape(s.bar())).toBe('3:qr 3:qF 3:qG hr');
    expect(locate(s.score, s.sel)?.tick).toBe(0);
  });

  it('removes the outer tuplet with its own key from inside a nested one', () => {
    const s = quintupletWithTriplet();
    s.at(0, 1).do(toggleTuplet(s.score, s.sel, S, 5));
    expect(shape(s.bar())).toBe('R');
  });

  it('writes inside a nested group like inside a tuplet: long notes are cut at its end', () => {
    const s = quintupletWithTriplet();
    s.at(0, 1).type([p('A')], S);
    expect(shape(s.bar())).toBe('5:3:32C 5:3:16A 5:16F 5:16G 5:16A 5:16B qr hr');
    // A note written at the quintuplet level over the nested triplet's place replaces it whole.
    s.at(0, 2).type([p('G')], E);
    expect(shape(s.bar())).toBe('5:3:32C 5:3:16A 5:8G 5:16A 5:16B qr hr');
  });

  it('writing an ordinary note over the outer group replaces both tuplets', () => {
    const s = quintupletWithTriplet();
    s.at(0, 7).do(enterNote(s.score, s.sel, [p('C', 5)], Q));
    expect(shape(s.bar())).toBe('5:3:32C 5:3:32D 5:3:32E 5:16F 5:16G 5:16A 5:16B qC hr');
    // From the note before, a half note runs over the whole quintuplet.
    const t = new Session();
    t.type([p('A')], Q).do(toggleTuplet(t.score, t.sel, S, 5)).do(toggleTuplet(t.score, t.sel, T, 3));
    t.at(0, 0).do(enterNote(t.score, t.sel, [p('B')], { base: 'h', dots: 0 }));
    expect(shape(t.bar())).toBe('hB hr');
  });

  it('deletes notes, then the nested tuplet once it holds only rests, then the outer one', () => {
    const s = quintupletWithTriplet();
    for (const i of [0, 1]) s.at(0, i).do(deleteEvent(s.score, s.sel));
    expect(shape(s.bar())).toBe('5:3:32r 5:3:32r 5:3:32E 5:16F 5:16G 5:16A 5:16B qr hr');
    s.at(0, 2).do(deleteEvent(s.score, s.sel));
    expect(shape(s.bar())).toBe('5:16r 5:16F 5:16G 5:16A 5:16B qr hr');
    // A rest in a tuplet that still has notes: nothing to delete.
    expect(deleteEvent(s.score, { partId: s.sel.partId, eventId: s.bar()[0].id })).toBeNull();
    for (let i = 1; i <= 4; i++) s.at(0, i).do(deleteEvent(s.score, s.sel));
    expect(shape(s.bar())).toBe('R');
  });

  it('refuses a third level, a pair that would not land on whole ticks, and a nested tuplet with no room', () => {
    const s = quintupletWithTriplet();
    s.at(0, 0);
    expect(toggleTuplet(s.score, s.sel, T, 7)).toBeNull();
    expect(tupletProblem(s.score, s.sel, T, 7)).toBe('deep');
    // 5 in 5 would need finer ticks.
    const f = new Session();
    f.do(toggleTuplet(f.score, f.sel, E, 5));
    expect(toggleTuplet(f.score, f.sel, S, 5)).not.toBeNull(); // same key: removes
    expect(nestTuplet(f.score, f.sel, S, 5)).toBeNull();
    expect(tupletProblem(f.score, f.sel, S, 5, true)).toBe('ratio');
    // A triplet of quarters does not fit in a 16th quintuplet.
    const r = new Session();
    r.do(toggleTuplet(r.score, r.sel, S, 5));
    expect(tupletProblem(r.score, r.sel, Q, 3)).toBe('fit');
    expect(toggleTuplet(r.score, r.sel, Q, 3)).toBeNull();
    // On the last slot a triplet of 32nds still fits.
    r.at(0, 4).do(toggleTuplet(r.score, r.sel, T, 3));
    expect(shape(r.bar())).toBe('5:16r 5:16r 5:16r 5:16r 5:3:32r 5:3:32r 5:3:32r qr hr');
    expect(tupletProblem(r.score, r.sel, T, 3)).toBeNull();
  });

  it('turns a note into the first note of the nested tuplet and keeps its marks', () => {
    const s = new Session();
    s.do(toggleTuplet(s.score, s.sel, Q, 3)).type([p('C')], E);
    expect(shape(s.bar())).toBe('3:8C 3:8r 3:qr 3:qr hr');
    s.at(0, 0);
    s.score.parts[0].measures[0].events[0].artics = ['accent'];
    s.do(toggleTuplet(s.score, s.sel, S, 2));
    expect(shape(s.bar())).toBe('3:2:8C 3:2:8r 3:8r 3:qr hr');
    expect(s.bar()[0].artics).toEqual(['accent']);
    expect(locate(s.score, s.sel)?.eventIdx).toBe(1);
  });

  it('ties out of a nested tuplet', () => {
    const s = quintupletWithTriplet();
    s.at(0, 2).do(toggleTie(s.score, s.sel));
    expect(s.bar()[2].tie).toBe(true);
    expect(validate(s.score)).toEqual([]);
  });
});

describe('playing and exporting nested tuplets', () => {
  it('plays a triplet inside a 16th quintuplet at a fifteenth of a beat each', () => {
    const s = quintupletWithTriplet();
    s.at(0, 7).type([p('C', 5)], Q);
    const notes = buildTimeline(s.score).notes.map((n) => [Number(n.time.toFixed(4)), Number(n.dur.toFixed(4))]);
    // Each sounds DETACHED of its fifteenth (a violin's unslurred notes).
    const each = Number(((1 / 15) * DETACHED).toFixed(4));
    expect(notes.slice(0, 3)).toEqual([
      [0, each],
      [0.0667, each],
      [0.1333, each],
    ]);
    expect(notes.slice(3, 8).map((n) => n[0])).toEqual([0.2, 0.4, 0.6, 0.8, 1]);
  });

  it('writes MIDI with the nested notes at their exact file ticks', () => {
    const s = quintupletWithTriplet();
    const starts = partNotes(s.score, s.score.parts[0]).map((n) => n.start);
    expect(starts).toEqual([0, 672, 1344, 2016, 4032, 6048, 8064]);
    const smf = parseSmf(toMidi(s.score));
    const ons = smf.tracks.flat().filter((e) => e.kind === 'on' && e.vel > 0).map((e) => e.tick);
    // 672 model ticks are 32 file ticks at 480 a quarter.
    expect(PPQ).toBe(480);
    expect(ons.slice(0, 4)).toEqual([0, 32, 64, 96]);
  });
});

describe('MusicXML with nested tuplets', () => {
  it('writes the combined time modification and numbered brackets, and reads them back', () => {
    const s = quintupletWithTriplet();
    const xml = toMusicXml(s.score);
    expect(xml).toContain('<time-modification><actual-notes>15</actual-notes><normal-notes>8</normal-notes>');
    expect(xml).toContain('<tuplet type="start" number="1" bracket="yes">');
    expect(xml).toContain('<tuplet type="start" number="2" bracket="yes">');
    const back = fromMusicXml(xml);
    expect(back.warnings.filter((w) => /tuplet/i.test(w))).toEqual([]);
    expect(validate(back.score)).toEqual([]);
    expect(shape(back.score.parts[0].measures[0].events)).toBe(shape(s.bar()));
    expect(back.score.parts[0].measures[0].events.map((e) => e.pitches[0]?.step ?? 'r')).toEqual(s.bar().map((e) => e.pitches[0]?.step ?? 'r'));
  });

  it('round-trips a triplet in a triplet, with the nested group starting on the outer one', () => {
    const s = new Session();
    s.do(toggleTuplet(s.score, s.sel, Q, 3)).do(nestTuplet(s.score, s.sel, E, 3));
    s.type([p('C'), p('D'), p('E')], E).type([p('F'), p('G')], Q);
    const back = fromMusicXml(toMusicXml(s.score));
    expect(back.warnings).toEqual([]);
    expect(shape(back.score.parts[0].measures[0].events)).toBe('3:3:8C 3:3:8D 3:3:8E 3:qF 3:qG hr');
  });
});

describe('copying part of a tuplet', () => {
  const range = (s: Session, fromTick: number, toTick: number, fromBar = 0, toBar = fromBar): Range => ({
    fromBar,
    fromTick,
    toBar,
    toTick,
    partIds: [s.score.parts[0].id],
  });
  /** Bar 1: qA, a triplet of eighths C D E, qF qG. */
  const tune = () => {
    const s = new Session(newScore({ bars: 3, tempo: 60 }));
    s.type([p('A')], Q).do(toggleTuplet(s.score, s.sel, E, 3)).type([p('C'), p('D'), p('E')], E).type([p('F'), p('G')], Q);
    expect(shape(s.bar())).toBe('qA 3:8C 3:8D 3:8E qF qG');
    return s;
  };

  it('pads a tuplet cut at the start of the passage with rests, and pastes it whole', () => {
    const s = tune();
    const clip = copyRange(s.score, range(s, TPQ + TPQ / 3, 3 * TPQ));
    // The clip widens back to the start of the triplet.
    expect(clip.length).toBe(2 * TPQ);
    expect(clip.offset).toBe(TPQ);
    const res = pasteClip(s.score, clip, [s.score.parts[0].id], { bar: 1, tick: 0 });
    s.do(res && { score: res.score, selection: null });
    expect(shape(s.bar(1))).toBe('3:8r 3:8D 3:8E qF hr');
  });

  it('pads a tuplet cut at the end of the passage', () => {
    const s = tune();
    const clip = copyRange(s.score, range(s, 0, TPQ + TPQ / 3));
    expect(clip.length).toBe(2 * TPQ);
    const res = pasteClip(s.score, clip, [s.score.parts[0].id], { bar: 1, tick: 2 * TPQ });
    s.do(res && { score: res.score, selection: null });
    expect(shape(s.bar(1))).toBe('hr qA 3:8C 3:8r 3:8r');
  });

  it('copies part of a nested tuplet with fresh ids for both tuplets', () => {
    const s = quintupletWithTriplet();
    const clip = copyRange(s.score, range(s, 672, TPQ));
    const res = pasteClip(s.score, clip, [s.score.parts[0].id], { bar: 1, tick: TPQ });
    s.do(res && { score: res.score, selection: null });
    expect(shape(s.bar(1))).toBe('qr 5:3:32r 5:3:32D 5:3:32E 5:16F 5:16G 5:16A 5:16B hr');
    const src = s.bar(0)[0];
    const copy = s.bar(1)[1];
    expect(copy.tuplet?.id).not.toBe(src.tuplet?.id);
    expect(copy.innerTuplets?.[0].id).not.toBe(src.innerTuplets?.[0].id);
    // Its own nested group: the same id across its three notes only.
    expect(new Set(s.bar(1).slice(1, 4).map((e) => e.innerTuplets?.[0].id)).size).toBe(1);
  });

  it('keeps a tie inside the copied part and drops one into what was left out', () => {
    const s = tune();
    s.at(0, 2).do(toggleTie(s.score, s.sel)); // D tied on, but the note after it is left out of the copy
    const clip = copyRange(s.score, range(s, TPQ + TPQ / 3, TPQ + (2 * TPQ) / 3));
    const members = clip.staves[0].lanes.find((l) => l.voice === 1)?.notes[0].tuplet?.members ?? [];
    expect(members.map((m) => m.pitches.map((x) => x.step).join('') || 'r')).toEqual(['r', 'D', 'r']);
    expect(members[1].tie).toBeUndefined();
  });

  it('replaces the whole of a tuplet the paste only partly covers, and drops ties left pointing at nothing', () => {
    const s = new Session(newScore({ bars: 2, tempo: 60 }));
    // qC tied into a triplet that starts with C.
    s.type([p('C')], Q).do(toggleTuplet(s.score, s.sel, E, 3)).type([p('C'), p('D'), p('E')], E);
    s.at(0, 0).do(toggleTie(s.score, s.sel));
    expect(shape(s.bar())).toBe('qC~ 3:8C 3:8D 3:8E hr');
    // Copy a G quarter from bar 2 and paste it halfway through beat 2, over part of the triplet.
    s.at(1, 0).type([p('G')], Q);
    const clip = copyRange(s.score, range(s, 0, TPQ, 1));
    const res = pasteClip(s.score, clip, [s.score.parts[0].id], { bar: 0, tick: TPQ + TPQ / 2 });
    s.do(res && { score: res.score, selection: null });
    expect(s.bar().some((e) => e.tuplet)).toBe(false);
    expect(shape(s.bar())).toBe('qC 8r qG 8r qr');
    expect(s.bar()[0].tie).toBeUndefined();
  });

  it('drops a tie into a note that a paste replaced, but keeps one that still holds', () => {
    const s = new Session(newScore({ bars: 2, tempo: 60 }));
    s.type([p('C')], { base: 'h', dots: 0 }).type([p('C')], { base: 'h', dots: 0 });
    s.at(0, 0).do(toggleTie(s.score, s.sel));
    s.at(1, 0).type([p('G')], Q).type([p('C')], Q);
    const g = copyRange(s.score, range(s, 0, TPQ, 1));
    let res = pasteClip(s.score, g, [s.score.parts[0].id], { bar: 0, tick: 2 * TPQ });
    s.do(res && { score: res.score, selection: null });
    expect(shape(s.bar())).toBe('hC qG qr');
    const c = copyRange(s.score, range(s, TPQ, 2 * TPQ, 1));
    s.at(0, 0).do(toggleTie(s.score, s.sel));
    res = pasteClip(s.score, c, [s.score.parts[0].id], { bar: 0, tick: 2 * TPQ });
    s.do(res && { score: res.score, selection: null });
    expect(shape(s.bar())).toBe('hC~ qC qr');
  });

  it('clearing a passage drops a tie into it', () => {
    const s = new Session(newScore({ bars: 2, tempo: 60 }));
    s.type([p('C')], { base: 'h', dots: 0 }).type([p('C')], { base: 'h', dots: 0 });
    s.at(0, 0).do(toggleTie(s.score, s.sel));
    const res = clearPassage(s.score, range(s, 2 * TPQ, 4 * TPQ));
    s.do(res && { score: res.score, selection: null });
    expect(shape(s.bar())).toBe('hC hr');
  });
});

describe('reading nested tuplets from other programs', () => {
  const doc = (divisions: number, notes: string) => `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>${divisions}</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
${notes}
</measure></part></score-partwise>`;
  const n = (step: string, dur: number, type: string, tm: [number, number] | null, notations = '') =>
    `<note><pitch><step>${step}</step><octave>5</octave></pitch><duration>${dur}</duration><voice>1</voice><type>${type}</type>` +
    (tm ? `<time-modification><actual-notes>${tm[0]}</actual-notes><normal-notes>${tm[1]}</normal-notes></time-modification>` : '') +
    (notations ? `<notations>${notations}</notations>` : '') +
    '</note>';
  const rest = (dur: number, type: string) => `<note><rest/><duration>${dur}</duration><voice>1</voice><type>${type}</type></note>`;

  it('reads a triplet in the middle of a quintuplet, with numbered brackets and no counts', () => {
    const xml = doc(
      30,
      [
        n('C', 6, '16th', [5, 4], '<tuplet type="start" number="1"/>'),
        n('D', 2, '32nd', [15, 8], '<tuplet type="start" number="2"/>'),
        n('E', 2, '32nd', [15, 8]),
        n('F', 2, '32nd', [15, 8], '<tuplet type="stop" number="2"/>'),
        n('G', 6, '16th', [5, 4]),
        n('A', 6, '16th', [5, 4]),
        n('B', 6, '16th', [5, 4], '<tuplet type="stop" number="1"/>'),
        rest(90, 'half'),
      ].join('\n'),
    );
    const res = fromMusicXml(xml);
    expect(res.warnings).toEqual([]);
    expect(validate(res.score)).toEqual([]);
    expect(shape(res.score.parts[0].measures[0].events)).toBe('5:16C 5:3:32D 5:3:32E 5:3:32F 5:16G 5:16A 5:16B qr hr');
  });

  it('works out both ratios when the nested tuplet starts on the first note', () => {
    const xml = doc(
      90,
      [
        n('C', 20, 'eighth', [9, 4], '<tuplet type="start" number="1"/><tuplet type="start" number="2"/>'),
        n('D', 20, 'eighth', [9, 4]),
        n('E', 20, 'eighth', [9, 4], '<tuplet type="stop" number="2"/>'),
        n('F', 60, 'quarter', [3, 2]),
        n('G', 60, 'quarter', [3, 2], '<tuplet type="stop" number="1"/>'),
        rest(180, 'half'),
      ].join('\n'),
    );
    const res = fromMusicXml(xml);
    expect(res.warnings).toEqual([]);
    expect(shape(res.score.parts[0].measures[0].events)).toBe('3:3:8C 3:3:8D 3:3:8E 3:qF 3:qG hr');
  });

  it('rounds a tuplet nested three deep, with a warning', () => {
    const xml = doc(
      270,
      [
        n('C', 20, '16th', [27, 8], '<tuplet type="start" number="1"/><tuplet type="start" number="2"/><tuplet type="start" number="3"/>'),
        n('D', 20, '16th', [27, 8]),
        n('E', 20, '16th', [27, 8], '<tuplet type="stop" number="3"/>'),
        n('F', 60, 'eighth', [9, 4], '<tuplet type="stop" number="2"/>'),
        n('G', 180, 'quarter', [3, 2], '<tuplet type="stop" number="1"/>'),
        rest(540, 'half'),
      ].join('\n'),
    );
    const res = fromMusicXml(xml);
    expect(res.warnings.some((w) => /tuplet/.test(w))).toBe(true);
    expect(validate(res.score)).toEqual([]);
  });
});
