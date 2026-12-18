/**
 * Spanners: ties, slurs, hairpins and glissandi, which run from one note to a later one, possibly across a
 * system break. Dynamics are drawn here too, since a hairpin starts or stops beside one.
 */
import { Curve, type RenderContext, type StaveNote, StaveTie } from 'vexflow/bravura';
import { samePitch } from '../model/pitch';
import type { GlissStyle, HairpinKind, NoteEvent, Pitch, VoiceNo } from '../model/types';
import { DYNAMIC_GLYPHS } from './glyphs';
// Drag items: dynamics, hairpins and slurs can be moved by hand.
import { itemKey } from '../model/offsets';
import type { ItemOffsets } from '../model/types';
import { closeItem, drawHandle, openItem, shifted, SPACE } from './items';

interface OpenTie {
  note: StaveNote;
  pitches: Pitch[];
  systemIdx: number;
  ctx: RenderContext;
}

interface OpenSlur {
  note: StaveNote;
  systemIdx: number;
  ctx: RenderContext;
  above: boolean;
  side?: 'up' | 'down';
  /** One piece per system the slur has reached so far, drawn when it ends (so it knows which side to take). */
  pieces: SlurPiece[];
  /** Drag items: the note it starts on (which keeps its hand offsets). */
  ev: NoteEvent;
}

/** The part of a slur on one system: how far the notes under it reach up and down, and where the system ends. */
interface SlurPiece {
  ctx: RenderContext;
  systemIdx: number;
  start: number;
  edge: number;
  top: number;
  bottom: number;
}

interface OpenHairpin {
  kind: HairpinKind;
  x: number;
  y: number;
  systemIdx: number;
  ctx: RenderContext;
  /** Right edge of the system it is on now, where it is cut if it carries on below. */
  edge: number;
  /** The pieces already cut at a system break, drawn once the hairpin ends and the number of pieces is known. */
  done: HairpinPiece[];
  /** Drag items: the note it starts on (which keeps its hand offsets). */
  ev?: NoteEvent;
}

/** One piece of a hairpin on one system. */
export interface HairpinPiece {
  ctx: RenderContext;
  x1: number;
  x2: number;
  y: number;
}

interface OpenGliss {
  style: GlissStyle;
  x: number;
  y: number;
  /** Height of the start above the staff's top line, to aim at when the line is cut at a system break. */
  rel: number;
  systemIdx: number;
  ctx: RenderContext;
  edge: number;
}

/** The spanners of one voice of one staff that are still waiting for their last note. */
export interface OpenSpanners {
  tie: OpenTie | null;
  slur: OpenSlur | null;
  hairpin: OpenHairpin | null;
  gliss: OpenGliss | null;
}

export function noSpanners(): OpenSpanners {
  return { tie: null, slur: null, hairpin: null, gliss: null };
}

/** Where a note was drawn, and the context the marks around it need. */
export interface DrawnNote {
  ev: NoteEvent;
  note: StaveNote;
  ctx: RenderContext;
  systemIdx: number;
  voiceNo: VoiceNo;
  /** More than one voice shares the staff (stems up for voices 1 and 3, down for 2 and 4). */
  split: boolean;
  /** The line under the staff that this voice's dynamics and hairpins sit on (see `voiceMarkOffset`). */
  markY: number;
  /** Where notes begin on this system: a hairpin carried over from the system above resumes here. */
  systemNoteStart: number;
  /** Right edge of the system: a hairpin that carries on to the next system is cut here. */
  rightEdge: number;
}

function sharedIndexes(a: Pitch[], b: Pitch[]): { first: number[]; last: number[] } {
  const first: number[] = [];
  const last: number[] = [];
  a.forEach((p, i) => {
    const j = b.findIndex((q) => samePitch(p, q));
    if (j >= 0) {
      first.push(i);
      last.push(j);
    }
  });
  return { first, last };
}

/**
 * Where a slur attaches and how high it arches. With every stem up it sits under the noteheads.
 * If any note beneath it has its stem down it goes above instead, touching the stem tip of an
 * up-stem end note and the head of a down-stem one, so it never runs through a stem.
 */
function slurShape(from: StaveNote | undefined, to: StaveNote | undefined, above: boolean, side?: 'up' | 'down') {
  const span = from && to ? Math.abs(to.getAbsoluteX() - from.getAbsoluteX()) : 60;
  const arch = Math.max(10, Math.min(28, 8 + span * 0.07));
  const cps = [
    { x: 0, y: arch },
    { x: 0, y: arch },
  ];
  // Stems all point one way in a voice that shares its staff, so the slur sits at their tips.
  if (side) return { cps, openingDirection: side };
  if (!above) return { cps };
  const attach = (note: StaveNote | undefined) =>
    note && note.getStemDirection() === 1 ? Curve.Position.NEAR_TOP : Curve.Position.NEAR_HEAD;
  // VexFlow arches away from the stem of the last note it is given; flip that when the stem points up.
  const lead = to ?? from;
  return { cps, position: attach(from ?? to), positionEnd: attach(to ?? from), invert: lead?.getStemDirection() === 1 };
}

/** Two lines that open (crescendo) or close (diminuendo). `a` and `b` say how far along the whole hairpin each end is. */
function drawWedge(ctx: RenderContext, kind: HairpinKind, x1: number, x2: number, y: number, a: number, b: number, y2 = y): void {
  if (x2 - x1 < 6) return;
  const gape = (along: number) => (kind === 'cresc' ? along : 1 - along) * 5.5;
  ctx.save();
  ctx.setLineWidth(1.2);
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(x1, y + side * gape(a));
    ctx.lineTo(x2, y2 + side * gape(b));
    ctx.stroke();
  }
  ctx.restore();
}

function drawTie(open: OpenTie, at: DrawnNote): void {
  const { first, last } = sharedIndexes(open.pitches, at.ev.pitches);
  if (!first.length) return;
  // A voice sharing the staff ties on the outside: voices 1 and 3 over the notes, 2 and 4 under them.
  const tie = (t: StaveTie) => (at.split ? t.setDirection(at.voiceNo % 2 === 1 ? -1 : 1) : t);
  if (open.systemIdx === at.systemIdx) {
    tie(new StaveTie({ firstNote: open.note, lastNote: at.note, firstIndexes: first, lastIndexes: last }))
      .setContext(at.ctx)
      .draw();
  } else {
    tie(new StaveTie({ firstNote: open.note, lastNote: null, firstIndexes: first, lastIndexes: first }))
      .setContext(open.ctx)
      .draw();
    tie(new StaveTie({ firstNote: null, lastNote: at.note, firstIndexes: last, lastIndexes: last }))
      .setContext(at.ctx)
      .draw();
  }
}

/**
 * How far along the whole hairpin each of its `count` pieces starts and ends: a hairpin cut by
 * system breaks opens (or closes) evenly across its pieces, so the middle ones are part-open at both ends.
 */
export function hairpinFractions(count: number): [number, number][] {
  const n = Math.max(1, Math.floor(count));
  return Array.from({ length: n }, (_, i) => [i / n, (i + 1) / n]);
}

/**
 * Draw a hairpin's pieces, one per system, together. Drag items: the whole hairpin moves by its
 * `hairpin` offset; `hairpinStart` and `hairpinEnd` move its first and last ends.
 */
function drawHairpinPieces(kind: HairpinKind, pieces: HairpinPiece[], owner?: NoteEvent): void {
  const along = hairpinFractions(pieces.length);
  const off: ItemOffsets = owner?.offsets ?? {};
  const key = owner ? itemKey('hairpin', owner.id) : null;
  const last = pieces.length - 1;
  pieces.forEach((p, i) => {
    const start = i === 0 ? shifted(p.x1, p.y, off.hairpinStart) : { x: p.x1, y: p.y };
    const end = i === last ? shifted(p.x2, p.y, off.hairpinEnd) : { x: p.x2, y: p.y };
    if (key) openItem(p.ctx, key, off.hairpin);
    drawWedge(p.ctx, kind, start.x, end.x, start.y, along[i][0], along[i][1], end.y);
    if (key) {
      if (i === 0) drawHandle(p.ctx, key, 'hairpinStart', start.x, start.y);
      if (i === last) drawHandle(p.ctx, key, 'hairpinEnd', end.x, end.y);
      closeItem(p.ctx);
    }
  });
}

/**
 * A hairpin still open when its voice reaches a new system: the piece on the system above runs to
 * its right edge, and the hairpin carries on from where notes begin on this one. Called for rests too,
 * so a system of rests in the middle still gets its piece.
 */
function carryHairpin(open: OpenSpanners, at: DrawnNote): void {
  const h = open.hairpin;
  if (!h || h.systemIdx === at.systemIdx) return;
  h.done.push({ ctx: h.ctx, x1: h.x, x2: h.edge - 4, y: h.y - 5 });
  Object.assign(h, { x: at.systemNoteStart, y: at.markY, systemIdx: at.systemIdx, ctx: at.ctx, edge: at.rightEdge });
}

/** A dynamic centred under the note, and hairpins that end or start beside it. */
function drawDynamicsAndHairpins(open: OpenSpanners, at: DrawnNote): void {
  const { ev, note, ctx, markY } = at;
  const headLeft = note.getNoteHeadBeginX();
  const headRight = note.getNoteHeadEndX();
  const centre = (headLeft + headRight) / 2;
  let dynamicWidth = 0;
  if (ev.dynamic) {
    ctx.save();
    ctx.setFont('Bravura', 20);
    const glyph = DYNAMIC_GLYPHS[ev.dynamic];
    dynamicWidth = ctx.measureText(glyph).width;
    openItem(ctx, itemKey('dynamic', ev.id), ev.offsets?.dynamic);
    ctx.fillText(glyph, centre - dynamicWidth / 2, markY);
    closeItem(ctx);
    ctx.restore();
  }
  const from = open.hairpin;
  if (ev.hairpinEnd && from) {
    const stop = ev.dynamic ? centre - dynamicWidth / 2 - 5 : headRight;
    // carryHairpin has already moved the open end onto this system.
    drawHairpinPieces(from.kind, [...from.done, { ctx, x1: from.x, x2: stop, y: from.y - 5 }], from.ev);
    open.hairpin = null;
  }
  if (ev.hairpinStart) {
    const start = ev.dynamic ? centre + dynamicWidth / 2 + 5 : headLeft;
    open.hairpin = { kind: ev.hairpinStart, x: start, y: markY, systemIdx: at.systemIdx, ctx, edge: at.rightEdge, done: [], ev };
  }
}

// --- Slurs across system breaks ---

/** How high and low a note reaches, stems included. */
function noteReach(note: StaveNote): { top: number; bottom: number } {
  const ys = note.getYs();
  let top = Math.min(...ys);
  let bottom = Math.max(...ys);
  try {
    if (note.hasStem()) {
      const { topY, baseY } = note.getStemExtents();
      top = Math.min(top, topY, baseY);
      bottom = Math.max(bottom, topY, baseY);
    }
  } catch {
    // No stem drawn (whole notes): the heads are the reach.
  }
  return { top, bottom };
}

/** The piece of a slur on the system this note is on, extended to cover it. */
function slurPieceAt(slur: OpenSlur, at: DrawnNote): SlurPiece {
  let piece = slur.pieces[slur.pieces.length - 1];
  if (!piece || piece.systemIdx !== at.systemIdx) {
    const stave = at.note.checkStave();
    piece = { ctx: at.ctx, systemIdx: at.systemIdx, start: at.systemNoteStart, edge: at.rightEdge, top: stave.getYForLine(0), bottom: stave.getYForLine(4) };
    slur.pieces.push(piece);
  }
  if (at.ev.pitches.length) {
    const r = noteReach(at.note);
    piece.top = Math.min(piece.top, r.top);
    piece.bottom = Math.max(piece.bottom, r.bottom);
  }
  return piece;
}

/**
 * One piece of a slur cut by a system break: a shallow filled arc from (x1, y1) to (x2, y2),
 * arching up (over the notes) or down (under them). Drag items: `lift` moves the arch (down positive).
 */
function drawSlurPiece(ctx: RenderContext, x1: number, y1: number, x2: number, y2: number, up: boolean, lift = 0): { x: number; y: number } | null {
  const len = x2 - x1;
  if (len < 8) return null;
  const dir = up ? -1 : 1;
  const arch = Math.max(6, Math.min(16, len * 0.06));
  const c1 = x1 + len / 4;
  const c2 = x2 - len / 4;
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.bezierCurveTo(c1, y1 + dir * arch * 1.33 + lift, c2, y2 + dir * arch * 1.33 + lift, x2, y2);
  ctx.bezierCurveTo(c2, y2 + dir * (arch * 1.33 - 2.4) + lift, c1, y1 + dir * (arch * 1.33 - 2.4) + lift, x1, y1);
  ctx.fill();
  ctx.restore();
  // The middle of the arc, for its handle.
  return { x: (x1 + x2) / 2, y: (y1 + y2) / 2 + 0.75 * (dir * arch * 1.33 + lift) };
}

/** Draw a slur that crossed at least one system break: a start half, full-width middle pieces, an end half. */
function drawBrokenSlur(slur: OpenSlur, end: DrawnNote): void {
  // With shared voices, voices 1 and 3 arch over their stems (opening down); 2 and 4 hang under; otherwise `above` decides.
  const up = slur.side ? slur.side === 'down' : slur.above;
  const gap = 6;
  const level = (p: SlurPiece) => (up ? p.top - gap - 4 : p.bottom + gap + 4);
  const anchor = (note: StaveNote) => {
    const r = noteReach(note);
    return up ? r.top - gap : r.bottom + gap;
  };
  // Drag items: the ends and the arch can be moved by hand.
  const off: ItemOffsets = slur.ev.offsets ?? {};
  const key = itemKey('slur', slur.ev.id);
  const lift = (off.slurCurve?.dy ?? 0) * SPACE * (4 / 3);
  const last = slur.pieces.length - 1;
  slur.pieces.forEach((p, i) => {
    openItem(p.ctx, key);
    let mid: { x: number; y: number } | null;
    if (i === 0) {
      const y = anchor(slur.note);
      const x = (slur.note.getNoteHeadBeginX() + slur.note.getNoteHeadEndX()) / 2;
      const a = shifted(x, y, off.slurStart);
      mid = drawSlurPiece(p.ctx, a.x, a.y, p.edge - 2, up ? Math.min(y, level(p)) : Math.max(y, level(p)), up, lift);
      drawHandle(p.ctx, key, 'slurStart', a.x, a.y);
    } else if (i === last) {
      const y = anchor(end.note);
      const x = (end.note.getNoteHeadBeginX() + end.note.getNoteHeadEndX()) / 2;
      const b = shifted(x, y, off.slurEnd);
      mid = drawSlurPiece(p.ctx, p.start - 4, up ? Math.min(y, level(p)) : Math.max(y, level(p)), b.x, b.y, up, lift);
      drawHandle(p.ctx, key, 'slurEnd', b.x, b.y);
    } else mid = drawSlurPiece(p.ctx, p.start - 4, level(p), p.edge - 2, level(p), up, lift);
    if (mid && i === 0) drawHandle(p.ctx, key, 'slurCurve', mid.x, mid.y, Math.max(12, (p.edge - p.start) * 0.3), 10);
    closeItem(p.ctx);
  });
}

/**
 * Drag items: a slur whose ends and arch can be moved by hand. The ends move by their offsets; the
 * arch's control points move by 4/3 of `slurCurve`, so its middle follows the pointer.
 */
class HandSlur extends Curve {
  constructor(
    from: StaveNote,
    to: StaveNote,
    options: ConstructorParameters<typeof Curve>[2],
    private hand: ItemOffsets,
    private key: string,
  ) {
    super(from, to, options);
  }

  override renderCurve(params: Parameters<Curve['renderCurve']>[0]): void {
    const ctx = this.checkContext();
    type P = { x: number; y: number };
    const pts = (this as unknown as { getBezierPoints(p: typeof params): { first: P; last: P; cps: P[]; thicknessCps: P[] } }).getBezierPoints(params);
    const { slurStart: s, slurEnd: e, slurCurve: c } = this.hand;
    const move = (p: P, o?: { dx: number; dy: number }, k = 1) => {
      if (!o) return;
      p.x += o.dx * SPACE * k;
      p.y += o.dy * SPACE * k;
    };
    move(pts.first, s);
    move(pts.cps[0], s);
    move(pts.thicknessCps[1], s);
    move(pts.last, e);
    move(pts.cps[1], e);
    move(pts.thicknessCps[0], e);
    if (c) for (const p of [...pts.cps, ...pts.thicknessCps]) p.y += c.dy * SPACE * (4 / 3);
    const { first, last, cps, thicknessCps } = pts;
    openItem(ctx, this.key);
    ctx.beginPath();
    ctx.moveTo(first.x, first.y);
    ctx.bezierCurveTo(cps[0].x, cps[0].y, cps[1].x, cps[1].y, last.x, last.y);
    ctx.bezierCurveTo(thicknessCps[0].x, thicknessCps[0].y, thicknessCps[1].x, thicknessCps[1].y, first.x, first.y);
    ctx.stroke();
    ctx.closePath();
    ctx.fill();
    // Handles: the two ends, and the middle of the arch (where the cubic is at t = 0.5).
    drawHandle(ctx, this.key, 'slurStart', first.x, first.y);
    drawHandle(ctx, this.key, 'slurEnd', last.x, last.y);
    const midX = 0.125 * (first.x + last.x) + 0.375 * (cps[0].x + cps[1].x);
    const midY = 0.125 * (first.y + last.y) + 0.375 * (cps[0].y + cps[1].y);
    drawHandle(ctx, this.key, 'slurCurve', midX, midY, Math.max(12, (last.x - first.x) * 0.4), 10);
    closeItem(ctx);
  }
}

/** A slur on one system is a VexFlow curve; one that crosses system breaks is drawn piece by piece. */
function drawSlurs(open: OpenSpanners, at: DrawnNote): void {
  const { ev, note, ctx, systemIdx } = at;
  const stemDown = note.getStemDirection() === -1;
  // With shared voices, slurs of voices 1 and 3 arch over the stems and those of 2 and 4 hang under them.
  const side = at.split ? (at.voiceNo % 2 === 1 ? 'down' : 'up') : undefined;
  const from = open.slur;
  if (from && stemDown) from.above = true;
  if (from && side) from.side = side;
  if (ev.slurEnd && from) {
    if (from.systemIdx === systemIdx) {
      new HandSlur(from.note, note, slurShape(from.note, note, from.above, from.side), from.ev.offsets ?? {}, itemKey('slur', from.ev.id)).setContext(ctx).draw();
    } else drawBrokenSlur(from, at);
    open.slur = null;
  }
  if (ev.slurStart) {
    open.slur = { note, systemIdx, ctx, above: stemDown, side, pieces: [], ev };
    slurPieceAt(open.slur, at);
  }
}

// --- Glissando ---

/** Lowest y (highest on the page) of a note's heads, and the top line of its staff. */
function topHead(note: StaveNote): { y: number; staffTop: number } {
  return { y: Math.min(...note.getYs()), staffTop: note.checkStave().getYForLine(0) };
}

/**
 * One glissando line from (x1, y1) to (x2, y2): straight with "gliss." along it when there is room,
 * or wavy. `label` is false for the second half of a line cut by a system break.
 */
function drawGlissLine(ctx: RenderContext, style: GlissStyle, x1: number, y1: number, x2: number, y2: number, label: boolean): void {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.hypot(dx, dy);
  if (dx < 4) return;
  const ux = dx / len;
  const uy = dy / len;
  ctx.save();
  ctx.setLineWidth(style === 'wavy' ? 1.1 : 1.3);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  if (style === 'wavy') {
    // A zigzag of short smooth waves along the line, about 7px long and 2.4px high.
    const waves = Math.max(1, Math.round(len / 7));
    const step = len / waves;
    for (let i = 0; i < waves; i++) {
      const a = i * step;
      const side = i % 2 ? -1 : 1;
      const cx = x1 + ux * (a + step / 2) - uy * side * 4.8;
      const cy = y1 + uy * (a + step / 2) + ux * side * 4.8;
      ctx.quadraticCurveTo(cx, cy, x1 + ux * (a + step), y1 + uy * (a + step));
    }
  } else ctx.lineTo(x2, y2);
  ctx.stroke();
  ctx.restore();
  if (style !== 'straight' || !label) return;
  // "gliss." sits centred above the line, turned to follow it, when the line is long enough to hold it.
  ctx.save();
  ctx.setFont('Academico', 10, 'normal', 'italic');
  const w = ctx.measureText('gliss.').width;
  if (len < w + 14) {
    ctx.restore();
    return;
  }
  const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  ctx.openRotation(angle, mx, my);
  ctx.fillText('gliss.', mx - w / 2, my - 3.5);
  ctx.closeRotation();
  ctx.restore();
}

/** A glissando runs from the right of the first (top) notehead to the left of the next note's head and accidentals. */
function drawGliss(open: OpenSpanners, at: DrawnNote): void {
  const from = open.gliss;
  open.gliss = null;
  const { ev, note, ctx, systemIdx } = at;
  if (from && ev.pitches.length) {
    const head = topHead(note);
    const x2 = note.getNoteHeadBeginX() - note.getMetrics().modLeftPx - 3;
    if (from.systemIdx === systemIdx) drawGlissLine(ctx, from.style, from.x, from.y, x2, head.y, true);
    else {
      // Cut at the break: each half aims halfway between the two notes, measured from its own staff.
      const mid = (from.rel + (head.y - head.staffTop)) / 2;
      drawGlissLine(from.ctx, from.style, from.x, from.y, from.edge - 4, from.y - from.rel + mid, true);
      drawGlissLine(ctx, from.style, at.systemNoteStart - 2, head.staffTop + mid, x2, head.y, false);
    }
  }
  if (ev.gliss && ev.pitches.length) {
    const head = topHead(note);
    const x = note.getNoteHeadEndX() + 4 + (ev.dots ? 3 + 4 * ev.dots : 0);
    open.gliss = { style: ev.gliss, x, y: head.y, rel: head.y - head.staffTop, systemIdx, ctx, edge: at.rightEdge };
  }
}

/** Draw whatever ends at this note or rest, and remember whatever starts here. */
export function drawSpanners(open: OpenSpanners, at: DrawnNote): void {
  const rest = at.ev.pitches.length === 0;
  if (open.tie && !rest) drawTie(open.tie, at);
  open.tie = at.ev.tie && !rest ? { note: at.note, pitches: at.ev.pitches, systemIdx: at.systemIdx, ctx: at.ctx } : null;
  drawGliss(open, at);
  // Hairpins and slurs that run on across a system break pick up the new system here, rests included.
  carryHairpin(open, at);
  if (open.slur) slurPieceAt(open.slur, at);
  if (rest) return;
  drawDynamicsAndHairpins(open, at);
  drawSlurs(open, at);
}
