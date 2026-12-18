import type { Plugin } from 'vite';

export interface PackSource {
  id: string;
  label: string;
  kind: 'struck' | 'sustained';
  name?: string;
  from?: { pkg: string; sub: string };
  dir?: string;
  lo?: number;
  hi?: number;
  step?: number;
  ext?: string;
}

export const PACKS: PackSource[];
export function noteName(midi: number): string;
export function parseNoteName(name: string): number | null;
export function soundsPlugin(options?: { root?: string; packs?: PackSource[] }): Plugin;
