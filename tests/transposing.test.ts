import { describe, expect, it } from 'vitest';
import { toMusicXml } from '../src/io/musicxmlExport';
import { fromMusicXml } from '../src/io/musicxmlImport';
import { toMidi } from '../src/io/midi';
import { buildTimeline } from '../src/audio/player';
import { enterNote, setAccidental, transpose } from '../src/model/edit';
import { guessInstrument, INSTRUMENTS } from '../src/model/instruments';
import { diatonic, midi } from '../src/model/pitch';
import { firstSelection, locate, newScore, validate } from '../src/model/score';
import type { Pitch, Score, Selection, Step } from '../src/model/types';
import {
  displayKeyAt,
  displayScore,
  displayShift,
  editShown,
  intervalName,
  soundsHint,
  toConcert,
  toWritten,
  transpositionOf,
  writtenKey,
} from '../src/model/written';

const P = (step: Step, alter: number, octave: number): Pitch => ({ step, alter, octave });
const t = (id: string) => transpositionOf(id);

function scoreWith(instruments: string[], key = 0): Score {
  const s = newScore({ instruments, bars: 2 });
  s.bars[0].key = key;
  return s;
}

function firstNotes(score: Score, partIdx: number): Pitch[][] {
  return score.parts[partIdx].measures.flatMap((m) => m.events.filter((e) => e.pitches.length).map((e) => e.pitches));
}

describe('written and sounding pitch', () => {
  it('spells written pitch for each instrument', () => {
    // Concert E♭ for a B♭ clarinet is written F.
    expect(toWritten(P('E', -1, 4), t('clarinet'), 0)).toEqual(P('F', 0, 4));
    // Concert F♯ for a horn in F is written C♯ a fifth up.
    expect(toWritten(P('F', 1, 4), t('horn'), 0)).toEqual(P('C', 1, 5));
    // Concert C for an alto sax is written A, a major sixth up.
    expect(toWritten(P('C', 0, 4), t('alto-sax'), 0)).toEqual(P('A', 0, 4));
    // Bass clarinet and tenor sax: a major ninth.
    expect(toWritten(P('B', -1, 2), t('bass-clarinet'), 0)).toEqual(P('C', 0, 4));
    expect(toWritten(P('D', 0, 3), t('baritone-sax'), 0)).toEqual(P('B', 0, 4));
    // Octave instruments.
    expect(toWritten(P('E', 0, 2), t('guitar'), 0)).toEqual(P('E', 0, 3));
    expect(toWritten(P('D', 0, 6), t('piccolo'), 0)).toEqual(P('D', 0, 5));
    expect(toWritten(P('C', 0, 7), t('glockenspiel'), 0)).toEqual(P('C', 0, 5));
    // Concert pitch parts are unchanged.
    expect(toWritten(P('C', 1, 4), t('violin'), 0)).toEqual(P('C', 1, 4));
  });

  it('turns written pitch back into exactly the sounding pitch', () => {
    const pitches = [P('C', 0, 4), P('E', -1, 4), P('F', 1, 3), P('B', 0, 5), P('G', 1, 4), P('A', -1, 2)];
    for (const inst of INSTRUMENTS) {
      for (const key of [-6, -3, 0, 2, 5, 7]) {
        for (const p of pitches) {
          const w = toWritten(p, t(inst.id), key);
          const back = toConcert(w, t(inst.id), key);
          expect(midi(back)).toBe(midi(p));
          expect(back).toEqual(p);
        }
      }
    }
  });

  it('transposes key signatures, keeping within seven sharps or flats', () => {
    // Concert E♭ major for alto sax: written C major.
    expect(writtenKey(-3, t('alto-sax')).key).toBe(0);
    // Concert A major for B♭ clarinet: written B major.
    expect(writtenKey(3, t('clarinet')).key).toBe(5);
    // Concert C major: D major for B♭ instruments, G major for horn, A major for E♭ saxes.
    expect(writtenKey(0, t('trumpet-bb')).key).toBe(2);
    expect(writtenKey(0, t('horn')).key).toBe(1);
    expect(writtenKey(0, t('baritone-sax')).key).toBe(3);
    // Concert E major (4 sharps) for B♭ clarinet would be F♯ (6); C♯ major would be D♯: E♭ instead.
    expect(writtenKey(4, t('clarinet')).key).toBe(6);
    const sharp = writtenKey(7, t('clarinet'));
    expect(sharp.key).toBe(-3);
    // Notes follow the respelled key: concert C♯ is written E♭, not D♯.
    expect(toWritten(P('C', 1, 4), t('clarinet'), 7)).toEqual(P('E', -1, 4));
    // Octave instruments keep the key.
    expect(writtenKey(-2, t('guitar')).key).toBe(-2);
    for (const inst of INSTRUMENTS) for (let k = -7; k <= 7; k++) expect(Math.abs(writtenKey(k, t(inst.id)).key)).toBeLessThanOrEqual(7);
  });

  it('shows written pitch, or sounding pitch with concert pitch on', () => {
    const s = scoreWith(['clarinet', 'violin', 'guitar']);
    const notes = [P('C', 0, 4)];
    let r = enterNote(s, firstSelection(s, 0) as Selection, notes, { base: 'q', dots: 0 })!;
    r = enterNote(r.score, firstSelection(r.score, 1) as Selection, notes, { base: 'q', dots: 0 })!;
    r = enterNote(r.score, firstSelection(r.score, 2) as Selection, notes, { base: 'q', dots: 0 })!;
    const transposed = displayScore(r.score, false);
    expect(firstNotes(transposed, 0)).toEqual([[P('D', 0, 4)]]);
    expect(firstNotes(transposed, 1)).toEqual([[P('C', 0, 4)]]);
    expect(firstNotes(transposed, 2)).toEqual([[P('C', 0, 5)]]);
    expect(displayKeyAt(r.score, r.score.parts[0], 0, false)).toBe(2);
    const concert = displayScore(r.score, true);
    expect(firstNotes(concert, 0)).toEqual([[P('C', 0, 4)]]);
    // A guitar keeps its octave at concert pitch, as in Sibelius.
    expect(firstNotes(concert, 2)).toEqual([[P('C', 0, 5)]]);
    expect(displayKeyAt(r.score, r.score.parts[0], 0, true)).toBe(0);
    expect(displayShift('guitar', true)).not.toBeNull();
    expect(displayShift('clarinet', true)).toBeNull();
    // The stored score is untouched, and ids match so selections carry over.
    expect(firstNotes(r.score, 0)).toEqual([[P('C', 0, 4)]]);
    expect(transposed.parts[0].measures[0].events[0].id).toBe(r.score.parts[0].measures[0].events[0].id);
  });

  it('writes chord symbols at written pitch', () => {
    const s = scoreWith(['alto-sax']);
    s.parts[0].measures[0].events[0].chordSymbol = 'Eb7';
    expect(displayScore(s, false).parts[0].measures[0].events[0].chordSymbol).toBe('C7');
  });

  it('names how each instrument sounds', () => {
    expect(soundsHint('clarinet')).toBe('sounds a major 2nd lower');
    expect(soundsHint('clarinet-a')).toBe('sounds a minor 3rd lower');
    expect(soundsHint('horn')).toBe('sounds a perfect 5th lower');
    expect(soundsHint('alto-sax')).toBe('sounds a major 6th lower');
    expect(soundsHint('tenor-sax')).toBe('sounds a major 9th lower');
    expect(soundsHint('baritone-sax')).toBe('sounds an octave and a major 6th lower');
    expect(soundsHint('guitar')).toBe('sounds an octave lower');
    expect(soundsHint('piccolo')).toBe('sounds an octave higher');
    expect(soundsHint('glockenspiel')).toBe('sounds two octaves higher');
    expect(soundsHint('violin')).toBeNull();
    expect(intervalName(-3, -6)).toBe('an augmented 4th');
  });
});

describe('editing a transposing part as written', () => {
  it('stores sounding pitch for a note entered at written pitch', () => {
    const s = scoreWith(['clarinet'], -3);
    const sel = firstSelection(s) as Selection;
    // The clarinet reads F major; written F sounds E♭.
    const r = editShown(s, sel.partId, false, (shown) => {
      expect(shown.bars[0].key).toBe(-1);
      return enterNote(shown, sel, [P('F', 0, 4)], { base: 'q', dots: 0 });
    })!;
    expect(r.score.bars[0].key).toBe(-3);
    expect(firstNotes(r.score, 0)).toEqual([[P('E', -1, 4)]]);
    expect(validate(r.score)).toEqual([]);
  });

  it('applies accidentals and steps to the written note', () => {
    const s = scoreWith(['horn']);
    const r0 = enterNote(s, firstSelection(s) as Selection, [P('F', 0, 4)], { base: 'q', dots: 0 })!;
    const noteSel: Selection = { partId: s.parts[0].id, eventId: r0.score.parts[0].measures[0].events[0].id };
    // Written C (concert F) made sharp is written C♯: concert F♯.
    const sharp = editShown(r0.score, noteSel.partId, false, (shown) => setAccidental(shown, noteSel, 1))!;
    expect(locate(sharp.score, noteSel)?.event.pitches).toEqual([P('F', 1, 4)]);
    // A step up from written C♯ in G major is written D: concert G.
    const up = editShown(sharp.score, noteSel.partId, false, (shown) => transpose(shown, noteSel, 1))!;
    expect(locate(up.score, noteSel)?.event.pitches).toEqual([P('G', 0, 4)]);
    // At concert pitch the same keys work on the sounding note.
    const concertSharp = editShown(r0.score, noteSel.partId, true, (shown) => setAccidental(shown, noteSel, 1))!;
    expect(locate(concertSharp.score, noteSel)?.event.pitches).toEqual([P('F', 1, 4)]);
  });

  it('enters written pitch through the editor commands', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const s = scoreWith(['clarinet']);
    store.set({ score: s, selection: firstSelection(s), concertPitch: false, value: { base: 'q', dots: 0 } });
    // The letter D on a B♭ clarinet (written D major) sounds C. The octave is the one nearest the
    // middle line as shown (written B4), so written D5.
    commands.enterLetter('D');
    expect(firstNotes(store.get().score, 0)).toEqual([[P('C', 0, 5)]]);
    // F is F♯ in written D major: sounds E.
    commands.enterLetter('F');
    expect(firstNotes(store.get().score, 0)[1]).toEqual([P('E', 0, 5)]);
    // A piano key (written G4, MIDI 67) sounds F.
    commands.enterMidi(67);
    expect(firstNotes(store.get().score, 0)[2]).toEqual([P('F', 0, 4)]);
    // At concert pitch, letters are sounding notes.
    commands.toggleConcertPitch();
    expect(store.get().concertPitch).toBe(true);
    commands.enterLetter('D');
    expect(firstNotes(store.get().score, 0)[3]).toEqual([P('D', 0, 4)]);
    commands.toggleConcertPitch();
  });

  it('places Write-mode taps and arrow steps at written pitch', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const s = scoreWith(['alto-sax']);
    const first = firstSelection(s) as Selection;
    store.set({ score: s, selection: first, concertPitch: false, pencil: true, value: { base: 'q', dots: 0 } });
    // A tap on the top line of the treble staff (written F5; F♯ in the written A major) sounds A4.
    const topLine = diatonic(P('F', 0, 5));
    commands.tapScore({ partId: first.partId, measureIdx: 0, eventId: first.eventId, diatonic: topLine, across: 0 });
    const note = store.get().score.parts[0].measures[0].events[0];
    expect(note.pitches).toEqual([P('A', 0, 4)]);
    // Up a step from written F♯5 is written G♯5 (in A major): sounds B4.
    commands.select({ partId: first.partId, eventId: note.id });
    commands.nudge(1);
    expect(store.get().score.parts[0].measures[0].events[0].pitches).toEqual([P('B', 0, 4)]);
    store.set({ pencil: false });
  });
});

describe('transposing instruments in files', () => {
  function bandScore(): Score {
    const s = newScore({ instruments: ['clarinet', 'alto-sax', 'violin'], bars: 2 });
    s.bars[0].key = -3; // E♭ major
    const value = { base: 'h' as const, dots: 0 as const };
    const notes: Pitch[][] = [
      [P('E', -1, 4), P('G', 0, 4)],
      [P('B', -1, 4), P('A', -1, 4)],
      [P('E', -1, 5), P('F', 1, 4)],
    ];
    let score = s;
    notes.forEach((pair, pi) => {
      let sel = firstSelection(score, pi) as Selection;
      for (const p of pair) {
        const r = enterNote(score, sel, [p], value)!;
        score = r.score;
        sel = r.selection as Selection;
      }
    });
    return score;
  }

  it('exports written pitch, written keys and <transpose>, and imports back to sounding pitch', () => {
    const score = bandScore();
    expect(validate(score)).toEqual([]);
    const xml = toMusicXml(score);
    const parts = xml.split('<part id=').slice(1);
    // Clarinet: F major, written F for concert E♭; alto sax: C major, written G for concert B♭.
    expect(parts[0]).toContain('<fifths>-1</fifths>');
    expect(parts[0]).toContain('<transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose>');
    expect(parts[0]).toContain('<step>F</step><octave>4</octave>');
    expect(parts[1]).toContain('<fifths>0</fifths>');
    expect(parts[1]).toContain('<transpose><diatonic>-5</diatonic><chromatic>-9</chromatic></transpose>');
    expect(parts[1]).toContain('<step>G</step><octave>5</octave>');
    expect(parts[2]).toContain('<fifths>-3</fifths>');
    expect(parts[2]).not.toContain('<transpose>');

    const back = fromMusicXml(xml).score;
    expect(validate(back)).toEqual([]);
    expect(back.bars[0].key).toBe(-3);
    expect(back.parts.map((p) => p.instrument)).toEqual(['clarinet', 'alto-sax', 'violin']);
    for (let i = 0; i < 3; i++) expect(firstNotes(back, i)).toEqual(firstNotes(score, i));
  });

  it('writes octave changes for guitar and baritone sax', () => {
    const s = newScore({ instruments: ['guitar', 'baritone-sax'], bars: 1 });
    const xml = toMusicXml(s);
    expect(xml).toContain('<transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>');
    expect(xml).toContain('<transpose><diatonic>-5</diatonic><chromatic>-9</chromatic><octave-change>-1</octave-change></transpose>');
    const back = fromMusicXml(xml).score;
    expect(back.parts.map((p) => p.instrument)).toEqual(['guitar', 'baritone-sax']);
  });

  it('reads a file whose first part is transposing and gives the concert key', () => {
    const xml = `<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Trumpet in Bb</part-name></score-part></part-list>
      <part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>2</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>
      <clef><sign>G</sign><line>2</line></clef><transpose><diatonic>-1</diatonic><chromatic>-2</chromatic></transpose></attributes>
      <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`;
    const { score } = fromMusicXml(xml);
    expect(score.bars[0].key).toBe(0);
    expect(score.parts[0].instrument).toBe('trumpet-bb');
    expect(firstNotes(score, 0)).toEqual([[P('E', 0, 4)]]);
  });

  it('keeps sounding pitch for MIDI and playback', () => {
    const score = bandScore();
    const timeline = buildTimeline(score);
    const sounding = timeline.notes.map((n) => n.midi).sort((a, b) => a - b);
    expect(sounding).toContain(midi(P('E', -1, 4)));
    expect(sounding).not.toContain(midi(P('F', 0, 4)));
    const bytes = toMidi(score);
    expect(bytes.length).toBeGreaterThan(0);
  });

  it('guesses instruments from part names and transpositions', () => {
    expect(guessInstrument('Clarinet in A', 'treble').id).toBe('clarinet-a');
    expect(guessInstrument('Clarinet', 'treble', { steps: -2, semitones: -3 }).id).toBe('clarinet-a');
    expect(guessInstrument('Trumpet', 'treble', { steps: -1, semitones: -2 }).id).toBe('trumpet-bb');
    expect(guessInstrument('Trumpet', 'treble').id).toBe('trumpet');
    expect(guessInstrument('Alto Sax', 'treble').id).toBe('alto-sax');
    expect(guessInstrument('Alto', 'treble').id).toBe('alto-voice');
    expect(guessInstrument('English Horn', 'treble').id).toBe('cor-anglais');
    expect(guessInstrument('Horn in F', 'treble').id).toBe('horn');
    expect(guessInstrument('Violoncello', 'bass').id).toBe('cello');
    expect(guessInstrument('Part 1', 'treble', { steps: -5, semitones: -9 }).id).toBe('alto-sax');
  });
});
