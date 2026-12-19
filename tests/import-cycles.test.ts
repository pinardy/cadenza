// @vitest-environment node
/**
 * Guards the import graph of src/: no new import cycles. Type-only imports are skipped (they are
 * erased, so they are harmless); `import()` counts. Same idea as
 * `npx madge --circular` with skipTypeImports, without the dependency.
 */
import { expect, test } from 'vitest';

/** Every source file's text, keyed by its path under src/. */
const SOURCES = new Map(
  Object.entries(import.meta.glob<string>('../src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }))
    .filter(([path]) => !path.endsWith('.d.ts'))
    .map(([path, text]): [string, string] => [path.slice('../src/'.length), text]),
);

/** Known cycles (each a sorted group of files that import each other). Do not add to this list: break the cycle instead. */
const KNOWN = [
  // The lazy dialogs import their host's helpers (applyBarChange, endingStart); moving those to their own module breaks it.
  ['ui/BarDialog.tsx', 'ui/BarDialogs.tsx'],
];

const STATIC = /^[ \t]*(import|export)\s+(type\s+)?([^'";]*?)\s*from\s*['"]([^'"]+)['"]/gm;
const BARE = /^[ \t]*import\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/gm;

/** `spec` as seen from `file`, as a path under src/ ('../x' from 'ui/a.ts' is 'x'). */
function join(file: string, spec: string): string {
  const parts = file.split('/').slice(0, -1);
  for (const p of spec.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
}

/** The source files a file imports at runtime. */
function imports(file: string): string[] {
  const text = SOURCES.get(file)!;
  const specs: string[] = [];
  for (const [, , type, names, spec] of text.matchAll(STATIC)) {
    // `import type …`, or braces holding only `type X` names, is erased.
    const inner = /^\{([^}]*)\}$/.exec(names.trim())?.[1].split(',').map((n) => n.trim()).filter(Boolean);
    if (!type && !(inner?.length && inner.every((n) => n.startsWith('type ')))) specs.push(spec);
  }
  for (const m of text.matchAll(BARE)) specs.push(m[1] ?? m[2]);
  return specs.flatMap((raw) => {
    if (!raw.startsWith('.')) return [];
    const base = join(file, raw.replace(/\?.*$/, ''));
    const hit = [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`].find((p) => SOURCES.has(p));
    return hit ? [hit] : [];
  });
}

/** Groups of files that reach each other (Tarjan's strongly connected components), singles left out. */
function cycles(graph: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const on = new Set<string>();
  const found: string[][] = [];
  const visit = (v: string) => {
    index.set(v, index.size);
    low.set(v, index.get(v)!);
    stack.push(v);
    on.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!index.has(w)) {
        visit(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, index.get(w)!));
    }
    if (low.get(v) !== index.get(v)) return;
    const group: string[] = [];
    for (let w = ''; w !== v; ) {
      w = stack.pop()!;
      on.delete(w);
      group.push(w);
    }
    if (group.length > 1) found.push(group.sort());
  };
  for (const v of graph.keys()) if (!index.has(v)) visit(v);
  return found.sort((a, b) => a[0].localeCompare(b[0]));
}

test('src has no import cycles beyond the known ones', () => {
  const graph = new Map([...SOURCES.keys()].map((f) => [f, imports(f)]));
  expect(graph.size).toBeGreaterThan(100);
  expect(cycles(graph)).toEqual(KNOWN);
});
