import type { Clef } from './types';

export type Timbre = 'piano' | 'strings' | 'wind' | 'brass' | 'voice' | 'pluck' | 'drums' | 'timpani';

/** The headings instruments are listed under when choosing them. */
export type Family = 'strings' | 'woodwind' | 'brass' | 'keyboards' | 'guitars' | 'voices' | 'mallets' | 'percussion' | 'electronic';

export const FAMILIES: { id: Family; label: string }[] = [
  { id: 'strings', label: 'Strings' },
  { id: 'woodwind', label: 'Woodwind' },
  { id: 'brass', label: 'Brass' },
  { id: 'keyboards', label: 'Keyboards' },
  { id: 'guitars', label: 'Guitars' },
  { id: 'voices', label: 'Voices' },
  { id: 'mallets', label: 'Mallets' },
  { id: 'percussion', label: 'Percussion' },
  { id: 'electronic', label: 'Electronic' },
];

interface StaffPreset {
  clef: Clef;
}

/**
 * How far an instrument sounds from what is written for it: letter names (`steps`) and
 * `semitones`, from written to sounding. A B♭ clarinet sounds a major second lower: written D
 * sounds C, so { steps: -1, semitones: -2 }. Octaves are included (a guitar is { -7, -12 }).
 */
export interface Transposition {
  steps: number;
  semitones: number;
}

export interface Instrument {
  id: string;
  name: string;
  /** One staff for most instruments, two for keyboards. */
  staves: StaffPreset[];
  timbre: Timbre;
  family: Family;
  /** Transposing instruments only. The score stores sounding (concert) pitch; this is used to show written pitch. */
  transposition?: Transposition;
  /**
   * The clef the staff shows at concert pitch, where its written clef would put the sounding notes
   * mostly below the staff (bass clarinet and baritone sax read treble, but sound in the bass clef).
   */
  concertClef?: Clef;
}

const T = (steps: number, semitones: number): Transposition => ({ steps, semitones });

export const INSTRUMENTS: Instrument[] = [
  // Grouped by family, in the order they are offered. The first is the fallback for unknown ids.
  // New scores list their instruments in this order too.
  { id: 'violin', name: 'Violin', staves: [{ clef: 'treble' }], timbre: 'strings', family: 'strings' },
  { id: 'viola', name: 'Viola', staves: [{ clef: 'alto' }], timbre: 'strings', family: 'strings' },
  { id: 'cello', name: 'Cello', staves: [{ clef: 'bass' }], timbre: 'strings', family: 'strings' },
  { id: 'double-bass', name: 'Double bass', staves: [{ clef: 'bass' }], timbre: 'strings', family: 'strings', transposition: T(-7, -12) },
  // --- More instruments ---
  { id: 'string-section', name: 'String section', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'strings', family: 'strings' },
  { id: 'harp', name: 'Harp', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'pluck', family: 'strings' },
  { id: 'piccolo', name: 'Piccolo', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(7, 12) },
  { id: 'flute', name: 'Flute', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind' },
  { id: 'alto-flute', name: 'Alto flute', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(-3, -5) },
  { id: 'recorder', name: 'Recorder', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(7, 12) },
  { id: 'oboe', name: 'Oboe', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind' },
  { id: 'cor-anglais', name: 'Cor anglais', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(-4, -7) },
  { id: 'clarinet', name: 'Clarinet in B♭', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(-1, -2) },
  { id: 'clarinet-a', name: 'Clarinet in A', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(-2, -3) },
  { id: 'bass-clarinet', name: 'Bass clarinet', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(-8, -14), concertClef: 'bass' },
  { id: 'bassoon', name: 'Bassoon', staves: [{ clef: 'bass' }], timbre: 'wind', family: 'woodwind' },
  { id: 'contrabassoon', name: 'Contrabassoon', staves: [{ clef: 'bass' }], timbre: 'wind', family: 'woodwind', transposition: T(-7, -12) },
  { id: 'soprano-sax', name: 'Soprano saxophone', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(-1, -2) },
  { id: 'alto-sax', name: 'Alto saxophone', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(-5, -9) },
  { id: 'tenor-sax', name: 'Tenor saxophone', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(-8, -14) },
  { id: 'baritone-sax', name: 'Baritone sax', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind', transposition: T(-12, -21), concertClef: 'bass' },
  { id: 'harmonica', name: 'Harmonica', staves: [{ clef: 'treble' }], timbre: 'wind', family: 'woodwind' },
  { id: 'horn', name: 'Horn in F', staves: [{ clef: 'treble' }], timbre: 'brass', family: 'brass', transposition: T(-4, -7) },
  { id: 'trumpet-bb', name: 'Trumpet in B♭', staves: [{ clef: 'treble' }], timbre: 'brass', family: 'brass', transposition: T(-1, -2) },
  { id: 'trumpet', name: 'Trumpet (in C)', staves: [{ clef: 'treble' }], timbre: 'brass', family: 'brass' },
  { id: 'cornet', name: 'Cornet in B♭', staves: [{ clef: 'treble' }], timbre: 'brass', family: 'brass', transposition: T(-1, -2) },
  { id: 'flugelhorn', name: 'Flugelhorn', staves: [{ clef: 'treble' }], timbre: 'brass', family: 'brass', transposition: T(-1, -2) },
  { id: 'trombone', name: 'Trombone', staves: [{ clef: 'bass' }], timbre: 'brass', family: 'brass' },
  { id: 'bass-trombone', name: 'Bass trombone', staves: [{ clef: 'bass' }], timbre: 'brass', family: 'brass' },
  { id: 'euphonium', name: 'Euphonium', staves: [{ clef: 'bass' }], timbre: 'brass', family: 'brass' },
  { id: 'tuba', name: 'Tuba', staves: [{ clef: 'bass' }], timbre: 'brass', family: 'brass' },
  { id: 'piano', name: 'Piano', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'piano', family: 'keyboards' },
  // Organ: two manuals braced, and the pedals on a third staff.
  { id: 'organ', name: 'Organ', staves: [{ clef: 'treble' }, { clef: 'bass' }, { clef: 'bass' }], timbre: 'wind', family: 'keyboards' },
  { id: 'harpsichord', name: 'Harpsichord', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'pluck', family: 'keyboards' },
  { id: 'electric-piano', name: 'Electric piano', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'piano', family: 'keyboards' },
  { id: 'celesta', name: 'Celesta', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'pluck', family: 'keyboards', transposition: T(7, 12) },
  { id: 'accordion', name: 'Accordion', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'wind', family: 'keyboards' },
  // Guitars: the fretted ones show tablature (see guitar.ts).
  { id: 'guitar', name: 'Guitar', staves: [{ clef: 'treble' }], timbre: 'pluck', family: 'guitars', transposition: T(-7, -12) },
  { id: 'steel-guitar', name: 'Steel-string guitar', staves: [{ clef: 'treble' }], timbre: 'pluck', family: 'guitars', transposition: T(-7, -12) },
  { id: 'electric-guitar', name: 'Electric guitar', staves: [{ clef: 'treble' }], timbre: 'pluck', family: 'guitars', transposition: T(-7, -12) },
  { id: 'jazz-guitar', name: 'Jazz guitar', staves: [{ clef: 'treble' }], timbre: 'pluck', family: 'guitars', transposition: T(-7, -12) },
  { id: 'distortion-guitar', name: 'Distortion guitar', staves: [{ clef: 'treble' }], timbre: 'pluck', family: 'guitars', transposition: T(-7, -12) },
  { id: 'ukulele', name: 'Ukulele', staves: [{ clef: 'treble' }], timbre: 'pluck', family: 'guitars' },
  { id: 'bass-guitar', name: 'Bass guitar', staves: [{ clef: 'bass' }], timbre: 'pluck', family: 'guitars', transposition: T(-7, -12) },
  { id: 'upright-bass', name: 'Upright bass', staves: [{ clef: 'bass' }], timbre: 'pluck', family: 'guitars', transposition: T(-7, -12) },
  { id: 'soprano', name: 'Soprano', staves: [{ clef: 'treble' }], timbre: 'voice', family: 'voices' },
  { id: 'mezzo-soprano', name: 'Mezzo-soprano', staves: [{ clef: 'treble' }], timbre: 'voice', family: 'voices' },
  { id: 'alto-voice', name: 'Alto', staves: [{ clef: 'treble' }], timbre: 'voice', family: 'voices' },
  { id: 'tenor-voice', name: 'Tenor', staves: [{ clef: 'treble8vb' }], timbre: 'voice', family: 'voices' },
  { id: 'baritone-voice', name: 'Baritone', staves: [{ clef: 'bass' }], timbre: 'voice', family: 'voices' },
  { id: 'bass-voice', name: 'Bass', staves: [{ clef: 'bass' }], timbre: 'voice', family: 'voices' },
  { id: 'choir', name: 'Choir', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'voice', family: 'voices' },
  { id: 'glockenspiel', name: 'Glockenspiel', staves: [{ clef: 'treble' }], timbre: 'pluck', family: 'mallets', transposition: T(14, 24) },
  { id: 'xylophone', name: 'Xylophone', staves: [{ clef: 'treble' }], timbre: 'pluck', family: 'mallets', transposition: T(7, 12) },
  { id: 'vibraphone', name: 'Vibraphone', staves: [{ clef: 'treble' }], timbre: 'pluck', family: 'mallets' },
  { id: 'marimba', name: 'Marimba', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'pluck', family: 'mallets' },
  // --- Percussion: drum maps in percussion.ts (timpani are pitched) ---
  { id: 'drum-kit', name: 'Drum kit', staves: [{ clef: 'percussion' }], timbre: 'drums', family: 'percussion' },
  { id: 'snare-drum', name: 'Snare drum', staves: [{ clef: 'percussion' }], timbre: 'drums', family: 'percussion' },
  { id: 'bass-drum', name: 'Bass drum', staves: [{ clef: 'percussion' }], timbre: 'drums', family: 'percussion' },
  { id: 'cymbals', name: 'Cymbals', staves: [{ clef: 'percussion' }], timbre: 'drums', family: 'percussion' },
  { id: 'triangle', name: 'Triangle', staves: [{ clef: 'percussion' }], timbre: 'drums', family: 'percussion' },
  { id: 'tambourine', name: 'Tambourine', staves: [{ clef: 'percussion' }], timbre: 'drums', family: 'percussion' },
  { id: 'woodblock', name: 'Woodblock', staves: [{ clef: 'percussion' }], timbre: 'drums', family: 'percussion' },
  { id: 'claps', name: 'Hand claps', staves: [{ clef: 'percussion' }], timbre: 'drums', family: 'percussion' },
  { id: 'timpani', name: 'Timpani', staves: [{ clef: 'bass' }], timbre: 'timpani', family: 'percussion' },
  { id: 'synth-pad', name: 'Synth pad', staves: [{ clef: 'treble' }, { clef: 'bass' }], timbre: 'strings', family: 'electronic' },
  { id: 'synth-lead', name: 'Synth lead', staves: [{ clef: 'treble' }], timbre: 'brass', family: 'electronic' },
];

export function instrumentById(id: string): Instrument {
  return INSTRUMENTS.find((i) => i.id === id) ?? INSTRUMENTS[0];
}

/** Instruments under their family headings, in the order they are offered. */
export function instrumentsByFamily(): { family: Family; label: string; instruments: Instrument[] }[] {
  return FAMILIES.map((f) => ({ family: f.id, label: f.label, instruments: INSTRUMENTS.filter((i) => i.family === f.id) })).filter(
    (g) => g.instruments.length,
  );
}

/** Part names (lower case) that point to an instrument, most specific first. */
const NAME_GUESSES: [RegExp, string][] = [
  // Percussion first: "bass drum" is not a bass voice.
  [/timpani|timp\b|pauken|timbales/, 'timpani'],
  [/drum\s*(set|kit)|^drums|drums$|batterie|schlagzeug/, 'drum-kit'],
  [/snare|side drum|caisse claire|kleine trommel/, 'snare-drum'],
  [/bass\s*drum|grosse caisse|gro(ss|ß)e trommel|gran cassa/, 'bass-drum'],
  [/cymbal|piatti|becken/, 'cymbals'],
  [/triang/, 'triangle'],
  [/tambourin|tamburin/, 'tambourine'],
  [/wood\s*block/, 'woodblock'],
  [/hand\s*clap|\bclaps?\b/, 'claps'],
  // More instruments: names that contain another instrument's name go before it ("contrabassoon"
  // holds "contrabass", "baritone horn" holds "horn", "mezzo-soprano" holds "soprano").
  [/contra\s*-?\s*bassoon|contrafag|kontrafagott|\bcbsn\b|\bcfg\b/, 'contrabassoon'],
  [/bass\s*trombone|bass\s*tbn|bassposaune|\bb\.?\s*tbn/, 'bass-trombone'],
  [/euphon|baritone horn|tenor tuba|\beuph/, 'euphonium'],
  [/fl(u|ü)gel/, 'flugelhorn'],
  [/cornet|kornett/, 'cornet'],
  [/tuba|\btba\b/, 'tuba'],
  [/alto\s*flute|altfl(ö|o)te|flauto contralto|\ba\.?\s*fl\b/, 'alto-flute'],
  [/recorder|blockfl(ö|o)te|flauto dolce|\brec\b/, 'recorder'],
  [/harmonica|mundharmonika/, 'harmonica'],
  [/sop.*sax|\bs\.?\s*sax/, 'soprano-sax'],
  [/harpsichord|cembalo|clavecin|\bhpd\b/, 'harpsichord'],
  [/\bharp|harfe|\barpa\b/, 'harp'],
  [/organ|orgel|organo|\borg\b/, 'organ'],
  [/electric piano|\be\.?\s*-?\s*piano|el\.\s*piano|rhodes|wurlitzer/, 'electric-piano'],
  [/celest/, 'celesta'],
  [/accord|akkordeon|fisarmonica|bandone/, 'accordion'],
  [/xyl/, 'xylophone'],
  [/marimb/, 'marimba'],
  [/vibraphon|vibrafon|\bvibes\b|\bvib\b/, 'vibraphone'],
  [/fretless|slap\s*bass|synth\s*bass/, 'bass-guitar'],
  [/synth.*lead|lead.*synth|^lead \d/, 'synth-lead'],
  [/synth|\bpad\b/, 'synth-pad'],
  [/ukul|\buke\b/, 'ukulele'],
  [/upright\s*bass|acoustic\s*bass/, 'upright-bass'],
  [/nylon|classical\s*guitar|spanish\s*guitar/, 'guitar'],
  [/jazz\s*(guitar|gtr)|(guitar|gtr).*jazz|archtop/, 'jazz-guitar'],
  [/distort|overdriv/, 'distortion-guitar'],
  [/electric\s*(guitar|gtr)|\be\.?\s*-?\s*(guitar|gtr|gitarre)|elektrische gitarre/, 'electric-guitar'],
  [/steel|acoustic\s*(guitar|gtr)|western/, 'steel-guitar'],
  [/string\s*(section|ensemble|orch)|^strings$|streicher/, 'string-section'],
  [/mezzo|\bmez\b/, 'mezzo-soprano'],
  [/bass\s*clar|clarinetto basso|bassklarinette|\bb\.?\s*cl/, 'bass-clarinet'],
  [/clar.*\bin a\b|\bcl.*\bin a\b|\ba clar|klarinette in a/, 'clarinet-a'],
  [/clar|\bcl\b|klarinette/, 'clarinet'],
  [/bari.*sax|\bbari\b|\bbar\.?\s*sax/, 'baritone-sax'],
  [/tenor\s*sax|\bt\.?\s*sax|tenor saxophone/, 'tenor-sax'],
  [/sax/, 'alto-sax'],
  [/cor anglais|english horn|corno inglese|englischhorn|\bc\.\s*a\./, 'cor-anglais'],
  [/horn|\bhn\b|corno|\bcor\b/, 'horn'],
  [/picc/, 'piccolo'],
  [/glock/, 'glockenspiel'],
  [/(trumpet|\btpt|\btrp).*(b♭|\bbb\b|b-flat|\bin b\b)/, 'trumpet-bb'],
  [/trumpet|\btpt|\btrp|tromba|trompete/, 'trumpet'],
  [/double\s*bass|contrabass|kontrabass|string bass|\bcb\b|\bd\.?\s*b\.?$/, 'double-bass'],
  [/bass\s*(guitar|gtr)|electric bass|\be\.\s*bass|bassgitarre|\bbass gtr/, 'bass-guitar'],
  [/guitar|\bgtr|gitarre/, 'guitar'],
  [/violoncell|cello|\bvc\b|\bvlc/, 'cello'],
  [/viola|\bvla\b|bratsche/, 'viola'],
  [/violin|\bvln|\bvl\b|violine|geige/, 'violin'],
  [/flute|\bfl\b|flöte|flauto/, 'flute'],
  [/oboe|\bob\b/, 'oboe'],
  [/bassoon|fagott|\bbsn\b|\bfg\b/, 'bassoon'],
  [/trombone|\btbn|posaune/, 'trombone'],
  [/piano|\bpno|klavier|keyboard/, 'piano'],
  [/soprano/, 'soprano'],
  [/\balto\b/, 'alto-voice'],
  [/\btenor\b/, 'tenor-voice'],
  [/bariton/, 'baritone-voice'],
  [/\bbass\b|\bbasso\b/, 'bass-voice'],
  [/choir|chorus|\bchor\b|\bcoro\b|\bsatb\b|oohs|aahs/, 'choir'],
];

/** The instrument a part or track name points to, or null when the name says nothing. */
export function instrumentFromName(name: string): Instrument | null {
  const n = name.toLowerCase();
  const hit = NAME_GUESSES.find(([re]) => re.test(n));
  return hit ? instrumentById(hit[1]) : null;
}

function sameTransposition(inst: Instrument, t: Transposition | null): boolean {
  const a = inst.transposition ?? T(0, 0);
  const b = t ?? T(0, 0);
  return a.steps === b.steps && a.semitones === b.semitones;
}

/**
 * Best guess at an instrument from a part name in an imported file. `transposition`, when the file
 * gives one, tells a B♭ trumpet from one in C, and picks a transposing instrument for an unknown name.
 */
export function guessInstrument(name: string, clef: Clef, transposition?: Transposition | null): Instrument {
  const named = instrumentFromName(name);
  // Percussion: unpitched instruments only for a percussion-clef staff (see guessPercussion for those).
  const inst = named && (named.timbre === 'drums') !== (clef === 'percussion') ? null : named;
  if (inst) {
    if (transposition === undefined || sameTransposition(inst, transposition)) return inst;
    // The same family in another key: trumpet in B♭ rather than in C, clarinet in A.
    const sibling = INSTRUMENTS.find((i) => i.family === inst.family && i.name.split(' ')[0] === inst.name.split(' ')[0] && sameTransposition(i, transposition));
    return sibling ?? inst;
  }
  if (transposition && (transposition.steps || transposition.semitones)) {
    const match = INSTRUMENTS.find((i) => sameTransposition(i, transposition));
    if (match) return match;
  }
  if (clef === 'percussion') return instrumentById('drum-kit');
  return clef === 'bass' ? instrumentById('cello') : clef === 'alto' ? instrumentById('viola') : instrumentById('violin');
}
