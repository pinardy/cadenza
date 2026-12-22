/**
 * Marks on notes and passages: articulations, dynamics, hairpins, glissandos, string and pedal
 * markings, tremolos, rehearsal marks, lines and ornaments, slashes and guitar techniques.
 */
import { markTarget } from '../../model/cursor';
import type { EditResult } from '../../model/edit';
import { eventAtTick, locate } from '../../model/score';
import { toggleHairpin } from '../../model/spans';
import { nextAfter, toggleGliss } from '../../model/gliss';
import { cycleTremoloPair } from '../../model/tremolo';
import { cyclePizz, cycleStringNo, cycleTremolo, nextTremolo, toggleHarmonic, toggleRehearsal } from '../../model/textmarks';
import type { Articulation, Dynamic, GlissStyle, HairpinKind, Score, Selection, SlashKind, OctaveLine } from '../../model/types';
import { store } from '../store';
import { rangeArticulation, rangeDynamic, rangeEach } from '../../model/range';
import { cyclePedal, pedalOverRange } from '../../model/pedal';
import { setGuitarOptions, setSlashes, type GuitarOptions, isFretted, tuningOf } from '../../model/guitar';
import { hasTech, stepPosition, techOnAll, toggleTech, type GuitarKey } from '../../model/guitarTech';
import * as edit from '../../model/edit';
import * as lines from '../../model/lines';
import { capoTuning } from '../../model/chordView';
import { articulateFilteredSelection } from './filters';
import { capoOnStaff } from './chordView';
import { apply, applyRange, editRange, markSelected, notify, spanOverRange } from './shared';

export function articulation(mark: Articulation): void {
  if (store.get().range) return editRange((score, r) => rangeArticulation(score, r, mark));
  if (store.get().filtered) return articulateFilteredSelection(mark);
  markSelected('an articulation', (score, sel) => edit.toggleArticulation(score, sel, mark));
}

export function dynamic(level: Dynamic): void {
  if (store.get().range) return editRange((score, r) => rangeDynamic(score, r, level));
  markSelected('a dynamic', (score, sel) => edit.setDynamic(score, sel, level));
}

/** Hairpin keys work like the slur key: start, stretch note by note, or remove from the first note. */
export function hairpin(kind: HairpinKind): void {
  if (store.get().range) return spanOverRange('hairpin', kind);
  if (markSelected('a hairpin', (score, sel) => toggleHairpin(score, sel, kind), false) === false) {
    notify('There is no later note in this part for the hairpin to reach.');
  }
}

// --- Glissando ---
/** Glissando keys: a line to the next note; again to remove it, or the other key to switch style. */
export function gliss(style: GlissStyle = 'straight'): void {
  const { score, selection } = store.get();
  const next = nextAfter(score, markTarget(score, selection));
  // It may wait on the rest at the cursor for the next note to be written, but not on any other rest.
  if (next && !next.pitches.length && next.id !== selection?.eventId) {
    notify('A glissando goes to the very next note, but a rest comes next. Write a note there first.');
    return;
  }
  if (markSelected('a glissando', (s, sel) => toggleGliss(s, sel, style)) === false) {
    notify('A glissando needs a next note in this voice to go to.');
  }
}

// --- String markings, pedalling, tremolos, rehearsal marks ---

/** The note to mark, or for pizz./arco the rest under the cursor when there is no note to take it. */
function stringTarget(allowRest: boolean): Selection | null {
  const { score, selection } = store.get();
  return markTarget(score, selection) ?? (allowRest && locate(score, selection) ? selection : null);
}

function markString(what: string, change: (score: Score, sel: Selection) => EditResult | null, allowRest = false): void {
  const { score, selection } = store.get();
  const target = stringTarget(allowRest);
  if (!target) {
    notify(`Select a note to put ${what} on.`);
    return;
  }
  const result = change(score, target);
  if (result && target !== selection) result.selection = selection;
  apply(result);
}

/** Pizz./arco key: pizz., then arco, then neither. */
export function pizzArco(): void {
  const r = store.get().range;
  if (r) {
    const score = store.get().score;
    const partIdx = score.parts.findIndex((p) => p.id === r.partIds[0]);
    if (partIdx < 0) return;
    const first = eventAtTick(score, partIdx, r.fromBar, r.fromTick);
    applyRange(cyclePizz(score, { partId: r.partIds[0], eventId: first.id })?.score ?? null, r);
    return;
  }
  markString('pizz. or arco', cyclePizz, true);
}

// --- Pedalling ---

/**
 * Pedal key: on a note or rest, steps its mark through Ped., *, * Ped. (change) and none. On a
 * passage, presses the pedal at its start and lets it go where it ends (again to take them off),
 * on the passage's lowest staff (the left hand of a piano).
 */
export function pedal(): void {
  const r = store.get().range;
  if (r) {
    const score = store.get().score;
    const partIdx = score.parts.findIndex((p) => p.id === r.partIds[r.partIds.length - 1]);
    if (partIdx < 0) return;
    applyRange(pedalOverRange(score, partIdx, r.fromBar, r.fromTick, r.toBar, r.toTick), r);
    return;
  }
  markString('a pedal mark', cyclePedal, true);
}

export function harmonic(): void {
  if (store.get().range) {
    return editRange((score, r) =>
      rangeEach(score, r, (events) => {
        const off = events.every((e) => e.harmonic);
        for (const e of events) {
          if (off) delete e.harmonic;
          else e.harmonic = true;
        }
      }),
    );
  }
  markString('a harmonic', toggleHarmonic);
}

/** Tremolo key: one, two, three slashes, then none. */
export function tremolo(): void {
  if (store.get().range) {
    return editRange((score, r) =>
      rangeEach(score, r, (events) => {
        const next = nextTremolo(events[0]?.tremolo);
        for (const e of events) {
          if (next) e.tremolo = next;
          else delete e.tremolo;
        }
      }),
    );
  }
  markString('a tremolo', cycleTremolo);
}

/** String number key: strings 1 to 4, circled, then none. */
export function stringNumber(): void {
  markString('a string number', cycleStringNo);
}

/** Rehearsal mark at the selected bar (Alt+R): the next letter, or off again. */
export function rehearsalMark(): void {
  const s = store.get();
  const bar = s.range ? s.range.fromBar : locate(s.score, s.selection)?.measureIdx;
  if (bar === undefined) {
    notify('Select a note or bar for the rehearsal mark.');
    return;
  }
  const result = toggleRehearsal(s.score, bar);
  if (s.range) applyRange(result?.score ?? null, s.range);
  else if (result) apply({ ...result, selection: s.selection });
}

// --- Text leftovers: two-note tremolos ---

/**
 * Two-note tremolo key: the selected note and the next one alternate, written as two notes of
 * double the value with beams between them (enter them at half the value first, as in Sibelius).
 * Again for two and three beams, then the pair goes back to plain notes.
 */
export function twoNoteTremolo(): void {
  const { score, selection } = store.get();
  const target = markTarget(score, selection) ?? selection;
  if (!target) {
    notify('Select the first of two notes for a two-note tremolo.');
    return;
  }
  const res = cycleTremoloPair(score, target);
  if (typeof res === 'string') {
    notify(res);
    return;
  }
  if (res && apply(res)) {
    notify(res.beams ? `Two-note tremolo, ${res.beams} beam${res.beams > 1 ? 's' : ''}.` : 'Two-note tremolo removed.');
  }
}

// --- Guitar and rhythm section: slashes, tablature, chord diagrams ---

/**
 * Slashes key: show the selected passage (or the bar of the selected note) as beat slashes or
 * rhythm slashes, as in rhythm-section charts. Again on bars that already show them: back to notes.
 * The notes stay underneath; slash bars play silent.
 */
export function slashes(kind: SlashKind): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  const r = s.range;
  const partIds = r ? r.partIds : loc ? [s.score.parts[loc.partIdx].id] : [];
  const from = r ? r.fromBar : loc?.measureIdx;
  // A passage that ends right at the start of a bar does not take that bar.
  const to = r ? (r.toTick > 0 || r.toBar === r.fromBar ? r.toBar : r.toBar - 1) : loc?.measureIdx;
  if (!partIds.length || from === undefined || to === undefined) {
    notify('Select a bar or passage to show as slashes.');
    return;
  }
  const score = setSlashes(s.score, partIds, from, to, kind);
  if (!score) return;
  const off = score.parts.find((p) => p.id === partIds[0])?.measures[from]?.slash !== kind;
  if (r ? applyRange(score, r) : apply({ score, selection: s.selection })) {
    notify(off ? 'Back to notes.' : kind === 'beat' ? 'Beat slashes: they play silent.' : 'Rhythm slashes: they play silent.');
  }
}

/** Score setup: tablature, tuning and chord diagrams for a part. */
export function setGuitarOption(partId: string, patch: GuitarOptions): void {
  const score = setGuitarOptions(store.get().score, partId, patch);
  if (score) apply({ score, selection: store.get().selection });
}

// --- Lines and ornaments ---------------------------------------------------------------------------

/**
 * Octave line keys (8va, 8vb, 15ma, 15mb): from the selected note or rest to the next one; on a
 * passage, over the passage. Under a line of the same kind the line goes; of another kind it changes.
 */
export function octaveLine(kind: OctaveLine): void {
  const s = store.get();
  if (s.range) {
    if (!applyRange(lines.octaveOverRange(s.score, s.range, kind), s.range)) notify('There is nothing in the selection to put an octave line over.');
    return;
  }
  if (!s.selection || !locate(s.score, s.selection)) {
    notify('Select a note for the octave line to start at.');
    return;
  }
  if (!apply(lines.toggleOctaveLine(s.score, s.selection, kind))) notify('Octave lines are for pitched staves, not drum staves.');
}

/** Trill line key: tr with a wavy line over the note (over a passage when one is selected); again to remove it. */
export function trillLine(): void {
  const s = store.get();
  if (s.range) {
    if (!applyRange(lines.trillOverRange(s.score, s.range), s.range)) notify('A trill line needs a note in the selection.');
    return;
  }
  markSelected('a trill line', lines.toggleTrillLine);
}

/** Trill accidental key: sharp, flat, natural, then none over the tr. */
export function trillAccidental(): void {
  markSelected('a trill', lines.cycleTrillAlter);
}

/** Ornament, breath and jazz keys: on the note (every note of a passage); again to take it off. */
export function ornament(mark: Articulation): void {
  if (store.get().range) return editRange((score, r) => rangeEach(score, r, (events) => lines.ornamentAll(events, mark)));
  markSelected('an ornament', (score, sel) => lines.toggleOrnament(score, sel, mark));
}

/** Breath key: a breath mark after the note, then a caesura, then none. */
export function breathMark(): void {
  if (store.get().range) return editRange((score, r) => rangeEach(score, r, (events) => lines.ornamentAll(events, 'breath')));
  markSelected('a breath mark', lines.cycleBreath);
}

/** Jazz key: fall, doit, scoop, plop, then none. */
export function jazzMark(): void {
  markSelected('a jazz mark', lines.cycleJazz);
}

/** Arpeggio key: a plain arpeggio line, then with an arrow up, then down, then none. On a passage, every chord in it (across both piano staves). */
export function arpeggio(): void {
  if (store.get().range) {
    return editRange((score, r) =>
      rangeEach(score, r, (events) => {
        const chords = events.filter((e) => e.pitches.length > 1);
        if (!chords.length) return false;
        lines.arpeggioAll(chords);
      }),
    );
  }
  markSelected('an arpeggio', lines.cycleArpeggio);
}

/** Setup: draw pedal marks as bracket lines instead of Ped. and *. */
export function setPedalLines(on: boolean): void {
  const { score, selection } = store.get();
  if (!!score.pedalLines === on) return;
  const next = { ...score };
  if (on) next.pedalLines = true;
  else delete next.pedalLines;
  apply({ score: next, selection });
}

// --- Guitar techniques: bends, slides, hammer-ons, palm mutes and the rest (see model/guitarTech.ts) ---

const GUITAR_NAMES: Record<GuitarKey, string> = {
  bend: 'a bend',
  release: 'a bend release',
  slide: 'a slide',
  slideInOut: 'a slide in or out',
  hopo: 'a hammer-on or pull-off',
  tap: 'tapping',
  vibrato: 'vibrato',
  harmonic: 'a harmonic',
  pm: 'palm mute',
  ring: 'let ring',
  dead: 'a dead note',
  ghost: 'a ghost note',
  position: 'another fingering',
};

/**
 * A guitar technique key: steps the selected note (or every note of a passage) through the
 * technique's states. Slides and hammer-ons reach the next note in the voice.
 */
export function guitarTech(key: GuitarKey): void {
  if (store.get().range) {
    return editRange((score, r) => {
      const parts = score.parts.filter((p) => r.partIds.includes(p.id));
      return rangeEach(score, r, (events) => {
        if (key === 'position') {
          const part = parts[0];
          if (!part || !isFretted(part.instrument)) return false;
          for (const e of events) if (e.pitches.length) stepPosition(e, capoTuning(tuningOf(part), capoOnStaff(store.get(), part.id)));
        } else techOnAll(events, key);
      });
    });
  }
  const { score, selection } = store.get();
  const target = markTarget(score, selection);
  if (!target) {
    notify(`Select a note to put ${GUITAR_NAMES[key]} on.`);
    return;
  }
  if ((key === 'slide' || key === 'hopo') && !hasTech(locate(score, target)?.event, key)) {
    const next = nextAfter(score, target);
    if (!next?.pitches.length && next?.id !== selection?.eventId) {
      notify(`${key === 'slide' ? 'A slide' : 'A hammer-on or pull-off'} goes to the next note in the voice. Write a note there first.`);
    }
  }
  const result = toggleTech(score, target, key, capoOnStaff(store.get(), target.partId));
  if (!result) {
    if (key === 'position') notify('This note or chord has no other place on the neck.');
    return;
  }
  if (target !== selection) result.selection = selection;
  apply(result);
}
