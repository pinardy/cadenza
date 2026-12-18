/**
 * Export: the fonts a saved SVG needs, embedded in it as @font-face data URIs so it looks the same in
 * any app or browser that opens it (and when drawn to a PNG, where page fonts are not available).
 *
 * VexFlow bundles Bravura and Academico as woff2 data URIs (registered by 'vexflow/bravura'); they are
 * read from VexFlow's own font modules when exporting. Page titles use EB Garamond, which is
 * fetched from the app's own files (they are precached, so this works offline).
 */
import garamondUrl from '@fontsource-variable/eb-garamond/files/eb-garamond-latin-wght-normal.woff2?url';
import garamondItalicUrl from '@fontsource-variable/eb-garamond/files/eb-garamond-latin-wght-italic.woff2?url';
import { type EmbeddedFont } from './exportSvg';

// The package's exports do not list the font modules, so they are reached by path (loaded only when exporting).
const VEXFLOW_FONTS = import.meta.glob<string>('/node_modules/vexflow/build/esm/src/fonts/{bravura,academico,academicobold}.js', { import: '*' });

async function vexflowFont(file: string, name: string): Promise<string> {
  const load = Object.entries(VEXFLOW_FONTS).find(([path]) => path.endsWith(`/${file}.js`))?.[1];
  if (!load) throw new Error('The music font could not be found.');
  const mod = (await load()) as unknown as Record<string, string>;
  return mod[name];
}

let garamond: Promise<EmbeddedFont[]> | null = null;

async function dataUri(url: string): Promise<string> {
  const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:font/woff2;base64,${btoa(bin)}`;
}

/** Every font engraved pages may use. EB Garamond is left out if it cannot be read. */
export async function exportFonts(): Promise<EmbeddedFont[]> {
  garamond ??= Promise.all([
    dataUri(garamondUrl).then((src): EmbeddedFont => ({ family: 'EB Garamond Variable', src, weight: '400 800' })),
    dataUri(garamondItalicUrl).then((src): EmbeddedFont => ({ family: 'EB Garamond Variable', src, style: 'italic', weight: '400 800' })),
  ]).catch(() => []);
  const [bravura, academico, academicoBold] = await Promise.all([
    vexflowFont('bravura', 'Bravura'),
    vexflowFont('academico', 'Academico'),
    vexflowFont('academicobold', 'AcademicoBold'),
  ]);
  return [
    { family: 'Bravura', src: bravura },
    { family: 'Academico', src: academico },
    { family: 'Academico', src: academicoBold, weight: 'bold' },
    ...(await garamond),
  ];
}
