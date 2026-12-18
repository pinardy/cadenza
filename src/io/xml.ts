/**
 * A small XML reader for workers, which have no DOMParser: it builds just enough of the DOM for
 * src/io/musicxmlImport.ts (tagName, children, firstElementChild, textContent, getAttribute,
 * hasAttribute, getElementsByTagName), so MusicXML files, and the MusicXML recognised from a PDF,
 * become scores off the page's thread (musicxmlWorker.ts, pdf/pdfWorker.ts). Namespaces are not
 * resolved; DOCTYPEs, comments and processing instructions are skipped. Line ends and whitespace in
 * attribute values are normalised as XML parsers do, so the score comes out the same as through the
 * DOM (tests/musicxml-worker.test.ts).
 */

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decode(s: string): string {
  if (!s.includes('&')) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (whole, e: string) => {
    if (e[0] !== '#') return ENTITIES[e] ?? whole;
    const cp = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : whole;
  });
}

class XmlElement {
  readonly children: XmlElement[] = [];
  /** Children and text, in order (for textContent). */
  readonly nodes: (XmlElement | string)[] = [];
  constructor(
    readonly tagName: string,
    private readonly attrs: Map<string, string> | null,
  ) {}

  getAttribute(name: string): string | null {
    return this.attrs?.get(name) ?? null;
  }

  hasAttribute(name: string): boolean {
    return !!this.attrs?.has(name);
  }

  get firstElementChild(): XmlElement | null {
    return this.children[0] ?? null;
  }

  get textContent(): string {
    if (this.nodes.length === 1 && typeof this.nodes[0] === 'string') return this.nodes[0];
    return this.nodes.map((n) => (typeof n === 'string' ? n : n.textContent)).join('');
  }

  /** Descendants with this tag name, in document order. */
  getElementsByTagName(name: string): XmlElement[] {
    const out: XmlElement[] = [];
    const walk = (el: XmlElement) => {
      for (const c of el.children) {
        if (name === '*' || c.tagName === name) out.push(c);
        if (c.children.length) walk(c);
      }
    };
    walk(this);
    return out;
  }
}

const NAME_END = /[\s/>]/;

/** Read an XML document. Throws on markup that is not well formed. */
export function parseXml(source: string): Document {
  // Line ends: \r\n and \r read as \n.
  if (source.includes('\r')) source = source.replace(/\r\n?/g, '\n');
  const fail = (): never => {
    throw new Error('This file is not valid XML, so it cannot be read.');
  };
  const top = new XmlElement('#document', null);
  const stack: XmlElement[] = [top];
  let i = 0;
  const n = source.length;
  while (i < n) {
    const lt = source.indexOf('<', i);
    const end = lt < 0 ? n : lt;
    if (end > i && stack.length > 1) stack[stack.length - 1].nodes.push(decode(source.slice(i, end)));
    if (lt < 0) break;
    const c = source[lt + 1];
    if (c === '?') {
      i = source.indexOf('?>', lt + 2);
      if (i < 0) fail();
      i += 2;
    } else if (c === '!') {
      if (source.startsWith('<!--', lt)) {
        i = source.indexOf('-->', lt + 4);
        if (i < 0) fail();
        i += 3;
      } else if (source.startsWith('<![CDATA[', lt)) {
        const close = source.indexOf(']]>', lt + 9);
        if (close < 0) fail();
        if (stack.length > 1) stack[stack.length - 1].nodes.push(source.slice(lt + 9, close));
        i = close + 3;
      } else {
        // <!DOCTYPE ...>, perhaps with an internal subset in [ ].
        const bracket = source.indexOf('[', lt);
        const gt = source.indexOf('>', lt);
        if (gt < 0) fail();
        i = bracket >= 0 && bracket < gt ? source.indexOf(']', bracket) : gt;
        if (i < 0) fail();
        i = source.indexOf('>', i) + 1;
        if (i <= 0) fail();
      }
    } else if (c === '/') {
      const gt = source.indexOf('>', lt);
      if (gt < 0) fail();
      const name = source.slice(lt + 2, gt).trim();
      const open = stack.pop();
      if (!open || stack.length === 0 || open.tagName !== name) fail();
      i = gt + 1;
    } else {
      let j = lt + 1;
      while (j < n && !NAME_END.test(source[j])) j++;
      const name = source.slice(lt + 1, j);
      if (!name) fail();
      let attrs: Map<string, string> | null = null;
      // Attributes: name="value" or name='value'.
      for (;;) {
        while (j < n && /\s/.test(source[j])) j++;
        if (j >= n) fail();
        if (source[j] === '>' || source[j] === '/') break;
        const eq = source.indexOf('=', j);
        if (eq < 0) fail();
        const attr = source.slice(j, eq).trim();
        let q = eq + 1;
        while (/\s/.test(source[q])) q++;
        const quote = source[q];
        if (quote !== '"' && quote !== "'") fail();
        const close = source.indexOf(quote, q + 1);
        if (close < 0) fail();
        // Attribute-value normalisation: each tab or line end in the markup reads as a space.
        (attrs ??= new Map()).set(attr, decode(source.slice(q + 1, close).replace(/[\t\n]/g, ' ')));
        j = close + 1;
      }
      const el = new XmlElement(name, attrs);
      const parent = stack[stack.length - 1];
      if (parent === top && top.children.length) fail(); // one root element only
      parent.children.push(el);
      parent.nodes.push(el);
      if (source[j] === '/') {
        if (source[j + 1] !== '>') fail();
        i = j + 2;
      } else {
        stack.push(el);
        i = j + 1;
      }
    }
  }
  if (stack.length !== 1 || !top.children.length) fail();
  const root = top.children[0];
  return { documentElement: root, getElementsByTagName: (name: string) => top.getElementsByTagName(name) } as unknown as Document;
}
