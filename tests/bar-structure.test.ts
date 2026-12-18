import { describe, expect, it } from 'vitest';
import { buildTimeline, playFrom } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { referencePitch } from '../src/model/cursor';
import { deleteBar, enterNote, enterNoteAt, insertBar, setPickup, setTime, type EditResult } from '../src/model/edit';
import { barNumber, capacityAt, clefAt, firstSelection, keyAt, newScore, readingBars, timeAt, validate } from '../src/model/score';
import { playOrder, setBarline, setClefFrom, setEnding, setMarker, setRepeatTimes } from '../src/model/structure';
import type { BarAttrs, Pitch, Score, Selection } from '../src/model/types';

const Q = 10080;
const C5: Pitch = { step: 'C', alter: 0, octave: 5 };
const ok = (r: EditResult | null): Score => {
  expect(r).not.toBeNull();
  return (r as EditResult).score;
};
const bar = (score: Score, m: number, part = 0) =>
  score.parts[part].measures[m].events.map((e) => `${e.base}${'.'.repeat(e.dots)}${e.pitches.length ? e.pitches[0].step : 'r'}${e.tie ? '~' : ''}`).join(' ');

/** A score whose bar attributes are given directly (bar count from the list). */
function withBars(attrs: BarAttrs[]): Score {
  const score = newScore({ bars: attrs.length });
  score.bars = score.bars.map((b, i) => ({ ...b, ...attrs[i] }));
  return score;
}

describe('pickup bars', () => {
  it('makes bar 0 shorter and numbers the first full bar 1', () => {
    const score = newScore({ bars: 3, pickup: Q });
    expect(validate(score)).toEqual([]);
    expect(capacityAt(score, 0)).toBe(Q);
    expect(capacityAt(score, 1)).toBe(4 * Q);
    expect([0, 1, 2].map((m) => barNumber(score, m))).toEqual([0, 1, 2]);
    expect(barNumber(newScore({ bars: 2 }), 0)).toBe(1);
  });

  it('writes notes into a pickup and ties what does not fit into bar 1', () => {
    let score = newScore({ bars: 3, pickup: Q });
    const quarter = enterNote(score, firstSelection(score) as Selection, [C5], { base: 'q', dots: 0 }) as EditResult;
    expect(bar(quarter.score, 0)).toBe('qC');
    // The cursor moves straight into bar 1.
    expect(quarter.selection?.eventId).toBe(quarter.score.parts[0].measures[1].events[0].id);
    score = ok(enterNote(score, firstSelection(score) as Selection, [C5], { base: 'h', dots: 0 }));
    expect(bar(score, 0)).toBe('qC~');
    expect(bar(score, 1)).toBe('qC qr hr');
    expect(validate(score)).toEqual([]);
  });

  it('groups rests in a pickup as if it were the end of a full bar', () => {
    const s = newScore({ bars: 2, pickup: 3 * Q });
    const r = ok(enterNoteAt(s, s.parts[0].id, 0, 0, [C5], { base: '8', dots: 0 }));
    expect(bar(r, 0)).toBe('8C 8r hr');
  });

  it('plays the pickup at its real length', () => {
    const score = newScore({ bars: 2, pickup: Q, tempo: 60 });
    expect(buildTimeline(score).total).toBeCloseTo(5, 5);
  });

  it('keeps the pickup sensible through bar edits and time changes', () => {
    const score = newScore({ bars: 3, pickup: Q });
    // Nothing goes in front of a pickup: the new bar follows it.
    const inserted = insertBar(score, 0).score;
    expect(inserted.bars[0].pickup).toBe(Q);
    expect(validate(inserted)).toEqual([]);
    // Deleting the pickup leaves a score starting on a full bar.
    const deleted = ok(deleteBar(score, 0));
    expect(deleted.bars[0].pickup).toBeUndefined();
    expect(deleted.bars[0].time).toEqual({ beats: 4, beatType: 4 });
    expect(validate(deleted)).toEqual([]);
    // A time signature too short for the pickup makes it a full bar.
    const short = ok(setTime(score, 0, { beats: 1, beatType: 4 }));
    expect(short.bars[0].pickup).toBeUndefined();
    expect(validate(short)).toEqual([]);
    const kept = ok(setTime(score, 0, { beats: 3, beatType: 4 }));
    expect(kept.bars[0].pickup).toBe(Q);
    expect(validate(kept)).toEqual([]);
    // Changing the pickup refits the bar.
    const written = ok(enterNote(score, firstSelection(score) as Selection, [C5], { base: 'q', dots: 0 }));
    const longer = ok(setPickup(written, 2 * Q));
    expect(bar(longer, 0)).toBe('qC qr');
    const none = ok(setPickup(longer, 0));
    expect(none.bars[0].pickup).toBeUndefined();
    expect(bar(none, 0)).toBe('qC qr hr');
    expect(validate(none)).toEqual([]);
  });
});

describe('playback order', () => {
  it('plays a simple repeat twice', () => {
    const score = withBars([{}, { repeatStart: true }, { repeatEnd: true }, {}]);
    expect(playOrder(score)).toEqual([0, 1, 2, 1, 2, 3]);
  });

  it('goes back to the start when there is no start repeat, and honours the number of times', () => {
    expect(playOrder(withBars([{}, { repeatEnd: true }, {}]))).toEqual([0, 1, 0, 1, 2]);
    expect(playOrder(withBars([{}, { repeatEnd: true, repeatTimes: 3 }, {}]))).toEqual([0, 1, 0, 1, 0, 1, 2]);
  });

  it('plays 1st and 2nd endings on their passes', () => {
    const score = withBars([{ repeatStart: true }, {}, { ending: { numbers: [1] }, repeatEnd: true }, { ending: { numbers: [2] } }, {}]);
    expect(playOrder(score)).toEqual([0, 1, 2, 0, 1, 3, 4]);
    // An ending of two bars, then a second ending.
    const two = withBars([{}, { ending: { numbers: [1] } }, { ending: { numbers: [1] }, repeatEnd: true }, { ending: { numbers: [2] } }, {}]);
    expect(playOrder(two)).toEqual([0, 1, 2, 0, 3, 4]);
    // "1, 2." then "3.": three passes.
    const three = withBars([{}, { ending: { numbers: [1, 2] }, repeatEnd: true }, { ending: { numbers: [3] } }]);
    expect(playOrder(three)).toEqual([0, 1, 0, 1, 0, 2]);
  });

  it('follows D.C. al Fine without taking repeats again', () => {
    const score = withBars([{}, { repeatEnd: true }, { marker: 'fine' }, {}, { marker: 'dcalfine' }]);
    expect(playOrder(score)).toEqual([0, 1, 0, 1, 2, 3, 4, 0, 1, 2]);
  });

  it('follows D.S. al Coda, playing the last ending after the jump', () => {
    const score = withBars([
      {},
      { marker: 'segno', repeatStart: true },
      { ending: { numbers: [1] }, repeatEnd: true },
      { ending: { numbers: [2] }, marker: 'tocoda' },
      { marker: 'dsalcoda' },
      { marker: 'coda' },
      {},
    ]);
    expect(playOrder(score)).toEqual([0, 1, 2, 1, 3, 4, 1, 3, 5, 6]);
  });

  it('puts the unrolled order into the timeline, positions following the bar played', () => {
    const score = withBars([{}, { repeatEnd: true }, {}]);
    const tl = buildTimeline(score);
    expect(tl.total).toBeCloseTo((5 * 4 * 60) / score.tempo, 5);
    expect(tl.positions.map((p) => p.measureIdx)).toEqual([0, 1, 0, 1, 2]);
    // Starting part of the way in picks up at that bar's first visit.
    expect(playFrom(score, 1)).toEqual([1, 0, 1, 2]);
  });
});

describe('bar structure edits', () => {
  it('sets barlines, repeat counts, endings and markers', () => {
    let score = newScore({ bars: 6 });
    score = ok(setBarline(score, 1, 'both'));
    expect(score.bars[1]).toMatchObject({ repeatStart: true, repeatEnd: true });
    score = ok(setBarline(score, 1, 'end'));
    expect(score.bars[1].repeatStart).toBeUndefined();
    score = ok(setRepeatTimes(score, 1, 3));
    expect(score.bars[1].repeatTimes).toBe(3);
    score = ok(setBarline(score, 1, 'double'));
    expect(score.bars[1]).toEqual({ barline: 'double' });
    score = ok(setEnding(score, 2, [1], 2));
    expect(score.bars.map((b) => b.ending?.numbers.join() ?? '')).toEqual(['', '', '1', '1', '', '']);
    score = ok(setMarker(score, 4, 'dc'));
    expect(score.bars[4].marker).toBe('dc');
    expect(setMarker(score, 4, 'dc')).toBeNull();
  });

  it('shortens an ending when one of its bars is deleted and stretches it when a bar is inserted inside', () => {
    let score = ok(setEnding(newScore({ bars: 6 }), 1, [1], 3));
    score = ok(deleteBar(score, 2));
    expect(score.bars.map((b) => b.ending?.numbers.join() ?? '')).toEqual(['', '1', '1', '', '']);
    score = insertBar(score, 2).score;
    expect(score.bars.map((b) => b.ending?.numbers.join() ?? '')).toEqual(['', '1', '1', '1', '', '']);
  });

  it('moves a repeat to the neighbouring bar when its bar is deleted', () => {
    const score = withBars([{}, { repeatStart: true }, {}, { repeatEnd: true, repeatTimes: 3 }, {}]);
    const a = ok(deleteBar(score, 1));
    expect(a.bars[1].repeatStart).toBe(true);
    const b = ok(deleteBar(score, 3));
    expect(b.bars[2]).toMatchObject({ repeatEnd: true, repeatTimes: 3 });
    // Inserting a first bar keeps the repeat on its own bar.
    const c = insertBar(withBars([{ repeatStart: true }, {}]), 0).score;
    expect(c.bars[0].repeatStart).toBeUndefined();
    expect(c.bars[1].repeatStart).toBe(true);
    expect(c.bars[0].time).toEqual({ beats: 4, beatType: 4 });
  });
});

describe('clef changes', () => {
  it('changes the clef from a bar on and maps new notes to it', () => {
    const start = newScore({ bars: 4 });
    const partId = start.parts[0].id;
    const score = ok(setClefFrom(start, partId, 2, 'bass'));
    const part = score.parts[0];
    expect([0, 1, 2, 3].map((m) => clefAt(part, m))).toEqual(['treble', 'treble', 'bass', 'bass']);
    // With nothing written yet, a typed note lands in the middle of the clef in force.
    expect(referencePitch(score, { partId, eventId: part.measures[2].events[0].id })).toMatchObject({ step: 'D', octave: 3 });
    expect(referencePitch(score, { partId, eventId: part.measures[1].events[0].id })).toMatchObject({ step: 'B', octave: 4 });
    // Changing back to the clef already in use removes the change.
    expect(ok(setClefFrom(score, partId, 2, 'treble')).parts[0].measures[2].clef).toBeUndefined();
    // Deleting the bar with the change keeps the following bars in their clef.
    const deleted = ok(deleteBar(score, 2));
    expect(clefAt(deleted.parts[0], 2)).toBe('bass');
    expect(validate(deleted)).toEqual([]);
  });
});

describe('MusicXML', () => {
  function structured(): Score {
    let score = newScore({ bars: 8, pickup: Q, instruments: ['violin', 'piano'] });
    score = ok(enterNote(score, firstSelection(score) as Selection, [C5], { base: 'q', dots: 0 }));
    score = ok(setBarline(score, 1, 'start'));
    score = ok(setMarker(score, 1, 'segno'));
    score = ok(setEnding(score, 2, [1], 1));
    score = ok(setBarline(score, 2, 'end'));
    score = ok(setRepeatTimes(score, 2, 3));
    score = ok(setEnding(score, 3, [2], 1));
    score = ok(setMarker(score, 3, 'tocoda'));
    score = ok(setBarline(score, 4, 'double'));
    score = ok(setMarker(score, 4, 'dsalcoda'));
    score = ok(setMarker(score, 5, 'coda'));
    score = ok(setClefFrom(score, score.parts[0].id, 3, 'alto'));
    score = ok(setClefFrom(score, score.parts[1].id, 5, 'bass'));
    return score;
  }

  it('writes repeats, endings, jumps, the pickup and clef changes', () => {
    const xml = toMusicXml(structured());
    expect(xml).toContain('<measure number="0" implicit="yes">');
    expect(xml).toContain('<repeat direction="forward"/>');
    expect(xml).toContain('<repeat direction="backward" times="3"/>');
    expect(xml).toContain('<ending number="1" type="start">1.</ending>');
    expect(xml).toContain('<ending number="1" type="stop"/>');
    expect(xml).toContain('<ending number="2" type="discontinue"/>');
    expect(xml).toContain('<bar-style>light-light</bar-style>');
    expect(xml).toContain('<segno/>');
    expect(xml).toContain('<sound dalsegno="segno"/>');
    expect(xml).toContain('<words>To Coda</words>');
    expect(xml).toContain('<clef><sign>C</sign><line>3</line></clef>');
    expect(xml).toContain('<clef number="1"><sign>F</sign><line>4</line></clef>');
  });

  it('reads them all back', () => {
    const score = structured();
    const { score: back, warnings } = fromMusicXml(toMusicXml(score));
    expect(warnings).toEqual([]);
    expect(validate(back)).toEqual([]);
    expect(back.bars).toEqual(score.bars);
    expect(back.parts.map((p) => p.measures.map((m) => m.clef ?? ''))).toEqual(score.parts.map((p) => p.measures.map((m) => m.clef ?? '')));
    expect(bar(back, 0)).toBe('qC');
    expect(playOrder(back)).toEqual(playOrder(score));
  });

  it('reads D.C. al Fine from words and clef changes written at the end of the bar before', () => {
    const xml = `<?xml version="1.0"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Cello</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time><clef><sign>F</sign><line>4</line></clef></attributes>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>2</duration><voice>1</voice><type>half</type></note>
      <direction placement="above"><direction-type><words>Fine</words></direction-type></direction>
      <attributes><clef><sign>C</sign><line>4</line></clef></attributes>
    </measure>
    <measure number="2">
      <note><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><voice>1</voice><type>half</type></note>
      <direction placement="above"><direction-type><words>D.C. al Fine</words></direction-type></direction>
      <barline location="right"><bar-style>light-heavy</bar-style></barline>
    </measure>
  </part>
</score-partwise>`;
    const { score, warnings } = fromMusicXml(xml);
    expect(warnings).toEqual([]);
    expect(score.bars.map((b) => b.marker)).toEqual(['fine', 'dcalfine']);
    expect(score.parts[0].clef).toBe('bass');
    expect(score.parts[0].measures[1].clef).toBe('tenor');
    expect(playOrder(score)).toEqual([0, 1, 0]);
  });
});

describe('reading bars', () => {
  it('finds the time, key, bar length and clef in force the same way with the bars indexed', () => {
    const score = newScore({ bars: 6, time: { beats: 3, beatType: 4 }, key: 2, pickup: Q, instruments: ['piano'] });
    score.bars[2] = { time: { beats: 6, beatType: 8 }, key: -3 };
    score.bars[4] = { key: 0 };
    const part = score.parts[1];
    part.measures[1].clefChanges = [{ tick: Q, clef: 'tenor' }];
    part.measures[3].clef = 'treble';
    part.measures[3].clefChanges = [{ tick: 0, clef: 'alto' }, { tick: 2 * Q, clef: 'bass' }];
    const read = () =>
      [-1, 0, 1, 2, 3, 4, 5, 6, 9].map((m) => [timeAt(score, m), keyAt(score, m), capacityAt(score, m), ...[0, Q, 3 * Q, Infinity].map((t) => clefAt(part, m, t))]);
    expect(readingBars(score, read)).toEqual(read());
  });
});
