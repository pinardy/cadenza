/**
 * Guitar and rhythm-section drawing: the tablature staff under (or in place of) a guitar's staff,
 * chord diagrams over chord symbols, and the notes of slash bars. engrave.ts calls in here.
 */
import { Beam, BarlineType, StaveModifierPosition, type RenderContext, type StaveNote, TabNote, TabStave, TickContext } from './vexflow';
import { chordShape, diagramStart, fretEvent, tabMode, tuningOf, type ChordShape, type Tuning } from '../model/guitar';
import { capoTuning } from '../model/chordView';
import type { NoteEvent, Part, TabMode } from '../model/types';
import { addTabMarks, fretText } from './guitarTech';

// --- Tablature -----------------------------------------------------------------------------------

/** Distance between tab lines. */
export const TAB_SPACING = 13;
/** From the bottom line of the notation staff to the top line of the tab staff under it. */
const TAB_GAP = 46;
/** Height of a five-line notation staff, top line to bottom line. */
const STAFF_HEIGHT = 40;

export interface TabInfo {
  mode: TabMode;
  tuning: Tuning;
  lines: number;
}

/** Tablature for a part. With a capo, frets count from it (0 is a string open at the capo). */
export function tabInfo(part: Part, capo = 0): TabInfo | null {
  const mode = tabMode(part);
  if (!mode) return null;
  const tuning = capoTuning(tuningOf(part), capo);
  return { mode, tuning, lines: tuning.strings.length };
}

function tabHeight(info: TabInfo): number {
  return (info.lines - 1) * TAB_SPACING;
}

/** How far the tab staff reaches below the notation staff's bottom line (the room it takes there). */
export function tabExtent(info: TabInfo | null): number {
  if (!info) return 0;
  return info.mode === 'with' ? TAB_GAP + tabHeight(info) : Math.max(0, tabHeight(info) - STAFF_HEIGHT);
}

/** The y of the tab staff's top line, given the notation staff's top line. */
export function tabTop(info: TabInfo, notationTop: number): number {
  return info.mode === 'with' ? notationTop + STAFF_HEIGHT + TAB_GAP : notationTop;
}

/** The y of the tab staff's bottom line. */
export function tabBottom(info: TabInfo, notationTop: number): number {
  return tabTop(info, notationTop) + tabHeight(info);
}

export interface TabBar {
  first: boolean;
  repeatStart?: boolean;
  repeatEnd?: boolean;
  double?: boolean;
  final?: boolean;
  /** Tablature only: the time signature at the start of the piece or where it changes. */
  time?: string;
}

/** A tab staff for one bar, its top line at `topLineY`. */
export function makeTabStave(x: number, topLineY: number, width: number, info: TabInfo, bar: TabBar): TabStave {
  const stave = new TabStave(x, topLineY, width, { numLines: info.lines, spaceAboveStaffLn: 0 });
  if (bar.first) stave.addTabGlyph();
  if (bar.time) {
    stave.addTimeSignature(bar.time);
    // VexFlow measures the tab glyph too narrow: keep the time signature clear of it.
    const sig = bar.first ? stave.getModifiers(StaveModifierPosition.BEGIN, 'TimeSignature')[0] : undefined;
    if (sig) sig.getPadding = () => 16;
  }
  if (bar.repeatStart) stave.setBegBarType(BarlineType.REPEAT_BEGIN);
  if (bar.repeatEnd) stave.setEndBarType(BarlineType.REPEAT_END);
  else if (bar.final) stave.setEndBarType(BarlineType.END);
  else if (bar.double) stave.setEndBarType(BarlineType.DOUBLE);
  return stave;
}

/** One voice of a bar, as engrave.ts built it: the events and the notation notes drawn for them. */
export interface TabLane {
  events: NoteEvent[];
  notes: StaveNote[];
  beams: Beam[];
}

/**
 * Fret numbers on the tab staff under each note of the lanes. `concert` gives an event's sounding
 * pitches (the tab follows what sounds, not the written octave); `tiedIn` says whether a note is
 * the far end of a tie, shown in brackets. With `stems` (tablature only) the numbers carry the
 * rhythm: stems down, beamed as the notes are.
 */
export function drawTabNotes(
  ctx: RenderContext,
  stave: TabStave,
  lanes: TabLane[],
  info: TabInfo,
  concert: (ev: NoteEvent) => NoteEvent,
  tiedIn: (ev: NoteEvent, lane: number, i: number) => boolean,
  /** Guitar techniques: each tab note drawn, by event id, for the marks between notes. */
  drawn?: Map<string, TabNote>,
): void {
  const stems = info.mode === 'only';
  lanes.forEach((lane, li) => {
    const made: (TabNote | null)[] = lane.events.map((ev, i) => {
      if (!ev.pitches.length || ev.measureRest) return null;
      // Guitar techniques: X for a dead note, <12> for a natural harmonic.
      const positions = fretEvent(concert(ev), info.tuning)
        .filter((p) => p !== null)
        .map((p) => ({ str: p.string, fret: fretText(ev, p) }));
      if (!positions.length) return null;
      const note = new TabNote({ positions, duration: ev.base, dots: ev.dots, ...(stems ? { stemDirection: -1 } : {}) }, stems);
      if (tiedIn(ev, li, i)) note.setGhost(true);
      addTabMarks(ev, note, stems);
      drawn?.set(ev.id, note);
      note.setStave(stave);
      const tc = new TickContext();
      tc.addTickable(note);
      note.setTickContext(tc);
      tc.preFormat();
      // Centre the numbers under the notehead.
      const head = lane.notes[i];
      const centre = (head.getNoteHeadBeginX() + head.getNoteHeadEndX()) / 2;
      tc.setX(head.getTickContext().getX());
      const shift = centre - (note.getAbsoluteX() + note.getWidth() / 2);
      tc.setX(head.getTickContext().getX() + shift);
      note.setAttribute('id', `${ev.id}-tab`);
      return note;
    });
    const beams: Beam[] = [];
    if (stems) {
      for (const beam of lane.beams) {
        const idx = beam.getNotes().map((n) => lane.notes.indexOf(n as StaveNote));
        const tabs = idx.map((i) => made[i]);
        if (tabs.length > 1 && tabs.every((t) => t)) {
          try {
            beams.push(new Beam(tabs as TabNote[]));
          } catch {
            // Notes VexFlow can't beam keep their flags.
          }
        }
      }
    }
    for (const note of made) note?.setContext(ctx).draw();
    for (const beam of beams) beam.setContext(ctx).draw();
  });
}

/**
 * Guitar and rhythm section: a slash bar's slashes on the tab staff under it (the staff above shows
 * them; with tablature only they are drawn on the tab staff already).
 */
export function drawTabSlashes(ctx: RenderContext, stave: TabStave, notes: StaveNote[]): void {
  const mid = (stave.getYForLine(0) + stave.getYForLine(stave.getNumLines() - 1)) / 2;
  ctx.save();
  ctx.openGroup('tab-slashes');
  ctx.setLineWidth(3);
  for (const note of notes) {
    const x = (note.getNoteHeadBeginX() + note.getNoteHeadEndX()) / 2;
    ctx.beginPath();
    ctx.moveTo(x - 5, mid + 7);
    ctx.lineTo(x + 5, mid - 7);
    ctx.stroke();
  }
  ctx.closeGroup();
  ctx.restore();
}

/** The tab staff's tap target for an event in a part shown as tablature only. */
export function tabHitBox(info: TabInfo, notationTop: number, dy: number): { y: number; h: number } {
  const top = tabTop(info, notationTop) + dy;
  return { y: top - 6, h: tabHeight(info) + 12 };
}

// --- Chord diagrams ------------------------------------------------------------------------------

/** Room a row of chord diagrams takes above the chord symbols. */
export const DIAGRAM_ROOM = 58;
const STRING_GAP = 6;
const FRET_GAP = 8;
const ROWS = 4;

/** Draw a chord's diagram with its bottom edge at `bottom`, starting at `x`. Nothing when the table has no shape. */
export function drawChordDiagram(ctx: RenderContext, text: string, x: number, bottom: number, tuning?: Tuning): ChordShape | null {
  const shape = chordShape(text, tuning);
  if (!shape) return null;
  const strings = shape.frets.length;
  const start = diagramStart(shape, ROWS);
  const top = bottom - ROWS * FRET_GAP;
  const right = x + (strings - 1) * STRING_GAP;
  ctx.save();
  ctx.openGroup('chord-diagram');
  ctx.setLineWidth(0.8);
  ctx.beginPath();
  for (let s = 0; s < strings; s++) {
    ctx.moveTo(x + s * STRING_GAP, top);
    ctx.lineTo(x + s * STRING_GAP, bottom);
  }
  for (let f = 0; f <= ROWS; f++) {
    ctx.moveTo(x, top + f * FRET_GAP);
    ctx.lineTo(right, top + f * FRET_GAP);
  }
  ctx.stroke();
  // The nut, thick, when the diagram starts at the first fret; else the fret number beside it.
  if (start === 1) ctx.fillRect(x - 0.4, top - 2.4, right - x + 0.8, 2.4);
  else {
    ctx.setFont('Academico', 8);
    ctx.fillText(`${start}fr`, right + 3, top + FRET_GAP - 1);
  }
  // A barre: one bar across the strings it covers.
  if (shape.barre !== undefined) {
    const covered = shape.frets.map((f, i) => (f === shape.barre ? i : -1)).filter((i) => i >= 0);
    const y = top + (shape.barre - start + 0.5) * FRET_GAP;
    const x0 = x + covered[0] * STRING_GAP;
    const x1 = x + covered[covered.length - 1] * STRING_GAP;
    ctx.fillRect(x0 - 2, y - 1.6, x1 - x0 + 4, 3.2);
  }
  ctx.setFont('Academico', 7);
  shape.frets.forEach((f, s) => {
    const sx = x + s * STRING_GAP;
    if (f < 0) {
      // Not played: a small cross above the nut.
      ctx.beginPath();
      ctx.moveTo(sx - 2, top - 7);
      ctx.lineTo(sx + 2, top - 3);
      ctx.moveTo(sx + 2, top - 7);
      ctx.lineTo(sx - 2, top - 3);
      ctx.stroke();
    } else if (f === 0) {
      ctx.beginPath();
      ctx.arc(sx, top - 5, 2, 0, Math.PI * 2, false);
      ctx.stroke();
    } else if (f !== shape.barre) {
      ctx.beginPath();
      ctx.arc(sx, top + (f - start + 0.5) * FRET_GAP, 2.4, 0, Math.PI * 2, false);
      ctx.fill();
    }
  });
  ctx.closeGroup();
  ctx.restore();
  return shape;
}
