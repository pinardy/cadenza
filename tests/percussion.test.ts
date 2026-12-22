import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import { Synth } from '../src/audio/synth';
import { fromMidi, parseSmf, partNotes, toMidi } from '../src/io/midi';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { enterNote, toggleChordPitch } from '../src/model/edit';
import { instrumentById, instrumentsByFamily, guessInstrument } from '../src/model/instruments';
import {
  DRUM_KITS,
  drumEntry,
  drumKit,
  drumNote,
  drumStep,
  fitDrumNotes,
  guessPercussion,
  hasHead,
  pitchForGm,
  setNotehead,
  soundPitch,
  staffLines,
} from '../src/model/percussion';
import { displayKeyAt } from '../src/model/written';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import { transposeScore } from '../src/model/transpose';
import { wholeRange } from '../src/model/range';
import type { NoteEvent, Pitch, Score, Selection } from '../src/model/types';
import { voiceEvents } from '../src/model/voices';
import { COMMANDS } from '../src/ui/keymap';
import { KEYPAD } from '../src/ui/keypadLayout';

const kit = DRUM_KITS['drum-kit'];
const sound = (id: string) => kit.sounds.find((s) => s.id === id)!;
const P = (pos: string, head?: Pitch['head']): Pitch => ({ step: pos[0] as Pitch['step'], alter: 0, octave: Number(pos.slice(1)), ...(head ? { head } : {}) });
const Q = { base: 'q' as const, dots: 0 as const };

/** Write notes (each a chord) one after another from the start of a part. */
function write(score: Score, partIdx: number, chords: Pitch[][]): { score: Score; sel: Selection } {
  let sel = firstSelection(score, partIdx) as Selection;
  for (const pitches of chords) {
    const r = enterNote(score, sel, pitches, Q)!;
    score = r.score;
    sel = r.selection as Selection;
  }
  return { score, sel };
}

const events = (score: Score, partIdx = 0, m = 0): NoteEvent[] => score.parts[partIdx].measures[m].events;

describe('percussion instruments', () => {
  it('offers a drum kit, one-line instruments and timpani under Percussion', () => {
    const group = instrumentsByFamily().find((g) => g.family === 'percussion')!;
    expect(group.label).toBe('Percussion');
    expect(group.instruments.map((i) => i.id)).toEqual(['drum-kit', 'snare-drum', 'bass-drum', 'cymbals', 'triangle', 'tambourine', 'woodblock', 'claps', 'timpani']);
    const score = newScore({ instruments: ['drum-kit', 'triangle', 'timpani'] });
    expect(score.parts.map((p) => p.clef)).toEqual(['percussion', 'percussion', 'bass']);
    expect(validate(score)).toEqual([]);
    expect(staffLines('drum-kit')).toBe(5);
    expect(staffLines('triangle')).toBe(1);
    expect(staffLines('violin')).toBe(5);
    expect(drumKit('timpani')).toBeNull();
    expect(instrumentById('timpani').timbre).toBe('timpani');
  });

  it('has no key signature on a percussion staff', () => {
    const score = newScore({ instruments: ['drum-kit', 'flute'], key: 3 });
    expect(displayKeyAt(score, score.parts[0], 0, false)).toBe(0);
    expect(displayKeyAt(score, score.parts[1], 0, false)).toBe(3);
  });

  it('guesses percussion for imported parts by name and staff lines', () => {
    expect(guessPercussion('Drum Set', 5)).toBe('drum-kit');
    expect(guessPercussion('Snare Drum', 1)).toBe('snare-drum');
    expect(guessPercussion('Percussion', 1)).toBe('snare-drum');
    expect(guessPercussion('Percussion', 5)).toBe('drum-kit');
    expect(guessPercussion('Triangle', 1)).toBe('triangle');
    // A pitched clef never gets an unpitched instrument, and "bass drum" is not a bass voice.
    expect(guessInstrument('Snare', 'treble').id).toBe('violin');
    expect(guessInstrument('Timpani', 'bass').id).toBe('timpani');
    expect(guessInstrument('Bass drum', 'percussion').id).toBe('bass-drum');
  });
});

describe('drum map', () => {
  it('maps places and noteheads to General MIDI keys', () => {
    expect(drumNote(kit, P('F4'))).toBe(36);
    expect(drumNote(kit, P('C5'))).toBe(38);
    expect(drumNote(kit, P('C5', 'x'))).toBe(37);
    expect(drumNote(kit, P('G5', 'x'))).toBe(42);
    expect(drumNote(kit, P('G5', 'circle-x'))).toBe(46);
    expect(drumNote(kit, P('A5', 'x'))).toBe(49);
    expect(drumNote(kit, P('F5', 'x'))).toBe(51);
    expect(drumNote(kit, P('F5', 'diamond'))).toBe(53);
    expect(drumNote(kit, P('D4', 'x'))).toBe(44);
    // The event's notehead counts when the note has none of its own.
    expect(drumNote(kit, P('G5'), { head: 'circle-x' })).toBe(46);
    // Nothing mapped there: the snare.
    expect(drumNote(kit, P('C4'))).toBe(38);
    // One-line instruments: any note is the line's sound; the notehead picks among them.
    expect(drumNote(DRUM_KITS.triangle, P('B4'))).toBe(81);
    expect(drumNote(DRUM_KITS.triangle, P('E4', 'x'))).toBe(80);
  });

  it('gives a written note the notehead of the sound at its place', () => {
    expect(drumEntry(kit, P('G5'))).toEqual(P('G5', 'x'));
    expect(drumEntry(kit, P('C5'))).toEqual(P('C5'));
    expect(drumEntry(kit, P('G5', 'circle-x'))).toEqual(P('G5', 'circle-x'));
    // A notehead the map has no sound for at that place gives way to the map's.
    expect(drumEntry(kit, P('F4', 'x'))).toEqual(P('F4'));
    expect(drumEntry(kit, { step: 'F', alter: 1, octave: 4 })).toEqual(P('F4'));
    expect(drumEntry(DRUM_KITS.claps, P('E5'))).toEqual(P('B4', 'x'));
    expect(drumStep(kit, P('C5'), 1)).toEqual(P('D5'));
    expect(drumStep(kit, P('F5', 'x'), 1)).toEqual(P('G5', 'x'));
  });

  it('writes General MIDI keys where the kit has them, or a close sound', () => {
    expect(pitchForGm(kit, 42)).toEqual(P('G5', 'x'));
    expect(pitchForGm(kit, 35)).toEqual(P('F4'));
    expect(pitchForGm(kit, 57)).toEqual(P('A5', 'x'));
    expect(pitchForGm(kit, 45)).toEqual(soundPitch(sound('tom-mid')));
    expect(pitchForGm(kit, 99)).toEqual(P('C5'));
  });

  it('lists ten sounds for the Shift + digit shortcuts, all different', () => {
    const keys = kit.sounds.map((s) => `${s.step}${s.octave}/${s.head ?? ''}`);
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(kit.sounds.map((s) => s.gm)).size).toBe(kit.sounds.length);
    expect(kit.sounds.slice(0, 10).map((s) => s.id)).toEqual(['kick', 'snare', 'hihat', 'hihat-open', 'crash', 'ride', 'tom-high', 'tom-floor', 'tom-mid', 'hihat-pedal']);
    const drumKeys = COMMANDS.filter((c) => c.family === 'drums');
    expect(drumKeys.map((c) => c.keys[0])).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) => ({ code: `Digit${d}`, shift: true })));
  });
});

describe('noteheads', () => {
  it('sets, swaps and clears the notehead of a note on any staff', () => {
    const { score } = write(newScore({ instruments: ['violin'] }), 0, [[P('E4'), P('G4')]]);
    const sel = { partId: score.parts[0].id, eventId: events(score)[0].id };
    const x = setNotehead(score, sel, 'x')!.score;
    expect(events(x)[0].head).toBe('x');
    expect(hasHead(events(x)[0], 'x')).toBe(true);
    const diamond = setNotehead(x, sel, 'diamond')!.score;
    expect(events(diamond)[0].head).toBe('diamond');
    // The same key again: normal heads.
    expect(events(setNotehead(diamond, sel, 'diamond')!.score)[0].head).toBeUndefined();
    expect(events(setNotehead(diamond, sel, null)!.score)[0].head).toBeUndefined();
    // Rests have no noteheads.
    const rest = { partId: score.parts[0].id, eventId: events(score)[1].id };
    expect(setNotehead(score, rest, 'x')).toBeNull();
  });

  it('on a drum staff, sets each note of a chord and so changes the sound', () => {
    const { score } = write(newScore({ instruments: ['drum-kit'] }), 0, [[P('G5', 'x'), P('C5')]]);
    const sel = { partId: score.parts[0].id, eventId: events(score)[0].id };
    const open = setNotehead(score, sel, 'circle-x')!.score;
    const ev = events(open)[0];
    expect(ev.head).toBeUndefined();
    expect(ev.pitches.map((p) => p.head)).toEqual(['circle-x', 'circle-x']);
    // The hi-hat opens; the snare has no circled-cross sound, so it stays a snare.
    expect(buildTimeline(open).notes.map((n) => n.midi).sort()).toEqual([38, 46]);
  });

  it('keeps the place and swaps the sound when a chord note changes notehead', () => {
    const { score } = write(newScore({ instruments: ['drum-kit'] }), 0, [[P('C5'), P('G5', 'x')]]);
    const sel = { partId: score.parts[0].id, eventId: events(score)[0].id };
    const open = toggleChordPitch(score, sel, P('G5', 'circle-x'), Q)!.score;
    expect(events(open)[0].pitches).toEqual([P('C5'), P('G5', 'circle-x')]);
    const off = toggleChordPitch(open, sel, P('G5', 'circle-x'), Q)!.score;
    expect(events(off)[0].pitches).toEqual([P('C5')]);
  });

  it('fits noteheads to the map after notes move on a drum staff', () => {
    const { score } = write(newScore({ instruments: ['drum-kit', 'flute'] }), 0, [[P('F5', 'x')]]);
    const moved = JSON.parse(JSON.stringify(score)) as Score;
    events(moved)[0].pitches = [{ step: 'G', alter: 1, octave: 5, head: 'x' }];
    expect(events(fitDrumNotes(moved, [moved.parts[0].id]))[0].pitches).toEqual([P('G5', 'x')]);
    const tom = JSON.parse(JSON.stringify(score)) as Score;
    events(tom)[0].pitches = [P('E5', 'x')];
    expect(events(fitDrumNotes(tom, [tom.parts[0].id]))[0].pitches).toEqual([P('E5')]);
  });
});

describe('percussion playback and transposition', () => {
  it('plays each note of a drum staff as its General MIDI key, and timpani at pitch', () => {
    let score = newScore({ instruments: ['drum-kit', 'timpani'] });
    score = write(score, 0, [[P('F4'), P('G5', 'x')], [P('C5'), P('G5', 'x')], [P('G5', 'circle-x')], [P('A5', 'x')]]).score;
    score = write(score, 1, [[P('G2')]]).score;
    const notes = buildTimeline(score).notes;
    const drums = notes.filter((n) => n.timbre === 'drums').map((n) => n.midi);
    expect(drums.sort()).toEqual([36, 42, 38, 42, 46, 49].sort());
    expect(notes.find((n) => n.timbre === 'timpani')?.midi).toBe(43);
  });

  it('leaves percussion staves alone when the score is transposed', () => {
    let score = newScore({ instruments: ['drum-kit', 'flute'] });
    score = write(score, 0, [[P('C5')]]).score;
    score = write(score, 1, [[P('C5')]]).score;
    const up = transposeScore(score, wholeRange(score), { name: 'major 2nd', steps: 1, semitones: 2 }, true)!;
    expect(events(up, 0)[0].pitches).toEqual([P('C5')]);
    expect(events(up, 1)[0].pitches[0].step).toBe('D');
  });

  it('synthesises every drum sound without errors', () => {
    const made: string[] = [];
    // The test environment has no Web Audio; the synth only checks PeriodicWave with instanceof.
    const g = globalThis as { PeriodicWave?: unknown };
    g.PeriodicWave ??= class {};
    const ctx = fakeAudioContext(made);
    const synth = new Synth(ctx as unknown as BaseAudioContext, ctx.destination as unknown as AudioNode);
    for (const gm of [35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 59, 75, 76, 77, 80, 81, 99]) {
      synth.play({ time: 0, dur: 0.3, midi: gm, timbre: 'drums', gain: 1 }, 0.1);
    }
    synth.play({ time: 0, dur: 1, midi: 43, timbre: 'timpani', gain: 1 }, 0.1);
    expect(made.filter((k) => k === 'createOscillator').length).toBeGreaterThan(30);
    expect(made.filter((k) => k === 'createBufferSource').length).toBeGreaterThan(20);
  });
});

describe('percussion in MIDI files', () => {
  const groove = () => {
    let score = newScore({ instruments: ['piano', 'drum-kit'], bars: 1 });
    // Hands: hi-hat with snare on 2 and 4; feet: bass drum on 1 and 3 in voice 2.
    score = write(score, 2, [[P('G5', 'x')], [P('C5'), P('G5', 'x')], [P('G5', 'x')], [P('C5'), P('G5', 'x')]]).score;
    const part = score.parts[2];
    part.measures[0].voice2 = [
      { id: 'k1', base: 'h', dots: 0, pitches: [P('F4')] },
      { id: 'k2', base: 'h', dots: 0, pitches: [P('F4')] },
    ];
    return score;
  };

  it('exports drum staves on channel 10 with General MIDI keys', () => {
    const score = groove();
    expect(partNotes(score, score.parts[2]).map((n) => n.note).sort((a, b) => a - b)).toEqual([36, 36, 38, 38, 42, 42, 42, 42]);
    const smf = parseSmf(toMidi(score));
    const ons = smf.tracks.flat().filter((e) => e.kind === 'on') as { ch: number; note: number }[];
    const drumOns = ons.filter((e) => e.ch === 9).map((e) => e.note);
    expect(drumOns.sort((a, b) => a - b)).toEqual([36, 36, 38, 38, 42, 42, 42, 42]);
    expect(ons.filter((e) => e.ch !== 9).length).toBe(0);
  });

  it('imports channel 10 as a drum kit staff, hands up and feet in voice 2', () => {
    const { score, warnings } = fromMidi(toMidi(groove()));
    const drums = score.parts.find((p) => p.instrument === 'drum-kit')!;
    expect(drums.clef).toBe('percussion');
    expect(validate(score)).toEqual([]);
    const hands = drums.measures[0].events;
    expect(hands.map((e) => e.pitches)).toEqual([[P('G5', 'x')], [P('C5'), P('G5', 'x')], [P('G5', 'x')], [P('C5'), P('G5', 'x')]]);
    const feet = voiceEvents(drums.measures[0], 2)!.filter((e) => e.pitches.length);
    expect(feet.map((e) => e.pitches)).toEqual([[P('F4')], [P('F4')]]);
    expect(warnings.join(' ')).toMatch(/drum notes on channel 10/);
  });
});

describe('percussion in MusicXML', () => {
  const kitScore = () => {
    let score = newScore({ instruments: ['drum-kit', 'triangle'], bars: 1 });
    score = write(score, 0, [[P('F4'), P('G5', 'x')], [P('C5'), P('G5', 'circle-x')], [P('F5', 'diamond')], [P('A5', 'x')]]).score;
    score = write(score, 1, [[P('B4')], [P('B4', 'x')]]).score;
    return score;
  };

  it('writes a percussion clef, unpitched notes, noteheads and the drum map', () => {
    const xml = toMusicXml(kitScore());
    expect(xml).toContain('<clef><sign>percussion</sign><line>2</line></clef>');
    expect(xml).toContain('<staff-details><staff-lines>1</staff-lines></staff-details>');
    expect(xml).toContain('<unpitched><display-step>G</display-step><display-octave>5</display-octave></unpitched>');
    expect(xml).toContain('<notehead>circle-x</notehead>');
    expect(xml).toContain('<score-instrument id="P1-I42"><instrument-name>Closed hi-hat</instrument-name></score-instrument>');
    expect(xml).toContain('<midi-instrument id="P1-I42"><midi-channel>10</midi-channel><midi-unpitched>43</midi-unpitched></midi-instrument>');
    expect(xml).toContain('<instrument id="P1-I46"/>');
    expect(xml).toContain('<instrument id="P2-I80"/>');
    expect(xml).not.toMatch(/<pitch><step>G<\/step><octave>5/);
  });

  it('reads back what it wrote', () => {
    const before = kitScore();
    const { score } = fromMusicXml(toMusicXml(before));
    expect(score.parts.map((p) => [p.instrument, p.clef])).toEqual([
      ['drum-kit', 'percussion'],
      ['triangle', 'percussion'],
    ]);
    const pitches = (s: Score, pi: number) => s.parts[pi].measures[0].events.map((e) => e.pitches);
    expect(pitches(score, 0)).toEqual(pitches(before, 0));
    expect(pitches(score, 1)).toEqual(pitches(before, 1));
    expect(buildTimeline(score).notes.map((n) => n.midi)).toEqual(buildTimeline(before).notes.map((n) => n.midi));
  });

  it('puts notes where the drum map writes the sound their <instrument> names', () => {
    // Another program's map: the closed hi-hat written in the top space with a plain head.
    const xml = `<?xml version="1.0"?>
<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Drumset</part-name>
<score-instrument id="P1-X"><instrument-name>Hi-Hat</instrument-name></score-instrument>
<midi-instrument id="P1-X"><midi-channel>10</midi-channel><midi-unpitched>43</midi-unpitched></midi-instrument>
</score-part></part-list>
<part id="P1"><measure number="1"><attributes><divisions>1</divisions><time><beats>1</beats><beat-type>4</beat-type></time><clef><sign>percussion</sign></clef></attributes>
<note><unpitched><display-step>E</display-step><display-octave>5</display-octave></unpitched><duration>1</duration><instrument id="P1-X"/><voice>1</voice><type>quarter</type></note>
</measure></part></score-partwise>`;
    const { score } = fromMusicXml(xml);
    expect(score.parts[0].instrument).toBe('drum-kit');
    expect(score.parts[0].measures[0].events[0].pitches).toEqual([P('G5', 'x')]);
  });

  it('keeps noteheads on a pitched staff', () => {
    const { score: one } = write(newScore({ instruments: ['violin'], bars: 1 }), 0, [[P('A4')]]);
    const sel = { partId: one.parts[0].id, eventId: events(one)[0].id };
    const slashed = setNotehead(one, sel, 'slash')!.score;
    const xml = toMusicXml(slashed);
    expect(xml).toContain('<pitch><step>A</step><octave>4</octave></pitch>');
    expect(xml).toContain('<notehead>slash</notehead>');
    const back = fromMusicXml(xml).score;
    expect(back.parts[0].instrument).toBe('violin');
    expect(events(back)[0].pitches[0].head).toBe('slash');
  });
});

describe('percussion keys', () => {
  it('has a Drums category with notehead and drum sound groups that fit the phone', () => {
    const drums = KEYPAD.find((c) => c.id === 'drums')!;
    expect(drums.groups.map((g) => g.id)).toEqual(['noteheads', 'groove', 'drumSounds']);
    expect(drums.groups[0].keys.map((k) => k.args)).toEqual([[null], ['x'], ['circle-x'], ['diamond'], ['slash'], ['triangle']]);
    expect(drums.groups[2].keys.map((k) => k.hint)).toEqual([1, 2, 3, 4, 5, 6, 7, 8].map((n) => `drumSound.${n}`));
  });

  it('finds the cursor note after drum entry', () => {
    const { score, sel } = write(newScore({ instruments: ['drum-kit'] }), 0, [[P('C5')]]);
    expect(locate(score, sel)?.eventIdx).toBe(1);
  });
});

// --- A stand-in for Web Audio: every node method works and creations are counted. ---------------

function fakeAudioContext(made: string[]) {
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
    cancelScheduledValues() {},
  });
  const node = (): Record<string, unknown> => {
    const n: Record<string, unknown> = {
      gain: param(),
      frequency: param(),
      detune: param(),
      Q: param(),
      playbackRate: param(),
      connect: (to: unknown) => to,
      disconnect() {},
      start() {},
      stop() {},
      setPeriodicWave() {},
      type: '',
      buffer: null,
      loop: false,
    };
    return n;
  };
  const ctx: Record<string, unknown> = {
    sampleRate: 8000,
    currentTime: 0,
    destination: node(),
    createBuffer: (_ch: number, length: number) => ({ getChannelData: () => new Float32Array(length), duration: length / 8000 }),
    createPeriodicWave: () => ({}),
  };
  for (const kind of ['createGain', 'createOscillator', 'createBiquadFilter', 'createBufferSource', 'createConvolver']) {
    ctx[kind] = () => {
      made.push(kind);
      return node();
    };
  }
  return ctx as { destination: unknown };
}
