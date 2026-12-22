/**
 * Find and replace in the words of a score: lyrics (every verse), chord symbols, text (tempo and
 * expression text, rehearsal marks, staff and system text), titles (title, composer, the other
 * title-page lines, movement titles) and figures (figured bass, Roman numerals).
 *
 * findText lists the matches in reading order (bar by bar, staff by staff, moment by moment);
 * replaceText writes a new score with some or all of them replaced. Nothing here touches editor
 * state, so one Replace all is one edit and one undo step.
 *
 * Lyrics are searched a sung word at a time: the syllables a hyphen joins ("Freu-" "de") are read
 * as one word ("Freude"), so a search finds text inside a syllable and across syllables alike.
 * Chord symbols are searched as typed, with ♭ and ♯ read as b and #, so "Bb" finds what prints as
 * B♭; a replacement that would leave something that is not a chord symbol is skipped and counted.
 */
import { parseChord } from './chords';
import { eventTicks } from './durations';
import { capacityAt, clone } from './score';
import { metronomeSigns, VERSE_KINDS, type VerseKind } from './text';
import { rehearsalLabels } from './textmarks';
import { cleanFigures, cleanRoman } from './theory';
import { TITLE_DETAILS, type TitleDetail } from './titlePage';
import type { FreeText, NoteEvent, Score, VoiceNo } from './types';
import { voicesOf } from './voices';

/** What can be searched. Each is a tick box in the dialog. */
export type FindKind = 'lyrics' | 'chords' | 'text' | 'titles' | 'figures';
export const FIND_KINDS: readonly FindKind[] = ['lyrics', 'chords', 'text', 'titles', 'figures'];

export interface FindOptions {
  matchCase?: boolean;
  wholeWord?: boolean;
  /** The kinds to search; all of them when left out. */
  kinds?: readonly FindKind[];
}

/** The place a match's text is kept. */
export type FindField =
  | 'title'
  | 'composer'
  | TitleDetail
  | 'movement'
  | 'rehearsal'
  | 'freeText'
  | 'lyric'
  | 'chord'
  | 'tempo'
  | 'expr'
  | 'figured'
  | 'roman';

/** One syllable of a sung word: the note it is under and where its text sits in the joined word. */
export interface FindSyllable {
  eventId: string;
  /** Start of the syllable in `FindMatch.text`. */
  at: number;
  text: string;
}

export interface FindMatch {
  /** Unique among the matches of one search: the place and the position in its text. */
  key: string;
  kind: FindKind;
  field: FindField;
  /** The text searched, as kept in the score (a sung word: its syllables joined). */
  text: string;
  /** The match is text.slice(start, end). */
  start: number;
  end: number;
  /** Bar index (0 for what is on the title page). */
  measureIdx: number;
  /** Staff index, or -1 for what belongs to no staff (titles, rehearsal marks, system text). */
  partIdx: number;
  partId?: string;
  /** The note or rest the text is on (a sung word: the note of the first syllable the match touches). */
  eventId?: string;
  voice?: VoiceNo;
  /** Ticks from the start of the bar. */
  tick: number;
  /** Lyrics: the verse, 1 to 5. */
  verse?: number;
  /** Lyrics: every syllable of the word. */
  syllables?: FindSyllable[];
  /** Staff and system text: its id. */
  textId?: string;
}

export interface ReplaceResult {
  /** The new score (the score given, untouched, when nothing was replaced). */
  score: Score;
  replaced: number;
  /** Matches left alone: the result would not be a chord symbol (or a rehearsal mark would be left blank), or the text has changed since the search. */
  skipped: number;
}

const FIELD_KIND: Record<FindField, FindKind> = {
  title: 'titles',
  composer: 'titles',
  subtitle: 'titles',
  lyricist: 'titles',
  arranger: 'titles',
  dedication: 'titles',
  copyright: 'titles',
  movement: 'titles',
  rehearsal: 'text',
  freeText: 'text',
  tempo: 'text',
  expr: 'text',
  lyric: 'lyrics',
  chord: 'chords',
  figured: 'figures',
  roman: 'figures',
};

/** Order of the texts at one moment of one staff, top of the page to the bottom. */
const FIELD_RANK: Record<FindField, number> = {
  // Title page, top to bottom; the copyright line is last on the page but found with the rest.
  dedication: 0,
  title: 1,
  subtitle: 2,
  lyricist: 3,
  composer: 4,
  arranger: 5,
  copyright: 6,
  movement: 7,
  rehearsal: 8,
  tempo: 9,
  freeText: 10,
  chord: 11,
  lyric: 12,
  expr: 13,
  figured: 14,
  roman: 15,
};

// --- Matching ------------------------------------------------------------------------------------

/** ♭ and ♯ as the b and # they are typed with (one character for one, so positions stay put). */
function plainSigns(text: string): string {
  return text.replace(/♭/g, 'b').replace(/♯/g, '#');
}

/** What the user typed, for searching chord symbols: all the accidental signs as typed letters. */
export function chordQuery(text: string): string {
  return plainSigns(text).replace(/𝄫/gu, 'bb').replace(/𝄪/gu, '##');
}

const WORD_CHAR = /[\p{L}\p{N}_'’]/u;

function isWordChar(ch: string | undefined, chord: boolean): boolean {
  if (!ch) return false;
  return WORD_CHAR.test(ch) || (chord && ch === '#');
}

/** The last whole character before `i` and the first at `i` (a letter outside the basic plane is two units). */
function charBefore(text: string, i: number): string | undefined {
  if (i <= 0) return undefined;
  const low = text.charCodeAt(i - 1);
  return low >= 0xdc00 && low <= 0xdfff && i >= 2 ? text.slice(i - 2, i) : text[i - 1];
}

function charAt(text: string, i: number): string | undefined {
  const cp = text.codePointAt(i);
  return cp === undefined ? undefined : String.fromCodePoint(cp);
}

/** Every place `query` is in `text`, left to right, never overlapping. */
export function matchRanges(text: string, query: string, options: FindOptions = {}, chord = false): [number, number][] {
  let hay = chord ? plainSigns(text) : text;
  let needle = chord ? chordQuery(query) : query;
  if (!needle) return [];
  if (!options.matchCase) {
    // Lower-casing can change a text's length in a few alphabets; then the positions would be off, so compare as typed.
    const lowHay = hay.toLowerCase();
    const lowNeedle = needle.toLowerCase();
    if (lowHay.length === hay.length && lowNeedle.length === needle.length) {
      hay = lowHay;
      needle = lowNeedle;
    }
  }
  const out: [number, number][] = [];
  let from = 0;
  for (;;) {
    const i = hay.indexOf(needle, from);
    if (i < 0) break;
    const end = i + needle.length;
    if (!options.wholeWord || (!isWordChar(charBefore(hay, i), chord) && !isWordChar(charAt(hay, end), chord))) {
      out.push([i, end]);
      from = end;
    } else from = i + 1;
  }
  return out;
}

// --- Finding -------------------------------------------------------------------------------------

/** A place that holds text: where it is, and what is there. */
interface Place extends Omit<FindMatch, 'key' | 'start' | 'end' | 'kind'> {
  /** Unique for the place. */
  id: string;
}

const EVENT_FIELDS: [FindField, 'chordSymbol' | 'tempoText' | 'exprText' | 'figuredBass' | 'roman'][] = [
  ['chord', 'chordSymbol'],
  ['tempo', 'tempoText'],
  ['expr', 'exprText'],
  ['figured', 'figuredBass'],
  ['roman', 'roman'],
];

function wanted(options: FindOptions): Set<FindKind> {
  return new Set(options.kinds ?? FIND_KINDS);
}

/** Every text of the kinds asked for, in reading order. */
function places(score: Score, kinds: Set<FindKind>): Place[] {
  const out: Place[] = [];
  const top = { measureIdx: 0, partIdx: -1, tick: 0 };
  if (kinds.has('titles')) {
    if (score.title) out.push({ ...top, id: 'title', field: 'title', text: score.title });
    if (score.composer) out.push({ ...top, id: 'composer', field: 'composer', text: score.composer });
    for (const field of TITLE_DETAILS) {
      const text = score[field];
      if (text) out.push({ ...top, id: field, field, text });
    }
    score.bars.forEach((bar, m) => {
      if (bar.movement?.title) out.push({ ...top, id: `movement:${m}`, field: 'movement', measureIdx: m, text: bar.movement.title });
    });
  }
  if (kinds.has('text')) {
    for (const [m, label] of rehearsalLabels(score)) out.push({ ...top, id: `rehearsal:${m}`, field: 'rehearsal', measureIdx: m, text: label });
    score.bars.forEach((bar, m) => {
      for (const t of bar.texts ?? []) {
        const partIdx = t.place === 'system' ? -1 : score.parts.findIndex((p) => p.id === t.partId);
        out.push({
          id: `free:${t.id}`,
          field: 'freeText',
          measureIdx: m,
          partIdx,
          ...(partIdx >= 0 ? { partId: t.partId } : {}),
          tick: t.tick,
          text: t.text,
          textId: t.id,
        });
      }
    });
  }
  score.parts.forEach((part, partIdx) => {
    // Sung words still open at the end of a bar, by voice and verse: they carry on in the next bar.
    const open = new Map<string, Place>();
    part.measures.forEach((measure, m) => {
      const cap = capacityAt(score, m);
      for (const { voice, events } of voicesOf(measure)) {
        let tick = 0;
        for (const ev of events) {
          const here = { measureIdx: m, partIdx, partId: part.id, eventId: ev.id, voice, tick };
          for (const [field, prop] of EVENT_FIELDS) {
            const text = ev[prop];
            if (text && kinds.has(FIELD_KIND[field])) out.push({ ...here, id: `${field}:${ev.id}`, field, text });
          }
          if (kinds.has('lyrics')) {
            VERSE_KINDS.forEach((verseField, i) => {
              const lyric = ev[verseField];
              if (!lyric) return;
              const slot = `${voice}:${i}`;
              let word = open.get(slot);
              if (!word) {
                word = { ...here, id: `${verseField}:${ev.id}`, field: 'lyric', text: '', verse: i + 1, syllables: [] };
                out.push(word);
              }
              word.syllables?.push({ eventId: ev.id, at: word.text.length, text: lyric.text });
              word.text += lyric.text;
              if (lyric.hyphen) open.set(slot, word);
              else open.delete(slot);
            });
          }
          tick += eventTicks(ev, cap);
        }
      }
    });
  });
  return out.sort(
    (a, b) =>
      a.measureIdx - b.measureIdx ||
      a.partIdx - b.partIdx ||
      a.tick - b.tick ||
      FIELD_RANK[a.field] - FIELD_RANK[b.field] ||
      (a.voice ?? 0) - (b.voice ?? 0) ||
      (a.verse ?? 0) - (b.verse ?? 0),
  );
}

/** The syllable a position of a sung word falls in. */
function syllableAt(syllables: FindSyllable[], pos: number): FindSyllable {
  let found = syllables[0];
  for (const s of syllables) if (s.at <= pos) found = s;
  return found;
}

/** Every match of `query` in the score's text, in reading order. An empty query finds nothing. */
export function findText(score: Score, query: string, options: FindOptions = {}): FindMatch[] {
  if (!query) return [];
  const out: FindMatch[] = [];
  for (const place of places(score, wanted(options))) {
    const { id, ...rest } = place;
    for (const [start, end] of matchRanges(place.text, query, options, place.field === 'chord')) {
      const match: FindMatch = { ...rest, key: `${id}@${start}`, kind: FIELD_KIND[place.field], start, end };
      // A sung word: go to the note under the first syllable the match touches.
      if (place.syllables) match.eventId = syllableAt(place.syllables, start).eventId;
      out.push(match);
    }
  }
  return out;
}

// --- Replacing -----------------------------------------------------------------------------------

function tidy(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Replace ranges of a text, given left to right. */
function splice(text: string, ranges: [number, number][], replacement: string): string {
  let out = text;
  for (const [start, end] of [...ranges].reverse()) out = out.slice(0, start) + replacement + out.slice(end);
  return out;
}

/** Every note and rest by id. */
function eventsById(score: Score): Map<string, NoteEvent> {
  const out = new Map<string, NoteEvent>();
  for (const part of score.parts) for (const measure of part.measures) for (const { events } of voicesOf(measure)) for (const ev of events) out.set(ev.id, ev);
  return out;
}

/**
 * Replace ranges of a sung word, syllable by syllable. A match inside one syllable changes that
 * syllable. A match across syllables: a replacement of the same length keeps the word's split
 * ("Dei-ne" to "mei-ne"); hyphens in the replacement ("Glad-ness") share it out over the syllables
 * the match touched; any other goes where the match began. Returns the new text of each syllable
 * ("" for one left with nothing).
 */
function replaceInWord(syllables: FindSyllable[], ranges: [number, number][], replacement: string): string[] {
  const texts = syllables.map((s) => s.text);
  // Right to left, so the positions of the ranges still to do stay true.
  for (const [start, end] of [...ranges].reverse()) {
    const touched = syllables.map((_, i) => i).filter((i) => syllables[i].at < end && syllables[i].at + syllables[i].text.length > start);
    if (!touched.length) continue;
    if (touched.length === 1) {
      const i = touched[0];
      texts[i] = texts[i].slice(0, start - syllables[i].at) + replacement + texts[i].slice(end - syllables[i].at);
      continue;
    }
    let pieces: string[];
    if (!replacement.includes('-') && replacement.length === end - start) {
      // As long as what it replaces ("dein" for "Dein" in "Dei-ne"): each syllable keeps its share, so the word is split as before.
      let from = 0;
      pieces = touched.map((i) => {
        const share = Math.min(end, syllables[i].at + syllables[i].text.length) - Math.max(start, syllables[i].at);
        from += share;
        return replacement.slice(from - share, from);
      });
    } else {
      const split = replacement.split('-');
      pieces = split.length > touched.length ? [...split.slice(0, touched.length - 1), split.slice(touched.length - 1).join('')] : split;
    }
    touched.forEach((i, n) => {
      const piece = pieces[n] ?? '';
      const before = n === 0 ? texts[i].slice(0, start - syllables[i].at) : '';
      const after = n === touched.length - 1 ? texts[i].slice(end - syllables[i].at) : '';
      texts[i] = before + piece + after;
    });
  }
  return texts.map((t) => t.trim());
}

/**
 * Replace matches found by findText in this same score. Each is replaced where it was found; a
 * match whose text has changed since, or whose replacement would not be allowed there, is skipped
 * and counted. An empty replacement deletes the matched text (and the mark, if nothing is left).
 */
export function replaceText(src: Score, matches: readonly FindMatch[], replacement: string): ReplaceResult {
  const groups = new Map<string, FindMatch[]>();
  for (const m of matches) {
    const id = m.key.slice(0, m.key.lastIndexOf('@'));
    groups.set(id, [...(groups.get(id) ?? []), m]);
  }
  const score = clone(src);
  const events = eventsById(score);
  const labels = rehearsalLabels(score);
  let replaced = 0;
  let skipped = 0;

  for (const group of groups.values()) {
    const first = group[0];
    const ranges = [...new Map(group.map((m) => [m.start, [m.start, m.end] as [number, number]])).values()].sort((a, b) => a[0] - b[0]);
    const count = ranges.length;
    const skip = () => {
      skipped += count;
    };
    const ev = first.eventId ? events.get(first.eventId) : undefined;
    const bar = score.bars[first.measureIdx];

    switch (first.field) {
      case 'title':
      case 'composer': {
        if (score[first.field] !== first.text) skip();
        else {
          score[first.field] = tidy(splice(first.text, ranges, replacement));
          replaced += count;
        }
        break;
      }
      case 'subtitle':
      case 'lyricist':
      case 'arranger':
      case 'dedication':
      case 'copyright': {
        if (score[first.field] !== first.text) skip();
        else {
          // Line by line: a copyright notice may have several.
          const next = splice(first.text, ranges, replacement).split('\n').map(tidy).join('\n').trim();
          if (next) score[first.field] = next;
          else delete score[first.field];
          replaced += count;
        }
        break;
      }
      case 'movement': {
        if (bar?.movement?.title !== first.text) skip();
        else {
          bar.movement = { title: tidy(splice(first.text, ranges, replacement)) };
          replaced += count;
        }
        break;
      }
      case 'rehearsal': {
        const next = tidy(splice(first.text, ranges, replacement));
        // A blank mark takes the next letter in turn, which is not what was asked for.
        if (!bar || labels.get(first.measureIdx) !== first.text || !next) skip();
        else {
          bar.rehearsal = next;
          replaced += count;
        }
        break;
      }
      case 'freeText': {
        const list: FreeText[] = bar?.texts ?? [];
        const t = list.find((x) => x.id === first.textId);
        if (!bar || !t || t.text !== first.text) skip();
        else {
          const next = tidy(splice(first.text, ranges, replacement));
          if (next) t.text = next;
          else if (list.length > 1) bar.texts = list.filter((x) => x !== t);
          else delete bar.texts;
          replaced += count;
        }
        break;
      }
      case 'chord': {
        if (!ev || ev.chordSymbol !== first.text) skip();
        else {
          const next = splice(first.text, ranges, chordQuery(replacement)).replace(/\s+/g, '');
          // Text that was never a chord symbol ("N.C.") is kept as typed, before and after.
          if (next && parseChord(first.text) && !parseChord(next)) skip();
          else {
            if (next) ev.chordSymbol = next;
            else delete ev.chordSymbol;
            replaced += count;
          }
        }
        break;
      }
      case 'tempo':
      case 'expr':
      case 'figured':
      case 'roman': {
        const prop = ({ tempo: 'tempoText', expr: 'exprText', figured: 'figuredBass', roman: 'roman' } as const)[first.field];
        if (!ev || ev[prop] !== first.text) skip();
        else {
          const raw = splice(first.text, ranges, replacement);
          const next = first.field === 'tempo' ? metronomeSigns(tidy(raw)) : first.field === 'expr' ? tidy(raw) : first.field === 'figured' ? cleanFigures(raw) : cleanRoman(raw);
          if (next) ev[prop] = next;
          else delete ev[prop];
          replaced += count;
        }
        break;
      }
      case 'lyric': {
        const verse: VerseKind = VERSE_KINDS[(first.verse ?? 1) - 1];
        const syllables = first.syllables ?? [];
        const notes = syllables.map((s) => events.get(s.eventId));
        if (!syllables.length || notes.some((n, i) => n?.[verse]?.text !== syllables[i].text)) skip();
        else {
          const texts = replaceInWord(syllables, ranges, replacement);
          const last = notes[notes.length - 1]?.[verse]?.hyphen;
          const kept = texts.map((t, i) => (t ? i : -1)).filter((i) => i >= 0);
          texts.forEach((text, i) => {
            const note = notes[i] as NoteEvent;
            if (!text) delete note[verse];
            // The word's syllables stay joined; its last one ends the word as the old last one did.
            else if (i !== kept[kept.length - 1] || last) note[verse] = { text, hyphen: true };
            else note[verse] = { text };
          });
          replaced += count;
        }
        break;
      }
    }
  }
  return replaced ? { score, replaced, skipped } : { score: src, replaced: 0, skipped };
}

/** Replace every match of `query` (Replace all). */
export function replaceAll(score: Score, query: string, options: FindOptions, replacement: string): ReplaceResult {
  return replaceText(score, findText(score, query, options), replacement);
}

/** The match to show after `current` (dir 1) or before it (dir -1), going round at the ends. -1 when there are none. */
export function stepMatch(count: number, current: number, dir: 1 | -1): number {
  if (count <= 0) return -1;
  if (current < 0 || current >= count) return dir === 1 ? 0 : count - 1;
  return (current + dir + count) % count;
}
