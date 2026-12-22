/**
 * Bundle size: VexFlow's glyph table (vexflow/build/esm/src/glyphs.js) names every SMuFL glyph,
 * some 2,600 of them, in one enum that the bundler has to keep whole. VexFlow itself reads it only
 * as `Glyphs.<name>` or `const { <name>, ... } = Glyphs`, a few hundred names in all, and the app
 * does not read it, so this plugin keeps just the names that VexFlow's own modules mention.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ENTRY = /^\s*Glyphs\["([^"]+)"\] = "[^"]*";\s*$/;

/** The glyph names used by the VexFlow modules in `dir` (glyphs.js left out). */
export function usedGlyphs(dir) {
  const used = new Set();
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.js') || file === 'glyphs.js') continue;
    const code = readFileSync(join(dir, file), 'utf8');
    for (const m of code.matchAll(/\bGlyphs(?:\.([A-Za-z_$][\w$]*)|\[\s*['"]([^'"]+)['"]\s*\])/g)) used.add(m[1] ?? m[2]);
    // Taken out by name (clef.js, for the percussion and tablature clefs).
    for (const m of code.matchAll(/\{([^{}]*)\}\s*=\s*Glyphs\b/g)) {
      for (const name of m[1].split(',')) if (name.trim()) used.add(name.split(':')[0].trim());
    }
  }
  return used;
}

/**
 * Modules that look glyphs up by a name only known at run time, which is fine for the app:
 * articulation.js does so only to parse EasyScore strings, and engravingprofile.js only to read
 * stem anchors from a font's metadata for the glyphs it draws (which are named, so kept).
 */
const DYNAMIC_OK = new Set(['articulation.js', 'engravingprofile.js']);

/** glyphs.js with only the `used` entries. Throws if another VexFlow module reads the table another way. */
export function trimGlyphs(code, used, dir) {
  // A dynamic lookup (Glyphs[name], Object.keys(Glyphs), ...) would need the whole table.
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.js') || file === 'glyphs.js' || DYNAMIC_OK.has(file)) continue;
    if (/\bGlyphs\s*\[\s*[^'"\s]|[(,]\s*Glyphs\s*[),]/.test(readFileSync(join(dir, file), 'utf8'))) {
      throw new Error(`vexflowGlyphs: ${file} reads the glyph table dynamically; trimming it is not safe.`);
    }
  }
  return code
    .split('\n')
    .filter((line) => {
      const m = ENTRY.exec(line);
      return !m || used.has(m[1]);
    })
    .join('\n');
}

/** VexFlow's glyphs.js in `dir`, trimmed. */
export function trimGlyphFile(dir) {
  return trimGlyphs(readFileSync(join(dir, 'glyphs.js'), 'utf8'), usedGlyphs(dir), dir);
}

/** The Vite plugin (build only: the dev server serves the table as is). */
export function vexflowGlyphsPlugin() {
  return {
    name: 'cadenza-vexflow-glyphs',
    apply: 'build',
    transform(code, id) {
      const path = id.split('?')[0].replace(/\\/g, '/');
      if (!path.endsWith('/vexflow/build/esm/src/glyphs.js')) return null;
      const dir = path.slice(0, -'/glyphs.js'.length);
      return { code: trimGlyphs(code, usedGlyphs(dir), dir), map: null };
    },
  };
}
