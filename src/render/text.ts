/**
 * Lyrics under the staff and chord symbols above it. Each system keeps one lyric line and one
 * chord line per staff, placed clear of the notes, dynamics and hairpins on that system.
 */
import { Annotation, type Modifier, type RenderContext, type StaveNote } from './vexflow';
import type { ChordLook } from '../model/chordView';
import { chordRoomText, isCapoText, lookOf } from './chordLooks';
import { DYNAMIC_GLYPHS } from './glyphs';
import { drawStringNumber } from './stringmarks';
import { CLEF_BOTTOM_LINE, diatonic } from '../model/pitch';
import type { FreeText, NoteEvent, Part, VoiceNo } from '../model/types';
import type { FoundText } from '../model/freetext';
import { eventTicks } from '../model/durations';
import { clefAt } from '../model/score';
import { allEvents, voicesOf, voiceStem } from '../model/voices';
import { MAX_VERSES, topVerse, VERSE_KINDS, verseLyric } from '../model/text';
import { lineAbove, overlaps, type Box, type Skyline } from './skyline';
// Drag items: text marks moved by hand.
import { barOwner, itemKey } from '../model/offsets';
import type { Offset } from '../model/types';
import { closeItem, openItem } from './items';
// Theory tools: figured bass and Roman numerals under the staff.
import { drawFigures, drawRoman, FIG_ROW, theoryHeight, theoryNeeds } from './theory';

/** Font sizes in points, as VexFlow takes them. */
const LYRIC_PT = 10.5;
const CHORD_PT = 12;
const CHORD_SMALL_PT = 8.5;
/** Where the lyric line and chord line sit when nothing is in the way: below the bottom line, above the top line. */
const LYRIC_GAP = 26;
const CHORD_GAP = 14;
/** Lyrics of voices 2 to 4 go on a line of their own under voice 1's. */
const VERSE_STEP = 17;
/** Distance kept from the lowest (or highest) ink. */
const CLEAR = 16;

// --- Room in the layout ----------------------------------------------------------------------------

const spacers = new WeakSet<Modifier>();

function spacer(text: string, pt: number, left: boolean): Annotation {
  const a = new Annotation(text).setFont('Academico', pt).setJustification(left ? 'left' : 'center');
  spacers.add(a);
  return a;
}

/** Invisible stand-ins for the text, so VexFlow spaces the notes wide enough for it. */
export function addTextRoom(ev: NoteEvent, note: StaveNote): void {
  // Text leftovers: one stand-in for the widest verse (VexFlow adds up the widths of stacked ones).
  const sung = VERSE_KINDS.map((k) => ev[k])
    .filter((l): l is NonNullable<typeof l> => !!l)
    .map((l) => `${l.text}${l.hyphen ? ' – ' : ' '}`)
    .sort((a, b) => b.length - a.length)[0];
  if (sung) note.addModifier(spacer(sung, LYRIC_PT, false), 0);
  if (ev.chordSymbol) note.addModifier(spacer(`${chordRoomText(ev)}  `, CHORD_PT, true), 0);
  // Theory tools: room for a Roman numeral or the stacks of figured bass (one stand-in, the wider), in digits' widths.
  const romanChars = ev.roman ? ev.roman.replace(/\d/g, '').length + (/\d/.test(ev.roman) ? 0.8 : 0) : 0;
  const figureChars = ev.figuredBass && ev.pitches.length ? ev.figuredBass.split('-').length * 1.4 : 0;
  const theory = Math.round(Math.max(romanChars, figureChars));
  if (theory > 2) note.addModifier(spacer('0'.repeat(theory), 12, true), 0);
}

/** Take the stand-ins off once the bar is formatted, so they are neither drawn nor counted as ink. */
export function removeTextRoom(notes: StaveNote[]): void {
  for (const note of notes) {
    const holder = note as unknown as { modifiers: Modifier[] };
    if (holder.modifiers.some((m) => spacers.has(m))) holder.modifiers = holder.modifiers.filter((m) => !spacers.has(m));
  }
}

// --- Vertical room, estimated before drawing -------------------------------------------------------

export interface TextRoom {
  /** Extra space to add above and below each staff. */
  above: number[];
  below: number[];
  /** Lowest lyric and chord lines the notes allow, measured from the bottom and top staff lines. */
  lyricGap: number[];
  chordGap: number[];
  /** Voice 1 has lyrics on this system; then those of voices 2 to 4 go on a second line under them. */
  firstLine: boolean[];
  chords: boolean[];
  /** Voice 2, 3 or 4 has lyrics on this system (their shared line under voice 1's). */
  sung2: boolean[];
  /** Text leftovers: the highest verse (2–5) sung on this system, or 0; verses 2 up to it each get a line. */
  verses: number[];
  /** Pedalling: where the pedal line sits under the bottom staff line, when the staff has pedal marks here (else 0). */
  pedalGap: number[];
  /** Theory tools: where the first line of figured bass (or the Roman numerals) sits under the bottom staff line (else 0). */
  theoryGap: number[];
}

/** How far notes reach below and above the staff, from their pitches and stems (5 units a step). */
function reach(part: Part, measureIdx: number, events: NoteEvent[], stem: 0 | 1 | -1) {
  let below = 0;
  let above = 0;
  // Each note is measured in the clef it is drawn in (clef changes, mid-bar ones too).
  let tick = 0;
  for (const ev of events) {
    const at = tick;
    tick += eventTicks(ev, Infinity);
    if (!ev.pitches.length) continue;
    const bottom = CLEF_BOTTOM_LINE[clefAt(part, measureIdx, at)];
    const top = bottom + 8;
    const ds = ev.pitches.map(diatonic);
    const lo = Math.min(...ds);
    const hi = Math.max(...ds);
    const down = stem ? stem === -1 : (lo + hi) / 2 >= bottom + 4;
    below = Math.max(below, (bottom - lo) * 5 + 6, down ? (bottom - lo) * 5 + 38 : 0);
    // Marks above the note: articulations, and stacked fingering, harmonic and pizz./arco.
    const marks =
      (ev.artics ?? []).filter((a) => a !== 'staccato' && a !== 'tenuto' && a !== 'accent').length +
      (ev.fingering?.length ?? 0) +
      (ev.harmonic ? 1 : 0) +
      (ev.pizz ? 1 : 0);
    above = Math.max(above, (hi - top) * 5 + 6 + marks * 12, down ? 0 : (hi - top) * 5 + 38);
  }
  return { below, above };
}

export function textRoom(parts: Part[], first: number, last: number, free: FoundText[] = []): TextRoom {
  const room: TextRoom = { above: [], below: [], lyricGap: [], chordGap: [], firstLine: [], chords: [], sung2: [], verses: [], pedalGap: [], theoryGap: [] };
  parts.forEach((part) => {
    // Text leftovers: staff text above or below this staff.
    const freeAbove = free.some((f) => f.text.place === 'above' && f.text.partId === part.id);
    const freeBelow = free.some((f) => f.text.place === 'below' && f.text.partId === part.id);
    // Text in one bar is likely to stack: room for as many lines as the fullest bar has.
    const stackAbove = freeStack(free, (t) => t.place === 'above' && t.partId === part.id);
    const stackBelow = freeStack(free, (t) => t.place === 'below' && t.partId === part.id);
    let below = 0;
    let above = 0;
    let lyrics = false;
    let chords = false;
    let marks = false;
    // Text and string markings: lines of fingering, harmonics and pizz./arco stacked above the staff; circled strings below.
    let stacked = 0;
    let circled = false;
    let sung1 = false;
    let sung2 = false;
    let verses = 0;
    let pedal = false;
    for (let m = first; m <= last; m++) {
      const voices = voicesOf(part.measures[m]);
      for (const { voice, events: evs } of voices) {
        const stem = voiceStem(voice, voices.length > 1);
        const r = reach(part, m, evs, stem);
        below = Math.max(below, r.below);
        above = Math.max(above, r.above);
        for (const ev of evs) {
          const top = topVerse(ev);
          lyrics ||= top > 0;
          if (top > 1) verses = Math.max(verses, top);
          chords ||= !!ev.chordSymbol;
          marks ||= !!(ev.dynamic || ev.hairpinStart || ev.hairpinEnd || ev.exprText);
          // Voice 1 sings on the first lyric line; voices 2 to 4 share the second.
          sung1 ||= voice === 1 && !!ev.lyric;
          sung2 ||= voice !== 1 && !!ev.lyric;
          if (stem !== -1) stacked = Math.max(stacked, (ev.pitches.length ? (ev.fingering?.length ?? 0) + (ev.harmonic ? 1 : 0) : 0) + (ev.pizz ? 1 : 0));
          circled ||= !!ev.stringNo && ev.pitches.length > 0;
          pedal ||= !!ev.pedal;
        }
      }
    }
    let lyricGap = Math.max(LYRIC_GAP, below + CLEAR);
    // Dynamics and hairpins have their own line under the staff; lyrics go below it.
    if (marks) lyricGap = Math.max(lyricGap, Math.max(30, below + 20) + 22);
    // Staff text below takes a line under the dynamics, so the lyrics go further down.
    if (freeBelow) lyricGap = Math.max(lyricGap, Math.max(30, below + 20) + (marks ? 18 : 0) + 22);
    const chordGap = Math.max(CHORD_GAP, above + 8);
    const lines = (sung1 && sung2 ? VERSE_STEP : 0) + (verses ? (verses - 1) * VERSE_STEP : 0);
    room.lyricGap.push(lyricGap);
    room.chordGap.push(chordGap);
    room.firstLine.push(sung1);
    room.chords.push(chords);
    room.sung2.push(sung2);
    room.verses.push(verses);
    const freeLow = freeBelow ? Math.max(0, Math.max(30, below + 20) + (marks ? 18 : 0) + 8 - 34) : 0;
    // Pedalling: the pedal line goes under everything else below the staff (staff text below included).
    const underFree = freeBelow ? Math.max(30, below + 20) + (marks ? 18 : 0) + stackBelow * FREE_STACK + PEDAL_STEP : 0;
    const pedalGap = pedal ? (lyrics ? lyricGap + lines + PEDAL_STEP : Math.max(PEDAL_GAP, below + CLEAR + 4, marks ? Math.max(30, below + 20) + PEDAL_STEP : 0, underFree)) : 0;
    room.pedalGap.push(pedalGap);
    room.below.push(Math.max(lyrics ? Math.max(0, lyricGap + lines + 6 - 34) : 0, circled ? 12 : 0, freeLow + stackBelow * FREE_STACK, pedal ? pedalGap + 8 - 34 : 0));
    // Theory tools: figured bass, then Roman numerals, under everything else below the staff.
    const theory = theoryNeeds(part, first, last);
    let theoryGap = 0;
    if (theory.rows || theory.roman) {
      theoryGap = Math.max(LYRIC_GAP - 4, below + CLEAR + 6, marks ? 54 : 0, freeBelow ? Math.max(30, below + 20) + (marks ? 18 : 0) + stackBelow * FREE_STACK + 24 : 0);
      if (lyrics) theoryGap = Math.max(theoryGap, lyricGap + lines + 20);
      if (pedal) theoryGap = Math.max(theoryGap, pedalGap + 22);
      const last = room.below.length - 1;
      room.below[last] = Math.max(room.below[last], theoryGap + theoryHeight(theory.rows, theory.roman) - 34);
    }
    room.theoryGap.push(theoryGap);
    const high = Math.max(chords ? Math.max(0, chordGap + 14 - 28) : 0, stacked ? stacked * 12 + 2 : 0);
    room.above.push(freeAbove ? Math.max(high + 16, above + 18 - 20, 6) + stackAbove * FREE_STACK : high);
  });
  return room;
}

/** Lines of free text beyond the first that the fullest bar may stack (at most two more). */
export function freeStack(free: FoundText[], which: (t: FreeText) => boolean): number {
  const perBar = new Map<number, number>();
  for (const f of free) if (which(f.text)) perBar.set(f.measureIdx, (perBar.get(f.measureIdx) ?? 0) + 1);
  return Math.min(2, Math.max(0, ...[...perBar.values()].map((n) => n - 1)));
}

// --- Drawing ---------------------------------------------------------------------------------------

interface Placed {
  ev: NoteEvent;
  note: StaveNote;
  /** Lyric line: 0 for voice 1, 1 for voices 2 to 4 (they share voice 2's line). */
  voice: 0 | 1;
  /** The dynamics line under this note, where its expression text goes. */
  markY: number;
}

/** Where a staff's text lines ended up on one system, in the system's own units. */
export interface TextLines {
  lyricY: number;
  /** The lyric line of voices 2 to 4: under voice 1's when that has lyrics here, otherwise the same line. */
  lyric2Y: number;
  chordY: number;
  /** Text and string markings: the verse 2 line, the expression text line, the tempo text line (top staff). */
  verse2Y: number;
  /** Text leftovers: the line of each verse, by number (index 1 is verse 1 of voice 1; 2 to 5 follow verse2Y down). */
  verseY: number[];
  exprY: number;
  tempoY: number;
  /** Theory tools: the first line of figured bass, and the Roman numeral line. */
  figuredY: number;
  romanY: number;
}

/** Collects one system's text while its bars are drawn, then draws it on lines that suit the whole system. */
export class SystemText {
  private placed: Placed[][];
  private lowest: number[];
  private highest: number[];
  private markY: number[];
  private rehearsals: { x: number; label: string; measureIdx?: number; offset?: Offset }[] = [];
  // --- Text leftovers: free text, and where each moment of each bar is on each staff.
  private moments = new Map<string, { tick: number; x: number }[]>();
  private free: { pi: number; measureIdx: number; text: FreeText }[] = [];
  /** Where each piece of free text was drawn, in the system's units: filled by draw(). */
  freeBoxes: FreeTextBox[] = [];
  private freeBelowY: number[] = [];
  private reserved: { left: number; right: number }[] = [];
  private strings: { pi: number; n: number; x: number; low: number; ev?: NoteEvent }[] = [];
  private pedals: { pi: number; mark: NonNullable<NoteEvent['pedal']>; x: number; ev?: NoteEvent }[] = [];
  /** Layout quality: where the dynamics and hairpins of each staff were drawn, for expression text to keep clear of. */
  private markBoxes: Box[][] = [];
  private pedalYs: number[] = [];
  // --- Lines and ornaments: pedal marks as bracket lines ---
  /** Set before draw() to draw pedal marks as brackets: whether each staff's pedal is down at the start of the system, and where the system's notes begin and end. */
  pedalLine: { held: boolean[]; left: number; right: number } | null = null;
  /** Set before draw(): the chord diagrams that will stand over each staff's chord symbols. */
  diagrams: { pi: number; x: number; h: number }[] = [];
  /** After draw(): whether each staff's pedal is still down at the end of the system. */
  pedalHeldAfter: boolean[] = [];
  /** After draw(): the baseline of the lowest dynamics, pedal mark or lyric under each staff (-Infinity when none). */
  belowY: number[] = [];

  constructor(
    private room: TextRoom,
    count: number,
  ) {
    this.placed = Array.from({ length: count }, () => []);
    this.lowest = Array(count).fill(-Infinity);
    this.highest = Array(count).fill(Infinity);
    this.markY = Array(count).fill(-Infinity);
  }

  /** Called for every note and rest as it is drawn. `markY` is the line its dynamics use. */
  note(pi: number, voiceNo: VoiceNo, ev: NoteEvent, note: StaveNote, markY: number): void {
    if (ev.pitches.length) {
      const bb = note.getBoundingBox();
      this.lowest[pi] = Math.max(this.lowest[pi], bb.getY() + bb.getH());
      this.highest[pi] = Math.min(this.highest[pi], bb.getY());
      if (ev.dynamic || ev.hairpinStart || ev.hairpinEnd) this.markY[pi] = Math.max(this.markY[pi], markY);
    }
    if (ev.exprText) this.markY[pi] = Math.max(this.markY[pi], markY);
    if (ev.stringNo && ev.pitches.length) {
      const bb = note.getBoundingBox();
      this.strings.push({ pi, n: ev.stringNo, x: (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2, low: bb.getY() + bb.getH(), ev });
    }
    if (ev.pedal) this.pedals.push({ pi, mark: ev.pedal, x: note.getNoteHeadBeginX(), ev });
    if (ev.chordSymbol || topVerse(ev) || ev.exprText || ev.tempoText || ev.figuredBass || ev.roman) this.placed[pi].push({ ev, note, voice: voiceNo === 1 ? 0 : 1, markY });
  }

  /** Text leftovers: a note or rest of staff `pi` starts at `tick` of bar `measureIdx`, its head at `x`. */
  moment(pi: number, measureIdx: number, tick: number, x: number): void {
    const key = `${pi}|${measureIdx}`;
    const list = this.moments.get(key) ?? [];
    if (!list.some((p) => p.tick === tick)) list.push({ tick, x });
    else for (const p of list) if (p.tick === tick) p.x = Math.min(p.x, x);
    this.moments.set(key, list);
  }

  /** Text leftovers: something already on the system text line (the opening metronome mark), for system text to keep clear of. */
  reserveSystemLine(left: number, right: number): void {
    this.reserved.push({ left, right });
  }

  /** Text leftovers: staff text of staff `pi`, or system text (pi 0, the top staff). */
  freeText(pi: number, measureIdx: number, text: FreeText): void {
    this.free.push({ pi, measureIdx, text });
  }

  /** The x of a moment: the note there, or a point between the notes either side of it. */
  momentX(pi: number, measureIdx: number, tick: number): number | null {
    const list = [...(this.moments.get(`${pi}|${measureIdx}`) ?? [])].sort((a, b) => a.tick - b.tick);
    if (!list.length) return null;
    let before = list[0];
    for (const p of list) if (p.tick <= tick) before = p;
    const after = list.find((p) => p.tick > tick);
    if (!after || before.tick >= tick) return before.x;
    return before.x + ((after.x - before.x) * (tick - before.tick)) / (after.tick - before.tick);
  }

  /** Layout quality: the dynamics and hairpins drawn under staff `pi`. */
  marks(pi: number, boxes: Box[]): void {
    this.markBoxes[pi] = boxes;
  }

  /** A rehearsal mark at the start of a bar, drawn on the tempo line (drag items: moved by `offset`). */
  rehearsal(x: number, label: string, measureIdx?: number, offset?: Offset): void {
    this.rehearsals.push({ x, label, measureIdx, offset });
  }

  /** Theory tools: figured bass and Roman numerals of staff `pi`, below its other text; sets their lines in `at`. */
  private drawTheory(ctx: RenderContext, pi: number, bottom: number, at: TextLines, sky?: Skyline): void {
    const items = this.placed[pi];
    const gap = this.room.theoryGap[pi];
    const sung = Math.max(0, ...items.map((p) => topVerse(p.ev)));
    let y = Math.max(bottom + gap, this.lowest[pi] + CLEAR + 4, Number.isFinite(this.markY[pi]) ? this.markY[pi] + 24 : -Infinity);
    if (sung) y = Math.max(y, (sung > 1 ? at.verseY[sung] : Math.max(at.lyricY, at.lyric2Y)) + 20);
    // Layout quality: under all the ink of the staff (slurs, dynamics, expression text).
    if (sky && this.room.theoryGap[pi]) y = Math.max(y, sky.bottomOver(sky.x0, sky.x1) + CLEAR + 4);
    const figured = items.filter((p) => p.ev.figuredBass && p.ev.pitches.length);
    const rows = Math.max(0, ...figured.map((p) => (p.ev.figuredBass ?? '').split('-').reduce((n, c) => Math.max(n, c.split('/').length), 0)));
    at.figuredY = y;
    at.romanY = y + (rows ? rows * FIG_ROW + 6 : 0);
    if (!gap) return;
    // Drag items: figured bass and Roman numerals move up and down by hand.
    for (const p of figured) {
      openItem(ctx, itemKey('figured', p.ev.id), p.ev.offsets?.figured);
      drawFigures(ctx, p.ev.figuredBass as string, p.note.getNoteHeadBeginX(), at.figuredY);
      closeItem(ctx);
    }
    for (const p of items) {
      if (!p.ev.roman) continue;
      openItem(ctx, itemKey('roman', p.ev.id), p.ev.offsets?.roman);
      drawRoman(ctx, p.ev.roman, p.note.getNoteHeadBeginX(), at.romanY);
      closeItem(ctx);
    }
    // Layout quality: the figures count as ink, so the system's height takes them in.
    if (sky) sky.add({ x: sky.x0, y: at.figuredY - 12, w: 1, h: at.romanY - at.figuredY + 18 });
  }

  /** Draw every staff's text. `lines` gives each staff's top and bottom line. */
  draw(ctx: RenderContext, lines: { top: number; bottom: number }[], tempoLift = 0, skies: Skyline[] = []): TextLines[] {
    const out = lines.map(({ top, bottom }, pi) => {
      const room = this.room;
      const sky = skies[pi];
      let lyricY = bottom + room.lyricGap[pi];
      lyricY = Math.max(lyricY, this.lowest[pi] + CLEAR, this.markY[pi] + 22);
      // Layout quality: lyrics go under all the ink of the staff (slurs, beams and tuplets too).
      const words = this.placed[pi].filter((p) => topVerse(p.ev) > 0);
      if (sky && words.length) lyricY = Math.max(lyricY, sky.bottomOver(sky.x0, sky.x1) + CLEAR - 2);
      // Text leftovers: staff text below sits under the dynamics line; lyrics keep clear of it.
      const freeBelowY = Math.max(bottom + 30, this.lowest[pi] + 16, Number.isFinite(this.markY[pi]) ? this.markY[pi] + 18 : -Infinity);
      if (this.free.some((f) => f.pi === pi && f.text.place === 'below')) lyricY = Math.max(lyricY, freeBelowY + 22);
      this.freeBelowY[pi] = freeBelowY;
      let chordY = Math.min(top - room.chordGap[pi], this.highest[pi] - 8);
      // Layout quality: chord symbols share a line, just clear of the ink under each of them.
      const chordItems = this.placed[pi].filter((p) => p.ev.chordSymbol);
      if (sky && chordItems.length) {
        const spans = chordItems.map((p) => ({ left: p.note.getNoteHeadBeginX(), right: p.note.getNoteHeadBeginX() + chordWidth(ctx, lookOf(p.ev)) }));
        chordY = Math.min(top - room.chordGap[pi], lineAbove(sky, spans, Infinity, 3, 6));
        for (const sp of spans) sky.add({ x: sp.left, y: chordY - 13, w: sp.right - sp.left, h: 16 });
      }
      const lyric2Y = room.firstLine[pi] ? lyricY + VERSE_STEP : lyricY;
      const verse2Y = (room.sung2[pi] ? lyric2Y : lyricY) + VERSE_STEP;
      const exprY = Number.isFinite(this.markY[pi]) ? this.markY[pi] : bottom + 30;
      const verseY = [lyricY, lyricY, ...Array.from({ length: MAX_VERSES - 1 }, (_, k) => verse2Y + k * VERSE_STEP)];
      const at: TextLines = { lyricY, lyric2Y, chordY, verse2Y, verseY, exprY, tempoY: top - 20, figuredY: 0, romanY: 0 };
      const items = this.placed[pi];
      for (const voice of [0, 1] as const) {
        drawLyrics(
          ctx,
          items.filter((p) => p.ev.lyric && p.voice === voice),
          voice === 1 ? at.lyric2Y : lyricY,
        );
      }
      for (let n = 2; n <= MAX_VERSES; n++) {
        drawLyrics(
          ctx,
          items.filter((p) => verseLyric(p.ev, n)),
          verseY[n],
          (ev) => verseLyric(ev, n),
          VERSE_ITEMS[n],
        );
      }
      for (const p of items) {
        if (!p.ev.chordSymbol) continue;
        // Drag items: a chord symbol moves anywhere by hand.
        openItem(ctx, itemKey('chord', p.ev.id), p.ev.offsets?.chord);
        drawChord(ctx, lookOf(p.ev), p.note.getNoteHeadBeginX(), chordY);
        closeItem(ctx);
      }
      for (const p of items) if (p.ev.exprText) drawExpression(ctx, p, this.markBoxes[pi] ?? [], sky);
      // Theory tools: figured bass under the bass notes, then Roman numerals under it.
      this.drawTheory(ctx, pi, bottom, at, sky);
      return at;
    });
    // Pedalling: Ped. and * on a line of their own under the staff, below the lyrics and dynamics.
    let pedalYs: number[] = [];
    const bracketed = !!this.pedalLine && (this.pedals.length > 0 || this.pedalLine.held.some(Boolean));
    if (this.pedals.length || bracketed) {
      const ys = lines.map(({ bottom }, pi) => {
        const at = out[pi];
        const sung = this.placed[pi].some((p) => topVerse(p.ev) > 0);
        // Text leftovers: under the lowest verse sung here, and under staff text below.
        const lowestVerse = Math.max(0, ...this.placed[pi].map((p) => topVerse(p.ev)));
        const freeLow = this.free.some((f) => f.pi === pi && f.text.place === 'below') ? (this.freeBelowY[pi] ?? 0) + PEDAL_STEP : 0;
        return Math.max(bottom + (this.room.pedalGap[pi] || PEDAL_GAP), this.lowest[pi] + CLEAR + 4, this.markY[pi] + PEDAL_STEP, freeLow, sung ? Math.max(at.lyric2Y, lowestVerse > 1 ? at.verseY[lowestVerse] : 0) + PEDAL_STEP : 0);
      });
      if (this.pedalLine) this.pedalHeldAfter = drawPedalBrackets(ctx, this.pedals, ys, this.pedalLine);
      else drawPedals(ctx, this.pedals, ys);
      this.pedalYs = ys;
      pedalYs = ys.map((y, pi) => (this.pedals.some((p) => p.pi === pi) || this.pedalLine?.held[pi] ? y : -Infinity));
    } else if (this.pedalLine) this.pedalHeldAfter = [...this.pedalLine.held];
    // Lines and ornaments: the lowest text under each staff, for octave lines below to clear.
    this.belowY = out.map((at, pi) => {
      const lowestVerse = Math.max(0, ...this.placed[pi].map((p) => topVerse(p.ev)));
      const sung = lowestVerse > 0 ? Math.max(at.lyric2Y, at.verseY[lowestVerse] ?? at.lyricY) : -Infinity;
      return Math.max(this.markY[pi], pedalYs[pi] ?? -Infinity, sung);
    });
    // String numbers: circled, under the staff and clear of the note.
    for (const s of this.strings) {
      if (s.ev) openItem(ctx, itemKey('string', s.ev.id), s.ev.offsets?.string);
      drawStringNumber(ctx, s.n, s.x, Math.max(lines[s.pi].bottom + 13, s.low + 10));
      if (s.ev) closeItem(ctx);
    }
    // System text: tempo text and rehearsal marks above the top staff, clear of its notes and chord symbols.
    if (out.length) {
      const top = lines[0].top;
      let y = Math.min(top - TEMPO_GAP, this.highest[0] - 12) - tempoLift;
      if (this.room.chords[0]) y = Math.min(y, out[0].chordY - 18);
      // Layout quality: the tempo line clears the ink (chord symbols included) under each tempo text and rehearsal mark.
      const sky = skies[0];
      if (sky) {
        const spans = [
          ...this.placed.flat().filter((p) => p.ev.tempoText).map((p) => ({ left: p.note.getNoteHeadBeginX(), right: p.note.getNoteHeadBeginX() + tempoRun(ctx, p.ev.tempoText as string, 0, 0, false) })),
          ...this.rehearsals.map((r) => ({ left: r.x - 2, right: r.x + 30 })),
        ];
        if (spans.length) y = Math.min(y, lineAbove(sky, spans, Infinity, 5, 6) - tempoLift);
      }
      out[0].tempoY = y;
      for (const at of out) at.tempoY = y;
      const taken = drawSystemText(
        ctx,
        this.placed.flat().filter((p) => p.ev.tempoText),
        this.rehearsals,
        y,
      );
      if (sky) for (const t of taken) sky.add({ x: t.left, y: y - 16, w: t.right - t.left, h: 20 });
      const momentX = (pi: number, m: number, tick: number) => this.momentX(pi, m, tick);
      // Capo: "Capo 3" goes over the chord diagrams, which are drawn later.
      for (const d of this.diagrams)
        if (this.free.some((f) => f.pi === d.pi && isCapoText(f.text.id))) skies[d.pi]?.add({ x: d.x, y: out[d.pi].chordY - 17 - d.h, w: 36, h: d.h });
      this.freeBoxes = drawFreeTexts(ctx, { free: this.free, highest: this.highest, room: this.room, belowY: this.freeBelowY, momentX, skies }, lines, out, [...taken, ...this.reserved]);
    }
    // Layout quality: the text lines under each staff count as ink, so the system's height takes them in.
    out.forEach((at, pi) => {
      const sky = skies[pi];
      if (!sky) return;
      const sung = Math.max(0, ...this.placed[pi].map((p) => topVerse(p.ev)));
      const low = sung ? Math.max(at.lyricY, sung > 1 ? at.verseY[sung] : 0, this.placed[pi].some((p) => p.voice === 1 && p.ev.lyric) ? at.lyric2Y : 0) : -Infinity;
      if (Number.isFinite(low)) sky.add({ x: sky.x0, y: low - 10, w: 1, h: 14 });
      if (this.pedals.some((p) => p.pi === pi)) sky.add({ x: sky.x0, y: (this.pedalYs[pi] ?? 0) - 14, w: 1, h: 18 });
    });
    return out;
  }
}

// --- Text leftovers: free text -----------------------------------------------------------------------

/** Where a piece of free text was drawn: its box, for selecting and dragging it. */
export interface FreeTextBox {
  id: string;
  measureIdx: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

const FREE_PT = 12;
const SYSTEM_FREE_PT = 13;
/** A staff space, in layout units: offsets are stored in staff spaces. */
const SPACE = 10;
/** How far stacked free text moves out from the line it would sit on. */
const FREE_STACK = 16;

function freeFont(ctx: RenderContext, style: FreeText['style'], pt: number): void {
  if (style === 'italic') ctx.setFont('Academico', pt, 'normal', 'italic');
  else if (style === 'bold') ctx.setFont('Academico', pt, 'bold');
  else ctx.setFont('Academico', pt);
}

interface FreeDraw {
  free: { pi: number; measureIdx: number; text: FreeText }[];
  highest: number[];
  room: TextRoom;
  belowY: number[];
  momentX(pi: number, measureIdx: number, tick: number): number | null;
  /** Layout quality: each staff's skyline; free text then sits just clear of the ink under or over it. */
  skies?: Skyline[];
}

/** Draw a system's free text and return where each piece went. `taken` is what the system line already holds (tempo text, rehearsal marks). */
function drawFreeTexts(
  ctx: RenderContext,
  d: FreeDraw,
  lines: { top: number; bottom: number }[],
  at: TextLines[],
  taken: { left: number; right: number }[],
): FreeTextBox[] {
  const boxes: FreeTextBox[] = [];
  // Lines each kind of free text sits on, before stacking: above and below each staff, and the system line.
  const groups = new Map<string, { left: number; right: number; level: number }[]>();
  if (taken.length) groups.set('system', taken.map((b) => ({ ...b, level: 0 })));
  const items = [...d.free].sort((a, b) => a.measureIdx - b.measureIdx || a.text.tick - b.text.tick);
  ctx.save();
  for (const { pi, measureIdx, text } of items) {
    const x0 = d.momentX(pi, measureIdx, text.tick);
    if (x0 === null) continue;
    const system = text.place === 'system';
    const pt = system ? SYSTEM_FREE_PT : FREE_PT;
    freeFont(ctx, text.style, pt);
    const w = ctx.measureText(text.text).width + (text.style === 'boxed' ? 10 : 0);
    const { top, bottom } = lines[pi];
    let base: number;
    let dir: 1 | -1;
    if (system) {
      base = at[0].tempoY;
      dir = -1;
    } else if (text.place === 'above') {
      base = Math.min(top - 12, d.highest[pi] - 8, d.room.chords[pi] ? at[pi].chordY - 18 : Infinity);
      dir = -1;
    } else {
      base = d.belowY[pi] ?? bottom + 30;
      dir = 1;
    }
    // Stack text that would overlap other text on the same line.
    const key = system ? 'system' : `${pi}|${text.place}`;
    const placed = groups.get(key) ?? [];
    let level = 0;
    while (placed.some((p) => p.level === level && x0 < p.right + 6 && x0 + w > p.left - 6)) level += 1;
    placed.push({ left: x0, right: x0 + w, level });
    groups.set(key, placed);
    const x = x0 + (text.offset?.dx ?? 0) * SPACE;
    let lineY = base + dir * level * (system ? FREE_STACK + 4 : FREE_STACK);
    // Layout quality: staff text sits just outside the ink under or over it (and other text already placed).
    const sky = d.skies?.[pi];
    if (sky && !system) {
      const span = { left: x0 - 2, right: x0 + w + 2 };
      const near = text.place === 'above' ? top - 12 : bottom + 30;
      lineY = text.place === 'above' ? sky.claimAbove(span, pt, 4, 4, near) : sky.claimBelow(span, pt * 0.8, 4, 4, near);
    } else if (sky) sky.add({ x: x0, y: lineY - pt - 2, w, h: pt + 6 });
    const y = lineY + (text.offset?.dy ?? 0) * SPACE;
    ctx.openGroup('freetext', `ft-${text.id}`);
    if (text.style === 'boxed') {
      ctx.beginPath();
      ctx.rect(x, y - pt - 2, w, pt + 8);
      ctx.setLineWidth(1.1);
      ctx.stroke();
      ctx.fillText(text.text, x + 5, y);
    } else ctx.fillText(text.text, x, y);
    ctx.closeGroup();
    boxes.push({ id: text.id, measureIdx, x: x - 2, y: y - pt - 3, w: w + 4, h: pt + 10 });
  }
  ctx.restore();
  return boxes;
}

// --- Pedalling ---------------------------------------------------------------------------------------

/** The pedal line under the bottom staff line when nothing else is in the way, and its distance below other text. */
const PEDAL_GAP = 40;
const PEDAL_STEP = 22;
const PEDAL_PT = 26;
/** Bravura: keyboardPedalPed and keyboardPedalUp. */
export const PEDAL_GLYPHS = { down: '\uE650', up: '\uE655' } as const;

/** Ped. where the pedal goes down, * where it comes up, and * Ped. for a change, from each note's left edge. */
function drawPedals(ctx: RenderContext, items: { pi: number; mark: NonNullable<NoteEvent['pedal']>; x: number; ev?: NoteEvent }[], ys: number[]): void {
  ctx.save();
  ctx.setFont('Bravura', PEDAL_PT);
  const up = ctx.measureText(PEDAL_GLYPHS.up).width;
  for (const p of items) {
    const y = ys[p.pi];
    // Drag items: each Ped. and * moves by hand (bracket lines do not).
    if (p.ev) openItem(ctx, itemKey('pedal', p.ev.id), p.ev.offsets?.pedal);
    if (p.mark === 'up') ctx.fillText(PEDAL_GLYPHS.up, p.x, y);
    else if (p.mark === 'down') ctx.fillText(PEDAL_GLYPHS.down, p.x - 2, y);
    else {
      ctx.fillText(PEDAL_GLYPHS.up, p.x - up - 3, y);
      ctx.fillText(PEDAL_GLYPHS.down, p.x + 1, y);
    }
    if (p.ev) closeItem(ctx);
  }
  ctx.restore();
}

// --- Lines and ornaments: pedal brackets ---

/** Height of a pedal bracket's ends and of the notch for a change. */
const BRACKET_HOOK = 9;

/**
 * Pedal marks as lines: a hook up where the pedal goes down, a line while it is held, a notch where
 * it changes and a hook up where it comes up. A pedal held over the system break runs to the edge
 * and carries on from the start of the next system. Returns whether each staff's pedal is still down.
 */
function drawPedalBrackets(
  ctx: RenderContext,
  items: { pi: number; mark: NonNullable<NoteEvent['pedal']>; x: number }[],
  ys: number[],
  edges: { held: boolean[]; left: number; right: number },
): boolean[] {
  const after = ys.map((_, pi) => !!edges.held[pi]);
  ctx.save();
  ctx.setLineWidth(1.2);
  ys.forEach((y0, pi) => {
    const y = y0 - 4;
    let down = !!edges.held[pi];
    let from = edges.left;
    const line = (x1: number, x2: number) => {
      if (x2 <= x1) return;
      ctx.beginPath();
      ctx.moveTo(x1, y);
      ctx.lineTo(x2, y);
      ctx.stroke();
    };
    const hook = (x: number) => {
      ctx.beginPath();
      ctx.moveTo(x, y - BRACKET_HOOK);
      ctx.lineTo(x, y);
      ctx.stroke();
    };
    for (const p of items.filter((i) => i.pi === pi).sort((a, b) => a.x - b.x)) {
      if (p.mark === 'up') {
        if (!down) continue;
        line(from, p.x);
        hook(p.x);
        down = false;
      } else if (down) {
        // A change (or a second press): a notch in the line.
        line(from, p.x - 4);
        ctx.beginPath();
        ctx.moveTo(p.x - 4, y);
        ctx.lineTo(p.x, y - BRACKET_HOOK + 1);
        ctx.lineTo(p.x + 4, y);
        ctx.stroke();
        from = p.x + 4;
      } else {
        hook(p.x);
        from = p.x;
        down = true;
      }
    }
    if (down) line(from, edges.right);
    after[pi] = down;
  });
  ctx.restore();
  return after;
}

/** Gap between the top staff line and the tempo text line, when nothing is in the way. */
const TEMPO_GAP = 22;
/** Room added above a system's top staff for its tempo text and rehearsal marks. */
export const TEMPO_ROOM = 24;
const TEMPO_PT = 12.5;
const EXPR_PT = 11.5;

/** Whether bars `first` to `last` have tempo text (on any staff shown) or a rehearsal mark. */
export function hasSystemText(parts: Part[], rehearsal: (m: number) => boolean, first: number, last: number, free: FoundText[] = []): boolean {
  // Text leftovers: system text goes on the same line.
  if (free.some((f) => f.text.place === 'system')) return true;
  for (let m = first; m <= last; m++) {
    if (rehearsal(m)) return true;
    for (const part of parts) {
      const measure = part.measures[m];
      if (allEvents(measure).some((e) => e.tempoText)) return true;
    }
  }
  return false;
}

function drawSystemText(ctx: RenderContext, items: Placed[], rehearsals: { x: number; label: string; measureIdx?: number; offset?: Offset }[], y: number): { left: number; right: number }[] {
  ctx.save();
  // Boxed rehearsal letters at the start of their bars.
  const boxes: { left: number; right: number }[] = [];
  ctx.setFont('Academico', 14, 'bold');
  for (const r of rehearsals) {
    const w = ctx.measureText(r.label).width;
    const left = r.x - 2;
    // Drag items: a rehearsal mark moves by hand.
    if (r.measureIdx !== undefined) openItem(ctx, itemKey('rehearsal', barOwner(r.measureIdx)), r.offset);
    ctx.fillText(r.label, left + 5, y);
    ctx.beginPath();
    ctx.rect(left, y - 15, w + 10, 19);
    ctx.setLineWidth(1.4);
    ctx.stroke();
    if (r.measureIdx !== undefined) closeItem(ctx);
    boxes.push({ left, right: left + w + 10 });
  }
  // Tempo text in bold, from the note's left edge; one copy per moment, moved clear of a rehearsal box.
  const taken: { left: number; right: number }[] = [];
  const seen = new Set<string>();
  let lastRight = -Infinity;
  const sorted = [...items].sort((a, b) => a.note.getNoteHeadBeginX() - b.note.getNoteHeadBeginX());
  for (const p of sorted) {
    let x = p.note.getNoteHeadBeginX();
    const key = `${Math.round(x)}|${p.ev.tempoText}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const text = p.ev.tempoText as string;
    const w = tempoRun(ctx, text, 0, y, false);
    for (const b of boxes) if (x < b.right + 6 && x + w > b.left - 2) x = b.right + 6;
    x = Math.max(x, lastRight + 8);
    // Drag items: tempo text moves by hand.
    openItem(ctx, itemKey('tempo', p.ev.id), p.ev.offsets?.tempo);
    tempoRun(ctx, text, x, y, true);
    closeItem(ctx);
    lastRight = x + w;
    taken.push({ left: x, right: x + w });
  }
  ctx.restore();
  return [...boxes, ...taken];
}

/** Bravura's metronome notes for the note signs in tempo text (♩ = 132), and its augmentation dot. */
const METRONOME: Record<string, string> = { '♩': '\uECA5', '♪': '\uECA7', '𝅗𝅥': '\uECA3', '𝅘𝅥': '\uECA5', '𝅘𝅥𝅮': '\uECA7' };

/** Tempo text in bold Academico, with note signs in Bravura. Returns its width; draws only when asked. */
function tempoRun(ctx: RenderContext, text: string, x: number, y: number, draw: boolean): number {
  const start = x;
  let chunk = '';
  const flush = () => {
    if (!chunk) return;
    ctx.setFont('Academico', TEMPO_PT, 'bold');
    if (draw) ctx.fillText(chunk, x, y);
    x += ctx.measureText(chunk).width;
    chunk = '';
  };
  const chars = [...text];
  chars.forEach((ch, i) => {
    const glyph = METRONOME[ch];
    if (!glyph) {
      // A dot straight after a note sign dots the note.
      if (ch === '.' && METRONOME[chars[i - 1]]) {
        ctx.setFont('Bravura', TEMPO_PT * 1.25);
        if (draw) ctx.fillText('\uECB7', x + 1, y);
        x += ctx.measureText('\uECB7').width + 2;
        return;
      }
      chunk += ch;
      return;
    }
    flush();
    ctx.setFont('Bravura', TEMPO_PT * 1.25);
    if (draw) ctx.fillText(glyph, x + 1, y);
    x += ctx.measureText(glyph).width + 4;
  });
  flush();
  return x - start;
}

/** Layout quality: how wide expression text is drawn. */
export function exprTextWidth(ctx: RenderContext, text: string): number {
  ctx.save();
  ctx.setFont('Academico', EXPR_PT, 'normal', 'italic');
  const w = ctx.measureText(text).width;
  ctx.restore();
  return w;
}

/** Layout quality: how wide a chord symbol is drawn (roughly: its text at full size). */
function chordWidth(ctx: RenderContext, look: ChordLook): number {
  ctx.save();
  ctx.setFont('Academico', CHORD_PT);
  const w = look.pieces.reduce((sum, p) => sum + ctx.measureText(typeof p === 'string' ? p : `${p.root}${p.quality}${p.bass ? `/${p.bass}` : ''}`).width, 0);
  ctx.restore();
  return w;
}

/**
 * Expression text in italics on the dynamics line, after the dynamic when the note has one. Layout
 * quality: where a hairpin or another dynamic is in the way on that line, it moves down a line.
 */
function drawExpression(ctx: RenderContext, p: Placed, marks: Box[] = [], sky?: Skyline): void {
  const left = p.note.getNoteHeadBeginX();
  let x = left;
  ctx.save();
  if (p.ev.dynamic) {
    ctx.setFont('Bravura', 20);
    const w = ctx.measureText(DYNAMIC_GLYPHS[p.ev.dynamic]).width;
    x = (left + p.note.getNoteHeadEndX()) / 2 + w / 2 + 4;
  }
  ctx.setFont('Academico', EXPR_PT, 'normal', 'italic');
  const w = ctx.measureText(p.ev.exprText as string).width;
  let y = p.markY;
  for (let tries = 0; tries < 3 && marks.some((m) => overlaps(m, { x: x + 1, y: y - 9, w: w - 2, h: 11 })); tries++) y += 14;
  // Drag items: expression text moves by hand.
  openItem(ctx, itemKey('expr', p.ev.id), p.ev.offsets?.expr);
  ctx.fillText(p.ev.exprText as string, x, y);
  closeItem(ctx);
  sky?.add({ x, y: y - 9, w, h: 12 });
  ctx.restore();
}

/** Drag items: the offset kind of each verse's syllables, by verse number. */
const VERSE_ITEMS = [undefined, 'lyric', 'lyric2', 'lyric3', 'lyric4', 'lyric5'] as const;

function drawLyrics(
  ctx: RenderContext,
  items: Placed[],
  y: number,
  verse: (ev: NoteEvent) => NoteEvent['lyric'] = (ev) => ev.lyric,
  kind: 'lyric' | 'lyric2' | 'lyric3' | 'lyric4' | 'lyric5' = 'lyric',
): void {
  if (!items.length) return;
  ctx.save();
  ctx.setFont('Academico', LYRIC_PT);
  const dash = ctx.measureText('-').width;
  let prev: { right: number; hyphen: boolean } | null = null;
  for (const { ev, note } of items) {
    const lyric = verse(ev);
    if (!lyric) continue;
    const w = ctx.measureText(lyric.text).width;
    const centre = (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2;
    const x = centre - w / 2;
    if (prev?.hyphen) ctx.fillText('-', Math.max(prev.right + 2, (prev.right + x) / 2 - dash / 2), y);
    // Drag items: each syllable moves up or down by hand.
    openItem(ctx, itemKey(kind, ev.id), ev.offsets?.[kind]);
    ctx.fillText(lyric.text, x, y);
    closeItem(ctx);
    prev = { right: x + w, hyphen: !!lyric.hyphen };
  }
  // A word that carries on to the next system ends this line with its hyphen.
  if (prev?.hyphen) ctx.fillText('-', prev.right + 4, y);
  ctx.restore();
}

/** Bravura's chord symbol accidentals and signs, and how big to set them against the text. */
const SIGNS: Record<string, { glyph: string; scale: number; rise: number }> = {
  '♭': { glyph: '\uED60', scale: 1.15, rise: 0 },
  '♯': { glyph: '\uED62', scale: 1.15, rise: 0 },
  '𝄫': { glyph: '\uED64', scale: 1.15, rise: 0 },
  '𝄪': { glyph: '\uED63', scale: 1.15, rise: 0 },
  '°': { glyph: '\uE870', scale: 0.8, rise: 5 },
  ø: { glyph: '\uE871', scale: 0.8, rise: 5 },
};

/** Draw text in Academico, switching to Bravura for the music signs in it. Returns the new x. */
function run(ctx: RenderContext, text: string, x: number, y: number, pt: number): number {
  let chunk = '';
  const flush = () => {
    if (!chunk) return;
    ctx.setFont('Academico', pt);
    ctx.fillText(chunk, x, y);
    x += ctx.measureText(chunk).width;
    chunk = '';
  };
  for (const ch of text) {
    const sign = SIGNS[ch];
    if (!sign) {
      chunk += ch;
      continue;
    }
    flush();
    ctx.setFont('Bravura', pt * sign.scale);
    ctx.fillText(sign.glyph, x, y - sign.rise);
    x += ctx.measureText(sign.glyph).width + 0.5;
  }
  flush();
  return x;
}

/** The gap between a sounding chord and the shape in brackets after it. */
const CHORD_GAP_X = 4;

function drawChord(ctx: RenderContext, look: ChordLook, x: number, y: number): void {
  ctx.save();
  let at = x;
  for (const shown of look.pieces) {
    if (typeof shown === 'string') {
      // SVG drops a space at the start of a text, so it is left as a gap.
      const words = shown.trimStart();
      at = run(ctx, words, at + (shown.length - words.length) * CHORD_GAP_X, y, CHORD_PT);
      continue;
    }
    // The quality's letters (m, maj, sus) stay full size; its figures (7, ♭5, add9) are raised and smaller.
    const head = /^[^\d(]*/.exec(shown.quality)?.[0] ?? '';
    const figures = shown.quality.slice(head.length);
    at = run(ctx, shown.root + head, at, y, CHORD_PT);
    if (figures) at = run(ctx, figures, at + 0.5, y - 5, CHORD_SMALL_PT);
    if (shown.bass) at = run(ctx, shown.bass, at + 1, y, CHORD_PT);
  }
  ctx.restore();
}
