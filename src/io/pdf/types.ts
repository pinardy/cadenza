/**
 * Importing PDFs exported from notation software: what is read off a page.
 * Coordinates are PDF points from the top left of the page, y going down.
 */

export interface PdfGlyph {
  x: number;
  y: number;
  /** Font size in points (the em). */
  size: number;
  /** The font's name without its subset prefix (ABCDEF+Bravura → Bravura). */
  font: string;
  /** The glyph's name in the font, when the font has names (CFF charset, TrueType post). */
  name: string | null;
  /** The text the PDF says the glyph stands for (its ToUnicode), or ''. */
  unicode: string;
  /** How far the glyph advances, in points. */
  width: number;
}

/** A straight line: a stroked segment, or a thin filled rectangle (staff line, stem, barline). */
export interface PdfLine {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Thickness in points. */
  width: number;
}

/** A filled or stroked shape that is not a thin line: beams, slurs, ties, hairpins, brackets. */
export interface PdfShape {
  /** Bounding box. */
  x: number;
  y: number;
  w: number;
  h: number;
  filled: boolean;
  /** Contains curves (slurs and ties do; beams don't). */
  curved: boolean;
  /** The path's points (ends of its segments, not curve control points), to find a beam's slant. */
  points: [number, number][];
}

export interface PdfPage {
  width: number;
  height: number;
  glyphs: PdfGlyph[];
  lines: PdfLine[];
  shapes: PdfShape[];
}
