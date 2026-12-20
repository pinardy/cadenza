/**
 * Grace notes: small notes that lead into a main note and take no time in the bar. They live on
 * the main note (`NoteEvent.graces`), so the bar-is-full invariant never sees them.
 *
 * A grace note is selected as `{ partId, eventId: <main note>, grace: <grace id> }`. `locate()`
 * still finds the main note, so every other command keeps working; the commands below act on the
 * grace note itself.
 */
import type { EditResult } from './edit';
import { diatonic, fromDiatonic, keyAlter } from './pitch';
import { clone, keyAt, lane, locate, uid, fork, ownMeasure } from './score';
import type { DurationBase, GraceNote, Located, NoteEvent, Score, Selection } from './types';

/** Values a grace note can have. */
export const GRACE_BASES: readonly DurationBase[] = ['q', '8', '16', '32', '64'];

export interface LocatedGrace {
  loc: Located;
  index: number;
  grace: GraceNote;
}

/** The selected grace note, or null when the selection is not on one. */
export function locateGrace(score: Score, sel: Selection | null | undefined): LocatedGrace | null {
  if (!sel?.grace) return null;
  const loc = locate(score, sel);
  const index = loc?.event.graces?.findIndex((g) => g.id === sel.grace) ?? -1;
  return loc && index >= 0 ? { loc, index, grace: (loc.event.graces as GraceNote[])[index] } : null;
}

/** The selection without its grace note, pointing at the main note. */
export function mainOf(sel: Selection): Selection {
  return { partId: sel.partId, eventId: sel.eventId };
}

/** A copy of the score and the (copied) main note that `loc` points at, ready to change. */
function mutable(src: Score, loc: Located): { score: Score; ev: NoteEvent } {
  const score = fork(src);
  const ev = lane(ownMeasure(score, loc.partIdx, loc.measureIdx), loc.voice)[loc.eventIdx];
  return { score, ev };
}

/**
 * Add a grace note before the selected note, at its top pitch, and select it. With a grace note
 * selected, the new one goes straight after it (so a run can be typed) and copies its pitch and value.
 */
export function addGrace(src: Score, sel: Selection, slash: boolean): EditResult | null {
  const loc = locate(src, sel);
  if (!loc || !loc.event.pitches.length) return null;
  const at = locateGrace(src, sel);
  const { score, ev } = mutable(src, loc);
  const graces = (ev.graces ??= []);
  const model = at?.grace;
  const top = loc.event.pitches[loc.event.pitches.length - 1];
  const grace: GraceNote = { id: uid(), base: model?.base ?? '8', pitches: clone(model?.pitches ?? [top]) };
  // A group is one kind: a slash on the first note makes the whole group an acciaccatura.
  if (graces.length ? !!graces[0].slash : slash) grace.slash = true;
  graces.splice(at ? at.index + 1 : graces.length, 0, grace);
  return { score, selection: { ...mainOf(sel), grace: grace.id } };
}

/** Change the selected grace note in place. `change` can return false to call the edit off. */
function editGrace(src: Score, sel: Selection, change: (g: GraceNote, key: number, graces: GraceNote[]) => boolean | void): EditResult | null {
  const at = locateGrace(src, sel);
  if (!at) return null;
  const { score, ev } = mutable(src, at.loc);
  const graces = ev.graces as GraceNote[];
  return change(graces[at.index], keyAt(score, at.loc.measureIdx), graces) === false ? null : { score, selection: sel };
}

export function setGracePitch(src: Score, sel: Selection, pitch: GraceNote['pitches'][number]): EditResult | null {
  return editGrace(src, sel, (g) => {
    g.pitches = [pitch];
  });
}

/** Move the selected grace note by scale steps (7 = an octave, which keeps its accidental). */
export function transposeGrace(src: Score, sel: Selection, steps: number): EditResult | null {
  return editGrace(src, sel, (g, key) => {
    g.pitches = g.pitches.map((p) => {
      const moved = fromDiatonic(diatonic(p) + steps, key);
      return steps % 7 === 0 ? { ...moved, alter: p.alter } : moved;
    });
    return g.pitches.every((p) => p.octave >= 0 && p.octave <= 8);
  });
}

/** Same rule as for notes: the same accidental twice goes back to what the key gives. */
export function setGraceAccidental(src: Score, sel: Selection, alter: number): EditResult | null {
  return editGrace(src, sel, (g, key) => {
    const alreadySet = g.pitches.every((p) => p.alter === alter);
    g.pitches = g.pitches.map((p) => ({ ...p, alter: alreadySet ? keyAlter(p.step, key) : alter }));
  });
}

export function setGraceValue(src: Score, sel: Selection, base: DurationBase): EditResult | null {
  if (!GRACE_BASES.includes(base)) return null;
  return editGrace(src, sel, (g) => {
    if (g.base === base) return false;
    g.base = base;
  });
}

/** Switch the selected grace note's group between acciaccatura (slashed) and appoggiatura. */
export function setGraceSlash(src: Score, sel: Selection, slash: boolean): EditResult | null {
  return editGrace(src, sel, (_, __, graces) => {
    if (!!graces[0].slash === slash) return false;
    for (const g of graces) {
      if (slash) g.slash = true;
      else delete g.slash;
    }
  });
}

/** Remove the selected grace note. The one before it is selected next, or else the main note. */
export function deleteGrace(src: Score, sel: Selection): EditResult | null {
  const at = locateGrace(src, sel);
  if (!at) return null;
  const { score, ev } = mutable(src, at.loc);
  const graces = ev.graces as GraceNote[];
  graces.splice(at.index, 1);
  if (!graces.length) delete ev.graces;
  const before = graces[at.index - 1] ?? graces[at.index];
  return { score, selection: before ? { ...mainOf(sel), grace: before.id } : mainOf(sel) };
}
