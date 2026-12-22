import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { fontBytes, musicFontDir, preloadTags } from '../scripts/musicFonts.mjs';
import { trimGlyphFile, usedGlyphs } from '../scripts/vexflowGlyphs.mjs';
import { preloadable } from '../src/ui/preloadable';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const Hello = ({ name }: { name: string }) => createElement('b', null, `hi ${name}`);

it('draws a preloaded part on the first render, and fetches again after a failed fetch', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  const early = preloadable(() => Promise.resolve(Hello));
  await early.preload();
  act(() => root.render(createElement(early, { name: 'menu' })));
  expect(host.textContent).toBe('hi menu');

  let fail = true;
  const late = preloadable(
    () => (fail ? Promise.reject(new Error('offline')) : Promise.resolve(Hello)),
    () => createElement('i', null, 'wait'),
  );
  await expect(late.preload()).rejects.toThrow('offline');
  fail = false;
  await act(async () => root.render(createElement(late, { name: 'bar' })));
  expect(host.textContent).toBe('hi bar');
  act(() => root.unmount());
});

it('keeps the VexFlow glyphs VexFlow names, and drops the rest', () => {
  const dir = 'node_modules/vexflow/build/esm/src';
  const used = usedGlyphs(dir);
  expect(used).toContain('noteheadBlack');
  expect(used).toContain('gClef');
  // Taken out of the table by name in clef.js: once dropped, drum and tablature staves had no clef in the built app.
  expect(used).toContain('unpitchedPercussionClef1');
  expect(used).toContain('sixStringTabClef');
  const trimmed = trimGlyphFile(dir);
  expect(trimmed).toContain('Glyphs["noteheadBlack"] = "\\uE0A4";');
  expect(trimmed).not.toContain('accSagittal11LargeDiesisDown');
  expect(trimmed.length).toBeLessThan(30_000);
});

it('writes the music fonts out as WOFF2 files, and preloads the ones needed at start', () => {
  expect(musicFontDir()).toContain('cadenza-music-fonts');
  expect(String.fromCharCode(...fontBytes(`export const X = "data:font/woff2;charset=utf-8;base64,${btoa('wOF2....')}";`))).toBe('wOF2....');
  expect(() => fontBytes('export const X = "data:font/ttf;base64,AAAA";')).toThrow();
  const tags = preloadTags(['assets/Bravura-Ab_1-x.woff2', 'assets/Petaluma-Cd2.woff2', 'assets/AcademicoBold-Ef3.woff2', 'assets/index-Gh4.js']);
  expect(tags.map((t) => t.attrs?.href)).toEqual(['./assets/Bravura-Ab_1-x.woff2', './assets/AcademicoBold-Ef3.woff2']);
});
