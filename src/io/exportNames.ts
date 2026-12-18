/**
 * Export: file names. Pure. Exported files are named "<Title>.<ext>", "<Title> - <Instrument>.<ext>" or
 * "<Title> - page 2.<ext>", using only letters, digits, spaces and . _ - so they are safe on every
 * system (and in zip files).
 */

/** Windows will not make files with these names, whatever the extension. */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)$/i;

/** One piece of a file name: letters, digits, spaces and . _ - only. Empty when nothing is left. */
export function safeName(text: string): string {
  return (
    text
      .normalize('NFC')
      // Music signs that often appear in instrument names keep their meaning.
      .replace(/♭/g, 'b')
      .replace(/♯/g, ' sharp')
      .replace(/♮/g, '')
      // Separators become spaces, so "Violin I/II" reads "Violin I II".
      .replace(/[/\\:|+,;&]+/g, ' ')
      .replace(/[^\p{L}\p{M}\p{N} ._-]+/gu, '')
      .replace(/\s+/g, ' ')
      // No hidden files (leading dots), and Windows drops trailing dots and spaces.
      .replace(/^[. ]+|[. ]+$/g, '')
      .slice(0, 80)
      .trim()
  );
}

/** The score's file name stem: its title, or "Untitled score". */
export function titleStem(title: string): string {
  const stem = safeName(title);
  return !stem || RESERVED.test(stem) ? 'Untitled score' : stem;
}

/** "<Title> - <rest> - <more>.<ext>", leaving out empty pieces. */
export function exportName(title: string, pieces: (string | undefined)[], ext: string): string {
  const rest = pieces.map((p) => (p ? safeName(p) : '')).filter(Boolean);
  return `${[titleStem(title), ...rest].join(' - ')}.${ext}`;
}

/** Pages: "<stem> - page 3.svg"; a single page keeps the plain name. */
export function pageNames(title: string, pieces: (string | undefined)[], ext: string, count: number): string[] {
  if (count <= 1) return [exportName(title, pieces, ext)];
  return Array.from({ length: count }, (_, i) => exportName(title, [...pieces, `page ${i + 1}`], ext));
}

/** Instrument labels made unique (two parts called "Violin" become "Violin" and "Violin 2"). */
export function uniqueLabels(labels: string[]): string[] {
  const seen = new Set<string>();
  return labels.map((label) => {
    let out = label;
    for (let n = 2; seen.has(safeName(out).toLowerCase()); n++) out = `${label} ${n}`;
    seen.add(safeName(out).toLowerCase());
    return out;
  });
}

/** Make names unique (case-insensitive, as on Windows and macOS): later copies get " 2", " 3" before the extension. */
export function uniqueNames(names: string[]): string[] {
  const seen = new Set<string>();
  return names.map((name) => {
    const dot = name.lastIndexOf('.');
    const stem = dot > 0 ? name.slice(0, dot) : name;
    const ext = dot > 0 ? name.slice(dot) : '';
    let out = name;
    for (let n = 2; seen.has(out.toLowerCase()); n++) out = `${stem} ${n}${ext}`;
    seen.add(out.toLowerCase());
    return out;
  });
}
