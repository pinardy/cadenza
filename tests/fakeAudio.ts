/** Just enough Web Audio for the player and the microphone, on a clock the test moves (or leaves standing still). */

type Tap = { onaudioprocess: ((e: unknown) => void) | null };

export class FakeAudioContext {
  static made: FakeAudioContext[] = [];
  /** Whether the next context has a sound device: without one it stays suspended, as in Firefox. */
  static device = true;
  /** Set to throw from the constructor. */
  static refuse = false;

  state: AudioContextState = 'suspended';
  currentTime = 0;
  sampleRate = 44_100;
  destination = this.node();
  taps: Tap[] = [];
  private device = FakeAudioContext.device;

  constructor(options?: AudioContextOptions) {
    if (options?.sampleRate) this.sampleRate = options.sampleRate;
    if (FakeAudioContext.refuse) throw new Error('No audio here');
    FakeAudioContext.made.push(this);
  }

  resume(): Promise<void> {
    if (!this.device) return new Promise(() => undefined);
    this.state = 'running';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }
  /** Let the audio run for some seconds. */
  run(seconds: number): void {
    if (this.state === 'running') this.currentTime += seconds;
  }
  /** Sound arriving at the microphone's tap, in the chunks a browser hands over; the clock moves with it. */
  hear(samples: Float32Array, chunk = 1024): void {
    for (let i = 0; i + chunk <= samples.length; i += chunk) {
      const part = samples.slice(i, i + chunk);
      this.currentTime += chunk / this.sampleRate;
      for (const t of this.taps) t.onaudioprocess?.({ inputBuffer: { getChannelData: () => part }, playbackTime: this.currentTime });
    }
  }

  private param() {
    const p = { value: 0 };
    const chain = () => p;
    return Object.assign(p, { setValueAtTime: chain, linearRampToValueAtTime: chain, exponentialRampToValueAtTime: chain, setTargetAtTime: chain, cancelScheduledValues: chain });
  }
  private node() {
    const names = ['gain', 'frequency', 'detune', 'Q', 'playbackRate', 'pan', 'threshold', 'ratio', 'knee', 'attack', 'release', 'delayTime'];
    return {
      ...Object.fromEntries(names.map((n) => [n, this.param()])),
      connect: (to: unknown) => to,
      disconnect() {},
      start() {},
      stop() {},
    };
  }
  createGain = () => this.node();
  createOscillator = () => ({ ...this.node(), setPeriodicWave() {} });
  createBiquadFilter = () => this.node();
  createConvolver = () => this.node();
  createDynamicsCompressor = () => this.node();
  createStereoPanner = () => this.node();
  createBufferSource = () => this.node();
  createMediaStreamSource = () => this.node();
  createPeriodicWave = () => ({});
  createBuffer = (_channels: number, length: number, rate: number) => ({ length, duration: length / rate, getChannelData: () => new Float32Array(length) });
  createScriptProcessor = () => {
    const tap = Object.assign(this.node(), { onaudioprocess: null });
    this.taps.push(tap);
    return tap;
  };
}

/** Fresh settings, for beforeEach. */
export function resetFakeAudio(): void {
  FakeAudioContext.made = [];
  FakeAudioContext.device = true;
  FakeAudioContext.refuse = false;
}
