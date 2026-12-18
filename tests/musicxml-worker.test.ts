import { afterEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { toMusicXml } from '../src/io/musicxmlExport';
import { musicXmlToScore } from '../src/io/musicxmlFile';
import { fromMusicXmlFile } from '../src/io/musicxmlOpen';
import { parseXml } from '../src/io/xml';
import { exampleScore } from '../src/model/example';
import { TEMPLATES, scoreFromTemplate } from '../src/model/templates';

// MusicXML files are read in a worker with the small XML reader (src/io/xml.ts) instead of DOMParser:
// the score must come out the same either way.
const fixtures = import.meta.glob<string>('./fixtures/*.musicxml', { query: '?raw', import: 'default', eager: true });

/** Odd but valid markup: CRLF line ends, a comment, CDATA, entities and line breaks in attributes. */
const odd = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
  '<score-partwise version="4.0"><!-- made by hand -->',
  '<work><work-title>Tom &amp; Jerry&#x2019;s <![CDATA[<tune>]]></work-title></work>',
  '<part-list><score-part id="P1"><part-name>Flute\r\nI</part-name></score-part></part-list>',
  '<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>',
  '<direction placement="above"><direction-type><words font-family="Times\r\nNew\tRoman">dolce\r\ncantabile</words></direction-type></direction>',
  '<note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type><lyric><text>la&#10;la</text></lyric></note>',
  '</measure></part></score-partwise>',
].join('\r\n');

const sources: [string, string][] = [
  ...Object.entries(fixtures),
  ['the example score, exported', toMusicXml(exampleScore())],
  ...TEMPLATES.slice(0, 4).map((t): [string, string] => [`the ${t.name} template, exported`, toMusicXml(scoreFromTemplate(t))]),
  ['odd markup', odd],
];

/** Ids are random (uid): the same sequence for both reads. */
function seeded() {
  let n = 0;
  vi.spyOn(Math, 'random').mockImplementation(() => ((n = (n * 9301 + 49297) % 233280) / 233280));
}

async function bothWays(data: Uint8Array, zipped: boolean) {
  seeded();
  const dom = await musicXmlToScore({ data, zipped });
  seeded();
  const light = await musicXmlToScore({ data, zipped }, parseXml);
  return { dom, light };
}

describe('MusicXML import off the main thread', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(sources)('reads %s the same as through the DOM', async (_, xml) => {
    const { dom, light } = await bothWays(strToU8(xml), false);
    expect(dom.score.parts.length).toBeGreaterThan(0);
    expect(light).toEqual(dom);
  });

  it('reads a compressed .mxl file the same way', async () => {
    const data = zipSync({ 'META-INF/container.xml': strToU8('<container><rootfiles><rootfile full-path="score.xml"/></rootfiles></container>'), 'score.xml': strToU8(odd) });
    const { dom, light } = await bothWays(data, true);
    expect(light).toEqual(dom);
    expect(light.score.title).toBe('Tom & Jerry\u2019s <tune>');
  });

  it('reads on the page where there are no workers (jsdom), and reports bad XML', async () => {
    expect(typeof Worker).toBe('undefined');
    const { score } = await fromMusicXmlFile({ data: strToU8(toMusicXml(exampleScore())), zipped: false });
    expect(score.title).toBe(exampleScore().title);
    await expect(fromMusicXmlFile({ data: strToU8('<score-partwise><part>'), zipped: false })).rejects.toThrow('not valid XML');
    await expect(musicXmlToScore({ data: strToU8('<score-partwise><part>'), zipped: false }, parseXml)).rejects.toThrow('not valid XML');
  });
});
