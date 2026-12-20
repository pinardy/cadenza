import { describe, expect, it } from 'vitest';
import { newScore, uid } from '../src/model/score';
import { CLEF_BOTTOM_LINE, diatonic } from '../src/model/pitch';
import { parseTimeId, timeId } from '../src/model/durations';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { partNotes } from '../src/io/midi';
import type { Dynamic, NoteEvent } from '../src/model/types';

const q = (dynamic: Dynamic): NoteEvent => ({ id: uid(), base: 'q', dots: 0, pitches: [{ step: 'C', alter: 0, octave: 4 }], dynamic });

/** A tenor staff in common time with four dynamics in bar 1 and cut time from bar 2. */
function score() {
  const s = newScore({ instruments: ['tenor-voice'], bars: 2, time: { beats: 4, beatType: 4, symbol: 'common' } });
  s.bars[1].time = { beats: 2, beatType: 2, symbol: 'cut' };
  s.parts[0].measures[0].events = (['ppp', 'fff', 'sf', 'rfz'] as const).map(q);
  return s;
}

const xmlScore = (body: string) =>
  `<score-partwise><part-list><score-part id="P1"><part-name>Tenor</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>16</divisions><time><beats>1</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line><clef-octave-change>-1</clef-octave-change></clef></attributes>${body}</measure></part></score-partwise>`;
const note = (step: string, type: string, dur: number) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${dur}</duration><type>${type}</type></note>`;

describe('notation extras', () => {
  it('round-trips new dynamics, common and cut time and the treble 8vb clef through MusicXML', () => {
    const xml = toMusicXml(score());
    expect(xml).toContain('<ppp/>');
    expect(xml).toContain('<rfz/>');
    expect(xml).toContain('<time symbol="cut">');
    expect(xml).toContain('<clef-octave-change>-1</clef-octave-change>');
    const { score: back, warnings } = fromMusicXml(xml);
    expect(warnings).toEqual([]);
    expect(back.parts[0].measures[0].events.map((e) => e.dynamic)).toEqual(['ppp', 'fff', 'sf', 'rfz']);
    expect(back.bars.map((b) => b.time?.symbol)).toEqual(['common', 'cut']);
    expect(back.parts[0].clef).toBe('treble8vb');
  });

  it('plays ppp softer than pp and fff louder than ff', () => {
    const s = score();
    s.parts[0].measures[0].events = (['pp', 'ppp', 'ff', 'fff'] as const).map(q);
    const [pp, ppp, ff, fff] = partNotes(s, s.parts[0]).map((n) => n.velocity);
    expect(ppp).toBeLessThan(pp);
    expect(fff).toBeGreaterThan(ff);
  });

  it('reads the treble 8vb staff an octave below the treble', () => {
    expect(CLEF_BOTTOM_LINE.treble8vb).toBe(CLEF_BOTTOM_LINE.treble - 7);
    expect(diatonic({ step: 'E', alter: 0, octave: 3 })).toBe(CLEF_BOTTOM_LINE.treble8vb);
  });

  it('parses any time signature in range, and the symbols', () => {
    expect(parseTimeId('7/16')).toEqual({ beats: 7, beatType: 16 });
    expect(parseTimeId('33/4')).toBeNull();
    expect(parseTimeId('3/6')).toBeNull();
    expect(timeId(parseTimeId('¢')!)).toBe('¢');
  });

  it('reads 64ths as they are, without a warning', () => {
    const { score: s, warnings } = fromMusicXml(xmlScore('CDEFGABC'.split('').map((p) => note(p, '64th', 1)).join('') + note('C', 'eighth', 8)));
    const events = s.parts[0].measures[0].events;
    expect(events.map((e) => e.base)).toEqual(['64', '64', '64', '64', '64', '64', '64', '64', '8']);
    expect(events.map((e) => e.pitches[0].step).join('')).toBe('CDEFGABCC');
    expect(warnings).toEqual([]);
  });

  it('rounds 128ths to 64ths with a warning, without making chords', () => {
    const xml = xmlScore('CDEFGABC'.split('').map((p) => note(p, '128th', 1)).join('') + note('C', 'eighth', 16) + note('D', '16th', 8)).replace('<divisions>16<', '<divisions>32<');
    const { score: s, warnings } = fromMusicXml(xml);
    const events = s.parts[0].measures[0].events;
    expect(events.every((e) => e.pitches.length === 1)).toBe(true);
    expect(events.map((e) => e.base)).toEqual(['64', '64', '64', '64', '8', '16']);
    expect(warnings.join(' ')).toMatch(/8 notes finer than a 64th .* 4 of them .* left out/);
  });
});
