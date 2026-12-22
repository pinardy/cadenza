/**
 * The version of the score file format. Pure.
 *
 * A file says the lowest version that can read it properly, not the version of the app that wrote it:
 * most scores stay at 1 and open in every copy of the app, while one that uses something an older copy
 * would show or play wrongly asks for the version that brought it. An older copy then says so, instead
 * of opening the score with bars missing or notes changed.
 *
 * To add to the format: a field that older copies can leave alone (a title page line, a colour) needs
 * nothing here. One that changes what the music is needs a new version in NEEDS.
 *
 * In the app `score.version` is always 1; what a file needs is worked out when it is written.
 */
import { hasQuarterTones } from './quarterTones';
import type { Score } from './types';

/** What brought each version after 1, and whether a score uses it. Newest first. */
const NEEDS: { version: number; uses: (score: Score) => boolean }[] = [
  // Bar repeat signs (older copies see bars of rests) and quarter-tones (older copies cannot place them).
  { version: 2, uses: (score) => score.parts.some((p) => p.measures.some((m) => m.barRepeat)) || hasQuarterTones(score) },
];

/** The newest version this copy of the app reads. */
export const FORMAT_VERSION = NEEDS[0].version;

/** The version a file of this score needs. */
export function formatOf(score: Score): number {
  return NEEDS.find((n) => n.uses(score))?.version ?? 1;
}

/** The score as it goes into a file, saying which version it needs. */
export function stamped(score: Score): Score {
  const version = formatOf(score);
  return version === score.version ? score : { ...score, version };
}

/** The text of a score file. */
export function scoreText(score: Score): string {
  return JSON.stringify(stamped(score));
}

/** A score from a newer version of the app than this one. */
export class NewerFormatError extends Error {
  constructor() {
    super('This score was made with a newer version of Cadenza. Update the app (reload it while online), then open the score again.');
    this.name = 'NewerFormatError';
  }
}
