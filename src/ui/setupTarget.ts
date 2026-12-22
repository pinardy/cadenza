/** Which section Score setup opens at, when a command asks for one (View → Chord symbols → Capo…). */
let target: string | null = null;

/** Ask for a section, then open the panel. */
export function openSetupAt(section: string): void {
  target = section;
}
export const setupTarget = (): string | null => target;
export function clearSetupTarget(): void {
  target = null;
}
