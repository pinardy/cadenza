/**
 * Lyrics and chord symbols: text attached to a note (lyrics) or to a moment (chord symbols, which
 * rests can carry too). Entry runs note by note, so this also finds the next place to type.
 */
import type { EditResult } from './edit';
import { samePitch } from './pitch';
import { lane, locate, fork, ownMeasure } from './score';
import type { Lyric, NoteEvent, Score, Selection } from './types';

export type TextKind = 'lyric' | 'chord' | TextMarkKind | TheoryKind;
/** Theory tools: figured bass (under a bass note) and Roman numerals (at a moment). See theory.ts. */
export type TheoryKind = 'figured' | 'roman';
/** Text and string markings: verse 2 (to 5) lyrics, tempo text, expression text, fingering. */
export type TextMarkKind = 'lyric2' | 'tempo' | 'expr' | 'finger' | 'lyric3' | 'lyric4' | 'lyric5';

/** Kinds typed on any note or rest (a moment), rather than on a note that starts a sound. */
const ON_MOMENT = new Set<TextKind>(['chord', 'tempo', 'expr', 'roman']);

// --- Text leftovers: verses 1 to 5 ---------------------------------------------------------------

/** The lyric kinds, verse 1 first. Each is also the NoteEvent field that holds that verse. */
export const VERSE_KINDS = ['lyric', 'lyric2', 'lyric3', 'lyric4', 'lyric5'] as const;
export type VerseKind = (typeof VERSE_KINDS)[number];
/** How many verses of lyrics a note can carry. */
export const MAX_VERSES = VERSE_KINDS.length;

const SUNG = new Set<TextKind>(VERSE_KINDS);

/** The verse number (1–5) of a lyric kind, or 0 for any other kind of text. */
export function verseNo(kind: TextKind): number {
  return (VERSE_KINDS as readonly TextKind[]).indexOf(kind) + 1;
}

/** The lyric kind of verse `n` (1–5). */
export function verseKind(n: number): VerseKind {
  return VERSE_KINDS[Math.max(1, Math.min(MAX_VERSES, Math.round(n))) - 1];
}

/** Verse `n` (1–5) of a note's lyrics. */
export function verseLyric(ev: NoteEvent, n: number): Lyric | undefined {
  return n >= 1 && n <= MAX_VERSES ? ev[VERSE_KINDS[n - 1]] : undefined;
}

/** The highest verse a note carries (0 when it has no lyrics). */
export function topVerse(ev: NoteEvent): number {
  for (let n = MAX_VERSES; n >= 1; n--) if (ev[VERSE_KINDS[n - 1]]) return n;
  return 0;
}

/** One voice of a part, in order, with where each event sits. An extra voice counts only the bars that have it. */
function voiceEvents(score: Score, sel: Selection): { events: NoteEvent[]; index: number } | null {
  const loc = locate(score, sel);
  if (!loc) return null;
  const events = score.parts[loc.partIdx].measures.flatMap((m) => lane(m, loc.voice));
  return { events, index: events.findIndex((e) => e.id === sel.eventId) };
}

/** Lyrics go on notes that start a sound: never on rests or on the second half of a tie. */
function takesLyric(events: NoteEvent[], i: number): boolean {
  const ev = events[i];
  const before = events[i - 1];
  const held = !!before?.tie && before.pitches.some((p) => ev.pitches.some((q) => samePitch(p, q)));
  return ev.pitches.length > 0 && !held;
}

/** The next (or previous) place to type a syllable or chord symbol, in the same voice. */
export function textStep(score: Score, sel: Selection, kind: TextKind, dir: 1 | -1): Selection | null {
  const found = voiceEvents(score, sel);
  if (!found || found.index < 0) return null;
  const { events } = found;
  for (let i = found.index + dir; i >= 0 && i < events.length; i += dir) {
    if (ON_MOMENT.has(kind) || (SUNG.has(kind) ? takesLyric(events, i) : events[i].pitches.length > 0)) return { partId: sel.partId, eventId: events[i].id };
  }
  return null;
}

/** Where typing starts: the selected note, or for lyrics the note just written when the cursor waits on the rest after it. */
export function textTarget(score: Score, sel: Selection | null, kind: TextKind): Selection | null {
  if (!sel) return null;
  const found = voiceEvents(score, sel);
  if (!found || found.index < 0) return null;
  if (ON_MOMENT.has(kind)) return sel;
  const { events, index } = found;
  if (events[index].pitches.length) return sel;
  const before = events[index - 1];
  return before?.pitches.length ? { partId: sel.partId, eventId: before.id } : null;
}

/** The text already there, for the entry box to start from. */
export function textAt(score: Score, sel: Selection | null, kind: TextKind): string {
  const ev = locate(score, sel)?.event;
  if (!ev) return '';
  const text: Record<TextKind, string | undefined> = {
    lyric: ev.lyric?.text,
    chord: ev.chordSymbol,
    lyric2: ev.lyric2?.text,
    lyric3: ev.lyric3?.text,
    lyric4: ev.lyric4?.text,
    lyric5: ev.lyric5?.text,
    tempo: ev.tempoText,
    expr: ev.exprText,
    finger: ev.fingering,
    // Theory tools
    figured: ev.figuredBass,
    roman: ev.roman,
  };
  return text[kind] ?? '';
}

function editEvent(src: Score, sel: Selection, change: (ev: NoteEvent) => void): EditResult | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  const score = fork(src);
  const ev = lane(ownMeasure(score, loc.partIdx, loc.measureIdx), loc.voice)[loc.eventIdx];
  const before = JSON.stringify(ev);
  change(ev);
  return JSON.stringify(ev) === before ? null : { score, selection: sel };
}

/** Set the syllable under a note; empty text removes it. `hyphen` joins it to the next syllable. */
export function setLyric(src: Score, sel: Selection, text: string, hyphen = false): EditResult | null {
  const loc = locate(src, sel);
  if (!loc?.event.pitches.length) return null;
  const clean = text.trim();
  return editEvent(src, sel, (ev) => {
    if (clean) ev.lyric = hyphen ? { text: clean, hyphen: true } : { text: clean };
    else delete ev.lyric;
  });
}

/** Set the chord symbol at a note or rest; empty text removes it. */
export function setChordSymbol(src: Score, sel: Selection, text: string): EditResult | null {
  const clean = text.trim().replace(/\s+/g, '');
  return editEvent(src, sel, (ev) => {
    if (clean) ev.chordSymbol = clean;
    else delete ev.chordSymbol;
  });
}

// --- Text and string markings ---------------------------------------------------------------------

/** Metronome marks typed with letters, as Sibelius users do: "q=132" becomes "♩ = 132" (h for a half, e for an eighth). */
export function metronomeSigns(text: string): string {
  const signs: Record<string, string> = { q: '♩', h: '𝅗𝅥', e: '♪' };
  return text.replace(/(^|\s|\()([qhe])(\.?)\s*=\s*(\d)/gi, (_, pre: string, unit: string, dot: string, digit: string) => `${pre}${signs[unit.toLowerCase()]}${dot} = ${digit}`);
}

/** Fingering as typed: digits 0 to 5 only, read from the top note down. */
export function cleanFingering(text: string): string {
  return text.replace(/[^0-5]/g, '').slice(0, 6);
}

/**
 * Set verse 2 to 5, tempo text, expression text or fingering at the selected event; empty text removes it.
 * Verses and fingering go on notes only.
 */
export function setTextMark(src: Score, sel: Selection, kind: TextMarkKind, text: string, hyphen = false): EditResult | null {
  const loc = locate(src, sel);
  if (!loc) return null;
  const verse = kind === 'lyric2' || kind === 'lyric3' || kind === 'lyric4' || kind === 'lyric5' ? kind : null;
  if ((verse || kind === 'finger') && !loc.event.pitches.length) return null;
  const clean = kind === 'finger' ? cleanFingering(text) : text.trim().replace(/\s+/g, ' ');
  return editEvent(src, sel, (ev) => {
    if (verse) {
      if (clean) ev[verse] = hyphen ? { text: clean, hyphen: true } : { text: clean };
      else delete ev[verse];
    } else if (kind === 'tempo') {
      if (clean) ev.tempoText = metronomeSigns(clean);
      else delete ev.tempoText;
    } else if (kind === 'expr') {
      if (clean) ev.exprText = clean;
      else delete ev.exprText;
    } else if (clean) ev.fingering = clean;
    else delete ev.fingering;
  });
}
