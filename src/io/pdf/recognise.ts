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
import { isMusicFont, symbolOf, type Artic, type HeadType, type Sym } from './symbols';
import { TICKS_PER_QUARTER } from '../../model/durations';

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
}

interface RestItem {
  x: number;
  y: number;
  base: Sym & { k: 'rest' };
  dots: number;
  tuplet?: { actual: number; normal: number; start: boolean; stop: boolean };
  staff: Staff;
}

type Item = ({ kind: 'chord' } & Chord) | ({ kind: 'rest' } & RestItem);

/** How long an item is, in ticks. */
const BASE_TICKS: Record<string, number> = { dw: 8, w: 4, h: 2, q: 1, '8': 0.5, '16': 0.25, '32': 0.125, '64': 0.0625 };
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

const TYPE_NAME: Record<string, string> = { dw: 'breve', w: 'whole', h: 'half', q: 'quarter', '8': 'eighth', '16': '16th', '32': '32nd', '64': '64th' };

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
  staves: { items: Item[]; clef: Clef | null; voices2: boolean }[];
  key: number | null;
  time: { beats: number; beatType: number; symbol?: 'common' | 'cut' } | null;
  barline?: 'light-heavy' | 'light-light';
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
  const systems: { staves: Staff[]; page: number; measures: Measure[] }[] = [];
  let musicGlyphs = 0;
  let noteCount = 0;
  const texts: { page: number; words: Word[] }[] = [];

  pages.forEach((page, pageNo) => {
    const syms: Placed<Sym>[] = [];
    const textGlyphs: PdfGlyph[] = [];
    for (const g of page.glyphs) {
      const s = symbolOf(g);
      if (s) syms.push({ g, s });
      else if (!isMusicFont(g) && g.unicode && g.unicode.trim()) textGlyphs.push(g);
    }
    musicGlyphs += syms.length;
    const words = groupWords(textGlyphs);
    texts.push({ page: pageNo, words });
    const staves = findStaves(page, pageNo);
    if (!staves.length) return;
    const braces = syms.filter((p) => p.s.k === 'brace').map((p) => p.g);
    for (const sys of findSystems(staves, page, braces)) {
      const measures = readSystem(sys, syms, page, words, warnings);
      for (const m of measures) for (const st of m.staves) for (const it of st.items) if (it.kind === 'chord') noteCount += it.heads.length;
      systems.push({ staves: sys, page: pageNo, measures });
    }
  });

  const staveCount = systems.reduce((n, s) => n + s.staves.length, 0);
  const found = { pages: pages.length, staves: staveCount, notes: noteCount, musicGlyphs };
  if (!systems.length) return { musicXml: '', warnings, found };

  // Parts: every system should have the same staves; a brace joins two into one part (piano).
  const shape = systems[0].staves.length;
  const usable = systems.filter((s) => s.staves.length === shape);
  if (usable.length < systems.length) warnings.push(`${systems.length - usable.length} systems with a different number of staves were left out (hidden empty staves are not read yet).`);
  const first = usable[0];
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
  const title = titleOf(texts[0]?.words ?? [], first.staves[0]);

  return { musicXml: toXml(usable, groups, names, title, warnings), warnings, found };
}

// --- Text ------------------------------------------------------------------------------------------

interface Word {
  text: string;
  x: number;
  x1: number;
  y: number;
  size: number;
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
        cur = { text: g.unicode, x: g.x, x1: g.x + g.width, y: g.y, size: g.size };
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
  const out: Word[] = [];
  for (const w of [...words].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const last = out[out.length - 1];
    if (last && Math.abs(last.y - w.y) < 1 && Math.abs(last.size - w.size) < 0.5 && w.x - last.x1 < w.size * 0.8) {
      last.text += ' ' + w.text;
      last.x1 = w.x1;
    } else out.push({ ...w });
  }
  return out;
}

function titleOf(words: Word[], firstStaff: Staff): { title: string; composer: string } {
  const above = phrases(words.filter((w) => w.y < top(firstStaff) - firstStaff.sp * 2));
  if (!above.length) return { title: '', composer: '' };
  const biggest = above.reduce((a, b) => (b.size > a.size ? b : a));
  const right = above.filter((w) => w !== biggest && w.x1 > firstStaff.x1 - 4 * firstStaff.sp && w.y > biggest.y);
  return { title: biggest.text, composer: right[0]?.text ?? '' };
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

function readSystem(staves: Staff[], syms: Placed<Sym>[], page: PdfPage, words: Word[], warnings: string[]): Measure[] {
  const sp = staves[0].sp;
  const x0 = Math.min(...staves.map((s) => s.x0));
  const x1 = Math.max(...staves.map((s) => s.x1));
  const yTop = top(staves[0]) - sp * 10;
  const yBot = bottom(staves[staves.length - 1]) + sp * 10;
  const inSys = (x: number, y: number) => x >= x0 - sp * 3 && x <= x1 + sp && y >= yTop && y <= yBot;
  const mine = syms.filter((p) => inSys(p.g.x, p.g.y));
  const verticals = page.lines.filter((l) => vertical(l) && inSys(l.x1, (l.y1 + l.y2) / 2));
  const shapes = page.shapes.filter((s) => inSys(s.x + s.w / 2, s.y + s.h / 2));

  // Short horizontal lines: ledger lines.
  const ledgers = page.lines.filter((l) => horizontal(l) && Math.abs(l.x2 - l.x1) < sp * 4 && inSys(l.x1, l.y1)).map((l) => ({ y: (l.y1 + l.y2) / 2, x0: Math.min(l.x1, l.x2), x1: Math.max(l.x1, l.x2) }));
  // Noteheads, by staff. Small ones (grace and cue notes) are noted and set aside.
  const heads: Head[] = [];
  let normalSize = 0;
  for (const p of mine) if (p.s.k === 'head') normalSize = Math.max(normalSize, p.g.size);
  let graces = 0;
  for (const p of mine) {
    if (p.s.k !== 'head') continue;
    const si = staffAt(staves, p.g.y);
    if (si < 0) continue;
    const st = staves[si];
    const small = p.g.size < normalSize * 0.8;
    if (small) {
      graces++;
      continue;
    }
    const pos = Math.round((bottom(st) - p.g.y) / (st.sp / 2));
    const w = p.g.width || st.sp * 1.18;
    // Off the staff a note stands on ledger lines; a notehead with none is a tempo mark's (♩ = 108).
    if (pos >= 10 || pos <= -2) {
      const ledgerY = pos >= 10 ? top(st) - st.sp : bottom(st) + st.sp;
      const ledger = ledgers.some((l) => Math.abs(l.y - ledgerY) < st.sp * 0.3 && l.x0 < p.g.x + w && l.x1 > p.g.x);
      if (!ledger) continue;
    }
    heads.push({ x: p.g.x, y: p.g.y, w, type: p.s.type, pos, small, staff: st });
  }
  if (graces) warnings.push(`${graces} small notes (grace or cue notes) were left out.`);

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

  // Barlines: vertical lines running the height of a staff that are not stems.
  const bars: { x: number; thick: boolean }[] = [];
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
  bars.sort((a, b) => a.x - b.x);
  const barXs: { x: number; final: boolean; double: boolean }[] = [];
  for (const b of bars) {
    const last = barXs[barXs.length - 1];
    if (last && b.x - last.x < sp * 1.2) {
      // The same line drawn again (one piece per staff) is not a second line.
      if (b.x - last.x > sp * 0.15) {
        if (b.thick) last.final = true;
        else last.double = true;
      } else if (b.thick) last.final = true;
      last.x = b.x;
      continue;
    }
    barXs.push({ x: b.x, final: b.thick, double: false });
  }
  if (!barXs.length || barXs[barXs.length - 1].x < x1 - sp * 2) barXs.push({ x: x1, final: false, double: false });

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

  // Dots after heads and rests (augmentation dots, not staccato: those are other glyphs).
  const dots = mine.filter((p) => p.s.k === 'dot').map((p) => p.g);
  const usedDots = new Set<PdfGlyph>();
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
    for (const c of chords)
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

  // Tuplet numbers: over or under a group of notes.
  const tupletNums: { x: number; y: number; n: number }[] = [];
  for (const p of mine) if (p.s.k === 'tuplet') tupletNums.push({ x: p.g.x + p.g.width / 2, y: p.g.y, n: p.s.n });
  const hLines = page.lines.filter((l) => horizontal(l) && inSys(l.x1, l.y1));
  for (const w of words) {
    if (!/^[2-9]$/.test(w.text) || !inSys(w.x, w.y)) continue;
    const cx = (w.x + w.x1) / 2;
    // Not a bar number (over the start of the system) or a fingering: a tuplet number sits in a
    // bracket or over a beam.
    if (cx < x0 + sp * 6) continue;
    // Nor the raised part of a chord symbol ("A" then a smaller "5").
    if (words.some((o) => /[A-Za-z]/.test(o.text) && o.x1 <= w.x + 1 && o.x1 > w.x - sp * 1.5 && Math.abs(o.y - w.y) < sp * 1.5)) continue;
    const bracket = hLines.some((l) => Math.abs(l.y1 - (w.y - w.size * 0.35)) < sp * 1.2 && Math.min(l.x1, l.x2) < cx + sp * 4 && Math.max(l.x1, l.x2) > cx - sp * 4 && Math.abs(l.x2 - l.x1) < sp * 12);
    const beam = beams.some((b) => b.x < cx && b.x + b.w > cx && Math.abs(b.y + b.h / 2 - w.y) < sp * 3);
    if (bracket || beam) tupletNums.push({ x: cx, y: w.y, n: Number(w.text) });
  }

  // Everything else by staff and bar.
  const measures: Measure[] = barXs.map(() => ({ staves: staves.map(() => ({ items: [] as Item[], clef: null as Clef | null, voices2: false })), key: null, time: null }));
  const barOf = (x: number) => {
    const i = barXs.findIndex((b) => x < b.x);
    return i < 0 ? barXs.length - 1 : i;
  };
  barXs.forEach((b, i) => {
    if (b.final) measures[i].barline = 'light-heavy';
    else if (b.double) measures[i].barline = 'light-light';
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
    const digits = mine.filter((p) => p.s.k === 'digit' && Math.abs(p.g.y - mid) < st.sp * 3 && staffAt(staves, p.g.y) === si && p.g.size >= normalSize * 0.8);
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
      const upper = g.filter((d) => d.g.y < mid).sort((a, b) => a.g.x - b.g.x);
      const lower = g.filter((d) => d.g.y >= mid).sort((a, b) => a.g.x - b.g.x);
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
    const si = staffAt(staves, d.y);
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
    const lyricRows = rows.filter((r) => r.filter((w) => w.text !== '-' && nearestChord((w.x + w.x1) / 2, si, st.sp * 2.5)).length >= 2 && !r.every((w) => DYN.test(w.text)));
    lyricRows.slice(0, 5).forEach((row, verse) => {
      for (const w of row) {
        if (/^[-–—_]+$/.test(w.text)) continue;
        const c = nearestChord((w.x + w.x1) / 2, si, st.sp * 2.5);
        if (!c) continue;
        (c.lyric ??= [])[verse] = w.text;
      }
    });
    const prevBottom = si > 0 ? bottom(staves[si - 1]) : top(st) - st.sp * 12;
    const above = words.filter((w) => w.y < top(st) - st.sp * 0.5 && w.y > prevBottom + st.sp && /^[A-G][#b♯♭]?(m|maj|min|dim|aug|sus|add|°|ø|\+)?[0-9]*(\(?[#b♯♭]?[0-9]+\)?)*(\/[A-G][#b♯♭]?)?$/.test(w.text));
    for (const w of above) {
      const c = nearestChord(w.x + st.sp * 0.6, si, st.sp * 2.5);
      if (c && !c.chordSymbol) c.chordSymbol = w.text.replace('♯', '#').replace('♭', 'b');
    }
  }

  // Into bars, in time order.
  for (const c of chords) {
    const si = staves.indexOf(c.heads[0].staff);
    measures[barOf(c.x)].staves[si].items.push({ kind: 'chord', ...c });
  }
  for (const r of rests) {
    const si = staves.indexOf(r.staff);
    measures[barOf(r.x)].staves[si].items.push({ kind: 'rest', ...r });
  }
  for (const m of measures)
    for (const st of m.staves) {
      st.items.sort((a, b) => a.x - b.x);
      // Two voices: notes at one moment with stems both ways.
      const cs = st.items.filter((i) => i.kind === 'chord') as (Item & { kind: 'chord' })[];
      st.voices2 = cs.some((a) => a.stem && cs.some((b) => b !== a && b.stem && b.up !== a.up && Math.abs(b.x - a.x) < sp * 0.9));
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

// --- MusicXML ---------------------------------------------------------------------------------------

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function toXml(systems: { staves: Staff[]; measures: Measure[] }[], groups: number[][], names: string[], title: { title: string; composer: string }, warnings: string[]): string {
  const div = TICKS_PER_QUARTER;
  let out = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="4.0">`;
  if (title.title) out += `<work><work-title>${esc(title.title)}</work-title></work>`;
  if (title.composer) out += `<identification><creator type="composer">${esc(title.composer)}</creator></identification>`;
  out += '<part-list>';
  groups.forEach((g, i) => (out += `<score-part id="P${i + 1}"><part-name>${esc(names[i] || (g.length > 1 ? 'Piano' : `Staff ${i + 1}`))}</part-name></score-part>`));
  out += '</part-list>';
  // The whole score's bars, system after system.
  const all = systems.flatMap((s) => s.measures);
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
          for (const it of items) {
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
      if (m.barline) out += `<barline location="right"><bar-style>${m.barline}</bar-style></barline>`;
      out += '</measure>';
    });
    out += '</part>';
  });
  if (fitted) warnings.push(`${fitted} bars did not add up to their time signature and were filled with rests or cut short; check them against the PDF.`);
  return out + '</score-partwise>';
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
  const bl = bottomLine(clef.sign, clef.line, clef.octave);
  const heads = [...it.heads].sort((a, b) => a.pos - b.pos);
  let s = '';
  heads.forEach((hd, i) => {
    const dia = bl + hd.pos;
    const step = ((dia % 7) + 7) % 7;
    const octave = Math.floor(dia / 7);
    const written = it.acc.get(hd);
    if (written !== undefined) inBar.set(dia, written);
    const alter = inBar.get(dia) ?? keyAlter(key, step);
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
    if (i === 0 && it.dynamic) notations.push(`<dynamics><${it.dynamic}/></dynamics>`);
    const lyrics = i === 0 && it.lyric ? it.lyric.map((t, v) => (t ? `<lyric number="${v + 1}"><text>${esc(t)}</text></lyric>` : '')).join('') : '';
    const harmony = i === 0 && it.chordSymbol ? chordXml(it.chordSymbol) : '';
    s += harmony;
    s += `<note>${i > 0 ? '<chord/>' : ''}<pitch><step>${STEPS[step]}</step>${alter ? `<alter>${alter}</alter>` : ''}<octave>${octave}</octave></pitch><duration>${dur}</duration>${it.tieStart.has(hd) ? '<tie type="start"/>' : ''}<voice>${voice}</voice><type>${TYPE_NAME[base]}</type>${'<dot/>'.repeat(it.dots)}${written !== undefined ? `<accidental>${{ '-2': 'flat-flat', '-1': 'flat', '0': 'natural', '1': 'sharp', '2': 'double-sharp' }[String(written)]}</accidental>` : ''}${tup}<stem>${it.up ? 'up' : 'down'}</stem>${staffTag}${notations.length ? `<notations>${notations.join('')}</notations>` : ''}${lyrics}</note>`;
  });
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
