/**
 * The metronome's sounds, synthesised with Web Audio (no sample files): a click, a woodblock, a
 * beep, a cowbell and a hi-hat. Each has a downbeat voice that is higher and louder than the beat.
 */

export type ClickSound = 'click' | 'woodblock' | 'beep' | 'cowbell' | 'hihat';

export const CLICK_SOUNDS: readonly { id: ClickSound; label: string }[] = [
  { id: 'click', label: 'Click' },
  { id: 'woodblock', label: 'Woodblock' },
  { id: 'beep', label: 'Beep' },
  { id: 'cowbell', label: 'Cowbell' },
  { id: 'hihat', label: 'Hi-hat' },
];

export const DEFAULT_CLICK_SOUND: ClickSound = 'click';
/** Click volume: 1 is the metronome as it always was; up to 150%. */
export const DEFAULT_CLICK_VOLUME = 1;
export const MAX_CLICK_VOLUME = 1.5;

export function isClickSound(x: unknown): x is ClickSound {
  return CLICK_SOUNDS.some((s) => s.id === x);
}

export function clampClickVolume(v: number): number {
  if (!Number.isFinite(v)) return DEFAULT_CLICK_VOLUME;
  return Math.min(MAX_CLICK_VOLUME, Math.max(0, Math.round(v * 100) / 100));
}

/** One stroke's pitch (or filter frequency for the hi-hat), loudness and length in seconds. */
export interface ClickVoice {
  freq: number;
  peak: number;
  decay: number;
}

const VOICES: Record<ClickSound, { accent: ClickVoice; beat: ClickVoice }> = {
  click: { accent: { freq: 1760, peak: 0.5, decay: 0.05 }, beat: { freq: 1320, peak: 0.3, decay: 0.05 } },
  woodblock: { accent: { freq: 1250, peak: 0.42, decay: 0.07 }, beat: { freq: 900, peak: 0.28, decay: 0.06 } },
  beep: { accent: { freq: 1568, peak: 0.35, decay: 0.09 }, beat: { freq: 1047, peak: 0.22, decay: 0.08 } },
  cowbell: { accent: { freq: 680, peak: 0.28, decay: 0.22 }, beat: { freq: 540, peak: 0.17, decay: 0.16 } },
  // The downbeat is a half-open hat: a little lower, louder and longer than the closed beat.
  hihat: { accent: { freq: 6500, peak: 0.36, decay: 0.14 }, beat: { freq: 8000, peak: 0.32, decay: 0.045 } },
};

export function clickVoice(sound: ClickSound, accent: boolean): ClickVoice {
  const v = VOICES[sound] ?? VOICES.click;
  return accent ? v.accent : v.beat;
}

const noiseBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

/** A fifth of a second of white noise, made once per audio context. */
function noise(ctx: BaseAudioContext): AudioBuffer {
  let buf = noiseBuffers.get(ctx);
  if (!buf) {
    const length = Math.ceil(ctx.sampleRate * 0.2);
    buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    noiseBuffers.set(ctx, buf);
  }
  return buf;
}

/** A gain that rises to `peak` quickly and dies away over `decay` seconds. */
function envelope(ctx: BaseAudioContext, at: number, peak: number, attack: number, decay: number, hold = 0): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.linearRampToValueAtTime(peak, at + attack);
  if (hold > 0) g.gain.setValueAtTime(peak, at + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  return g;
}

function osc(ctx: BaseAudioContext, type: OscillatorType, freq: number, at: number, stopAt: number, dest: AudioNode): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  o.connect(dest);
  o.start(at);
  o.stop(stopAt);
  return o;
}

/** Schedule one metronome stroke at `at` on `dest`. */
export function scheduleClick(ctx: BaseAudioContext, dest: AudioNode, at: number, accent: boolean, sound: ClickSound = DEFAULT_CLICK_SOUND, volume = DEFAULT_CLICK_VOLUME): void {
  if (!(volume > 0)) return;
  const { freq, peak: base, decay } = clickVoice(sound, accent);
  const peak = base * volume;
  const end = at + decay + 0.02;
  switch (sound) {
    case 'woodblock': {
      // A hollow knock: a sine that drops onto its pitch, with a faint inharmonic overtone.
      const g = envelope(ctx, at, peak, 0.001, decay);
      g.connect(dest);
      const o = osc(ctx, 'sine', freq, at, end, g);
      o.frequency.setValueAtTime(freq * 1.4, at);
      o.frequency.exponentialRampToValueAtTime(freq, at + 0.008);
      const over = ctx.createGain();
      over.gain.value = 0.25;
      over.connect(g);
      osc(ctx, 'sine', freq * 2.76, at, end, over);
      return;
    }
    case 'beep': {
      const g = envelope(ctx, at, peak, 0.004, decay, decay * 0.5);
      g.connect(dest);
      osc(ctx, 'sine', freq, at, end, g);
      return;
    }
    case 'cowbell': {
      // Two detuned squares (the drum machine cowbell's 540 and 800 Hz), through a band-pass.
      const g = envelope(ctx, at, peak, 0.002, decay);
      const band = ctx.createBiquadFilter();
      band.type = 'bandpass';
      band.frequency.value = freq * 1.8;
      band.Q.value = 1.5;
      band.connect(g).connect(dest);
      osc(ctx, 'square', freq, at, end, band);
      osc(ctx, 'square', freq * 1.48, at, end, band);
      return;
    }
    case 'hihat': {
      const g = envelope(ctx, at, peak, 0.001, decay);
      const high = ctx.createBiquadFilter();
      high.type = 'highpass';
      high.frequency.value = freq;
      const src = ctx.createBufferSource();
      src.buffer = noise(ctx);
      src.connect(high).connect(g).connect(dest);
      src.start(at);
      src.stop(end);
      return;
    }
    default: {
      // Click: a short woody tick.
      const g = envelope(ctx, at, peak, 0.002, decay);
      g.connect(dest);
      osc(ctx, 'triangle', freq, at, at + 0.07, g);
    }
  }
}
