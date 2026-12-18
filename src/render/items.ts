/**
 * Drag items on the page: every mark that can be dragged by hand is drawn inside a group named by
 * its item key (`<g class="vf-cz-item" data-item="dynamic:abc">`). A mark moved as a whole gets its
 * hand offset as a translate on that group, after its automatic place was worked out, so the
 * skyline placement stays the default and the offset is relative to it. Lines whose ends move
 * (hairpins, slurs) are drawn with the offsets in their shape, and leave invisible handle boxes
 * (`<rect class="cz-handle" data-item=... data-kind=...>`) where each end and the arch are.
 *
 * Hit testing reads these back from the drawn SVG (see measureItems), so the boxes follow page
 * view, zoom and systems pushed apart without any bookkeeping in the layout.
 */
import type { RenderContext } from 'vexflow/bravura';
import type { Offset, OffsetKind } from '../model/types';

/** Layout units in a staff space: offsets are stored in staff spaces. */
export const SPACE = 10;

/** Open the group of one item; with an offset, the group is moved by it. Close with closeItem. */
export function openItem(ctx: RenderContext, key: string, off?: Offset | null): void {
  // Contexts that keep no groups (test doubles) draw the mark as it is.
  if (typeof ctx.openGroup !== 'function' || typeof ctx.closeGroup !== 'function') return;
  const g = ctx.openGroup('cz-item') as Element | undefined;
  if (!g || typeof g.setAttribute !== 'function') return;
  g.setAttribute('data-item', key);
  if (off && (off.dx || off.dy)) g.setAttribute('transform', `translate(${round(off.dx * SPACE)} ${round(off.dy * SPACE)})`);
}

export function closeItem(ctx: RenderContext): void {
  if (typeof ctx.openGroup !== 'function' || typeof ctx.closeGroup !== 'function') return;
  ctx.closeGroup();
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}

/** An invisible box marking one handle of an item (an end of a hairpin or slur, a slur's arch). */
export function drawHandle(ctx: RenderContext, key: string, kind: OffsetKind, x: number, y: number, w = 8, h = 8): void {
  if (typeof document === 'undefined') return;
  const holder = ctx as unknown as { add?: (el: Element) => void };
  if (typeof holder.add !== 'function') return;
  const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  r.setAttribute('class', 'cz-handle');
  r.setAttribute('data-item', key);
  r.setAttribute('data-kind', kind);
  r.setAttribute('x', String(round(x - w / 2)));
  r.setAttribute('y', String(round(y - h / 2)));
  r.setAttribute('width', String(round(w)));
  r.setAttribute('height', String(round(h)));
  r.setAttribute('fill', 'none');
  r.setAttribute('stroke', 'none');
  r.setAttribute('visibility', 'hidden');
  holder.add(r);
}

/**
 * For export and print: take the invisible handle boxes out and leave each mark's group as plain
 * ink (no item data, no selection class). The offsets themselves stay (they are the groups' transforms).
 */
export function stripItemMarkers(root: ParentNode): void {
  for (const r of Array.from(root.querySelectorAll('rect.cz-handle'))) r.remove();
  for (const g of Array.from(root.querySelectorAll('g.vf-cz-item'))) {
    g.removeAttribute('data-item');
    g.classList.remove('is-selected');
  }
}

/** Shift a point by an offset in spaces. */
export function shifted(x: number, y: number, off?: Offset | null): { x: number; y: number } {
  return off ? { x: x + off.dx * SPACE, y: y + off.dy * SPACE } : { x, y };
}

// --- Reading the items back from the drawn page ---------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where one item was drawn, in layout units of the whole page (multiply by zoom for CSS pixels). */
export interface ItemBox extends Rect {
  key: string;
  /** Its handles (ends of a hairpin or slur, a slur's arch), by kind. */
  handles: Partial<Record<OffsetKind, Rect>>;
}

function union(a: Rect | null, b: Rect): Rect {
  if (!a) return { ...b };
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/**
 * Every item drawn in `host`, measured on screen and turned into layout units (`zoom` CSS pixels
 * to a unit). A slur is picked by its arch, not its whole box, so notes under it stay easy to tap.
 */
export function measureItems(host: HTMLElement, zoom: number): ItemBox[] {
  const origin = host.getBoundingClientRect();
  const toRect = (el: Element): Rect | null => {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    let top = r.top;
    let bottom = r.bottom;
    // Text boxes run from the font's ascent to its descent, which for the music font is far taller
    // than the glyph: keep to the ink around the baseline.
    const texts = el instanceof SVGTextElement ? [el] : Array.from(el.querySelectorAll('text'));
    if (texts.length && texts.length === el.querySelectorAll('*').length + (el instanceof SVGTextElement ? 1 : 0)) {
      let t = Infinity;
      let b = -Infinity;
      for (const text of texts) {
        const ctm = text.getScreenCTM();
        const size = parseFloat(getComputedStyle(text).fontSize) || 16;
        if (!ctm) continue;
        const base = ctm.f + ctm.d * Number(text.getAttribute('y') ?? 0);
        const music = /bravura|petaluma/i.test(getComputedStyle(text).fontFamily);
        t = Math.min(t, base - ctm.d * size * (music ? 0.6 : 0.8));
        b = Math.max(b, base + ctm.d * size * (music ? 0.3 : 0.25));
      }
      if (Number.isFinite(t)) {
        top = Math.max(top, t);
        bottom = Math.min(bottom, b);
      }
    }
    return { x: (r.left - origin.left) / zoom, y: (top - origin.top) / zoom, w: r.width / zoom, h: Math.max(4, bottom - top) / zoom };
  };
  const byKey = new Map<string, ItemBox & { body: Rect | null }>();
  const entry = (key: string) => {
    let e = byKey.get(key);
    if (!e) {
      e = { key, x: 0, y: 0, w: 0, h: 0, handles: {}, body: null };
      byKey.set(key, e);
    }
    return e;
  };
  for (const g of Array.from(host.querySelectorAll('g.vf-cz-item[data-item]'))) {
    const key = g.getAttribute('data-item') as string;
    // The ink only: the hidden handle boxes inside the group do not count.
    let box: Rect | null = null;
    for (const child of Array.from(g.children)) {
      if (child.classList.contains('cz-handle')) continue;
      const r = toRect(child);
      if (r) box = union(box, r);
    }
    if (box) {
      const e = entry(key);
      e.body = union(e.body, box);
    }
  }
  for (const h of Array.from(host.querySelectorAll('rect.cz-handle[data-item]'))) {
    const r = toRect(h);
    if (!r) continue;
    const e = entry(h.getAttribute('data-item') as string);
    e.handles[h.getAttribute('data-kind') as OffsetKind] = r;
  }
  const out: ItemBox[] = [];
  for (const e of byKey.values()) {
    const body = e.handles.slurCurve ?? e.body;
    if (!body) continue;
    out.push({ key: e.key, x: body.x, y: body.y, w: body.w, h: body.h, handles: e.handles });
  }
  return out;
}
