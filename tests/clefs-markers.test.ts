import { describe, expect, it } from 'vitest';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { referencePitch } from '../src/model/cursor';
import { deleteBar, enterNoteAt, type EditResult } from '../src/model/edit';
import { CLEF_BOTTOM_LINE, fromDiatonic } from '../src/model/pitch';
import { clefAt, clefAtEnd, newScore, validate } from '../src/model/score';
import {
  addMarker,
  barMarkers,
  playOrder,
  clefSpots,
  removeClefChange,
  removeMarker,
  setClefFrom,
  setMarkers,
} from '../src/model/structure';
import type { BarAttrs, Pitch, Score } from '../src/model/types';
import { concertClefFor, displayScore, shownClef } from '../src/model/written';

const Q = 10080;
const ok = (r: EditResult | null): Score => {
  expect(r).not.toBeNull();
  return (r as EditResult).score;
};
const crotchets = (score: Score, part: number, m: number, pitches: Pitch[]): Score => {
  let s = score;
  pitches.forEach((p, i) => {
    s = ok(enterNoteAt(s, s.parts[part].id, m, i * Q, [p], { base: 'q', dots: 0 }));
  });
  return s;
};
const P = (step: Pitch['step'], octave: number): Pitch => ({ step, alter: 0, octave });

function withBars(attrs: BarAttrs[]): Score {
  const score = newScore({ bars: attrs.length });
  score.bars = score.bars.map((b, i) => ({ ...b, ...attrs[i] }));
  return score;
}

describe('clef changes in the middle of a bar', () => {
  const cello = () => newScore({ bars: 4, instruments: ['cello'] });

  it('changes clef at a tick and back, and clefAt follows it', () => {
    let score = cello();
    const id = score.parts[0].id;
    score = ok(setClefFrom(score, id, 1, 'tenor', 2 * Q));
    const part = score.parts[0];
    expect(part.measures[1].clefChanges).toEqual([{ tick: 2 * Q, clef: 'tenor' }]);
    expect(clefAt(part, 1)).toBe('bass');
    expect(clefAt(part, 1, Q)).toBe('bass');
    expect(clefAt(part, 1, 2 * Q)).toBe('tenor');
    expect(clefAtEnd(part, 1)).toBe('tenor');
    // The next bar starts in the clef the last one ended in.
    expect(clefAt(part, 2)).toBe('tenor');
    // Back to bass on beat 2 of bar 3: only from there on.
    score = ok(setClefFrom(score, id, 2, 'bass', Q));
    expect(clefAt(score.parts[0], 2)).toBe('tenor');
    expect(clefAt(score.parts[0], 2, Q)).toBe('bass');
    expect(clefAt(score.parts[0], 3)).toBe('bass');
    expect(validate(score)).toEqual([]);
  });

  it('drops a change to the clef already in use, and the next change when it becomes redundant', () => {
    let score = cello();
    const id = score.parts[0].id;
    expect(setClefFrom(score, id, 1, 'bass', Q)).toBeNull();
    score = ok(setClefFrom(score, id, 1, 'tenor', 2 * Q));
    // Bar 3 already starts in tenor: nothing to change there.
    expect(setClefFrom(score, id, 2, 'tenor', 0)).toBeNull();
    // A change back to bass at the start of bar 4.
    score = ok(setClefFrom(score, id, 3, 'bass', 0));
    expect(score.parts[0].measures[3].clef).toBe('bass');
    // Moving the change earlier in the bar leaves the later one redundant.
    score = ok(setClefFrom(score, id, 1, 'tenor', Q));
    expect(score.parts[0].measures[1].clefChanges).toEqual([{ tick: Q, clef: 'tenor' }]);
    // Taking the change away leaves bass all through, so the change back to bass in bar 4 goes too.
    score = ok(removeClefChange(score, id, 1, Q));
    expect(score.parts[0].measures[1].clefChanges).toBeUndefined();
    expect(score.parts[0].measures[3].clef).toBeUndefined();
    expect(clefAt(score.parts[0], 3)).toBe('bass');
  });

  it('maps entry pitches through the clef in force before and after the change', () => {
    let score = cello();
    const id = score.parts[0].id;
    // Bar 2 holds two half rests; the clef changes to tenor on beat 3.
    score.parts[0].measures[1].events = [
      { id: 'r1', base: 'h', dots: 0, pitches: [] },
      { id: 'r2', base: 'h', dots: 0, pitches: [] },
    ];
    score = ok(setClefFrom(score, id, 1, 'tenor', 2 * Q));
    expect(validate(score)).toEqual([]);
    // With no earlier note, new notes start from the middle line of the clef in force: D3 in bass, A3 in tenor.
    expect(referencePitch(score, { partId: id, eventId: 'r1' })).toMatchObject({ step: 'D', octave: 3 });
    expect(referencePitch(score, { partId: id, eventId: 'r2' })).toMatchObject({ step: 'A', octave: 3 });
    // The same staff position is a different note either side of the change (a tap on the top line).
    const topLine = (tick: number) => fromDiatonic(CLEF_BOTTOM_LINE[clefAt(score.parts[0], 1, tick)] + 8, 0);
    expect(topLine(0)).toMatchObject({ step: 'A', octave: 3 });
    expect(topLine(2 * Q)).toMatchObject({ step: 'E', octave: 4 });
    // After a note, entry is measured from that note as usual.
    score = crotchets(score, 0, 2, [P('A', 3)]);
    expect(referencePitch(score, { partId: id, eventId: score.parts[0].measures[2].events[1].id })).toMatchObject({ step: 'A', octave: 3 });
  });

  it('shows each change before the note at its moment, in whichever voice has one there', () => {
    const score = cello();
    const m = score.parts[0].measures[1];
    m.events = [{ id: 'h1', base: 'h', dots: 0, pitches: [] }, { id: 'h2', base: 'h', dots: 0, pitches: [] }];
    m.voice2 = [
      { id: 'v1', base: 'q', dots: 0, pitches: [] },
      { id: 'v2', base: 'h', dots: 1, pitches: [] },
    ];
    m.clefChanges = [
      { tick: Q, clef: 'tenor' },
      { tick: 2 * Q, clef: 'treble' },
      { tick: 3 * Q, clef: 'bass' },
    ];
    expect(clefSpots(score.parts[0], 1, 4 * Q)).toEqual([
      // Only voice 2 has a note on beat 2.
      { clef: 'tenor', tick: Q, voice: 2, at: Q },
      { clef: 'treble', tick: 2 * Q, voice: 1, at: 2 * Q },
      // Nothing starts on beat 4: shown at the end of the bar.
      { clef: 'bass', tick: 3 * Q, voice: 1, at: 4 * Q },
    ]);
  });

  it('keeps the clef after a deleted bar that changed clef in the middle', () => {
    let score = cello();
    score = ok(setClefFrom(score, score.parts[0].id, 1, 'tenor', 2 * Q));
    score = ok(deleteBar(score, 1));
    expect(clefAt(score.parts[0], 1)).toBe('tenor');
  });

  it('round trips mid-bar clef changes through MusicXML', () => {
    let score = cello();
    const id = score.parts[0].id;
    score = crotchets(score, 0, 1, [P('C', 3), P('D', 3), P('E', 4), P('F', 4)]);
    score = ok(setClefFrom(score, id, 1, 'tenor', 2 * Q));
    score = ok(setClefFrom(score, id, 2, 'bass', 3 * Q));
    const xml = toMusicXml(score);
    // The clef sits between the notes of the bar.
    const bar2 = xml.split('<measure number="2"')[1].split('</measure>')[0];
    expect(bar2.indexOf('<sign>C</sign><line>4</line>')).toBeGreaterThan(bar2.indexOf('<step>D</step>'));
    expect(bar2.indexOf('<sign>C</sign><line>4</line>')).toBeLessThan(bar2.indexOf('<step>E</step>'));
    const back = fromMusicXml(xml);
    expect(back.warnings.join(' ')).not.toMatch(/clef/);
    const part = back.score.parts[0];
    expect(part.measures[1].clefChanges).toEqual([{ tick: 2 * Q, clef: 'tenor' }]);
    // Bar 3 is empty: its change on beat 4 has no note after it, so it travels as the end of the bar.
    expect(part.measures[3].clef).toBe('bass');
    expect(clefAt(part, 2)).toBe('tenor');
    expect(clefAt(part, 3)).toBe('bass');
  });

  it('imports a clef change at the end of a bar as a change at the start of the next', () => {
    const xml = `<?xml version="1.0"?><score-partwise><part-list><score-part id="P1"><part-name>Cello</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time><clef><sign>F</sign><line>4</line></clef></attributes>
      <note><pitch><step>C</step><octave>3</octave></pitch><duration>1</duration><type>quarter</type></note>
      <attributes><clef><sign>C</sign><line>4</line></clef></attributes>
      <note><pitch><step>A</step><octave>3</octave></pitch><duration>1</duration><type>quarter</type></note>
      <attributes><clef><sign>G</sign><line>2</line></clef></attributes></measure>
      <measure number="2"><note><rest/><duration>2</duration></note></measure></part></score-partwise>`;
    const part = fromMusicXml(xml).score.parts[0];
    expect(part.measures[0].clefChanges).toEqual([{ tick: Q, clef: 'tenor' }]);
    expect(part.measures[1].clef).toBe('treble');
  });
});

describe('several markers in a bar', () => {
  it('reads the single marker of older files and writes lists', () => {
    expect(barMarkers({ marker: 'fine' })).toEqual(['fine']);
    let score = withBars([{}, { marker: 'segno' }, {}]);
    score = ok(addMarker(score, 1, 'tocoda'));
    expect(score.bars[1].markers).toEqual(['segno', 'tocoda']);
    expect(score.bars[1].marker).toBeUndefined();
    score = ok(removeMarker(score, 1, 'segno'));
    expect(score.bars[1]).toMatchObject({ marker: 'tocoda' });
    expect(score.bars[1].markers).toBeUndefined();
    expect(setMarkers(score, 1, ['tocoda'])).toBeNull();
  });

  it('keeps one jump back per bar and one segno per score', () => {
    let score = withBars([{ marker: 'segno' }, {}, { marker: 'dc' }]);
    score = ok(addMarker(score, 2, 'dsalfine'));
    expect(barMarkers(score.bars[2])).toEqual(['dsalfine']);
    score = ok(addMarker(score, 1, 'segno'));
    expect(barMarkers(score.bars[0])).toEqual([]);
    expect(barMarkers(score.bars[1])).toEqual(['segno']);
  });

  it('plays a segno at the start and To Coda at the end of the same bar', () => {
    // 0 | 1 segno + To Coda | 2 D.S. al Coda | 3 coda
    const score = withBars([{}, { markers: ['segno', 'tocoda'] }, { marker: 'dsalcoda' }, { marker: 'coda' }]);
    expect(playOrder(score)).toEqual([0, 1, 2, 1, 3]);
  });

  it('plays D.S. al Fine with Fine and the segno in other bars', () => {
    const score = withBars([{}, { marker: 'segno' }, { marker: 'fine' }, {}, { marker: 'dsalfine' }]);
    expect(playOrder(score)).toEqual([0, 1, 2, 3, 4, 1, 2]);
  });

  it('plays a coda with D.S. al Fine in the same bar', () => {
    // 0 segno | 1 Fine | 2 To Coda... | 3 coda + D.S. al Fine: the coda bar holds the jump back.
    const score = withBars([{ marker: 'segno' }, { marker: 'fine' }, {}, { markers: ['coda', 'dsalfine'] }]);
    expect(playOrder(score)).toEqual([0, 1, 2, 3, 0, 1]);
  });

  it('round trips several markers per bar through MusicXML', () => {
    const score = withBars([{}, { markers: ['segno', 'tocoda'] }, { markers: ['fine', 'dsalcoda'] }, { marker: 'coda' }]);
    const xml = toMusicXml(score);
    const bar2 = xml.split('<measure number="2"')[1].split('</measure>')[0];
    // The segno comes before the notes, To Coda after them.
    expect(bar2.indexOf('<segno/>')).toBeLessThan(bar2.indexOf('<note'));
    expect(bar2.indexOf('To Coda')).toBeGreaterThan(bar2.lastIndexOf('<note'));
    const back = fromMusicXml(xml).score;
    expect(back.bars.map((b) => barMarkers(b))).toEqual([[], ['segno', 'tocoda'], ['fine', 'dsalcoda'], ['coda']]);
    expect(playOrder(back)).toEqual(playOrder(score));
  });
});

describe('concert clefs for transposing instruments', () => {
  it('shows a bass clarinet and a baritone sax in bass clef at concert pitch only', () => {
    expect(concertClefFor('bass-clarinet', true)).toEqual({ written: 'treble', concert: 'bass' });
    expect(concertClefFor('baritone-sax', true)?.concert).toBe('bass');
    expect(concertClefFor('bass-clarinet', false)).toBeNull();
    expect(concertClefFor('tenor-sax', true)).toBeNull();
    expect(concertClefFor('horn', true)).toBeNull();
    expect(shownClef('bass-clarinet', 'treble', true)).toBe('bass');
    expect(shownClef('bass-clarinet', 'tenor', true)).toBe('tenor');
  });

  it('maps the display score and entry through the concert clef', () => {
    let score = newScore({ bars: 3, instruments: ['bass-clarinet'] });
    const id = score.parts[0].id;
    score = ok(setClefFrom(score, id, 1, 'bass', 0));
    score = ok(setClefFrom(score, id, 2, 'treble', 2 * Q));
    const concert = displayScore(score, true);
    const part = concert.parts[0];
    expect(part.clef).toBe('bass');
    // The written change to bass is no change at concert pitch; the one back to treble becomes bass too.
    expect(part.measures[1].clef).toBeUndefined();
    expect(part.measures[2].clefChanges).toBeUndefined();
    expect(clefAt(part, 2, 3 * Q)).toBe('bass');
    // Transposed, the score keeps its written clefs.
    const written = displayScore(score, false).parts[0];
    expect(written.clef).toBe('treble');
    expect(clefAt(written, 2, 3 * Q)).toBe('treble');
    // Entry with no earlier note starts from the middle line of the clef shown: D3 at concert pitch.
    const rest = concert.parts[0].measures[0].events[0];
    expect(referencePitch(concert, { partId: id, eventId: rest.id })).toMatchObject({ step: 'D', octave: 3 });
    // The stored score is untouched.
    expect(score.parts[0].clef).toBe('treble');
  });

  it('exports written clefs whatever the view', () => {
    const score = newScore({ bars: 1, instruments: ['baritone-sax'] });
    expect(toMusicXml(score)).toContain('<sign>G</sign><line>2</line>');
  });
});
