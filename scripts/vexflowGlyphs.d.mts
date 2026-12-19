import type { Plugin } from 'vite';

export function usedGlyphs(dir: string): Set<string>;
export function trimGlyphs(code: string, used: Set<string>, dir: string): string;
export function trimGlyphFile(dir: string): string;
export function vexflowGlyphsPlugin(): Plugin;
