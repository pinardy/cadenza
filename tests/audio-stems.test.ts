import { unzipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { audioPlan, renderWithProgress } from '../src/audio/exportAudio';
import { CURVE_STEP, GainFit, applyGain } from '../src/audio/gainCurve';
import { MAX_ZIP, STEP_BACK_DB, audioBytes, practiceMix, sizeText, stemNames, stemSources } from '../src/audio/stemPlan';
import { encodeWav, wavHeader, wavSamples } from '../src/audio/wav';
import { crc32, storedZip } from '../src/io/storedZip';
import { CHORDS_CHANNEL } from '../src/model/chordplay';
import { MIN_DB, channelSettings, withChannel } from '../src/model/mix';
import { newScore } from '../src/model/score';
import type { Score } from '../src/model/types';

/** Every bar of every staff four quarter notes. */
function quarters(instruments: string[], bars = 2, tempo = 60): Score {
  const score = newScore({ title: 'Trio', instruments, bars, tempo });
  score.parts.forEach((p, pi) => p.measures.forEach((m, b) => (m.events = [0, 1, 2, 3].map((i) => ({ id: `${pi}-${b}-${i}`, base: 'q', dots: 0, pitches: [{ step: 'C', alter: 0, octave: 4 }] })))));
  return score;
}
const labels = (score: Score) => stemSources(score, audioPlan(score).notes).map((s) => s.label);

describe('what gets a stem', () => {
  it('is each instrument once, in score order, a piano being one', () => {
    expect(labels(quarters(['violin', 'violin', 'piano', 'cello']))).toEqual(['Violin', 'Violin 2', 'Piano', 'Cello']);
  });

  it('is only what the mix has: no muted, silent or empty parts', () => {
    const score = quarters(['flute', 'oboe', 'horn', 'cello']);
    score.parts[0].muted = true;
    score.parts[2].measures.forEach((m) => (m.events = [{ id: 'r', base: 'w', dots: 0, pitches: [], measureRest: true }]));
    expect(labels(withChannel(score, score.parts[3].id, { volume: MIN_DB }))).toEqual(['Oboe']);
  });

  it('is the chord accompaniment too, last, when it is on', () => {
    const score = quarters(['violin']);
    score.parts[0].measures[0].events[0].chordSymbol = 'C';
    expect(labels(score)).toEqual(['Violin']);
    score.chordPlay = { style: 'block' };
    expect(stemSources(score, audioPlan(score).notes)).toEqual([
      { key: score.parts[0].id, label: 'Violin' },
      { key: CHORDS_CHANNEL, label: 'Chords' },
    ]);
  });

  it('gives an instrument called Click another name than the click', () => {
    const score = quarters(['violin']);
    score.parts[0].name = 'Click';
    expect(labels(score)).toEqual(['Click 2']);
  });
});

describe('file names', () => {
  it('sort in score order and are safe', () => {
    expect(stemNames('Trio: no. 1', ['Violin', 'Clarinet in B♭', 'Click'], 'wav')).toEqual(['Trio no. 1 - 01 Violin.wav', 'Trio no. 1 - 02 Clarinet in Bb.wav', 'Trio no. 1 - 03 Click.wav']);
    const many = stemNames('T', Array.from({ length: 120 }, () => 'Violin'), 'mp3');
    expect([...many].sort()).toEqual(many);
    expect(new Set(many).size).toBe(120);
  });

  it('sizes', () => {
    expect(audioBytes(1, 60, 'wav', 0)).toBe(60 * 44100 * 4);
    expect(audioBytes(2, 60, 'mp3', 192)).toBe(2 * 60 * 24000);
    expect(sizeText(1_340_000_000)).toBe('1.3 GB');
    expect(sizeText(86_400_000)).toBe('86 MB');
    expect(MAX_ZIP).toBeLessThan(2 ** 32);
  });
});

describe('clicks and practice tracks', () => {
  it('a count-in moves everything on by one bar', () => {
    const score = quarters(['violin', 'cello']);
    const plain = audioPlan(score);
    const counted = audioPlan(score, { click: true, countIn: true });
    expect(plain.clicks).toEqual([]);
    expect(counted.notes).toEqual(plain.notes);
    expect(counted.start - plain.start).toBeCloseTo(4);
    expect(counted.seconds - plain.seconds).toBeCloseTo(4);
    // A bar before the music, then two bars with it.
    expect(counted.clicks.map((c) => Math.round(c.time))).toEqual([-4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6, 7]);
    expect(counted.clicks.filter((c) => c.accent).map((c) => Math.round(c.time))).toEqual([-4, 0, 4]);
  });

  it('minus one leaves out both staves of a piano, and nothing else', () => {
    const score = quarters(['violin', 'piano']);
    const plan = audioPlan(score);
    const { plan: without } = practiceMix(score, plan, { key: score.parts[1].id, how: 'without' });
    expect(without.notes.map((n) => n.channel)).toEqual(Array(8).fill(score.parts[0].id));
    expect(without.seconds).toBe(plan.seconds);
  });

  it('louder turns the others down, and leaves the score alone', () => {
    const score = withChannel(quarters(['violin', 'cello']), 'x', {});
    const before = JSON.stringify(score);
    const [violin, cello] = score.parts.map((p) => p.id);
    const louder = practiceMix(score, audioPlan(score), { key: violin, how: 'louder' }).score;
    expect(channelSettings(louder, violin).volume).toBe(0);
    expect(channelSettings(louder, cello).volume).toBe(-STEP_BACK_DB);
    expect(JSON.stringify(score)).toBe(before);
  });
});

describe('the compressor’s gain', () => {
  it('is found from the mix before and after, and holds through silence', () => {
    const frames = CURVE_STEP * 400;
    const latency = 264;
    const gain = (i: number) => 1.5 + 0.5 * Math.sin(i / 900);
    const silent = (i: number) => i > 6000 && i < 7000;
    const before = Float32Array.from({ length: frames }, (_, i) => (silent(i + latency) ? 0 : Math.abs(Math.sin(i * 0.05) * 0.5)));
    const after = Float32Array.from({ length: frames }, (_, i) => (i < latency ? 0 : before[i - latency] * gain(i)));
    const fit = new GainFit(frames, latency);
    // In runs that do not fall on the curve's points.
    for (let i = 0; i < frames; i += 1001) fit.add(before, after, i, Math.min(frames, i + 1001));
    const ones = new Float32Array(frames).fill(1);
    applyGain(ones, fit.solve(), 2, 0, frames);
    for (let i = latency + CURVE_STEP; i < frames; i++) if (!silent(i)) expect(Math.abs(ones[i] / 2 - gain(i))).toBeLessThan(0.002);
    for (let i = 6000; i < 7000; i++) expect(ones[i] / 2).toBeGreaterThan(0.9);
    for (let i = 6000; i < 7000; i++) expect(ones[i] / 2).toBeLessThan(2.1);
  });

  it('is steady for a silent mix', () => {
    const fit = new GainFit(1000, 10);
    fit.add(new Float32Array(1000), new Float32Array(1000), 0, 1000);
    expect([...fit.solve()].every((g) => Math.abs(g - 1) < 1e-3)).toBe(true);
  });
});

describe('files put together in pieces', () => {
  it('a WAV file in runs is the same as in one go', () => {
    const channels = [0, 1].map((c) => Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i * 0.1 + c)));
    const pieces = [wavHeader(1000, 2, 44100), wavSamples(channels, 0, 333), wavSamples(channels, 333, 1000)];
    expect(pieces.flatMap((p) => [...p])).toEqual([...encodeWav(channels, 44100)]);
  });

  it('CRC-32, whole and carried on', () => {
    const data = new TextEncoder().encode('123456789');
    expect(crc32(data)).toBe(0xcbf43926);
    expect(crc32(data.subarray(5), crc32(data.subarray(0, 5)))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array(0))).toBe(0);
  });

  it('a stored zip opens, with its names and contents', async () => {
    const files = { 'Trio - 01 Cör anglais.wav': new Uint8Array([1, 2, 3, 4, 5]), 'Trio - 02 Click.wav': new Uint8Array(0) };
    const zip = storedZip(Object.entries(files).map(([name, data]) => ({ name, data: new Blob([data]), crc: crc32(data) })));
    const bytes = await new Promise<Uint8Array>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.readAsArrayBuffer(zip);
    });
    const back = unzipSync(bytes);
    expect(Object.fromEntries(Object.entries(back).map(([n, d]) => [n, [...d]]))).toEqual(Object.fromEntries(Object.entries(files).map(([n, d]) => [n, [...d]])));
  });
});

describe('feeding a rendering', () => {
  it('hands sounds over ahead of time, bit by bit', async () => {
    const stops: { at: number; stop: () => void }[] = [];
    let resumed = () => {};
    const ctx = {
      length: 128 * 1000,
      sampleRate: 1000,
      suspend: (at: number) => new Promise<void>((stop) => stops.push({ at, stop })),
      resume: () => (resumed(), Promise.resolve()),
      async startRendering() {
        for (const { at, stop } of stops) {
          // Rendering up to this stop must not need anything it was not given.
          expect(until.at(-1)).toBeGreaterThanOrEqual(at);
          await new Promise<void>((res) => ((resumed = res), stop()));
        }
        expect(until.at(-1)).toBeGreaterThanOrEqual(128);
        return 'buffer';
      },
    } as unknown as OfflineAudioContext;
    const until: number[] = [];
    await renderWithProgress(ctx, {}, (t) => until.push(t));
    expect(until[0]).toBeLessThan(5);
    expect(until.length).toBeGreaterThan(100);
  });

  it('a sound that cannot be made fails the export instead of hanging it', async () => {
    const ctx = { length: 128 * 1000, sampleRate: 1000, suspend: () => Promise.resolve(), resume: () => Promise.resolve(), startRendering: () => new Promise(() => undefined) } as unknown as OfflineAudioContext;
    let calls = 0;
    const feed = () => {
      if (++calls > 1) throw new Error('no sound');
    };
    await expect(renderWithProgress(ctx, {}, feed)).rejects.toThrow('no sound');
  });

  it('hands everything over at once where rendering cannot stop', async () => {
    const until: number[] = [];
    const ctx = { length: 1000, sampleRate: 1000, startRendering: () => Promise.resolve('buffer') } as unknown as OfflineAudioContext;
    await renderWithProgress(ctx, {}, (t) => until.push(t));
    expect(until).toEqual([Infinity]);
  });
});
