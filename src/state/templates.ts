/**
 * User templates ("Save as template"): kept in this browser's localStorage beside the score library,
 * as set-ups only (no notes), so they are small. The built-ins live in src/model/templates.ts.
 */
import { parseTemplate, templateFromScore, type ScoreTemplate } from '../model/templates';
import type { Score } from '../model/types';

export const TEMPLATES_KEY = 'cadenza:templates:v1';

type KeyValue = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): KeyValue | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const listeners = new Set<() => void>();
let cache: ScoreTemplate[] | null = null;

export function onTemplatesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The user's templates, oldest first. */
export function userTemplates(kv: KeyValue | null = storage()): ScoreTemplate[] {
  if (cache && kv === storage()) return cache;
  let list: ScoreTemplate[] = [];
  try {
    const raw = JSON.parse(kv?.getItem(TEMPLATES_KEY) ?? '[]') as unknown;
    list = Array.isArray(raw) ? raw.map(parseTemplate).filter((t): t is ScoreTemplate => !!t) : [];
  } catch {
    list = [];
  }
  if (kv === storage()) cache = list;
  return list;
}

function write(list: ScoreTemplate[], kv: KeyValue | null): boolean {
  try {
    kv?.setItem(TEMPLATES_KEY, JSON.stringify(list));
  } catch {
    return false;
  }
  if (kv === storage()) cache = list;
  for (const l of listeners) l();
  return !!kv;
}

/** Keep the score's set-up as a template called `name`. Returns it, or null when it could not be kept. */
export function saveTemplate(score: Score, name: string, kv: KeyValue | null = storage()): ScoreTemplate | null {
  const t = templateFromScore(score, name);
  return write([...userTemplates(kv), t], kv) ? t : null;
}

export function deleteTemplate(id: string, kv: KeyValue | null = storage()): void {
  write(
    userTemplates(kv).filter((t) => t.id !== id),
    kv,
  );
}
