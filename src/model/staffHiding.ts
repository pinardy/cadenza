/**
 * Layout quality: hide empty staves. In the full score a staff whose bars on a system are all rests
 * (every voice) is left out of that system, as in Sibelius. Kept pure so the choice can be tested.
 */
import { isEmptyBar } from './pages';
import type { ViewLayout } from './layouts';
import type { NoteEvent, Part } from './types';
import { allEvents } from './voices';

/** A plain rest, or (where cues are not shown) a cue note: nothing the reader of this staff needs. */
const CUE_KEYS = new Set(['id', 'base', 'dots', 'pitches', 'measureRest', 'tuplet', 'innerTuplets', 'cue', 'cueLabel', 'tie', 'slurStart', 'slurEnd', 'artics']);
function silentCue(ev: NoteEvent): boolean {
  return !!ev.cue && Object.keys(ev).every((k) => CUE_KEYS.has(k) || (ev as unknown as Record<string, unknown>)[k] === undefined);
}

/** Bar m of a staff holds only rests (and, when `cuesHidden`, cue notes). */
export function emptyStaffBar(part: Part, m: number, cuesHidden = false): boolean {
  if (isEmptyBar([part], m)) return true;
  const bar = part.measures[m];
  if (!cuesHidden || !bar) return false;
  return allEvents(bar).every((ev) => silentCue(ev) || isEmptyBar([{ ...part, measures: [{ events: [ev] }] } as Part], 0));
}

export interface SystemSpan {
  first: number;
  last: number;
}

/**
 * Which staves each system shows: one list of flags per system, in the order of `parts`.
 *
 * - Off (no `hideEmpty`), every staff is shown everywhere.
 * - The first system (and the first of each movement) shows every staff, unless `hideEmptyFirst`.
 * - Ossia staves are not in `parts`: they come and go with their staff (`keep` can hold a staff for its ossia).
 * - A staff is hidden where every bar of the system is empty (plain rests in every voice; a rest with a
 *   dynamic or text keeps it), unless the layout shows it by hand on a bar of that system, or `keep`
 *   says it holds something else (staff text).
 * - Staves of one instrument (a piano's grand staff) are shown or hidden together, so its brace stays whole.
 * - A system never loses every staff: then the first instrument stays.
 */
export function shownStaves(
  parts: Part[],
  systems: SystemSpan[],
  layout: Pick<ViewLayout, 'hideEmpty' | 'hideEmptyFirst' | 'shownStaves'> | undefined,
  keep: (part: Part, sys: SystemSpan) => boolean = () => false,
  /** Systems treated as the first: by default only system 0 (a score with movements adds each movement's first). */
  isFirst: (s: number) => boolean = (s) => s === 0,
  /** Cue notes are not shown in this view, so a staff holding only cues counts as empty. */
  cuesHidden = false,
): boolean[][] {
  return systems.map((sys, s) => {
    if (!layout?.hideEmpty || (isFirst(s) && !layout.hideEmptyFirst)) return parts.map(() => true);
    const byHand = (p: Part) => {
      for (let m = sys.first; m <= sys.last; m++) if (layout.shownStaves?.[m]?.includes(p.id)) return true;
      return false;
    };
    const empty = (p: Part) => {
      for (let m = sys.first; m <= sys.last; m++) if (!emptyStaffBar(p, m, cuesHidden)) return false;
      return true;
    };
    const flags = parts.map((p) => byHand(p) || keep(p, sys) || !empty(p));
    // Staves of one instrument go together.
    parts.forEach((p, i) => {
      if (!p.group || flags[i]) return;
      if (parts.some((q, j) => q.group === p.group && flags[j])) flags[i] = true;
    });
    if (!flags.some(Boolean) && parts.length) {
      const first = parts[0];
      parts.forEach((p, i) => (flags[i] = p === first || (!!first.group && p.group === first.group)));
    }
    return flags;
  });
}

/** Short instrument names, printed on later systems when empty staves are hidden (so each staff can be told apart). */
const SHORT: Record<string, [long: string, short: string]> = {
  violin: ['Violin', 'Vln.'],
  viola: ['Viola', 'Vla.'],
  cello: ['Cello', 'Vc.'],
  'double-bass': ['Double bass', 'Db.'],
  piccolo: ['Piccolo', 'Picc.'],
  flute: ['Flute', 'Fl.'],
  oboe: ['Oboe', 'Ob.'],
  'cor-anglais': ['Cor anglais', 'C. a.'],
  clarinet: ['Clarinet in B♭', 'Cl.'],
  'clarinet-a': ['Clarinet in A', 'Cl.'],
  'bass-clarinet': ['Bass clarinet', 'B. Cl.'],
  bassoon: ['Bassoon', 'Bsn.'],
  'alto-sax': ['Alto saxophone', 'A. Sax.'],
  'tenor-sax': ['Tenor saxophone', 'T. Sax.'],
  'baritone-sax': ['Baritone sax', 'Bar. Sax.'],
  horn: ['Horn in F', 'Hn.'],
  'trumpet-bb': ['Trumpet in B♭', 'Tpt.'],
  trumpet: ['Trumpet (in C)', 'Tpt.'],
  trombone: ['Trombone', 'Tbn.'],
  piano: ['Piano', 'Pno.'],
  guitar: ['Guitar', 'Gtr.'],
  glockenspiel: ['Glockenspiel', 'Glock.'],
  soprano: ['Soprano', 'S.'],
  'alto-voice': ['Alto', 'A.'],
  'tenor-voice': ['Tenor', 'T.'],
  'bass-voice': ['Bass', 'B.'],
};

/** "Vln. 1" for a part named "Violin 1"; a name of the player's own is cut to its first letters. */
export function shortName(part: Pick<Part, 'name' | 'instrument'>): string {
  const known = SHORT[part.instrument ?? ''];
  const name = part.name.trim();
  if (known && name.toLowerCase().startsWith(known[0].toLowerCase())) return `${known[1]}${name.slice(known[0].length)}`.trim();
  if (known && known[0].toLowerCase().startsWith(name.toLowerCase())) return known[1];
  const word = name.split(/\s+/)[0] ?? '';
  return word.length <= 4 ? word : `${word.slice(0, 3)}.`;
}
