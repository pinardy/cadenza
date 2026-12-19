/**
 * Sampled instrument sounds: which sample packs the app ships, and a tiny Vite plugin that copies
 * them from node_modules (or a folder of your own) into the build under `sounds/<pack>/<midi>.mp3`,
 * serves them in dev, and hands the app a manifest as the module `virtual:cadenza-sounds`.
 *
 * The files are not precached by the service worker (too big); the app downloads each pack the
 * first time a score needs it and keeps it in Cache Storage (see src/audio/sounds.ts).
 *
 * Adding a pack: put files named by MIDI note (`60.mp3`) or note name (`C4.mp3`, `Db4.mp3`) in a
 * folder, and add an entry here with `{ dir: 'path/to/folder' }`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/** Where a pack's files come from. */
const FLUID = { pkg: 'soundfont-for-samplers', sub: 'FluidR3_GM' };
const PEPPER = { pkg: 'pepperscore-sounds-core', sub: 'soundfonts/fluidr3' };

/**
 * The packs: id, the label shown in Practice, where the files are, the sounding range (MIDI) to
 * keep, and the step in semitones between kept samples (3 = every minor third). `kind` says how the
 * sampler plays it: `struck` rings and dies away (no loop); `sustained` loops its steady middle.
 */
export const PACKS = [
  { id: 'piano', label: 'Piano', from: FLUID, name: 'acoustic_grand_piano', lo: 21, hi: 108, step: 3, kind: 'struck' },
  { id: 'violin', label: 'Violin', from: FLUID, name: 'violin', lo: 55, hi: 100, step: 3, kind: 'sustained' },
  { id: 'viola', label: 'Viola', from: FLUID, name: 'viola', lo: 48, hi: 88, step: 3, kind: 'sustained' },
  { id: 'cello', label: 'Cello', from: FLUID, name: 'cello', lo: 36, hi: 79, step: 3, kind: 'sustained' },
  { id: 'contrabass', label: 'Double bass', from: FLUID, name: 'contrabass', lo: 28, hi: 67, step: 3, kind: 'sustained' },
  { id: 'pizzicato', label: 'Pizzicato strings', from: FLUID, name: 'pizzicato_strings', lo: 28, hi: 100, step: 3, kind: 'struck' },
  { id: 'piccolo', label: 'Piccolo', from: FLUID, name: 'piccolo', lo: 74, hi: 108, step: 3, kind: 'sustained' },
  { id: 'flute', label: 'Flute', from: FLUID, name: 'flute', lo: 59, hi: 98, step: 3, kind: 'sustained' },
  { id: 'oboe', label: 'Oboe', from: FLUID, name: 'oboe', lo: 58, hi: 91, step: 3, kind: 'sustained' },
  { id: 'cor-anglais', label: 'Cor anglais', from: FLUID, name: 'english_horn', lo: 52, hi: 84, step: 3, kind: 'sustained' },
  { id: 'clarinet', label: 'Clarinet', from: FLUID, name: 'clarinet', lo: 34, hi: 94, step: 3, kind: 'sustained' },
  { id: 'bassoon', label: 'Bassoon', from: FLUID, name: 'bassoon', lo: 22, hi: 76, step: 3, kind: 'sustained' },
  { id: 'alto-sax', label: 'Alto saxophone', from: FLUID, name: 'alto_sax', lo: 49, hi: 82, step: 3, kind: 'sustained' },
  { id: 'tenor-sax', label: 'Tenor saxophone', from: FLUID, name: 'tenor_sax', lo: 43, hi: 76, step: 3, kind: 'sustained' },
  { id: 'baritone-sax', label: 'Baritone sax', from: FLUID, name: 'baritone_sax', lo: 36, hi: 70, step: 3, kind: 'sustained' },
  { id: 'horn', label: 'Horn', from: FLUID, name: 'french_horn', lo: 34, hi: 79, step: 3, kind: 'sustained' },
  { id: 'trumpet', label: 'Trumpet', from: FLUID, name: 'trumpet', lo: 52, hi: 88, step: 3, kind: 'sustained' },
  { id: 'trombone', label: 'Trombone', from: FLUID, name: 'trombone', lo: 34, hi: 75, step: 3, kind: 'sustained' },
  { id: 'guitar', label: 'Guitar', from: FLUID, name: 'acoustic_guitar_nylon', lo: 40, hi: 88, step: 3, kind: 'struck' },
  // Only every fifth semitone is published for the choir; keep them all.
  { id: 'choir', label: 'Voices (aah)', from: PEPPER, name: 'choir_aahs', lo: 36, hi: 96, step: 5, kind: 'sustained' },
  // --- More instruments ---
  { id: 'strings', label: 'String section', from: FLUID, name: 'string_ensemble_1', lo: 28, hi: 100, step: 3, kind: 'sustained' },
  { id: 'harp', label: 'Harp', from: FLUID, name: 'orchestral_harp', lo: 24, hi: 102, step: 3, kind: 'struck' },
  { id: 'soprano-sax', label: 'Soprano saxophone', from: FLUID, name: 'soprano_sax', lo: 55, hi: 88, step: 3, kind: 'sustained' },
  { id: 'harmonica', label: 'Harmonica', from: FLUID, name: 'harmonica', lo: 60, hi: 96, step: 3, kind: 'sustained' },
  { id: 'tuba', label: 'Tuba', from: FLUID, name: 'tuba', lo: 25, hi: 70, step: 3, kind: 'sustained' },
  { id: 'organ', label: 'Organ', from: FLUID, name: 'drawbar_organ', lo: 24, hi: 96, step: 3, kind: 'sustained' },
  { id: 'harpsichord', label: 'Harpsichord', from: FLUID, name: 'harpsichord', lo: 29, hi: 89, step: 3, kind: 'struck' },
  // Electric piano also plays the celesta and vibraphone (bell-like, and they die away).
  { id: 'electric-piano', label: 'Electric piano', from: FLUID, name: 'electric_piano_1', lo: 28, hi: 106, step: 3, kind: 'struck' },
  { id: 'accordion', label: 'Accordion', from: FLUID, name: 'accordion', lo: 41, hi: 92, step: 3, kind: 'sustained' },
  // Marimba also plays the xylophone, an octave up.
  { id: 'marimba', label: 'Marimba', from: FLUID, name: 'marimba', lo: 36, hi: 105, step: 3, kind: 'struck' },
  { id: 'timpani', label: 'Timpani', from: FLUID, name: 'timpani', lo: 36, hi: 60, step: 3, kind: 'struck' },
  { id: 'steel-guitar', label: 'Steel-string guitar', from: FLUID, name: 'acoustic_guitar_steel', lo: 40, hi: 88, step: 3, kind: 'struck' },
  { id: 'electric-guitar', label: 'Electric guitar', from: FLUID, name: 'electric_guitar_clean', lo: 40, hi: 88, step: 3, kind: 'struck' },
  { id: 'jazz-guitar', label: 'Jazz guitar', from: PEPPER, name: 'electric_guitar_jazz', lo: 36, hi: 91, step: 5, kind: 'struck' },
  { id: 'distortion-guitar', label: 'Distortion guitar', from: FLUID, name: 'distortion_guitar', lo: 40, hi: 88, step: 3, kind: 'struck' },
  { id: 'bass-guitar', label: 'Bass guitar', from: FLUID, name: 'electric_bass_finger', lo: 28, hi: 67, step: 3, kind: 'struck' },
  { id: 'upright-bass', label: 'Upright bass', from: FLUID, name: 'acoustic_bass', lo: 28, hi: 67, step: 3, kind: 'struck' },
  { id: 'voices-ooh', label: 'Choir (ooh)', from: PEPPER, name: 'voice_oohs', lo: 36, hi: 96, step: 5, kind: 'sustained' },
  { id: 'synth-pad', label: 'Synth pad', from: FLUID, name: 'pad_2_warm', lo: 36, hi: 96, step: 4, kind: 'sustained' },
  { id: 'synth-lead', label: 'Synth lead', from: FLUID, name: 'lead_2_sawtooth', lo: 45, hi: 93, step: 4, kind: 'sustained' },
];

const NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** `Db4` style name of a MIDI note (middle C = C4). */
export function noteName(m) {
  return `${NAMES[m % 12]}${Math.floor(m / 12) - 1}`;
}

/** MIDI number from a file name: `60`, `C4`, `Db4` or `C#4`. Null when it is not a note. */
export function parseNoteName(name) {
  if (/^\d+$/.test(name)) return Number(name);
  const m = /^([A-G](?:b|#)?)(-?\d)$/.exec(name);
  if (!m) return null;
  let pc = NAMES.indexOf(m[1]);
  if (pc < 0) pc = SHARPS.indexOf(m[1]);
  return pc < 0 ? null : (Number(m[2]) + 1) * 12 + pc;
}

function packageDir(pkg) {
  try {
    return path.dirname(require.resolve(`${pkg}/package.json`));
  } catch {
    return null;
  }
}

/**
 * The files of one pack: [{ midi, data: Buffer }], keeping every `step`-th semitone from `lo` to `hi`
 * that exists (and the nearest available note when one is missing).
 */
export function collectPack(pack, root = process.cwd()) {
  const available = new Map();
  if (pack.dir) {
    const dir = path.resolve(root, pack.dir);
    if (fs.existsSync(dir))
      for (const f of fs.readdirSync(dir)) {
        const m = parseNoteName(f.replace(/\.(mp3|ogg|m4a|wav)$/i, ''));
        if (m !== null) available.set(m, () => fs.readFileSync(path.join(dir, f)));
      }
  } else if (pack.from) {
    const base = packageDir(pack.from.pkg);
    if (!base) return [];
    const folder = path.join(base, pack.from.sub, `${pack.name}-mp3`);
    const json = path.join(base, pack.from.sub, `${pack.name}.json`);
    if (fs.existsSync(folder)) {
      for (const f of fs.readdirSync(folder)) {
        const m = parseNoteName(f.replace(/\.mp3$/i, ''));
        if (m !== null) available.set(m, () => fs.readFileSync(path.join(folder, f)));
      }
    } else if (fs.existsSync(json)) {
      // { samples: { "60": "<base64 mp3>" } }
      const samples = JSON.parse(fs.readFileSync(json, 'utf8')).samples ?? {};
      for (const [k, v] of Object.entries(samples)) {
        const m = parseNoteName(k);
        if (m !== null) available.set(m, () => Buffer.from(String(v).replace(/^data:[^,]*,/, ''), 'base64'));
      }
    }
  }
  if (!available.size) return [];
  const keys = [...available.keys()].sort((a, b) => a - b);
  const picked = new Set();
  const lo = pack.lo ?? keys[0];
  const hi = pack.hi ?? keys[keys.length - 1];
  for (let m = lo; m <= hi; m += pack.step ?? 1) {
    const near = keys.reduce((best, k) => (Math.abs(k - m) < Math.abs(best - m) ? k : best), keys[0]);
    picked.add(near);
  }
  return [...picked].sort((a, b) => a - b).map((midi) => ({ midi, data: available.get(midi)() }));
}

/** Every pack's files, keyed by served path, and the manifest the app reads. */
export function buildSounds(root = process.cwd(), packs = PACKS) {
  const files = new Map();
  const manifest = { version: 1, base: 'sounds/', packs: [] };
  for (const pack of packs) {
    const samples = collectPack(pack, root);
    if (!samples.length) continue;
    const ext = pack.ext ?? 'mp3';
    const entry = { id: pack.id, label: pack.label, kind: pack.kind, samples: [] };
    for (const s of samples) {
      const file = `${pack.id}/${s.midi}.${ext}`;
      files.set(`sounds/${file}`, s.data);
      entry.samples.push({ midi: s.midi, file, bytes: s.data.length });
    }
    manifest.packs.push(entry);
  }
  return { files, manifest };
}

const VIRTUAL = 'virtual:cadenza-sounds';

/** The Vite plugin: dev middleware, build output and the manifest module. */
export function soundsPlugin(options = {}) {
  let sounds = null;
  const get = () => (sounds ??= buildSounds(options.root ?? process.cwd(), options.packs ?? PACKS));
  return {
    name: 'cadenza-sounds',
    resolveId(id) {
      return id === VIRTUAL ? `\0${VIRTUAL}` : null;
    },
    load(id) {
      return id === `\0${VIRTUAL}` ? `export default ${JSON.stringify(get().manifest)};` : null;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0];
        const i = url.indexOf('/sounds/');
        const data = i >= 0 ? get().files.get(url.slice(i + 1)) : undefined;
        if (!data) return next();
        res.setHeader('Content-Type', 'audio/mpeg');
        res.setHeader('Content-Length', String(data.length));
        res.end(data);
      });
    },
    generateBundle() {
      for (const [fileName, source] of get().files) this.emitFile({ type: 'asset', fileName, source });
    },
  };
}
