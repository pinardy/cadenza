/**
 * Drawing for the staff features of src/model/staves.ts: small notes (cues and ossias), beams that
 * join notes on two staves (cross-staff), cue labels and the ossia staff itself.
 */
import { Beam, type RenderContext, Stave, StaveNote, Stem, type StaveNoteStruct } from 'vexflow/bravura';
import type { NoteEvent } from '../model/types';

/** Cue notes are drawn at this size; ossia staves and their notes at OSSIA_SCALE. */
export const CUE_SCALE = 0.7;
export const OSSIA_SCALE = 0.72;
/** Line spacing of an ossia staff (a normal staff has 10). */
export const OSSIA_SPACE = 7.2;
/** Room an ossia takes above its staff, and the gap between the ossia's bottom line and the staff's top line. */
export const OSSIA_ROOM = 64;
const OSSIA_GAP = 26;

/** A note drawn small (like a grace note, but taking its full time): cue notes and ossia notes. */
export class SmallNote extends StaveNote {
  constructor(struct: StaveNoteStruct, scale: number) {
    super(struct);
    this.fontScale = scale;
    this.fontInfo = { ...this.fontInfo, size: 30 * scale };
    this.buildNoteHeads();
    // Rebuild the flag at the new size.
    this.setStemDirection(this.getStemDirection(), this.isAutoStem());
  }

  getStemExtension(): number {
    const over = (this as unknown as { stemExtensionOverride?: number }).stemExtensionOverride;
    if (over !== undefined) return over;
    return super.getStemExtension() + Stem.HEIGHT * this.getFontScale() - Stem.HEIGHT;
  }
}

/**
 * A beam joining notes on two staves (cross-staff). The notes on the upper staff have their stems
 * down and those on the lower staff up; the beam runs flat in the middle of the gap between them.
 */
export class CrossStaffBeam extends Beam {
  postFormat(): void {
    if (this.postFormatted) return;
    const notes = this.getNotes() as StaveNote[];
    const heads = (dir: number) => notes.filter((n) => !n.isRest() && n.getStemDirection() === dir).flatMap((n) => n.getYs());
    const upper = heads(Stem.DOWN);
    const lower = heads(Stem.UP);
    if (!upper.length || !lower.length) {
      super.postFormat();
      return;
    }
    const dir = this.getStemDirection();
    const count = Math.max(...notes.map((n) => n.getBeamCount()));
    const width = this.renderOptions.beamWidth;
    const height = width * (1 + 1.5 * (count - 1));
    const mid = (Math.max(...upper) + Math.min(...lower)) / 2;
    const tip = mid - (dir * height) / 2;
    this.slope = 0;
    this.yShift = tip - this.getBeamYToDraw();
    this.applyStemExtensions();
    this.postFormatted = true;
  }
}

/**
 * Turn the beams of a voice that mix notes on two staves into cross-staff beams. `drawnOn(note)` is
 * -1 for a note drawn on the staff above its own, 1 below, 0 on its own.
 */
export function crossBeams(beams: Beam[], step: (note: StaveNote) => number): Beam[] {
  return beams.map((beam) => {
    const notes = beam.getNotes() as StaveNote[];
    const steps = notes.map(step);
    if (steps.every((s) => s === steps[0])) return beam;
    // The lower of the two staves the beam touches: stems up there, down on the upper staff.
    const low = Math.max(...steps);
    notes.forEach((n, i) => n.setStemDirection(steps[i] === low ? Stem.UP : Stem.DOWN));
    return new CrossStaffBeam(notes, false);
  });
}

/** The name of the instrument a cue comes from, small and italic above its first note. */
export function drawCueLabel(ctx: RenderContext, label: string, note: StaveNote, stave: Stave): void {
  const bb = note.getBoundingBox();
  // Clear of the note and of its stem and beam.
  const stem = note.hasStem() ? note.getStemExtents() : null;
  const y = Math.min(stave.getYForLine(0) - 8, bb.getY() - 5, stem ? Math.min(stem.topY, stem.baseY) - 6 : Infinity);
  ctx.save();
  ctx.setFont('Academico', 9, 'normal', 'italic');
  ctx.fillText(label, note.getNoteHeadBeginX() - 2, y);
  ctx.restore();
}

/** A small ossia staff over the bar of `host` from `x` to `x + w`, with its notes starting where the staff's do. */
export function ossiaStave(host: Stave, x: number, w: number): Stave {
  const bottom = host.getYForLine(0) - OSSIA_GAP;
  const top = bottom - 4 * OSSIA_SPACE;
  const stave = new Stave(x, top - 4 * OSSIA_SPACE, w, { spacingBetweenLinesPx: OSSIA_SPACE });
  return stave;
}

/** The top line of the ossia staff that would stand over `host`. */
export function ossiaTop(host: Stave): number {
  return host.getYForLine(0) - OSSIA_GAP - 4 * OSSIA_SPACE;
}

/** The scale of a note: cue notes small, others full size (an ossia scales every note). */
export function noteScale(ev: NoteEvent, ossia: boolean): number | undefined {
  if (ossia) return OSSIA_SCALE;
  return ev.cue ? CUE_SCALE : undefined;
}
