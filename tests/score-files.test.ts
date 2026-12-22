import { deflateSync, strToU8 } from 'fflate';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildTimeline } from '../src/audio/timeline';
import { parseNative, readNative } from '../src/io/files';
import { readScoreLink, scoreFragment } from '../src/io/shareLink';
import { setBarRepeat } from '../src/model/barRepeatEdits';
import { exampleScore } from '../src/model/example';
import { FORMAT_VERSION, formatOf, scoreText } from '../src/model/format';
import { nudgeQuarter } from '../src/model/quarterTones';
import { scoreFromTemplate, TEMPLATES } from '../src/model/templates';
import type { Score } from '../src/model/types';
import { engrave } from '../src/render/engrave';
import { folderFileText, readFolderFile } from '../src/state/folderSync';
import { makeBackup, parseBackup, type ScoreRecord } from '../src/state/library';

// Files that are damaged, or from a newer app, and what opening them says.

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- scores are broken in ways their type forbids */
type Broken = any;
/** The example's file after `change`. */
const file = (change: (score: Broken) => void, score: Score = exampleScore()): string => {
  const data = JSON.parse(scoreText(score)) as Broken;
  change(data);
  return JSON.stringify(data);
};
const first = (s: Broken) => s.parts[0].measures[0].events[0];
const sharp = (score: Score) => nudgeQuarter(score, { partId: score.parts[0].id, eventId: score.parts[0].measures[0].events[0].id }, 1)!.score;
const repeated = (score: Score) => (setBarRepeat(score, [score.parts[0].id], 1, 1, 1) as { score: Score }).score;

/** A score with one of everything the checks know, on top of the example. */
function rich(): Score {
  const s = JSON.parse(JSON.stringify(repeated(sharp(exampleScore())))) as Broken;
  const [a, b, c] = s.parts[0].measures[0].events;
  const dx = { dx: 1, dy: -1 };
  Object.assign(a, { slurStart: true, hairpinStart: 'cresc', dynamic: 'mf', artics: ['staccato', 'accent'], graces: [{ id: 'g1', base: '8', pitches: [{ step: 'D', alter: 0, octave: 5, head: 'x' }], slash: true }], lyric: { text: 'Ah', hyphen: true }, chordSymbol: 'Am7', tempoText: 'Allegro', pizz: 'pizz', fingering: '1', stringNo: 2, offsets: { dynamic: dx }, stem: 'up' });
  Object.assign(b, { exprText: 'dolce', pedal: 'down', figuredBass: '6/4', roman: 'V7', trillStart: true, trillEnd: true, trillAlter: 1, arpeggio: 'up', cueLabel: 'Fl.', head: 'diamond', gtr: { bend: { semis: 2, release: true }, vibrato: 'wide', strings: [1] }, beam: 'break', octave: '8va', octaveEnd: true, gliss: 'wavy' });
  Object.assign(c, { slurEnd: true, hairpinEnd: true, tremolo: 2, pedal: 'up', harmonic: true });
  Object.assign(s.parts[0].measures[2], { clef: 'alto', clefChanges: [{ tick: 480, clef: 'treble' }], slash: 'beat', pencil: [{ id: 'p', view: 'score', pen: 'pencil', colour: 'red', width: 0.2, pts: [1, 2, 3, 4], pr: [0.5, 0.6] }] });
  Object.assign(s.bars[2], { repeatStart: true, repeatEnd: true, repeatTimes: 3, ending: { numbers: [1] }, markers: ['segno'], rehearsal: 'A', movement: { title: 'II' }, texts: [{ id: 't', text: 'Slowly', tick: 0, place: 'above', style: 'bold', partId: s.parts[0].id, offset: dx }], comments: [{ id: 'c', partId: s.parts[0].id, text: 'Hm', author: 'A', at: 1 }] });
  Object.assign(s, {
    subtitle: 'Sub',
    layouts: { score: { breaks: { 1: 'system' }, staffSize: 'small', systemGaps: { 2: 10 }, staffGaps: { [s.parts[1].id]: 5 }, chords: { capo: 2, both: true }, hideEmpty: true, shownStaves: { 0: [s.parts[0].id] } } },
    mix: { channels: { [s.parts[0].id]: { volume: -3, pan: 0.5, reverb: 0.2 } }, master: -1, swing: 'light', swingUnit: '16', feel: 'exact' },
    chordPlay: { style: 'piano', instrument: 'both', bass: true },
    film: { offset: 1, fps: 24, hitPoints: [{ id: 'h', name: 'Door', time: 3 }] },
    engraving: { house: 'jazz', spacing: 'tight', reminders: true },
  });
  return s as Score;
}

describe('opening a damaged score file', () => {
  it('leaves a good score exactly as it was', () => {
    for (const score of [exampleScore(), rich(), ...TEMPLATES.map((t) => scoreFromTemplate(t))]) {
      const before = JSON.stringify(score);
      const { score: opened, warnings } = readNative(scoreText(score));
      expect(warnings, score.title).toEqual([]);
      expect(JSON.stringify(opened)).toBe(before);
    }
  });

  it('refuses music it cannot read, saying where', () => {
    const says = (change: (s: Broken) => void) => {
      try {
        parseNative(file(change));
      } catch (err) {
        return (err as Error).message;
      }
      return 'opened';
    };
    const name = exampleScore().parts[0].name;
    expect(says((s) => (first(s).pitches = ['C4']))).toBe(`This score file is damaged (bar 1 of ${name} cannot be read).`);
    expect(says((s) => (first(s).pitches[0].octave = 9999))).toContain(`bar 1 of ${name}`);
    expect(says((s) => (first(s).base = '7'))).toContain(`bar 1 of ${name}`);
    expect(says((s) => (s.parts[0].measures[2] = null))).toContain(`bar 3 of ${name}`);
    expect(says((s) => (s.parts[0].measures[2].voice2 = 'x'))).toContain(`bar 3 of ${name}`);
    expect(says((s) => delete s.parts[0].measures)).toContain(`${name} has no bars`);
    expect(says((s) => (s.parts[1] = null))).toContain('instrument 2 cannot be read');
    expect(says((s) => (s.bars[0].time.beatType = 5))).toContain('bar 1 cannot be read');
    expect(says((s) => (s.version = '1'))).toBe('This file is not a Cadenza score.');
  });

  it('opens the rest without marks and settings it cannot read, and says so', () => {
    const { score, warnings } = readNative(
      file((s) => {
        delete s.title;
        s.tempo = 'fast';
        s.bars[0].key = 99;
        s.mix = { master: 'loud', reverb: 0.3 };
        first(s).dynamic = 'very loud';
        first(s).artics = ['staccato', 'wobble'];
        s.somethingNew = { kept: true };
      }),
    );
    expect(score).toMatchObject({ title: '', tempo: 120, mix: { reverb: 0.3 }, somethingNew: { kept: true } });
    expect(score.bars[0].key).toBeUndefined();
    expect(first(score)).not.toHaveProperty('dynamic');
    expect(first(score).artics).toEqual(['staccato']);
    expect(warnings).toEqual(['5 marks or settings in this file could not be read and were left out.']);
  });

  it('whatever one value is changed to, it opens and can be drawn and played, or is refused in plain words', () => {
    const junk = [null, 'x', '', -1, 1e9, 0.3, true, [], {}, [null], { a: 1 }];
    const text = scoreText(rich());
    /** Every value of the first four bars, by the path to it; past those the bars are more of the same. */
    const paths: (string | number)[][] = [];
    const walk = (v: Broken, path: (string | number)[]) => {
      if (path.length) paths.push(path);
      if (v && typeof v === 'object') for (const k of Object.keys(v)) if (!(['bars', 'measures'].includes(String(path.at(-1))) && Number(k) > 2)) walk(v[k], [...path, Array.isArray(v) ? Number(k) : k]);
    };
    walk(JSON.parse(text), []);
    expect(paths.length).toBeGreaterThan(300);
    let opened = 0;
    let refused = 0;
    paths.forEach((path, i) => {
      const data = JSON.parse(text) as Broken;
      let at = data;
      for (const k of path.slice(0, -1)) at = at[k];
      const value = junk[(i * 7) % junk.length];
      at[path.at(-1)!] = value;
      const what = `${path.join('.')} = ${JSON.stringify(value)}`;
      let score: Score;
      try {
        score = parseNative(JSON.stringify(data));
      } catch (err) {
        expect((err as Error).message, what).toMatch(/^This (score )?(file is|was made)/);
        refused++;
        return;
      }
      opened++;
      expect(() => buildTimeline(score), what).not.toThrow();
      // Drawing takes longer: every seventh.
      if (i % 7 === 0) expect(() => engrave(document.createElement('div'), score, { width: 900, zoom: 1, visible: score.parts.map((p) => p.id) }), what).not.toThrow();
    });
    expect(opened).toBeGreaterThan(50);
    expect(refused).toBeGreaterThan(50);
  }, 30_000);
});

describe('the version of a score file', () => {
  const newer = file((s) => (s.version = FORMAT_VERSION + 1));

  it('is the lowest that can read the score, and 1 again in the app', () => {
    expect(formatOf(exampleScore())).toBe(1);
    for (const score of [sharp(exampleScore()), repeated(exampleScore())]) {
      const text = scoreText(score);
      expect(JSON.parse(text)).toMatchObject({ version: 2 });
      expect(parseNative(text)).toEqual(score);
    }
  });

  it('is in links, backups (versions too) and the files of a synced folder', () => {
    const score = sharp(exampleScore());
    expect(readScoreLink(scoreFragment(score))).toEqual(score);
    const record: ScoreRecord = { id: 'a', title: 'A', composer: '', createdAt: 1, updatedAt: 2, score, versions: [{ id: 'v', name: 'V', at: 1, score }] };
    expect(JSON.parse(folderFileText(record))).toMatchObject({ version: 2 });
    const backup = makeBackup([record]);
    expect([backup.scores[0].score.version, backup.scores[0].versions![0].score.version]).toEqual([2, 2]);
    expect(record.score.version).toBe(1);
    const back = parseBackup(JSON.stringify(backup), (s) => parseNative(JSON.stringify(s)));
    expect(back).toMatchObject({ damaged: 0, newer: 0 });
    expect(back.backup.scores[0]).toEqual(record);
  });

  it('says to update the app when the score needs a newer one', () => {
    const message = /made with a newer version of Cadenza\. Update the app/;
    expect(() => parseNative(newer)).toThrow(message);
    expect(() => readFolderFile(newer)).toThrow(message);
    const packed = btoa(String.fromCharCode(...deflateSync(strToU8(newer)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    expect(() => readScoreLink(`score=1.${packed}`)).toThrow('This link was made with a newer version');
    const backup = { ...makeBackup([]), scores: [{ id: 'a', updatedAt: 1, score: JSON.parse(newer) }, { id: 'b', updatedAt: 1, score: {} }] };
    expect(parseBackup(JSON.stringify(backup), (s) => parseNative(JSON.stringify(s)))).toMatchObject({ damaged: 1, newer: 1, backup: { scores: [] } });
  });
});
