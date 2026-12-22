/**
 * Guitar techniques, drawn: marks that hang on one note (tapping, vibrato, artificial harmonics,
 * ghost brackets, bends where there is no tablature), what the tab numbers show (bend arrows, <12>,
 * X, brackets), and the marks between notes or over runs of them (slides, hammer-ons and pull-offs,
 * P.M. and let ring lines), which GuitarPass draws once a system's notes are in place.
 *
 * Standard notation shows slides as lines between the heads and hammer-ons as slurs with H or P;
 * bend arrows go on the tab staff only (on the staff itself when the part has no tablature).
 */
import {
  Annotation,
  AnnotationVerticalJustify,
  Bend,
  ModifierContext,
  Parenthesis,
  StaveTie,
  TabSlide,
  TabTie,
  Vibrato,
  type RenderContext,
  type StaveNote,
  type TabNote,
} from './vexflow';
import { BEND_LABELS, hopoLetter } from '../model/guitarTech';
import { midi } from '../model/pitch';
import type { GuitarTech, NoteEvent, Part } from '../model/types';
import { isFretted, tabMode, type FretPos } from '../model/guitar';
import { lane } from '../model/score';
import { VOICES } from '../model/voices';
import type { TextRoom } from './text';

const TECH_PT = 11;

function above(text: string, lower = false, style = 'normal'): Annotation {
  return new Annotation(text)
    .setFont('Academico', TECH_PT, 'normal', style)
    .setVerticalJustification(lower ? AnnotationVerticalJustify.BOTTOM : AnnotationVerticalJustify.TOP);
}

/** SMuFL vibrato strokes: guitarVibratoStroke and guitarWideVibratoStroke. */
const VIBRATO_CODES = { normal: 0xeab2, wide: 0xeab3 } as const;

function vibrato(kind: 'normal' | 'wide'): Vibrato {
  return new Vibrato().setVibratoCode(VIBRATO_CODES[kind]).setVibratoWidth(kind === 'wide' ? 26 : 20);
}

/** The bend arrow: up with its amount, then down for a release; a pre-bend starts already up. */
export function bendModifier(tech: GuitarTech): Bend | null {
  const b = tech.bend;
  if (!b) return null;
  const label = BEND_LABELS[b.semis];
  const phrase: { type: number; text: string }[] = [];
  if (b.pre) phrase.push({ type: Bend.PREBEND, text: label });
  else phrase.push({ type: Bend.UP, text: label });
  if (b.release) phrase.push({ type: Bend.DOWN, text: '' });
  try {
    return new Bend(phrase);
  } catch {
    // Older phrase kinds only: draw a plain bend up.
    return new Bend([{ type: Bend.UP, text: label }]);
  }
}

/** The brackets round a ghost note (on a guitar or a drum staff). */
export function addGhostBrackets(note: StaveNote): void {
  Parenthesis.buildAndAttach([note]);
}

/**
 * Marks on a note of the notation staff. `tabShown` says whether the part shows tablature (then the
 * bend goes there instead). `stem` is -1 for a lower voice sharing the staff (marks go under it).
 */
export function addGuitarMarks(ev: NoteEvent, note: StaveNote, stem: 0 | 1 | -1, tabShown: boolean): void {
  const g = ev.gtr;
  if (!g || !ev.pitches.length) return;
  const lower = stem === -1;
  if (g.tap) note.addModifier(above('T', lower, 'normal').setFont('Academico', TECH_PT, 'bold'), 0);
  if (g.artificial) note.addModifier(above('A.H.', lower), 0);
  if (g.vibrato) note.addModifier(vibrato(g.vibrato), 0);
  if (g.ghost) addGhostBrackets(note);
  if (!tabShown) {
    const bend = bendModifier(g);
    if (bend) note.addModifier(bend, 0);
  }
}

/** What a tab number shows: X for a dead note, <12> for a natural harmonic. Ghost brackets come from the note. */
export function fretText(ev: NoteEvent, pos: FretPos): string | number {
  if (ev.gtr?.dead) return 'X';
  if (ev.harmonic && !ev.gtr?.artificial) return `<${pos.fret}>`;
  return pos.fret;
}

/** Marks hung on a tab note (before it is formatted): the bend, and with tablature only the text marks too. */
export function addTabMarks(ev: NoteEvent, note: TabNote, tabOnly: boolean): void {
  const g = ev.gtr;
  if (!g) return;
  const mc = new ModifierContext();
  const bend = bendModifier(g);
  if (bend) note.addModifier(bend, 0);
  if (tabOnly) {
    if (g.vibrato) note.addModifier(vibrato(g.vibrato), 0);
    if (g.tap) note.addModifier(above('T').setFont('Academico', TECH_PT, 'bold'), 0);
    if (g.artificial) note.addModifier(above('A.H.'), 0);
  }
  if (g.ghost) note.setGhost(true);
  note.addToModifierContext(mc);
}

/** Room above each guitar staff on a system for its P.M. and let ring lines (more with tablature only, where they clear the tab's labels). */
export function addGuitarRoom(parts: Part[], first: number, last: number, room: TextRoom): void {
  parts.forEach((part, pi) => {
    if (!isFretted(part.instrument)) return;
    let pm = false;
    let ring = false;
    for (const m of part.measures.slice(first, last + 1)) {
      for (const v of VOICES) {
        for (const ev of lane(m, v)) {
          if (!ev.pitches.length) continue;
          pm ||= !!ev.gtr?.pm;
          ring ||= !!ev.gtr?.ring;
        }
      }
    }
    if (!pm && !ring) return;
    room.above[pi] += (pm ? 13 : 0) + (ring ? 13 : 0) + (tabMode(part) === 'only' ? 10 : 2);
  });
}

// --- Marks between notes and over runs of notes -----------------------------------------------------

/** A note as drawn, with what the pass needs to know about it. */
export interface GuitarNote {
  /** The staff's index on this system (for ink). */
  pi: number;
  /** Staff (among all staves) and voice: one sequence each, carried from system to system. */
  lane: string;
  ev: NoteEvent;
  /** The next event in the voice (to know whether a line carries on). */
  next: NoteEvent | null;
  note: StaveNote;
  tab: TabNote | null;
  /** The part shows tablature only: nothing goes on the (hidden) notation staff. */
  tabOnly: boolean;
  /** The y of the tab staff's top line, when there is one (lines go over it with tablature only). */
  tabTop: number | null;
  ctx: RenderContext;
  systemIdx: number;
  systemNoteStart: number;
  rightEdge: number;
}

/** A box of ink, for the skyline (so text placed later keeps clear). */
export interface Ink {
  x: number;
  y: number;
  w: number;
  h: number;
}

const HOOK = 6;
const DASH = 4;

function dashed(ctx: RenderContext, x1: number, x2: number, y: number): void {
  ctx.save();
  ctx.setLineWidth(0.9);
  for (let x = x1; x < x2; x += DASH * 2) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(Math.min(x + DASH, x2), y);
    ctx.stroke();
  }
  ctx.restore();
}

function line(ctx: RenderContext, x1: number, y1: number, x2: number, y2: number, width = 1.1): void {
  ctx.save();
  ctx.setLineWidth(width);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
}

/** The y of the highest notehead of a note (its top pitch). */
function topHeadY(note: StaveNote): number {
  return Math.min(...note.getYs());
}

/** The index of the top note among a tab note's positions (the lowest string number). */
function topIndex(tab: TabNote): number {
  const positions = tab.getPositions();
  let best = 0;
  positions.forEach((p, i) => {
    if (p.str < positions[best].str) best = i;
  });
  return best;
}

/** The y of a tab note's top number. */
function tabTopY(tab: TabNote): number {
  return tab.getYs()[topIndex(tab)];
}

/**
 * Collects the notes of guitar staves while they are drawn, and once a system is done draws the
 * slides, hammer-ons and pull-offs between them and the P.M. and let ring lines over them.
 */
export class GuitarPass {
  private items = new Map<string, GuitarNote[]>();
  /** The last note of each voice on the system before, for a line that carries over the break. */
  private carry = new Map<string, GuitarNote>();

  note(at: GuitarNote): void {
    const key = at.lane;
    const list = this.items.get(key) ?? [];
    list.push(at);
    this.items.set(key, list);
  }

  /** Nothing drawn so far can carry over to the next system (no guitar technique on a last note). */
  idle(): boolean {
    for (const list of this.items.values()) if (list.length) return false;
    for (const at of this.carry.values()) if (at.ev.gtr) return false;
    return true;
  }

  /** Draw what the system's notes need; `ink` gets the boxes drawn (by staff index). */
  system(ink: (pi: number, box: Ink) => void): void {
    for (const [key, list] of this.items) {
      const before = this.carry.get(key);
      // A slide or hammer-on from the system before ends on this system's first note.
      if (before && list[0] && before.next === list[0].ev) this.pair(before, list[0], 'end', ink);
      list.forEach((at, i) => {
        this.single(at, ink);
        const to = list[i + 1];
        if (to && at.next === to.ev) this.pair(at, to, 'both', ink);
        else if (!to && at.next?.pitches.length) this.pair(at, null, 'start', ink);
      });
      // P.M. and let ring lines share one height over the staff on a system (let ring nearer, P.M. above it).
      const base = this.lineBase(list);
      this.runs(list, 'ring', base, ink);
      this.runs(list, 'pm', base - (list.some((a) => a.ev.gtr?.ring && a.ev.pitches.length) ? 13 : 0), ink);
      this.carry.set(key, list[list.length - 1]);
    }
    this.items = new Map();
  }

  /** Slide in and slide out: a short line into or out of the head (and the tab number). */
  private single(at: GuitarNote, ink: (pi: number, box: Ink) => void): void {
    const g = at.ev.gtr;
    if (!g || !at.ev.pitches.length || (!g.slideIn && !g.slideOut)) return;
    if (!at.tabOnly) {
      const y = topHeadY(at.note);
      const left = at.note.getNoteHeadBeginX() - at.note.getMetrics().modLeftPx;
      const right = at.note.getNoteHeadEndX() + (at.ev.dots ? 3 + 4 * at.ev.dots : 0);
      if (g.slideIn) {
        line(at.ctx, left - 15, y + (g.slideIn === 'below' ? 6 : -6), left - 3, y);
        ink(at.pi, { x: left - 15, y: y - 7, w: 12, h: 14 });
      }
      if (g.slideOut) {
        line(at.ctx, right + 3, y, right + 15, y + (g.slideOut === 'down' ? 6 : -6));
        ink(at.pi, { x: right + 3, y: y - 7, w: 12, h: 14 });
      }
    }
    if (at.tab) {
      const y = tabTopY(at.tab);
      const x = at.tab.getAbsoluteX();
      const w = at.tab.getWidth();
      if (g.slideIn) line(at.ctx, x - 14, y + (g.slideIn === 'below' ? 5 : -5), x - 3, y);
      if (g.slideOut) line(at.ctx, x + w + 3, y, x + w + 14, y + (g.slideOut === 'down' ? 5 : -5));
    }
  }

  /**
   * A slide or hammer-on from `a` to `b`. `part` says which piece to draw when a system break comes
   * between them: the start (to the end of the system), the end (from the start of the next) or both.
   */
  private pair(a: GuitarNote, b: GuitarNote | null, part: 'start' | 'end' | 'both', ink: (pi: number, box: Ink) => void): void {
    const g = a.ev.gtr;
    if (!g || (!g.slide && !g.hopo) || !a.ev.pitches.length) return;
    const target = b?.ev ?? a.next;
    if (!target?.pitches.length) return;
    const letter = g.hopo ? hopoLetter(a.ev, target) : null;
    if (g.hopo && !letter) return;
    // On the notation staff.
    if (!a.tabOnly) {
      if (g.slide) {
        const y1 = topHeadY(a.note);
        const x1 = a.note.getNoteHeadEndX() + 3 + (a.ev.dots ? 3 + 4 * a.ev.dots : 0);
        if (part === 'both' && b) {
          const x2 = b.note.getNoteHeadBeginX() - b.note.getMetrics().modLeftPx - 3;
          line(a.ctx, x1, y1, x2, topHeadY(b.note));
        } else if (part === 'start') line(a.ctx, x1, y1, a.rightEdge - 4, y1);
        else if (b) {
          const x2 = b.note.getNoteHeadBeginX() - b.note.getMetrics().modLeftPx - 3;
          line(b.ctx, b.systemNoteStart - 2, topHeadY(b.note), x2, topHeadY(b.note));
        }
      }
      // A legato slide and a hammer-on or pull-off: a slur (unless one is written already), H or P over it.
      if ((g.slide === 'legato' || g.hopo) && !(a.ev.slurStart && part === 'both')) {
        const first = part === 'end' ? null : a.note;
        const last = part === 'start' || !b ? null : b.note;
        if (first || last) {
          const tie = new StaveTie({
            firstNote: first,
            lastNote: last,
            firstIndexes: [first ? first.getKeys().length - 1 : 0],
            lastIndexes: [last ? last.getKeys().length - 1 : 0],
          });
          tie.setContext(part === 'end' && b ? b.ctx : a.ctx).draw();
        }
      }
      if (letter && part !== 'end') {
        const y = drawLetter(a.ctx, letter, a.note, part === 'both' && b ? b.note : null, a.rightEdge);
        ink(a.pi, { x: a.note.getAbsoluteX(), y: y - 10, w: 20, h: 12 });
      }
    }
    // On the tab staff.
    const ta = part === 'end' ? null : a.tab;
    const tb = part === 'start' || !b ? null : b.tab;
    if (!ta && !tb) return;
    const notes = { firstNote: ta, lastNote: tb, firstIndexes: [ta ? topIndex(ta) : 0], lastIndexes: [tb ? topIndex(tb) : 0] };
    const ctx = ta ? a.ctx : (b as GuitarNote).ctx;
    try {
      if (g.slide) {
        const up = Math.max(...target.pitches.map(midi)) >= Math.max(...a.ev.pitches.map(midi));
        if (ta && tb) new TabSlide(notes, up ? TabSlide.SLIDE_UP : TabSlide.SLIDE_DOWN).setContext(ctx).draw();
        else if (ta) {
          const y = tabTopY(ta);
          line(ctx, ta.getAbsoluteX() + ta.getWidth() + 2, y + (up ? 3 : -3), a.rightEdge - 4, y + (up ? -3 : 3));
        } else if (tb) {
          const y = tabTopY(tb);
          line(ctx, (b as GuitarNote).systemNoteStart, y + (up ? 3 : -3), tb.getAbsoluteX() - 2, y + (up ? -3 : 3));
        }
      }
      if (g.hopo && letter) {
        const tie = letter === 'H' ? TabTie.createHammeron(notes) : TabTie.createPulloff(notes);
        if (part === 'end') tie.setText('');
        tie.setContext(ctx).draw();
      } else if (g.slide === 'legato') new TabTie(notes).setContext(ctx).draw();
    } catch {
      // A slide VexFlow can't place is left out rather than stopping the page.
    }
  }

  /** The height of the P.M. and let ring lines of one voice on a system: over the tab staff with tablature only, else over the notes. */
  private lineBase(list: GuitarNote[]): number {
    const marked = list.filter((a) => (a.ev.gtr?.pm || a.ev.gtr?.ring) && a.ev.pitches.length);
    const first = marked[0] ?? list[0];
    if (!first) return 0;
    if (first.tabOnly && first.tabTop !== null) return first.tabTop - 34;
    let top = first.note.checkStave().getYForLine(0) - 12;
    for (const a of marked) top = Math.min(top, a.note.getBoundingBox().getY() - 11);
    return top;
  }

  /** P.M. or let ring over each run of notes that carry it, on this system, at height `y`. */
  private runs(list: GuitarNote[], kind: 'pm' | 'ring', y: number, ink: (pi: number, box: Ink) => void): void {
    let i = 0;
    while (i < list.length) {
      if (!list[i].ev.gtr?.[kind] || !list[i].ev.pitches.length) {
        i++;
        continue;
      }
      let j = i;
      while (j + 1 < list.length && list[j + 1].ev.gtr?.[kind] && list[j + 1].ev.pitches.length && list[j].next === list[j + 1].ev) j++;
      const first = list[i];
      const last = list[j];
      const goesOn = j === list.length - 1 && !!last.next?.gtr?.[kind] && !!last.next.pitches.length;
      const ctx = first.ctx;
      const label = kind === 'pm' ? 'P.M.' : 'let ring';
      const x1 = (first.tab && first.tabOnly ? first.tab.getAbsoluteX() : first.note.getNoteHeadBeginX()) - 2;
      const end = last.tab && last.tabOnly ? last.tab.getAbsoluteX() + last.tab.getWidth() : last.note.getNoteHeadEndX();
      const x2 = goesOn ? last.rightEdge - 4 : end + 4;
      ctx.save();
      ctx.setFont('Academico', 10, 'normal', kind === 'ring' ? 'italic' : 'normal');
      const w = ctx.measureText(label).width;
      ctx.fillText(label, x1, y + 3.5);
      ctx.restore();
      if (x2 > x1 + w + 4) dashed(ctx, x1 + w + 3, x2, y);
      if (!goesOn && x2 > x1 + w + 4) line(ctx, x2, y, x2, y + HOOK, 0.9);
      ink(first.pi, { x: x1, y: y - 9, w: Math.max(w, x2 - x1), h: 9 + HOOK });
      i = j + 1;
    }
  }
}

/** H or P centred over the two notes, clear of their stems and beams. Returns its baseline. */
function drawLetter(ctx: RenderContext, letter: string, a: StaveNote, b: StaveNote | null, edge: number): number {
  const x1 = a.getNoteHeadEndX();
  const x2 = b ? b.getNoteHeadBeginX() : edge;
  const reach = (n: StaveNote) => {
    const ys = n.getYs();
    // A stem up reaches past its heads (and its beam just beyond).
    return n.hasStem() && n.getStemDirection() === 1 ? Math.min(...ys) - n.getStemLength() - 3 : Math.min(...ys) - 5;
  };
  const y = Math.min(a.checkStave().getYForLine(0) - 4, reach(a), b ? reach(b) : Infinity) - 4;
  ctx.save();
  ctx.setFont('Academico', 10);
  ctx.fillText(letter, (x1 + x2) / 2 - ctx.measureText(letter).width / 2, y);
  ctx.restore();
  return y;
}

