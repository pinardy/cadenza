/**
 * What the mix's compressor did, moment by moment, as a curve that can be applied to each stem.
 *
 * Squeezing the stems one by one would not add up to the mix: a compressor answers to everything it
 * hears together. But at any moment it only turns the whole mix up or down by one factor, the same for
 * left and right. So the factor is worked out by comparing the mix before and after the compressor,
 * and every stem is turned up and down by the same curve. Pure.
 */

/** Frames between the points of the curve; it runs straight between them. */
export const CURVE_STEP = 32;

/** Holds the curve steady where the mix is too quiet to tell (about -80 dB and below). */
const STEADY = 1e-7;

/**
 * Fits the curve to the mix before and after the compressor: least squares over points joined by
 * straight lines. Feed it with add(), in runs as long as suits the caller, then solve().
 */
export class GainFit {
  // The normal equations: a symmetric matrix with one band beside the diagonal, and the right side.
  private diag: Float64Array;
  private side: Float64Array;
  private rhs: Float64Array;

  /** `latency`: how many frames the compressor delays the sound. */
  constructor(
    frames: number,
    private latency: number,
  ) {
    const points = Math.floor(frames / CURVE_STEP) + 2;
    this.diag = new Float64Array(points);
    this.side = new Float64Array(points);
    this.rhs = new Float64Array(points);
  }

  /** Take in frames `from` up to `to` of the two signals. */
  add(before: Float32Array, after: Float32Array, from: number, to: number): void {
    const { diag, side, rhs, latency } = this;
    for (let i = Math.max(from, latency); i < to; i++) {
      const x = before[i - latency];
      if (x === 0) continue;
      const y = after[i];
      const p = Math.floor(i / CURVE_STEP);
      const t = (i - p * CURVE_STEP) / CURVE_STEP;
      const a = (1 - t) * x;
      const b = t * x;
      diag[p] += a * a;
      diag[p + 1] += b * b;
      side[p] += a * b;
      rhs[p] += a * y;
      rhs[p + 1] += b * y;
    }
  }

  /** The gain at every CURVE_STEP frames. */
  solve(): Float32Array {
    const { diag, side, rhs } = this;
    const n = diag.length;
    // Neighbours pull gently together, which carries the curve across silences.
    for (let i = 0; i < n; i++) {
      diag[i] += STEADY * (i === 0 || i === n - 1 ? 1 : 2) + STEADY * 1e-6;
      rhs[i] += STEADY * 1e-6;
      if (i < n - 1) side[i] -= STEADY;
    }
    // Solved in one sweep down and one back up (the Thomas algorithm).
    for (let i = 1; i < n; i++) {
      const k = side[i - 1] / diag[i - 1];
      diag[i] -= k * side[i - 1];
      rhs[i] -= k * rhs[i - 1];
    }
    const out = new Float32Array(n);
    let next = 0;
    for (let i = n - 1; i >= 0; i--) {
      next = (rhs[i] - (i < n - 1 ? side[i] * next : 0)) / diag[i];
      out[i] = next;
    }
    return out;
  }
}

/** Turn frames `from` up to `to` up and down by the curve, times `scale`. */
export function applyGain(channel: Float32Array, curve: Float32Array, scale: number, from: number, to: number): void {
  for (let i = from; i < to; i++) {
    const p = Math.floor(i / CURVE_STEP);
    const t = (i - p * CURVE_STEP) / CURVE_STEP;
    channel[i] *= (curve[p] * (1 - t) + curve[p + 1] * t) * scale;
  }
}
