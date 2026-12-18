/**
 * Text and string markings that hang on a note: fingering (stacked above), pizz./arco (above),
 * a natural harmonic's small circle (above) and tremolo slashes through the stem. VexFlow stacks
 * them clear of each other and of the articulations. String numbers are drawn here too, circled
 * under the staff (VexFlow's own sit on the stem tip, across the staff lines).
 */
import { Annotation, AnnotationVerticalJustify, Articulation, Modifier, Tremolo, type RenderContext, type StaveNote } from 'vexflow/bravura';
import type { NoteEvent, Offset } from '../model/types';
// Drag items: fingering and pizz./arco move by hand.
import { itemKey } from '../model/offsets';
import { closeItem, openItem } from './items';

/** An annotation drawn inside its item's group, moved by the item's hand offset. */
class ItemAnnotation extends Annotation {
  private item: { key: string; offset?: Offset } | null = null;

  setItem(key: string, offset?: Offset): this {
    this.item = { key, offset };
    return this;
  }

  override draw(): void {
    const item = this.item;
    if (!item) return super.draw();
    const ctx = this.checkContext();
    openItem(ctx, item.key, item.offset);
    super.draw();
    closeItem(ctx);
  }
}

const FINGER_PT = 10.5;

/** Marks whose bounding box VexFlow leaves unset; taken off once drawn so they do not skew hit boxes and text lines. */
const drawOnly = new WeakSet<Modifier>();

export function dropDrawnMarks(notes: StaveNote[]): void {
  for (const note of notes) {
    const holder = note as unknown as { modifiers: Modifier[] };
    if (holder.modifiers.some((m) => drawOnly.has(m))) holder.modifiers = holder.modifiers.filter((m) => !drawOnly.has(m));
  }
}

function once<M extends Modifier>(m: M): M {
  drawOnly.add(m);
  return m;
}
const TECHNIQUE_PT = 11;

function above(text: string, pt: number, style = 'normal'): ItemAnnotation {
  return new ItemAnnotation(text).setFont('Academico', pt, 'normal', style).setVerticalJustification(AnnotationVerticalJustify.TOP);
}

/** `stem` is 0 on a staff with one voice, -1 for a stems-down voice (2 or 4) sharing the staff (its marks go underneath). */
export function addStringMarks(ev: NoteEvent, note: StaveNote, stem: 0 | 1 | -1): void {
  const lower = stem === -1;
  if (ev.pitches.length) {
    if (ev.harmonic) note.addModifier(new Articulation('ah').setPosition(lower ? Modifier.Position.BELOW : Modifier.Position.ABOVE), 0);
    if (ev.fingering) {
      // Stacked from the note outwards, so the top note's finger is on top.
      const digits = [...ev.fingering];
      for (const d of lower ? digits : digits.reverse()) {
        const a = above(d, FINGER_PT).setItem(itemKey('fingering', ev.id), ev.offsets?.fingering);
        if (lower) a.setVerticalJustification(AnnotationVerticalJustify.BOTTOM);
        note.addModifier(a, 0);
      }
    }
    if (ev.tremolo) note.addModifier(once(new Tremolo(ev.tremolo)), 0);
  }
  if (ev.pizz) {
    const a = above(ev.pizz === 'pizz' ? 'pizz.' : 'arco', TECHNIQUE_PT).setItem(itemKey('pizz', ev.id), ev.offsets?.pizz);
    if (lower) a.setVerticalJustification(AnnotationVerticalJustify.BOTTOM);
    note.addModifier(a, 0);
  }
}

/** A circled string number centred at (x, y). */
export function drawStringNumber(ctx: RenderContext, n: number, x: number, y: number): void {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 6.5, 0, Math.PI * 2, false);
  ctx.setLineWidth(1.1);
  ctx.stroke();
  ctx.setFont('Academico', 9.5, 'bold');
  const label = String(n);
  ctx.fillText(label, x - ctx.measureText(label).width / 2, y + 3.4);
  ctx.restore();
}
