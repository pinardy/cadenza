import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { pizzTimbre } from '../src/audio/synth';
import { fromMidi, toMidi } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { deleteEvent, enterNote, setValue, type EditResult } from '../src/model/edit';
import { copyRange, pasteClip } from '../src/model/range';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { TempoClock, tempoEffect, tempoSteps } from '../src/model/tempo';
import { setTextMark, textAt, textStep, textTarget } from '../src/model/text';
import { cyclePizz, cycleStringNo, cycleTremolo, rehearsalLabels, toggleHarmonic, toggleRehearsal } from '../src/model/textmarks';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';

const Q = { base: 'q', dots: 0 } as const;
const H = { base: 'h', dots: 0 } as const;
const p = (step: Pitch['step'], octave = 4): Pitch => ({ step, alter: 0, octave });

/** Quarter notes from the start of bar 1; returns the score and the ids of the notes. */
function melody(count: number, score: Score = newScore({ tempo: 60 })): { score: Score; ids: string[] } {
  let sel: Selection = firstSelection(score)!;
  const steps: Pitch['step'][] = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
  for (let i = 0; i < count; i++) {
    const r = enterNote(score, sel, [p(steps[i % 7])], Q)!;
    score = r.score;
    sel = r.selection!;
  }
  const notes = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length);
  return { score, ids: notes.map((e) => e.id) };
}

const at = (score: Score, eventId: string): Selection => ({ partId: score.parts[0].id, eventId });
const ev = (score: Score, eventId: string): NoteEvent => locate(score, at(score, eventId))!.event;
const ok = (r: EditResult | null): Score => {
  expect(r).not.toBeNull();
  expect(validate(r!.score)).toEqual([]);
  return r!.score;
};

describe('text and string markings: model', () => {
  it('sets and clears tempo, expression, fingering and verse 2 text', () => {
    const { score, ids } = melody(2);
    let s = ok(setTextMark(score, at(score, ids[0]), 'tempo', '  Allegro   ♩ = 132 '));
    expect(ev(s, ids[0]).tempoText).toBe('Allegro ♩ = 132');
    s = ok(setTextMark(s, at(s, ids[0]), 'expr', 'dolce'));
    s = ok(setTextMark(s, at(s, ids[0]), 'finger', '1x3'));
    expect(ev(s, ids[0]).fingering).toBe('13');
    s = ok(setTextMark(s, at(s, ids[1]), 'lyric2', 'world', true));
    expect(ev(s, ids[1]).lyric2).toEqual({ text: 'world', hyphen: true });
    expect(textAt(s, at(s, ids[0]), 'expr')).toBe('dolce');
    expect(ev(ok(setTextMark(s, at(s, ids[0]), 'tempo', 'Lento q=50')), ids[0]).tempoText).toBe('Lento ♩ = 50');
    expect(ev(ok(setTextMark(s, at(s, ids[0]), 'tempo', 'h. = 40')), ids[0]).tempoText).toBe('𝅗𝅥. = 40');
    s = ok(setTextMark(s, at(s, ids[0]), 'tempo', ''));
    expect(ev(s, ids[0]).tempoText).toBeUndefined();
  });

  it('puts tempo and expression text on rests, but fingering and verse 2 only on notes', () => {
    const { score } = melody(1);
    const rest = score.parts[0].measures[0].events[1];
    expect(rest.pitches).toEqual([]);
    expect(setTextMark(score, at(score, rest.id), 'tempo', 'rit.')).not.toBeNull();
    expect(setTextMark(score, at(score, rest.id), 'finger', '2')).toBeNull();
    expect(setTextMark(score, at(score, rest.id), 'lyric2', 'la')).toBeNull();
    expect(textTarget(score, at(score, rest.id), 'tempo')).toEqual(at(score, rest.id));
    // Fingering steps from note to note; tempo text stops on rests too.
    expect(textStep(score, at(score, score.parts[0].measures[0].events[0].id), 'tempo', 1)).toEqual(at(score, rest.id));
  });

  it('cycles pizz./arco, string numbers and tremolos, and toggles harmonics', () => {
    const { score, ids } = melody(1);
    const sel = at(score, ids[0]);
    let s = ok(cyclePizz(score, sel));
    expect(ev(s, ids[0]).pizz).toBe('pizz');
    s = ok(cyclePizz(s, sel));
    expect(ev(s, ids[0]).pizz).toBe('arco');
    s = ok(cyclePizz(s, sel));
    expect(ev(s, ids[0]).pizz).toBeUndefined();
    for (const n of [1, 2, 3, 4]) {
      s = ok(cycleStringNo(s, sel));
      expect(ev(s, ids[0]).stringNo).toBe(n);
    }
    s = ok(cycleStringNo(s, sel));
    expect(ev(s, ids[0]).stringNo).toBeUndefined();
    for (const n of [1, 2, 3, undefined]) {
      s = ok(cycleTremolo(s, sel));
      expect(ev(s, ids[0]).tremolo).toBe(n);
    }
    s = ok(toggleHarmonic(s, sel));
    expect(ev(s, ids[0]).harmonic).toBe(true);
    expect(ev(ok(toggleHarmonic(s, sel)), ids[0]).harmonic).toBeUndefined();
  });

  it('keeps the markings when the note is made longer, and drops them when it becomes a rest', () => {
    const { score, ids } = melody(2);
    let s = score;
    const sel = at(s, ids[0]);
    s = ok(setTextMark(s, sel, 'finger', '2'));
    s = ok(setTextMark(s, sel, 'tempo', 'Andante'));
    s = ok(setTextMark(s, sel, 'expr', 'espressivo'));
    s = ok(setTextMark(s, sel, 'lyric2', 'two'));
    s = ok(cycleTremolo(s, sel));
    s = ok(toggleHarmonic(s, sel));
    s = ok(cyclePizz(s, sel));
    s = ok(cycleStringNo(s, sel));
    s = ok(setValue(s, sel, H));
    const kept = s.parts[0].measures[0].events[0];
    expect(kept.base).toBe('h');
    expect(kept).toMatchObject({ fingering: '2', tempoText: 'Andante', exprText: 'espressivo', lyric2: { text: 'two' }, tremolo: 1, harmonic: true, pizz: 'pizz', stringNo: 1 });
    const gone = ok(deleteEvent(s, at(s, kept.id)));
    const first = gone.parts[0].measures[0].events[0];
    for (const key of ['fingering', 'tempoText', 'exprText', 'lyric2', 'tremolo', 'harmonic', 'pizz', 'stringNo'] as const) expect(first[key]).toBeUndefined();
  });

  it('keeps tempo text on a rest when a note is written over it', () => {
    const { score } = melody(1);
    const rest = score.parts[0].measures[0].events[1];
    const s = ok(setTextMark(score, at(score, rest.id), 'tempo', 'a tempo'));
    const written = ok(enterNote(s, at(s, rest.id), [p('G')], Q));
    expect(written.parts[0].measures[0].events[1].tempoText).toBe('a tempo');
    expect(written.parts[0].measures[0].events[1].pitches).toHaveLength(1);
  });

  it('copies and pastes the markings with the notes, and tempo text on rests', () => {
    const { score, ids } = melody(1);
    let s = ok(setTextMark(score, at(score, ids[0]), 'finger', '3'));
    s = ok(cycleTremolo(s, at(s, ids[0])));
    const rest = s.parts[0].measures[0].events[1];
    s = ok(setTextMark(s, at(s, rest.id), 'expr', 'dim.'));
    const clip = copyRange(s, { fromBar: 0, fromTick: 0, toBar: 0, toTick: 20160, partIds: [s.parts[0].id] });
    const pasted = pasteClip(s, clip, [s.parts[0].id], { bar: 2, tick: 0 })!;
    expect(validate(pasted.score)).toEqual([]);
    const [note, after] = pasted.score.parts[0].measures[2].events;
    expect(note).toMatchObject({ fingering: '3', tremolo: 1 });
    expect(after.exprText).toBe('dim.');
  });
});

describe('rehearsal marks', () => {
  it('letters itself in turn, and carries on after a letter given by hand', () => {
    let s = newScore({ bars: 8 });
    for (const m of [1, 3, 5]) s = toggleRehearsal(s, m)!.score;
    expect([...rehearsalLabels(s)]).toEqual([
      [1, 'A'],
      [3, 'B'],
      [5, 'C'],
    ]);
    s = toggleRehearsal(s, 3)!.score;
    expect([...rehearsalLabels(s).values()]).toEqual(['A', 'B']);
    s = toggleRehearsal(s, 0, 'K')!.score;
    expect([...rehearsalLabels(s).values()]).toEqual(['K', 'L', 'M']);
  });

  it('goes past Z with doubled letters', () => {
    let s = newScore({ bars: 28 });
    for (let m = 0; m < 28; m++) s = toggleRehearsal(s, m)!.score;
    const labels = [...rehearsalLabels(s).values()];
    expect(labels[25]).toBe('Z');
    expect(labels[26]).toBe('AA');
    expect(labels[27]).toBe('BB');
  });
});

describe('tempo text in playback', () => {
  it('reads metronome marks and tempo words', () => {
    expect(tempoEffect('Allegro ♩ = 132')).toEqual({ bpm: 132 });
    expect(tempoEffect('q=90')).toEqual({ bpm: 90 });
    expect(tempoEffect('♩. = 60')).toEqual({ bpm: 90 });
    expect(tempoEffect('rit.')).toEqual({ ramp: 0.7 });
    expect(tempoEffect('poco accel.')).toEqual({ ramp: 1.15 });
    expect(tempoEffect('a tempo')).toEqual({ reset: 'atempo' });
    expect(tempoEffect('Tempo I')).toEqual({ reset: 'primo' });
    expect(tempoEffect('Andante')).toBeNull();
  });

  it('integrates a straight-line ramp exactly', () => {
    const clock = new TempoClock(60, [{ pos: 0, text: 'rit.' }], 10080 * 4);
    // From 60 to 42 bpm over 4 beats: 4 * ln(60/42) / (18/60) seconds.
    expect(clock.time(10080 * 4)).toBeCloseTo((60 / 18) * 4 * Math.log(60 / 42), 6);
    expect(clock.bpm(10080 * 2)).toBeCloseTo(51, 6);
  });

  it('changes tempo at a tempo text with a number', () => {
    const { score, ids } = melody(8);
    const s = ok(setTextMark(score, at(score, ids[4]), 'tempo', 'Più mosso ♩ = 120'));
    const t = buildTimeline(s);
    // Bar 1 at 60 bpm: a second a beat. Bar 2 at 120: half a second.
    expect(t.notes[4].time).toBeCloseTo(4, 6);
    expect(t.notes[5].time - t.notes[4].time).toBeCloseTo(0.5, 6);
    expect(t.total).toBeCloseTo(4 + 2 + 6 * 4 * 0.5, 6);
  });

  it('slows down through a rit. and comes back at a tempo', () => {
    const { score, ids } = melody(12);
    let s = ok(setTextMark(score, at(score, ids[4]), 'tempo', 'rit.'));
    s = ok(setTextMark(s, at(s, ids[8]), 'tempo', 'a tempo'));
    const notes = buildTimeline(s).notes;
    const gaps = notes.slice(0, 11).map((n, i) => notes[i + 1].time - n.time);
    expect(gaps[0]).toBeCloseTo(1, 6);
    // Each beat of the rit. is longer than the one before; the bar lasts longer than 4 s.
    for (let i = 5; i < 8; i++) expect(gaps[i]).toBeGreaterThan(gaps[i - 1]);
    expect(notes[8].time - notes[4].time).toBeGreaterThan(4.5);
    expect(gaps[8]).toBeCloseTo(1, 6);
    expect(gaps[9]).toBeCloseTo(1, 6);
  });

  it('starts part of the way through at the tempo in force there', () => {
    const { score, ids } = melody(8);
    const s = ok(setTextMark(score, at(score, ids[0]), 'tempo', '♩ = 120'));
    const t = buildTimeline(s, 1);
    expect(t.notes[1].time - t.notes[0].time).toBeCloseTo(0.5, 6);
  });

  it('plays pizz. notes plucked until arco', () => {
    const { score, ids } = melody(4);
    let s = ok(cyclePizz(score, at(score, ids[1])));
    s = ok(cyclePizz(s, at(s, ids[3])));
    s = ok(cyclePizz(s, at(s, ids[3])));
    expect(ev(s, ids[3]).pizz).toBe('arco');
    const notes = buildTimeline(s).notes.slice(0, 4);
    expect(notes.map((n) => !!n.pizz)).toEqual([false, true, true, false]);
    expect(pizzTimbre(notes[1])).toBe('pluck');
    expect(pizzTimbre(notes[0])).toBe('strings');
    // Only bowed strings change: a pizz. hint on a piano note is ignored.
    expect(pizzTimbre({ ...notes[1], timbre: 'piano' })).toBe('piano');
  });

  it('plays a tremolo as repeated notes', () => {
    const { score, ids } = melody(1);
    let s = ok(cycleTremolo(score, at(score, ids[0])));
    s = ok(cycleTremolo(s, at(s, ids[0])));
    // Two slashes on a quarter: four 16ths, a quarter of a second apart at 60 bpm.
    const notes = buildTimeline(s).notes;
    expect(notes).toHaveLength(4);
    expect(notes.map((n) => n.time)).toEqual([0, 0.25, 0.5, 0.75].map((t) => expect.closeTo(t, 6)));
    s = ok(cycleTremolo(s, at(s, ids[0])));
    expect(buildTimeline(s).notes).toHaveLength(8);
  });

  it('writes tempo changes into a MIDI file', () => {
    const { score, ids } = melody(8);
    expect(tempoSteps(score)).toEqual([]);
    let s = ok(setTextMark(score, at(score, ids[4]), 'tempo', '♩ = 120'));
    expect(tempoSteps(s)).toEqual([{ pos: 4 * 10080, bpm: 120 }]);
    s = ok(setTextMark(s, at(s, ids[6]), 'tempo', 'rit.'));
    expect(tempoSteps(s).length).toBeGreaterThan(2);
    expect(fromMidi(toMidi(s)).warnings.join(' ')).toMatch(/Tempo changes/);
  });
});

describe('text and string markings: MusicXML', () => {
  function marked(): { score: Score; ids: string[] } {
    let { score, ids } = melody(4, newScore({ tempo: 72 }));
    score = ok(enterNote(score, at(score, ids[0]), [p('C'), p('E'), p('G')], Q));
    ids = score.parts[0].measures.flatMap((m) => m.events).filter((e) => e.pitches.length).map((e) => e.id);
    const sel = (i: number) => at(score, ids[i]);
    score = ok(setTextMark(score, sel(0), 'tempo', 'Allegro ♩ = 132'));
    score = ok(setTextMark(score, sel(0), 'expr', 'dolce'));
    score = ok(setTextMark(score, sel(0), 'finger', '531'));
    score = ok(setTextMark(score, sel(1), 'lyric2', 'Hal', true));
    score = ok(setTextMark(score, sel(2), 'lyric2', 'lo'));
    score = ok(cyclePizz(score, sel(1)));
    score = ok(cycleStringNo(cycleStringNo(score, sel(2))!.score, sel(2)));
    score = ok(toggleHarmonic(score, sel(2)));
    score = ok(cycleTremolo(cycleTremolo(cycleTremolo(score, sel(3))!.score, sel(3))!.score, sel(3)));
    score = ok(cyclePizz(cyclePizz(score, sel(3))!.score, sel(3)));
    score = ok(setTextMark(score, sel(3), 'tempo', 'rit.'));
    const rest = score.parts[0].measures[1].events[0];
    score = ok(setTextMark(score, at(score, rest.id), 'tempo', 'a tempo'));
    score = toggleRehearsal(score, 1)!.score;
    score = toggleRehearsal(score, 3)!.score;
    score = toggleRehearsal(score, 5, 'X')!.score;
    return { score, ids };
  }

  it('writes the markings as MusicXML', () => {
    const xml = toMusicXml(marked().score);
    expect(xml).toContain('<words font-weight="bold">Allegro ♩ = 132</words>');
    expect(xml).toContain('<sound tempo="132"/>');
    expect(xml).toContain('<words font-style="italic">dolce</words>');
    expect(xml).toContain('<rehearsal enclosure="square">A</rehearsal>');
    expect(xml).toContain('<rehearsal enclosure="square">B</rehearsal>');
    expect(xml).toContain('<technical><fingering>1</fingering></technical>');
    expect(xml).toContain('<string>2</string>');
    expect(xml).toContain('<harmonic><natural/></harmonic>');
    expect(xml).toContain('<tremolo type="single">3</tremolo>');
    expect(xml).toContain('<sound pizzicato="yes"/>');
    expect(xml).toContain('<sound pizzicato="no"/>');
    expect(xml).toContain('<lyric number="2"><syllabic>begin</syllabic><text>Hal</text></lyric>');
  });

  it('reads back everything it writes', () => {
    const { score } = marked();
    const back = fromMusicXml(toMusicXml(score)).score;
    expect(back.tempo).toBe(72);
    const pick = (s: Score) =>
      s.parts[0].measures.flatMap((m) =>
        m.events.map((e) => ({
          tempoText: e.tempoText,
          exprText: e.exprText,
          fingering: e.fingering,
          lyric2: e.lyric2,
          pizz: e.pizz,
          stringNo: e.stringNo,
          harmonic: e.harmonic,
          tremolo: e.tremolo,
        })),
      );
    expect(pick(back)).toEqual(pick(score));
    expect(back.bars.map((b) => b.rehearsal)).toEqual(score.bars.map((b) => b.rehearsal));
    expect([...rehearsalLabels(back).values()]).toEqual(['A', 'B', 'X']);
  });

  it('reads tempo and expression words and metronome marks from other programs', () => {
    const xml = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
      <direction placement="above"><direction-type><words>Andante</words></direction-type><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>76</per-minute></metronome></direction-type><sound tempo="76"/></direction>
      <direction placement="below"><direction-type><words>sul tasto</words></direction-type></direction>
      <note><pitch><step>A</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>
      <direction placement="above"><direction-type><words>pizz.</words></direction-type></direction>
      <note><pitch><step>B</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note></measure></part></score-partwise>`;
    const s = fromMusicXml(xml).score;
    const [a, b] = s.parts[0].measures[0].events;
    expect(s.tempo).toBe(76);
    expect(a.tempoText).toBe('Andante ♩ = 76');
    expect(a.exprText).toBe('sul tasto');
    expect(b.pizz).toBe('pizz');
  });
});
