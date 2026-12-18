/**
 * The mixer as a Web Audio graph: one channel strip per instrument (fader, pan, reverb send) into a
 * master fader, with a shared convolution reverb made from a generated impulse response. Used by
 * playback (an AudioContext, changed live while playing) and audio export (an OfflineAudioContext).
 * The numbers come from model/mix.ts.
 */
import { channelSettings, dbToGain, masterDb, roomAmount, wetLevel, DRY_LEVEL } from '../model/mix';
import type { Score } from '../model/types';

interface Strip {
  fader: GainNode;
  pan: StereoPannerNode | null;
  send: GainNode;
}

/** How quickly a live change settles, in seconds (short enough to feel immediate, long enough not to click). */
const GLIDE = 0.03;

export class MixGraph {
  readonly master: GainNode;
  private reverb: ConvolverNode;
  private strips = new Map<string, Strip>();
  private score: Score;
  /** Without channel: notes with no instrument go through a plain strip at the default settings. */
  private static readonly NONE = '';

  constructor(
    readonly ctx: BaseAudioContext,
    out: AudioNode,
    impulse: AudioBuffer,
    score: Score,
    /** Audio export applies the master fader after normalising instead (see exportAudio.ts). */
    private masterFader = true,
  ) {
    this.score = score;
    this.master = ctx.createGain();
    this.master.gain.value = masterFader ? dbToGain(masterDb(score)) : 1;
    this.master.connect(out);
    this.reverb = ctx.createConvolver();
    this.reverb.normalize = true;
    this.reverb.buffer = impulse;
    this.reverb.connect(this.master);
  }

  /** The input of a channel strip (made on first use). */
  input(key: string | undefined): AudioNode {
    const id = key ?? MixGraph.NONE;
    let strip = this.strips.get(id);
    if (!strip) {
      const ctx = this.ctx;
      const s = channelSettings(this.score, id);
      const fader = ctx.createGain();
      fader.gain.value = dbToGain(s.volume);
      const dry = ctx.createGain();
      dry.gain.value = DRY_LEVEL;
      const send = ctx.createGain();
      send.gain.value = wetLevel(s.reverb, roomAmount(this.score));
      let pan: StereoPannerNode | null = null;
      if (typeof ctx.createStereoPanner === 'function') {
        pan = ctx.createStereoPanner();
        pan.pan.value = s.pan;
        fader.connect(pan);
        pan.connect(dry);
        pan.connect(send);
      } else {
        fader.connect(dry);
        fader.connect(send);
      }
      dry.connect(this.master);
      send.connect(this.reverb);
      strip = { fader, pan, send };
      this.strips.set(id, strip);
    }
    return strip.fader;
  }

  /** Follow changed settings, gliding there so a fader move does not click. */
  update(score: Score): void {
    this.score = score;
    const now = this.ctx.currentTime;
    const glide = (param: AudioParam, value: number) => {
      param.cancelScheduledValues(now);
      param.setTargetAtTime(value, now, GLIDE);
    };
    if (this.masterFader) glide(this.master.gain, dbToGain(masterDb(score)));
    const room = roomAmount(score);
    for (const [id, strip] of this.strips) {
      const s = channelSettings(score, id);
      glide(strip.fader.gain, dbToGain(s.volume));
      if (strip.pan) glide(strip.pan.pan, s.pan);
      glide(strip.send.gain, wetLevel(s.reverb, room));
    }
  }

  disconnect(): void {
    this.master.disconnect();
  }
}
