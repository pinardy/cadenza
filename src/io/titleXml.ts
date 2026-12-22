/**
 * The title page in MusicXML. The names and the copyright go in <identification>, where every
 * program keeps them; what is printed goes in <credit> elements (the only place a subtitle or a
 * dedication can be), named by <credit-type> and placed on the page for programs that go by position.
 */
import { pageGeometry } from '../model/pages';
import { hasTitleDetails, titleDetails, type TitleDetail } from '../model/titlePage';
import type { Score } from '../model/types';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Inside <identification>, after the composer: who wrote the words, the arranger, and the rights. */
export function titleCreatorsXml(score: Score): string {
  const d = titleDetails(score);
  let xml = '';
  if (d.lyricist) xml += `    <creator type="lyricist">${esc(d.lyricist)}</creator>\n`;
  if (d.arranger) xml += `    <creator type="arranger">${esc(d.arranger)}</creator>\n`;
  if (d.copyright) xml += `    <rights>${esc(d.copyright)}</rights>\n`;
  return xml;
}

/**
 * <defaults> and the page's <credit>s. Nothing for a score with only a title and composer, which other
 * programs lay out themselves; with any credit in the file they draw the credits alone, so then all
 * are written. Positions are tenths from the bottom left of an A4 page at the usual staff size.
 */
export function titleCreditsXml(score: Score): string {
  if (!hasTitleDetails(score)) return '';
  const g = pageGeometry('a4', 'medium');
  const d = titleDetails(score);
  const r = (n: number) => String(Math.round(n * 100) / 100);
  const pt = (mm: number) => r((mm * 72) / 25.4);
  const left = g.margin;
  const right = g.width - g.margin;
  /** `mm`: from the top of the page to the top of the text. */
  const credit = (type: string, text: string | undefined, justify: 'left' | 'center' | 'right', mm: number, size: number, style = '') => {
    if (!text) return '';
    const x = justify === 'left' ? left : justify === 'right' ? right : g.width / 2;
    return (
      `  <credit page="1"><credit-type>${type}</credit-type>` +
      `<credit-words default-x="${r(x)}" default-y="${r(g.height - mm / g.mm)}" justify="${justify}" halign="${justify}" valign="top" font-size="${pt(size)}"${style}>${esc(text)}</credit-words></credit>\n`
    );
  };
  const edge = r(g.margin);
  return (
    `  <defaults><scaling><millimeters>7</millimeters><tenths>40</tenths></scaling>` +
    `<page-layout><page-height>${r(g.height)}</page-height><page-width>${r(g.width)}</page-width>` +
    `<page-margins type="both"><left-margin>${edge}</left-margin><right-margin>${edge}</right-margin><top-margin>${edge}</top-margin><bottom-margin>${edge}</bottom-margin></page-margins></page-layout></defaults>\n` +
    credit('title', score.title, 'center', 15, 7.5) +
    credit('subtitle', d.subtitle, 'center', 24, 4.9) +
    // Not one of the format's own names, but any name is allowed; above the title, as printed.
    credit('dedication', d.dedication, 'center', 10, 3.7, ' font-style="italic"') +
    credit('lyricist', d.lyricist, 'left', 30, 4) +
    credit('composer', score.composer, 'right', 30, 4) +
    credit('arranger', d.arranger, 'right', 35, 4) +
    credit('rights', d.copyright, 'center', 285, 3)
  );
}

// --- Reading ----------------------------------------------------------------------------------------

interface Credit {
  type: string;
  text: string;
  /** Tenths from the bottom of the page, when given. */
  y: number | null;
  centred: boolean;
}

const plain = (s: string) => s.replace(/\s+/g, ' ').trim();
const same = (a: string, b: string) => plain(a).toLowerCase() === plain(b).toLowerCase();
const childOf = (el: Element, tag: string) => Array.from(el.children).find((c) => c.tagName === tag);

/** What is printed on the first page, in the order of the file. */
function firstPageCredits(root: Element): Credit[] {
  const out: Credit[] = [];
  for (const el of Array.from(root.children)) {
    if (el.tagName !== 'credit' || (el.getAttribute('page') ?? '1') !== '1') continue;
    const words = Array.from(el.children).filter((c) => c.tagName === 'credit-words');
    const text = words.map((w) => w.textContent ?? '').join('').trim();
    if (!text) continue;
    const y = Number(words[0].getAttribute('default-y') ?? NaN);
    out.push({
      type: plain(childOf(el, 'credit-type')?.textContent ?? '').toLowerCase(),
      text,
      y: Number.isFinite(y) ? y : null,
      centred: (words[0].getAttribute('justify') ?? words[0].getAttribute('halign')) === 'center',
    });
  }
  return out;
}

/** The title of a file that names it only where it is printed: the credit typed as one, or the first that has no type. */
export function creditTitle(root: Element): string | undefined {
  const credits = firstPageCredits(root);
  return (credits.find((c) => c.type === 'title') ?? credits.find((c) => !c.type))?.text;
}

/** What other programs call the writer of the words. */
const CREATORS: [TitleDetail, RegExp][] = [
  ['lyricist', /^(lyricist|poet|librettist|text|words|lyrics|author)$/],
  ['arranger', /^(arranger|arrangement)$/],
];

/**
 * The title-page lines of a file. A name is taken as printed ("arr. Clara Jones") where a credit shows
 * it, else as <identification> has it. Files without credit types (Finale, older Sibelius) go by
 * position: a centred line under the title is the subtitle, one above it the dedication.
 */
export function readTitleDetails(root: Element, title: string, composer: string, movementTitle: string | null): Partial<Record<TitleDetail, string>> {
  const credits = firstPageCredits(root);
  const id = childOf(root, 'identification');
  const inId = (tag: string) => Array.from(id?.children ?? []).filter((c) => c.tagName === tag && c.textContent?.trim());
  const typed = (type: RegExp) => credits.find((c) => type.test(c.type));
  const out: Partial<Record<TitleDetail, string>> = {};

  for (const [field, type] of CREATORS) {
    const names = inId('creator').filter((c) => type.test(plain(c.getAttribute('type') ?? '').toLowerCase())).map((c) => plain(c.textContent ?? ''));
    const name = [...new Set(names)].join(', ');
    const shown = typed(type) ?? (name ? credits.find((c) => !c.type && plain(c.text).toLowerCase().includes(name.toLowerCase())) : undefined);
    const text = shown ? plain(shown.text) : name;
    if (text) out[field] = text;
  }
  const rights = inId('rights').map((c) => (c.textContent ?? '').trim());
  const copyright = [...new Set(rights)].join('\n') || typed(/^(rights|copyright)$/)?.text;
  if (copyright) out.copyright = copyright.split(/\r\n?|\n/).map((l) => l.trim()).join('\n');

  // Credits no type or name accounts for, by where they are.
  const known = [title, composer, ...Object.values(out)];
  const loose = credits.filter((c) => !c.type && c.centred && c.y !== null && !known.some((k) => same(k, c.text)) && !/^\d+$/.test(c.text));
  const titleY = credits.find((c) => c.y !== null && (c.type === 'title' || same(c.text, title)))?.y ?? null;
  const pageH = Number(plain(root.getElementsByTagName('page-height')[0]?.textContent ?? '')) || null;
  const subtitle = typed(/^subtitle$/) ?? (titleY === null ? undefined : loose.find((c) => c.y! < titleY && c.y! > (pageH ? pageH * 0.6 : titleY - 300)));
  if (subtitle) out.subtitle = plain(subtitle.text);
  // A piece named by its work and its movement, with one piece in the file: both are printed.
  else if (title && movementTitle && !same(movementTitle, title)) out.subtitle = plain(movementTitle);
  const dedication = typed(/^dedication$/) ?? (titleY === null ? undefined : loose.find((c) => c.y! > titleY));
  if (dedication) out.dedication = plain(dedication.text);
  return out;
}
