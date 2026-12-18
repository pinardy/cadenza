import { describe, expect, it } from 'vitest';
import { buildTimeline } from '../src/audio/player';
import {
  SampleBank,
  analyse,
  bakeLoop,
  nearestSample,
  packFor,
  packsForInstruments,
  parseManifest,
  type BankIO,
  type SoundManifest,
} from '../src/audio/samples';
import { liveSampler, manifest as builtManifest, packsForScore, waitForScore } from '../src/audio/sounds';
import { newScore } from '../src/model/score';
import type { NoteEvent, Pitch } from '../src/model/types';
import { PACKS, noteName, parseNoteName } from '../scripts/sounds.mjs';

const MANIFEST: SoundManifest = {
  version: 1,
  base: 'sounds/',
  packs: [
    {
      id: 'violin',
      label: 'Violin',
      kind: 'sustained',
      samples: [
        { midi: 55, file: 'violin/55.mp3', bytes: 100 },
        { midi: 58, file: 'violin/58.mp3', bytes: 100 },
        { midi: 61, file: 'violin/61.mp3', bytes: 100 },
      ],
    },
    { id: 'pizzicato', label: 'Pizzicato strings', kind: 'struck', samples: [{ midi: 60, file: 'pizzicato/60.mp3', bytes: 50 }] },
  ],
};

/** A decoded buffer stand-in: two seconds of a ramp, at 1 kHz. */
function fakeBuffer(seconds = 2, rate = 1000): AudioBuffer {
  const data = new Float32Array(seconds * rate).map((_, i) => (i < 10 ? 0 : 0.5 * Math.sin(i / 3)));
  return { numberOfChannels: 1, sampleRate: rate, length: data.length, duration: seconds, getChannelData: () => data } as unknown as AudioBuffer;
}

interface Deferred {
  resolve: () => void;
  reject: (e: Error) => void;
}

/** Fetches that wait to be released by the test, counting requests. */
function fakeIO(opts: { fail?: (url: string) => boolean; manual?: boolean } = {}) {
  const requests: string[] = [];
  const waiting: Deferred[] = [];
  let decodes = 0;
  const io: BankIO = {
    url: (p) => `https://app.test/${p}`,
    fetch: (url) => {
      requests.push(url);
      if (opts.fail?.(url)) return Promise.reject(new Error('offline'));
      if (!opts.manual) return Promise.resolve(new ArrayBuffer(8));
      return new Promise((resolve, reject) => waiting.push({ resolve: () => resolve(new ArrayBuffer(8)), reject }));
    },
    decode: async () => {
      decodes++;
      return fakeBuffer();
    },
  };
  return { io, requests, waiting, decodes: () => decodes };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('sample selection', () => {
  const samples = [{ midi: 55 }, { midi: 58 }, { midi: 61 }];

  it('picks the nearest recording and the rate that tunes it', () => {
    expect(nearestSample(samples, 55)).toEqual({ sample: { midi: 55 }, rate: 1 });
    const up = nearestSample(samples, 59);
    expect(up?.sample.midi).toBe(58);
    expect(up?.rate).toBeCloseTo(2 ** (1 / 12), 10);
    const down = nearestSample(samples, 60);
    expect(down?.sample.midi).toBe(61);
    expect(down?.rate).toBeCloseTo(2 ** (-1 / 12), 10);
    // A tie goes to the lower recording (sped up rather than slowed down).
    expect(nearestSample([{ midi: 60 }, { midi: 62 }], 61)?.sample.midi).toBe(60);
  });

  it('stretches the end recordings beyond the range', () => {
    expect(nearestSample(samples, 43)?.rate).toBeCloseTo(0.5, 10);
    expect(nearestSample(samples, 73)?.rate).toBeCloseTo(2, 10);
    expect(nearestSample([], 60)).toBeNull();
  });

  it('maps instruments to packs, with pizzicato for bowed strings', () => {
    expect(packFor('violin')).toBe('violin');
    expect(packFor('violin', true)).toBe('pizzicato');
    expect(packFor('double-bass')).toBe('contrabass');
    expect(packFor('clarinet-a')).toBe('clarinet');
    expect(packFor('soprano')).toBe('choir');
    expect(packFor('flute', true)).toBe('flute');
    expect(packFor('glockenspiel')).toBeNull();
    expect(packFor(undefined)).toBeNull();
    // A violin score needs only the violin and pizzicato packs.
    expect(packsForInstruments(['violin'])).toEqual(['violin', 'pizzicato']);
    expect(packsForInstruments(['violin', 'viola', 'piano', 'glockenspiel'])).toEqual(['violin', 'pizzicato', 'viola', 'piano']);
  });

  it('tags timeline notes with their instrument', () => {
    const score = newScore({ bars: 1, instruments: ['flute', 'cello'] });
    const C4: Pitch = { step: 'C', alter: 0, octave: 4 };
    const q = (id: string): NoteEvent => ({ id, base: 'q', dots: 0, pitches: [C4] });
    score.parts[0].measures[0].events = [q('a'), q('b'), q('c'), q('d')];
    score.parts[1].measures[0].events = [q('e'), q('f'), q('g'), q('h')];
    const notes = buildTimeline(score).notes;
    expect(notes.filter((n) => n.instrument === 'flute')).toHaveLength(4);
    expect(notes.filter((n) => n.instrument === 'cello')).toHaveLength(4);
  });
});

describe('manifest', () => {
  it('reads a manifest, sorting samples and dropping bad entries', () => {
    const m = parseManifest({
      version: 1,
      base: 'snd',
      packs: [
        { id: 'flute', label: 'Flute', kind: 'sustained', samples: [{ midi: 72, file: 'flute/72.mp3', bytes: 10 }, { midi: 60, file: 'flute/60.mp3' }, { file: 'x.mp3' }, { midi: 300, file: 'y.mp3' }] },
        { id: 'empty', samples: [] },
        { label: 'no id', samples: [{ midi: 60, file: 'a.mp3' }] },
        'junk',
        { id: 'harp', kind: 'struck', samples: [{ midi: 60.2, file: 'harp/60.mp3', bytes: -5 }] },
      ],
    });
    expect(m.base).toBe('snd/');
    expect(m.packs.map((p) => p.id)).toEqual(['flute', 'harp']);
    expect(m.packs[0].samples.map((s) => s.midi)).toEqual([60, 72]);
    expect(m.packs[0].samples[0].bytes).toBe(0);
    expect(m.packs[1]).toMatchObject({ label: 'harp', kind: 'struck', samples: [{ midi: 60, bytes: 0 }] });
  });

  it('falls back to an empty set for anything else', () => {
    expect(parseManifest(null).packs).toEqual([]);
    expect(parseManifest({ version: 2, packs: [] }).packs).toEqual([]);
    expect(parseManifest({ version: 1 }).packs).toEqual([]);
  });

  it('names notes the way the sample folders do', () => {
    expect(noteName(60)).toBe('C4');
    expect(noteName(61)).toBe('Db4');
    expect(noteName(21)).toBe('A0');
    expect(parseNoteName('C4')).toBe(60);
    expect(parseNoteName('Db4')).toBe(61);
    expect(parseNoteName('C#4')).toBe(61);
    expect(parseNoteName('Bb0')).toBe(22);
    expect(parseNoteName('64')).toBe(64);
    expect(parseNoteName('names')).toBeNull();
  });

  it('builds the shipped manifest from the installed packages', () => {
    // Every configured pack made it into the build, with a sample at least every few semitones.
    expect(builtManifest.packs.map((p) => p.id).sort()).toEqual(PACKS.map((p) => p.id).sort());
    for (const pack of builtManifest.packs) {
      expect(pack.samples.length).toBeGreaterThan(5);
      const gaps = pack.samples.slice(1).map((s, i) => s.midi - pack.samples[i].midi);
      expect(Math.max(...gaps)).toBeLessThanOrEqual(5);
    }
    const total = builtManifest.packs.flatMap((p) => p.samples).reduce((sum, s) => sum + s.bytes, 0);
    expect(total).toBeLessThan(15e6);
  });
});

describe('recordings', () => {
  it('finds the peak and the silence before the sound', () => {
    const data = new Float32Array(1000);
    data.fill(0.4, 20);
    data[500] = -0.8;
    const { peak, offset } = analyse([data], 1000);
    expect(peak).toBeCloseTo(0.8, 6);
    expect(offset).toBeCloseTo(0.02, 6);
  });

  it('crossfades the loop so the end runs smoothly into the start', () => {
    const rate = 1000;
    const data = new Float32Array(3 * rate).map((_, i) => Math.sin(i / 7) * (1 + i / 3000));
    const loop = bakeLoop([data], rate);
    expect(loop).not.toBeNull();
    const s = Math.round((loop as { start: number }).start * rate);
    const e = Math.round((loop as { end: number }).end * rate);
    // The sample before the loop end now matches the one before the loop start.
    expect(data[e - 1]).toBeCloseTo(data[s - 1], 5);
    expect(e - s).toBeGreaterThan(rate);
    expect(bakeLoop([new Float32Array(500)], rate)).toBeNull();
  });
});

describe('pack loading', () => {
  it('goes idle → downloading → ready, fetching each file once', async () => {
    const f = fakeIO({ manual: true });
    const bank = new SampleBank(MANIFEST, f.io);
    const seen: string[] = [];
    bank.subscribe(() => {
      const st = bank.statusOf('violin').state;
      if (seen[seen.length - 1] !== st) seen.push(st);
    });
    expect(bank.statusOf('violin')).toMatchObject({ state: 'idle', loaded: 0, total: 300, cached: false });
    const a = bank.load('violin');
    const b = bank.load('violin');
    expect(bank.statusOf('violin').state).toBe('downloading');
    expect(bank.voice('violin', 60)).toBeNull();
    await flush();
    expect(f.requests).toEqual(['https://app.test/sounds/violin/55.mp3', 'https://app.test/sounds/violin/58.mp3', 'https://app.test/sounds/violin/61.mp3']);
    f.waiting[0].resolve();
    await flush();
    expect(bank.statusOf('violin').loaded).toBe(100);
    for (const w of f.waiting.slice(1)) w.resolve();
    expect(await a).toBe(true);
    expect(await b).toBe(true);
    expect(seen).toEqual(['downloading', 'ready']);
    expect(bank.statusOf('violin')).toMatchObject({ state: 'ready', loaded: 300, cached: true });
    expect(f.decodes()).toBe(3);
    // Loading again is free.
    expect(await bank.load('violin')).toBe(true);
    expect(f.requests).toHaveLength(3);
    const v = bank.voice('violin', 60);
    expect(v?.recording.midi).toBe(61);
    expect(v?.rate).toBeCloseTo(2 ** (-1 / 12), 10);
    expect(v?.kind).toBe('sustained');
    expect(v?.recording.loop).toBeDefined();
    expect(v?.recording.gain).toBeCloseTo(0.9 / 0.5, 1);
  });

  it('marks a failed pack and keeps the synth playing, then retries', async () => {
    let offline = true;
    const f = fakeIO({ fail: () => offline });
    const bank = new SampleBank(MANIFEST, f.io);
    const sampler = liveSampler(bank, () => 'sampled');
    const note = { time: 0, dur: 1, midi: 60, timbre: 'strings' as const, gain: 1, instrument: 'violin' };
    // Not ready: the synth plays, and the pack starts loading.
    expect(sampler.voice(note)).toBeNull();
    await flush();
    await flush();
    expect(bank.statusOf('violin').state).toBe('failed');
    expect(bank.statusOf('violin').error).toBe('offline');
    expect(sampler.voice(note)).toBeNull();
    offline = false;
    expect(await bank.load('violin')).toBe(true);
    expect(sampler.voice(note)?.recording.midi).toBe(61);
    // Pizzicato notes ask for the pizzicato pack; the built-in synth mode never uses samples.
    expect(sampler.voice({ ...note, pizz: true })).toBeNull();
    expect(liveSampler(bank, () => 'synth').voice(note)).toBeNull();
    expect(sampler.voice({ ...note, instrument: 'glockenspiel' })).toBeNull();
  });

  it('downloads everything for offline use without decoding it', async () => {
    const f = fakeIO();
    const bank = new SampleBank(MANIFEST, f.io);
    const progress: number[] = [];
    const ok = await bank.downloadAll(['violin', 'pizzicato', 'nope'], (loaded, total) => {
      expect(total).toBe(350);
      progress.push(loaded);
    });
    expect(ok).toEqual(['violin', 'pizzicato']);
    expect(progress[0]).toBe(0);
    expect(progress[progress.length - 1]).toBe(350);
    expect(f.decodes()).toBe(0);
    expect(bank.statusOf('violin')).toMatchObject({ state: 'idle', cached: true });
    // Already cached: nothing to fetch the second time.
    await bank.downloadAll(['violin']);
    expect(f.requests).toHaveLength(4);
  });

  it('marks packs found in the offline cache', () => {
    const bank = new SampleBank(MANIFEST, fakeIO().io);
    bank.markCached(['pizzicato', 'nope']);
    expect(bank.statusOf('pizzicato').cached).toBe(true);
    expect(bank.statusOf('violin').cached).toBe(false);
  });
});

describe('audio export', () => {
  it('waits for every pack the score needs before rendering', async () => {
    const f = fakeIO({ manual: true });
    const bank = new SampleBank(builtManifest, f.io);
    const score = newScore({ bars: 1, instruments: ['violin', 'glockenspiel'] });
    expect(packsForScore(score)).toEqual(['violin', 'pizzicato']);
    let done = false;
    const wait = waitForScore(score, bank).then(() => (done = true));
    // Release requests as they come; the wait ends only when both packs are decoded.
    for (let i = 0; i < 50 && !done; i++) {
      await flush();
      expect(bank.isReady('pizzicato') || !done).toBe(true);
      for (const w of f.waiting.splice(0)) w.resolve();
    }
    await wait;
    expect(bank.isReady('violin')).toBe(true);
    expect(bank.isReady('pizzicato')).toBe(true);
  });
});
