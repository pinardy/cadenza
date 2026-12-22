/**
 * Playback with sampled instruments (downloaded once, then offline) or a small built-in Web Audio
 * synth, which also covers any instrument whose sounds have not arrived yet.
 */
import { instrumentById } from '../model/instruments';
import { drumKit } from '../model/percussion';
import type { Pitch, Score } from '../model/types';
import { DEFAULT_PRACTICE, practicePlan, type PlayPlan, type PracticeSettings } from './practice';
import { Synth, impulseResponse } from './synth';
import { liveSampler, prepareCachedInstrument, prepareInstrument, prepareScore } from './sounds';
import { MixGraph } from './mixer';
import { DEFAULT_CLICK_SOUND, DEFAULT_CLICK_VOLUME, type ClickSound } from './clickSounds';
import { soundingKey, type PlayPosition } from './timeline';

// The timeline the player plays is built in timeline.ts; its names stay importable from here.
export * from './timeline';

// --- Playback ----------------------------------------------------------------------------------
// The instruments live in synth.ts; practice settings (speed, loop, metronome) in practice.ts.

/** How far ahead notes are handed to the audio clock, in seconds. */
const LOOKAHEAD = 1.2;
/** Longer than any output takes to sound, wireless headphones included. */
const MAX_OUTPUT_DELAY_MS = 500;
/** How often the scheduler tops up, in milliseconds. */
const PUMP_MS = 100;
/** How long the audio clock may take to start (wireless headphones can need a second or two), in milliseconds. */
const START_LIMIT_MS = 4000;

/** What to tell the user when the sound could not start. */
export const SOUND_FAILED = 'The sound could not start. Check that speakers or headphones are connected, then try again.';

class Player {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private synth: Synth | null = null;
  private bus: GainNode | null = null;
  // --- Playback mix: this playback's channel strips, and the reverb's impulse response ---
  private mix: MixGraph | null = null;
  private impulse: AudioBuffer | null = null;
  private timer: number | null = null;
  /** The metronome's sound and volume (changed live, without restarting playback). */
  private clickSound: ClickSound = DEFAULT_CLICK_SOUND;
  private clickVolume = DEFAULT_CLICK_VOLUME;
  private raf: number | null = null;
  playing = false;
  /**
   * After the sound failed to start: the sample rate to try next. Firefox goes on failing at a rate
   * that failed once for as long as the page is open, even with a device connected since; at another it starts.
   */
  private retryRate: number | null = null;

  /** `wake`: resume a suspended context (only from a key press or click, where browsers allow it at once). */
  private ensure(wake = true): { ctx: AudioContext; synth: Synth } {
    if (!this.ctx) {
      const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = this.retryRate ? new Ctor({ sampleRate: this.retryRate }) : new Ctor();
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -16;
      comp.ratio.value = 5;
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.9;
      this.master.connect(comp).connect(this.ctx.destination);
      this.synth = new Synth(this.ctx, this.master);
      this.synth.sampler = liveSampler();
    }
    // A resume browsers hold back (Firefox, outside a click) is rejected when the page goes away: not an error.
    if (wake && this.ctx.state === 'suspended') this.ctx.resume().catch(() => undefined);
    return { ctx: this.ctx, synth: this.synth as Synth };
  }

  /**
   * Get ready to audition an instrument, at an idle moment rather than on the first keypress: build
   * the audio graph (the reverb alone takes tens of milliseconds) and decode the instrument's sounds
   * if they are already downloaded. Returns false when it is too early to (no click or key yet:
   * browsers do not let audio start before one), so the caller can ask again later.
   */
  warm(instrumentId: string): boolean {
    if (typeof window === 'undefined' || typeof navigator === 'undefined' || !navigator.userActivation?.hasBeenActive) return false;
    const run = () => {
      try {
        // Built but not resumed: the first note resumes it, from its key press.
        this.ensure(false);
        void prepareCachedInstrument(instrumentId).catch(() => undefined);
      } catch {
        // Audio is optional feedback.
      }
    };
    if (window.requestIdleCallback) window.requestIdleCallback(run, { timeout: 2000 });
    else window.setTimeout(run, 200);
    return true;
  }

  /** Let audio start: from a click, before waiting for something (a permission) that outlasts it. */
  wake(): void {
    try {
      this.ensure();
    } catch {
      // Whatever plays next says what is wrong.
    }
  }

  /** Sound a note or chord once, as feedback while writing. */
  audition(pitches: Pitch[], instrumentId: string): void {
    if (this.playing || !pitches.length) return;
    try {
      const { ctx, synth } = this.ensure();
      const timbre = instrumentById(instrumentId).timbre;
      prepareInstrument(instrumentId);
      const kit = drumKit(instrumentId);
      for (const p of pitches) synth.play({ time: 0, dur: 0.32, midi: soundingKey(p, kit), timbre, gain: 1, instrument: instrumentId }, ctx.currentTime + 0.01);
    } catch {
      // Audio is optional feedback; never block editing over it.
    }
  }

  /**
   * Play from a bar. With practice settings, plays slower or faster, loops a run of bars, clicks a
   * metronome and counts in, all on one look-ahead scheduler. Pause and resume: with `fromTick`, starts
   * at that point of the bar, even inside a loop (the first pass skips what comes before it).
   *
   * `onEnd` is told `failed` when the sound never started (no sound device, or the browser refuses
   * one): say SOUND_FAILED. The next play then starts afresh, so it works once a device is there.
   */
  play(score: Score, fromMeasure: number, onPosition: (p: PlayPosition) => void, onEnd: (failed?: boolean) => void, settings?: PracticeSettings, fromTick?: number): void {
    this.stop();
    const fail = () => {
      this.stop();
      this.drop();
      onEnd(true);
    };
    let ready: ReturnType<Player['ensure']>;
    try {
      ready = this.ensure();
    } catch {
      // Told a moment later, as when it goes wrong further on: callers are still setting up. stop() cancels it.
      this.playing = true;
      this.timer = window.setTimeout(fail);
      return;
    }
    const { ctx, synth } = ready;
    // Sampled sounds: start fetching this score's packs; the synth covers until each one is ready.
    prepareScore(score);
    const plan: PlayPlan = practicePlan(score, fromMeasure, settings ?? DEFAULT_PRACTICE);
    this.setClick(settings?.clickSound, settings?.clickVolume);
    const bus = ctx.createGain();
    bus.connect(this.master as GainNode);
    this.bus = bus;
    // Playback mix: notes go through their instrument's channel strip; clicks stay dry and unmixed.
    this.impulse ??= impulseResponse(ctx);
    const mix = new MixGraph(ctx, bus, this.impulse, score);
    this.mix = mix;
    synth.reset();
    this.playing = true;

    // Pause and resume: how far into the plan to start (0 at the start of the bar).
    const offset = fromTick === undefined ? 0 : resumeOffset(plan, fromMeasure, fromTick);
    // Time 0 of the music, after the count-in (before now when resuming part-way into a bar).
    const start = ctx.currentTime + 0.12 + plan.preroll;
    const t0 = start - offset;
    // --- Live recording: remember time 0 on the audio clock (see musicStart()).
    this.musicT0 = t0;
    const length = plan.total;
    const looping = plan.loop && length > 0.05;
    const clickLate = (at: number) => at >= ctx.currentTime - 0.01;

    for (const c of plan.countIn) synth.click(start - plan.preroll + c.time, c.accent, bus, this.clickSound, this.clickVolume);

    // One cursor per stream; a pass is one run through the music (one loop).
    let pass = 0;
    let nextNote = skipTo(plan.notes, offset);
    let nextClick = skipTo(plan.clicks, offset);
    const pump = () => {
      if (this.bus !== bus) return;
      const horizon = ctx.currentTime + LOOKAHEAD;
      for (;;) {
        const base = t0 + pass * length;
        while (nextNote < plan.notes.length && base + plan.notes[nextNote].time < horizon) {
          const n = plan.notes[nextNote++];
          synth.play(n, Math.max(ctx.currentTime, base + n.time), mix.input(n.channel));
        }
        while (nextClick < plan.clicks.length && base + plan.clicks[nextClick].time < horizon) {
          const c = plan.clicks[nextClick++];
          if (clickLate(base + c.time)) synth.click(Math.max(ctx.currentTime, base + c.time), c.accent, bus, this.clickSound, this.clickVolume);
        }
        // Move on to the next pass only once this one is fully scheduled and the next starts in view.
        if (looping && nextNote >= plan.notes.length && nextClick >= plan.clicks.length && base + length < horizon) {
          pass++;
          nextNote = 0;
          nextClick = 0;
          continue;
        }
        break;
      }
    };
    pump();
    // The clock stands still until the sound device runs; with none it never moves (Firefox).
    const stood = ctx.currentTime;
    let waited: number | null = 0;
    this.timer = window.setInterval(() => {
      if (waited !== null) {
        if (ctx.currentTime !== stood) waited = null;
        else if (!document.hidden) waited += PUMP_MS;
        if (waited !== null && waited >= START_LIMIT_MS) {
          fail();
          return;
        }
      }
      pump();
    }, PUMP_MS);

    let shownPass = -1;
    let nextPos = 0;
    const frame = () => {
      if (!this.playing || this.bus !== bus) return;
      const elapsed = ctx.currentTime - t0;
      if (elapsed >= 0) {
        const p = looping ? Math.floor(elapsed / length) : 0;
        const now = looping ? elapsed - p * length : elapsed;
        if (p !== shownPass) {
          shownPass = p;
          nextPos = 0;
        }
        let latest: PlayPosition | null = null;
        while (nextPos < plan.positions.length && plan.positions[nextPos].time <= now) latest = plan.positions[nextPos++];
        if (latest) onPosition(latest);
        if (!looping && now > length + 0.25) {
          this.stop();
          onEnd();
          return;
        }
      }
      this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  // --- Live recording ------------------------------------------------------------------------
  private musicT0: number | null = null;

  /**
   * When the music's time 0 is heard, in performance.now() milliseconds (the clock MIDI and key
   * events are stamped with); null when not playing. Read from the audio output's own timestamp
   * once the audio is running, since the audio clock can take a moment to start.
   */
  musicStart(): number | null {
    const ctx = this.ctx;
    if (!ctx || this.musicT0 === null) return null;
    const now = performance.now();
    const reported = (ctx as AudioContext & { outputLatency?: number }).outputLatency ?? ctx.baseLatency ?? 0;
    const byClock = now + (this.musicT0 - ctx.currentTime + (Number.isFinite(reported) ? reported : 0)) * 1000;
    const ts = typeof ctx.getOutputTimestamp === 'function' ? ctx.getOutputTimestamp() : null;
    if (!ts?.performanceTime || ts.contextTime === undefined || ts.performanceTime < 0) return byClock;
    const byTimestamp = ts.performanceTime + (this.musicT0 - ts.contextTime) * 1000;
    // WebKit's timestamp is out by as long as the audio has been running. The two ways differ by the
    // delay of the output at most, so where they are further apart the clock is right.
    return Math.abs(byTimestamp - byClock) < MAX_OUTPUT_DELAY_MS ? byTimestamp : byClock;
  }

  /** Sound a key played while recording (playback may be running): a short note on the part's instrument. */
  liveNote(note: number, instrumentId: string, dur = 0.45): void {
    try {
      const { ctx, synth } = this.ensure();
      const timbre = instrumentById(instrumentId).timbre;
      synth.play({ time: 0, dur, midi: note, timbre, gain: 1, instrument: instrumentId }, ctx.currentTime + 0.005);
    } catch {
      // Feedback only.
    }
  }

  /** The metronome's sound and volume, for clicks from now on. */
  setClick(sound: ClickSound = DEFAULT_CLICK_SOUND, volume = DEFAULT_CLICK_VOLUME): void {
    this.clickSound = sound;
    this.clickVolume = volume;
  }

  /** Hear a metronome sound once: a downbeat, then a beat. Not while playing (the click is heard there). */
  previewClick(sound: ClickSound, volume = DEFAULT_CLICK_VOLUME): void {
    if (this.playing) return;
    try {
      const { ctx, synth } = this.ensure();
      const at = ctx.currentTime + 0.02;
      // Dry, as in playback.
      const dest = this.master as GainNode;
      synth.click(at, true, dest, sound, volume);
      synth.click(at + 0.4, false, dest, sound, volume);
    } catch {
      // Feedback only.
    }
  }

  /** Playback mix: follow new fader, pan and reverb settings while playing. */
  updateMix(score: Score): void {
    this.mix?.update(score);
  }

  stop(): void {
    this.musicT0 = null;
    this.playing = false;
    if (this.timer !== null) window.clearInterval(this.timer);
    if (this.raf !== null) cancelAnimationFrame(this.raf);
    this.timer = null;
    this.raf = null;
    if (this.bus && this.ctx) {
      const bus = this.bus;
      bus.gain.cancelScheduledValues(this.ctx.currentTime);
      bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.02);
      const mix = this.mix;
      window.setTimeout(() => {
        bus.disconnect();
        mix?.disconnect();
      }, 200);
    }
    this.bus = null;
    this.mix = null;
    this.synth?.reset();
  }

  /** Let go of an audio context that will not run: the next sound makes a new one. */
  private drop(): void {
    if (this.ctx) this.retryRate = this.ctx.sampleRate - 100;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.master = null;
    this.synth = null;
    this.impulse = null;
  }
}

export const player = new Player();

// --- Pause and resume ---

/** Seconds into a plan where bar `measureIdx` reaches `tick` (its first time through); 0 when not found. */
export function resumeOffset(plan: Pick<PlayPlan, 'positions'>, measureIdx: number, tick: number): number {
  const at = plan.positions.find((p) => p.measureIdx === measureIdx && p.tick >= tick);
  return at && at.time > 0 ? at.time : 0;
}

/** Index of the first item at or after `time` (items in time order; a feel nudge a little early still counts). */
function skipTo(items: { time: number }[], time: number): number {
  if (time <= 0) return 0;
  const i = items.findIndex((n) => n.time >= time - 0.03);
  return i < 0 ? items.length : i;
}
