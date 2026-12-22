/**
 * Percussion: noteheads and drum maps.
 *
 * Unpitched instruments are written on a percussion clef staff (five lines for a drum kit, one
 * line for a snare drum, triangle and so on). A note's place on the staff and its notehead say
 * which instrument of the kit plays: the bass drum in the bottom space, the snare in the third
 * space, the closed hi-hat with an x above the staff. A drum map lists those sounds per instrument,
 * each with its General MIDI percussion key (channel 10).
 *
 * The model stores the staff position as an ordinary pitch read in the treble clef (bass drum F4,
 * snare C5), with no accidental, and the notehead as `Pitch.head` (one per note, so a chord can mix
 * a hi-hat x with a snare). `NoteEvent.head` sets the notehead of every note of a note or chord on
 * any staff; a note's own head wins over it.
 */
import type { EditResult } from './edit';
import { diatonic, fromDiatonic } from './pitch';
import { clone, fork, lane, locate, ownMeasure } from './score';
import type { NoteEvent, NoteHead, Pitch, Score, Selection, Step } from './types';
import { allEvents } from './voices';

export type { NoteHead };

/** The noteheads offered, with plain names. */
export const NOTEHEADS: { id: NoteHead; label: string }[] = [
  { id: 'x', label: 'Cross (x)' },
  { id: 'circle-x', label: 'Circled cross' },
  { id: 'diamond', label: 'Diamond' },
  { id: 'slash', label: 'Slash' },
  { id: 'triangle', label: 'Triangle' },
];

const HEAD_IDS = new Set<string>(NOTEHEADS.map((h) => h.id));

export function isNoteHead(value: unknown): value is NoteHead {
  return typeof value === 'string' && HEAD_IDS.has(value);
}

/** The notehead a note of an event is drawn with: its own, else the event's, else normal (undefined). */
export function headOf(p: Pitch, ev?: Pick<NoteEvent, 'head'>): NoteHead | undefined {
  return p.head ?? ev?.head;
}

/** One sound of a drum map. */
export interface DrumSound {
  id: string;
  name: string;
  /** Short name for a keypad key. */
  short: string;
  /** General MIDI percussion key (channel 10). */
  gm: number;
  step: Step;
  octave: number;
  head?: NoteHead;
  /** Played with the feet: written in the lower voice when a kit is split into hands and feet. */
  feet?: boolean;
}

export interface DrumKit {
  /** Staff lines: 5, or 1 for a single-line instrument (its sounds sit on the middle line, B4). */
  lines: 1 | 5;
  /** In the order of the Shift + 1 … Shift + 0 shortcuts and the keypad keys. */
  sounds: DrumSound[];
}

const S = (id: string, name: string, short: string, gm: number, pos: string, head?: NoteHead, feet?: boolean): DrumSound => ({
  id,
  name,
  short,
  gm,
  step: pos[0] as Step,
  octave: Number(pos.slice(1)),
  ...(head ? { head } : {}),
  ...(feet ? { feet } : {}),
});

/** One-line instruments: every sound on the line. */
const line = (...sounds: DrumSound[]): DrumKit => ({ lines: 1, sounds });

export const DRUM_KITS: Record<string, DrumKit> = {
  'drum-kit': {
    lines: 5,
    sounds: [
      S('kick', 'Bass drum', 'Kick', 36, 'F4', undefined, true),
      S('snare', 'Snare', 'Snare', 38, 'C5'),
      S('hihat', 'Closed hi-hat', 'Hi-hat', 42, 'G5', 'x'),
      S('hihat-open', 'Open hi-hat', 'Open HH', 46, 'G5', 'circle-x'),
      S('crash', 'Crash cymbal', 'Crash', 49, 'A5', 'x'),
      S('ride', 'Ride cymbal', 'Ride', 51, 'F5', 'x'),
      S('tom-high', 'High tom', 'Tom 1', 50, 'E5'),
      S('tom-floor', 'Floor tom', 'Floor', 43, 'A4'),
      S('tom-mid', 'Mid tom', 'Tom 2', 47, 'D5'),
      S('hihat-pedal', 'Hi-hat pedal', 'HH pedal', 44, 'D4', 'x', true),
      S('cross-stick', 'Cross-stick', 'X-stick', 37, 'C5', 'x'),
      S('ride-bell', 'Ride bell', 'Bell', 53, 'F5', 'diamond'),
      S('tom-low-floor', 'Low floor tom', 'Floor 2', 41, 'G4'),
      S('china', 'China cymbal', 'China', 52, 'B5', 'x'),
      S('cowbell', 'Cowbell', 'Cowbell', 56, 'E5', 'triangle'),
    ],
  },
  'snare-drum': line(S('snare', 'Snare drum', 'Snare', 38, 'B4'), S('rim', 'Rim shot', 'Rim', 37, 'B4', 'x')),
  'bass-drum': line(S('bass-drum', 'Bass drum', 'Bass drum', 35, 'B4')),
  cymbals: line(S('clash', 'Clash cymbals', 'Clash', 49, 'B4'), S('suspended', 'Suspended cymbal', 'Susp.', 57, 'B4', 'x')),
  triangle: line(S('triangle', 'Triangle', 'Open', 81, 'B4'), S('triangle-muted', 'Muted triangle', 'Muted', 80, 'B4', 'x')),
  tambourine: line(S('tambourine', 'Tambourine', 'Tamb.', 54, 'B4')),
  woodblock: line(S('woodblock-high', 'High woodblock', 'High', 76, 'B4'), S('woodblock-low', 'Low woodblock', 'Low', 77, 'B4', 'triangle')),
  claps: line(S('clap', 'Hand claps', 'Clap', 39, 'B4', 'x')),
};

/** The drum map of an instrument, or null for a pitched one. */
export function drumKit(instrumentId: string | undefined): DrumKit | null {
  return (instrumentId && DRUM_KITS[instrumentId]) || null;
}

export function isPercussion(instrumentId: string | undefined): boolean {
  return !!drumKit(instrumentId);
}

/** Staff lines shown for an instrument: 1 for single-line percussion, else 5. */
export function staffLines(instrumentId: string | undefined): 1 | 5 {
  return drumKit(instrumentId)?.lines ?? 5;
}

/** The sound's place on the staff, as a pitch with its notehead. */
export function soundPitch(sound: DrumSound): Pitch {
  return { step: sound.step, alter: 0, octave: sound.octave, ...(sound.head ? { head: sound.head } : {}) };
}

const samePlace = (s: DrumSound, p: Pitch) => s.step === p.step && s.octave === p.octave;

/**
 * The sound a written note plays: the map entry at its place with its notehead, else the first
 * entry at its place, else (one-line instruments) the entry with its notehead or the first one.
 */
export function drumSoundFor(kit: DrumKit, p: Pitch, head?: NoteHead): DrumSound | null {
  const here = kit.lines === 1 ? kit.sounds : kit.sounds.filter((s) => samePlace(s, p));
  return here.find((s) => (s.head ?? null) === (head ?? null)) ?? here[0] ?? null;
}

/** General MIDI percussion key for a note of an event on a percussion staff (a snare when the map has nothing there). */
export function drumNote(kit: DrumKit, p: Pitch, ev?: Pick<NoteEvent, 'head'>): number {
  return drumSoundFor(kit, p, headOf(p, ev))?.gm ?? 38;
}

/** The map entry for a General MIDI percussion key, if the kit has one. */
export function soundForGm(kit: DrumKit, gm: number): DrumSound | null {
  return kit.sounds.find((s) => s.gm === gm) ?? null;
}

/** Near misses for General MIDI keys a kit does not list: another key with the same role. */
const GM_ALIASES: Record<number, number[]> = {
  35: [36],
  36: [35],
  38: [40, 37],
  40: [38],
  37: [38],
  41: [43, 45],
  43: [41, 45],
  45: [47, 43],
  47: [45, 48],
  48: [50, 47],
  50: [48, 47],
  49: [57, 55, 52],
  57: [49],
  55: [49, 57],
  51: [59, 53],
  59: [51],
  52: [49, 57],
  53: [51],
  42: [44],
  44: [42],
  46: [42],
};

/** The kit's sound for a General MIDI percussion key, or for a close one (another crash, another tom). */
export function gmSound(kit: DrumKit, gm: number): DrumSound | null {
  return soundForGm(kit, gm) ?? (GM_ALIASES[gm] ?? []).map((g) => soundForGm(kit, g)).find(Boolean) ?? null;
}

/** Where a General MIDI percussion key is written in a kit: its own entry, a close one, or the snare line. */
export function pitchForGm(kit: DrumKit, gm: number): Pitch {
  const sound = gmSound(kit, gm);
  if (sound) return soundPitch(sound);
  return kit.lines === 1 ? soundPitch(kit.sounds[0]) : { step: 'C', alter: 0, octave: 5 };
}

/**
 * A pitch about to be written on a percussion staff: no accidental, and the notehead of the map's
 * sound at that place (the first one listed there). On a one-line staff every note goes on the line.
 * A pitch that already names a notehead keeps it when the map has a sound with that head there.
 */
export function drumEntry(kit: DrumKit, p: Pitch): Pitch {
  if (kit.lines === 1) {
    const sound = drumSoundFor(kit, p, p.head) ?? kit.sounds[0];
    return soundPitch(sound);
  }
  const place: Pitch = { step: p.step, alter: 0, octave: p.octave };
  const here = kit.sounds.filter((s) => samePlace(s, place));
  const keep = p.head && here.find((s) => s.head === p.head);
  const sound = keep || here[0];
  return sound?.head ? { ...place, head: sound.head } : place;
}

/** The pitch a note moved by `steps` on a percussion staff lands on, with the notehead of the sound there. */
export function drumStep(kit: DrumKit, p: Pitch, steps: number): Pitch {
  if (kit.lines === 1) return drumEntry(kit, p);
  return drumEntry(kit, { ...fromDiatonic(diatonic(p) + steps, 0), alter: 0 });
}

/** True for a note played with the feet (bass drum, hi-hat pedal). */
export function isFeet(kit: DrumKit, p: Pitch, ev?: Pick<NoteEvent, 'head'>): boolean {
  return !!drumSoundFor(kit, p, headOf(p, ev))?.feet;
}

/** How loud a ghost note is against the notes around it. */
export const GHOST_LEVEL = 0.45;

/**
 * A ghost note: struck very softly and written in brackets. It is the ghost mark of `NoteEvent.gtr`,
 * which guitars share, and the only one of those marks a drum staff has.
 */
export function isGhost(ev: Pick<NoteEvent, 'gtr' | 'pitches'>): boolean {
  return !!ev.gtr?.ghost && ev.pitches.length > 0;
}

// --- Instruments for imported parts -------------------------------------------------------------

const PERCUSSION_NAMES: [RegExp, string][] = [
  [/drum\s*(set|kit)|\bkit\b|drums$|^drums|batterie|schlagzeug|bater[ií]a/, 'drum-kit'],
  [/snare|caisse claire|kleine trommel|tamburo|side drum/, 'snare-drum'],
  [/bass\s*drum|grosse caisse|gro(ss|ß)e trommel|gran cassa|kick/, 'bass-drum'],
  [/cymbal|piatti|becken|cymbale/, 'cymbals'],
  [/triang/, 'triangle'],
  [/tambourin|tamburin|pandereta/, 'tambourine'],
  [/wood\s*block|woodblock|temple block/, 'woodblock'],
  [/clap/, 'claps'],
];

/** The percussion instrument a part name points to, if any. */
export function percussionFromName(name: string): string | null {
  const n = name.toLowerCase();
  return PERCUSSION_NAMES.find(([re]) => re.test(n))?.[1] ?? null;
}

/** The instrument for an imported percussion-clef staff: from its name, else from its number of lines. */
export function guessPercussion(name: string, lines: number): string {
  const byName = percussionFromName(name);
  if (byName && staffLines(byName) === (lines === 1 ? 1 : 5)) return byName;
  if (byName && lines !== 1) return 'drum-kit';
  return byName ?? (lines === 1 ? 'snare-drum' : 'drum-kit');
}

// --- Editing -------------------------------------------------------------------------------------

/**
 * Notehead key: give every note of the selected note or chord this notehead (null: normal heads).
 * Pressing the notehead the note already has puts normal heads back. Any staff; on a drum staff
 * the notehead picks the sound (closed hi-hat x, open hi-hat circled x).
 */
export function setNotehead(src: Score, sel: Selection, head: NoteHead | null): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !loc.event.pitches.length) return null;
  const score = clone(src);
  const ev = lane(score.parts[loc.partIdx].measures[loc.measureIdx], loc.voice)[loc.eventIdx];
  applyHead(ev, head, isPercussion(score.parts[loc.partIdx].instrument));
  return { score, selection: sel };
}

/** True when every note of the event shows this notehead (null: all normal). */
export function hasHead(ev: Pick<NoteEvent, 'head' | 'pitches'>, head: NoteHead | null): boolean {
  return ev.pitches.length > 0 && ev.pitches.every((p) => (headOf(p, ev) ?? null) === head);
}

/**
 * Set (or, when it is already there, clear) one notehead on all the notes of an event. On a drum
 * staff (`perNote`) each note carries its own, so a note added to the chord later keeps the map's.
 */
export function applyHead(ev: NoteEvent, head: NoteHead | null, perNote = false): void {
  const next = head && !hasHead(ev, head) ? head : null;
  ev.pitches = ev.pitches.map(({ head: _h, ...p }) => {
    void _h;
    return perNote && next ? { ...p, head: next } : p;
  });
  if (next && !perNote) ev.head = next;
  else delete ev.head;
}

/**
 * Notes on a percussion staff after an edit moved them: no accidentals, and each with the notehead
 * of the sound now under it. Performance: only the bars this changes are copied; the rest of the
 * score stays shared with `src` (see `fork`).
 */
export function fitDrumNotes(src: Score, partIds: string[]): Score {
  let score = src;
  src.parts.forEach((part, pi) => {
    const kit = partIds.includes(part.id) ? drumKit(part.instrument) : null;
    if (!kit) return;
    /** The event as it should be, or null when it is already so. */
    const fitted = (ev: NoteEvent): Pick<NoteEvent, 'pitches' | 'graces'> | null => {
      if (!ev.pitches.length) return null;
      const pitches = ev.pitches.map((p) => drumEntry(kit, { ...p, head: headOf(p, ev) }));
      const graces = ev.graces?.map((g) => ({ ...g, pitches: g.pitches.map((p) => drumEntry(kit, p)) }));
      const same = ev.head === undefined && JSON.stringify([pitches, graces]) === JSON.stringify([ev.pitches, ev.graces]);
      return same ? null : { pitches, ...(graces ? { graces } : {}) };
    };
    part.measures.forEach((measure, mi) => {
      if (!allEvents(measure).some(fitted)) return;
      if (score === src) score = fork(src);
      for (const ev of allEvents(ownMeasure(score, pi, mi))) {
        const fit = fitted(ev);
        if (!fit) continue;
        Object.assign(ev, fit);
        delete ev.head;
      }
    });
  });
  return score;
}
