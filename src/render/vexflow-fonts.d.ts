// VexFlow's fonts as WOFF2 files (scripts/musicFonts.mjs writes them; aliased in vite.config.ts).
declare module 'vexflow-font-files/*' {
  const url: string;
  export default url;
}
