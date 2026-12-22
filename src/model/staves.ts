/**
 * Advanced staff features, as in Sibelius:
 *
 *  - Cross-staff notes: on a braced instrument (piano) a note or chord can be drawn on the other
 *    staff (`NoteEvent.crossStaff`) while it stays in its own voice, beam and playback.
 *  - Cue notes: a passage of another instrument pasted small into a spare voice (`NoteEvent.cue`),
 *    labelled with that instrument's name (`cueLabel`), silent, shown in parts (and in the score
 *    when `Score.cuesInScore` is on).
 *  - Ossia staves: a small staff above a staff in some bars, showing another way to play them.
 *    An ossia is a part of its own (`Part.ossiaOf` names its staff) whose bars marked `ossia` are
 *    shown; so its notes are selected and typed like any others. It is never played, never listed
 *    as an instrument, and left out of MusicXML and MIDI.
 *
 * Everything here is pure: each edit returns a new score.
 */
import { playedRepeats } from './barRepeats';
import { eventTicks } from './durations';
import { pasteClip, posAt, endAt, absTick, rangeNotes, type Clip, type ClipNote, type Pos, type Range } from './range';
import { capacityAt, clone, emptyMeasure, locate, uid } from './score';
import type { Measure, NoteEvent, Part, Score, Selection, VoiceNo } from './types';
import { EXTRA_VOICES, voiceEvents, voicesOf } from './voices';

// --- Ossia parts --------------------------------------------------------------------------------

/** Whether a part is an ossia staff (drawn small above another part, never played). */
export function isOssia(part: Pick<Part, 'ossiaOf'>): boolean {
  return !!part.ossiaOf;
}

/** The parts that are real staves: every part but the ossias. */
export function realParts<P extends Pick<Part, 'ossiaOf'>>(parts: P[]): P[] {
  return parts.filter((p) => !p.ossiaOf);
}

/** The ossia part of a staff, if it has one. */
export function ossiaPartOf(score: Score, hostId: string): Part | undefined {
  return score.parts.find((p) => p.ossiaOf === hostId);
}

/** The bars where a part shows an ossia (its own, or its host's when given an ossia part). */
export function ossiaBars(score: Score, partId: string): number[] {
  const part = score.parts.find((p) => p.id === partId);
  const ossia = part?.ossiaOf ? part : ossiaPartOf(score, partId);
  return ossia ? ossia.measures.flatMap((m, i) => (m.ossia ? [i] : [])) : [];
}

/**
 * Add an ossia over bars `from` to `to` of a staff. With `copy`, the ossia starts as a copy of
 * those bars (every voice), ready to be changed; otherwise it starts empty. Bars that already have
 * an ossia keep it. Returns the score and the first event of the new ossia, or null.
 */
export function addOssia(src: Score, hostId: string, from: number, to: number, copy: boolean): { score: Score; selection: Selection } | null {
  const hostIdx = src.parts.findIndex((p) => p.id === hostId);
  if (hostIdx < 0 || isOssia(src.parts[hostIdx])) return null;
  const a = Math.max(0, Math.min(from, to));
  const b = Math.min(src.bars.length - 1, Math.max(from, to));
  const score = clone(src);
  const host = score.parts[hostIdx];
  // Bar repeats: an ossia over a repeat sign starts from the notes the sign plays.
  const sounding = copy ? playedRepeats(src).parts[hostIdx] : host;
  let ossia = ossiaPartOf(score, hostId);
  if (!ossia) {
    ossia = { id: uid(), name: `${host.name} (ossia)`, instrument: host.instrument, clef: host.clef, measures: score.bars.map(() => emptyMeasure()), ossiaOf: host.id };
    // Ossias go after every real part, so braces, staff order and part lists stay as they were.
    score.parts.push(ossia);
  }
  let added = false;
  for (let m = a; m <= b; m++) {
    if (ossia.measures[m]?.ossia) continue;
    const fresh: Measure = copy ? freshIds(clone(stripForOssia(sounding.measures[m]))) : emptyMeasure();
    ossia.measures[m] = { ...fresh, ossia: true };
    added = true;
  }
  if (!added) return null;
  return { score, selection: { partId: ossia.id, eventId: ossia.measures[a].events[0].id } };
}

/** Take the ossia away from bars `from` to `to` of a staff (given the staff or its ossia). The ossia part goes when no bars are left. */
export function removeOssia(src: Score, partId: string, from: number, to: number): Score | null {
  const part = src.parts.find((p) => p.id === partId);
  const hostId = part?.ossiaOf ?? partId;
  const ossia = ossiaPartOf(src, hostId);
  if (!ossia) return null;
  const a = Math.min(from, to);
  const b = Math.max(from, to);
  if (!ossia.measures.some((m, i) => m.ossia && i >= a && i <= b)) return null;
  const score = clone(src);
  const mine = ossiaPartOf(score, hostId) as Part;
  for (let m = a; m <= b; m++) if (mine.measures[m]?.ossia) mine.measures[m] = emptyMeasure();
  if (!mine.measures.some((m) => m.ossia)) score.parts = score.parts.filter((p) => p !== mine);
  return score;
}

/** Ossias whose staff is gone (removed with its instrument) go too. */
export function dropOrphanOssias(score: Score): Score {
  const ids = new Set(score.parts.map((p) => p.id));
  const orphans = score.parts.filter((p) => p.ossiaOf && !ids.has(p.ossiaOf));
  return orphans.length ? { ...score, parts: score.parts.filter((p) => !orphans.includes(p)) } : score;
}

/** An ossia copies the notes of a bar, but not its clef changes (the ossia follows its staff's clefs) or text. */
function stripForOssia(m: Measure): Measure {
  const out: Measure = { events: m.events };
  for (const { voice, events } of voicesOf(m)) if (voice > 1) out[`voice${voice}` as 'voice2'] = events;
  return out;
}

function freshIds(m: Measure): Measure {
  const tuplets = new Map<string, string>();
  const re = (id: string) => tuplets.get(id) ?? (tuplets.set(id, uid()), tuplets.get(id) as string);
  for (const { events } of voicesOf(m)) {
    for (const ev of events) {
      ev.id = uid();
      if (ev.tuplet) ev.tuplet = { ...ev.tuplet, id: re(ev.tuplet.id) };
      if (ev.innerTuplets) ev.innerTuplets = ev.innerTuplets.map((t) => ({ ...t, id: re(t.id) }));
      for (const g of ev.graces ?? []) g.id = uid();
      delete ev.cue;
      delete ev.cueLabel;
      delete ev.crossStaff;
    }
  }
  return m;
}

/** Ossias show the clefs of the staff they belong to: the ossia part as it is drawn. */
export function ossiaAsDrawn(ossia: Part, host: Part): Part {
  return {
    ...ossia,
    clef: host.clef,
    measures: ossia.measures.map((m, i) => {
      const h = host.measures[i];
      const out: Measure = { ...m };
      delete out.clef;
      delete out.clefChanges;
      if (h?.clef) out.clef = h.clef;
      if (h?.clefChanges) out.clefChanges = h.clefChanges;
      return out;
    }),
  };
}

// --- Playback: what sounds ----------------------------------------------------------------------

/** The score as it sounds: no ossias, and cue notes turned into rests. Playback and MIDI use this. */
export function soundingScore(stored: Score): Score {
  // Bar repeats: a repeat sign sounds as the bars it repeats.
  const score = playedRepeats(stored);
  const hasCue = score.parts.some((p) => p.measures.some((m) => voicesOf(m).some((v) => v.events.some((e) => e.cue && e.pitches.length))));
  if (!hasCue && !score.parts.some(isOssia)) return score;
  const silence = (ev: NoteEvent): NoteEvent => {
    if (!ev.cue || !ev.pitches.length) return ev;
    const out: NoteEvent = { ...ev, pitches: [] };
    delete out.tie;
    delete out.graces;
    delete out.gliss;
    delete out.tremolo;
    return out;
  };
  return {
    ...score,
    parts: realParts(score.parts).map((p) => ({
      ...p,
      measures: p.measures.map((m) => {
        const out: Measure = { ...m, events: m.events.map(silence) };
        for (const v of EXTRA_VOICES) {
          const evs = voiceEvents(m, v);
          if (evs) out[`voice${v}` as 'voice2'] = evs.map(silence);
        }
        return out;
      }),
    })),
  };
}

// --- Cross-staff notes --------------------------------------------------------------------------

/**
 * The part a note of part `partIdx` is drawn on when it crosses `dir`: the staff above or below in
 * the same braced instrument, or -1 when there is none.
 */
export function crossTarget(parts: Pick<Part, 'group'>[], partIdx: number, dir: 'up' | 'down'): number {
  const part = parts[partIdx];
  const other = partIdx + (dir === 'up' ? -1 : 1);
  return part?.group && parts[other]?.group === part.group ? other : -1;
}

/** The staff (as a step from its own: -1 above, 0 its own, 1 below) a note is drawn on. */
function staffStep(ev: NoteEvent): number {
  return ev.crossStaff === 'up' ? -1 : ev.crossStaff === 'down' ? 1 : 0;
}

/**
 * Move notes to the staff above (-1) or below (1) of their instrument, or back to their own
 * (Ctrl+Shift+↑ ↓ in Sibelius). Rests stay where they are. Null when no note can move that way.
 */
export function crossStaffNotes(src: Score, targets: { partIdx: number; eventId: string }[], dir: -1 | 1): Score | null {
  const score = clone(src);
  let changed = false;
  for (const t of targets) {
    const part = score.parts[t.partIdx];
    if (!part) continue;
    for (const m of part.measures) {
      for (const { events } of voicesOf(m)) {
        const ev = events.find((e) => e.id === t.eventId);
        if (!ev || !ev.pitches.length || ev.cue) continue;
        const step = staffStep(ev) + dir;
        if (step === 0) {
          delete ev.crossStaff;
          changed = true;
        } else if (Math.abs(step) === 1 && crossTarget(score.parts, t.partIdx, step < 0 ? 'up' : 'down') >= 0) {
          ev.crossStaff = step < 0 ? 'up' : 'down';
          changed = true;
        }
      }
    }
  }
  return changed ? score : null;
}

/** Cross-staff on the selected note, or on every note of a passage. */
export function crossStaff(src: Score, sel: Selection | null, range: Range | null, dir: -1 | 1): Score | null {
  if (range) return crossStaffNotes(src, rangeNotes(src, range).map((n) => ({ partIdx: n.partIdx, eventId: n.event.id })), dir);
  const loc = locate(src, sel);
  return loc ? crossStaffNotes(src, [{ partIdx: loc.partIdx, eventId: loc.event.id }], dir) : null;
}

/** Whether a part belongs to a braced instrument, so its notes can cross staves. */
export function canCross(score: Score, partId: string): boolean {
  const i = score.parts.findIndex((p) => p.id === partId);
  return i >= 0 && (crossTarget(score.parts, i, 'up') >= 0 || crossTarget(score.parts, i, 'down') >= 0);
}

// --- Cue notes ----------------------------------------------------------------------------------

/** Marks that belong to the instrument the cue comes from, not to the cue. */
const NOT_IN_CUES = ['dynamic', 'hairpinStart', 'hairpinEnd', 'lyric', 'lyric2', 'lyric3', 'lyric4', 'lyric5', 'chordSymbol', 'tempoText', 'exprText', 'pedal', 'fingering', 'stringNo', 'crossStaff', 'cueLabel'] as const;

function cueNote(n: ClipNote): ClipNote {
  const out: ClipNote = { ...n };
  for (const k of NOT_IN_CUES) delete out[k];
  if (out.tuplet) {
    out.tuplet = {
      ...out.tuplet,
      members: out.tuplet.members.map((mm) => {
        const c = { ...mm };
        for (const k of NOT_IN_CUES) delete (c as Record<string, unknown>)[k];
        return c;
      }),
    };
  }
  return out;
}

/** A voice (2 to 4) with no notes in bars `from` to `to` of a part, for a cue; null when every voice is busy. */
export function spareVoice(score: Score, partIdx: number, from: number, to: number): VoiceNo | null {
  const part = score.parts[partIdx];
  for (const v of EXTRA_VOICES) {
    let free = true;
    for (let m = from; m <= to && free; m++) {
      const evs = part.measures[m] ? voiceEvents(part.measures[m], v) : undefined;
      if (evs?.some((e) => e.pitches.length && !e.cue)) free = false;
    }
    if (free) return v;
  }
  return null;
}

export type CueResult = { score: Score; range: Range; voice: VoiceNo } | { error: string };

/**
 * Paste as cue: the top line of the clip (its first staff, voice 1, or the voice copied) goes into a
 * spare voice of the part at `at`, as small silent notes over whatever cue was there. The rests
 * around it in those bars are cue rests, which are not drawn. The first note is labelled with the
 * clip's instrument name.
 */
export function pasteAsCue(src: Score, clip: Clip, partId: string, at: Pos): CueResult {
  const partIdx = src.parts.findIndex((p) => p.id === partId);
  if (partIdx < 0) return { error: 'Select a note or rest to paste the cue at.' };
  const staff = clip.staves[0];
  const lane = staff?.lanes.find((l) => l.notes.some((n) => n.pitches.length || n.tuplet)) ?? staff?.lanes[0];
  if (!staff || !lane || !lane.notes.some((n) => n.pitches.length || n.tuplet?.members.some((mm) => mm.pitches.length))) {
    return { error: 'There are no notes in the copied passage to cue.' };
  }
  const startAbs = absTick(src, at.bar, at.tick);
  const s = posAt(src, startAbs);
  const e = endAt(src, startAbs + clip.length);
  const voice = spareVoice(src, partIdx, s.bar, Math.min(e.bar, src.bars.length - 1));
  if (!voice) return { error: 'Every voice of this staff has notes here. Clear voice 2, 3 or 4 to make room for the cue.' };
  const one: Clip = { ...clip, voice, staves: [{ ...staff, lanes: [{ voice, notes: lane.notes.map(cueNote) }] }] };
  const res = pasteClip(src, one, [partId], at, voice);
  if (!res) return { error: 'The cue does not fit here.' };
  const part = res.score.parts[partIdx];
  const label = staff.name || 'Cue';
  let labelled = false;
  for (let m = res.range.fromBar; m <= res.range.toBar; m++) {
    const evs = voiceEvents(part.measures[m], voice);
    if (!evs) continue;
    const cap = capacityAt(res.score, m);
    let tick = 0;
    for (const ev of evs) {
      ev.cue = true;
      delete ev.cueLabel;
      const inside = (m > res.range.fromBar || tick >= res.range.fromTick) && (m < res.range.toBar || tick < res.range.toTick);
      if (!labelled && inside && ev.pitches.length) {
        ev.cueLabel = label;
        labelled = true;
      }
      tick += eventTicks(ev, cap);
    }
  }
  return { score: res.score, range: res.range, voice };
}

/** Whether the score has any cue notes. */
export function hasCues(score: Score): boolean {
  return score.parts.some((p) => p.measures.some((m) => voicesOf(m).some((v) => v.events.some((e) => e.cue && e.pitches.length))));
}

/** Whether a whole voice of a bar is cue material (cue notes and the rests around them), so it can be left out of the score. */
export function isCueLane(events: NoteEvent[]): boolean {
  return events.some((e) => e.cue) && events.every((e) => e.cue || !e.pitches.length);
}


// --- MusicXML ------------------------------------------------------------------------------------

/** The id prefix of the <direction> that carries a cue's label, so it reads back as one. */
export const CUE_LABEL_PREFIX = 'cue-label-';

/** After reading a file: in every bar, the rests of a voice that holds cue notes are cue rests too. */
export function markCueRests(score: Score): Score {
  for (const part of score.parts) {
    for (const m of part.measures) {
      for (const { events } of voicesOf(m)) {
        if (!events.some((e) => e.cue)) continue;
        for (const ev of events) if (!ev.pitches.length) ev.cue = true;
      }
    }
  }
  return score;
}

/** The MusicXML staff (1, 2...) a note of staff `staff` is written on: its own, or the one it crosses to. */
export function crossStaffNumber(ev: NoteEvent, staff: number | null, staves: number): number | null {
  if (!staff || !ev.crossStaff || !ev.pitches.length) return staff;
  const to = staff + (ev.crossStaff === 'up' ? -1 : 1);
  return to >= 1 && to <= staves ? to : staff;
}
