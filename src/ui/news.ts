/**
 * What's new: a short list of recent features, each with a button that opens it. Someone who has
 * used the app before is told once, by a notice, after an update that adds to the list.
 */

export interface NewsItem {
  title: string;
  text: string;
  /** The menu action (src/ui/menuModel.ts) its button runs, and the button's words. */
  action?: string;
  button?: string;
}

/** Raise this when the list gets a new entry: people who saw the last list are told again. */
export const NEWS_VERSION = 1;

/** Newest first. */
export const NEWS: NewsItem[] = [
  { title: 'Play along', text: 'Cadenza listens as you play a part on a MIDI keyboard, the on-screen keys or into the microphone, and shows the notes you missed.', action: 'play.along', button: 'Open Play along' },
  { title: 'Harmonise', text: 'Suggests chords for a melody, and writes them as chord symbols or as four-part harmony.', action: 'arrange.harmonise', button: 'Open Harmonise' },
  { title: 'Drum grooves', text: 'Ready-made rock, funk, swing and Latin patterns and fills, written straight onto a drum kit staff.', action: 'notes.groove', button: 'Open Drum groove' },
  { title: 'Title page', text: 'A cover page with subtitle, lyricist, arranger, dedication and copyright line.', action: 'layout.titlePage', button: 'Open Title page' },
  { title: 'Capo charts', text: 'Show guitar chords as the shapes played with a capo on, while the music stays at pitch.', action: 'view.capo', button: 'Open Capo' },
  { title: 'Audio stems', text: 'Export each instrument as its own audio file, or a practice track with one part left out or louder.', action: 'file.export', button: 'Open Export' },
  { title: 'Bar repeats', text: 'One-, two- and four-bar repeat signs (%), under Notes, Bar repeats. They play back as the bars they repeat.' },
  { title: 'Quarter-tones', text: 'Half-sharps and half-flats, written, played and exported. The keys for them are under View.', action: 'view.quarterKeys', button: 'Show quarter-tone keys' },
];

const SEEN_KEY = 'cadenza:news';

function stored(): string[] {
  try {
    return Object.keys(localStorage);
  } catch {
    return [];
  }
}

// Read before the app stores anything of its own: a first visit has nothing to be told about.
const returning = stored().some((k) => k.startsWith('cadenza:') && k !== SEEN_KEY);

/** True once after an update that added news, for someone who used the app before it. */
export function newsDue(): boolean {
  try {
    const seen = Number(localStorage.getItem(SEEN_KEY)) || 0;
    if (seen >= NEWS_VERSION) return false;
    localStorage.setItem(SEEN_KEY, String(NEWS_VERSION));
    return returning;
  } catch {
    return false;
  }
}
