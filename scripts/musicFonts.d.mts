import type { HtmlTagDescriptor, Plugin } from 'vite';

export const MUSIC_FONTS: Record<string, string>;
export const START_FONTS: string[];
export function fontBytes(code: string): Uint8Array;
export function musicFontDir(): string;
export function preloadTags(fileNames: string[]): HtmlTagDescriptor[];
export function musicFontsPlugin(): Plugin;
