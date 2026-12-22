/**
 * Capo and number charts in MusicXML. The chords themselves always go out as they sound (`harmony`);
 * MusicXML's own numerals are left out, as many programs would then lose the chord. A guitar's capo is
 * `staff-details/capo`, from which its frets count. How each view shows its chords has no place in
 * MusicXML, so it travels in a `miscellaneous-field` that other programs skip.
 */
import { capoParts, tidyChordView, type ChordView } from '../model/chordView';
import { isFretted } from '../model/guitar';
import { SCORE_LAYOUT, setLayoutChords } from '../model/layouts';
import { instrumentBlocks } from '../model/score';
import { realParts } from '../model/staves';
import type { Part, Score } from '../model/types';

const FIELD = 'cadenza-chords';

/** The capo written for each guitar: the one in its own part, else the full score's where that is for this staff. */
export function capoOf(score: Score, part: Part): number {
  if (!isFretted(part.instrument)) return 0;
  const own = tidyChordView(score.layouts?.[part.id]?.chords)?.capo;
  if (own) return own;
  const whole = tidyChordView(score.layouts?.[SCORE_LAYOUT]?.chords)?.capo ?? 0;
  return whole && capoParts(score, realParts(score.parts).map((p) => p.id), false).some((p) => p.id === part.id) ? whole : 0;
}

/** How the score and each part show their chords ("score", or a part's number), when any does so in its own way. */
export function chordViewsXml(score: Score): string {
  const views: Record<string, ChordView> = {};
  const add = (key: string, id: string) => {
    const view = tidyChordView(score.layouts?.[id]?.chords);
    if (view) views[key] = view;
  };
  add('score', SCORE_LAYOUT);
  instrumentBlocks(realParts(score.parts)).forEach((block, i) => add(String(i + 1), block[0].id));
  if (!Object.keys(views).length) return '';
  return `    <miscellaneous><miscellaneous-field name="${FIELD}">${JSON.stringify(views)}</miscellaneous-field></miscellaneous>\n`;
}

/** The capo a <part> asks for, or 0. */
export function readCapo(partEl: Element): number {
  for (const details of Array.from(partEl.getElementsByTagName('staff-details'))) {
    const capo = tidyChordView({ capo: details.getElementsByTagName('capo')[0]?.textContent })?.capo;
    if (capo) return capo;
  }
  return 0;
}

/**
 * Put the chord settings of a file into the layouts of the score read from it. `capos` holds each
 * part's capo by id. A file from another program shows the sounding chords with the shapes beside
 * them, so no chord looks changed; its full score takes the capo when all its guitars share one.
 */
export function readChordViews(root: Element, read: Score, capos: Map<string, number>): Score {
  let score = read;
  const set = (key: string, view: ChordView | null) => {
    if (view) score = setLayoutChords(score, key, view) ?? score;
  };
  const blocks = instrumentBlocks(realParts(score.parts));
  const field = Array.from(root.getElementsByTagName('miscellaneous-field')).find((el) => el.getAttribute('name') === FIELD);
  if (field) {
    try {
      const views = JSON.parse(field.textContent ?? '') as Record<string, ChordView>;
      set(SCORE_LAYOUT, tidyChordView(views.score));
      blocks.forEach((block, i) => set(block[0].id, tidyChordView(views[String(i + 1)])));
      return score;
    } catch {
      // Not readable: the capos are still in the parts.
    }
  }
  const frets = new Set<number>();
  for (const block of blocks) {
    if (!isFretted(block[0].instrument)) continue;
    const capo = capos.get(block[0].id) ?? 0;
    frets.add(capo);
    set(block[0].id, tidyChordView({ capo, both: true }));
  }
  if (frets.size === 1) set(SCORE_LAYOUT, tidyChordView({ capo: [...frets][0], both: true }));
  return score;
}
