/**
 * Glyph names from the fonts pdf.js rebuilds out of a PDF (OpenType with a CFF table, or TrueType).
 * pdf.js re-encodes every glyph to a code of its own (`fontChar`); the rebuilt font's cmap maps that
 * code to a glyph id, and the CFF charset or the post table names the glyph (noteheads.s2, uniE0A4).
 */

function u16(d: Uint8Array, o: number): number {
  return (d[o] << 8) | d[o + 1];
}
function u32(d: Uint8Array, o: number): number {
  return ((d[o] << 24) >>> 0) + ((d[o + 1] << 16) | (d[o + 2] << 8) | d[o + 3]);
}

function tables(d: Uint8Array): Map<string, { off: number; len: number }> {
  const out = new Map<string, { off: number; len: number }>();
  const n = u16(d, 4);
  for (let i = 0; i < n; i++) {
    const o = 12 + i * 16;
    out.set(String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]), { off: u32(d, o + 8), len: u32(d, o + 12) });
  }
  return out;
}

/** Character code → glyph id, from the first cmap subtable of format 4 or 12. */
function readCmap(d: Uint8Array, off: number): Map<number, number> {
  const map = new Map<number, number>();
  const count = u16(d, off + 2);
  for (let i = 0; i < count; i++) {
    const sub = off + u32(d, off + 4 + i * 8 + 4);
    const format = u16(d, sub);
    if (format === 4) {
      const segs = u16(d, sub + 6) / 2;
      const ends = sub + 14;
      const starts = ends + segs * 2 + 2;
      const deltas = starts + segs * 2;
      const ranges = deltas + segs * 2;
      for (let s = 0; s < segs; s++) {
        const end = u16(d, ends + s * 2);
        const start = u16(d, starts + s * 2);
        const delta = u16(d, deltas + s * 2);
        const rangeOff = u16(d, ranges + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let gid: number;
          if (rangeOff === 0) gid = (c + delta) & 0xffff;
          else {
            const at = ranges + s * 2 + rangeOff + (c - start) * 2;
            gid = u16(d, at);
            if (gid) gid = (gid + delta) & 0xffff;
          }
          if (gid) map.set(c, gid);
        }
      }
      return map;
    }
    if (format === 12) {
      const groups = u32(d, sub + 12);
      for (let g = 0; g < groups; g++) {
        const o = sub + 16 + g * 12;
        const start = u32(d, o);
        const end = u32(d, o + 4);
        const gid = u32(d, o + 8);
        for (let c = start; c <= end; c++) map.set(c, gid + c - start);
      }
      return map;
    }
  }
  return map;
}

// --- CFF -------------------------------------------------------------------------------------

/** The CFF standard strings that glyph names in music fonts use (SIDs 0–95); later ones are rare. */
const STANDARD = [
  '.notdef', 'space', 'exclam', 'quotedbl', 'numbersign', 'dollar', 'percent', 'ampersand', 'quoteright', 'parenleft', 'parenright',
  'asterisk', 'plus', 'comma', 'hyphen', 'period', 'slash', 'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine',
  'colon', 'semicolon', 'less', 'equal', 'greater', 'question', 'at',
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''),
  'bracketleft', 'backslash', 'bracketright', 'asciicircum', 'underscore', 'quoteleft',
  ...'abcdefghijklmnopqrstuvwxyz'.split(''),
  'braceleft', 'bar', 'braceright', 'asciitilde',
];
const STANDARD_COUNT = 391;

/** An INDEX: its items' [start, end) offsets and where it ends. */
function readIndex(d: Uint8Array, off: number): { items: [number, number][]; end: number } {
  const count = u16(d, off);
  if (!count) return { items: [], end: off + 2 };
  const size = d[off + 2];
  const at = (i: number) => {
    let v = 0;
    for (let k = 0; k < size; k++) v = v * 256 + d[off + 3 + i * size + k];
    return v;
  };
  const base = off + 2 + (count + 1) * size;
  const items: [number, number][] = [];
  for (let i = 0; i < count; i++) items.push([base + at(i), base + at(i + 1)]);
  return { items, end: base + at(count) };
}

/** The Top DICT's charset offset (operator 15), and whether it is a CID font (operator 12 30). */
function topDict(d: Uint8Array, start: number, end: number): { charset: number; cid: boolean } {
  const stack: number[] = [];
  let charset = 0;
  let cid = false;
  let i = start;
  while (i < end) {
    const b = d[i];
    if (b <= 21) {
      if (b === 12) {
        if (d[i + 1] === 30) cid = true;
        i += 2;
      } else {
        if (b === 15) charset = stack[stack.length - 1] ?? 0;
        i += 1;
      }
      stack.length = 0;
    } else if (b === 28) {
      stack.push(((d[i + 1] << 8) | d[i + 2]) << 16 >> 16);
      i += 3;
    } else if (b === 29) {
      stack.push(u32(d, i + 1) | 0);
      i += 5;
    } else if (b === 30) {
      i++;
      while (i < end) {
        const v = d[i++];
        if ((v & 0x0f) === 0x0f || (v >> 4) === 0x0f) break;
      }
      stack.push(0);
    } else if (b >= 32 && b <= 246) {
      stack.push(b - 139);
      i++;
    } else if (b >= 247 && b <= 250) {
      stack.push((b - 247) * 256 + d[i + 1] + 108);
      i += 2;
    } else if (b >= 251 && b <= 254) {
      stack.push(-(b - 251) * 256 - d[i + 1] - 108);
      i += 2;
    } else i++;
  }
  return { charset, cid };
}

/** Glyph id → name from a CFF table. */
function cffNames(d: Uint8Array, off: number, glyphs: number): string[] {
  const names = Array<string>(glyphs).fill('');
  const header = d[off + 2];
  const nameIdx = readIndex(d, off + header);
  const topIdx = readIndex(d, nameIdx.end);
  const strIdx = readIndex(d, topIdx.end);
  if (!topIdx.items.length) return names;
  const { charset, cid } = topDict(d, topIdx.items[0][0], topIdx.items[0][1]);
  if (cid || charset <= 2) return names;
  const str = (sid: number) => {
    if (sid < STANDARD_COUNT) return STANDARD[sid] ?? '';
    const it = strIdx.items[sid - STANDARD_COUNT];
    return it ? String.fromCharCode(...d.subarray(it[0], it[1])) : '';
  };
  names[0] = '.notdef';
  let p = off + charset;
  const format = d[p++];
  let gid = 1;
  if (format === 0) {
    for (; gid < glyphs; gid++, p += 2) names[gid] = str(u16(d, p));
  } else {
    while (gid < glyphs) {
      const first = u16(d, p);
      const left = format === 1 ? d[p + 2] : u16(d, p + 2);
      p += format === 1 ? 3 : 4;
      for (let k = 0; k <= left && gid < glyphs; k++) names[gid++] = str(first + k);
    }
  }
  // pdf.js writes its own charset starting from the parsed charset's '.notdef', so in fonts it has
  // rebuilt every glyph carries the name of the glyph before it: put the names back in place.
  if (names[1] === '.notdef') return [...names.slice(1), ''];
  return names;
}

/** Glyph id → name from a post table (format 2 only; format 3 has no names). */
function postNames(d: Uint8Array, off: number): string[] {
  if (u32(d, off) !== 0x00020000) return [];
  const count = u16(d, off + 32);
  const indexes: number[] = [];
  for (let i = 0; i < count; i++) indexes.push(u16(d, off + 34 + i * 2));
  const pascal: string[] = [];
  let p = off + 34 + count * 2;
  const max = Math.max(0, ...indexes) - 257;
  for (let i = 0; i <= max; i++) {
    const len = d[p];
    pascal.push(String.fromCharCode(...d.subarray(p + 1, p + 1 + len)));
    p += 1 + len;
  }
  return indexes.map((i) => (i >= 258 ? pascal[i - 258] ?? '' : ''));
}

/** For a font rebuilt by pdf.js: its re-encoded character code → glyph name. Empty when it has no names. */
export function glyphNames(data: Uint8Array): Map<number, string> {
  const out = new Map<number, string>();
  try {
    const t = tables(data);
    const cmap = t.get('cmap');
    if (!cmap) return out;
    const codes = readCmap(data, cmap.off);
    const maxp = t.get('maxp');
    const count = maxp ? u16(data, maxp.off + 4) : 0;
    const cff = t.get('CFF ');
    const post = t.get('post');
    const names = cff ? cffNames(data, cff.off, count) : post ? postNames(data, post.off) : [];
    for (const [code, gid] of codes) if (names[gid]) out.set(code, names[gid]);
  } catch {
    // A font we can't read: no names, the glyph's Unicode may still say what it is.
  }
  return out;
}
