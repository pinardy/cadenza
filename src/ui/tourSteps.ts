import type { EditorState } from '../state/store';

/** What the tour looks at to tell that a step was done. */
export interface TourSight {
  s: EditorState;
  /** Notes in the score (rests don't count). */
  notes: number;
  /** The keypad tab that is open ('notes', 'marks', …), or null without a keypad. */
  tab: string | null;
  /** The Export dialog is open. */
  exporting: boolean;
  /** Whether something matching this CSS selector is on screen now. */
  sees: (selector: string) => boolean;
}

export interface TourStep {
  title: string;
  /** What to do, on a keyboard and on a touch screen. */
  keys: string;
  touch: string;
  /** The controls it points at: CSS selectors, and the first with anything on screen has those ringed. */
  targets: string[];
  /** With a keyboard, when the step is done from the keys instead (then nothing is ringed). */
  keysTargets?: string[];
  /** Done, given how things were when the step began and how they are now. Left out on the last step. */
  done?: (start: TourSight, now: TourSight) => boolean;
}

export const TOUR: TourStep[] = [
  {
    title: 'Write a note',
    keys: 'Press a letter from A to G. The note goes where the blue cursor is, and the cursor moves on.',
    touch: 'Tap the piano key below to show the piano, then tap a key. The note lands at the blue cursor.',
    targets: [".key[data-key='piano']:not(.is-on)", '.piano'],
    keysTargets: [],
    done: (a, b) => b.notes > a.notes,
  },
  {
    title: 'Choose a length',
    keys: 'Pick another note length on the keypad, or press a number from 1 to 6 (4 is a quarter note). The next note you write gets it.',
    touch: 'Tap another note length in the keypad’s top row. Your next note gets it.',
    targets: ["[data-key^='value.']"],
    done: (a, b) => JSON.stringify(a.s.value) !== JSON.stringify(b.s.value),
  },
  {
    title: 'Add a mark',
    keys: 'Open Marks on the keypad and choose a dynamic or an articulation: it goes on the selected note.',
    touch: 'Tap Marks, then a dynamic or an articulation. It goes on the selected note.',
    targets: ['#keypad-tab-marks:not(.is-on)', '#keypad-panel.keys-marks'],
    done: (a, b) => b.tab === 'marks' && b.s.score !== a.s.score && b.notes === a.notes,
  },
  {
    title: 'Hear it',
    keys: 'Press Space, or the Play button at the top, to play from the selected bar.',
    touch: 'Tap Play at the top to hear it from the selected bar.',
    targets: ['.tool-play'],
    done: (_, b) => b.s.playing,
  },
  {
    title: 'Take it with you',
    keys: 'Open File, then Export…, to make a PDF, MusicXML, MIDI or audio file. Your score is also kept in this browser as you work.',
    touch: 'Open the menu at the top left, then Export…, for a PDF, MusicXML, MIDI or audio file.',
    targets: ["[data-action='file.export']", '.menubar .menubar-top', "button[aria-label='File menu']"],
    done: (_, b) => b.exporting,
  },
  {
    title: 'That’s the core',
    keys: 'Help has every shortcut and What’s new. Press Ctrl + / (⌘ / on a Mac) to search every command by name.',
    touch: 'Help and What’s new are in the menu. The other keypad tabs hold lines, text and ornaments.',
    targets: [],
  },
];

/** A short tour of one feature, started from Help. */
export interface TourInfo {
  name: string;
  /** One line under its button in Help. */
  about: string;
  steps: TourStep[];
}

const HAS_NOTES = 'It needs notes to follow: open the example score from Help first if yours is empty.';

export const TOURS: Record<string, TourInfo> = {
  core: { name: 'Take the tour', about: 'Six short steps in the app itself.', steps: TOUR },
  along: {
    name: 'Play along',
    about: 'The app listens as you play and marks each note.',
    steps: [
      {
        title: 'Open Practice',
        keys: `Click Practice, beside the tempo at the top. ${HAS_NOTES}`,
        touch: `Tap Practice, beside the tempo at the top. ${HAS_NOTES}`,
        targets: ['.tool-practice'],
        done: (_, b) => b.sees(".practice-fold[data-fold='along']"),
      },
      {
        title: 'Open Play along',
        keys: 'Click Play along to unfold it. Choose your part, and how you will play: a MIDI keyboard, the microphone or the on-screen keys.',
        touch: 'Tap Play along to unfold it. Choose your part and how you will play.',
        targets: [".practice-fold[data-fold='along'] > summary"],
        done: (_, b) => b.sees(".practice-fold[data-fold='along'][open]"),
      },
      {
        title: 'Start',
        keys: 'Wait for me stays on each note until you play it; In time counts you in and plays on. Then press Start.',
        touch: 'Wait for me stays on each note until you play it; In time plays on. Then tap Start.',
        targets: ['.along-start-row .btn'],
        done: (_, b) => b.sees('.along-bar'),
      },
      {
        title: 'Play the notes',
        keys: 'Play each note the bar asks for. At the end, marks show which were right, early, late, wrong or missed, and the weak bars can be practised again. Stop ends it.',
        touch: 'Play each note it asks for. At the end, marks show how each one went, and the weak bars can be practised again.',
        targets: [],
      },
    ],
  },
  record: {
    name: 'Record a take',
    about: 'Play in time with the click and have it written down.',
    steps: [
      {
        title: 'Press Record',
        keys: 'Select the bar to start at, then click the red Record button at the top. You get one bar of clicks first.',
        touch: 'Tap the bar to start at, then the red Record button at the top. You get one bar of clicks first.',
        targets: ['.tool-record'],
        done: (_, b) => b.sees('.recording-bar'),
      },
      {
        title: 'Play, then stop',
        keys: 'Play on a MIDI keyboard, the on-screen piano or the letter keys (A S D F … are the white keys). Press Space to stop.',
        touch: 'Play on the on-screen piano or a MIDI keyboard. Tap Stop when you are done.',
        targets: ['.recording-bar button', '.tool-record'],
        done: (a, b) => !b.sees('.recording-bar') && b.s.score !== a.s.score,
      },
      {
        title: 'Keep it or take it back',
        keys: 'The take is written at the note values it was played in. Undo (Ctrl + Z) takes back the whole take in one step.',
        touch: 'The take is written at the note values it was played in. Undo takes back the whole take in one step.',
        targets: [],
      },
    ],
  },
};
