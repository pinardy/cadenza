/**
 * The built-in instruments: small Web Audio models, no samples to download. When sampled sounds
 * are on and an instrument's pack has downloaded (see sounds.ts), notes play from recordings instead.
 *
 * - piano: two slightly detuned bright waves through a filter that closes as the note dies
 *   (upper partials fade first), plus a short hammer knock
 * - pluck: a Karplus–Strong plucked string, rendered once per pitch and cached
 * - strings: two sawtooths with a slow bowed onset (filtered noise scrape), vibrato after the start
 * - wind: sine and triangle with breath noise
 * - brass: sawtooth whose brightness opens with the attack and the dynamic
 * - voice: a buzzy source through three "ah" formant filters, with vibrato
 * - drums: General MIDI percussion keys, each a small model (see drums below): pitch-swept sines
 *   for kick and toms, filtered noise for snare, hats and cymbals, metallic square clusters on top
 * - timpani: a low sine with inharmonic partials and a soft felt thump
 *
 * Everything goes through a light reverb made from a generated impulse response. Works with an
 * AudioContext for playback and an OfflineAudioContext for audio export.
 */
import type { Timbre } from '../model/instruments';
import type { PlayNote } from './timeline';
import type { Sampler, SampleVoice } from './sounds';
import { scheduleClick, type ClickSound } from './clickSounds';

export function freq(note: number): number {
  return 440 * 2 ** ((note - 69) / 12);
}

interface Envelope {
  attack: number;
  release: number;
  level: number;
}

const ENVELOPES: Record<Timbre, Envelope> = {
  piano: { attack: 0.003, release: 0.25, level: 0.32 },
  pluck: { attack: 0.002, release: 0.12, level: 0.5 },
  strings: { attack: 0.09, release: 0.18, level: 0.13 },
  wind: { attack: 0.05, release: 0.1, level: 0.2 },
  brass: { attack: 0.04, release: 0.12, level: 0.18 },
  voice: { attack: 0.09, release: 0.18, level: 0.26 },
  // Percussion: drums have shapes of their own (playDrum); timpani ring like a struck string.
  drums: { attack: 0.001, release: 0.08, level: 0.5 },
  timpani: { attack: 0.004, release: 0.35, level: 0.42 },
};

/** Peak level of a sampled note at mezzo-forte (recordings are scaled to a common peak first). */
const SAMPLE_LEVEL = 0.34;

/** Most voices sounding at once. Older notes fade out to make room, which keeps phones smooth. */
export const MAX_VOICES = 40;

interface Live {
  amp: GainNode;
  stopAt: number;
  sources: AudioScheduledSourceNode[];
  /** The note it plays (only kept for audio stems, see Synth.playAs). */
  note?: PlayNote;
}

/** Seeded noise so offline renders come out the same every time. */
function noise(length: number, seed = 1): Float32Array {
  const out = new Float32Array(length);
  let s = seed >>> 0 || 1;
  for (let i = 0; i < length; i++) {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    out[i] = ((s >>> 0) / 4294967296) * 2 - 1;
  }
  return out;
}

/**
 * A plucked string by the Karplus–Strong method: a burst of noise circulates in a delay line one
 * period long, and averaging neighbouring samples softens it on every pass, so the high partials
 * die first. Returns the samples and the frequency they sound at (integer delay plus half a sample).
 */
export function karplusStrong(frequency: number, sampleRate: number, seconds: number, brightness = 0.5): { data: Float32Array; pitch: number } {
  const period = Math.max(2, Math.round(sampleRate / frequency - 0.5));
  const length = Math.max(period * 2, Math.floor(sampleRate * seconds));
  const data = new Float32Array(length);
  const burst = noise(period, 7 + period);
  // Soften the burst for a rounder, nylon-like start.
  let prev = 0;
  for (let i = 0; i < period; i++) {
    prev = prev + (burst[i] - prev) * brightness;
    data[i] = prev;
  }
  // Lose a little energy each pass; low strings ring longer.
  const decay = Math.min(0.999, 0.994 + period / 40000);
  for (let i = period; i < length; i++) {
    const j = i - period;
    data[i] = decay * 0.5 * (data[j] + data[j > 0 ? j - 1 : 0]);
  }
  // Remove any offset, then normalise.
  let mean = 0;
  for (let i = 0; i < length; i++) mean += data[i];
  mean /= length;
  let peak = 0;
  for (let i = 0; i < length; i++) {
    data[i] -= mean;
    peak = Math.max(peak, Math.abs(data[i]));
  }
  if (peak > 0) for (let i = 0; i < length; i++) data[i] /= peak;
  return { data, pitch: sampleRate / (period + 0.5) };
}

/** A soft room: stereo noise dying away exponentially, darker as it goes. */
export function impulseResponse(ctx: BaseAudioContext, seconds = 1.6): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    const src = noise(length, 101 + ch * 977);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      // The filter closes over time: early reflections bright, the tail warm.
      const k = 0.7 - 0.6 * t;
      lp += (src[i] - lp) * k;
      data[i] = lp * Math.exp(-6 * t) * (i < ctx.sampleRate * 0.008 ? i / (ctx.sampleRate * 0.008) : 1);
    }
  }
  return buffer;
}

function wave(ctx: BaseAudioContext, harmonics: number[]): PeriodicWave {
  const real = new Float32Array(harmonics.length + 1);
  const imag = new Float32Array(harmonics.length + 1);
  harmonics.forEach((h, i) => (imag[i + 1] = h));
  return ctx.createPeriodicWave(real, imag);
}

/** The timbre a note sounds with: plucked for pizzicato strings, otherwise its instrument's own. */
export function pizzTimbre(note: PlayNote): Timbre {
  return note.pizz && note.timbre === 'strings' ? 'pluck' : note.timbre;
}

export class Synth {
  /** Notes go here: dry to the output plus a send to the reverb. */
  readonly input: GainNode;
  private plucks = new Map<number, AudioBuffer>();
  private noiseBuf: AudioBuffer;
  private pianoWave: PeriodicWave;
  private live: Live[] = [];
  /** Sampled sounds: asked first for every note; null or no recording means the built-in synth. */
  sampler: Sampler | null = null;

  constructor(
    readonly ctx: BaseAudioContext,
    out: AudioNode,
    private maxVoices = MAX_VOICES,
  ) {
    this.input = ctx.createGain();
    const dry = ctx.createGain();
    dry.gain.value = 0.88;
    const send = ctx.createGain();
    send.gain.value = 0.22;
    const reverb = ctx.createConvolver();
    reverb.normalize = true;
    reverb.buffer = impulseResponse(ctx);
    this.input.connect(dry).connect(out);
    this.input.connect(send).connect(reverb).connect(out);
    const n = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    n.getChannelData(0).set(noise(ctx.sampleRate, 3));
    this.noiseBuf = n;
    // Partials of a struck string: strong fundamental, upper partials falling away.
    this.pianoWave = wave(ctx, [1, 0.55, 0.32, 0.22, 0.12, 0.09, 0.05, 0.035]);
  }

  private pluckBuffer(note: number): AudioBuffer {
    let buf = this.plucks.get(note);
    if (!buf) {
      const seconds = Math.max(0.8, Math.min(2.4, 2.8 - (note - 40) * 0.03));
      const { data } = karplusStrong(freq(note), this.ctx.sampleRate, seconds);
      buf = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      buf.getChannelData(0).set(data);
      this.plucks.set(note, buf);
    }
    return buf;
  }

  /** Make room for a new voice at `at`, fading the oldest if too many are sounding. */
  private claim(at: number): void {
    this.live = this.live.filter((v) => v.stopAt > at);
    while (this.live.length >= this.maxVoices) {
      const old = this.live.shift() as Live;
      this.cut(old, at);
      if (old.note) this.cuts?.set(old.note, at);
    }
  }

  private cut(old: Live, at: number): void {
    old.amp.gain.cancelScheduledValues(at);
    old.amp.gain.setTargetAtTime(0, at, 0.015);
    for (const s of old.sources) {
      try {
        s.stop(at + 0.08);
      } catch {
        // Already stopped.
      }
    }
  }

  // --- Audio stems: a stem has voices to spare where the mix had not, so it is told which to cut ---

  /** Filled in with the notes of playAs() that were cut short to make room, and when. */
  cuts: Map<PlayNote, number> | null = null;

  /** Play a note as in another rendering, whose `cuts` are given; without them, its own are noted. */
  playAs(note: PlayNote, at: number, dest: AudioNode, cuts?: Map<PlayNote, number>): void {
    this.play(note, at, dest);
    const voice = this.live[this.live.length - 1];
    voice.note = note;
    const cutAt = cuts?.get(note);
    if (cutAt !== undefined) this.cut(voice, cutAt);
  }

  private noiseSource(at: number, stopAt: number): AudioBufferSourceNode {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.loop = true;
    src.start(at, (at * 0.37) % 0.9);
    src.stop(stopAt);
    return src;
  }

  /** Slide oscillator frequencies (or playback rates) to the glissando target. */
  private glide(params: AudioParam[], note: PlayNote, at: number, end: number): void {
    // Guitar techniques: bends and vibrato move the same pitch controls.
    if (note.vibrato) this.guitarVibrato(params, note.vibrato, at, end);
    if (note.bend?.length) {
      this.bendCurve(params, note, at, end);
      return;
    }
    if (!note.glide) return;
    const from = Math.min(end - 0.02, at + Math.max(0, note.glide.start));
    const ratio = freq(note.glide.to) / freq(note.midi);
    for (const p of params) {
      p.setValueAtTime(p.value, from);
      p.exponentialRampToValueAtTime(p.value * ratio, end);
    }
  }

  // --- Guitar techniques: pitch curves, vibrato, dead notes and harmonics -------------------------

  /** A bend or slide in or out: the pitch follows the note's curve (semitones at fractions of its length). */
  private bendCurve(params: AudioParam[], note: PlayNote, at: number, end: number): void {
    const points = note.bend ?? [];
    const dur = Math.max(0.05, end - at);
    for (const p of params) {
      const base = p.value;
      points.forEach((pt, i) => {
        const t = at + pt.at * dur;
        const v = base * 2 ** (pt.semis / 12);
        if (i === 0) p.setValueAtTime(v, t);
        else p.linearRampToValueAtTime(v, t);
      });
    }
  }

  /** Guitar vibrato: an LFO that starts at once, `cents` either way. */
  private guitarVibrato(params: AudioParam[], cents: number, at: number, end: number): void {
    const ctx = this.ctx;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = cents > 40 ? 4.6 : 5.8;
    for (const p of params) {
      const depth = ctx.createGain();
      depth.gain.setValueAtTime(0, at);
      depth.gain.linearRampToValueAtTime(p.value * (2 ** (cents / 1200) - 1), at + 0.12);
      lfo.connect(depth).connect(p);
    }
    lfo.start(at);
    lfo.stop(end + 0.6);
  }

  /** A dead note: the pick on a muted string, a short dull click with a hint of the pitch. */
  private playDead(note: PlayNote, at: number, dest: AudioNode): void {
    const ctx = this.ctx;
    const loud = Math.max(0.2, Math.min(1.8, note.gain));
    const src = this.noiseSource(at, at + 0.08);
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = Math.min(3000, freq(note.midi) * 3 + 300);
    band.Q.value = 2.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.linearRampToValueAtTime(0.5 * loud, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, at + 0.06);
    src.connect(band).connect(g).connect(dest);
    this.live.push({ amp: g, stopAt: at + 0.08, sources: [src] });
  }

  /** A harmonic: a pure, bell-like tone with a quick, glassy attack that rings away. */
  private playBell(note: PlayNote, at: number, dest: AudioNode): void {
    const ctx = this.ctx;
    const f = freq(note.midi);
    const loud = Math.max(0.2, Math.min(1.8, note.gain));
    const end = at + Math.max(0.3, note.dur);
    const stopAt = end + 1.2;
    this.claim(at);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.linearRampToValueAtTime(0.32 * loud, at + 0.004);
    amp.gain.setTargetAtTime(0.0001, at + 0.004, 0.55);
    amp.gain.setTargetAtTime(0.0001, end, 0.2);
    amp.connect(dest);
    const sources: AudioScheduledSourceNode[] = [];
    const params: AudioParam[] = [];
    for (const [mult, level] of [
      [1, 1],
      [2, 0.18],
      [3, 0.06],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f * mult;
      const g = ctx.createGain();
      g.gain.value = level;
      o.connect(g).connect(amp);
      o.start(at);
      o.stop(stopAt);
      sources.push(o);
      params.push(o.frequency);
    }
    this.glide(params, note, at, end);
    this.live.push({ amp, stopAt, sources });
  }

  private vibrato(params: AudioParam[], at: number, stopAt: number, cents: number, delay: number): AudioScheduledSourceNode {
    const ctx = this.ctx;
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    lfo.frequency.value = 5.3;
    depth.gain.setValueAtTime(0, at);
    depth.gain.setValueAtTime(0, at + delay);
    depth.gain.linearRampToValueAtTime(cents, at + delay + 0.4);
    lfo.connect(depth);
    for (const p of params) depth.connect(p);
    lfo.start(at);
    lfo.stop(stopAt);
    return lfo;
  }

  /** Forget the voices of a playback that has been stopped. */
  reset(): void {
    this.live = [];
  }

  /** Schedule one note at context time `at`, into `dest` (by default the synth's input). */
  play(played: PlayNote, at: number, dest: AudioNode = this.input): void {
    // Guitar techniques: dead notes click, harmonics ring like a bell.
    if (played.dead) {
      this.playDead(played, at, dest);
      return;
    }
    if (played.bell) {
      this.playBell(played, at, dest);
      return;
    }
    const sampled = this.sampler?.voice(played);
    if (sampled) {
      this.playSample(played, sampled, at, dest);
      return;
    }
    // Percussion: `midi` is a General MIDI percussion key.
    if (played.timbre === 'drums') {
      this.playDrum(played, at, dest);
      return;
    }
    // Pizzicato: a bowed string's plucked notes use the plucked string model.
    const note = played.pizz && played.timbre === 'strings' ? { ...played, timbre: pizzTimbre(played) } : played;
    const ctx = this.ctx;
    const env = ENVELOPES[note.timbre];
    const f = freq(note.midi);
    const dur = Math.max(0.05, note.dur);
    const end = at + dur;
    const loud = Math.max(0.2, Math.min(1.8, note.gain));
    const peak = env.level * loud;
    const struck = note.timbre === 'piano' || note.timbre === 'pluck' || note.timbre === 'timpani';
    // Short notes on bowed and blown instruments speak faster.
    const attack = struck ? env.attack : Math.min(env.attack, dur * 0.35);
    const releaseAt = Math.max(at + attack + 0.01, end - env.release * 0.4);
    const stopAt = releaseAt + env.release * 2.5 + 0.05;

    this.claim(at);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.linearRampToValueAtTime(peak, at + attack);
    if (struck) {
      const tail = Math.max(0.5, 2.8 - (note.midi - 40) * 0.028);
      amp.gain.setTargetAtTime(0.0001, at + attack, tail / 3);
    } else {
      amp.gain.setTargetAtTime(peak * 0.8, at + attack, 0.3);
    }
    amp.gain.cancelScheduledValues(releaseAt);
    amp.gain.setTargetAtTime(0.0001, releaseAt, env.release / 3);
    amp.connect(dest);

    const sources: AudioScheduledSourceNode[] = [];
    const osc = (type: OscillatorType | PeriodicWave, frequency: number, detune = 0): OscillatorNode => {
      const o = ctx.createOscillator();
      if (type instanceof PeriodicWave) o.setPeriodicWave(type);
      else o.type = type;
      o.frequency.value = frequency;
      o.detune.value = detune;
      o.start(at);
      o.stop(stopAt);
      sources.push(o);
      return o;
    };
    const gainNode = (value: number) => {
      const g = ctx.createGain();
      g.gain.value = value;
      return g;
    };

    switch (note.timbre) {
      case 'piano': {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 0.5;
        // Bright at the strike, darker as it rings; louder notes are brighter.
        const bright = Math.min(14000, f * (5 + 4 * loud) + 1200);
        filter.frequency.setValueAtTime(bright, at);
        filter.frequency.setTargetAtTime(Math.min(bright, f * 2.2 + 400), at + 0.01, 0.35);
        const a = osc(this.pianoWave, f, -3);
        const b = osc(this.pianoWave, f, 3.5);
        const mix = gainNode(0.5);
        a.connect(mix);
        b.connect(mix);
        mix.connect(filter).connect(amp);
        // Hammer knock: a very short band of noise.
        const knock = this.noiseSource(at, at + 0.05);
        const band = ctx.createBiquadFilter();
        band.type = 'bandpass';
        band.frequency.value = Math.min(6000, f * 4 + 800);
        band.Q.value = 0.9;
        const kg = ctx.createGain();
        kg.gain.setValueAtTime(peak * 0.5, at);
        kg.gain.exponentialRampToValueAtTime(0.0001, at + 0.04);
        knock.connect(band).connect(kg).connect(dest);
        sources.push(knock);
        this.glide([a.frequency, b.frequency], note, at, end);
        break;
      }
      case 'pluck': {
        const src = ctx.createBufferSource();
        src.buffer = this.pluckBuffer(note.midi);
        // The buffer is rendered at its own exact pitch; nudge it to the true note.
        const period = Math.max(2, Math.round(ctx.sampleRate / f - 0.5));
        src.playbackRate.value = f / (ctx.sampleRate / (period + 0.5));
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = Math.min(12000, 2500 + f * 3 * loud);
        // Guitar techniques: a palm mute is darker; a hammer-on or pull-off starts past the pick's attack.
        if (note.muted) filter.frequency.value = Math.min(1400, f * 2.5 + 300);
        if (note.legato) filter.frequency.value *= 0.6;
        src.connect(filter).connect(amp);
        src.start(at, note.legato ? 0.03 : 0);
        src.stop(stopAt);
        sources.push(src);
        this.glide([src.playbackRate], note, at, end);
        break;
      }
      case 'strings': {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 0.7;
        filter.frequency.setValueAtTime(Math.min(12000, f * 2 + 700), at);
        filter.frequency.linearRampToValueAtTime(Math.min(12000, f * (3 + 1.5 * loud) + 1400), at + attack + 0.1);
        const a = osc('sawtooth', f, -4);
        const b = osc('sawtooth', f, 4);
        a.connect(filter);
        b.connect(filter);
        filter.connect(amp);
        // Bow scrape on the onset.
        const scrape = this.noiseSource(at, at + 0.2);
        const band = ctx.createBiquadFilter();
        band.type = 'bandpass';
        band.frequency.value = Math.min(8000, f * 3);
        band.Q.value = 2;
        const sg = ctx.createGain();
        sg.gain.setValueAtTime(0.0001, at);
        sg.gain.linearRampToValueAtTime(peak * 0.9, at + 0.02);
        sg.gain.exponentialRampToValueAtTime(0.0001, at + 0.18);
        scrape.connect(band).connect(sg).connect(dest);
        sources.push(scrape);
        if (dur > 0.35) sources.push(this.vibrato([a.detune, b.detune], at, stopAt, 14, 0.2));
        this.glide([a.frequency, b.frequency], note, at, end);
        break;
      }
      case 'wind': {
        const a = osc('sine', f);
        const b = osc('triangle', f * 2);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.value = Math.min(12000, f * 4 + 1500);
        a.connect(filter);
        b.connect(gainNode(0.18)).connect(filter);
        filter.connect(amp);
        // Breath: noise near the note, a puff at the start then a little all the way through.
        const breath = this.noiseSource(at, stopAt);
        const band = ctx.createBiquadFilter();
        band.type = 'bandpass';
        band.frequency.value = Math.min(9000, f * 2);
        band.Q.value = 1.4;
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.0001, at);
        bg.gain.linearRampToValueAtTime(0.45, at + 0.03);
        bg.gain.setTargetAtTime(0.1, at + 0.05, 0.08);
        breath.connect(band).connect(bg).connect(amp);
        sources.push(breath);
        if (dur > 0.4) sources.push(this.vibrato([a.detune, b.detune], at, stopAt, 8, 0.3));
        this.glide([a.frequency, b.frequency], note, at, end);
        break;
      }
      case 'brass': {
        const a = osc('sawtooth', f);
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.Q.value = 1.2;
        // Brightness follows the attack and the dynamic: brassy when loud, mellow when soft.
        const open = Math.min(12000, f * (2.5 + 3 * loud) + 500);
        filter.frequency.setValueAtTime(f * 1.2, at);
        filter.frequency.linearRampToValueAtTime(open, at + attack * 1.5);
        filter.frequency.setTargetAtTime(open * 0.7, at + attack * 1.5, 0.25);
        a.connect(filter).connect(amp);
        this.glide([a.frequency], note, at, end);
        break;
      }
      case 'voice': {
        const a = osc('sawtooth', f);
        const b = osc('triangle', f, 6);
        const src = gainNode(1);
        a.connect(src);
        b.connect(gainNode(0.6)).connect(src);
        // "Ah": formants near 800, 1150 and 2900 Hz.
        for (const [fc, q, g] of [
          [800, 6, 1],
          [1150, 7, 0.6],
          [2900, 9, 0.25],
        ]) {
          const band = ctx.createBiquadFilter();
          band.type = 'bandpass';
          band.frequency.value = fc;
          band.Q.value = q;
          src.connect(band).connect(gainNode(g * 2.2)).connect(amp);
        }
        if (dur > 0.3) sources.push(this.vibrato([a.detune, b.detune], at, stopAt, 18, 0.25));
        this.glide([a.frequency, b.frequency], note, at, end);
        break;
      }
      case 'timpani': {
        // A kettle drum: the head's partials are not quite harmonic; the pitch settles just after the stroke.
        for (const [ratio, level] of [
          [1, 1],
          [1.504, 0.45],
          [1.742, 0.25],
          [2.0, 0.18],
        ]) {
          const o = osc('sine', f * ratio);
          o.frequency.setValueAtTime(f * ratio * 1.02, at);
          o.frequency.exponentialRampToValueAtTime(f * ratio, at + 0.08);
          o.connect(gainNode(level * 0.8)).connect(amp);
        }
        // The felt hitting the head.
        const thump = this.noiseSource(at, at + 0.08);
        const low = ctx.createBiquadFilter();
        low.type = 'lowpass';
        low.frequency.value = 500;
        const tg = ctx.createGain();
        tg.gain.setValueAtTime(peak * 0.9, at);
        tg.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
        thump.connect(low).connect(tg).connect(dest);
        sources.push(thump);
        break;
      }
      case 'drums':
        break;
    }
    this.live.push({ amp, stopAt, sources });
  }

  // --- Percussion: drum sounds ---------------------------------------------------------------------

  /**
   * One stroke on a General MIDI percussion key. Kick and toms are sine sweeps with a click; snare,
   * claps and shakers are filtered noise; hi-hats and cymbals are noise plus a cluster of square
   * waves at unrelated frequencies (the classic drum-machine metal), decaying at their own rates.
   */
  private playDrum(note: PlayNote, at: number, dest: AudioNode): void {
    const ctx = this.ctx;
    const gm = note.midi;
    const loud = Math.max(0.2, Math.min(1.8, note.gain));
    const sources: AudioScheduledSourceNode[] = [];
    this.claim(at);
    const amp = ctx.createGain();
    amp.gain.value = 0.55 * loud;
    amp.connect(dest);
    let stopAt = at + 0.1;
    /** A gain that jumps to `level` and dies away over `decay` seconds. */
    const env = (level: number, decay: number, delay = 0): GainNode => {
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at + delay);
      g.gain.linearRampToValueAtTime(level, at + delay + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, at + delay + decay);
      g.connect(amp);
      stopAt = Math.max(stopAt, at + delay + decay + 0.05);
      return g;
    };
    const filter = (type: BiquadFilterType, frequency: number, q = 0.7): BiquadFilterNode => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = frequency;
      f.Q.value = q;
      return f;
    };
    const noiseInto = (node: AudioNode, length: number, delay = 0) => {
      const n = this.noiseSource(at + delay, at + delay + length);
      n.connect(node);
      sources.push(n);
    };
    const tone = (type: OscillatorType, from: number, to: number, sweep: number, into: AudioNode, length: number) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.setValueAtTime(from, at);
      if (to !== from) o.frequency.exponentialRampToValueAtTime(to, at + sweep);
      o.connect(into);
      o.start(at);
      o.stop(at + length);
      sources.push(o);
    };
    /** Drum-machine metal: six square waves, high-passed. */
    const metal = (into: AudioNode, length: number, scale = 1) => {
      const hp = filter('highpass', 7000 * Math.min(1.2, scale));
      hp.connect(into);
      for (const fr of [205.3, 304.4, 369.6, 522.7, 540, 800]) {
        const o = ctx.createOscillator();
        o.type = 'square';
        o.frequency.value = fr * 1.7 * scale;
        const g = ctx.createGain();
        g.gain.value = 0.12;
        o.connect(g).connect(hp);
        o.start(at);
        o.stop(at + length);
        sources.push(o);
      }
    };
    const cymbal = (decay: number, bright: number, level: number) => {
      const e = env(level, decay);
      const hp = filter('highpass', bright);
      hp.connect(e);
      noiseInto(hp, decay);
      const band = filter('bandpass', bright * 1.4, 0.8);
      band.connect(e);
      noiseInto(band, decay);
      metal(env(level * 0.5, decay * 0.7), decay, bright / 6000);
    };
    const tom = (pitch: number) => {
      tone('sine', pitch * 1.6, pitch, 0.06, env(1.1, 0.45), 0.5);
      tone('triangle', pitch * 2.1, pitch * 1.5, 0.04, env(0.2, 0.12), 0.15);
      const lp = filter('lowpass', 1800);
      lp.connect(env(0.25, 0.06));
      noiseInto(lp, 0.08);
    };
    switch (gm) {
      case 35:
      case 36: {
        // Kick: a falling sine with a beater click.
        const deep = gm === 35 ? 0.9 : 1;
        tone('sine', 150 * deep, 44 * deep, 0.13, env(1.6, 0.42), 0.45);
        const hp = filter('bandpass', 3000, 1.2);
        hp.connect(env(0.35, 0.02));
        noiseInto(hp, 0.03);
        break;
      }
      case 38:
      case 40: {
        // Snare: the shell's tone plus the wires' noise.
        tone('triangle', 240, 180, 0.05, env(0.55, 0.1), 0.12);
        const hp = filter('highpass', 1400);
        hp.connect(env(0.9, gm === 40 ? 0.14 : 0.2));
        noiseInto(hp, 0.25);
        const band = filter('bandpass', 4500, 0.9);
        band.connect(env(0.4, 0.12));
        noiseInto(band, 0.15);
        break;
      }
      case 37: {
        // Cross-stick: a hard woody click.
        tone('sine', 1700, 900, 0.01, env(0.6, 0.04), 0.06);
        const band = filter('bandpass', 2400, 3);
        band.connect(env(0.9, 0.05));
        noiseInto(band, 0.06);
        break;
      }
      case 39: {
        // Hand claps: a few quick bursts, then a short tail.
        for (const [delay, level] of [
          [0, 0.8],
          [0.011, 0.7],
          [0.022, 0.9],
        ]) {
          const band = filter('bandpass', 1200, 1.4);
          band.connect(env(level, 0.03, delay));
          noiseInto(band, 0.04, delay);
        }
        const tail = filter('bandpass', 1200, 1.1);
        tail.connect(env(0.6, 0.18, 0.03));
        noiseInto(tail, 0.2, 0.03);
        break;
      }
      case 41:
      case 43:
      case 45:
      case 47:
      case 48:
      case 50:
        tom({ 41: 82, 43: 98, 45: 115, 47: 132, 48: 150, 50: 172 }[gm] as number);
        break;
      case 42:
      case 44: {
        // Closed and pedal hi-hat: short metal and noise.
        const decay = gm === 44 ? 0.05 : 0.07;
        const hp = filter('highpass', 7500);
        hp.connect(env(gm === 44 ? 0.45 : 0.6, decay));
        noiseInto(hp, decay + 0.02);
        metal(env(0.5, decay), decay + 0.02);
        break;
      }
      case 46: {
        const hp = filter('highpass', 7000);
        hp.connect(env(0.55, 0.45));
        noiseInto(hp, 0.5);
        metal(env(0.45, 0.4), 0.45);
        break;
      }
      case 49:
      case 57:
        cymbal(1.8, 4500, 0.65);
        break;
      case 55:
        cymbal(0.7, 6000, 0.55);
        break;
      case 52:
        cymbal(1.4, 3000, 0.6);
        break;
      case 51:
      case 59: {
        // Ride: a quieter wash with a clear ping.
        cymbal(1.2, 6500, 0.3);
        tone('sine', 3200, 3200, 0, env(0.18, 0.5), 0.55);
        break;
      }
      case 53: {
        // Ride bell: bright bell partials.
        for (const [fr, level] of [
          [2300, 0.35],
          [3450, 0.25],
          [5100, 0.12],
        ]) tone('sine', fr, fr, 0, env(level, 1), 1.05);
        cymbal(0.6, 7000, 0.12);
        break;
      }
      case 54: {
        // Tambourine: jingles shaken a few times.
        for (const delay of [0, 0.018, 0.04]) {
          const hp = filter('highpass', 8000);
          hp.connect(env(0.5, 0.12, delay));
          noiseInto(hp, 0.14, delay);
        }
        metal(env(0.3, 0.18), 0.2, 1.3);
        break;
      }
      case 56: {
        // Cowbell: two square waves through a band.
        const band = filter('bandpass', 800, 2.5);
        band.connect(env(0.8, 0.3));
        tone('square', 540, 540, 0, band, 0.32);
        tone('square', 800, 800, 0, band, 0.32);
        break;
      }
      case 75:
        tone('sine', 2500, 2500, 0, env(0.8, 0.05), 0.07);
        break;
      case 76:
      case 77: {
        // Woodblock: a hollow knock.
        const fr = gm === 76 ? 1000 : 720;
        tone('sine', fr * 1.1, fr, 0.01, env(0.9, 0.07), 0.09);
        tone('triangle', fr * 2.7, fr * 2.7, 0, env(0.2, 0.03), 0.05);
        break;
      }
      case 80:
      case 81: {
        // Triangle: high, slightly inharmonic sine partials; muted dies at once.
        const decay = gm === 80 ? 0.12 : 2.2;
        for (const [fr, level] of [
          [2650, 0.3],
          [5320, 0.18],
          [7960, 0.12],
        ]) tone('sine', fr, fr, 0, env(level, decay), decay + 0.05);
        break;
      }
      default: {
        // Anything else: a short filtered burst.
        const band = filter('bandpass', 1500 + (gm % 12) * 300, 1.5);
        band.connect(env(0.7, 0.12));
        noiseInto(band, 0.15);
      }
    }
    this.live.push({ amp, stopAt, sources });
  }

  // --- Sampled voice ----------------------------------------------------------------------------

  /**
   * Play a note from a recording: the nearest sample tuned by playbackRate, loudness as gain and,
   * for soft dynamics, a darker lowpass. Struck sounds (piano, guitar, pizzicato) ring and die away
   * by themselves; sustained ones loop their steady middle until the note ends, then fade.
   */
  private playSample(note: PlayNote, voice: SampleVoice, at: number, dest: AudioNode): void {
    const ctx = this.ctx;
    const { recording: rec, rate, kind } = voice;
    const struck = kind === 'struck';
    const dur = Math.max(0.05, note.dur);
    const end = at + dur;
    const loud = Math.max(0.2, Math.min(1.8, note.gain));
    const peak = SAMPLE_LEVEL * rec.gain * loud;
    const release = struck ? 0.12 : Math.min(0.22, 0.08 + dur * 0.2);
    const attack = struck ? 0.003 : Math.min(0.025, dur * 0.25);
    // A struck recording only lasts so long; fade before it runs out.
    const natural = (rec.buffer.duration - rec.offset) / rate;
    const canLoop = !struck && !!rec.loop;
    const last = canLoop ? Infinity : at + natural - 0.08;
    const releaseAt = Math.min(Math.max(at + attack + 0.01, end - release * 0.3), last);
    const stopAt = Math.min(releaseAt + release * 3 + 0.05, canLoop ? Infinity : at + natural);

    this.claim(at);
    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, at);
    amp.gain.linearRampToValueAtTime(peak, at + attack);
    amp.gain.setValueAtTime(peak, releaseAt);
    amp.gain.setTargetAtTime(0.0001, releaseAt, release / 3);

    const src = ctx.createBufferSource();
    src.buffer = rec.buffer;
    src.playbackRate.value = rate;
    if (canLoop && rec.loop) {
      src.loop = true;
      src.loopStart = rec.loop.start;
      src.loopEnd = rec.loop.end;
    }
    // Softer playing is darker as well as quieter.
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = 0.5;
    filter.frequency.value = Math.min(20000, 800 + 19000 * Math.min(1, (loud - 0.2) / 1.05) ** 1.5);
    // Guitar techniques: a palm mute is darker; a hammer-on or pull-off starts past the pick's attack.
    if (note.muted) filter.frequency.value = Math.min(filter.frequency.value, 1200);
    if (note.legato) filter.frequency.value *= 0.7;
    src.connect(filter).connect(amp).connect(dest);
    src.start(at, rec.offset + (note.legato ? 0.04 : 0));
    src.stop(Math.max(at + 0.02, stopAt));
    // Glissando: slide the playback rate.
    this.glide([src.playbackRate], note, at, end);
    this.live.push({ amp, stopAt, sources: [src] });
  }

  /** A metronome click, higher and louder on the downbeat (the sounds are in clickSounds.ts). */
  click(at: number, accent: boolean, dest: AudioNode = this.input, sound?: ClickSound, volume?: number): void {
    scheduleClick(this.ctx, dest, at, accent, sound, volume);
  }
}
