import { describe, expect, it } from 'vitest';
import { parseNative } from '../src/io/files';
import { SCORE_LAYOUT } from '../src/model/layouts';
import { instrumentBlocks, validate } from '../src/model/score';
import { parseTemplate, scoreFromTemplate, TEMPLATES, templateById, templateFromScore, templateKind, templateStaves, templateSummary } from '../src/model/templates';
import { deleteTemplate, saveTemplate, userTemplates } from '../src/state/templates';
import { INSTRUMENTS } from '../src/model/instruments';

const t = (id: string) => templateById(id)!;

function memoryKv(): Pick<Storage, 'getItem' | 'setItem'> {
  const map = new Map<string, string>();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
}

describe('built-in templates', () => {
  it('cover the usual line-ups, with known instruments and unique ids', () => {
    const ids = TEMPLATES.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ['blank', 'solo-piano', 'string-quartet', 'string-orchestra', 'satb', 'satb-piano', 'wind-quintet', 'brass-quintet', 'concert-band', 'orchestra', 'big-band', 'lead-sheet', 'rock-band', 'piano-solo', 'guitar-tab']) {
      expect(ids).toContain(id);
    }
    const known = new Set(INSTRUMENTS.map((i) => i.id));
    for (const tmpl of TEMPLATES) for (const i of tmpl.instruments) expect(known.has(i.instrument), `${tmpl.id}: ${i.instrument}`).toBe(true);
  });

  it('build valid empty scores for every template', () => {
    for (const tmpl of TEMPLATES) {
      const score = scoreFromTemplate(tmpl);
      expect(validate(score), tmpl.id).toEqual([]);
      expect(score.parts.every((p) => p.measures.every((m) => m.events.every((e) => !e.pitches.length)))).toBe(true);
      // Saved scores stay version 1 and load back as they are.
      expect(parseNative(JSON.stringify(score)).parts.length).toBe(score.parts.length);
    }
  });

  it('string quartet: names, order and one bracket over all four', () => {
    const score = scoreFromTemplate(t('string-quartet'), { title: '  Op. 1 ' });
    expect(score.title).toBe('Op. 1');
    expect(score.parts.map((p) => p.name)).toEqual(['Violin I', 'Violin II', 'Viola', 'Cello']);
    expect(score.parts.map((p) => p.clef)).toEqual(['treble', 'treble', 'alto', 'bass']);
    const brackets = new Set(score.parts.map((p) => p.bracket));
    expect(brackets.size).toBe(1);
    expect([...brackets][0]).toBeTruthy();
  });

  it('uses the template title when none is typed, and the choices over the defaults', () => {
    const score = scoreFromTemplate(t('wind-quintet'), { key: 3, time: { beats: 3, beatType: 4 }, tempo: 70, bars: 5 });
    expect(score.title).toBe('Wind quintet');
    expect(score.bars[0]).toMatchObject({ key: 3, time: { beats: 3, beatType: 4 } });
    expect(score.tempo).toBe(70);
    expect(score.bars.length).toBe(5);
  });

  it('SATB: vocal names, choir bracket; with piano the piano is braced and outside the bracket', () => {
    const choir = scoreFromTemplate(t('satb'));
    expect(choir.parts.map((p) => p.name)).toEqual(['Soprano', 'Alto', 'Tenor', 'Bass']);
    expect(choir.parts.map((p) => p.clef)).toEqual(['treble', 'treble', 'treble8vb', 'bass']);
    const withPiano = scoreFromTemplate(t('satb-piano'));
    expect(withPiano.parts).toHaveLength(6);
    const [rh, lh] = withPiano.parts.slice(4);
    expect(rh.group).toBeTruthy();
    expect(rh.group).toBe(lh.group);
    expect(rh.bracket).toBeUndefined();
    expect(withPiano.parts[0].bracket).toBe(withPiano.parts[3].bracket);
  });

  it('big ensembles: one bracket per family, small staves and hidden empty staves', () => {
    const orch = scoreFromTemplate(t('orchestra'));
    const runs = instrumentBlocks(orch.parts).map((b) => b[0].bracket ?? '-');
    const distinct = runs.filter((r, i) => r !== runs[i - 1]);
    expect(distinct.length).toBe(4); // woodwind, brass, timpani (none), strings
    expect(orch.layouts?.[SCORE_LAYOUT]).toMatchObject({ staffSize: 'small', hideEmpty: true });
    const band = scoreFromTemplate(t('concert-band'));
    expect(band.bars[0].key).toBe(-2);
    expect(band.layouts?.[SCORE_LAYOUT]?.hideEmpty).toBe(true);
  });

  it('jazz big band: rhythm section with guitar slashes, drum kit, swing and the jazz house style', () => {
    const score = scoreFromTemplate(t('big-band'));
    const guitar = score.parts.find((p) => p.instrument === 'guitar')!;
    expect(guitar.measures.every((m) => m.slash === 'beat')).toBe(true);
    expect(score.parts.some((p) => p.instrument === 'drum-kit' && p.clef === 'percussion')).toBe(true);
    expect(score.parts.some((p) => p.instrument === 'piano')).toBe(true);
    expect(score.mix?.swing).toBe('swing');
    expect(score.engraving?.house).toBe('jazz');
    // Saxes, trumpets, trombones and the rhythm section are four brackets.
    expect(new Set(score.parts.map((p) => p.bracket)).size).toBe(4);
  });

  it('lead sheet is one staff; rock band and guitar solo have tablature', () => {
    const lead = scoreFromTemplate(t('lead-sheet'));
    expect(lead.parts).toHaveLength(1);
    expect(lead.parts[0].group).toBeUndefined();
    expect(lead.parts[0].name).toBe('Melody');
    const rock = scoreFromTemplate(t('rock-band'));
    expect(rock.parts.map((p) => p.name)).toEqual(['Vocals', 'Guitar 1', 'Guitar 2', 'Bass', 'Drums']);
    expect(rock.parts.filter((p) => p.tab === 'with').map((p) => p.instrument)).toEqual(['guitar', 'guitar', 'bass-guitar']);
    expect(scoreFromTemplate(t('guitar-tab')).parts[0].tab).toBe('with');
  });

  it('summaries and staff counts', () => {
    expect(templateSummary(t('string-quartet'))).toBe('Violin I, Violin II, Viola, Cello');
    expect(templateStaves(t('satb-piano'))).toBe(6);
    expect(templateStaves(t('lead-sheet'))).toBe(1);
    expect(templateSummary(t('big-band'), 3)).toMatch(/and 14 more$/);
  });
});

describe('user templates', () => {
  it('take the set-up of a score but not its notes', () => {
    const src = scoreFromTemplate(t('big-band'), { title: 'Blues', key: 2, bars: 12 });
    src.parts[0].measures[0].events = [{ id: 'n1', base: 'w', dots: 0, pitches: [{ step: 'C', alter: 0, octave: 5 }], dynamic: 'f' }];
    const tmpl = templateFromScore(src, 'My band');
    expect(tmpl.name).toBe('My band');
    expect(tmpl.builtIn).toBeFalsy();
    expect(tmpl).toMatchObject({ key: 2, bars: 12, staffSize: 'small', hideEmpty: true, swing: 'swing', house: 'jazz', title: 'Blues' });
    const again = scoreFromTemplate(tmpl);
    expect(validate(again)).toEqual([]);
    expect(again.parts.map((p) => p.name)).toEqual(src.parts.map((p) => p.name));
    expect(again.parts.find((p) => p.instrument === 'guitar')!.measures[0].slash).toBe('beat');
    expect(again.parts.every((p) => p.measures.every((m) => m.events.every((e) => !e.pitches.length && !e.dynamic)))).toBe(true);
    // Brackets come back as the same runs.
    const runs = (s: typeof src) => s.parts.map((p, i) => (i > 0 && p.bracket === s.parts[i - 1].bracket ? 1 : 0)).join('');
    expect(runs(again)).toBe(runs(src));
  });

  it('keep a one-staff piano as one staff', () => {
    const tmpl = templateFromScore(scoreFromTemplate(t('lead-sheet')), 'Lead');
    expect(tmpl.instruments[0].oneStaff).toBe(true);
    expect(scoreFromTemplate(tmpl).parts).toHaveLength(1);
  });

  it('are saved, listed and deleted', () => {
    const kv = memoryKv();
    expect(userTemplates(kv)).toEqual([]);
    const a = saveTemplate(scoreFromTemplate(t('string-quartet')), 'Quartet A', kv)!;
    saveTemplate(scoreFromTemplate(t('rock-band')), '', kv);
    const list = userTemplates(kv);
    expect(list.map((x) => x.name)).toEqual(['Quartet A', 'Song']);
    expect(templateById(a.id, list)?.name).toBe('Quartet A');
    deleteTemplate(a.id, kv);
    expect(userTemplates(kv).map((x) => x.name)).toEqual(['Song']);
  });

  it('skip damaged stored templates', () => {
    expect(parseTemplate(null)).toBeNull();
    expect(parseTemplate({ id: 'x', name: 'X', instruments: [] })).toBeNull();
    expect(parseTemplate({ id: 'x', name: 'X', instruments: [{ instrument: 'violin' }], builtIn: true })?.builtIn).toBe(false);
    const kv = memoryKv();
    kv.setItem('cadenza:templates:v1', 'not json');
    expect(userTemplates(kv)).toEqual([]);
  });
});

describe('template kinds', () => {
  it('give each sort of line-up its own icon', () => {
    const kinds = Object.fromEntries(TEMPLATES.map((x) => [x.id, templateKind(x)]));
    expect(kinds).toMatchObject({
      blank: 'blank',
      'solo-piano': 'solo',
      'string-quartet': 'strings',
      'string-orchestra': 'strings',
      satb: 'choir',
      'satb-piano': 'choir',
      'wind-quintet': 'winds',
      'brass-quintet': 'brass',
      'concert-band': 'band',
      orchestra: 'orchestra',
      'big-band': 'band',
      'lead-sheet': 'leadsheet',
      'rock-band': 'band',
      'piano-solo': 'piano',
      'guitar-tab': 'guitar',
    });
  });
});
