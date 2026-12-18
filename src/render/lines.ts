/**
 * Lines and ornaments on the page: ornaments, jazz marks and breath marks as note modifiers;
 * arpeggio lines (VexFlow strokes, joined across the two staves of a piano); trill lines and
 * octave lines, collected while the notes are drawn and drawn at the end, piece by piece across
 * system breaks.
 */
import { Modifier, Ornament, Stroke, type RenderContext, type StaveNote } from './vexflow';
import { eventTicks } from '../model/durations';
import { octaveAbove, octaveSpanAt, octaveSpans, type OctaveSpan } from '../model/lines';
import { barCapacities, capacityAt, lane } from '../model/score';
import type { NoteEvent, OctaveLine, Part, Score, VoiceNo } from '../model/types';
import { VOICES } from '../model/voices';
import { ARTICULATION_GLYPHS, LINE_GLYPHS } from './glyphs';
import type { TextRoom } from './text';
// Drag items: octave and trill lines move up and down by hand.
import { itemKey } from '../model/offsets';
import type { Offset } from '../model/types';
import { closeItem, openItem } from './items';

// --- Modifiers on the note -------------------------------------------------------------------------

const ACCIDENTAL_CODES: Record<number, string> = { [-1]: 'b', 0: 'n', 1: '#' };

/**
 * An ornament over the note that never sinks into the staff: VexFlow places it over the stem tip,
 * which for a low note with its stem up can be inside the staff.
 */
class OverStaff extends Ornament {
  /** Drag items: the tr of a trill line is drawn in the line's group, so it moves with it. */
  item: { key: string; offset?: Offset } | null = null;

  override draw(): void {
    if (this.getPosition() === Modifier.Position.ABOVE) {
      const top = this.checkAttachedNote().checkStave().getYForLine(0) - 7;
      this.setLayoutShiftY(0);
      (this as unknown as { positionElements(): unknown }).positionElements();
      if (this.getY() > top) this.setLayoutShiftY(top - this.getY());
    }
    const ctx = this.item ? this.checkContext() : null;
    if (ctx && this.item) openItem(ctx, this.item.key, this.item.offset);
    super.draw();
    if (ctx) closeItem(ctx);
  }
}

/** The tr of a trill mark or trill line, with its accidental above. */
export function trillOrnament(ev: NoteEvent): Ornament {
  const tr = new OverStaff('tr');
  if (ev.trillStart) tr.item = { key: itemKey('trill', ev.id), offset: ev.offsets?.trill };
  if (ev.trillAlter !== undefined) {
    tr.setUpperAccidental(ACCIDENTAL_CODES[ev.trillAlter]);
    // A small accidental, close over the tr.
    const acc = (tr as unknown as { accidentalUpper?: { setFontSize(size: number): unknown } }).accidentalUpper;
    acc?.setFontSize(tr.fontSizeInPoints * 0.6);
  }
  return tr;
}

/** The tr each trill line starts from, so the wavy line can carry on from it. */
const trillStarts = new WeakMap<StaveNote, Ornament>();

/**
 * A breath mark or caesura: right of the note like a doit (so the bar makes room for it), but
 * lifted to the top of the staff when drawn.
 */
class SideMark extends Ornament {
  constructor(
    glyph: string,
    private lift: number,
  ) {
    super('doit');
    this.setText(glyph);
  }

  override draw(): void {
    const note = this.checkAttachedNote() as StaveNote;
    const stave = note.checkStave();
    const start = note.getModifierStartXY(Modifier.Position.RIGHT, this.checkIndex());
    this.setLayoutShiftY(stave.getYForLine(0) - this.lift - start.y);
    super.draw();
  }
}

const ORNAMENT_MARKS = ['mordent', 'invmordent', 'turn', 'invturn'] as const;

/** Ornaments, jazz marks and breath marks on a note; and the tr of a trill line that starts here. */
export function addLineMarks(ev: NoteEvent, note: StaveNote, stem: 0 | 1 | -1): void {
  if (!ev.pitches.length) return;
  const artics = ev.artics ?? [];
  const below = stem === -1 ? Modifier.Position.BELOW : Modifier.Position.ABOVE;
  for (const mark of ORNAMENT_MARKS) if (artics.includes(mark)) note.addModifier(new OverStaff(ARTICULATION_GLYPHS[mark]).setPosition(below), 0);
  if (ev.trillStart) {
    const tr = trillOrnament(ev);
    trillStarts.set(note, tr);
    note.addModifier(tr, 0);
  }
  if (artics.includes('scoop')) note.addModifier(new Ornament('scoop'), 0);
  if (artics.includes('plop')) note.addModifier(new Ornament('scoop').setText(ARTICULATION_GLYPHS.plop), 0);
  if (artics.includes('fall')) note.addModifier(new Ornament('fall'), 0);
  if (artics.includes('doit')) note.addModifier(new Ornament('doit'), 0);
  if (artics.includes('breath')) note.addModifier(new SideMark(ARTICULATION_GLYPHS.breath, 4), 0);
  if (artics.includes('caesura')) note.addModifier(new SideMark(ARTICULATION_GLYPHS.caesura, -1), 0);
}

// --- Arpeggios -------------------------------------------------------------------------------------

/** What the arpeggio pass needs of a built voice. */
interface LaneLike {
  events: NoteEvent[];
  notes: StaveNote[];
}

const STROKES = { plain: Stroke.Type.ARPEGGIO_DIRECTIONLESS, up: Stroke.Type.ROLL_DOWN, down: Stroke.Type.ROLL_UP } as const;

/**
 * Arpeggio lines for one bar of every staff. A chord on a braced staff whose partner below has an
 * arpeggio of the same kind at the same moment gets one line through both staves. Returns the
 * lower notes of those pairs: they need their staff set before the upper staff is drawn.
 */
export function addArpeggios(score: Score, parts: Part[], m: number, bars: LaneLike[][]): { note: StaveNote; pi: number }[] {
  const cap = capacityAt(score, m);
  const at = bars.map((lanes) =>
    lanes.flatMap((l) => {
      let tick = 0;
      return l.events.map((ev, i) => {
        const here = { ev, note: l.notes[i], tick };
        tick += eventTicks(ev, cap);
        return here;
      });
    }),
  );
  const joined = new Set<StaveNote>();
  const links: { note: StaveNote; pi: number }[] = [];
  bars.forEach((_, pi) => {
    for (const { ev, note, tick } of at[pi]) {
      if (!ev.arpeggio || !ev.pitches.length || joined.has(note)) continue;
      const stroke = new Stroke(STROKES[ev.arpeggio], { allVoices: false });
      const below = parts[pi + 1]?.group && parts[pi + 1].group === parts[pi].group ? at[pi + 1] : undefined;
      const partner = below?.find((b) => b.tick === tick && b.ev.arpeggio === ev.arpeggio && b.ev.pitches.length);
      if (partner) {
        stroke.addEndNote(partner.note);
        joined.add(partner.note);
        links.push({ note: partner.note, pi: pi + 1 });
      }
      note.addModifier(stroke, 0);
    }
  });
  return links;
}

// --- Room ------------------------------------------------------------------------------------------

/** Room above (or below) each staff for the octave lines and trill lines on a system (`spansOf`: a staff's octave lines). */
export function addLineRoom(spansOf: (part: Part) => OctaveSpan[], parts: Part[], first: number, last: number, room: TextRoom): void {
  parts.forEach((part, pi) => {
    const spans = spansOf(part).filter((s) => s.fromBar <= last && s.toBar >= first);
    if (spans.some((s) => octaveAbove(s.kind))) room.above[pi] += 14;
    if (spans.some((s) => !octaveAbove(s.kind))) room.below[pi] += 16;
    const trills = part.measures.slice(first, last + 1).some((m) => VOICES.some((v) => lane(m, v).some((e) => e.trillStart || e.trillEnd)));
    if (trills) room.above[pi] += 10;
  });
}

// --- Lines drawn after the notes -------------------------------------------------------------------

/** Where a note was drawn: the few things the line pass needs. */
export interface LineNote {
  pi: number;
  voiceNo: VoiceNo;
  ev: NoteEvent;
  note: StaveNote;
  ctx: RenderContext;
  systemIdx: number;
  systemNoteStart: number;
  rightEdge: number;
  /** Rests stand in a whole-bar rest's place in the middle of the bar. */
  wholeBar?: boolean;
}

interface Piece {
  ctx: RenderContext;
  systemIdx: number;
  x1: number;
  x2: number;
  top: number;
  bottom: number;
  staffTop: number;
  staffBottom: number;
  systemNoteStart: number;
  rightEdge: number;
}

interface OctaveLineDraw {
  kind: OctaveLine;
  /** Drag items: the event the line starts on (which keeps its hand offset). */
  owner?: NoteEvent;
  pieces: Piece[];
  /** The line has reached its last event. */
  closed: boolean;
  /** Performance: drawn already (see LinePass.flush). */
  drawn?: boolean;
}

interface TrillDraw {
  /** Where the wavy line starts on the first system (after the tr), and its height. */
  x: number;
  y: number;
  /** Height above the staff's top line, for pieces on later systems. */
  rel: number;
  pieces: Piece[];
  /** Drag items: the note the line starts on. */
  owner?: NoteEvent;
  /** Waiting for the next event to know where the line stops. */
  ending: boolean;
  done: boolean;
}

function pieceFor(pieces: Piece[], at: LineNote): Piece {
  let piece = pieces[pieces.length - 1];
  if (!piece || piece.systemIdx !== at.systemIdx) {
    const stave = at.note.checkStave();
    const left = at.note.getAbsoluteX();
    piece = {
      ctx: at.ctx,
      systemIdx: at.systemIdx,
      x1: left,
      x2: left,
      top: stave.getYForLine(0),
      bottom: stave.getYForLine(4),
      staffTop: stave.getYForLine(0),
      staffBottom: stave.getYForLine(4),
      systemNoteStart: at.systemNoteStart,
      rightEdge: at.rightEdge,
    };
    pieces.push(piece);
  }
  return piece;
}

/** Collects octave and trill lines while the bars are drawn; `finish` draws them. */
export class LinePass {
  /** Per staff: event id → index of its octave line. */
  private covered: Map<string, number>[];
  private octaves: OctaveLineDraw[][];
  /** Per staff and voice: the trill lines met so far. */
  private trills = new Map<string, TrillDraw[]>();

  constructor(score: Score, parts: Part[]) {
    this.covered = parts.map(() => new Map());
    this.octaves = parts.map((part, pi) => {
      const spans = octaveSpans(score, part);
      const owners = new Map<string, NoteEvent>();
      const caps = barCapacities(score);
      part.measures.forEach((measure, m) => {
        const cap = caps[m] ?? capacityAt(score, m);
        for (const voice of VOICES) {
          let tick = 0;
          for (const ev of lane(measure, voice)) {
            const span = octaveSpanAt(spans, m, tick);
            if (span && !ev.cue) this.covered[pi].set(ev.id, spans.indexOf(span));
            if (ev.octave) owners.set(ev.id, ev);
            tick += eventTicks(ev, cap);
          }
        }
      });
      return spans.map((s) => ({ kind: s.kind, pieces: [], closed: false, endId: s.endId, owner: owners.get(s.startId) }) as OctaveLineDraw & { endId: string });
    });
  }

  /** Per system and staff: the lowest text drawn under the staff, for lines below to clear. */
  private floors = new Map<string, number>();

  /** The lowest dynamics, pedal mark or lyric under staff `pi` on a system (from SystemText.belowY). */
  floor(systemIdx: number, pi: number, y: number): void {
    if (Number.isFinite(y)) this.floors.set(`${systemIdx}|${pi}`, y);
  }

  // --- Layout quality: the highest ink (slurs included) under the octave lines above a staff on a system.
  private ceilings = new Map<string, number>();

  ceiling(systemIdx: number, pi: number, y: number): void {
    if (Number.isFinite(y)) this.ceilings.set(`${systemIdx}|${pi}`, y);
  }

  /** Called for every note and rest as it is drawn. */
  note(at: LineNote): void {
    this.trillNote(at);
    this.octaveNote(at);
  }

  /** The highest ornament or trill line over a note, so an octave line above can clear it. */
  private markTop(at: LineNote): number {
    let top = Infinity;
    for (const m of at.note.getModifiers()) {
      if (m instanceof Ornament && m.getPosition() === Modifier.Position.ABOVE && Number.isFinite(m.getY())) top = Math.min(top, m.getY() - m.getHeight() - 4);
    }
    for (const [key, list] of this.trills) {
      if (!key.startsWith(`${at.pi}|`)) continue;
      for (const t of list) {
        const piece = t.pieces[t.pieces.length - 1];
        if (piece && piece.systemIdx === at.systemIdx) top = Math.min(top, (t.pieces.length === 1 ? t.y : piece.staffTop + t.rel) - 12);
      }
    }
    return top;
  }

  private octaveNote(at: LineNote): void {
    const i = this.covered[at.pi]?.get(at.ev.id);
    if (i === undefined) return;
    const line = this.octaves[at.pi][i] as OctaveLineDraw & { endId: string };
    const piece = pieceFor(line.pieces, at);
    const note = at.note;
    const right = at.wholeBar ? note.checkStave().getNoteEndX() : note.getNoteHeadEndX() + 4;
    piece.x2 = Math.max(piece.x2, right);
    piece.x1 = Math.min(piece.x1, at.wholeBar ? note.checkStave().getNoteStartX() : note.getAbsoluteX() - 2);
    piece.top = Math.min(piece.top, this.markTop(at));
    if (at.ev.pitches.length) {
      const bb = note.getBoundingBox();
      piece.top = Math.min(piece.top, bb.getY());
      piece.bottom = Math.max(piece.bottom, bb.getY() + bb.getH());
    }
    if (at.ev.id === line.endId) line.closed = true;
  }

  private trillNote(at: LineNote): void {
    const key = `${at.pi}|${at.voiceNo}`;
    const list = this.trills.get(key) ?? [];
    this.trills.set(key, list);
    const open = list.find((t) => !t.done);
    if (open?.ending) {
      // The next event in the voice: the line stops a little before it (on the same system), else at the end of the bar.
      const last = open.pieces[open.pieces.length - 1] as Piece & { barEnd?: number };
      if (last.systemIdx === at.systemIdx) last.x2 = Math.max(last.x2, at.note.getNoteHeadBeginX() - at.note.getMetrics().modLeftPx - 8);
      else last.x2 = Math.max(last.x2, last.barEnd ?? last.x2);
      open.done = true;
    } else if (open) {
      const piece = pieceFor(open.pieces, at);
      piece.x2 = Math.max(piece.x2, at.note.getNoteHeadEndX());
    }
    if (at.ev.trillStart && at.ev.pitches.length) {
      const tr = trillStarts.get(at.note);
      const stave = at.note.checkStave();
      const x = tr ? tr.getX() + tr.getWidth() + 2 : at.note.getNoteHeadEndX() + 4;
      const y = tr ? tr.getY() - 4 : stave.getYForLine(0) - 18;
      const t: TrillDraw = { x, y, rel: y - stave.getYForLine(0), pieces: [], ending: false, done: false, owner: at.ev };
      const piece = pieceFor(t.pieces, at);
      piece.x1 = x;
      piece.x2 = Math.max(x, at.note.getNoteHeadEndX());
      list.push(t);
    }
    const now = list.find((t) => !t.done);
    if (now && at.ev.trillEnd && at.ev.pitches.length) {
      now.ending = true;
      // Until the next event says otherwise: to the end of the bar.
      const last = now.pieces[now.pieces.length - 1];
      last.x2 = Math.max(last.x2, at.note.getNoteHeadEndX() + 10);
      (last as Piece & { barEnd?: number }).barEnd = at.note.checkStave().getNoteEndX() - 4;
    }
  }

  /**
   * No line is waiting to be carried on to the next system: every line begun so far has reached its
   * last event (the engraver may then reuse a system drawn before instead of drawing it again).
   */
  idle(): boolean {
    for (const lines of this.octaves) for (const line of lines) if (line.pieces.length && !line.closed) return false;
    for (const list of this.trills.values()) for (const t of list) if (!t.done) return false;
    return true;
  }

  /** Draw every line, piece by piece. */
  finish(): void {
    this.draw(true);
  }

  /**
   * Performance: draw the lines that have ended (nothing changes them any more). Called after each
   * system, so a system is finished as soon as the lines through it end.
   */
  flush(): void {
    this.draw(false);
  }

  private draw(all: boolean): void {
    this.octaves.forEach((lines, pi) => {
      for (const line of lines) {
        if (!line.pieces.length || line.drawn || !(all || line.closed)) continue;
        line.drawn = true;
        drawOctave(line, (sys) => this.floors.get(`${sys}|${pi}`) ?? -Infinity, (sys) => this.ceilings.get(`${sys}|${pi}`) ?? Infinity);
      }
    });
    for (const [key, list] of this.trills) {
      for (const t of list) if (t.pieces.length && (all || t.done)) drawTrill(t);
      this.trills.set(key, all ? [] : list.filter((t) => !t.done));
    }
  }
}

const LABEL_PT = 22;
const DASH = 5;

function dashed(ctx: RenderContext, x1: number, x2: number, y: number): void {
  for (let x = x1; x < x2; x += DASH * 2) {
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(Math.min(x + DASH, x2), y);
    ctx.stroke();
  }
}

/** "8va" (and so on) at the start of each piece, a dashed line, and a hook at the very end. */
function drawOctave(line: OctaveLineDraw, floor: (systemIdx: number) => number, ceiling: (systemIdx: number) => number = () => Infinity): void {
  const above = octaveAbove(line.kind);
  const last = line.pieces.length - 1;
  line.pieces.forEach((p, i) => {
    const x1 = i === 0 ? p.x1 : p.systemNoteStart - 2;
    const x2 = i < last || !line.closed ? p.rightEdge - 4 : p.x2;
    // Below the staff the line goes under the dynamics, pedal marks and lyrics.
    const y = above ? Math.min(p.staffTop - 18, p.top - 10, ceiling(p.systemIdx) - 6) : Math.max(p.staffBottom + 30, p.bottom + 22, floor(p.systemIdx) + 20);
    const ctx = p.ctx;
    ctx.save();
    if (line.owner) openItem(ctx, itemKey('octave', line.owner.id), line.owner.offsets?.octave);
    ctx.setFont('Bravura', LABEL_PT);
    const label = LINE_GLYPHS[line.kind];
    const w = ctx.measureText(label).width;
    // The label's baseline: above the staff the line runs level with the middle of the numeral.
    ctx.fillText(label, x1, above ? y + 4 : y + 4);
    ctx.setLineWidth(1);
    const from = x1 + w + 3;
    if (x2 > from) dashed(ctx, from, x2, y - 2);
    if (i === last && line.closed) {
      ctx.beginPath();
      ctx.moveTo(x2, y - 2);
      ctx.lineTo(x2, above ? y + 6 : y - 10);
      ctx.stroke();
    }
    if (line.owner) closeItem(ctx);
    ctx.restore();
  });
}

/** The wavy line of a trill, from after the tr to the end of its last note, across system breaks. */
function drawTrill(t: TrillDraw): void {
  const last = t.pieces.length - 1;
  t.pieces.forEach((p, i) => {
    const barEnd = (p as Piece & { barEnd?: number }).barEnd;
    const x1 = i === 0 ? t.x : p.systemNoteStart - 2;
    const x2 = i < last ? p.rightEdge - 4 : t.done ? p.x2 : Math.max(p.x2, barEnd ?? p.x2);
    const y = i === 0 ? t.y : p.staffTop + t.rel;
    if (t.owner) openItem(p.ctx, itemKey('trill', t.owner.id), t.owner.offsets?.trill);
    wavy(p.ctx, x1, x2, y);
    if (t.owner) closeItem(p.ctx);
  });
}

function wavy(ctx: RenderContext, x1: number, x2: number, y: number): void {
  if (x2 - x1 < 6) return;
  ctx.save();
  ctx.setFont('Bravura', 30);
  const glyph = LINE_GLYPHS.wiggle;
  const w = ctx.measureText(glyph).width;
  if (w <= 0) {
    ctx.restore();
    return;
  }
  const n = Math.max(1, Math.floor((x2 - x1) / w));
  ctx.fillText(glyph.repeat(n), x1, y + 4);
  ctx.restore();
}
