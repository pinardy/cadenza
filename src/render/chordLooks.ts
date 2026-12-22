/**
 * Capo and number charts, for the engraver: the bars of a view with each chord symbol's look worked
 * out (chordView.ts), and the "Capo 3" text at the start. The engraver asks `lookOf` for each event.
 */
import { capoParts, chordLook, lookText, tidyChordView, type ChordLook, type ChordView } from '../model/chordView';
import { chordDisplay } from '../model/chords';
import { isFretted } from '../model/guitar';
import { allEvents, setVoiceEvents, voicesOf } from '../model/voices';
import { displayShift, writtenKey } from '../model/written';
import type { FreeText, Measure, NoteEvent, Part, Score } from '../model/types';

/** The id of the "Capo 3" text: drawn as staff text, but not one that can be selected or edited. */
export const CAPO_TEXT = 'capo-text';
export const isCapoText = (id: string) => id.startsWith(CAPO_TEXT);

/** The looks of the events made below. A copy of an event holds one look for good, so drawings of other views don't meet it. */
const looks = new WeakMap<NoteEvent, ChordLook>();

/** How an event's chord symbol is drawn: as its view shows it, else as typed. */
export function lookOf(ev: NoteEvent): ChordLook {
  const text = ev.chordSymbol ?? '';
  return looks.get(ev) ?? { pieces: [chordDisplay(text) ?? text], shape: text };
}

/** The text to keep room for beside the note: the chord as typed, unless the view shows it another way. */
export function chordRoomText(ev: NoteEvent): string {
  const look = looks.get(ev);
  return look ? lookText(look) : (ev.chordSymbol ?? '');
}

export interface ChordLooks {
  /** The score to draw. */
  score: Score;
  /** The capo on a staff (0 for none), for its tablature. */
  capoOf(part: Pick<Part, 'id'>): number;
  /** What a bar's drawing depends on besides its own content: for the engraver's keys. */
  tag(m: number): string;
}

/** Bars with their looks, by the bar they were made from: one that did not change is not made again. */
const made = new WeakMap<Measure, { tag: string; bar: Measure }[]>();

function lookedBar(measure: Measure, view: ChordView, fifths: number, capo: number): Measure {
  if (!allEvents(measure).some((e) => e.chordSymbol)) return measure;
  const tag = JSON.stringify([view, fifths, capo]);
  const known = made.get(measure)?.find((k) => k.tag === tag);
  if (known) return known.bar;
  const bar: Measure = { ...measure };
  for (const { voice, events } of voicesOf(measure)) {
    setVoiceEvents(
      bar,
      voice,
      events.map((ev) => {
        if (!ev.chordSymbol) return ev;
        const copy = { ...ev };
        looks.set(copy, chordLook(ev.chordSymbol, view, fifths, capo));
        return copy;
      }),
    );
  }
  made.set(measure, [...(made.get(measure) ?? []).slice(-3), { tag, bar }]);
  return bar;
}

/** `score` as shown (written pitch), with the chords of the staves in `visible` shown the way `chords` says. */
export function chordLooks(score: Score, visible: string[], concert: boolean, chords: ChordView | undefined): ChordLooks {
  const view = tidyChordView(chords);
  if (!view) return { score, capoOf: () => 0, tag: () => '' };
  const capo = view.capo ?? 0;
  const held = capo ? capoParts(score, visible, concert) : [];
  const ids = new Set(held.map((p) => p.id));
  let key = 0;
  const keys = score.bars.map((b) => (key = b.key ?? key));
  const parts = score.parts.map((part) => {
    const own = ids.has(part.id) ? capo : 0;
    if (!visible.includes(part.id) || part.ossiaOf || (!own && !view.as)) return part;
    const shift = displayShift(part.instrument, concert);
    return { ...part, measures: part.measures.map((m, i) => lookedBar(m, view, writtenKey(keys[i] ?? 0, shift).key, own)) };
  });
  // "Capo 3" over each guitar's first bar, or over the top staff of a lead sheet.
  const guitars = held.filter((p) => isFretted(p.instrument));
  const texts = (guitars.length ? guitars : held.slice(0, 1)).map(
    (p): FreeText => ({ id: `${CAPO_TEXT}-${p.id}`, text: `Capo ${capo}`, tick: 0, partId: p.id, place: 'above', style: 'plain' }),
  );
  const bars = texts.length ? score.bars.map((b, m) => (m ? b : { ...b, texts: [...texts, ...(b.texts ?? [])] })) : score.bars;
  const base = `${JSON.stringify(view)}|${[...ids].join()}`;
  return { score: { ...score, bars, parts }, capoOf: (p) => (ids.has(p.id) ? capo : 0), tag: (m) => `${base}|${keys[m] ?? 0}` };
}
