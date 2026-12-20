import { describe, expect, it } from 'vitest';
import { DETACHED, buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { parseNative, unpackMxl } from '../src/io/files';
import { addInstrument, enterNote, toggleTie, type EditResult } from '../src/model/edit';
import { exampleScore } from '../src/model/example';
import { firstSelection, newScore, validate } from '../src/model/score';
import type { Score, Selection } from '../src/model/types';
import { strToU8, zipSync } from 'fflate';

/** Everything that matters musically, without ids. */
function essence(score: Score) {
  return {
    title: score.title,
    composer: score.composer,
    tempo: score.tempo,
    bars: score.bars,
    parts: score.parts.map((p) => ({
      name: p.name,
      clef: p.clef,
      grouped: !!p.group,
      measures: p.measures.map((m) =>
        m.events.map((e) => ({ base: e.base, dots: e.dots, pitches: e.pitches, tie: !!e.tie, bar: !!e.measureRest })),
      ),
    })),
  };
}

describe('MusicXML', () => {
  it('round-trips the example score', () => {
    const score = exampleScore();
    expect(validate(score)).toEqual([]);
    const xml = toMusicXml(score);
    expect(xml).toContain('<fifths>2</fifths>');
    expect(xml).toContain('<part-name>Cello</part-name>');
    const back = fromMusicXml(xml);
    expect(back.warnings).toEqual([]);
    expect(validate(back.score)).toEqual([]);
    expect(essence(back.score)).toEqual(essence(score));
  });

  it('round-trips ties over barlines, chords, accidentals, a piano grand staff and 6/8', () => {
    let score = newScore({ title: 'Test & <check>', instruments: ['piano'], time: { beats: 6, beatType: 8 }, key: -3, bars: 3 });
    let sel = firstSelection(score, 0) as Selection;
    const put = (r: EditResult | null) => {
      score = (r as EditResult).score;
      sel = (r as EditResult).selection as Selection;
    };
    put(enterNote(score, sel, [{ step: 'E', alter: -1, octave: 5 }, { step: 'G', alter: 0, octave: 5 }], { base: 'q', dots: 1 }));
    put(enterNote(score, sel, [{ step: 'F', alter: 1, octave: 5 }], { base: 'h', dots: 0 })); // spills over the barline
    put(enterNote(score, sel, [{ step: 'F', alter: 1, octave: 5 }], { base: '8', dots: 0 }));
    sel = firstSelection(score, 1) as Selection;
    put(enterNote(score, sel, [{ step: 'C', alter: 0, octave: 3 }], { base: 'h', dots: 1 }));
    sel = firstSelection(score, 1) as Selection;
    put(toggleTie(score, sel));
    expect(validate(score)).toEqual([]);

    const xml = toMusicXml(score);
    expect(xml).toContain('<staves>2</staves>');
    expect(xml).toContain('<divisions>2</divisions>'); // eighths are the shortest value used
    expect(xml).toContain('<backup><duration>6</duration></backup>');
    expect(xml).toContain('<work-title>Test &amp; &lt;check&gt;</work-title>');
    // F sharp is printed once in bar 1, not on the tied continuation, but again later in bar 2.
    expect(xml.match(/<accidental>sharp<\/accidental>/g)?.length).toBe(2);

    const back = fromMusicXml(xml);
    expect(back.warnings).toEqual([]);
    expect(essence(back.score)).toEqual(essence(score));
  });

  it('reads a file written by another program: upbeat, extra voice, grace note, compressed', async () => {
    const xml = `<?xml version="1.0"?>
<score-partwise version="3.1">
  <movement-title>Imported</movement-title>
  <part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list>
  <part id="P1">
    <measure number="0" implicit="yes">
      <attributes><divisions>2</divisions><key><fifths>1</fifths></key><time><beats>3</beats><beat-type>4</beat-type></time>
        <clef><sign>G</sign><line>2</line></clef></attributes>
      <direction><sound tempo="72"/></direction>
      <note><pitch><step>D</step><octave>5</octave></pitch><duration>2</duration><voice>1</voice><type>quarter</type></note>
    </measure>
    <measure number="1">
      <note><grace/><pitch><step>A</step><octave>5</octave></pitch><voice>1</voice><type>eighth</type></note>
      <note><pitch><step>G</step><octave>5</octave></pitch><duration>3</duration><voice>1</voice><type>quarter</type><dot/></note>
      <note><pitch><step>F</step><alter>1</alter><octave>5</octave></pitch><duration>1</duration><voice>1</voice><type>eighth</type></note>
      <note><rest/><duration>2</duration><voice>1</voice><type>quarter</type></note>
      <backup><duration>6</duration></backup>
      <note><pitch><step>B</step><octave>4</octave></pitch><duration>6</duration><voice>2</voice><type>half</type><dot/></note>
    </measure>
  </part>
</score-partwise>`;
    const zipped = zipSync({
      'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>'),
      'score.xml': strToU8(xml),
    });
    const { score, warnings } = fromMusicXml(await unpackMxl(zipped));
    expect(validate(score)).toEqual([]);
    expect(score.title).toBe('Imported');
    expect(score.tempo).toBe(72);
    expect(score.bars[0]).toEqual({ time: { beats: 3, beatType: 4 }, key: 1, pickup: 10080 });
    expect(score.parts[0].instrument).toBe('flute');
    const bar = (i: number) => score.parts[0].measures[i].events.map((e) => `${e.base}${'.'.repeat(e.dots)}${e.pitches.length ? e.pitches[0].step : 'r'}`).join(' ');
    expect(bar(0)).toBe('qD'); // a real pickup bar, one beat long
    expect(bar(1)).toBe('q.G 8F qr');
    expect(score.parts[0].measures[1].voice2?.map((e) => `${e.base}${'.'.repeat(e.dots)}${e.pitches[0]?.step}`)).toEqual(['h.B']);
    expect(score.parts[0].measures[1].events[0].graces).toMatchObject([{ base: '8', pitches: [{ step: 'A', octave: 5 }] }]);
    expect(warnings).toEqual([]);
  });

  it('rejects files that are not scores, with a reason', () => {
    expect(() => fromMusicXml('<html></html>')).toThrow(/MusicXML/);
    expect(() => parseNative('{"version":1}')).toThrow(/not a Cadenza score/);
    expect(parseNative(JSON.stringify(exampleScore())).title).toBe('Ode to Joy');
  });
});

describe('playback timeline', () => {
  it('times notes from the tempo and merges ties', () => {
    let score = newScore({ tempo: 120, bars: 2 });
    const a = enterNote(score, firstSelection(score) as Selection, [{ step: 'A', alter: 0, octave: 4 }], { base: 'w', dots: 0 }) as EditResult;
    const tied = toggleTie(a.score, firstSelection(a.score) as Selection) as EditResult;
    score = addInstrument(tied.score, 'cello').score;
    const tl = buildTimeline(score);
    expect(tl.total).toBeCloseTo(4, 5); // two 4/4 bars at 120
    // One note over the tie, with no gap at the bar line; only its last bar is detached a little (a violin).
    expect(tl.notes).toMatchObject([{ time: 0, midi: 69, timbre: 'strings', gain: 1, instrument: 'violin' }]);
    expect(tl.notes[0].dur).toBeCloseTo(2 + 2 * DETACHED);
    expect(buildTimeline(score, 1).total).toBeCloseTo(2, 5);
    const example = buildTimeline(exampleScore());
    expect(example.notes.length).toBe(62 + 31); // soprano, cello
  });
});
