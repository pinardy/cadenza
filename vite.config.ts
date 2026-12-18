import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { soundsPlugin } from './scripts/sounds.mjs';
import { vexflowGlyphsPlugin } from './scripts/vexflowGlyphs.mjs';
import { SCORE_FILE_TYPES, SCORE_MIME_ALIASES } from './src/io/fileTypes.ts';

export default defineConfig({
  // Relative base so the build works from any sub-path (GitHub Pages, intranet folders, ...).
  base: './',
  // VexFlow's font data (Bravura and Academico at start; Petaluma for the Jazz house style), which its
  // package does not export by path.
  resolve: {
    alias: {
      'vexflow-font-data': decodeURIComponent(new URL('./node_modules/vexflow/build/esm/src/fonts', import.meta.url).pathname),
      // Bundle size: VexFlow class by class, leaving out the classes the app does not use (src/render/vexflow.ts).
      'vexflow-src': decodeURIComponent(new URL('./node_modules/vexflow/build/esm/src', import.meta.url).pathname),
      // PDF export: jsPDF's optional helpers for features the app does not use (see src/render/pdfUnused.ts).
      ...Object.fromEntries(['html2canvas', 'dompurify', 'canvg'].map((m) => [m, decodeURIComponent(new URL('./src/render/pdfUnused.ts', import.meta.url).pathname)])),
    },
  },
  plugins: [
    react(),
    // Sampled instrument sounds, copied from node_modules to sounds/<pack>/<midi>.mp3.
    soundsPlugin(),
    // Bundle size: VexFlow's glyph table cut to the glyphs VexFlow names (scripts/vexflowGlyphs.mjs).
    vexflowGlyphsPlugin(),
    VitePWA({
      // A new version waits until the person chooses Reload (src/state/update.ts).
      registerType: 'prompt',
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        name: 'Cadenza — music notation',
        short_name: 'Cadenza',
        description: 'Write, play back and exchange sheet music. Works offline.',
        theme_color: '#14213d',
        background_color: '#14213d',
        display: 'standalone',
        orientation: 'any',
        start_url: '.',
        scope: '.',
        icons: [
          { src: 'pwa-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        // "Open with Cadenza" for score files once installed (src/state/launch.ts reads window.launchQueue).
        // Systems match the last extension only, so Cadenza files (.cadenza.json) are listed as .json.
        file_handlers: [{ action: './', accept: SCORE_FILE_TYPES }],
        // "Share" to Cadenza (Android): public/share-target.js takes the POST, then the app opens the files.
        share_target: {
          action: './share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: {
            files: [{ name: 'files', accept: [...Object.keys(SCORE_FILE_TYPES), ...SCORE_MIME_ALIASES, ...Object.values(SCORE_FILE_TYPES).flat()] }],
          },
        },
      },
      workbox: {
        // The share target's POST handler (see share_target above); the routes below are GET only.
        importScripts: ['share-target.js'],
        // The first service worker controls the page it was installed from at once (so that visit
        // already works offline); later ones wait for Reload, which sends them SKIP_WAITING.
        clientsClaim: true,
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,woff2}'],
        maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
        // Sampled sounds are too big to precache: each pack is cached the first time it is played
        // (CacheFirst, so after that it never goes back to the network). src/audio/sounds.ts
        // reads and fills the same cache.
        globIgnores: ['sounds/**'],
        runtimeCaching: [
          {
            urlPattern: /\/sounds\/[^/]+\/\d+\.(?:mp3|ogg|m4a|wav)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'cadenza-sounds',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 2000 },
            },
          },
        ],
      },
    }),
  ],
  build: {
    chunkSizeWarningLimit: 1600,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            // Bundle size: the music fonts loaded at start (src/render/musicFonts.ts) are a chunk of their
            // own, fetched alongside the app's and kept by the browser and the service worker across app
            // updates (they never change).
            { name: 'music-fonts', test: /vexflow[\\/]build[\\/]esm[\\/]src[\\/]fonts[\\/](bravura|academico|academicobold)\.js$/, priority: 2 },
            // Everything else loaded at start stays in one chunk (without this, naming a group above
            // splits it into many small ones).
            { name: 'index', tags: ['$initial'], priority: 1 },
          ],
        },
      },
    },
  },
  // MP3 export: the encoder worker (src/audio/mp3Worker.ts) is an ES module, so lamejs, which it
  // imports dynamically, stays its own unmodified file (assets/lamejs-*.js) instead of being inlined.
  worker: { format: 'es' },
  // PDF export: the gzipped TrueType fonts jsPDF embeds (src/render/pdfFonts), inlined in their own chunks.
  assetsInclude: ['**/*.ttf.gz'],
  test: {
    environment: 'jsdom',
    // One jsdom per worker instead of one per file (keeps per-file module isolation).
    pool: 'vmThreads',
    include: ['tests/**/*.test.ts'],
  },
});
