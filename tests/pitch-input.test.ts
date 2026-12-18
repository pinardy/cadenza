import { describe, expect, it } from 'vitest';
import {
  NoteTracker,
  analyse,
  clampRefA,
  foldOctave,
  freqToMidi,
  midiName,
  midiToFreq,
  mpm,
  nearestNote,
  segment,
  type PitchFrame,
} from '../src/audio/pitchDetect';

const SR = 44100;

// --- Made-up sound ------------------------------------------------------------------------------

type Wave = 'sine' | 'saw' | 'voice';

/** A seeded random number generator, so noise is the same on every run. */
function rng(seed = 1): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Tone {
  midi: number | null;
  dur: number;
  amp?: number;
}

/**
 * A melody as samples. `voice` is a sung-like tone: harmonics shaped by two formants, 5.5 Hz
 * vibrato of ±40 cents and a little breath noise. Each note fades in and out over 10 ms.
 */
function render(tones: Tone[], wave: Wave = 'sine', refA = 440): Float32Array {
  const total = Math.round(tones.reduce((s, t) => s + t.dur, 0) * SR);
  const out = new Float32Array(total);
  const rand = rng(7);
  let at = 0;
  for (const t of tones) {
    const n = Math.round(t.dur * SR);
    if (t.midi !== null) {
      const f0 = midiToFreq(t.midi, refA);
      const amp = t.amp ?? 0.3;
      let phase = 0;
      const fade = Math.round(0.01 * SR);
      for (let i = 0; i < n; i++) {
        const time = i / SR;
        const f = wave === 'voice' ? f0 * Math.pow(2, (0.4 * Math.sin(2 * Math.PI * 5.5 * time)) / 12) : f0;
        phase += (2 * Math.PI * f) / SR;
        let v = 0;
        if (wave === 'sine') v = Math.sin(phase);
        else if (wave === 'saw') {
          for (let h = 1; h * f0 < SR / 2 && h <= 30; h++) v += Math.sin(h * phase) / h;
          v *= 0.6;
        } else {
          for (let h = 1; h * f0 < 5000; h++) {
            const hf = h * f0;
            const formant = Math.exp(-(((hf - 700) / 250) ** 2)) + 0.6 * Math.exp(-(((hf - 1200) / 300) ** 2)) + 0.25 / h;
            v += formant * Math.sin(h * phase);
          }
          v = v * 0.5 + (rand() - 0.5) * 0.02;
        }
        const env = Math.min(1, i / fade, (n - i) / fade);
        out[at + i] = amp * env * v;
      }
    }
    at += n;
  }
  return out;
}

function noise(dur: number, amp = 0.2): Float32Array {
  const r = rng(3);
  const out = new Float32Array(Math.round(dur * SR));
  for (let i = 0; i < out.length; i++) out[i] = (r() * 2 - 1) * amp;
  return out;
}

const notesOf = (samples: Float32Array) => segment(analyse(samples, SR));

// --- The detector -------------------------------------------------------------------------------

describe('McLeod pitch detection', () => {
  const window = (wave: Wave, midi: number) => render([{ midi, dur: 0.1 }], wave).subarray(1000, 1000 + 2048);

  it.each([
    ['sine', 45],
    ['sine', 57],
    ['sine', 69],
    ['sine', 84],
    ['saw', 40],
    ['saw', 60],
    ['saw', 76],
    ['voice', 48],
    ['voice', 64],
  ] as [Wave, number][])('finds a %s at MIDI %i to within 10 cents', (wave, midi) => {
    const p = mpm(window(wave, midi), SR);
    expect(p).not.toBeNull();
    // The vibrato moves a voice up to 40 cents either side.
    const allowed = wave === 'voice' ? 0.45 : 0.1;
    expect(Math.abs(freqToMidi(p!.freq) - midi)).toBeLessThan(allowed);
    expect(p!.clarity).toBeGreaterThan(0.8);
  });

  it('does not jump an octave down on a tone with a strong second harmonic', () => {
    const buf = new Float32Array(2048);
    const f = 220;
    for (let i = 0; i < buf.length; i++) buf[i] = 0.2 * Math.sin((2 * Math.PI * f * i) / SR) + 0.35 * Math.sin((2 * Math.PI * 2 * f * i) / SR);
    expect(Math.round(freqToMidi(mpm(buf, SR)!.freq))).toBe(57);
  });

  it('reads silence as nothing and noise as unclear', () => {
    expect(mpm(new Float32Array(2048), SR)).toBeNull();
    const frames = analyse(noise(0.5), SR);
    const clear = frames.filter((f) => f.freq !== null && f.clarity >= 0.8);
    expect(clear.length / frames.length).toBeLessThan(0.1);
  });

  it('is quick enough for live use: a 2048-sample window in well under a frame', () => {
    const win = window('voice', 50);
    const t0 = performance.now();
    for (let i = 0; i < 40; i++) mpm(win, SR);
    // 40 windows is about a second of microphone input at a 1024-sample hop.
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});

// --- Pitch names and tuning --------------------------------------------------------------------

describe('tuning', () => {
  it('converts between hertz and note numbers for any A', () => {
    expect(freqToMidi(440)).toBeCloseTo(69);
    expect(freqToMidi(415, 415)).toBeCloseTo(69);
    expect(freqToMidi(261.6256)).toBeCloseTo(60, 3);
    expect(midiToFreq(69, 442)).toBeCloseTo(442);
    expect(midiName(60)).toBe('C4');
    expect(midiName(70)).toBe('B♭4');
    expect(nearestNote(60.23)).toEqual({ note: 60, cents: 23 });
    expect(nearestNote(60.7)).toEqual({ note: 61, cents: -30 });
  });

  it('keeps the reference between 415 and 446', () => {
    expect(clampRefA(400)).toBe(415);
    expect(clampRefA(450)).toBe(446);
    expect(clampRefA(442.04)).toBe(442);
    expect(clampRefA(NaN)).toBe(440);
  });

  it('hears a Baroque A as A when tuned to 415, and as A flat at 440', () => {
    const samples = render([{ midi: 69, dur: 0.6 }], 'saw', 415);
    expect(segment(analyse(samples, SR), { refA: 415 }).map((n) => n.note)).toEqual([69]);
    expect(segment(analyse(samples, SR), { refA: 440 }).map((n) => n.note)).toEqual([68]);
  });

  it('folds octave slips back to the pitch around them', () => {
    expect(foldOctave(72.1, 60)).toBeCloseTo(60.1);
    expect(foldOctave(48, 60)).toBe(60);
    expect(foldOctave(79, 60)).toBe(60);
    expect(foldOctave(64, 60)).toBe(64);
  });
});

// --- Notes from sound ---------------------------------------------------------------------------

describe('note segmentation', () => {
  const scale = [60, 62, 64, 65, 67];

  it.each(['sine', 'saw', 'voice'] as Wave[])('writes a detached %s scale as its notes, with their times', (wave) => {
    const tones: Tone[] = [{ midi: null, dur: 0.2 }];
    for (const m of scale) tones.push({ midi: m, dur: 0.4 }, { midi: null, dur: 0.1 });
    const notes = notesOf(render(tones, wave));
    expect(notes.map((n) => n.note)).toEqual(scale);
    notes.forEach((n, i) => {
      const start = 0.2 + i * 0.5;
      expect(Math.abs(n.start - start)).toBeLessThan(0.06);
      expect(Math.abs(n.end - (start + 0.4))).toBeLessThan(0.08);
    });
  });

  it('splits a legato line where the pitch changes', () => {
    const notes = notesOf(render([{ midi: null, dur: 0.1 }, ...scale.map((m) => ({ midi: m, dur: 0.3 }))], 'saw'));
    expect(notes.map((n) => n.note)).toEqual(scale);
    for (let i = 1; i < notes.length; i++) expect(Math.abs(notes[i].start - (0.1 + i * 0.3))).toBeLessThan(0.06);
  });

  it('keeps a note with vibrato as one note', () => {
    const notes = notesOf(render([{ midi: null, dur: 0.1 }, { midi: 67, dur: 1.5 }, { midi: null, dur: 0.1 }], 'voice'));
    expect(notes.map((n) => n.note)).toEqual([67]);
  });

  it('hears a repeated note as two when it is played again', () => {
    // Re-articulated without a gap: a quiet dip, then the note again at full level.
    const notes = notesOf(
      render(
        [
          { midi: null, dur: 0.1 },
          { midi: 64, dur: 0.4 },
          { midi: 64, dur: 0.04, amp: 0.02 },
          { midi: 64, dur: 0.4 },
        ],
        'saw',
      ),
    );
    expect(notes.map((n) => n.note)).toEqual([64, 64]);
  });

  it('lets go of blips shorter than the shortest note', () => {
    const notes = notesOf(render([{ midi: null, dur: 0.1 }, { midi: 72, dur: 0.03 }, { midi: null, dur: 0.2 }, { midi: 60, dur: 0.3 }], 'sine'));
    expect(notes.map((n) => n.note)).toEqual([60]);
  });

  it('writes nothing for silence or noise', () => {
    expect(notesOf(new Float32Array(SR))).toEqual([]);
    expect(notesOf(noise(1))).toEqual([]);
  });

  it('ignores a quiet hum under the gate', () => {
    expect(notesOf(render([{ midi: 60, dur: 0.6, amp: 0.004 }], 'sine'))).toEqual([]);
  });

  it('smooths away single frames an octave out', () => {
    const frames: PitchFrame[] = [];
    for (let i = 0; i < 40; i++) {
      const slip = i % 7 === 3;
      frames.push({ time: i * 0.012, freq: midiToFreq(slip ? 69 : 57), clarity: 0.95, rms: 0.1 });
    }
    frames.push({ time: 0.5, freq: null, clarity: 0, rms: 0 }, { time: 0.6, freq: null, clarity: 0, rms: 0 });
    expect(segment(frames).map((n) => n.note)).toEqual([57]);
  });

  it('reports the pitch heard as a reading for the tuner, and the note held', () => {
    const t = new NoteTracker();
    for (let i = 0; i < 10; i++) t.push({ time: i * 0.012, freq: midiToFreq(69.2), clarity: 0.95, rms: 0.1 });
    expect(t.reading()).toBeCloseTo(69.2);
    expect(t.holding()).toBe(69);
    t.push({ time: 0.2, freq: null, clarity: 0, rms: 0 });
    expect(t.reading()).toBeNull();
  });

  it('confirms a note-on as soon as the note has held for the shortest note', () => {
    const t = new NoteTracker({ minNote: 0.06 });
    const on: number[] = [];
    for (let i = 0; i < 20; i++) {
      const ev = t.push({ time: i * 0.01, freq: 330, clarity: 0.95, rms: 0.1 });
      if (ev.some((e) => e.on)) on.push(i);
    }
    expect(on).toEqual([6]);
  });
});

// --- Into the score ----------------------------------------------------------------------------

describe('writing what is heard', () => {
  it('turns a sung take into quantised bars through the live recorder', async () => {
    const { recordTake } = await import('../src/io/recording');
    const { newScore } = await import('../src/model/score');
    const { heardToTakeEvents } = await import('../src/audio/pitchDetect');
    const score = newScore({ instruments: ['violin'], bars: 2, tempo: 120 });
    // At 120 a quarter is half a second: C D E F quarters (a little detached), then G a half note.
    // The first downbeat comes after a bar of count-in, two seconds in.
    const lead = 2;
    const tones: Tone[] = [{ midi: null, dur: lead }];
    for (const m of [60, 62, 64, 65]) tones.push({ midi: m, dur: 0.44 }, { midi: null, dur: 0.06 });
    tones.push({ midi: 67, dur: 0.9 }, { midi: null, dur: 0.3 });
    const heard = notesOf(render(tones, 'voice'));
    const events = heardToTakeEvents(heard, lead);
    const res = recordTake(score, events, { partId: score.parts[0].id, fromBar: 0, quantise: { grid: 16, triplets: false }, until: 4 });
    const bar = (i: number) => res.score.parts[0].measures[i].events.map((e) => `${e.pitches.map((p) => `${p.step}${p.alter ? (p.alter > 0 ? '#' : 'b') : ''}${p.octave}`).join('') || 'r'}:${e.base}${e.dots ? '.' : ''}`);
    expect(bar(0)).toEqual(['C4:q', 'D4:q', 'E4:q', 'F4:q']);
    expect(bar(1)[0]).toBe('G4:h');
  });

  it('writes a heard note at the cursor at sounding pitch, shown at written pitch on a transposing part', async () => {
    const { store } = await import('../src/state/store');
    const commands = await import('../src/state/commands');
    const { firstSelection, locate, newScore } = await import('../src/model/score');
    const s = newScore({ instruments: ['clarinet'], bars: 1 });
    store.set({ score: s, selection: firstSelection(s), concertPitch: false, value: { base: 'q', dots: 0 } });
    // Concert C5 heard: a B♭ clarinet plays written D5; the score keeps sounding C5.
    expect(commands.enterHeardPitch(72)).toBe(true);
    expect(commands.enterHeardPitch(74)).toBe(true);
    const events = store.get().score.parts[0].measures[0].events;
    expect(events[0].pitches).toEqual([{ step: 'C', alter: 0, octave: 5 }]);
    expect(events[1].pitches).toEqual([{ step: 'D', alter: 0, octave: 5 }]);
    expect(events[0].base).toBe('q');
    // The cursor moved on to the third beat.
    expect(locate(store.get().score, store.get().selection)?.event).toBe(events[2]);
    store.set({ selection: null });
    expect(commands.enterHeardPitch(60)).toBe(false);
  });
});
