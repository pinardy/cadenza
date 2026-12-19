import { vi } from 'vitest';

const FILES = import.meta.glob<string>('../src/render/pdfFonts/*.ttf.gz', { query: '?inline', import: 'default' });

/**
 * The app fetches its PDF font files by URL. Tests have no server, so here `fetch` answers with the
 * files' own bytes (read through Vite as data URIs).
 */
export function fetchFontFilesInTests(): void {
  vi.stubGlobal('fetch', async (url: string) => {
    const load = Object.entries(FILES).find(([path]) => url.split('?')[0].endsWith(path.slice(2)))?.[1];
    if (!load) return new Response(null, { status: 404 });
    const uri = await load();
    return new Response(Uint8Array.from(atob(uri.slice(uri.indexOf(',') + 1)), (c) => c.charCodeAt(0)));
  });
}
