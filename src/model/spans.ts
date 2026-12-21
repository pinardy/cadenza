/**
 * Slurs and hairpins: marks that run from one note to a later one in the same voice. Each is stored
 * as a start mark on its first note and an end mark on its last. Two of the same kind in a voice
 * never overlap, though one may end on the note where the next begins.
 */
import type { EditResult } from './edit';
import { clone, lane, remembered } from './score';
import type { HairpinKind, Measure, NoteEvent, Part, Score, Selection, VoiceNo } from './types';
import { allEvents, EXTRA_VOICES, VOICES, voiceEvents } from './voices';

type Kind = 'slur' | 'hairpin';
const KINDS: Kind[] = ['slur', 'hairpin'];

interface Span {
  from: number;
  to: number;
}

const startsAt = (ev: NoteEvent, kind: Kind) => (kind === 'slur' ? !!ev.slurStart : !!ev.hairpinStart);
const endsAt = (ev: NoteEvent, kind: Kind) => (kind === 'slur' ? !!ev.slurEnd : !!ev.hairpinEnd);

function setStart(ev: NoteEvent, kind: Kind, on: boolean, hairpin: HairpinKind = 'cresc'): void {
  if (kind === 'slur') {
    if (on) ev.slurStart = true;
    else delete ev.slurStart;
  } else if (on) ev.hairpinStart = ev.hairpinStart ?? hairpin;
  else delete ev.hairpinStart;
}

function setEnd(ev: NoteEvent, kind: Kind, on: boolean): void {
  const key = kind === 'slur' ? 'slurEnd' : 'hairpinEnd';
  if (on) ev[key] = true;
  else delete ev[key];
}

/** One voice's notes in order (rests cannot carry these marks), and the spans as index pairs into them. */
function read(part: Part, kind: Kind, voice: VoiceNo): { notes: NoteEvent[]; spans: Span[] } {
  const notes = part.measures.flatMap((m) => lane(m, voice).filter((e) => e.pitches.length > 0));
  const spans: Span[] = [];
  let open = -1;
  notes.forEach((ev, i) => {
    if (endsAt(ev, kind) && open >= 0) {
      spans.push({ from: open, to: i });
      open = -1;
    }
    if (startsAt(ev, kind)) open = i;
  });
  return { notes, spans };
}

function hasStrayMarks(part: Part, kind: Kind, voice: VoiceNo): boolean {
  const { notes, spans } = read(part, kind, voice);
  const onRests = part.measures.some((m) => lane(m, voice).some((e) => !e.pitches.length && (startsAt(e, kind) || endsAt(e, kind))));
  if (onRests) return true;
  const from = new Set(spans.map((s) => s.from));
  const to = new Set(spans.map((s) => s.to));
  return notes.some((ev, i) => startsAt(ev, kind) !== from.has(i) || endsAt(ev, kind) !== to.has(i));
}

// Performance: most bars hold no slur or hairpin mark, and a staff whose bars hold none has no stray one.
const marked = remembered((m: Measure) => allEvents(m).some((e) => e.slurStart || e.slurEnd || e.hairpinStart || e.hairpinEnd));
const hasStrays = remembered((p: Part) => p.measures.some(marked) && KINDS.some((k) => VOICES.some((v) => hasStrayMarks(p, k, v))));

function voiceOf(part: Part, eventId: string): VoiceNo {
  for (const v of EXTRA_VOICES) if (part.measures.some((m) => voiceEvents(m, v)?.some((e) => e.id === eventId))) return v;
  return 1;
}

/**
 * Editing can delete one end of a slur or hairpin. This removes whatever half is left, so a stray
 * mark can never pair up with one drawn later. Returns the same score when there is nothing to fix.
 */
export function normalizeSpans(src: Score): Score {
  if (!src.parts.some(hasStrays)) return src;
  const score = clone(src);
  for (const part of score.parts) {
    for (const kind of KINDS) {
      for (const voice of VOICES) {
        const { notes, spans } = read(part, kind, voice);
        const kinds = spans.map((s) => notes[s.from].hairpinStart);
        for (const ev of part.measures.flatMap((m) => lane(m, voice))) {
          setStart(ev, kind, false);
          setEnd(ev, kind, false);
        }
        spans.forEach((s, i) => {
          setStart(notes[s.from], kind, true, kinds[i]);
          setEnd(notes[s.to], kind, true);
        });
      }
    }
  }
  return score;
}

/** The spans in the selected note's voice, and the note's place among that voice's notes. */
function readAt(score: Score, sel: Selection | null, kind: Kind): { notes: NoteEvent[]; spans: Span[]; i: number } | null {
  const part = score.parts.find((p) => p.id === sel?.partId);
  if (!part || !sel) return null;
  const { notes, spans } = read(part, kind, voiceOf(part, sel.eventId));
  const i = notes.findIndex((n) => n.id === sel.eventId);
  return i < 0 ? null : { notes, spans, i };
}

function roleOf(score: Score, sel: Selection | null, kind: Kind): { role: 'start' | 'middle' | 'end'; first: NoteEvent } | null {
  const at = readAt(score, sel, kind);
  if (!at) return null;
  const { notes, spans, i } = at;
  const starting = spans.find((s) => s.from === i);
  if (starting) return { role: 'start', first: notes[i] };
  const span = spans.find((s) => s.from < i && i <= s.to);
  return span ? { role: span.to === i ? 'end' : 'middle', first: notes[span.from] } : null;
}

/** Whether the selected note is under a slur, and which end it is. */
export function slurRole(score: Score, sel: Selection | null): 'start' | 'middle' | 'end' | null {
  return roleOf(score, sel, 'slur')?.role ?? null;
}

/**
 * Playback: the notes of a voice that a slur joins to the note after them (every note of each slur
 * but its last), by event id. One pass over the voice.
 */
export function slurredIds(part: Part, voice: VoiceNo): Set<string> {
  const { notes, spans } = read(part, 'slur', voice);
  const out = new Set<string>();
  for (const s of spans) for (let i = s.from; i < s.to; i++) out.add(notes[i].id);
  return out;
}

/** The kind of hairpin the selected note is under, if any. */
export function hairpinAt(score: Score, sel: Selection | null): HairpinKind | null {
  return roleOf(score, sel, 'hairpin')?.first.hairpinStart ?? null;
}

/**
 * One button does everything:
 *  - on a note with no mark: run one to the next note, and move the cursor there;
 *  - on the last note of one: stretch it a note further;
 *  - on its first note, or inside it: remove it.
 */
function toggleSpan(src: Score, sel: Selection, kind: Kind, hairpin?: HairpinKind): EditResult | null {
  const score = clone(src);
  const at = readAt(score, sel, kind);
  if (!at) return null;
  const { notes, spans, i } = at;
  const startsHere = spans.find((s) => s.from === i);
  const endsHere = spans.find((s) => s.to === i);
  const around = spans.find((s) => s.from < i && i < s.to);
  const within = startsHere ?? around;

  if (within) {
    // A crescendo asked for on a diminuendo (or the reverse) flips it instead of removing it.
    if (hairpin && notes[within.from].hairpinStart !== hairpin) {
      notes[within.from].hairpinStart = hairpin;
      return { score, selection: sel };
    }
    setStart(notes[within.from], kind, false);
    setEnd(notes[within.to], kind, false);
    return { score, selection: sel };
  }
  const next = i + 1;
  if (next >= notes.length) return null;
  if (endsHere) {
    setEnd(notes[i], kind, false);
    if (hairpin) notes[endsHere.from].hairpinStart = hairpin;
  } else setStart(notes[i], kind, true, hairpin);
  setEnd(notes[next], kind, true);
  return { score, selection: { partId: sel.partId, eventId: notes[next].id } };
}

/** Pull the end back by one note. A span over two notes is removed. */
function shortenSpan(src: Score, sel: Selection, kind: Kind): EditResult | null {
  const score = clone(src);
  const at = readAt(score, sel, kind);
  if (!at) return null;
  const { notes, spans, i } = at;
  const span = spans.find((s) => s.to === i) ?? spans.find((s) => s.from <= i && i <= s.to);
  if (!span) return null;
  setEnd(notes[span.to], kind, false);
  const to = span.to - 1;
  if (to === span.from) setStart(notes[span.from], kind, false);
  else setEnd(notes[to], kind, true);
  return { score, selection: { partId: sel.partId, eventId: notes[to].id } };
}

export const toggleSlur = (src: Score, sel: Selection) => toggleSpan(src, sel, 'slur');
export const shortenSlur = (src: Score, sel: Selection) => shortenSpan(src, sel, 'slur');
export const toggleHairpin = (src: Score, sel: Selection, kind: HairpinKind) => toggleSpan(src, sel, 'hairpin', kind);
export const shortenHairpin = (src: Score, sel: Selection) => shortenSpan(src, sel, 'hairpin');
