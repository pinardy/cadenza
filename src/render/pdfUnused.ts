/**
 * PDF export: stands in for html2canvas, DOMPurify and canvg, which jsPDF loads only for features
 * Cadenza does not use (doc.html() and drawing SVG as a picture). Aliased in vite.config.ts so they
 * are not built into the app (and not stored for offline use).
 */
export default {};
