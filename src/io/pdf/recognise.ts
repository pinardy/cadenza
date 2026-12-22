/**
 * Turn what is drawn on the pages of a PDF exported from notation software back into music, as
 * MusicXML (which src/io/musicxmlImport.ts then reads like any other file).
 *
 * The page is read as an engraver would have laid it out: five-line staves, grouped into systems by
 * the barline at their left; barlines split bars; clef, key and time signature come first; then
 * noteheads (with their stems, beams, flags, dots and accidentals) and rests, left to right.
 * Pure: no pdf.js and no DOM here (see extract.ts for reading the PDF).
 */
import type { PdfGlyph, PdfLine, PdfPage, PdfShape } from './types';
import { isMusicFont, musicFontText, symbolOf, type Artic, type HeadType, type MetUnit, type Sym } from './symbols';
import { TICKS_PER_QUARTER } from '../../model/durations';
import { instrumentFromName } from '../../model/instruments';
import type { TitleDetail } from '../../model/titlePage';

// --- Staves --------------------------------------------------------------------------------------

interface Staff {
  page: number;
  /** y of each of the five lines, top first. */
  lines: number[];
  /** Distance between lines (one "space"). */
  sp: number;
  x0: number;
  x1: number;
}

const top = (s: Staff) => s.lines[0];
const bottom = (s: Staff) => s.lines[4];

function horizontal(l: PdfLine): boolean {
  return Math.abs(l.y2 - l.y1) < 0.3 && Math.abs(l.x2 - l.x1) > 3;
}
function vertical(l: PdfLine): boolean {
  return Math.abs(l.x2 - l.x1) < 0.4 && Math.abs(l.y2 - l.y1) > 2;
}

/** Five equally spaced horizontal lines that run the same way make a staff. */
function findStaves(page: PdfPage, pageNo: number): Staff[] {
  // Merge horizontal segments on the same y into runs (some apps draw staff lines bar by bar).
  const hs = page.lines.filter(horizontal).map((l) => ({ y: (l.y1 + l.y2) / 2, x0: Math.min(l.x1, l.x2), x1: Math.max(l.x1, l.x2) }));
  hs.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const runs: { y: number; x0: number; x1: number }[] = [];
  for (const h of hs) {
    const r = runs.find((q) => Math.abs(q.y - h.y) < 0.35 && h.x0 <= q.x1 + 3 && h.x1 >= q.x0 - 3);
    if (r) {
      r.x0 = Math.min(r.x0, h.x0);
      r.x1 = Math.max(r.x1, h.x1);
    } else runs.push({ ...h });
  }
  // Long runs only (ledger lines are short).
  const long = runs.filter((r) => r.x1 - r.x0 > 40).sort((a, b) => a.y - b.y);
  const staves: Staff[] = [];
  const used = new Set<number>();
  for (let i = 0; i < long.length; i++) {
    if (used.has(i)) continue;
    const first = long[i];
    // The next four lines with overlapping extent and equal spacing.
    const chain = [i];
    for (let j = i + 1; j < long.length && chain.length < 5; j++) {
      const r = long[j];
      if (used.has(j) || Math.abs(r.x0 - first.x0) > 8 || Math.abs(r.x1 - first.x1) > 8) continue;
      const prev = long[chain[chain.length - 1]];
      const gap = r.y - prev.y;
      if (chain.length === 1) {
        if (gap > 2 && gap < 20) chain.push(j);
        continue;
      }
      const sp = long[chain[1]].y - first.y;
      if (Math.abs(gap - sp) < sp * 0.15) chain.push(j);
      else if (gap > sp * 1.2) break;
    }
    if (chain.length !== 5) continue;
    for (const c of chain) used.add(c);
    const ls = chain.map((c) => long[c]);
    staves.push({ page: pageNo, lines: ls.map((l) => l.y), sp: (ls[4].y - ls[0].y) / 4, x0: Math.min(...ls.map((l) => l.x0)), x1: Math.max(...ls.map((l) => l.x1)) });
  }
  return staves.sort((a, b) => top(a) - top(b));
}

/** Staves joined by a line at their left edge (the system's barline or bracket) form a system. */
function findSystems(staves: Staff[], page: PdfPage, braces: PdfGlyph[]): Staff[][] {
  const systems: Staff[][] = [];
  const vs = page.lines.filter(vertical);
  for (const s of staves) {
    const last = systems[systems.length - 1];
    const prev = last?.[last.length - 1];
    const joined =
      prev &&
      Math.abs(prev.x0 - s.x0) < 3 &&
      (vs.some((l) => Math.abs(Math.min(l.x1, l.x2) - s.x0) < 3 * s.sp && Math.min(l.y1, l.y2) <= bottom(prev) + 1 && Math.max(l.y1, l.y2) >= top(s) - 1) ||
        braces.some((b) => b.x < s.x0 && b.y >= top(s) - 1 && b.y - b.size <= bottom(prev) + s.sp * 2));
    if (joined) last.push(s);
    else systems.push([s]);
  }
  return systems;
}

// --- Items on a staff -----------------------------------------------------------------------------

interface Head {
  x: number;
  y: number;
  w: number;
  type: HeadType;
  /** Staff position: 0 is the bottom line, 1 the space above it, ... */
  pos: number;
  small: boolean;
  staff: Staff;
}

interface Stem {
  x: number;
  y0: number;
  y1: number;
  heads: Head[];
  up: boolean;
  beams: number;
}

interface Chord {
  x: number;
  heads: Head[];
  type: HeadType;
  stem: Stem | null;
  beams: number;
  dots: number;
  /** Accidentals written before heads, by head. */
  acc: Map<Head, number>;
  tieStart: Set<Head>;
  artics: Artic[];
  dynamic?: string;
  lyric?: string[];
  chordSymbol?: string;
  tuplet?: { actual: number; normal: number; start: boolean; stop: boolean };
  up: boolean;
  slurStart?: boolean;
  slurStop?: boolean;
  /** Grace notes leading into this chord, in order (small chords of their own). */
  graces?: Chord[];
  /** A grace chord: whether its stem is slashed (acciaccatura). */
  grace?: { slash: boolean };
  /** A hairpin starts at this chord, or one ends at it. */
  wedge?: 'crescendo' | 'diminuendo';
  wedgeStop?: boolean;
  /** Words (tempo, expression) at this chord. */
  dirs?: Dir[];
}

interface RestItem {
  x: number;
  y: number;
  base: Sym & { k: 'rest' };
  dots: number;
  tuplet?: { actual: number; normal: number; start: boolean; stop: boolean };
  staff: Staff;
  dirs?: Dir[];
}

/** Words over or under a staff: tempo text (bold, or with a metronome mark), expression text (italic), or plain words. */
interface Dir {
  x: number;
  text: string;
  style: TextStyle;
  /** A metronome mark (♩ = 120): the beat's note value, dotted or not, and how many a minute. */
  metronome?: { unit: MetUnit; dot: boolean; perMinute: number };
  /** Under the staff. */
  below: boolean;
}

type Item = ({ kind: 'chord' } & Chord) | ({ kind: 'rest' } & RestItem);

/** How long an item is, in ticks. */
const BASE_TICKS: Record<string, number> = { lg: 16, dw: 8, w: 4, h: 2, q: 1, '8': 0.5, '16': 0.25, '32': 0.125, '64': 0.0625 };
function baseOfChord(c: Chord): string {
  if (c.type === 'dw' || c.type === 'w' || c.type === 'h') return c.type;
  return ['q', '8', '16', '32', '64'][Math.min(4, c.beams)];
}
function ticksOf(item: Item): number {
  const base = item.kind === 'chord' ? baseOfChord(item) : item.base.base;
  let t = BASE_TICKS[base] * TICKS_PER_QUARTER;
  if (item.dots === 1) t *= 1.5;
  else if (item.dots === 2) t *= 1.75;
  else if (item.dots >= 3) t *= 1.875;
  if (item.tuplet) t = (t * item.tuplet.normal) / item.tuplet.actual;
  return Math.round(t);
}

const TYPE_NAME: Record<string, string> = { lg: 'long', dw: 'breve', w: 'whole', h: 'half', q: 'quarter', '8': 'eighth', '16': '16th', '32': '32nd', '64': '64th' };

/** The notes under a tuplet number: how many it stands for (3 in the time of 2, ...). */
const TUPLET_NORMAL: Record<number, number> = { 2: 3, 3: 2, 4: 3, 5: 4, 6: 4, 7: 4, 9: 8 };

// --- Pitch -----------------------------------------------------------------------------------

const STEPS = ['C', 'D', 'E', 'F', 'G', 'A', 'B'];
/** Diatonic number (C0 = 0) of the bottom line, for each clef as MusicXML gives it. */
function bottomLine(sign: string, line: number, octave: number): number {
  // The clef's reference pitch sits on `line` (1 = bottom line).
  const ref = sign === 'G' ? 4 + 7 * 4 : sign === 'F' ? 3 + 7 * 3 : sign === 'C' ? 0 + 7 * 4 : 6 + 7 * 4;
  return ref - (line - 1) * 2 + octave * 7;
}
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // B E A D G C F
function keyAlter(fifths: number, step: number): number {
  if (fifths > 0) return SHARP_ORDER.slice(0, fifths).includes(step) ? 1 : 0;
  if (fifths < 0) return FLAT_ORDER.slice(0, -fifths).includes(step) ? -1 : 0;
  return 0;
}

// --- The reader -----------------------------------------------------------------------------------

interface Clef {
  sign: 'G' | 'F' | 'C' | 'percussion';
  line: number;
  octave: number;
}
interface Measure {
  /** Per staff of the system, the items in time order and the clef at the start. */
  staves: Bar[];
  key: number | null;
  time: { beats: number; beatType: number; symbol?: 'common' | 'cut' } | null;
  barline?: 'light-heavy' | 'light-light';
  /** Repeat barlines: a start repeat at the bar's left (or right after its right barline), an end repeat at its right. */
  repeatStart?: boolean;
  repeatAfter?: boolean;
  repeatEnd?: boolean;
  /** A 1st (2nd, ...) ending bracket over the bar: its numbers ('' for one carried on from the system before). */
  ending?: { numbers: string; first: boolean; last: boolean; closed: boolean };
  /** Segno and coda signs at the bar's start; D.C., D.S., Fine and To Coda at its end. */
  signs: ('segno' | 'coda')[];
  jumps: string[];
  /** A rehearsal mark (a boxed or circled letter or number) over the bar. */
  rehearsal?: string;
  /** A multi-bar rest: this bar stands for so many empty bars. */
  multi?: number;
}

/** One staff's part of a bar: its items in time order, the clef at its start, and words with no item to go on. */
interface Bar {
  items: Item[];
  clef: Clef | null;
  voices2: boolean;
  dirs: Dir[];
}

const emptyBar = (): Bar => ({ items: [], clef: null, voices2: false, dirs: [] });

/** What was seen but not read, counted over the whole score for the warnings. */
interface Unread {
  cues: number;
  graces: number;
  hairpins: number;
  endings: number;
}

interface System {
  staves: Staff[];
  page: number;
  measures: Measure[];
}

export interface Recognised {
  musicXml: string;
  warnings: string[];
  /** Pages, staves and notes found (zero staves: not a PDF of notation software, perhaps a scan). */
  found: { pages: number; staves: number; notes: number; musicGlyphs: number };
}

interface Placed<T> {
  g: PdfGlyph;
  s: T;
}

export function recognise(pages: PdfPage[]): Recognised {
  const warnings: string[] = [];
  const systems: System[] = [];
  let musicGlyphs = 0;
  let noteCount = 0;
  const texts: { page: number; words: Word[] }[] = [];
  let title: TitlePage | null = null;
  const unread: Unread = { cues: 0, graces: 0, hairpins: 0, endings: 0 };

  pages.forEach((page, pageNo) => {
    const syms: Placed<Sym>[] = [];
    const textGlyphs: PdfGlyph[] = [];
    for (const g of page.glyphs) {
      const s = symbolOf(g);
      if (s) syms.push({ g, s });
      else if (!isMusicFont(g)) {
        if (g.unicode && g.unicode.trim()) textGlyphs.push(g);
      } else {
        // Digits set in the music font (LilyPond's volta numbers).
        const text = musicFontText(g);
        if (text) textGlyphs.push({ ...g, unicode: text });
      }
    }
    musicGlyphs += syms.length;
    const words = groupWords(textGlyphs);
    texts.push({ page: pageNo, words });
    const staves = findStaves(page, pageNo);
    if (!staves.length) return;
    const braces = syms.filter((p) => p.s.k === 'brace').map((p) => p.g);
    const pageSystems = findSystems(staves, page, braces);
    // The title page's lines are not read again as text of the music.
    if (pageNo === 0) title = titleOf(words, pageSystems[0][0], pageSystems.at(-1)!.at(-1)!);
    const inMusic = title ? words.filter((w) => !title?.used.some((u) => Math.abs(u.y - w.y) < 1 && w.x >= u.x - 0.5 && w.x1 <= u.x1 + 0.5)) : words;
    pageSystems.forEach((sys, k) => {
      // What lies between two systems goes to the nearer one.
      const above = pageSystems[k - 1];
      const below = pageSystems[k + 1];
      const reach = {
        top: above ? (bottom(above[above.length - 1]) + top(sys[0])) / 2 : -Infinity,
        bottom: below ? (bottom(sys[sys.length - 1]) + top(below[0])) / 2 : Infinity,
      };
      const measures = readSystem(sys, syms, page, pageNo === 0 ? inMusic : words, unread, reach);
      for (const m of measures) for (const st of m.staves) for (const it of st.items) if (it.kind === 'chord') noteCount += it.heads.length;
      systems.push({ staves: sys, page: pageNo, measures });
    });
  });

  if (unread.cues) warnings.push(`${unread.cues} small notes (cue notes) were left out.`);
  if (unread.graces) warnings.push(`${unread.graces} grace notes with no note after them were left out.`);
  if (unread.hairpins) warnings.push(`${unread.hairpins} hairpins (crescendo or diminuendo wedges) could not be matched to notes and were left out.`);
  if (unread.endings) warnings.push(`${unread.endings} 1st or 2nd ending brackets without a readable number were left out.`);
  const staveCount = systems.reduce((n, s) => n + s.staves.length, 0);
  const found = { pages: pages.length, staves: staveCount, notes: noteCount, musicGlyphs };
  if (!systems.length) return { musicXml: '', warnings, found };

  // Parts: the system with the most staves has them all (others may leave out empty ones); a brace
  // joins two into one part (piano).
  const shape = Math.max(...systems.map((s) => s.staves.length));
  const first = systems.find((s) => s.staves.length === shape) as System;
  const firstPage = pages[first.page];
  const braceGlyphs = firstPage.glyphs.filter((g) => symbolOf(g)?.k === 'brace');
  const groups: number[][] = [];
  for (let i = 0; i < shape; i++) {
    const s = first.staves[i];
    const next = first.staves[i + 1];
    // A brace at the left of two staves (a glyph, or a filled curve) makes them one instrument.
    const spanY = (y0: number, y1: number) => next && y1 >= top(s) - s.sp && y0 <= bottom(next) + s.sp && y1 - y0 > s.sp * 2;
    const braced = !!next && braceGlyphs.some((b) => b.x < s.x0 && b.x > s.x0 - 8 * s.sp && b.y > top(s) && b.y < bottom(next) + s.sp * 4);
    const vector = !!next && firstPage.shapes.some((sh) => sh.curved && sh.filled && sh.x + sh.w <= s.x0 + 2 && sh.x + sh.w > s.x0 - 5 * s.sp && sh.w < 3 * s.sp && spanY(sh.y, sh.y + sh.h) && sh.y <= top(s) + s.sp * 2 && sh.y + sh.h >= bottom(next) - s.sp * 2);
    if (braced || vector) {
      groups.push([i, i + 1]);
      i++;
    } else groups.push([i]);
  }
  const names = partNames(first.staves, groups, texts[first.page].words);
  // A cover page: its largest words are the title.
  title ??= titleOf(texts[0]?.words ?? [], systems[0].staves[0], null);
  const usable = fillStaves(systems, first, texts, warnings);

  pairHairpins(usable);
  return { musicXml: toXml(usable, groups, names, title, warnings), warnings, found };
}

// --- Text ------------------------------------------------------------------------------------------

interface Word {
  text: string;
  x: number;
  x1: number;
  y: number;
  size: number;
  /** The font's style, from its name (FreeSerifBold, C059-Italic). */
  style: TextStyle;
}

type TextStyle = 'bold' | 'italic' | 'plain';

function styleOf(font: string): TextStyle {
  return /bold|black|heavy|semibold|demi/i.test(font) ? 'bold' : /italic|oblique/i.test(font) ? 'italic' : 'plain';
}

/** Text glyphs into words: same baseline, small gaps. */
function groupWords(glyphs: PdfGlyph[]): Word[] {
  const sorted = [...glyphs].sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: PdfGlyph[][] = [];
  for (const g of sorted) {
    const line = lines.find((l) => Math.abs(l[0].y - g.y) < Math.max(1, g.size * 0.2));
    if (line) line.push(g);
    else lines.push([g]);
  }
  const words: Word[] = [];
  for (const line of lines) {
    line.sort((a, b) => a.x - b.x);
    let cur: Word | null = null;
    for (const g of line) {
      const gap = cur ? g.x - cur.x1 : Infinity;
      if (cur && gap < g.size * 0.12 && g.unicode !== ' ') {
        cur.text += g.unicode;
        cur.x1 = g.x + g.width;
      } else if (g.unicode !== ' ') {
        if (cur) words.push(cur);
        cur = { text: g.unicode, x: g.x, x1: g.x + g.width, y: g.y, size: g.size, style: styleOf(g.font) };
      } else if (cur) {
        words.push(cur);
        cur = null;
      }
    }
    if (cur) words.push(cur);
  }
  return words;
}

/** Words on one baseline joined into phrases (a title, an instrument name). */
function phrases(words: Word[]): Word[] {
  // By baseline (a hair's difference is the same line), then left to right.
  const lines: Word[][] = [];
  for (const w of [...words].sort((a, b) => a.y - b.y)) {
    const line = lines[lines.length - 1];
    if (line && Math.abs(line[0].y - w.y) < 1) line.push(w);
    else lines.push([w]);
  }
  const out: Word[] = [];
  for (const w of lines.flatMap((l) => l.sort((a, b) => a.x - b.x))) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - w.y) < 1 && Math.abs(last.size - w.size) < 0.5 && w.x - last.x1 < w.size * 0.8) {
      last.text += ' ' + w.text;
      last.x1 = w.x1;
    } else out.push({ ...w });
  }
  return out;
}

/** What is printed around the title on page 1 (src/model/titlePage.ts says what goes where). */
type TitlePage = { title: string; composer: string; used: Word[] } & Partial<Record<TitleDetail, string>>;

/** `lastStaff`: the page's last, or null to look for no more than a title and a composer. */
function titleOf(words: Word[], firstStaff: Staff, lastStaff: Staff | null): TitlePage {
  const sp = firstStaff.sp;
  const above = phrases(words.filter((w) => w.y < top(firstStaff) - sp * 2));
  const middle = (w: Word) => (w.x + w.x1) / 2;
  // The copyright line: centred under the music, and only when it says that is what it is.
  const foot = lastStaff ? phrases(words.filter((w) => w.y > bottom(lastStaff) + sp * 4)).filter((w) => Math.abs(middle(w) - (lastStaff.x0 + lastStaff.x1) / 2) < sp * 8) : [];
  const from = foot.findIndex((w) => /[©℗]|\(c\)|copyright/i.test(w.text));
  const rights = from < 0 ? [] : foot.slice(from);
  const copyright = rights.map((w) => w.text).join('\n');
  if (!above.length) return { title: '', composer: '', copyright, used: rights };
  const biggest = above.reduce((a, b) => (b.size > a.size ? b : a));
  const right = above.filter((w) => w !== biggest && w.x1 > firstStaff.x1 - 4 * sp && w.y > biggest.y);
  const composer = right[0]?.text ?? '';
  if (!lastStaff) return { title: biggest.text, composer, used: [] };
  const rest = above.filter((w) => w !== biggest && !right.includes(w));
  const centred = rest.filter((w) => Math.abs(middle(w) - middle(biggest)) < sp * 3);
  // Under the title, big type, or a line above the composer's, is a subtitle; the rest is a tempo or a direction.
  const subtitle = centred.filter((w) => w.y > biggest.y && (w.size > sp * 2.6 || (!!right[0] && w.y < right[0].y - 1)));
  const dedication = centred.filter((w) => w.y < biggest.y);
  const arranger = right.slice(1).find((w) => right[0].y < w.y && w.y < right[0].y + right[0].size * 2.2);
  // At the left, no lower than the line under the composer: who wrote the words, or in a part the name of its instrument.
  // The first system is often set in, so the margin is where the last one starts.
  const margin = Math.min(firstStaff.x0, lastStaff.x0);
  const lyricist = rest.find((w) => !!right[0] && w.y > biggest.y && w.y < right[0].y + right[0].size * 1.6 && Math.abs(w.x - margin) < sp * 3 && w.style === 'plain' && !instrumentFromName(w.text));
  const text = (list: (Word | undefined)[]) => list.map((w) => w?.text ?? '').join(' ');
  return {
    title: biggest.text,
    composer,
    arranger: text([arranger]),
    subtitle: text(subtitle),
    dedication: text(dedication),
    lyricist: text([lyricist]),
    copyright,
    used: [...subtitle, ...dedication, ...rights, ...(arranger ? [arranger] : []), ...(lyricist ? [lyricist] : [])],
  };
}

function partNames(staves: Staff[], groups: number[][], words: Word[]): string[] {
  const left = phrases(words.filter((w) => w.x1 < staves[0].x0 + 1));
  return groups.map((g) => {
    const y0 = top(staves[g[0]]);
    const y1 = bottom(staves[g[g.length - 1]]);
    const mid = (y0 + y1) / 2;
    const near = left.filter((w) => w.y > y0 - staves[0].sp * 2 && w.y < y1 + staves[0].sp * 2);
    near.sort((a, b) => Math.abs(a.y - mid) - Math.abs(b.y - mid));
    return near[0]?.text ?? '';
  });
}

/** The name at the left of each staff of a system, or ''. */
function staffLabels(staves: Staff[], words: Word[]): string[] {
  const left = phrases(words.filter((w) => w.x1 < staves[0].x0 + 1 && !/^\d+$/.test(w.text)));
  return staves.map((st) => {
    const mid = (top(st) + bottom(st)) / 2;
    const near = left.filter((w) => w.y > top(st) - st.sp * 2 && w.y < bottom(st) + st.sp * 2).sort((a, b) => Math.abs(a.y - mid) - Math.abs(b.y - mid));
    return near[0]?.text ?? '';
  });
}

/** Whether a short name stands for a full one: its letters in order, from the first (Vc. for Violoncello, Vln. II for Violin II). */
function abbreviates(short: string, name: string): boolean {
  const a = short.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const b = name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  if (!a || a[0] !== b[0]) return false;
  let j = 0;
  for (const ch of b) if (ch === a[j]) j++;
  return j === a.length;
}

const sameClef = (a: Clef, b: Clef) => a.sign === b.sign && a.line === b.line && a.octave === b.octave;

/**
 * Systems that leave out empty staves (as MuseScore, Dorico and LilyPond can): each staff drawn is
 * matched to one of the full system's, in order, by the name at its left (later systems show short
 * names) and by its clef; the staves left out get empty bars.
 */
function fillStaves(systems: System[], full: System, texts: { words: Word[] }[], warnings: string[]): System[] {
  const n = full.staves.length;
  const fullNames = staffLabels(full.staves, texts[full.page].words);
  // Each staff's clef so far, to match the next system's clefs against.
  const clefNow: (Clef | null)[] = full.measures[0]?.staves.map((b) => b.clef) ?? [];
  let unsure = 0;
  const out = systems.map((sys) => {
    let map = sys.staves.map((_, i) => i);
    if (sys.staves.length < n) {
      const labels = staffLabels(sys.staves, texts[sys.page].words);
      const clefs = sys.staves.map((_, i) => sys.measures.find((m) => m.staves[i].clef)?.staves[i].clef ?? null);
      const fit = (i: number, j: number) => {
        let v = 0;
        if (labels[i] && fullNames[j]) v += labels[i] === fullNames[j] ? 12 : abbreviates(labels[i], fullNames[j]) ? 10 : -6;
        const a = clefs[i];
        const b = clefNow[j];
        if (a && b) v += sameClef(a, b) ? 3 : -3;
        return v;
      };
      // The best order-keeping match: best[i][j] for the first i staves drawn among the first j.
      const k = sys.staves.length;
      const best = Array.from({ length: k + 1 }, (_, i) => Array.from({ length: n + 1 }, (_, j) => (i === 0 ? 0 : i > j ? -Infinity : 0)));
      for (let i = 1; i <= k; i++) for (let j = i; j <= n; j++) best[i][j] = Math.max(j > i ? best[i][j - 1] : -Infinity, best[i - 1][j - 1] + fit(i - 1, j - 1));
      map = [];
      for (let i = k, j = n; i > 0; j--) {
        if (j > i && best[i][j] === best[i][j - 1]) continue;
        map[i - 1] = j - 1;
        i--;
      }
      if (map.some((j, i) => fit(i, j) < 0)) unsure++;
    }
    const measures = sys.measures.map((m) => ({ ...m, staves: Array.from({ length: n }, (_, j) => (map.includes(j) ? m.staves[map.indexOf(j)] : emptyBar())) }));
    for (const m of measures) m.staves.forEach((b, j) => (clefNow[j] = b.clef ?? clefNow[j]));
    return { ...sys, measures };
  });
  if (unsure) warnings.push(`${unsure} systems leave out empty staves, and the staves they show could not all be matched to parts by name or clef; check which part each belongs to.`);
  return out;
}

// --- One system ------------------------------------------------------------------------------------

/** Which staff of the system an item at y belongs to (the nearest, within reach). */
function staffAt(staves: Staff[], y: number): number {
  let best = -1;
  let dist = Infinity;
  staves.forEach((s, i) => {
    const mid = (top(s) + bottom(s)) / 2;
    const d = Math.abs(y - mid);
    if (d < dist && y > top(s) - s.sp * 8 && y < bottom(s) + s.sp * 8) {
      best = i;
      dist = d;
    }
  });
  return best;
}

/**
 * The staff a dynamic or hairpin belongs to: the one above when it stands between two (they go under
 * their staff), else the nearest.
 */
function markStaff(staves: Staff[], y: number): number {
  const i = staves.findIndex((s, k) => k + 1 < staves.length && y > bottom(s) && y < top(staves[k + 1]));
  return i >= 0 ? i : staffAt(staves, y);
}

function readSystem(staves: Staff[], syms: Placed<Sym>[], page: PdfPage, words: Word[], unread: Unread, reach: { top: number; bottom: number }): Measure[] {
  const sp = staves[0].sp;
  const x0 = Math.min(...staves.map((s) => s.x0));
  const x1 = Math.max(...staves.map((s) => s.x1));
  const yTop = Math.max(reach.top, top(staves[0]) - sp * 10);
  const yBot = Math.min(reach.bottom, bottom(staves[staves.length - 1]) + sp * 10);
  const inSys = (x: number, y: number) => x >= x0 - sp * 3 && x <= x1 + sp && y >= yTop && y <= yBot;
  // Endings, segno and jumps stand over the system, however close the system above.
  const overSys = (x: number, y: number) => x >= x0 - sp * 3 && x <= x1 + sp && y >= top(staves[0]) - sp * 10 && y <= bottom(staves[staves.length - 1]);
  const mine = syms.filter((p) => inSys(p.g.x, p.g.y));
  const verticals = page.lines.filter((l) => vertical(l) && inSys(l.x1, (l.y1 + l.y2) / 2));
  const shapes = page.shapes.filter((s) => inSys(s.x + s.w / 2, s.y + s.h / 2));

  // Short horizontal lines: ledger lines.
  const ledgers = page.lines.filter((l) => horizontal(l) && Math.abs(l.x2 - l.x1) < sp * 4 && inSys(l.x1, l.y1)).map((l) => ({ y: (l.y1 + l.y2) / 2, x0: Math.min(l.x1, l.x2), x1: Math.max(l.x1, l.x2) }));
  // Noteheads, by staff. Small ones (grace and cue notes) are set aside.
  const heads: Head[] = [];
  const smallHeads: Head[] = [];
  // Noteheads of metronome marks (♩ = 108): off the staff with no ledger line.
  const tempoHeads: Placed<Sym & { k: 'head' }>[] = [];
  let normalSize = 0;
  for (const p of mine) if (p.s.k === 'head') normalSize = Math.max(normalSize, p.g.size);
  for (const p of mine) {
    if (p.s.k !== 'head') continue;
    const si = staffAt(staves, p.g.y);
    if (si < 0) {
      tempoHeads.push(p as Placed<Sym & { k: 'head' }>);
      continue;
    }
    const st = staves[si];
    const small = p.g.size < normalSize * 0.8;
    const pos = Math.round((bottom(st) - p.g.y) / (st.sp / 2));
    const w = p.g.width || st.sp * 1.18;
    // Off the staff a note stands on ledger lines, out to its own; a notehead without is a tempo mark's (♩ = 108).
    if (pos >= 10 || pos <= -2) {
      const ledgerY = bottom(st) - ((pos % 2 ? pos - Math.sign(pos) : pos) * st.sp) / 2;
      const ledger = ledgers.some((l) => Math.abs(l.y - ledgerY) < st.sp * 0.3 && l.x0 < p.g.x + w && l.x1 > p.g.x);
      if (!ledger) {
        tempoHeads.push(p as Placed<Sym & { k: 'head' }>);
        continue;
      }
    }
    (small ? smallHeads : heads).push({ x: p.g.x, y: p.g.y, w, type: p.s.type, pos, small, staff: st });
  }

  // Stems: thin vertical lines touching a notehead at one end.
  const stems: Stem[] = [];
  const barlineCandidates: PdfLine[] = [];
  for (const l of verticals) {
    const lx = (l.x1 + l.x2) / 2;
    const ly0 = Math.min(l.y1, l.y2);
    const ly1 = Math.max(l.y1, l.y2);
    const touching = heads.filter((h) => (Math.abs(lx - h.x) < sp * 0.3 || Math.abs(lx - (h.x + h.w)) < sp * 0.3) && h.y >= ly0 - sp * 0.7 && h.y <= ly1 + sp * 0.7);
    const atEnd = touching.filter((h) => Math.abs(h.y - ly0) < sp * 0.7 || Math.abs(h.y - ly1) < sp * 0.7);
    if (atEnd.length && l.width < sp * 0.3 && h(touching)) {
      const lowest = Math.max(...touching.map((h) => h.y));
      const highest = Math.min(...touching.map((h) => h.y));
      const up = Math.abs(lowest - ly1) < sp * 0.7 && ly0 < highest - sp * 0.5;
      stems.push({ x: lx, y0: ly0, y1: ly1, heads: touching, up, beams: 0 });
    } else barlineCandidates.push(l);
  }
  function h(t: Head[]) {
    return t.length > 0 && t.every((x) => x.type !== 'w' && x.type !== 'dw');
  }

  // Beams: thick straight filled shapes across stems; flags: glyphs at a stem's end.
  const beams = shapes.filter((s) => s.filled && !s.curved && s.w > sp * 0.8 && s.h > sp * 0.25);
  for (const st of stems) {
    const end = st.up ? st.y0 : st.y1;
    let n = 0;
    for (const b of beams) {
      if (st.x < b.x - sp * 0.2 || st.x > b.x + b.w + sp * 0.2) continue;
      const [yt, yb] = beamAt(b, st.x);
      const mid = (yt + yb) / 2;
      const into = st.up ? mid - end : end - mid;
      if (into > -sp * 0.6 && into < sp * 3.2 && yb - yt < sp * 1.2) n++;
    }
    const flag = mine.filter((p) => p.s.k === 'flag' && Math.abs(p.g.x - st.x) < sp * 0.6 && Math.abs(p.g.y - end) < sp * 1.2);
    for (const f of flag) if (f.s.k === 'flag') n = Math.max(n, f.s.beams);
    st.beams = n;
  }

  // Chords: heads sharing a stem, or stemless heads at one x.
  const chords: Chord[] = [];
  const taken = new Set<Head>();
  for (const st of stems.sort((a, b) => a.x - b.x)) {
    const hs = st.heads.filter((x) => !taken.has(x));
    if (!hs.length) continue;
    hs.forEach((x) => taken.add(x));
    const type = hs.some((x) => x.type === 'h') ? 'h' : 'q';
    chords.push({ x: Math.min(...hs.map((x) => x.x)), heads: hs, type, stem: st, beams: type === 'h' ? 0 : st.beams, dots: 0, acc: new Map(), tieStart: new Set(), artics: [], up: st.up });
  }
  for (const hd of heads.filter((x) => !taken.has(x)).sort((a, b) => a.x - b.x)) {
    const c = chords.find((c) => !c.stem && c.heads[0].staff === hd.staff && Math.abs(c.x - hd.x) < sp * 0.8);
    if (c) c.heads.push(hd);
    else chords.push({ x: hd.x, heads: [hd], type: hd.type, stem: null, beams: 0, dots: 0, acc: new Map(), tieStart: new Set(), artics: [], up: hd.pos < 4 });
    taken.add(hd);
  }

  // Rests.
  const rests: RestItem[] = [];
  for (const p of mine) {
    if (p.s.k !== 'rest' || p.g.size < normalSize * 0.8) continue;
    const si = staffAt(staves, p.g.y);
    if (si < 0) continue;
    rests.push({ x: p.g.x, y: p.g.y, base: p.s, dots: 0, staff: staves[si] });
  }

  // Grace notes: small heads (with their own small stems, flags and beams) just before a note. A run
  // of small notes with no note right after it is a cue passage, which is not read.
  const graceChords: Chord[] = [];
  const graceStems = verticals.filter((l) => l.width < sp * 0.3);
  const takenSmall = new Set<Head>();
  for (const hd of [...smallHeads].sort((a, b) => a.x - b.x)) {
    if (takenSmall.has(hd)) continue;
    const touch = sp * 0.25;
    const stem = graceStems.find((l) => {
      const lx = (l.x1 + l.x2) / 2;
      const ly0 = Math.min(l.y1, l.y2);
      const ly1 = Math.max(l.y1, l.y2);
      return (Math.abs(lx - hd.x) < touch || Math.abs(lx - (hd.x + hd.w)) < touch) && (Math.abs(hd.y - ly0) < sp * 0.6 || Math.abs(hd.y - ly1) < sp * 0.6) && ly1 - ly0 > sp;
    });
    const sx = stem ? (stem.x1 + stem.x2) / 2 : hd.x;
    const sy0 = stem ? Math.min(stem.y1, stem.y2) : hd.y;
    const sy1 = stem ? Math.max(stem.y1, stem.y2) : hd.y;
    // The other heads of a grace chord: on the same stem, or at the same x.
    const hs = smallHeads.filter((o) => !takenSmall.has(o) && o.staff === hd.staff && (stem ? (Math.abs(sx - o.x) < touch || Math.abs(sx - (o.x + o.w)) < touch) && o.y >= sy0 - sp * 0.6 && o.y <= sy1 + sp * 0.6 : Math.abs(o.x - hd.x) < sp * 0.5));
    hs.forEach((o) => takenSmall.add(o));
    const up = stem ? Math.abs(Math.max(...hs.map((o) => o.y)) - sy1) < sp * 0.6 : hd.pos < 4;
    const end = up ? sy0 : sy1;
    let beamCount = 0;
    if (stem) {
      for (const p of mine) if (p.s.k === 'flag' && Math.abs(p.g.x - sx) < sp * 0.6 && Math.abs(p.g.y - end) < sp) beamCount = Math.max(beamCount, p.s.beams);
      for (const b of beams) {
        if (sx < b.x - sp * 0.2 || sx > b.x + b.w + sp * 0.2) continue;
        const [yt, yb] = beamAt(b, sx);
        if (Math.abs((yt + yb) / 2 - end) < sp * 1.5) beamCount++;
      }
    }
    // An acciaccatura's slash: a glyph, or a short slanted line across the stem.
    const slash =
      mine.some((p) => p.s.k === 'graceslash' && Math.abs(p.g.x - sx) < sp && p.g.y > sy0 - sp && p.g.y < sy1 + sp) ||
      (!!stem &&
        page.lines.some((l) => {
          const dx = Math.abs(l.x2 - l.x1);
          const dy = Math.abs(l.y2 - l.y1);
          return dx > sp * 0.4 && dy > sp * 0.3 && dx < sp * 2 && Math.min(l.x1, l.x2) < sx && Math.max(l.x1, l.x2) > sx && Math.max(l.y1, l.y2) > sy0 - sp * 0.3 && Math.min(l.y1, l.y2) < sy1 + sp * 0.3;
        }));
    const type = stem ? 'q' : hd.type;
    graceChords.push({ x: Math.min(...hs.map((o) => o.x)), heads: hs, type, stem: null, beams: stem ? Math.max(1, beamCount) : 0, dots: 0, acc: new Map(), tieStart: new Set(), artics: [], up, grace: { slash } });
  }
  graceChords.sort((a, b) => a.x - b.x);
  for (let i = 0; i < graceChords.length; ) {
    // A run of grace chords close together on one staff, then the note they lead into.
    const st = graceChords[i].heads[0].staff;
    const run = [graceChords[i]];
    let j = i + 1;
    for (; j < graceChords.length && graceChords[j].heads[0].staff === st && graceChords[j].x - run[run.length - 1].x < sp * 3.5; j++) run.push(graceChords[j]);
    const last = run[run.length - 1];
    const main = chords.filter((c) => c.heads[0].staff === st && c.x > last.x && c.x - last.x < sp * 6).sort((a, b) => a.x - b.x)[0];
    const cue = run.length > 4 || run.some((g) => g.heads.some((hd) => hd.type === 'h' || hd.type === 'w'));
    if (main && !cue) main.graces = [...(main.graces ?? []), ...run];
    else if (cue || run.length > 2) unread.cues += run.reduce((n, g) => n + g.heads.length, 0);
    else unread.graces += run.length;
    i = j;
  }

  // Barlines: vertical lines running the height of a staff that are not stems.
  const bars: { x: number; thick: boolean; repeat?: 'start' | 'end' | 'both' }[] = [];
  for (const l of barlineCandidates) {
    const ly0 = Math.min(l.y1, l.y2);
    const ly1 = Math.max(l.y1, l.y2);
    const lx = (l.x1 + l.x2) / 2;
    if (!staves.some((s) => ly0 <= top(s) + s.sp * 0.4 && ly1 >= bottom(s) - s.sp * 0.4)) continue;
    if (lx < x0 + sp * 0.5) continue; // the system's own line at its left
    bars.push({ x: lx, thick: l.width > sp * 0.3 });
  }
  // Thick barlines may be filled boxes too wide to be read as lines.
  for (const s of shapes) if (s.filled && !s.curved && s.w > sp * 0.3 && s.w < sp * 0.9 && staves.some((st) => s.y <= top(st) + 1 && s.y + s.h >= bottom(st) - 1)) bars.push({ x: s.x + s.w / 2, thick: true });
  // A repeat barline drawn as one glyph.
  for (const p of mine) if (p.s.k === 'repeat') bars.push({ x: p.g.x + p.g.width / 2, thick: true, repeat: p.s.side });
  bars.sort((a, b) => a.x - b.x);
  // Lines close together make one barline: thin-thin (double), thin-thick (final), thick-thin (a start repeat's).
  const clusters: { x0: number; x: number; lines: { thick: boolean }[]; repeat?: 'start' | 'end' | 'both' }[] = [];
  for (const b of bars) {
    const last = clusters[clusters.length - 1];
    if (last && b.x - last.x < sp * 1.2) {
      // The same line drawn again (one piece per staff, perhaps a little apart) is not a second line.
      if (b.x - last.x > sp * 0.3) last.lines.push({ thick: b.thick });
      else if (b.thick) last.lines[last.lines.length - 1].thick = true;
      last.x = b.x;
      last.repeat ??= b.repeat;
      continue;
    }
    clusters.push({ x0: b.x, x: b.x, lines: [{ thick: b.thick }], repeat: b.repeat });
  }
  // Repeat dots: two dots in the middle spaces of a staff, just left (end repeat) or right (start repeat) of a barline.
  const dotLike = mine.filter((p) => p.s.k === 'dot' || p.s.k === 'repdot');
  const usedDots = new Set<PdfGlyph>();
  const repeatDots = (cx0: number, cx1: number, side: 'l' | 'r') => {
    let found = false;
    for (const st of staves) {
      const mid = (top(st) + bottom(st)) / 2;
      const ds = dotLike.filter((p) => Math.abs(p.g.y - mid) < st.sp * 1.1 && (side === 'l' ? p.g.x < cx0 && cx0 - (p.g.x + p.g.width) < st.sp * 1.1 : p.g.x > cx1 && p.g.x - cx1 < st.sp * 1.2));
      const pair = ds.some((a) => ds.some((b) => b !== a && Math.abs(a.g.x - b.g.x) < st.sp * 0.3 && Math.abs(Math.abs(a.g.y - b.g.y) - st.sp) < st.sp * 0.25));
      if (pair || ds.some((d) => d.s.k === 'repdot')) {
        ds.forEach((d) => usedDots.add(d.g));
        found = true;
      }
    }
    return found;
  };
  // Where the music starts: a barline before it (after the clef and key) is a start repeat, not a bar.
  const firstItem = Math.min(...chords.map((c) => c.x), ...rests.map((r) => r.x), ...graceChords.map((g) => g.x));
  let leadingRepeat = false;
  const barXs: { x: number; style?: 'light-light' | 'light-heavy'; repeatEnd: boolean; repeatAfter: boolean }[] = [];
  for (const c of clusters) {
    const kinds = c.lines.map((l) => (l.thick ? 'H' : 'L')).join('');
    const repeatEnd = c.repeat === 'end' || c.repeat === 'both' || repeatDots(c.x0, c.x, 'l');
    const repeatAfter = c.repeat === 'start' || c.repeat === 'both' || repeatDots(c.x0, c.x, 'r');
    if (c.x < firstItem && firstItem < x1) {
      leadingRepeat ||= repeatAfter;
      continue;
    }
    // A repeat barline's style goes with the repeat.
    const style = repeatEnd || repeatAfter ? undefined : /LH$|^H$/.test(kinds) ? 'light-heavy' : kinds.length > 1 ? 'light-light' : undefined;
    barXs.push({ x: c.x, style, repeatEnd, repeatAfter });
  }
  if (!barXs.length || barXs[barXs.length - 1].x < x1 - sp * 2) barXs.push({ x: x1, repeatEnd: false, repeatAfter: false });

  // 1st and 2nd endings: a bracket over a staff, hooked down at its left (and at its right when
  // closed), its number under the start ("1.", "2.", "1, 2."). One with no number at the start of a
  // system carries on the ending of the system before.
  // Words read as something (volta and tuplet numbers, rehearsal marks, lyrics, chord symbols), so not as text.
  const used = new Set<Word>();
  const brackets: { x0: number; x1: number; numbers: string; closed: boolean }[] = [];
  const hooks = page.lines.filter(vertical);
  const hookAt = (x: number, y: number) => hooks.some((h) => Math.abs(h.x1 - x) < sp * 0.4 && Math.abs(Math.min(h.y1, h.y2) - y) < sp * 0.4 && Math.max(h.y1, h.y2) - y > sp * 0.5 && Math.max(h.y1, h.y2) - y < sp * 4);
  const flat = page.lines.filter(horizontal);
  for (const l of flat) {
    const bx0 = Math.min(l.x1, l.x2);
    const bx1 = Math.max(l.x1, l.x2);
    const by = (l.y1 + l.y2) / 2;
    if (bx1 - bx0 < sp * 4 || !overSys(bx0, by)) continue;
    // Not a staff line (of the system above): those come in fives, a space apart.
    if (flat.some((o) => Math.abs(Math.abs((o.y1 + o.y2) / 2 - by) - sp) < sp * 0.1 && Math.min(o.x1, o.x2) < bx1 && Math.max(o.x1, o.x2) > bx0)) continue;
    // Over a staff, clear of it (and below the staff above, if any).
    const si = staves.findIndex((st) => top(st) > by);
    if (si < 0 || top(staves[si]) - by < sp * 1.2 || top(staves[si]) - by > sp * 10 || (si > 0 && by < bottom(staves[si - 1]) + sp)) continue;
    const near = words.filter((w) => !used.has(w) && w.x >= bx0 - sp * 0.5 && w.x < bx0 + sp * 6 && w.y > by && w.y < by + sp * 3.5).sort((a, b) => a.x - b.x);
    const label = near.length && near[0].x < bx0 + sp * 3 ? near.map((w) => w.text).join(' ') : '';
    const numbers = /^\d+[.,]?(\s*[,\u2013-]\s*\d+[.,]?|\s+\d+[.,]?)*$/.test(label) ? (label.match(/\d+/g) ?? []).join(', ') : '';
    const left = hookAt(bx0, by);
    if (numbers && left && near[0].x + (near[0].x1 - near[0].x) / 2 < bx0 + (bx1 - bx0) * 0.4) {
      near.forEach((w) => used.add(w));
      brackets.push({ x0: bx0, x1: bx1, numbers, closed: hookAt(bx1, by) });
    } else if (!numbers && !left && bx0 < firstItem && near.length === 0) {
      brackets.push({ x0: bx0, x1: bx1, numbers: '', closed: hookAt(bx1, by) });
    } else if (!numbers && left && hookAt(bx1, by) && bx1 - bx0 > sp * 8 && near.length === 0 && top(staves[si]) - by > sp * 2) unread.endings++;
  }

  // Dots after heads and rests (augmentation dots, not staccato: those are other glyphs).
  const dots = mine.filter((p) => p.s.k === 'dot').map((p) => p.g);
  const countDots = (right: number, ys: number[]) => {
    let n = 0;
    let at = right;
    for (;;) {
      const d = dots.find((d) => !usedDots.has(d) && d.x > at - sp * 0.2 && d.x - at < (n ? sp * 1.2 : sp * 2.2) && ys.some((y) => Math.abs(d.y - y) < sp * 0.8));
      if (!d) return n;
      usedDots.add(d);
      n++;
      at = d.x + d.width;
    }
  };
  for (const c of chords.sort((a, b) => a.x - b.x)) c.dots = countDots(Math.max(...c.heads.map((x) => x.x + x.w)), c.heads.map((x) => x.y));
  for (const r of rests) r.dots = countDots(r.x + sp * 1.2, [r.y, r.y - sp * 0.5, r.y + sp * 0.5]);

  // Accidentals: next to a head on its left, at its height. The rest are key signatures.
  const accs = mine.filter((p) => p.s.k === 'acc') as Placed<Sym & { k: 'acc' }>[];
  const freeAccs: Placed<Sym & { k: 'acc' }>[] = [];
  for (const a of accs) {
    let best: { c: Chord; h: Head } | null = null;
    let dist = Infinity;
    for (const c of [...chords, ...graceChords])
      for (const hd of c.heads) {
        const dx = hd.x - a.g.x;
        if (dx > 0 && dx < sp * 3.5 && Math.abs(hd.y - a.g.y) < sp * 0.35 && dx < dist) {
          best = { c, h: hd };
          dist = dx;
        }
      }
    if (best) best.c.acc.set(best.h, a.s.alter);
    else freeAccs.push(a);
  }

  // Ties and slurs: curves from one note to another.
  const curves = shapes.filter((s) => s.curved && s.w > sp * 0.8 && s.h < sp * 3);
  for (const cv of curves) {
    const pts = cv.points;
    const left = pts.reduce((a, b) => (b[0] < a[0] ? b : a));
    const right = pts.reduce((a, b) => (b[0] > a[0] ? b : a));
    // A slur from a grace note to its main note says nothing more.
    if (graceChords.some((g) => g.heads.some((hd) => Math.abs(hd.x + hd.w / 2 - left[0]) < sp * 1.2 && Math.abs(hd.y - left[1]) < sp * 1.6))) continue;
    const near = (pt: [number, number], side: 'l' | 'r') => {
      let best: { c: Chord; h: Head } | null = null;
      let dist = Infinity;
      for (const c of chords)
        for (const hd of c.heads) {
          const hx = side === 'l' ? hd.x + hd.w : hd.x;
          const d = Math.abs(hx - pt[0]) + Math.abs(hd.y - pt[1]) * 0.5;
          if (d < dist && Math.abs(hx - pt[0]) < sp * 1.6 && Math.abs(hd.y - pt[1]) < sp * 1.6) {
            best = { c, h: hd };
            dist = d;
          }
        }
      return best;
    };
    const a = near(left, 'l');
    const b = near(right, 'r');
    if (a && (!b || (b.h.pos === a.h.pos && b.c !== a.c))) {
      // Same pitch at both ends (or running off the end of the system): a tie.
      if (!b && right[0] < x1 - sp * 2) continue;
      a.c.tieStart.add(a.h);
    } else if (a && b && a.c !== b.c) {
      a.c.slurStart = true;
      b.c.slurStop = true;
    }
  }

  // Rehearsal marks: a short label (A, B, AA, 12, 3a) in a box or circle over the system, or a
  // letter on its own in bold (LilyPond's default).
  const marks: { x: number; text: string }[] = [];
  const frames = page.shapes.filter((f) => !f.filled && f.w > sp && f.h > sp && f.h < sp * 6 && overSys(f.x, f.y + f.h));
  for (const w of words) {
    if (used.has(w) || !/^([A-Z]{1,2}|[A-Z]?\d{1,3}[a-z]?)$/.test(w.text) || !overSys(w.x, w.y) || w.y > top(staves[0])) continue;
    const capTop = w.y - w.size * 0.65;
    const boxed =
      frames.some((f) => f.x <= w.x + 0.5 && f.x + f.w >= w.x1 - 0.5 && f.y <= capTop + 0.5 && f.y + f.h >= w.y - 0.5 && f.w < w.x1 - w.x + w.size * 2 && f.h < w.size * 2.5) ||
      // A box drawn as four lines.
      (flat.some((l) => Math.min(l.x1, l.x2) <= w.x && Math.max(l.x1, l.x2) >= w.x1 && l.y1 < capTop && l.y1 > capTop - w.size * 0.8) &&
        flat.some((l) => Math.min(l.x1, l.x2) <= w.x && Math.max(l.x1, l.x2) >= w.x1 && l.y1 > w.y - 0.5 && l.y1 < w.y + w.size * 0.8) &&
        hooks.some((l) => Math.abs(l.x1 - w.x) < w.size && l.x1 < w.x && Math.min(l.y1, l.y2) < capTop && Math.max(l.y1, l.y2) > w.y));
    const alone = w.style === 'bold' && /^[A-Z]{1,2}$/.test(w.text) && !words.some((o) => o !== w && Math.abs(o.y - w.y) < 1 && o.x < w.x1 + w.size * 0.8 && o.x1 > w.x - w.size * 0.8);
    if (!boxed && !alone) continue;
    used.add(w);
    marks.push({ x: (w.x + w.x1) / 2, text: w.text });
  }

  // Tuplet numbers: over or under a group of notes.
  const tupletNums: { x: number; y: number; n: number }[] = [];
  for (const p of mine) if (p.s.k === 'tuplet') tupletNums.push({ x: p.g.x + p.g.width / 2, y: p.g.y, n: p.s.n });
  const hLines = page.lines.filter((l) => horizontal(l) && inSys(l.x1, l.y1));
  for (const w of words) {
    if (!/^[2-9]$/.test(w.text) || !inSys(w.x, w.y) || used.has(w)) continue;
    const cx = (w.x + w.x1) / 2;
    // Not a bar number (over the start of the system) or a fingering: a tuplet number sits in a
    // bracket or over a beam.
    if (cx < x0 + sp * 6) continue;
    // Nor the raised part of a chord symbol ("A" then a smaller "5").
    if (words.some((o) => /[A-Za-z]/.test(o.text) && o.x1 <= w.x + 1 && o.x1 > w.x - sp * 1.5 && Math.abs(o.y - w.y) < sp * 1.5)) continue;
    const bracket = hLines.some((l) => Math.abs(l.y1 - (w.y - w.size * 0.35)) < sp * 1.2 && Math.min(l.x1, l.x2) < cx + sp * 4 && Math.max(l.x1, l.x2) > cx - sp * 4 && Math.abs(l.x2 - l.x1) < sp * 12);
    const beam = beams.some((b) => b.x < cx && b.x + b.w > cx && Math.abs(b.y + b.h / 2 - w.y) < sp * 3);
    if (bracket || beam) {
      used.add(w);
      tupletNums.push({ x: cx, y: w.y, n: Number(w.text) });
    }
  }

  // Everything else by staff and bar.
  const measures: Measure[] = barXs.map(() => ({ staves: staves.map(emptyBar), key: null, time: null, signs: [], jumps: [] }));
  const barOf = (x: number) => {
    const i = barXs.findIndex((b) => x < b.x);
    return i < 0 ? barXs.length - 1 : i;
  };
  barXs.forEach((b, i) => {
    measures[i].barline = b.style;
    if (b.repeatEnd) measures[i].repeatEnd = true;
    if (b.repeatAfter) measures[i].repeatAfter = true;
  });
  if (leadingRepeat) measures[0].repeatStart = true;

  // Multi-bar rests: a bar with no notes, a number over the staff (in the music font) and a thick bar
  // along the middle line, or old-style rests (LilyPond's, for fewer than ten bars).
  const mmDigits = new Set<PdfGlyph>();
  measures.forEach((m, i) => {
    const bx0 = i ? barXs[i - 1].x : x0;
    const bx1 = barXs[i].x;
    if (chords.some((c) => c.x > bx0 && c.x < bx1)) return;
    for (const st of staves) {
      const mid = (top(st) + bottom(st)) / 2;
      const digits = mine.filter((p) => p.s.k === 'digit' && p.g.x > bx0 && p.g.x < bx1 && p.g.y < top(st) + st.sp * 0.3 && p.g.y > top(st) - st.sp * 5).sort((a, b) => a.g.x - b.g.x);
      const n = Number(digits.map((d) => (d.s.k === 'digit' ? d.s.n : '')).join(''));
      if (!digits.length || !(n >= 2)) continue;
      const along = (y: number, xa: number, xb: number) => Math.abs(y - mid) < st.sp * 0.6 && xa > bx0 && xb < bx1 + 1 && xb - xa > st.sp * 2;
      const hbar =
        page.lines.some((l) => horizontal(l) && l.width > st.sp * 0.4 && along((l.y1 + l.y2) / 2, Math.min(l.x1, l.x2), Math.max(l.x1, l.x2))) ||
        shapes.some((s) => s.filled && !s.curved && s.h > st.sp * 0.4 && s.h < st.sp * 1.5 && along(s.y + s.h / 2, s.x, s.x + s.w));
      const oldStyle = rests.some((r) => r.staff === st && r.x > bx0 && r.x < bx1 && (r.base.base === 'dw' || r.base.base === 'lg'));
      if (!hbar && !oldStyle) continue;
      digits.forEach((d) => mmDigits.add(d.g));
      m.multi ??= n;
    }
  });

  // Clefs (at the start of each staff or mid-bar), key and time signatures.
  const firstNoteX = (si: number) => Math.min(x1, ...chords.filter((c) => c.heads[0].staff === staves[si]).map((c) => c.x), ...rests.filter((r) => r.staff === staves[si]).map((r) => r.x));
  for (const p of mine) {
    if (p.s.k !== 'clef') continue;
    const si = staffAt(staves, p.g.y);
    if (si < 0) continue;
    const st = staves[si];
    if (p.g.size < normalSize * 0.8 && p.g.x > firstNoteX(si)) {
      // A small clef: a change, taking effect in the bar it stands in (or the next, when at a barline).
      const m = Math.min(measures.length - 1, barOf(p.g.x + sp * 1.5));
      measures[m].staves[si].clef = clefFrom(p.s, st, p.g.y);
      continue;
    }
    measures[barOf(p.g.x)].staves[si].clef = clefFrom(p.s, st, p.g.y);
  }

  // Key signatures: free accidentals in a run, right after the clef or a barline.
  const byStaff = staves.map(() => [] as Placed<Sym & { k: 'acc' }>[]);
  for (const a of freeAccs) {
    const si = staffAt(staves, a.g.y);
    if (si < 0) continue;
    const st = staves[si];
    // On the staff and ahead of the bar's first note (not a sharp in a chord symbol or a cautionary one).
    if (a.g.y < top(st) - st.sp * 1.2 || a.g.y > bottom(st) + st.sp * 1.2) continue;
    const bar = barOf(a.g.x);
    const firstInBar = Math.min(...chords.filter((c) => c.heads[0].staff === st && barOf(c.x) === bar).map((c) => c.x), ...rests.filter((r) => r.staff === st && barOf(r.x) === bar).map((r) => r.x));
    if (a.g.x > firstInBar) continue;
    byStaff[si].push(a);
  }
  for (let si = 0; si < staves.length; si++) {
    const run = byStaff[si].sort((a, b) => a.g.x - b.g.x);
    // Cluster runs by bar.
    const perBar = new Map<number, number[]>();
    for (const a of run) {
      const m = barOf(a.g.x);
      perBar.set(m, [...(perBar.get(m) ?? []), a.s.alter]);
    }
    for (const [m, alters] of perBar) {
      if (si > 0 && measures[m].key !== null) continue;
      const sharps = alters.filter((x) => x === 1).length;
      const flats = alters.filter((x) => x === -1).length;
      const naturals = alters.filter((x) => x === 0).length;
      if (sharps && !flats) measures[m].key = Math.min(7, sharps);
      else if (flats && !sharps) measures[m].key = -Math.min(7, flats);
      else if (naturals && !sharps && !flats) measures[m].key = 0;
    }
  }

  // Time signatures: digits stacked on the staff, or C and ¢.
  for (let si = 0; si < staves.length; si++) {
    const st = staves[si];
    const mid = (top(st) + bottom(st)) / 2;
    const digits = mine.filter((p) => p.s.k === 'digit' && !mmDigits.has(p.g) && Math.abs(p.g.y - mid) < st.sp * 3 && staffAt(staves, p.g.y) === si && p.g.size >= normalSize * 0.8);
    const symbols = mine.filter((p) => p.s.k === 'timesym' && staffAt(staves, p.g.y) === si);
    for (const t of symbols) {
      if (t.s.k !== 'timesym') continue;
      const m = barOf(t.g.x);
      if (si === 0 || !measures[m].time) measures[m].time = t.s.symbol === 'common' ? { beats: 4, beatType: 4, symbol: 'common' } : { beats: 2, beatType: 2, symbol: 'cut' };
    }
    const cols = new Map<number, Placed<Sym>[]>();
    for (const d of digits) {
      const key = Math.round(d.g.x / (st.sp * 2));
      cols.set(key, [...(cols.get(key) ?? []), d]);
    }
    // Digits side by side (12/8) join; upper above the middle line, lower below it.
    const groups: Placed<Sym>[][] = [];
    for (const d of digits.sort((a, b) => a.g.x - b.g.x)) {
      const g = groups.find((g) => Math.abs(g[g.length - 1].g.x - d.g.x) < st.sp * 2.2);
      if (g) g.push(d);
      else groups.push([d]);
    }
    for (const g of groups) {
      // Two rows (LilyPond sets the upper one on the middle line, SMuFL fonts centre each on its half).
      const ys = g.map((d) => d.g.y);
      const split = Math.max(...ys) - Math.min(...ys) > st.sp ? (Math.max(...ys) + Math.min(...ys)) / 2 : mid;
      const upper = g.filter((d) => d.g.y < split).sort((a, b) => a.g.x - b.g.x);
      const lower = g.filter((d) => d.g.y >= split).sort((a, b) => a.g.x - b.g.x);
      if (!upper.length || !lower.length) continue;
      const num = (ds: Placed<Sym>[]) => Number(ds.map((d) => (d.s.k === 'digit' ? d.s.n : '')).join(''));
      const m = barOf(g[0].g.x);
      if (si === 0 || !measures[m].time) measures[m].time = { beats: num(upper), beatType: num(lower) };
    }
  }

  // Dynamics, articulations, chord symbols and lyrics onto the nearest chord.
  const nearestChord = (x: number, si: number, tol: number) => {
    let best: Chord | null = null;
    let dist = tol;
    for (const c of chords) {
      if (c.heads[0].staff !== staves[si]) continue;
      const cx = c.x + c.heads[0].w / 2;
      const d = Math.abs(cx - x);
      if (d < dist) {
        best = c;
        dist = d;
      }
    }
    return best;
  };
  const dynRuns: { x: number; y: number; text: string }[] = [];
  for (const p of mine.filter((p) => p.s.k === 'dyn').sort((a, b) => a.g.y - b.g.y || a.g.x - b.g.x)) {
    if (p.s.k !== 'dyn') continue;
    const last = dynRuns[dynRuns.length - 1];
    if (last && Math.abs(last.y - p.g.y) < 1 && p.g.x - last.x < sp * 3 * last.text.length) last.text += p.s.text;
    else dynRuns.push({ x: p.g.x, y: p.g.y, text: p.s.text });
  }
  const DYN = /^(p{1,4}|f{1,4}|mp|mf|sfz|sf|rfz|rf|fp|sfp|fz|sffz)$/;
  for (const d of dynRuns) {
    if (!DYN.test(d.text)) continue;
    const si = markStaff(staves, d.y);
    if (si < 0) continue;
    const c = nearestChord(d.x + sp, si, sp * 4);
    if (c && !c.dynamic) c.dynamic = d.text;
  }
  for (const p of mine) {
    if (p.s.k !== 'artic') continue;
    const si = staffAt(staves, p.g.y);
    if (si < 0) continue;
    const c = nearestChord(p.g.x + p.g.width / 2, si, sp * 1.2);
    if (c && !c.artics.includes(p.s.artic)) c.artics.push(p.s.artic);
  }
  // Lyrics: rows of words under a staff lined up with its notes; chord symbols over it.
  for (let si = 0; si < staves.length; si++) {
    const st = staves[si];
    const nextTop = si + 1 < staves.length ? top(staves[si + 1]) : bottom(st) + st.sp * 12;
    const below = words.filter((w) => w.y > bottom(st) + st.sp * 1.5 && w.y < nextTop - st.sp && w.x >= x0 && w.x <= x1);
    const rows: Word[][] = [];
    for (const w of below.sort((a, b) => a.y - b.y)) {
      const r = rows.find((r) => Math.abs(r[0].y - w.y) < 1.5);
      if (r) r.push(w);
      else rows.push([w]);
    }
    // Not a row of dynamics or of expression text (italic).
    const lyricRows = rows.filter((r) => r.filter((w) => w.text !== '-' && nearestChord((w.x + w.x1) / 2, si, st.sp * 2.5)).length >= 2 && !r.every((w) => DYN.test(w.text) || w.style === 'italic'));
    lyricRows.slice(0, 5).forEach((row, verse) => {
      for (const w of row) {
        used.add(w);
        if (/^[-–—_]+$/.test(w.text)) continue;
        const c = nearestChord((w.x + w.x1) / 2, si, st.sp * 2.5);
        if (!c) continue;
        (c.lyric ??= [])[verse] = w.text;
      }
    });
    const prevBottom = si > 0 ? bottom(staves[si - 1]) : top(st) - st.sp * 12;
    const above = words.filter((w) => !used.has(w) && w.y < top(st) - st.sp * 0.5 && w.y > prevBottom + st.sp && /^[A-G][#b♯♭]?(m|maj|min|dim|aug|sus|add|°|ø|\+)?[0-9]*(\(?[#b♯♭]?[0-9]+\)?)*(\/[A-G][#b♯♭]?)?$/.test(w.text));
    for (const w of above) {
      const c = nearestChord(w.x + st.sp * 0.6, si, st.sp * 2.5);
      if (c && !c.chordSymbol) {
        c.chordSymbol = w.text.replace('♯', '#').replace('♭', 'b');
        used.add(w);
      }
    }
  }

  // Endings onto the bars they span.
  for (const b of brackets) {
    const covered = measures.map((_, i) => i).filter((i) => barXs[i].x > b.x0 + sp && (i ? barXs[i - 1].x : x0) < b.x1 - sp);
    covered.forEach((i, k) => {
      if (measures[i].ending) return; // the same bracket over another part's staff
      const runsOn = !b.closed && b.x1 > x1 - sp * 1.5;
      measures[i].ending = { numbers: b.numbers, first: k === 0 && !!b.numbers, last: k === covered.length - 1 && !runsOn, closed: b.closed };
    });
  }

  // Segno and coda signs (over the barline where they start, or the bar's start); D.C., D.S., Fine and To Coda.
  const JUMP = /^(D\.\s?[CS]\.(\s?al\s(Fine|Coda))?|Da Capo(\sal\s(Fine|Coda))?|Dal Segno(\sal\s(Fine|Coda))?|Fine|To Coda)$/;
  const jumpPhrases = phrases(words.filter((w) => overSys(w.x, w.y))).filter((w) => JUMP.test(w.text));
  for (const w of words) if (jumpPhrases.some((j) => Math.abs(j.y - w.y) < 1 && w.x >= j.x - 0.1 && w.x1 <= j.x1 + 0.1)) used.add(w);
  for (const p of syms) {
    if (p.s.k !== 'mark' || !overSys(p.g.x, p.g.y)) continue;
    if (jumpPhrases.some((w) => /Coda$/.test(w.text) && Math.abs(w.y - p.g.y) < sp * 2 && p.g.x > w.x1 - sp && p.g.x < w.x1 + sp * 3)) continue; // To Coda ⊕
    const m = measures[Math.min(measures.length - 1, barOf(p.g.x + p.g.width / 2 + sp * 1.5))];
    if (!m.signs.includes(p.s.mark)) m.signs.push(p.s.mark);
  }
  for (const w of jumpPhrases) {
    const m = measures[barOf(w.x + sp)];
    if (!m.jumps.includes(w.text)) m.jumps.push(w.text);
  }

  // Rehearsal marks onto the bar they start (one centred over a barline starts the bar after it).
  for (const mk of marks) measures[barOf(mk.x + sp * 0.5)].rehearsal ??= mk.text;

  // Tempo and expression text: the words left over, over or under a staff.
  for (const d of readDirections(staves, words.filter((w) => !used.has(w) && !DYN.test(w.text)), metronomeNotes(mine, tempoHeads, sp), page, { x0, x1, yTop, yBot, firstOnPage: reach.top === -Infinity, lastOnPage: reach.bottom === Infinity })) {
    measures[barOf(d.x + sp)].staves[d.staff].dirs.push(d);
  }

  // Hairpins: two lines opening from a point (crescendo) or closing to one (diminuendo). A piece at
  // the start of a system carries one on from the system before; one running to the end goes on.
  const slants = page.lines
    .filter((l) => {
      const dx = Math.abs(l.x2 - l.x1);
      const dy = Math.abs(l.y2 - l.y1);
      return dx > sp * 2 && dy > 0.05 && dy < dx * 0.25 && inSys((l.x1 + l.x2) / 2, (l.y1 + l.y2) / 2);
    })
    .map((l) => (l.x1 <= l.x2 ? l : { ...l, x1: l.x2, y1: l.y2, x2: l.x1, y2: l.y1 }));
  const pairedSlants = new Set<PdfLine>();
  for (const a of slants)
    for (const b of slants) {
      if (a === b || pairedSlants.has(a) || pairedSlants.has(b)) continue;
      if (Math.abs(a.x1 - b.x1) > sp * 0.4 || Math.abs(a.x2 - b.x2) > sp * 0.4 || Math.sign(a.y2 - a.y1) === Math.sign(b.y2 - b.y1)) continue;
      const gl = Math.abs(a.y1 - b.y1);
      const gr = Math.abs(a.y2 - b.y2);
      if (Math.max(gl, gr) < sp * 0.5 || Math.max(gl, gr) > sp * 3 || Math.abs(gl - gr) < sp * 0.4) continue;
      pairedSlants.add(a);
      pairedSlants.add(b);
      const kind = gl < gr ? 'crescendo' : 'diminuendo';
      const hx0 = Math.min(a.x1, b.x1);
      const hx1 = Math.max(a.x2, b.x2);
      const si = markStaff(staves, (a.y1 + a.y2 + b.y1 + b.y2) / 4);
      const onStaff = si < 0 ? [] : chords.filter((c) => c.heads[0].staff === staves[si]).sort((p, q) => p.x - q.x);
      if (!onStaff.length) {
        unread.hairpins++;
        continue;
      }
      const startsHere = !(kind === 'crescendo' && gl > sp * 0.25) && hx0 > firstNoteX(si) - sp;
      const endsHere = !(kind === 'diminuendo' && gr > sp * 0.25) && hx1 < x1 - sp * 0.6;
      if (startsHere) {
        const from = [...onStaff].reverse().find((c) => c.x <= hx0 + sp * 0.5) ?? onStaff[0];
        from.wedge = kind;
      }
      if (endsHere) {
        const to = [...onStaff].reverse().find((c) => c.x <= hx1 + sp * 0.5) ?? onStaff[0];
        to.wedgeStop = true;
      }
    }

  // Into bars, in time order.
  for (const c of chords) {
    const si = staves.indexOf(c.heads[0].staff);
    measures[barOf(c.x)].staves[si].items.push({ kind: 'chord', ...c });
  }
  for (const r of rests) {
    const si = staves.indexOf(r.staff);
    // The old-style rests of a multi-bar rest are not bars of their own.
    if (!measures[barOf(r.x)].multi) measures[barOf(r.x)].staves[si].items.push({ kind: 'rest', ...r });
  }
  for (const m of measures)
    for (const st of m.staves) {
      st.items.sort((a, b) => a.x - b.x);
      // Two voices: notes at one moment with stems both ways.
      const cs = st.items.filter((i) => i.kind === 'chord') as (Item & { kind: 'chord' })[];
      st.voices2 = cs.some((a) => a.stem && cs.some((b) => b !== a && b.stem && b.up !== a.up && Math.abs(b.x - a.x) < sp * 0.9));
      // Words go on the note or rest they stand over (left-aligned with it), else the bar's first.
      st.dirs = st.dirs.filter((d) => {
        const at = [...st.items].reverse().find((i) => i.x <= d.x + sp * 1.5) ?? st.items[0];
        if (!at) return true;
        (at.dirs ??= []).push(d);
        return false;
      });
    }

  // Tuplets: the number's group (by beam, else the nearest notes under it).
  for (const t of tupletNums) {
    const si = staffAt(staves, t.y);
    if (si < 0) continue;
    const normal = TUPLET_NORMAL[t.n];
    if (!normal) continue;
    const m = measures[barOf(t.x)];
    const items = m.staves[si].items.filter((i) => i.kind === 'rest' || !m.staves[si].voices2 || i.up === t.y < (top(staves[si]) + bottom(staves[si])) / 2);
    if (!items.length) continue;
    // The n items whose middle is nearest the number's x.
    const sorted = [...items].sort((a, b) => a.x - b.x);
    let bestStart = 0;
    let bestD = Infinity;
    for (let i = 0; i + 1 <= sorted.length; i++) {
      // Grow until the group's time is n units of its first item's value.
      const span = sorted.slice(i, i + t.n);
      if (span.length < 2) continue;
      const mid = (span[0].x + span[span.length - 1].x + sp) / 2;
      const d = Math.abs(mid - t.x);
      if (d < bestD) {
        bestD = d;
        bestStart = i;
      }
    }
    if (bestD > sp * 4) continue;
    // Take items until their written length adds to n of the first one's value.
    const unit = ticksOf(sorted[bestStart]);
    let sum = 0;
    const group: Item[] = [];
    for (let i = bestStart; i < sorted.length && sum < unit * t.n - 1; i++) {
      if (sorted[i].tuplet) break;
      group.push(sorted[i]);
      sum += ticksOf(sorted[i]);
    }
    if (Math.abs(sum - unit * t.n) > 1) continue;
    group.forEach((g, i) => (g.tuplet = { actual: t.n, normal, start: i === 0, stop: i === group.length - 1 }));
  }
  return measures;
}

// --- Tempo and expression text ---------------------------------------------------------------------

const MET_SIGNS: Record<MetUnit, string> = { breve: '𝅜', whole: '𝅝', half: '𝅗𝅥', quarter: '♩', eighth: '♪', '16th': '𝅘𝅥𝅯' };
const MET_UNITS = new Map(Object.entries(MET_SIGNS).map(([unit, sign]) => [sign, unit as MetUnit]));
const SIGN = `(?:${Object.values(MET_SIGNS).join('|')})`;
/** Words, then a metronome mark (perhaps in brackets): "Allegro (♩ = 120)", "♩. = 60". */
const METRONOME = new RegExp(`^(.*?)\\s*\\(?\\s*(${SIGN})\\s*(\\.?)\\s*=\\s*(\\d{2,3})\\s*\\)?$`, 'u');

interface MetNote {
  g: PdfGlyph;
  unit: MetUnit;
  dot: boolean;
}

/**
 * The notes of metronome marks: noteheads off the staff with no ledger line (LilyPond's, with a flag
 * and a dot perhaps), and SMuFL's metronome notes (MuseScore's tempo text).
 */
function metronomeNotes(mine: Placed<Sym>[], tempoHeads: Placed<Sym & { k: 'head' }>[], sp: number): MetNote[] {
  const out: MetNote[] = [];
  for (const p of tempoHeads) {
    let unit: MetUnit = p.s.type === 'dw' ? 'breve' : p.s.type === 'w' ? 'whole' : p.s.type === 'h' ? 'half' : 'quarter';
    const flag = mine.find((f) => f.s.k === 'flag' && f.g.x > p.g.x - 1 && f.g.x < p.g.x + p.g.width + sp && Math.abs(f.g.y - p.g.y) < sp * 4);
    if (unit === 'quarter' && flag?.s.k === 'flag') unit = flag.s.beams > 1 ? '16th' : 'eighth';
    const dot = mine.some((d) => d.s.k === 'dot' && d.g.x > p.g.x + p.g.width * 0.8 && d.g.x < p.g.x + p.g.width + sp * 1.5 && Math.abs(d.g.y - p.g.y) < sp * 0.6);
    out.push({ g: p.g, unit, dot });
  }
  for (const p of mine) {
    if (p.s.k !== 'metnote') continue;
    const dot = mine.some((d) => d.s.k === 'metdot' && d.g.x > p.g.x && d.g.x < p.g.x + p.g.width + p.g.size * 0.5 && Math.abs(d.g.y - p.g.y) < p.g.size * 0.3);
    out.push({ g: p.g, unit: p.s.base, dot });
  }
  return out;
}

/**
 * Words over and under the staves of a system that nothing else has read: tempo text (bold, or with a
 * metronome mark), which goes on the top staff, and expression or other text, which goes on the
 * nearest staff. Leaves out the headings over the first system of a page, the footer under the last,
 * and numbers (bar numbers, fingering).
 */
function readDirections(
  staves: Staff[],
  words: Word[],
  notes: MetNote[],
  page: PdfPage,
  area: { x0: number; x1: number; yTop: number; yBot: number; firstOnPage: boolean; lastOnPage: boolean },
): (Dir & { staff: number })[] {
  const sp = staves[0].sp;
  const loose = words.filter((w) => w.x >= area.x0 - sp && w.x1 <= area.x1 + sp * 4 && w.y >= area.yTop && w.y <= area.yBot);
  // A metronome mark's note becomes a word of its own (♩), on the baseline of the "= 120" after it.
  for (const n of notes) {
    const after = loose.find((w) => /^[=\d]/.test(w.text) && Math.abs(w.y - n.g.y) < w.size * 0.6 && w.x > n.g.x && w.x - (n.g.x + n.g.width) < w.size * 1.5);
    if (after) loose.push({ text: MET_SIGNS[n.unit] + (n.dot ? '.' : ''), x: n.g.x, x1: n.g.x + n.g.width, y: after.y, size: after.size, style: 'plain' });
  }
  const signs = new RegExp(`${SIGN}\\.?`, 'gu');
  const centred = (p: Word) => Math.abs((p.x + p.x1) / 2 - page.width / 2) < sp * 3;
  const out: (Dir & { staff: number })[] = [];
  for (const p of phrases(loose)) {
    const mm = METRONOME.exec(p.text);
    // The composer (set right), the title and subtitle (centred, in big type) and the lyricist (set left, high up).
    const high = top(staves[0]) - p.y;
    if (!mm && area.firstOnPage && high > sp && (p.x1 > area.x1 - sp * 1.5 || (centred(p) && p.size > sp * 2.6) || (high > sp * 7 && p.x < area.x0 + sp))) continue;
    if (!mm && area.lastOnPage && p.y > bottom(staves[staves.length - 1]) + sp * 4 && centred(p)) continue;
    const metronome = mm ? { unit: MET_UNITS.get(mm[2]) as MetUnit, dot: !!mm[3], perMinute: Number(mm[4]) } : undefined;
    const text = (mm ? mm[1] : p.text.replace(signs, '')).replace(/\s+/g, ' ').trim();
    if (!metronome && !/\p{L}{2}/u.test(text)) continue;
    let staff = 0;
    if (!metronome && p.style !== 'bold') {
      let best = Infinity;
      staves.forEach((st, i) => {
        const d = p.y < top(st) ? top(st) - p.y : Math.max(0, p.y - p.size * 0.7 - bottom(st));
        if (d < best) {
          best = d;
          staff = i;
        }
      });
    }
    out.push({ x: p.x, text, style: p.style, metronome, below: p.y > bottom(staves[staff]), staff });
  }
  return out;
}

/**
 * A bar one note too long with three like notes in a row is most likely an unmarked triplet
 * (some engravers leave the number off): make those three a triplet.
 */
function inferTriplets(items: Item[], capacity: number): void {
  const total = items.reduce((t, i) => t + ticksOf(i), 0);
  if (total <= capacity || items.some((i) => i.tuplet)) return;
  for (let i = 0; i + 3 <= items.length; i++) {
    const run = items.slice(i, i + 3);
    const d = ticksOf(run[0]);
    if (total - d !== capacity || run.some((r) => ticksOf(r) !== d)) continue;
    run.forEach((r, j) => (r.tuplet = { actual: 3, normal: 2, start: j === 0, stop: j === 2 }));
    return;
  }
}

function clefFrom(s: Sym & { k: 'clef' }, st: Staff, y: number): Clef {
  const line = Math.max(1, Math.min(5, Math.round((bottom(st) - y) / st.sp) + 1));
  return { sign: s.sign, line: s.sign === 'percussion' ? 3 : line, octave: s.octave };
}

/** The top or bottom of a beam (a slanted band) at x. */
function beamAt(b: PdfShape, x: number): [number, number] {
  const pts = b.points;
  const lx = Math.min(...pts.map((p) => p[0]));
  const rx = Math.max(...pts.map((p) => p[0]));
  const tol = Math.max(0.5, (rx - lx) * 0.05);
  const leftYs = pts.filter((p) => p[0] < lx + tol).map((p) => p[1]);
  const rightYs = pts.filter((p) => p[0] > rx - tol).map((p) => p[1]);
  if (!leftYs.length || !rightYs.length) return [b.y, b.y + b.h];
  const t = rx > lx ? Math.max(0, Math.min(1, (x - lx) / (rx - lx))) : 0;
  const yt = Math.min(...leftYs) + (Math.min(...rightYs) - Math.min(...leftYs)) * t;
  const yb = Math.max(...leftYs) + (Math.max(...rightYs) - Math.max(...leftYs)) * t;
  return [yt, yb];
}

/**
 * Hairpins over the whole score, staff by staff: each start gets an end (at the note before the
 * next start, or the staff's last note), and an end with no start (a piece carried on from a system
 * that was not read) is dropped.
 */
function pairHairpins(systems: { measures: Measure[] }[]): void {
  const staffCount = systems[0]?.measures[0]?.staves.length ?? 0;
  for (let si = 0; si < staffCount; si++) {
    let open = false;
    let prev: Chord | null = null;
    for (const sys of systems)
      for (const m of sys.measures)
        for (const it of m.staves[si].items) {
          if (it.kind !== 'chord') continue;
          if (it.wedge && open && prev) prev.wedgeStop = true;
          if (it.wedge) open = true;
          else if (it.wedgeStop && !open) it.wedgeStop = false;
          if (it.wedgeStop) open = false;
          prev = it;
        }
    if (open && prev) prev.wedgeStop = true;
  }
}

// --- MusicXML ---------------------------------------------------------------------------------------

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function toXml(systems: { staves: Staff[]; measures: Measure[] }[], groups: number[][], names: string[], title: TitlePage, warnings: string[]): string {
  const div = TICKS_PER_QUARTER;
  let out = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0">`;
  if (title.title) out += `<work><work-title>${esc(title.title)}</work-title></work>`;
  const creators = (['composer', 'lyricist', 'arranger'] as const).map((k) => (title[k] ? `<creator type="${k}">${esc(title[k])}</creator>` : '')).join('');
  const rights = title.copyright ? `<rights>${esc(title.copyright)}</rights>` : '';
  if (creators || rights) out += `<identification>${creators}${rights}</identification>`;
  for (const k of ['subtitle', 'dedication'] as const) if (title[k]) out += `<credit><credit-type>${k}</credit-type><credit-words>${esc(title[k])}</credit-words></credit>`;
  out += '<part-list>';
  groups.forEach((g, i) => (out += `<score-part id="P${i + 1}"><part-name>${esc(names[i] || (g.length > 1 ? 'Piano' : `Staff ${i + 1}`))}</part-name></score-part>`));
  out += '</part-list>';
  // The whole score's bars, system after system; a multi-bar rest becomes so many empty bars (the
  // first keeps what starts the bar, the last what ends it).
  const all = systems.flatMap((s) =>
    s.measures.flatMap((m) => {
      if (!m.multi) return [m];
      const blank = (): Measure => ({ staves: m.staves.map(emptyBar), key: null, time: null, signs: [], jumps: [] });
      const first: Measure = { ...m, barline: undefined, repeatEnd: false, repeatAfter: false, jumps: [], multi: undefined };
      const last: Measure = { ...blank(), barline: m.barline, repeatEnd: m.repeatEnd, repeatAfter: m.repeatAfter, jumps: m.jumps };
      return [first, ...Array.from({ length: m.multi - 2 }, blank), last];
    }),
  );
  // Endings: a bracket carried on to the next system continues; one that is not ends at its last bar.
  const endings = all.map((m) => (m.ending ? { ...m.ending } : undefined));
  endings.forEach((e, i) => {
    if (!e) return;
    const before = endings[i - 1];
    if (!e.numbers) {
      if (!before?.numbers || before.last) {
        endings[i] = undefined;
        return;
      }
      e.numbers = before.numbers;
    }
    const after = endings[i + 1];
    if (!e.last && !(after && !after.first && (!after.numbers || after.numbers === e.numbers))) e.last = true;
  });
  // Running state per staff: clef; and the key and time.
  let fitted = 0;
  groups.forEach((g, pi) => {
    out += `<part id="P${pi + 1}">`;
    const clefs: (Clef | null)[] = g.map(() => null);
    let key = 0;
    let time = { beats: 4, beatType: 4 } as { beats: number; beatType: number; symbol?: string };
    all.forEach((m, mi) => {
      out += `<measure number="${mi + 1}">`;
      let attrs = '';
      if (mi === 0) attrs += `<divisions>${div}</divisions>`;
      if (m.key !== null && (mi === 0 || m.key !== key)) {
        key = m.key;
        attrs += `<key><fifths>${key}</fifths></key>`;
      } else if (mi === 0) attrs += `<key><fifths>0</fifths></key>`;
      if (m.time && (mi === 0 || m.time.beats !== time.beats || m.time.beatType !== time.beatType || m.time.symbol !== time.symbol)) {
        time = m.time;
        attrs += `<time${time.symbol ? ` symbol="${time.symbol}"` : ''}><beats>${time.beats}</beats><beat-type>${time.beatType}</beat-type></time>`;
      } else if (mi === 0) attrs += `<time><beats>4</beats><beat-type>4</beat-type></time>`;
      if (mi === 0 && g.length > 1) attrs += `<staves>${g.length}</staves>`;
      g.forEach((si, k) => {
        const c = m.staves[si]?.clef;
        const prev = clefs[k];
        const next = c ?? (mi === 0 ? { sign: 'G' as const, line: 2, octave: 0 } : null);
        if (next && (!prev || prev.sign !== next.sign || prev.line !== next.line || prev.octave !== next.octave)) {
          clefs[k] = next;
          attrs += `<clef${g.length > 1 ? ` number="${k + 1}"` : ''}><sign>${next.sign}</sign>${next.sign !== 'percussion' ? `<line>${next.line}</line>` : ''}${next.octave ? `<clef-octave-change>${next.octave}</clef-octave-change>` : ''}</clef>`;
        }
      });
      if (attrs) out += `<attributes>${attrs}</attributes>`;
      // Repeats and endings at the bar's start; segno and coda signs over it (on the top part, as MusicXML has it).
      const ending = endings[mi];
      const repeatStart = m.repeatStart || all[mi - 1]?.repeatAfter;
      const endingNo = ending ? ` number="${ending.numbers}"` : '';
      if (repeatStart || ending?.first) out += `<barline location="left">${repeatStart ? '<bar-style>heavy-light</bar-style>' : ''}${ending?.first ? `<ending${endingNo} type="start">${ending.numbers.replace(/(\d+)$/, '$1.')}</ending>` : ''}${repeatStart ? '<repeat direction="forward"/>' : ''}</barline>`;
      if (pi === 0) for (const sign of m.signs) out += `<direction placement="above"><direction-type><${sign}/></direction-type><sound ${sign}="${sign}"/></direction>`;
      if (pi === 0 && m.rehearsal) out += `<direction placement="above"><direction-type><rehearsal>${esc(m.rehearsal)}</rehearsal></direction-type></direction>`;
      const capacity = Math.round((time.beats * 4 * div) / time.beatType);
      g.forEach((si, k) => {
        const st = m.staves[si];
        const clef = clefs[k] ?? { sign: 'G', line: 2, octave: 0 };
        const voices = st.voices2 ? [1, 2] : [1];
        voices.forEach((v, vi) => {
          if (k > 0 || vi > 0) out += `<backup><duration>${capacity}</duration></backup>`;
          const items = st.items.filter((i) => !st.voices2 || (i.kind === 'chord' ? (i.up ? 1 : 2) : i.y < (top(i.staff) + bottom(i.staff)) / 2 ? 1 : 2) === v);
          const voice = k * 4 + v;
          // Alterations in force in this bar (written accidentals last to the barline).
          const inBar = new Map<number, number>();
          let used = 0;
          inferTriplets(items, capacity);
          const whole = items.length === 1 && items[0].kind === 'rest' && (items[0].base.base === 'w' || items[0].base.base === 'dw') && !items[0].dots;
          const staffTag = g.length > 1 ? `<staff>${k + 1}</staff>` : '';
          if (vi === 0) for (const d of st.dirs) out += directionXml(d, staffTag);
          if (!st.items.length) {
            // Nothing drawn (a hidden staff, or a multi-bar rest): a bar's rest.
            if (vi === 0) out += `<note><rest measure="yes"/><duration>${capacity}</duration><voice>${voice}</voice>${staffTag}</note>`;
            return;
          }
          for (const it of items) {
            for (const d of it.dirs ?? []) out += directionXml(d, staffTag);
            let dur = whole ? capacity : ticksOf(it);
            if (used + dur > capacity) dur = capacity - used;
            if (dur <= 0) {
              fitted++;
              break;
            }
            used += dur;
            out += noteXml(it, dur, voice, g.length > 1 ? k + 1 : 0, clef, key, inBar, whole);
          }
          if (used < capacity && mi > 0) {
            if (used > 0 || items.length) fitted++;
            out += `<note><rest/><duration>${capacity - used}</duration><voice>${voice}</voice>${g.length > 1 ? `<staff>${k + 1}</staff>` : ''}</note>`;
          } else if (used < capacity && mi === 0) {
            // A pickup bar: say so by its length.
            out = out.replace(new RegExp(`<measure number="1">$`), '<measure number="1" implicit="yes">');
            if (used === 0) out += `<note><rest/><duration>${capacity}</duration><voice>${voice}</voice>${g.length > 1 ? `<staff>${k + 1}</staff>` : ''}</note>`;
            else if (k > 0 || vi > 0) out += `<forward><duration>${capacity - used}</duration></forward>`;
          }
        });
      });
      if (pi === 0) for (const jump of m.jumps) out += `<direction placement="above"><direction-type><words>${esc(jump)}</words></direction-type>${jumpSound(jump)}</direction>`;
      const style = m.repeatEnd ? 'light-heavy' : m.barline;
      if (style || m.repeatEnd || ending?.last) out += `<barline location="right">${style ? `<bar-style>${style}</bar-style>` : ''}${ending?.last ? `<ending${endingNo} type="${ending.closed ? 'stop' : 'discontinue'}"/>` : ''}${m.repeatEnd ? '<repeat direction="backward"/>' : ''}</barline>`;
      out += '</measure>';
    });
    out += '</part>';
  });
  if (fitted) warnings.push(`${fitted} bars did not add up to their time signature and were filled with rests or cut short; check them against the PDF.`);
  return out + '</score-partwise>';
}

/** How many quarter notes a metronome mark's beat is. */
const MET_QUARTERS: Record<MetUnit, number> = { breve: 8, whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 };

/** Words over or under a staff, with their style; a metronome mark with its tempo for playback. */
function directionXml(d: Dir, staffTag: string): string {
  const style = d.style === 'bold' ? ' font-weight="bold"' : d.style === 'italic' ? ' font-style="italic"' : '';
  let types = d.text ? `<direction-type><words${style}>${esc(d.text)}</words></direction-type>` : '';
  let sound = '';
  if (d.metronome) {
    const { unit, dot, perMinute } = d.metronome;
    types += `<direction-type><metronome><beat-unit>${unit}</beat-unit>${dot ? '<beat-unit-dot/>' : ''}<per-minute>${perMinute}</per-minute></metronome></direction-type>`;
    sound = `<sound tempo="${Math.round(perMinute * MET_QUARTERS[unit] * (dot ? 1.5 : 1) * 100) / 100}"/>`;
  }
  return `<direction placement="${d.below ? 'below' : 'above'}">${types}${staffTag}${sound}</direction>`;
}

/** The playback meaning of a jump's words. */
function jumpSound(text: string): string {
  if (/^(D\.\s?C\.|Da Capo)/.test(text)) return '<sound dacapo="yes"/>';
  if (/^(D\.\s?S\.|Dal Segno)/.test(text)) return '<sound dalsegno="segno"/>';
  if (/^To Coda/.test(text)) return '<sound tocoda="coda"/>';
  return '<sound fine="yes"/>';
}

const ACCIDENTAL: Record<string, string> = { '-2': 'flat-flat', '-1': 'flat', '0': 'natural', '1': 'sharp', '2': 'double-sharp' };

/** A head's pitch, and its written accidental (which holds to the end of the bar). */
function pitchOf(hd: Head, it: Chord, clef: Clef, key: number, inBar: Map<number, number>): { pitch: string; accidental: string } {
  const dia = bottomLine(clef.sign, clef.line, clef.octave) + hd.pos;
  const step = ((dia % 7) + 7) % 7;
  const octave = Math.floor(dia / 7);
  const written = it.acc.get(hd);
  if (written !== undefined) inBar.set(dia, written);
  const alter = inBar.get(dia) ?? keyAlter(key, step);
  return {
    pitch: `<pitch><step>${STEPS[step]}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch>`,
    accidental: written !== undefined ? `<accidental>${ACCIDENTAL[String(written)]}</accidental>` : '',
  };
}

function noteXml(it: Item, dur: number, voice: number, staffNo: number, clef: Clef, key: number, inBar: Map<number, number>, whole: boolean): string {
  const staffTag = staffNo ? `<staff>${staffNo}</staff>` : '';
  const tup = it.tuplet ? `<time-modification><actual-notes>${it.tuplet.actual}</actual-notes><normal-notes>${it.tuplet.normal}</normal-notes></time-modification>` : '';
  const tupN = it.tuplet && (it.tuplet.start || it.tuplet.stop) ? `<tuplet type="${it.tuplet.start ? 'start' : 'stop'}"/>` : '';
  if (it.kind === 'rest') {
    const type = whole ? '' : `<type>${TYPE_NAME[it.base.base]}</type>${'<dot/>'.repeat(it.dots)}`;
    return `<note><rest${whole ? ' measure="yes"' : ''}/><duration>${dur}</duration><voice>${voice}</voice>${type}${tup}${staffTag}${tupN ? `<notations>${tupN}</notations>` : ''}</note>`;
  }
  const base = baseOfChord(it);
  const heads = [...it.heads].sort((a, b) => a.pos - b.pos);
  const direction = (wedge: string) => `<direction placement="below"><direction-type><wedge type="${wedge}"/></direction-type>${staffTag}</direction>`;
  let s = it.dynamic ? `<direction placement="below"><direction-type><dynamics><${it.dynamic}/></dynamics></direction-type>${staffTag}</direction>` : '';
  if (it.wedge) s += direction(it.wedge);
  // Grace notes: before the note, taking no time.
  for (const g of it.graces ?? [])
    [...g.heads]
      .sort((a, b) => a.pos - b.pos)
      .forEach((hd, i) => {
        const { pitch, accidental } = pitchOf(hd, g, clef, key, inBar);
        s += `<note><grace${g.grace?.slash ? ' slash="yes"' : ''}/>${i > 0 ? '<chord/>' : ''}${pitch}<voice>${voice}</voice><type>${TYPE_NAME[baseOfChord(g)]}</type>${accidental}<stem>${g.up ? 'up' : 'down'}</stem>${staffTag}</note>`;
      });
  heads.forEach((hd, i) => {
    const { pitch, accidental } = pitchOf(hd, it, clef, key, inBar);
    const notations: string[] = [];
    if (i === 0 && tupN) notations.push(tupN);
    if (it.tieStart.has(hd)) notations.push('<tied type="start"/>');
    if (i === 0 && it.slurStart) notations.push('<slur type="start"/>');
    if (i === 0 && it.slurStop) notations.push('<slur type="stop"/>');
    if (i === 0 && it.artics.length) {
      const arts = it.artics.filter((a) => a !== 'fermata').map((a) => (a === 'accent' ? '<accent/>' : a === 'marcato' ? '<strong-accent/>' : `<${a}/>`));
      if (arts.length) notations.push(`<articulations>${arts.join('')}</articulations>`);
      if (it.artics.includes('fermata')) notations.push('<fermata/>');
    }
    const lyrics = i === 0 && it.lyric ? it.lyric.map((t, v) => (t ? `<lyric number="${v + 1}"><text>${esc(t)}</text></lyric>` : '')).join('') : '';
    const harmony = i === 0 && it.chordSymbol ? chordXml(it.chordSymbol) : '';
    s += harmony;
    s += `<note>${i > 0 ? '<chord/>' : ''}${pitch}<duration>${dur}</duration>${it.tieStart.has(hd) ? '<tie type="start"/>' : ''}<voice>${voice}</voice><type>${TYPE_NAME[base]}</type>${'<dot/>'.repeat(it.dots)}${accidental}${tup}<stem>${it.up ? 'up' : 'down'}</stem>${staffTag}${notations.length ? `<notations>${notations.join('')}</notations>` : ''}${lyrics}</note>`;
  });
  if (it.wedgeStop) s += direction('stop');
  return s;
}

/** A chord symbol as MusicXML harmony (root, kind as text, bass). */
function chordXml(text: string): string {
  const m = text.match(/^([A-G])([#b]?)(.*?)(?:\/([A-G])([#b]?))?$/);
  if (!m) return '';
  const alter = (a: string) => (a === '#' ? '<root-alter>1</root-alter>' : a === 'b' ? '<root-alter>-1</root-alter>' : '');
  const bass = m[4] ? `<bass><bass-step>${m[4]}</bass-step>${m[5] === '#' ? '<bass-alter>1</bass-alter>' : m[5] === 'b' ? '<bass-alter>-1</bass-alter>' : ''}</bass>` : '';
  return `<harmony><root><root-step>${m[1]}</root-step>${alter(m[2])}</root><kind text="${esc(m[3])}">${kindOf(m[3])}</kind>${bass}</harmony>`;
}

function kindOf(s: string): string {
  if (/^(m|min)7b5|ø/.test(s)) return 'half-diminished';
  if (/^(dim|°)7/.test(s)) return 'diminished-seventh';
  if (/^(dim|°)/.test(s)) return 'diminished';
  if (/^(aug|\+)/.test(s)) return 'augmented';
  if (/^maj7/.test(s)) return 'major-seventh';
  if (/^(m|min)7/.test(s)) return 'minor-seventh';
  if (/^(m|min)/.test(s)) return 'minor';
  if (/^7/.test(s)) return 'dominant';
  if (/^sus4/.test(s)) return 'suspended-fourth';
  if (/^6/.test(s)) return 'major-sixth';
  return 'major';
}
