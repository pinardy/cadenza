import { describe, expect, it } from 'vitest';
import { fretChord, fretEvent, fretOptions, harmonicPlace, TUNINGS } from '../src/model/guitar';
import { bendCurve, harmonicMidi, hasTech, hopoLetter, slideCurve, stepPosition, stepTech, techOnAll, techRuns, toggleTech } from '../src/model/guitarTech';
import { enterNote, setValue } from '../src/model/edit';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { buildTimeline } from '../src/audio/player';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { KEYPAD, allKeys, groupsFor, resolve, type KeyCtx } from '../src/ui/keypadLayout';
import { COMMANDS } from '../src/ui/keymap';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const p = (step: Pitch['step'], octave: number, alter = 0): Pitch => ({ step, alter, octave });
const STD = TUNINGS.find((t) => t.id === 'standard')!;
const Q = { base: 'q', dots: 0 } as const;
const note = (pitches: Pitch[], extra: Partial<NoteEvent> = {}): NoteEvent => ({ id: 'n', base: 'q', dots: 0, pitches, ...extra });

function guitarScore(notes: Pitch[][], instrument = 'guitar'): { score: Score; sels: Selection[] } {
  let score = newScore({ instruments: [instrument], bars: 2 });
  let sel: Selection = firstSelection(score)!;
  const sels: Selection[] = [];
  for (const chord of notes) {
    sels.push(sel);
    const r = enterNote(score, sel, chord, Q)!;
    score = r.score;
    sel = r.selection!;
  }
  // The ids of the notes written (entering replaces the rest at the cursor).
  const ids = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length).map((e) => e.id);
  return { score, sels: ids.map((eventId) => ({ partId: score.parts[0].id, eventId })) };
}

function tech(score: Score, sel: Selection, key: Parameters<typeof toggleTech>[2], times = 1): Score {
  let s = score;
  for (let i = 0; i < times; i++) s = toggleTech(s, sel, key)!.score;
  return s;
}

const ev = (score: Score, sel: Selection) => locate(score, sel)!.event;

describe('guitar techniques: the keys step through each technique', () => {
  it('bends ½, full, 1½, 2, then none', () => {
    const e = note([p('G', 3)]);
    const seen: (number | undefined)[] = [];
    for (let i = 0; i < 5; i++) {
      stepTech(e, 'bend');
      seen.push(e.gtr?.bend?.semis);
    }
    expect(seen).toEqual([1, 2, 3, 4, undefined]);
    expect(e.gtr).toBeUndefined();
  });

  it('release steps through bend and release, pre-bend, pre-bend and release', () => {
    const e = note([p('G', 3)]);
    stepTech(e, 'release');
    expect(e.gtr?.bend).toEqual({ semis: 2, release: true });
    stepTech(e, 'release');
    expect(e.gtr?.bend).toEqual({ semis: 2, pre: true });
    stepTech(e, 'release');
    expect(e.gtr?.bend).toEqual({ semis: 2, pre: true, release: true });
    stepTech(e, 'release');
    expect(e.gtr?.bend).toEqual({ semis: 2 });
  });

  it('slides shift, legato, none; slides in and out in turn; vibrato normal, wide', () => {
    const e = note([p('A', 3)]);
    stepTech(e, 'slide');
    expect(e.gtr?.slide).toBe('shift');
    stepTech(e, 'slide');
    expect(e.gtr?.slide).toBe('legato');
    stepTech(e, 'slide');
    expect(e.gtr).toBeUndefined();
    const kinds: string[] = [];
    for (let i = 0; i < 5; i++) {
      stepTech(e, 'slideInOut');
      kinds.push(`${e.gtr?.slideIn ?? ''}/${e.gtr?.slideOut ?? ''}`);
    }
    expect(kinds).toEqual(['below/', 'above/', '/down', '/up', '/']);
    stepTech(e, 'vibrato');
    stepTech(e, 'vibrato');
    expect(e.gtr?.vibrato).toBe('wide');
  });

  it('harmonics go natural (the circle), artificial, then none', () => {
    const e = note([p('E', 4)]);
    stepTech(e, 'harmonic');
    expect(e.harmonic).toBe(true);
    expect(e.gtr).toBeUndefined();
    stepTech(e, 'harmonic');
    expect(e.harmonic).toBeUndefined();
    expect(e.gtr?.artificial).toBe(true);
    stepTech(e, 'harmonic');
    expect(e.harmonic).toBeUndefined();
    expect(e.gtr).toBeUndefined();
  });

  it('toggles tapping, palm mute, let ring, dead and ghost notes, hammer-ons', () => {
    const e = note([p('E', 2)]);
    for (const k of ['tap', 'pm', 'ring', 'dead', 'ghost', 'hopo'] as const) {
      stepTech(e, k);
      expect(hasTech(e, k), k).toBe(true);
    }
    for (const k of ['tap', 'pm', 'ring', 'dead', 'ghost', 'hopo'] as const) stepTech(e, k);
    expect(e.gtr).toBeUndefined();
  });

  it('edits the selected note in the score, and a passage the same way throughout', () => {
    const { score, sels } = guitarScore([[p('E', 2)], [p('E', 2)], [p('G', 2)]]);
    const s = tech(score, sels[0], 'pm');
    expect(ev(s, sels[0]).gtr).toEqual({ pm: true });
    expect(ev(score, sels[0]).gtr).toBeUndefined();
    expect(validate(s)).toEqual([]);
    const events = s.parts[0].measures[0].events.filter((e) => e.pitches.length);
    // The first already has it: the passage loses it everywhere.
    techOnAll(events, 'pm');
    expect(events.map((e) => !!e.gtr?.pm)).toEqual([false, false, false]);
    techOnAll(events, 'pm');
    expect(events.map((e) => !!e.gtr?.pm)).toEqual([true, true, true]);
    expect(techRuns([...events, note([]), note([p('E', 2)], { gtr: { pm: true } })], 'pm')).toEqual([
      [0, 2],
      [4, 4],
    ]);
  });

  it('keeps techniques when the note value changes, and a slide on the last tied piece', () => {
    const { score, sels } = guitarScore([[p('A', 3)], [p('C', 4)]]);
    let s = tech(score, sels[0], 'bend', 2);
    s = tech(s, sels[0], 'slide');
    const r = setValue(s, sels[0], { base: 'h', dots: 0 });
    expect(r).toBeTruthy();
    const after = r!.score.parts[0].measures[0].events[0];
    expect(after.gtr?.bend?.semis).toBe(2);
    expect(after.gtr?.slide).toBe('shift');
  });
});

describe('guitar techniques: strings and frets', () => {
  it('lists the places a chord can be played, best first', () => {
    const chord = [p('E', 3), p('B', 3), p('E', 4)];
    const options = fretOptions(chord, STD);
    expect(options.length).toBeGreaterThan(1);
    expect(options[0]).toEqual(fretChord(chord, STD));
    for (const o of options) expect(new Set(o.map((x) => x.string)).size).toBe(3);
  });

  it('plays each note of a chord on the string chosen for it', () => {
    const chord = [p('G', 3), p('B', 3), p('D', 4)];
    expect(fretEvent(note(chord), STD).map((x) => x?.string)).toEqual([4, 3, 2]);
    const moved = fretEvent(note(chord, { gtr: { strings: [5, 4, 3] } }), STD);
    expect(moved).toEqual([
      { string: 5, fret: 10 },
      { string: 4, fret: 9 },
      { string: 3, fret: 7 },
    ]);
    // A chord that changed size ignores the strings chosen for the old one.
    expect(fretEvent(note([...chord, p('G', 4)], { gtr: { strings: [4, 3, 2] } }), STD)).toEqual(fretChord([...chord, p('G', 4)], STD));
  });

  it('steps a chord to the next place on the neck, and back to the first', () => {
    const e = note([p('G', 3), p('B', 3), p('D', 4)]);
    const count = fretOptions(e.pitches, STD).length;
    const seen = new Set<string>();
    for (let i = 0; i < count; i++) {
      stepPosition(e, STD);
      seen.add(JSON.stringify(fretEvent(e, STD)));
    }
    expect(seen.size).toBe(count);
    expect(e.gtr).toBeUndefined();
  });

  it('puts a natural harmonic on a harmonic fret, and plays it at the harmonic pitch', () => {
    expect(harmonicPlace(64, STD)).toEqual({ string: 2, fret: 5 });
    expect(harmonicPlace(52, STD)).toEqual({ string: 6, fret: 12 });
    expect(fretEvent(note([p('E', 3)], { harmonic: true }), STD)).toEqual([{ string: 6, fret: 12 }]);
    expect(harmonicMidi(40, 12)).toBe(52);
    expect(harmonicMidi(40, 7)).toBe(59);
    expect(harmonicMidi(40, 5)).toBe(64);
    // Artificial: an octave over the fretted note.
    expect(harmonicMidi(64, 3, true)).toBe(79);
  });
});

describe('guitar techniques: between notes', () => {
  it('names a hammer-on going up and a pull-off going down', () => {
    expect(hopoLetter(note([p('E', 3)]), note([p('G', 3)]))).toBe('H');
    expect(hopoLetter(note([p('G', 3)]), note([p('E', 3)]))).toBe('P');
    expect(hopoLetter(note([p('G', 3)]), note([]))).toBeNull();
  });

  it('curves bent and slid pitches', () => {
    expect(bendCurve({ bend: { semis: 2 } }).at(-1)).toEqual({ at: 0.3, semis: 2 });
    expect(bendCurve({ bend: { semis: 1, pre: true, release: true } })).toEqual([
      { at: 0, semis: 1 },
      { at: 0.5, semis: 1 },
      { at: 0.8, semis: 0 },
    ]);
    expect(slideCurve({ slideIn: 'below' })[0].semis).toBeLessThan(0);
    expect(slideCurve({ slideOut: 'up' }).at(-1)!.semis).toBeGreaterThan(0);
  });
});

describe('guitar techniques: playback', () => {
  function played(techs: (NoteEvent['gtr'] & { harmonic?: boolean })[], pitches: Pitch[][]) {
    const { score, sels } = guitarScore(pitches);
    let s = score;
    sels.forEach((sel, i) => {
      const { harmonic, ...g } = techs[i] ?? {};
      const loc = locate(s, sel)!;
      s = structuredClone(s);
      const e = s.parts[0].measures[loc.measureIdx].events[loc.eventIdx];
      if (Object.keys(g).length) e.gtr = g;
      if (harmonic) e.harmonic = true;
    });
    return buildTimeline(s).notes;
  }

  it('bends, vibrato, palm mutes, dead notes and harmonics shape the notes played', () => {
    const plain = played([{}], [[p('G', 3)]]);
    const notes = played(
      [{ bend: { semis: 2 } }, { vibrato: 'wide' }, { pm: true }, { dead: true }],
      [[p('G', 3)], [p('A', 3)], [p('E', 2)], [p('E', 2)]],
    );
    expect(notes[0].bend?.at(-1)?.semis).toBe(2);
    expect(notes[1].vibrato).toBeGreaterThan(40);
    expect(notes[2].muted).toBe(true);
    expect(notes[2].dur).toBeLessThan(plain[0].dur);
    expect(notes[3].dead).toBe(true);
    expect(notes[3].dur).toBeLessThan(0.1);
    const harm = played([{ harmonic: true }], [[p('E', 3)]]);
    expect(harm[0].bell).toBe(true);
    expect(harm[0].midi).toBe(52);
  });

  it('plays a hammer-on and a legato slide without a new attack, and slides with a glide', () => {
    const notes = played([{ hopo: true }, { slide: 'legato' }, {}], [[p('E', 3)], [p('G', 3)], [p('A', 3)]]);
    expect(notes[0].legato).toBeUndefined();
    expect(notes[1].legato).toBe(true);
    expect(notes[1].glide?.to).toBe(57);
    expect(notes[2].legato).toBe(true);
    const shift = played([{ slide: 'shift' }, {}], [[p('E', 3)], [p('G', 3)]]);
    expect(shift[0].glide?.to).toBe(55);
    expect(shift[1].legato).toBeUndefined();
  });

  it('lets notes ring to the end of the run', () => {
    const notes = played([{ ring: true }, { ring: true }, {}], [[p('E', 3)], [p('B', 3)], [p('G', 3)]]);
    expect(notes[0].time + notes[0].dur).toBeCloseTo(notes[2].time, 2);
  });
});

describe('guitar techniques: MusicXML', () => {
  function roundTrip(techs: (NoteEvent['gtr'] & { harmonic?: boolean })[], pitches: Pitch[][], tab = true) {
    const { score, sels } = guitarScore(pitches);
    const s = structuredClone(score);
    if (tab) s.parts[0].tab = 'with';
    sels.forEach((sel, i) => {
      const loc = locate(s, sel)!;
      const e = s.parts[0].measures[loc.measureIdx].events[loc.eventIdx];
      const { harmonic, ...g } = techs[i] ?? {};
      if (Object.keys(g).length) e.gtr = g;
      if (harmonic) e.harmonic = true;
    });
    const xml = toMusicXml(s);
    const back = fromMusicXml(xml).score;
    const events = back.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
    return { xml, events };
  }

  it('writes and reads bends, hammer-ons, pull-offs, taps and artificial harmonics', () => {
    const { xml, events } = roundTrip(
      [{ bend: { semis: 3, release: true } }, { hopo: true }, { hopo: true }, { tap: true, artificial: true }],
      [[p('G', 3)], [p('E', 3)], [p('G', 3)], [p('E', 3)]],
    );
    expect(xml).toContain('<bend><bend-alter>3</bend-alter></bend><bend><bend-alter>-3</bend-alter><release/></bend>');
    expect(xml).toContain('<hammer-on type="start" number="1">H</hammer-on>');
    expect(xml).toContain('<pull-off type="start" number="1">P</pull-off>');
    expect(xml).toContain('<tap>T</tap>');
    expect(xml).toContain('<harmonic><artificial/></harmonic>');
    expect(events[0].gtr?.bend).toEqual({ semis: 3, release: true });
    expect(events[1].gtr?.hopo).toBe(true);
    expect(events[2].gtr?.hopo).toBe(true);
    expect(events[3].gtr).toEqual({ tap: true, artificial: true });
    expect(events[3].harmonic).toBeUndefined();
  });

  it('writes and reads slides, palm mute, let ring, vibrato, dead and ghost notes, pre-bends', () => {
    const { xml, events } = roundTrip(
      [{ slide: 'legato', pm: true }, { ring: true, vibrato: 'wide', slideIn: 'below' }, { dead: true }, { ghost: true, bend: { semis: 2, pre: true } }],
      [[p('A', 3)], [p('C', 4)], [p('E', 2)], [p('D', 4)]],
    );
    expect(xml).toContain('<slide type="start" line-type="solid" number="2"/>');
    expect(xml).toContain('<other-technical>P.M.</other-technical>');
    expect(xml).toContain('<other-technical>let ring</other-technical>');
    expect(xml).toContain('<notehead>x</notehead>');
    expect(xml).toContain('<notehead parentheses="yes">normal</notehead>');
    expect(xml).toContain('<pre-bend/>');
    expect(events[0].gtr).toEqual({ slide: 'legato', pm: true });
    expect(events[0].gliss).toBeUndefined();
    expect(events[1].gtr).toEqual({ ring: true, vibrato: 'wide', slideIn: 'below' });
    expect(events[2].gtr).toEqual({ dead: true });
    expect(events[2].pitches[0].head).toBeUndefined();
    expect(events[3].gtr).toEqual({ ghost: true, bend: { semis: 2, pre: true } });
  });

  it('writes each chord note its string and fret, and reads back the strings chosen', () => {
    const chord = [p('G', 3), p('B', 3), p('D', 4)];
    const { xml, events } = roundTrip([{ strings: [5, 4, 3] }], [chord]);
    expect(xml).toContain('<string>5</string><fret>10</fret>');
    expect(xml).toContain('<string>3</string><fret>7</fret>');
    expect(events[0].gtr?.strings).toEqual([5, 4, 3]);
    // Without tablature the strings still travel.
    const plain = roundTrip([{ strings: [5, 4, 3] }], [chord], false);
    expect(plain.xml).toContain('<technical><string>5</string></technical>');
    // Strings that only repeat the tab's own choice are not kept.
    expect(roundTrip([{ strings: [4, 3, 2] }], [chord]).events[0].gtr).toBeUndefined();
  });

  it('keeps a straight glissando on other staves', () => {
    let score = newScore({ instruments: ['violin'], bars: 1 });
    let sel = firstSelection(score)!;
    for (const pitch of [p('A', 4), p('C', 5)]) {
      const r = enterNote(score, sel, [pitch], Q)!;
      score = r.score;
      sel = r.selection!;
    }
    score.parts[0].measures[0].events[0].gliss = 'straight';
    const back = fromMusicXml(toMusicXml(score)).score;
    expect(back.parts[0].measures[0].events[0].gliss).toBe('straight');
    expect(back.parts[0].measures[0].events[0].gtr).toBeUndefined();
  });
});

describe('guitar techniques: keys and shortcuts', () => {
  const ctxFor = (instrument: string): Pick<KeyCtx, 'score' | 'selection' | 'range'> => {
    const score = newScore({ instruments: [instrument], bars: 1 });
    return { score, selection: firstSelection(score), range: null };
  };

  it('shows the guitar keys in Strings on a guitar staff, and the bowing keys elsewhere', () => {
    const strings = KEYPAD.find((c) => c.id === 'strings')!;
    const onGuitar = groupsFor(strings, ctxFor('guitar')).map((g) => g.id);
    const onViolin = groupsFor(strings, ctxFor('violin')).map((g) => g.id);
    expect(onGuitar).toContain('guitar');
    expect(onGuitar).not.toContain('bowing');
    expect(onViolin).toContain('bowing');
    expect(onViolin).not.toContain('guitar');
    expect(groupsFor(strings, ctxFor('bass-guitar')).map((g) => g.id)).toContain('guitarNotes');
  });

  it('has a key for every technique, and shortcuts for the common ones', () => {
    const keys = allKeys().filter(({ key }) => key.cmd === 'guitarTech');
    const kinds = keys.map(({ key }) => resolve(key.args, {} as KeyCtx)?.[0]);
    for (const k of ['bend', 'release', 'slide', 'slideInOut', 'hopo', 'tap', 'vibrato', 'harmonic', 'pm', 'ring', 'dead', 'ghost', 'position']) expect(kinds).toContain(k);
    const ids = new Set(COMMANDS.map((c) => c.id));
    for (const id of ['gtrBend', 'gtrRelease', 'gtrHopo', 'gtrSlide', 'gtrSlideInOut', 'gtrVibrato', 'gtrPalmMute', 'gtrLetRing']) expect(ids.has(id), id).toBe(true);
  });
});
