import { afterEach, describe, expect, it, vi } from 'vitest';
import { player } from '../src/audio/player';
import { SampleBank, type BankIO, type SoundManifest } from '../src/audio/samples';
import { liveSampler, prepareCachedInstrument, toMono } from '../src/audio/sounds';
import { Synth } from '../src/audio/synth';
import type { PlayNote } from '../src/audio/timeline';

// Auditioning a note (the sound heard on typing or nudging it) plays from the bank's decoded
// recordings. These tests pin down that a recording is prepared once, that hearing it again does no
// work on its samples, that playback uses the very same buffers, and that the bank's memory is bounded.

const pack = (id: string, midis: number[], kind: 'struck' | 'sustained' = 'struck') => ({
  id,
  label: id,
  kind,
  samples: midis.map((midi) => ({ midi, file: `${id}/${midi}.mp3`, bytes: 100 })),
});

const MANIFEST: SoundManifest = {
  version: 1,
  base: 'sounds/',
  packs: [pack('piano', [48, 60, 72]), pack('violin', [55, 67], 'sustained'), pack('flute', [72], 'sustained'), pack('guitar', [52])],
};

/** Samples per fake recording, and the bytes one takes decoded (mono, 32-bit). */
const LENGTH = 2000;
const BYTES = LENGTH * 4;

/** A decoded buffer stand-in that counts every read of its samples. */
function fakeIO() {
  const counts = { fetches: 0, decodes: 0, reads: 0 };
  const io: BankIO = {
    url: (p) => `https://app.test/${p}`,
    fetch: async () => {
      counts.fetches++;
      return new ArrayBuffer(8);
    },
    decode: async () => {
      counts.decodes++;
      const data = new Float32Array(LENGTH).map((_, i) => (i < 10 ? 0 : 0.5 * Math.sin(i / 3)));
      return {
        numberOfChannels: 1,
        sampleRate: 1000,
        length: LENGTH,
        duration: LENGTH / 1000,
        getChannelData: () => {
          counts.reads++;
          return data;
        },
      } as unknown as AudioBuffer;
    },
  };
  return { io, counts };
}

/** Just enough Web Audio for the synth: nodes that do nothing, and the buffer sources it made. */
function fakeContext() {
  const sources: { buffer: unknown }[] = [];
  const param = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({ gain: param(), frequency: param(), detune: param(), Q: param(), playbackRate: param(), connect: (to: unknown) => to, disconnect() {}, start() {}, stop() {}, type: '', buffer: null as unknown, loop: false });
  const ctx = {
    sampleRate: 8000,
    currentTime: 0,
    destination: node(),
    createBuffer: (_ch: number, length: number) => ({ getChannelData: () => new Float32Array(length), duration: length / 8000 }),
    createPeriodicWave: () => ({}),
    createGain: node,
    createOscillator: node,
    createBiquadFilter: node,
    createConvolver: node,
    createBufferSource: () => {
      const src = node();
      sources.push(src);
      return src;
    },
  };
  return { ctx: ctx as unknown as BaseAudioContext, sources };
}

const note = (instrument: string, midi: number): PlayNote => ({ time: 0, dur: 0.32, midi, timbre: 'piano', gain: 1, instrument });

describe('auditioning from prepared recordings', () => {
  it('prepares each sample once, and hearing it again does no work on the samples', async () => {
    const { io, counts } = fakeIO();
    const bank = new SampleBank(MANIFEST, io);
    const sampler = liveSampler(bank, () => 'sampled');

    // Not ready yet: the synth covers (no voice), and the pack starts loading once.
    expect(sampler.voice(note('piano', 60))).toBeNull();
    expect(sampler.voice(note('piano', 62))).toBeNull();
    await bank.load('piano');
    expect(counts).toMatchObject({ fetches: 3, decodes: 3 });
    const prepared = { ...counts };
    expect(prepared.reads).toBeGreaterThan(0);

    // Ready: any number of notes, on any of its samples, fetch, decode and read nothing more.
    const first = sampler.voice(note('piano', 60));
    for (let i = 0; i < 50; i++) for (const midi of [47, 60, 61, 73]) sampler.voice(note('piano', midi));
    bank.ensure(['piano']);
    await bank.load('piano');
    expect(counts).toEqual(prepared);
    // The same prepared recording each time: same buffer, level and start.
    expect(sampler.voice(note('piano', 60))?.recording).toBe(first?.recording);
  });

  it('gives auditioned notes and played notes the same buffer, not a copy', async () => {
    const { io, counts } = fakeIO();
    const bank = new SampleBank(MANIFEST, io);
    await bank.load('piano');
    const prepared = { ...counts };
    const { ctx, sources } = fakeContext();
    const synth = new Synth(ctx, ctx.destination);
    synth.sampler = liveSampler(bank, () => 'sampled');

    // An audition (as player.audition sounds it), then the same note from a playback timeline.
    synth.play(note('piano', 60), 0.01);
    synth.play({ ...note('piano', 60), time: 2, dur: 1, channel: 'p1' }, 2, ctx.destination);
    expect(sources).toHaveLength(2);
    expect(sources[0].buffer).toBe(bank.voice('piano', 60)?.recording.buffer);
    expect(sources[1].buffer).toBe(sources[0].buffer);
    expect(counts).toEqual(prepared);
  });

  it('decodes a downloaded instrument ahead of the first note, and never downloads for it', async () => {
    const { io, counts } = fakeIO();
    const bank = new SampleBank(MANIFEST, io);
    // Not in the offline cache: looked for, not found, left alone.
    const looked: string[][] = [];
    await prepareCachedInstrument('piano', bank, async (ids) => void looked.push(ids));
    expect(looked).toEqual([['piano']]);
    expect(bank.statusOf('piano').state).toBe('idle');
    expect(counts.fetches).toBe(0);

    // In the offline cache: it decodes without being asked to play.
    await prepareCachedInstrument('piano', bank, async (ids) => bank.markCached(ids));
    await bank.load('piano');
    expect(bank.isReady('piano')).toBe(true);
    expect(counts.decodes).toBe(3);
    // Ready already: nothing to look for or do.
    await prepareCachedInstrument('piano', bank, async () => {
      throw new Error('should not look');
    });
    // An instrument without sampled sounds is left to the synth.
    await prepareCachedInstrument('glockenspiel', bank, async () => {
      throw new Error('should not look');
    });
    expect(counts.decodes).toBe(3);
  });

  it('does not build the audio graph before a click or key (browsers would refuse to start it)', () => {
    expect(player.warm('piano')).toBe(false);
  });
});

describe('the bound on decoded sound', () => {
  it('counts what it holds', async () => {
    const bank = new SampleBank(MANIFEST, fakeIO().io);
    expect(bank.decodedBytes()).toBe(0);
    await bank.loadAll(['piano', 'violin']);
    expect(bank.decodedBytes()).toBe(5 * BYTES);
  });

  it('lets go of the least recently used pack when over budget', async () => {
    const { io, counts } = fakeIO();
    // Room for the piano and the violin (five recordings), not for a third instrument.
    const bank = new SampleBank(MANIFEST, io, 5 * BYTES);
    await bank.loadAll(['piano', 'violin']);
    expect(bank.decodedBytes()).toBe(5 * BYTES);
    // The piano is heard again, so the violin is now the one used longest ago.
    bank.voice('piano', 60);
    await bank.load('flute');

    expect(bank.isReady('piano')).toBe(true);
    expect(bank.isReady('flute')).toBe(true);
    expect(bank.voice('violin', 55)).toBeNull();
    // Still downloaded, just not decoded.
    expect(bank.statusOf('violin')).toMatchObject({ state: 'idle', cached: true });
    expect(bank.decodedBytes()).toBe(4 * BYTES);
    expect(bank.decodedBytes()).toBeLessThanOrEqual(5 * BYTES);

    // Needed again, it decodes again (the synth covers meanwhile), and the piano makes room.
    const sampler = liveSampler(bank, () => 'sampled');
    expect(sampler.voice(note('violin', 55))).toBeNull();
    await bank.load('violin');
    expect(counts.decodes).toBe(8);
    expect(sampler.voice(note('violin', 55))).not.toBeNull();
    expect(bank.isReady('piano')).toBe(false);
    expect(bank.decodedBytes()).toBe(3 * BYTES);
  });

  it('never lets go of the packs a playing score needs, nor of the one that just arrived', async () => {
    // Room for one recording only.
    const bank = new SampleBank(MANIFEST, fakeIO().io, BYTES);
    bank.keep(['piano', 'violin']);
    await bank.loadAll(['piano', 'violin']);
    expect(bank.isReady('piano')).toBe(true);
    expect(bank.isReady('violin')).toBe(true);
    // An audition of another instrument is heard, though it is over budget by itself.
    await bank.load('flute');
    expect(bank.isReady('flute')).toBe(true);
    // The next one takes its place; the score's packs stay.
    await bank.load('guitar');
    expect(bank.isReady('flute')).toBe(false);
    expect(bank.isReady('guitar')).toBe(true);
    expect(bank.isReady('piano')).toBe(true);
    expect(bank.isReady('violin')).toBe(true);

    // Another score: the first one's packs may go once room is needed.
    bank.keep(['guitar']);
    await bank.load('flute');
    expect(bank.isReady('guitar')).toBe(true);
    expect(bank.isReady('flute')).toBe(true);
    expect(bank.isReady('piano')).toBe(false);
    expect(bank.isReady('violin')).toBe(false);
  });
});

describe('folding a recording to mono', () => {
  afterEach(() => vi.unstubAllGlobals());

  class FakeAudioBuffer {
    readonly length: number;
    readonly numberOfChannels: number;
    readonly sampleRate: number;
    private channels: Float32Array[];
    constructor(opts: { length: number; numberOfChannels: number; sampleRate: number }) {
      this.length = opts.length;
      this.numberOfChannels = opts.numberOfChannels;
      this.sampleRate = opts.sampleRate;
      this.channels = Array.from({ length: opts.numberOfChannels }, () => new Float32Array(opts.length));
    }
    getChannelData(ch: number): Float32Array {
      return this.channels[ch];
    }
  }

  /** The fold as it was first written: every channel's share added to a 32-bit sum in turn. */
  function reference(channels: Float32Array[]): Float32Array {
    const out = new Float32Array(channels[0].length);
    for (const data of channels) for (let i = 0; i < data.length; i++) out[i] += data[i] / channels.length;
    return out;
  }

  function filled(numberOfChannels: number): FakeAudioBuffer {
    const buffer = new FakeAudioBuffer({ length: 4096, numberOfChannels, sampleRate: 44100 });
    let seed = 12345;
    const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    for (let ch = 0; ch < numberOfChannels; ch++) {
      const data = buffer.getChannelData(ch);
      // Full-scale samples, very quiet ones, and the smallest numbers 32 bits can hold.
      for (let i = 0; i < data.length; i++) data[i] = (rand() * 2 - 1) * (i % 3 === 0 ? 1 : i % 3 === 1 ? 1e-6 : 1e-44);
    }
    return buffer;
  }

  it('gives stereo the same samples as before, to the last bit', () => {
    vi.stubGlobal('AudioBuffer', FakeAudioBuffer);
    const stereo = filled(2);
    const mono = toMono(stereo as unknown as AudioBuffer);
    expect(mono.numberOfChannels).toBe(1);
    expect(mono.length).toBe(4096);
    const want = reference([stereo.getChannelData(0), stereo.getChannelData(1)]);
    expect(new Uint32Array(mono.getChannelData(0).buffer)).toEqual(new Uint32Array(want.buffer));
  });

  it('folds any other number of channels, and leaves mono alone', () => {
    vi.stubGlobal('AudioBuffer', FakeAudioBuffer);
    const three = filled(3);
    const mono = toMono(three as unknown as AudioBuffer);
    expect(new Uint32Array(mono.getChannelData(0).buffer)).toEqual(new Uint32Array(reference([0, 1, 2].map((ch) => three.getChannelData(ch))).buffer));
    const one = filled(1);
    expect(toMono(one as unknown as AudioBuffer)).toBe(one);
  });
});
