/**
 * Accidentals for bars with quarter-tones. VexFlow draws the Stein-Zimmermann signs but its own
 * accidental rules know only flats, naturals and sharps, so a bar holding a quarter-tone gets its
 * accidentals here instead, by the same rules: they carry through the bar across all its voices, per
 * line of the staff, starting from the key signature. Other bars are left to VexFlow.
 */
import { keyAlter } from '../model/pitch';
import { isQuarterTone } from '../model/quarterTones';
import type { NoteEvent, Pitch } from '../model/types';
import { Accidental, type GraceNote, type StaveNote, type Voice } from './vexflow';

/** VexFlow's accidental codes, by alteration. */
export const ACC_CODES: Record<string, string> = { '-2': 'bb', '-1.5': 'db', '-1': 'b', '-0.5': 'd', '0': 'n', '0.5': '+', '1': '#', '1.5': '++', '2': '##' };

/** What this needs of a lane of the bar being built (see BuiltLane in engrave.ts). */
interface Lane {
  events: NoteEvent[];
  notes: StaveNote[];
  graces: GraceNote[][];
  voice: Voice;
}

const eventPitches = (ev: NoteEvent): Pitch[] => [...ev.pitches, ...(ev.graces ?? []).flatMap((g) => g.pitches)];

export function hasQuarterNotes(lanes: Pick<Lane, 'events'>[]): boolean {
  return lanes.some((l) => l.events.some((ev) => eventPitches(ev).some(isQuarterTone)));
}

/** Add the accidentals a bar needs, in the order its notes sound (each note before its grace notes, as VexFlow does). */
export function applyQuarterAccidentals(lanes: Lane[], key: number): void {
  const moments = new Map<number, { note: StaveNote; pitches: Pitch[] }[]>();
  for (const lane of lanes) {
    const of = new Map(lane.notes.map((n, i) => [n as unknown, i]));
    let at = 0;
    for (const t of lane.voice.getTickables()) {
      if (t.shouldIgnoreTicks()) continue;
      const i = of.get(t);
      if (i !== undefined && !lane.notes[i].isRest()) {
        const ev = lane.events[i];
        const here = moments.get(at) ?? [];
        here.push({ note: lane.notes[i], pitches: ev.pitches });
        (ev.graces ?? []).forEach((g, gi) => lane.graces[i][gi] && here.push({ note: lane.graces[i][gi], pitches: g.pitches }));
        moments.set(at, here);
      }
      at += t.getTicks().value();
    }
  }
  const state = new Map<string, number>();
  for (const [, notes] of [...moments].sort((a, b) => a[0] - b[0])) {
    // Two voices altering the same note at one moment both show the sign.
    const altered = new Set<string>();
    for (const { note, pitches } of notes) {
      pitches.forEach((p, i) => {
        const line = `${p.step}${p.octave}`;
        const same = (state.get(line) ?? keyAlter(p.step, key)) === p.alter;
        if (same && !altered.has(`${line}:${p.alter}`)) return;
        state.set(line, p.alter);
        altered.add(`${line}:${p.alter}`);
        note.addModifier(new Accidental(ACC_CODES[String(p.alter)] ?? 'n'), i);
      });
    }
  }
}
