/**
 * Sampled instruments: the manifest of sample packs, which pack and sample a note plays, and a
 * bank that downloads and decodes packs on demand. Pure logic with fetching and decoding handed
 * in, so it runs in tests; the browser wiring (Cache Storage, settings, the shared bank) is in sounds.ts.
 *
 * A pack is a handful of recordings of one instrument (every minor third or so). A note plays the
 * nearest recording, sped up or slowed down by playbackRate to reach its pitch.
 */

export type PackKind = 'struck' | 'sustained';

export interface SampleEntry {
  midi: number;
  /** Path under the manifest's base, e.g. `violin/67.mp3`. */
  file: string;
  bytes: number;
}

export interface PackEntry {
  id: string;
  label: string;
  /** struck: rings and dies away; sustained: the steady middle loops for long notes. */
  kind: PackKind;
  samples: SampleEntry[];
}

export interface SoundManifest {
  version: 1;
  /** Folder of the pack files, relative to the app. */
  base: string;
  packs: PackEntry[];
}

/** Check and tidy a manifest. Bad entries are dropped rather than failing the whole set. */
export function parseManifest(raw: unknown): SoundManifest {
  const empty: SoundManifest = { version: 1, base: 'sounds/', packs: [] };
  if (!raw || typeof raw !== 'object') return empty;
  const r = raw as Record<string, unknown>;
  if (r.version !== 1 || !Array.isArray(r.packs)) return empty;
  const base = typeof r.base === 'string' ? (r.base.endsWith('/') || !r.base ? r.base : `${r.base}/`) : 'sounds/';
  const packs: PackEntry[] = [];
  for (const p of r.packs as unknown[]) {
    if (!p || typeof p !== 'object') continue;
    const e = p as Record<string, unknown>;
    if (typeof e.id !== 'string' || !e.id || !Array.isArray(e.samples)) continue;
    const samples: SampleEntry[] = [];
    for (const s of e.samples as unknown[]) {
      const x = s as Record<string, unknown> | null;
      if (!x || typeof x.file !== 'string' || !Number.isFinite(x.midi)) continue;
      const midi = Math.round(x.midi as number);
      if (midi < 0 || midi > 127) continue;
      samples.push({ midi, file: x.file, bytes: Number.isFinite(x.bytes) ? Math.max(0, x.bytes as number) : 0 });
    }
    if (!samples.length) continue;
    samples.sort((a, b) => a.midi - b.midi);
    packs.push({
      id: e.id,
      label: typeof e.label === 'string' ? e.label : e.id,
      kind: e.kind === 'struck' ? 'struck' : 'sustained',
      samples,
    });
  }
  return { version: 1, base, packs };
}

// --- Which pack an instrument plays ------------------------------------------------------------

/** App instrument id → sample pack id. Instruments not listed play the built-in synth. */
export const INSTRUMENT_PACKS: Record<string, string> = {
  violin: 'violin',
  viola: 'viola',
  cello: 'cello',
  'double-bass': 'contrabass',
  piccolo: 'piccolo',
  flute: 'flute',
  oboe: 'oboe',
  'cor-anglais': 'cor-anglais',
  clarinet: 'clarinet',
  'clarinet-a': 'clarinet',
  'bass-clarinet': 'clarinet',
  bassoon: 'bassoon',
  'alto-sax': 'alto-sax',
  'tenor-sax': 'tenor-sax',
  'baritone-sax': 'baritone-sax',
  horn: 'horn',
  'trumpet-bb': 'trumpet',
  trumpet: 'trumpet',
  trombone: 'trombone',
  piano: 'piano',
  guitar: 'guitar',
  soprano: 'choir',
  'alto-voice': 'choir',
  'tenor-voice': 'choir',
  'bass-voice': 'choir',
  // --- More instruments (some share a pack: see scripts/sounds.mjs) ---
  'string-section': 'strings',
  harp: 'harp',
  'alto-flute': 'flute',
  recorder: 'flute',
  contrabassoon: 'bassoon',
  'soprano-sax': 'soprano-sax',
  harmonica: 'harmonica',
  cornet: 'trumpet',
  flugelhorn: 'trumpet',
  'bass-trombone': 'trombone',
  euphonium: 'tuba',
  tuba: 'tuba',
  organ: 'organ',
  harpsichord: 'harpsichord',
  'electric-piano': 'electric-piano',
  celesta: 'electric-piano',
  accordion: 'accordion',
  'steel-guitar': 'steel-guitar',
  'electric-guitar': 'electric-guitar',
  'jazz-guitar': 'jazz-guitar',
  'distortion-guitar': 'distortion-guitar',
  ukulele: 'guitar',
  'bass-guitar': 'bass-guitar',
  'upright-bass': 'upright-bass',
  'mezzo-soprano': 'choir',
  'baritone-voice': 'choir',
  choir: 'voices-ooh',
  xylophone: 'marimba',
  vibraphone: 'electric-piano',
  marimba: 'marimba',
  timpani: 'timpani',
  'synth-pad': 'synth-pad',
  'synth-lead': 'synth-lead',
};

/** Bowed strings that switch to the pizzicato pack when plucked. */
const BOWED = new Set(['violin', 'viola', 'cello', 'double-bass']);
export const PIZZ_PACK = 'pizzicato';

/** The pack a note plays with, or null for the built-in synth. */
export function packFor(instrument: string | undefined, pizz?: boolean): string | null {
  if (!instrument) return null;
  if (pizz && BOWED.has(instrument)) return PIZZ_PACK;
  return INSTRUMENT_PACKS[instrument] ?? null;
}

/** The packs an instrument may need: its own and, for bowed strings, the pizzicato pack. */
export function packsForInstrument(instrument: string): string[] {
  const own = INSTRUMENT_PACKS[instrument];
  if (!own) return [];
  return BOWED.has(instrument) ? [own, PIZZ_PACK] : [own];
}

/** Every pack the given instruments need, in order, without repeats. */
export function packsForInstruments(instruments: string[]): string[] {
  return [...new Set(instruments.flatMap(packsForInstrument))];
}

/** The recording nearest a note (the lower one on a tie) and the playback rate that tunes it. */
export function nearestSample<T extends { midi: number }>(samples: T[], midi: number): { sample: T; rate: number } | null {
  if (!samples.length) return null;
  let best = samples[0];
  for (const s of samples) if (Math.abs(s.midi - midi) < Math.abs(best.midi - midi)) best = s;
  return { sample: best, rate: 2 ** ((midi - best.midi) / 12) };
}

// --- Preparing decoded recordings --------------------------------------------------------------

/** What the sampler needs to know about one decoded recording. */
export interface Recording {
  midi: number;
  buffer: AudioBuffer;
  /** Scales the recording to a common peak level. */
  gain: number;
  /** Seconds of silence before the sound starts. */
  offset: number;
  /** Sustained recordings: the looped stretch, in seconds. */
  loop?: { start: number; end: number };
}

/** Peak level and the start of the sound (first sample above a small threshold). */
export function analyse(channels: Float32Array[], sampleRate: number): { peak: number; offset: number } {
  let peak = 0;
  for (const data of channels) for (let i = 0; i < data.length; i++) peak = Math.max(peak, Math.abs(data[i]));
  let first = Infinity;
  const threshold = peak * 0.02;
  for (const data of channels) {
    for (let i = 0; i < data.length && i < first; i++) {
      if (Math.abs(data[i]) > threshold) {
        first = i;
        break;
      }
    }
  }
  const offset = Number.isFinite(first) ? Math.min(0.1, first / sampleRate) : 0;
  return { peak, offset };
}

/**
 * Make the steady middle of a sustained recording loop smoothly: the stretch before the loop end
 * is crossfaded (equal power) into the stretch before the loop start, so jumping from the end back
 * to the start is seamless. Changes the channel data in place; returns the loop in seconds, or
 * null when the recording is too short to loop.
 */
export function bakeLoop(channels: Float32Array[], sampleRate: number): { start: number; end: number } | null {
  const length = channels[0]?.length ?? 0;
  const seconds = length / sampleRate;
  if (seconds < 1) return null;
  // Skip the attack; stop short of any fade at the very end.
  const start = Math.round(Math.min(0.6, seconds * 0.25) * sampleRate);
  const end = Math.round((seconds - Math.min(0.12, seconds * 0.04)) * sampleRate);
  const fade = Math.min(Math.round(0.2 * sampleRate), Math.floor((end - start) / 3), start);
  if (fade < 16) return null;
  for (const data of channels) {
    for (let i = 0; i < fade; i++) {
      const t = (i + 1) / fade;
      const a = Math.cos((t * Math.PI) / 2);
      const b = Math.sin((t * Math.PI) / 2);
      data[end - fade + i] = data[end - fade + i] * a + data[start - fade + i] * b;
    }
  }
  return { start: start / sampleRate, end: end / sampleRate };
}

/** Turn a decoded buffer into a recording: level, start offset and (sustained) loop. */
export function prepareRecording(midi: number, buffer: AudioBuffer, kind: PackKind): Recording {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, ch) => buffer.getChannelData(ch));
  const { peak, offset } = analyse(channels, buffer.sampleRate);
  const rec: Recording = { midi, buffer, gain: peak > 0.001 ? 0.9 / peak : 1, offset };
  if (kind === 'sustained') {
    const loop = bakeLoop(channels, buffer.sampleRate);
    if (loop) rec.loop = loop;
  }
  return rec;
}

// --- The bank: downloading and decoding packs --------------------------------------------------

export type PackState = 'idle' | 'downloading' | 'ready' | 'failed';

export interface PackStatus {
  state: PackState;
  /** Bytes downloaded so far (or all of them once ready). */
  loaded: number;
  total: number;
  /** Already in the offline cache (no download needed), though maybe not decoded yet. */
  cached: boolean;
  error?: string;
}

export interface BankIO {
  /** Fetch one file's bytes (from the cache when it is there). */
  fetch(url: string): Promise<ArrayBuffer>;
  decode(data: ArrayBuffer): Promise<AudioBuffer>;
  /** Resolve a manifest path to a URL. */
  url(path: string): string;
}

/** How many files of a pack are fetched at once. */
const PARALLEL = 6;

/**
 * How much decoded sound the bank holds before it lets go of packs nobody has used lately, in
 * bytes. A decoded pack is 5 to 17 MB (mono, 32-bit, 44.1 kHz), so this is a dozen or so
 * instruments; all forty would be about 365 MB.
 */
export const DECODED_BUDGET = 128 * 1024 * 1024;

/** Bytes of sample data a decoded buffer holds. */
function bufferBytes(buffer: AudioBuffer): number {
  return buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
}

export class SampleBank {
  private status = new Map<string, PackStatus>();
  private recordings = new Map<string, Recording[]>();
  private pending = new Map<string, Promise<boolean>>();
  private listeners = new Set<() => void>();
  // --- The decoded packs are a bounded cache: least recently used go first, the kept ones never ---
  /** Decoded bytes per ready pack. */
  private bytes = new Map<string, number>();
  /** When each pack was last asked for (a counter, not a clock). */
  private used = new Map<string, number>();
  private clock = 0;
  /** Packs that are never let go: what the score being played or exported needs. */
  private kept = new Set<string>();
  /** Milliseconds spent decoding, per pack (for diagnostics). */
  readonly decodeMs = new Map<string, number>();

  constructor(
    readonly manifest: SoundManifest,
    private io: BankIO,
    /** Decoded bytes to hold before letting go of unused packs (see DECODED_BUDGET). */
    private budget = DECODED_BUDGET,
  ) {}

  pack(id: string): PackEntry | undefined {
    return this.manifest.packs.find((p) => p.id === id);
  }

  has(id: string): boolean {
    return !!this.pack(id);
  }

  /** Total size of a pack in bytes. */
  size(id: string): number {
    return this.pack(id)?.samples.reduce((sum, s) => sum + s.bytes, 0) ?? 0;
  }

  statusOf(id: string): PackStatus {
    return this.status.get(id) ?? { state: 'idle', loaded: 0, total: this.size(id), cached: false };
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private set(id: string, patch: Partial<PackStatus>): void {
    this.status.set(id, { ...this.statusOf(id), ...patch });
    for (const fn of this.listeners) fn();
  }

  /** Note packs found in the offline cache, so the list can say they need no download. */
  markCached(ids: string[]): void {
    for (const id of ids) if (this.has(id) && !this.statusOf(id).cached) this.set(id, { cached: true });
  }

  isReady(id: string): boolean {
    return this.statusOf(id).state === 'ready';
  }

  /** The recording and playback rate for a note, once its pack is ready. */
  voice(id: string, midi: number): { recording: Recording; rate: number; kind: PackKind } | null {
    const recs = this.recordings.get(id);
    const pack = this.pack(id);
    if (!recs || !pack) return null;
    this.used.set(id, ++this.clock);
    const hit = nearestSample(recs, midi);
    return hit ? { recording: hit.sample, rate: hit.rate, kind: pack.kind } : null;
  }

  /**
   * Download and decode a pack. Resolves true once it is ready, false if it failed (playback then
   * stays on the built-in synth). Calling again while downloading joins the same download; after a
   * failure it tries again.
   */
  load(id: string): Promise<boolean> {
    const pack = this.pack(id);
    if (!pack) return Promise.resolve(false);
    if (this.isReady(id)) return Promise.resolve(true);
    const running = this.pending.get(id);
    if (running) return running;
    const job = this.run(pack).finally(() => this.pending.delete(id));
    this.pending.set(id, job);
    return job;
  }

  private async run(pack: PackEntry): Promise<boolean> {
    const total = this.size(pack.id);
    this.set(pack.id, { state: 'downloading', loaded: 0, total, error: undefined });
    let loaded = 0;
    let decodeMs = 0;
    const out: Recording[] = [];
    try {
      const queue = [...pack.samples];
      const worker = async () => {
        for (let s = queue.shift(); s; s = queue.shift()) {
          const data = await this.io.fetch(this.io.url(this.manifest.base + s.file));
          loaded += s.bytes || data.byteLength;
          this.set(pack.id, { loaded: Math.min(loaded, total || loaded) });
          const t = now();
          const buffer = await this.io.decode(data);
          out.push(prepareRecording(s.midi, buffer, pack.kind));
          decodeMs += now() - t;
        }
      };
      await Promise.all(Array.from({ length: Math.min(PARALLEL, pack.samples.length) }, worker));
    } catch (err) {
      this.set(pack.id, { state: 'failed', error: err instanceof Error ? err.message : String(err) });
      return false;
    }
    out.sort((a, b) => a.midi - b.midi);
    this.recordings.set(pack.id, out);
    this.bytes.set(pack.id, out.reduce((sum, r) => sum + bufferBytes(r.buffer), 0));
    this.used.set(pack.id, ++this.clock);
    this.decodeMs.set(pack.id, decodeMs);
    this.set(pack.id, { state: 'ready', loaded: total, cached: true });
    this.trim(pack.id);
    return true;
  }

  // --- The bound on decoded sound ---

  /** Bytes of decoded sound held now. */
  decodedBytes(): number {
    let sum = 0;
    for (const n of this.bytes.values()) sum += n;
    return sum;
  }

  /**
   * The packs that must stay decoded whatever the budget: the ones the score being played or
   * exported needs. Replaces the previous set, whose packs stay until room is needed.
   */
  keep(ids: string[]): void {
    this.kept = new Set(ids);
  }

  /**
   * Over budget: let go of decoded packs, least recently used first, sparing the kept ones and the
   * one that just arrived. A pack let go is still downloaded; it decodes again when next needed
   * (the synth covers meanwhile). Notes already sounding keep their own hold on the recording.
   */
  private trim(arrived: string): void {
    let total = this.decodedBytes();
    if (total <= this.budget) return;
    const spare = [...this.bytes.keys()]
      .filter((id) => id !== arrived && !this.kept.has(id))
      .sort((a, b) => (this.used.get(a) ?? 0) - (this.used.get(b) ?? 0));
    for (const id of spare) {
      if (total <= this.budget) break;
      total -= this.bytes.get(id) ?? 0;
      this.recordings.delete(id);
      this.bytes.delete(id);
      this.used.delete(id);
      this.set(id, { state: 'idle', cached: true });
    }
  }

  /**
   * Download a pack into the offline cache without decoding it (decoded sound takes a lot of
   * memory, so "download all" only fetches; packs decode when a score plays them).
   */
  async fetchOnly(id: string): Promise<boolean> {
    const pack = this.pack(id);
    if (!pack) return false;
    const st = this.statusOf(id);
    if (st.state === 'ready' || st.cached) return true;
    const running = this.pending.get(id);
    if (running) return running;
    const total = this.size(id);
    this.set(id, { state: 'downloading', loaded: 0, total, error: undefined });
    let loaded = 0;
    try {
      const queue = [...pack.samples];
      const worker = async () => {
        for (let s = queue.shift(); s; s = queue.shift()) {
          const data = await this.io.fetch(this.io.url(this.manifest.base + s.file));
          loaded += s.bytes || data.byteLength;
          this.set(id, { loaded: Math.min(loaded, total || loaded) });
        }
      };
      await Promise.all(Array.from({ length: Math.min(PARALLEL, pack.samples.length) }, worker));
    } catch (err) {
      this.set(id, { state: 'failed', error: err instanceof Error ? err.message : String(err) });
      return false;
    }
    // A play that started meanwhile may have finished decoding it.
    if (!this.isReady(id)) this.set(id, { state: 'idle', loaded: total, cached: true });
    return true;
  }

  /** Download packs into the offline cache one after another, reporting bytes done of the total. */
  async downloadAll(ids: string[], onProgress?: (loaded: number, total: number) => void): Promise<string[]> {
    const wanted = ids.filter((id) => this.has(id));
    const total = wanted.reduce((sum, id) => sum + this.size(id), 0);
    const done = (id: string) => {
      const st = this.statusOf(id);
      return st.state === 'ready' || st.cached ? this.size(id) : st.loaded;
    };
    const report = () => onProgress?.(wanted.reduce((sum, id) => sum + done(id), 0), total);
    const off = onProgress ? this.subscribe(report) : null;
    try {
      report();
      const ok: string[] = [];
      for (const id of wanted) if (await this.fetchOnly(id)) ok.push(id);
      return ok;
    } finally {
      off?.();
    }
  }

  /**
   * Start loading packs without waiting (playback uses the synth until each is ready). Failed packs
   * are tried again only with `retry` (each new play does; single notes do not, to spare the network).
   */
  ensure(ids: string[], retry = false): void {
    for (const id of ids) {
      const st = this.statusOf(id).state;
      if (st === 'idle' || (retry && st === 'failed')) void this.load(id);
    }
  }

  /** Load packs and wait for all of them; resolves with the ids that are ready. */
  async loadAll(ids: string[], onProgress?: (loaded: number, total: number) => void): Promise<string[]> {
    const wanted = ids.filter((id) => this.has(id));
    const total = wanted.reduce((sum, id) => sum + this.size(id), 0);
    const report = () => onProgress?.(wanted.reduce((sum, id) => sum + this.statusOf(id).loaded, 0), total);
    const off = onProgress ? this.subscribe(report) : null;
    try {
      report();
      // One pack at a time keeps the progress honest and the network calm.
      const ready: string[] = [];
      for (const id of wanted) if (await this.load(id)) ready.push(id);
      return ready;
    } finally {
      off?.();
    }
  }
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}
