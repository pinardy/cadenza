/**
 * Handwriting: write a glyph read by model/handwriting.ts into the score, at the bar and moment it
 * was drawn over, as one undo step. Notes and rests go in like typing, in the voice being written
 * (the selected note's voice in that staff, else voice 1): over the first rest after the notes left
 * of the glyph, so a bar drawn left to right fills in order; in an empty bar, on the beat under it.
 */
import { diatonicAt, type Reading } from '../model/handwriting';
import * as edit from '../model/edit';
import { drumEntry } from '../model/percussion';
import { fromDiatonic } from '../model/pitch';
import { locate } from '../model/score';
import type { Pitch, Selection, VoiceNo } from '../model/types';
import { voiceEvents } from '../model/voices';
import { editShown } from '../model/written';
import type { EventBox, MeasureBox } from '../render/engrave';
import { beatAt } from './commands/notes';
import { apply, audition, kitOf, shownKeyAt, soundingAtSelection } from './commands/shared';
import { store } from './store';

/** The event the last glyph wrote. */
let lastWritten: string | null = null;

/** Write `reading`, drawn over bar `box`, into the score. Returns a message when it could not. */
export function writeReading(reading: Reading, box: MeasureBox, events: EventBox[]): string | null {
  if (reading.kind === 'unknown') return reading.reason;
  const s = store.get();
  const { partId, measureIdx } = box;
  const sp = box.spacing;
  const inBar = events.filter((e) => e.partId === partId && e.measureIdx === measureIdx && !e.grace);

  // A dot just right of a note dots it.
  if (reading.kind === 'dot') {
    let best: EventBox | null = null;
    for (const e of inBar) {
      const gap = reading.x - (e.x + e.w);
      if (e.isRest || gap < -sp * 0.6 || gap > sp * 2.5 || reading.y < e.y - sp || reading.y > e.y + e.h + sp) continue;
      if (!best || gap < reading.x - (best.x + best.w)) best = e;
    }
    const sel = best && { partId, eventId: best.eventId };
    const ev = locate(s.score, sel)?.event;
    if (!sel || !ev) return "Couldn't read that: draw a dot just right of a note to dot it.";
    return apply(edit.setValue(s.score, sel, { base: ev.base, dots: 1 })) ? null : "That note can't take a dot here.";
  }

  // The voice: the selected note's in this staff, else voice 1.
  const selLoc = s.selection?.partId === partId ? locate(s.score, s.selection) : null;
  const bar = s.score.parts.find((p) => p.id === partId)?.measures[measureIdx];
  let voice: VoiceNo = selLoc?.voice ?? 1;
  if (voice !== 1 && !(bar && voiceEvents(bar, voice)?.length)) voice = 1;
  const lane = inBar.filter((e) => e.voice === voice);
  // In order: the first rest after the notes left of the glyph (systems reflow as notes go in, so
  // where a rest is drawn is only a rough guide); with no rest there, the note nearest the glyph.
  const centre = (e: EventBox) => e.x + e.w / 2;
  // A rest drawn just before counts like a note.
  const after = Math.max(-1, ...lane.filter((e) => (!e.isRest || e.eventId === lastWritten) && centre(e) < reading.x).map((e) => e.tick));
  const rest = lane.filter((e) => e.isRest && e.tick > after).sort((a, b) => a.tick - b.tick)[0];
  const target = rest ?? lane.reduce<EventBox | null>((a, e) => (!a || Math.abs(centre(e) - reading.x) < Math.abs(centre(a) - reading.x) ? e : a), null);
  if (!target) return 'There is nowhere to write in that bar.';
  const sel: Selection = { partId, eventId: target.eventId };
  const loc = locate(s.score, sel);
  if (!loc) return 'There is nowhere to write in that bar.';
  const value = { base: reading.base, dots: reading.kind === 'note' ? reading.dots : 0 };
  const across = Math.max(0, Math.min(0.999, (reading.x - box.noteStartX) / Math.max(1, box.noteEndX - box.noteStartX)));
  const tick = loc.event.measureRest ? beatAt(s.score, measureIdx, across, value) : loc.tick;

  let pitches: Pitch[] = [];
  if (reading.kind === 'note') {
    const key = shownKeyAt(s.score, partId, measureIdx);
    const kit = kitOf(s.score, partId);
    let clef = box.clef;
    for (const c of box.clefChanges ?? []) if (reading.x >= c.x) clef = c.clef;
    const places = [...new Set(reading.heads.map((h) => diatonicAt(box, clef, h.y)))];
    pitches = places.map((d) => (kit ? drumEntry(kit, fromDiatonic(d, 0)) : fromDiatonic(d, key)));
    if (pitches.some((p) => p.octave < 0 || p.octave > 8)) return 'That note is too far from the staff.';
  }
  const result = editShown(s.score, partId, s.concertPitch, (score) => edit.enterNoteAt(score, partId, measureIdx, tick, pitches, value, false, voice));
  if (!apply(result)) return "That doesn't fit there.";
  lastWritten = result?.selection?.eventId ?? null;
  if (pitches.length) audition(soundingAtSelection(s.score, sel, pitches));
  return null;
}
