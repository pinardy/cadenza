/**
 * Microphone input, the thinking: monophonic pitch detection and note segmentation.
 *
 * Pure functions over sample buffers and frames, so they can be tested with made-up sound. The
 * browser side (microphone, AudioWorklet, the score) is in src/state/micInput.ts.
 *
 *  - mpm(): the McLeod pitch method. The normalised square difference function of a window is
 *    found for every lag a pitch in range could have; its first "key maximum" that reaches 90% of
 *    the highest one is the period (parabolic interpolation between samples). Taking the first
 *    such peak, not the highest, is what keeps it from jumping an octave down; the clarity (the
 *    height of the peak, 0 to 1) says how periodic the window is, so noise reads as unpitched.
 *  - analyse(): frames of a whole buffer (pitch, clarity, level), for tests and files.
 *  - NoteTracker: frames in, note-on and note-off out. A note starts when the level is over the
 *    gate and the pitch has held for the shortest note; it ends when the level drops under a lower
 *    gate (hysteresis), when the sound stops being pitched, when another pitch holds for the
 *    shortest note (more than three quarters of a semitone away, so vibrato and scoops stay one
 *    note), or when the level jumps (a new bow or breath on the same note). Pitches go through a
 *    median of the last few frames, with single frames an octave (or a twelfth) out folded back
 *    first, so octave slips never become notes.
 */

/** One analysed slice of sound. `time` is the centre of the window, in seconds. */
export interface PitchFrame {
  time: number;
  /** Hz, or null where the sound is not pitched clearly enough. */
  freq: number | null;
  /** How periodic the window is, 0 to 1. */
  clarity: number;
  /** Root mean square level, 0 to 1. */
  rms: number;
}

export interface DetectOptions {
  /** Lowest and highest pitch looked for, in Hz. */
  minFreq?: number;
  maxFreq?: number;
  /** A key maximum must reach this share of the highest one to be taken (McLeod's k). */
  peakShare?: number;
  /** Windows quieter than this (RMS) are not analysed. */
  silence?: number;
}

export const DETECT_DEFAULTS: Required<DetectOptions> = { minFreq: 60, maxFreq: 1600, peakShare: 0.9, silence: 0.001 };

/** Root mean square level of a buffer. */
export function rmsOf(buf: ArrayLike<number>, from = 0, to = buf.length): number {
  let sum = 0;
  for (let i = from; i < to; i++) sum += buf[i] * buf[i];
  return to > from ? Math.sqrt(sum / (to - from)) : 0;
}

/**
 * The McLeod pitch method on one window. Returns the frequency and clarity, or null when the
 * window is silent or has no peak in range.
 */
export function mpm(buf: ArrayLike<number>, sampleRate: number, opts: DetectOptions = {}): { freq: number; clarity: number } | null {
  const o = { ...DETECT_DEFAULTS, ...opts };
  const n = buf.length;
  if (n < 32) return null;
  // Without DC: a microphone's offset would lift every lag.
  let mean = 0;
  for (let i = 0; i < n; i++) mean += buf[i];
  mean /= n;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) x[i] = buf[i] - mean;
  if (rmsOf(x) < o.silence) return null;

  const minLag = Math.max(2, Math.floor(sampleRate / o.maxFreq));
  const maxLag = Math.min(Math.floor(n / 2), Math.ceil(sampleRate / o.minFreq) + 2);
  if (maxLag <= minLag + 2) return null;
  const nsdf = new Float32Array(maxLag + 1);
  // m(τ) = Σ x[j]² + x[j+τ]², updated as τ grows.
  let m = 0;
  for (let i = 0; i < n; i++) m += 2 * x[i] * x[i];
  for (let tau = 0; tau <= maxLag; tau++) {
    if (tau > 0) m -= x[tau - 1] * x[tau - 1] + x[n - tau] * x[n - tau];
    let r = 0;
    const end = n - tau;
    for (let j = 0; j < end; j++) r += x[j] * x[j + tau];
    nsdf[tau] = m > 0 ? (2 * r) / m : 0;
  }

  // Key maxima: the highest point of each positive stretch after the first zero crossing.
  const peaks: number[] = [];
  let tau = 1;
  while (tau < maxLag && nsdf[tau] > 0) tau++;
  let best = -1;
  for (; tau < maxLag; tau++) {
    if (nsdf[tau] > 0) {
      let top = tau;
      while (tau < maxLag && nsdf[tau] > 0) {
        if (nsdf[tau] > nsdf[top]) top = tau;
        tau++;
      }
      // A stretch cut off by the end of the range is not a peak.
      if (tau >= maxLag && nsdf[maxLag] > 0 && top >= maxLag - 1) break;
      if (top >= minLag) {
        peaks.push(top);
        if (best < 0 || nsdf[top] > nsdf[best]) best = top;
      }
    }
  }
  if (best < 0) return null;
  const cut = o.peakShare * nsdf[best];
  const pick = peaks.find((p) => nsdf[p] >= cut) ?? best;
  // Parabolic interpolation around the peak.
  const a = nsdf[pick - 1];
  const b = nsdf[pick];
  const c = nsdf[pick + 1] ?? b;
  const denom = a - 2 * b + c;
  const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
  const period = pick + Math.max(-0.5, Math.min(0.5, shift));
  const clarity = Math.min(1, b - 0.25 * (a - c) * shift);
  return { freq: sampleRate / period, clarity };
}

export interface AnalyseOptions extends DetectOptions {
  /** Window and hop in samples. */
  frameSize?: number;
  hop?: number;
}

/** Frames of a whole buffer: one window every `hop` samples, timed at the window's centre. */
export function analyse(samples: Float32Array, sampleRate: number, opts: AnalyseOptions = {}): PitchFrame[] {
  const size = opts.frameSize ?? 2048;
  const hop = opts.hop ?? 512;
  const out: PitchFrame[] = [];
  for (let at = 0; at + size <= samples.length; at += hop) {
    const win = samples.subarray(at, at + size);
    out.push(frameOf(win, sampleRate, (at + size / 2) / sampleRate, opts));
  }
  return out;
}

/** One frame from one window. */
export function frameOf(win: Float32Array, sampleRate: number, time: number, opts: DetectOptions = {}): PitchFrame {
  const rms = rmsOf(win);
  const p = mpm(win, sampleRate, opts);
  return { time, freq: p ? p.freq : null, clarity: p ? p.clarity : 0, rms };
}

// --- Pitch names -------------------------------------------------------------------------------

/** MIDI note number (with fraction) of a frequency, for a tuning of A = `refA`. */
export function freqToMidi(freq: number, refA = 440): number {
  return 69 + 12 * Math.log2(freq / refA);
}

export function midiToFreq(midi: number, refA = 440): number {
  return refA * Math.pow(2, (midi - 69) / 12);
}

const NAMES = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];

/** A note's name with its octave (middle C is C4). */
export function midiName(note: number): string {
  return `${NAMES[((note % 12) + 12) % 12]}${Math.floor(note / 12) - 1}`;
}

/** The nearest note and how far off it is, in cents (−50 to 50). */
export function nearestNote(midi: number): { note: number; cents: number } {
  const note = Math.round(midi);
  return { note, cents: Math.round((midi - note) * 100) };
}

/** Lowest and highest tuning reference offered (A = 415 for Baroque pitch, up to 446). */
export const MIN_REF_A = 415;
export const MAX_REF_A = 446;

export function clampRefA(hz: number): number {
  return Number.isFinite(hz) ? Math.max(MIN_REF_A, Math.min(MAX_REF_A, Math.round(hz * 10) / 10)) : 440;
}

// --- Notes from frames -------------------------------------------------------------------------

export interface TrackOptions {
  /** Tuning: the frequency of the A above middle C. */
  refA?: number;
  /** Shortest note (seconds): shorter sounds are let go, and a new pitch must hold this long. */
  minNote?: number;
  /** A note starts above this level (RMS) and ends below `offLevel`. */
  onLevel?: number;
  offLevel?: number;
  /** Frames less clear than this count as unpitched. */
  minClarity?: number;
  /** A note ends after this long (seconds) unpitched or under the off level. */
  release?: number;
  /** Frames in the pitch median. */
  median?: number;
  /** Semitones a new pitch must be from the note's to replace it. */
  hysteresis?: number;
  /** A level this many times the recent lowest starts a new note on the same pitch. */
  onsetRatio?: number;
}

export const TRACK_DEFAULTS: Required<TrackOptions> = {
  refA: 440,
  minNote: 0.06,
  onLevel: 0.01,
  offLevel: 0.005,
  minClarity: 0.8,
  release: 0.05,
  median: 5,
  hysteresis: 0.75,
  onsetRatio: 2.2,
};

export type TrackEvent = { on: true; time: number; note: number } | { on: false; time: number; note: number };

/** A note heard, in seconds. */
export interface HeardNote {
  note: number;
  start: number;
  end: number;
}

/** Fold a pitch an octave (or two, or a twelfth) towards a reference when it is that far off. */
export function foldOctave(midi: number, ref: number): number {
  const d = midi - ref;
  for (const k of [12, 24, 19, -12, -24, -19]) {
    if (Math.abs(d - k) < 0.6) return midi - k;
  }
  return midi;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

interface Run {
  start: number;
  /** Smoothed pitches heard in the run. */
  pitches: number[];
}

/**
 * Frames in, notes out, one frame at a time (as the microphone delivers them). `push` returns the
 * note-ons and note-offs the frame settles; a note-on carries the time the note started, which is
 * up to `minNote` before the frame that confirmed it.
 */
export class NoteTracker {
  readonly opts: Required<TrackOptions>;
  private recent: number[] = [];
  private levels: { time: number; rms: number }[] = [];
  private current: { note: number; start: number } | null = null;
  /** A pitch waiting to hold for the shortest note: the start of a note, or of a change of note. */
  private run: Run | null = null;
  /** When the sound went quiet or unpitched (while a note is held). */
  private quietSince: number | null = null;
  private smoothed: number | null = null;
  private lastTime = 0;

  constructor(opts: TrackOptions = {}) {
    this.opts = { ...TRACK_DEFAULTS, ...opts };
  }

  /** The pitch heard now (smoothed MIDI number with fraction), for a tuner; null when nothing is. */
  reading(): number | null {
    return this.smoothed;
  }

  /** The note held now, if any. */
  holding(): number | null {
    return this.current?.note ?? null;
  }

  push(f: PitchFrame): TrackEvent[] {
    const o = this.opts;
    const out: TrackEvent[] = [];
    this.lastTime = f.time;
    const voiced = f.freq !== null && f.clarity >= o.minClarity && f.rms >= o.offLevel;
    // Energy onset: the level jumps from a recent low (a new bow stroke or breath).
    const window = this.levels.filter((l) => l.time >= f.time - 0.09);
    // Only a dip inside the note held counts (not the gap or the change of note before it).
    const inNote = this.current ? window.filter((l) => l.time > this.current!.start + o.minNote / 2) : window;
    const low = inNote.length ? Math.min(...inNote.map((l) => l.rms)) : f.rms;
    const onset = inNote.length >= 2 && f.rms >= o.onLevel && f.rms >= low * o.onsetRatio;
    this.levels = [...window, { time: f.time, rms: f.rms }];

    if (!voiced) {
      this.recent = [];
      this.smoothed = null;
      this.run = null;
      if (this.current) {
        if (this.quietSince === null) this.quietSince = f.time;
        if (f.time - this.quietSince >= o.release) out.push(this.end(this.quietSince));
      }
      return out;
    }

    const raw = freqToMidi(f.freq!, o.refA);
    const ref = this.recent.length ? median(this.recent) : this.current?.note;
    const folded = ref !== undefined ? foldOctave(raw, ref) : raw;
    this.recent = [...this.recent, folded].slice(-o.median);
    const pitch = median(this.recent);
    this.smoothed = pitch;

    if (this.current) {
      const loud = f.rms >= o.offLevel;
      if (!loud) {
        if (this.quietSince === null) this.quietSince = f.time;
        if (f.time - this.quietSince >= o.release) out.push(this.end(this.quietSince));
        return out;
      }
      this.quietSince = null;
      if (onset && this.current.start < f.time - o.minNote) {
        // A new attack: the note ends here and whatever follows must hold to count.
        out.push(this.end(f.time));
        this.recent = [raw];
        this.smoothed = raw;
        this.run = { start: f.time, pitches: [raw] };
        return out;
      }
      if (Math.abs(pitch - this.current.note) > o.hysteresis) {
        // Another pitch: it must hold for the shortest note before the note changes.
        if (!this.run || Math.abs(pitch - median(this.run.pitches)) > o.hysteresis) this.run = { start: f.time, pitches: [] };
        this.run.pitches.push(pitch);
        if (f.time - this.run.start >= o.minNote) {
          const note = Math.round(median(this.run.pitches));
          const start = this.run.start;
          out.push(this.end(start));
          this.current = { note, start };
          out.push({ on: true, time: start, note });
        }
      } else {
        this.run = null;
      }
      return out;
    }

    // No note held: one starts once a pitch over the gate holds for the shortest note.
    if (f.rms < o.onLevel && !this.run) return out;
    if (!this.run || Math.abs(pitch - median(this.run.pitches)) > o.hysteresis) this.run = { start: f.time, pitches: [] };
    this.run.pitches.push(pitch);
    if (f.time - this.run.start >= o.minNote) {
      const note = Math.round(median(this.run.pitches));
      this.current = { note, start: this.run.start };
      this.run = null;
      this.quietSince = null;
      out.push({ on: true, time: this.current.start, note });
    }
    return out;
  }

  /** End the note held (at `time`, or the last frame's time). */
  flush(time = this.lastTime): TrackEvent[] {
    this.run = null;
    this.recent = [];
    this.smoothed = null;
    return this.current ? [this.end(time)] : [];
  }

  private end(time: number): TrackEvent {
    const cur = this.current!;
    this.current = null;
    this.quietSince = null;
    return { on: false, time: Math.max(time, cur.start), note: cur.note };
  }
}

/** Every note in a run of frames. */
export function segment(frames: PitchFrame[], opts: TrackOptions = {}): HeardNote[] {
  const t = new NoteTracker(opts);
  const events: TrackEvent[] = [];
  for (const f of frames) events.push(...t.push(f));
  events.push(...t.flush(frames.length ? frames[frames.length - 1].time : 0));
  return pairHeard(events);
}

/** Note-ons and note-offs as notes. */
export function pairHeard(events: TrackEvent[]): HeardNote[] {
  const out: HeardNote[] = [];
  let open: TrackEvent | null = null;
  for (const e of events) {
    if (e.on) {
      if (open) out.push({ note: open.note, start: open.time, end: e.time });
      open = e;
    } else if (open) {
      out.push({ note: open.note, start: open.time, end: e.time });
      open = null;
    }
  }
  return out;
}

/**
 * Notes heard as the live recorder's note-ons and note-offs (io/recording.ts TakeEvent), with
 * `offset` seconds taken off every time (the take's first downbeat).
 */
export function heardToTakeEvents(notes: HeardNote[], offset = 0): { time: number; note: number; on: boolean; vel?: number }[] {
  return notes.flatMap((n) => [
    { time: n.start - offset, note: n.note, on: true, vel: 80 },
    { time: n.end - offset, note: n.note, on: false },
  ]);
}
