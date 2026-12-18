/**
 * Layout quality: house styles. A score is engraved in one of three looks:
 *
 * - Classic: Bravura notation, Academico text, EB Garamond title (the look so far).
 * - Jazz: Petaluma notation and Petaluma Script text, a handwritten look (both ship with VexFlow 5;
 *   they are loaded the first time a score asks for them and then work offline).
 * - Modern: Bravura notation with the app's sans-serif (Instrument Sans) for text.
 *
 * The drawing code names its fonts as 'Bravura' and 'Academico'; while a style is in force those names
 * are swapped for the style's fonts as the SVG context sets them (see engrave.ts), so every piece of
 * text and every glyph follows the style without each call site knowing about it.
 */
import { Font, VexFlow } from 'vexflow/bravura';
import type { EngravingStyle, HouseStyleId, SpacingId } from '../model/types';

export interface HouseFonts {
  /** The SMuFL music font. */
  music: string;
  /** Text in the score (expression, lyrics, chord symbols...). */
  text: string;
  /** Title and composer on page 1, and the running heads. */
  title: string;
}

const SANS = "'Instrument Sans Variable'";
const SERIF = "'EB Garamond Variable', 'Iowan Old Style', Georgia, serif";

export const HOUSE_STYLES: Record<HouseStyleId, { label: string; fonts: HouseFonts }> = {
  classic: { label: 'Classic', fonts: { music: 'Bravura', text: 'Academico', title: SERIF } },
  jazz: { label: 'Jazz', fonts: { music: 'Petaluma', text: 'Petaluma Script', title: "'Petaluma Script', 'Comic Sans MS', cursive" } },
  modern: { label: 'Modern', fonts: { music: 'Bravura', text: SANS, title: `${SANS}, system-ui, sans-serif` } },
};

export const SPACINGS: Record<SpacingId, { label: string; factor: number }> = {
  tight: { label: 'Tight', factor: 0.82 },
  normal: { label: 'Normal', factor: 1 },
  loose: { label: 'Loose', factor: 1.28 },
};

export function houseOf(style: EngravingStyle | undefined): HouseStyleId {
  const h = style?.house;
  return h && h in HOUSE_STYLES ? h : 'classic';
}

export function spacingOf(style: EngravingStyle | undefined): SpacingId {
  const s = style?.spacing;
  return s && s in SPACINGS ? s : 'normal';
}

/** How much wider (or narrower) than normal each bar's notes are spaced. */
export function spacingFactor(style: EngravingStyle | undefined): number {
  return SPACINGS[spacingOf(style)].factor;
}

// --- Fonts ---------------------------------------------------------------------------------------

/** Styles whose fonts are in the document. Classic and Modern use fonts loaded at start. */
const ready = new Set<HouseStyleId>(['classic', 'modern']);
let loading: Promise<void> | null = null;

export function houseFontsReady(house: HouseStyleId): boolean {
  return ready.has(house);
}

/** Load the fonts a style needs (Jazz: Petaluma and Petaluma Script, bundled as a separate chunk). */
export function loadHouseFonts(house: HouseStyleId): Promise<void> {
  if (ready.has(house)) return Promise.resolve();
  loading ??= Promise.all([import('vexflow-font-data/petaluma.js'), import('vexflow-font-data/petalumascript.js')])
    .then(async ([p, ps]) => {
      await Promise.all([Font.load('Petaluma', p.Petaluma, { display: 'block' }), Font.load('Petaluma Script', ps.PetalumaScript, { display: 'swap' })]);
      if (typeof document !== 'undefined' && document.fonts) await Promise.allSettled([document.fonts.load('30px Petaluma'), document.fonts.load("12px 'Petaluma Script'")]);
      ready.add('jazz');
    })
    .catch(() => {
      loading = null;
    });
  return loading;
}

/** The style in force while a score is drawn: set by `useHouse`, read by the font swap. */
let current: HouseFonts = HOUSE_STYLES.classic.fonts;
let currentId: HouseStyleId = 'classic';

export function houseFonts(): HouseFonts {
  return current;
}

/**
 * Put a style in force for drawing. A style whose fonts have not loaded yet falls back to Classic.
 * Returns true when VexFlow's fonts changed (its cached measurements are then out of date).
 */
export function useHouse(style: EngravingStyle | undefined): boolean {
  let id = houseOf(style);
  if (!ready.has(id)) id = 'classic';
  if (id === currentId) return false;
  currentId = id;
  current = HOUSE_STYLES[id].fonts;
  VexFlow.setFonts(current.music, 'Academico');
  VexFlow.setTextFonts(id === 'jazz' ? 'Petaluma Script' : 'Academico');
  return true;
}

/** A font family as the drawing code named it, swapped for the style's own. */
export function swapFamily(family: string): string {
  if (currentId === 'classic') return family;
  return family
    .split(',')
    .map((f) => {
      const name = f.trim().replace(/^['"]|['"]$/g, '');
      if (name === 'Bravura') return current.music;
      if (name === 'Academico') return current.text;
      return f.trim();
    })
    .join(',');
}
