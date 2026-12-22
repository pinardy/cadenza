/**
 * The drum groove library, as data: grooves and fills in a small drum tab that reads like a drummer's
 * grid. grooveTab.ts reads the tab and grooveFill.ts writes it as notes. A unit test
 * (tests/drum-grooves.test.ts) checks every line of it.
 *
 * One row per sound, one mark per step, `|` between the bars of a two-bar groove. Spaces are only for
 * reading (a gap at each beat). A row's steps share out its bar evenly, so in 4/4 eight steps are
 * eighths, sixteen are sixteenths and twelve are triplets; rows of one tab may use different steps.
 *
 *   C crash   H hi-hat   R ride   B cowbell   S snare   T M F toms, high to floor   K kick   P hi-hat pedal
 *
 *   .  nothing          o  a stroke (on H: an open hi-hat)     x  a closed hi-hat, a cymbal, the pedal, a cross-stick (S)
 *   O X  accented       g  a ghost note (S)                    f  a flam (S)
 *
 * A ghost note's brackets go round everything struck with it, so ghosts sit between hi-hat strokes.
 *
 * How to add a groove: give it a tab for each time signature it suits (2/2 counts as 4/4) and the name
 * of a set of fills. `simple` and `busy` are left out where there is nothing musical to offer.
 */

export interface GrooveForm {
  main: string;
  /** Fewer strokes, for beginners or a thinner texture. */
  simple?: string;
  /** More strokes. */
  busy?: string;
}

/** A fill takes the place of the last `beats` beats of a bar (dotted quarters in 6/8 and 12/8); the groove plays up to it. */
export interface GrooveFillTab {
  beats: number;
  tab: string;
}

export type FillSet = 'rock' | 'funk' | 'shuffle' | 'jazz' | 'brushes' | 'latin' | 'snare' | 'slow' | 'marchSix';

export interface Groove {
  id: string;
  name: string;
  /** A few words on what it is, under its name. */
  about: string;
  /** Text written over its first bar. */
  text?: string;
  fills: FillSet;
  /** Its tab for each time signature it suits, by "beats/beatType". `fills` there wins over the groove's. */
  forms: Record<string, GrooveForm & { fills?: FillSet }>;
}

export interface GrooveStyle {
  label: string;
  grooves: Groove[];
}

export const GROOVE_STYLES: GrooveStyle[] = [
  {
    label: 'Rock and pop',
    grooves: [
      {
        id: 'rock',
        name: 'Basic rock',
        about: 'Eighths on the hi-hat, snare on 2 and 4.',
        fills: 'rock',
        forms: {
          '4/4': {
            simple: `
              H  x. x. x. x.
              S  .. o. .. o.
              K  o. .. o. ..`,
            main: `
              H  xx xx xx xx
              S  .. o. .. o.
              K  o. .. oo ..`,
            busy: `
              H  xx xx xx xo
              S  .. o. .. o.
              K  o. .o .o ..`,
          },
          '3/4': {
            simple: `
              H  x. x. x.
              S  .. .. o.
              K  o. .. ..`,
            main: `
              H  xx xx xx
              S  .. o. o.
              K  o. .. ..`,
            busy: `
              H  xx xx xx
              S  .. o. o.
              K  oo .. .o`,
          },
          '2/4': {
            simple: `
              H  x. x.
              S  .. o.
              K  o. ..`,
            main: `
              H  xx xx
              S  .. o.
              K  o. ..`,
            busy: `
              H  xx xx
              S  .. o.
              K  oo .o`,
          },
          '5/4': {
            simple: `
              H  x. x. x. x. x.
              S  .. .. o. .. o.
              K  o. .. .. o. ..`,
            main: `
              H  xx xx xx xx xx
              S  .. .. o. .. o.
              K  o. .o .. o. ..`,
            busy: `
              H  xx xx xx xx xo
              S  .. .. o. .. o.
              K  oo .o .o oo ..`,
          },
        },
      },
      {
        id: 'driving',
        name: 'Driving eighths',
        about: 'The kick pushes in eighths between the backbeats.',
        fills: 'rock',
        forms: {
          '4/4': {
            simple: `
              H  xx xx xx xx
              S  .. o. .. o.
              K  oo .. oo ..`,
            main: `
              H  xx xx xx xx
              S  .. o. .. o.
              K  oo .o oo .o`,
            busy: `
              H  o. o. o. o.
              S  .. o. .. o.
              K  oo oo oo oo`,
          },
        },
      },
      {
        id: 'half-time',
        name: 'Half-time rock',
        about: 'One big backbeat, on 3.',
        fills: 'rock',
        forms: {
          '4/4': {
            simple: `
              H  x. x. x. x.
              S  .. .. o. ..
              K  o. .. .. ..`,
            main: `
              H  xx xx xx xx
              S  .. .. o. ..
              K  o. .o .. .o`,
            busy: `
              H  x.x. x.x. x.x. x.x.
              S  ...g .... o... .g..
              K  o... ..oo ..o. ....`,
          },
        },
      },
      {
        id: 'pop',
        name: 'Pop',
        about: 'A two-bar kick pattern with an open hi-hat to turn round.',
        fills: 'rock',
        forms: {
          '4/4': {
            simple: `
              H  xx xx xx xx
              S  .. o. .. o.
              K  o. .o o. ..`,
            main: `
              H  xx xx xx xx | xx xx xx xo
              S  .. o. .. o. | .. o. .. o.
              K  o. .o o. .. | o. .o .o ..`,
            busy: `
              H  xxxx xxxx xxxx xxxx
              S  .... o... .... o...
              K  o... ..o. o.o. ....`,
          },
        },
      },
      {
        id: 'ballad',
        name: 'Ballad',
        about: 'Slow and soft, with a cross-stick on 2 and 4.',
        fills: 'rock',
        forms: {
          '4/4': {
            simple: `
              H  xx xx xx xx
              S  .. x. .. x.
              K  o. .. o. ..`,
            main: `
              H  xx xx xx xx
              S  .. x. .. x.
              K  o. .o o. ..`,
            busy: `
              H  x.xx x.xx x.xx x.xx
              S  .... x... .... x...
              K  o... ..o. o... ..o.`,
          },
          '3/4': {
            main: `
              H  xx xx xx
              S  .. .. x.
              K  o. .o ..`,
          },
        },
      },
      {
        id: 'punk',
        name: 'Punk',
        about: 'Fast, with the snare on every off-beat.',
        fills: 'rock',
        forms: {
          '4/4': {
            simple: `
              H  xx xx xx xx
              S  .. o. .. o.
              K  oo .. oo ..`,
            main: `
              H  xx xx xx xx
              S  .o .o .o .o
              K  o. o. o. o.`,
            busy: `
              H  o. o. o. o.
              S  .. o. .. o.
              K  o. .o .o ..`,
          },
        },
      },
      {
        id: 'metal',
        name: 'Metal, double kick',
        about: 'Sixteenths with both feet under open hi-hats.',
        fills: 'rock',
        forms: {
          '4/4': {
            simple: `
              H  o... o... o... o...
              S  .... o... .... o...
              K  o.oo o.oo o.oo o.oo`,
            main: `
              H  o... o... o... o...
              S  .... o... .... o...
              K  oooo oooo oooo oooo`,
          },
        },
      },
    ],
  },
  {
    label: 'Funk and dance',
    grooves: [
      {
        id: 'funk',
        name: 'Sixteenth-note funk',
        about: 'A syncopated kick, with ghost notes round the backbeat.',
        fills: 'funk',
        forms: {
          '4/4': {
            simple: `
              H  x.x. x.x. x.x. x.x.
              S  .... O... .... O...
              K  o.o. .... ..o. ....`,
            main: `
              H  x.x. x.x. x.x. x.x.
              S  .... O..g .g.. O..g
              K  o.o. .... ..o. .o..`,
            busy: `
              H  x.x. x.x. x.x. x.o.
              S  .g.. O..g .g.g O...
              K  o.o. ...o ..o. .o..`,
          },
        },
      },
      {
        id: 'hip-hop',
        name: 'Hip-hop',
        about: 'Laid back, with the kick landing late.',
        fills: 'funk',
        forms: {
          '4/4': {
            simple: `
              H  xx xx xx xx
              S  .. o. .. o.
              K  o. .. .o ..`,
            main: `
              H  x.x. x.x. x.x. x.x.
              S  .... o... .... o...
              K  o... ...o ..o. ....`,
            busy: `
              H  x.xx x.x. x.xx x.x.
              S  .... o..g .g.. o...
              K  o... ...o ..o. ...o`,
          },
        },
      },
      {
        id: 'disco',
        name: 'Disco',
        about: 'Four on the floor, hi-hat open on every off-beat.',
        fills: 'rock',
        forms: {
          '4/4': {
            simple: `
              H  xx xx xx xx
              S  .. o. .. o.
              K  o. o. o. o.`,
            main: `
              H  xo xo xo xo
              S  .. o. .. o.
              K  o. o. o. o.`,
            busy: `
              H  xxo. xxo. xxo. xxo.
              S  .... o... .... o...
              K  o... o... o... o...`,
          },
        },
      },
      {
        id: 'motown',
        name: 'Motown',
        about: 'Snare on all four beats.',
        fills: 'rock',
        forms: {
          '4/4': {
            simple: `
              H  x. x. x. x.
              S  o. o. o. o.
              K  o. .. o. ..`,
            main: `
              H  xx xx xx xx
              S  o. o. o. o.
              K  o. .o o. ..`,
            busy: `
              H  xx xx xx xx
              S  o. o. o. oo
              K  o. .o .o ..`,
          },
        },
      },
    ],
  },
  {
    label: 'Shuffle, blues and jazz',
    grooves: [
      {
        id: 'shuffle',
        name: 'Shuffle',
        about: 'Long and short on the hi-hat, snare on 2 and 4.',
        fills: 'shuffle',
        forms: {
          '4/4': {
            simple: `
              H  x.x x.x x.x x.x
              S  ... o.. ... o..
              K  o.. ... o.. ...`,
            main: `
              H  x.x x.x x.x x.x
              S  ... o.. ... o..
              K  o.. ..o o.. ...`,
            busy: `
              H  x.x x.x x.x x.x
              S  .g. Og. .g. Og.
              K  o.. ..o o.. ...`,
          },
          '3/4': {
            main: `
              H  x.x x.x x.x
              S  ... o.. o..
              K  o.. ... ..o`,
          },
        },
      },
      {
        id: 'blues-shuffle',
        name: 'Blues shuffle',
        about: 'Ride and snare shuffle together over four on the floor.',
        fills: 'shuffle',
        forms: {
          '4/4': {
            simple: `
              R  x.x x.x x.x x.x
              S  ... o.. ... o..
              K  o.. o.. o.. o..`,
            main: `
              R  x.x x.x x.x x.x
              S  o.o O.o o.o O.o
              K  o.. o.. o.. o..`,
          },
        },
      },
      {
        id: 'swing',
        name: 'Swing',
        about: 'The jazz ride pattern, with the hi-hat pedal on 2 and 4.',
        fills: 'jazz',
        forms: {
          '4/4': {
            simple: `
              R  x.. x.. x.. x..
              P  ... x.. ... x..`,
            main: `
              R  x.. x.x x.. x.x
              P  ... x.. ... x..`,
            busy: `
              R  x.. x.x x.. x.x | x.. x.x x.. x.x
              S  ... ..o ... ... | ... ... o.. ...
              P  ... x.. ... x.. | ... x.. ... x..
              K  ... ... ..o ... | ... ... ... ..o`,
          },
          '5/4': {
            simple: `
              R  x.. x.. x.. x.. x..
              P  ... x.. ... ... x..`,
            main: `
              R  x.. x.x x.. x.. x.x
              P  ... x.. ... ... x..`,
          },
        },
      },
      {
        id: 'up-swing',
        name: 'Up-tempo swing',
        about: 'A lighter ride for fast tempos.',
        fills: 'jazz',
        forms: {
          '4/4': {
            simple: `
              R  x.. x.. x.. x..
              P  ... x.. ... x..`,
            main: `
              R  x.. x.. x.. x.x | x.. x.x x.. x..
              P  ... x.. ... x.. | ... x.. ... x..`,
            busy: `
              R  x.. x.. x.. x.x | x.. x.x x.. x..
              S  ... ... ... ..o | ... ... ... o..
              P  ... x.. ... x.. | ... x.. ... x..`,
          },
        },
      },
      {
        id: 'jazz-waltz',
        name: 'Jazz waltz',
        about: 'Swing in three, with the hi-hat pedal on 2.',
        fills: 'jazz',
        forms: {
          '3/4': {
            simple: `
              R  x.. x.. x..
              P  ... x.. ...
              K  o.. ... ...`,
            main: `
              R  x.. x.x x..
              P  ... x.. ...
              K  o.. ... ...`,
            busy: `
              R  x.. x.x x.. | x.. x.x x.x
              S  ... ... ... | ... ... o..
              P  ... x.. ... | ... x.. ...
              K  o.. ... ..o | ... ... ...`,
          },
        },
      },
      {
        id: 'brushes',
        name: 'Brushes ballad',
        about: 'Brushes tap the swing pattern on the snare.',
        text: 'brushes',
        fills: 'brushes',
        forms: {
          '4/4': {
            simple: `
              S  o.. o.. o.. o..
              P  ... x.. ... x..`,
            main: `
              S  o.. o.o o.. o.o
              P  ... x.. ... x..
              K  o.. ... o.. ...`,
          },
          '3/4': {
            main: `
              S  o.. o.o o..
              P  ... x.. ...
              K  o.. ... ...`,
          },
        },
      },
      {
        id: 'twelve-eight',
        name: '12/8 blues',
        about: 'A slow blues in triplets.',
        fills: 'slow',
        forms: {
          '12/8': {
            simple: `
              H  xxx xxx xxx xxx
              S  ... o.. ... o..
              K  o.. ... o.. ...`,
            main: `
              H  xxx xxx xxx xxx
              S  ... o.. ... o..
              K  o.. ..o o.. ..o`,
            busy: `
              H  x.x.x. x.x.x. x.x.x. x.x.x.
              S  ...... o..g.. ...... o..g.g
              K  o..... ....o. o.o... ....o.`,
          },
        },
      },
    ],
  },
  {
    label: 'Latin and reggae',
    grooves: [
      {
        id: 'bossa',
        name: 'Bossa nova',
        about: 'A cross-stick clave over two bars.',
        fills: 'latin',
        forms: {
          '4/4': {
            simple: `
              H  xx xx xx xx
              S  .. x. .. x.
              K  o. .o o. .o`,
            main: `
              H  xx xx xx xx | xx xx xx xx
              S  x. .x .. x. | .. x. .x ..
              K  o. .o o. .o | o. .o o. .o`,
            busy: `
              R  xx xx xx xx | xx xx xx xx
              S  x. .x .. x. | .. x. .x ..
              P  .. x. .. x. | .. x. .. x.
              K  o. .o o. .o | o. .o o. .o`,
          },
        },
      },
      {
        id: 'samba',
        name: 'Samba',
        about: 'Quick and even, with the feet in constant motion.',
        fills: 'latin',
        forms: {
          '4/4': {
            simple: `
              R  x.x. x.x. x.x. x.x.
              P  .... x... .... x...
              K  o..o o..o o..o o..o`,
            main: `
              R  x.xx x.xx x.xx x.xx
              P  .... x... .... x...
              K  o..o o..o o..o o..o`,
            busy: `
              R  x.xx x.xx x.xx x.xx
              S  x..x ..x. ..x. .x..
              P  .... x... .... x...
              K  o..o o..o o..o o..o`,
          },
          '2/4': {
            simple: `
              R  x.x. x.x.
              P  .... x...
              K  o..o o..o`,
            main: `
              R  x.xx x.xx
              P  .... x...
              K  o..o o..o`,
          },
        },
      },
      {
        id: 'cha-cha',
        name: 'Cha-cha',
        about: 'Cowbell on the beat, the floor tom answering on 4.',
        fills: 'latin',
        forms: {
          '4/4': {
            simple: `
              B  o. o. o. o.
              S  .. x. .. x.
              K  o. .. o. ..`,
            main: `
              B  o. o. o. o.
              S  .. x. .. ..
              F  .. .. .. oo
              K  o. .o o. ..`,
            busy: `
              B  o. oo o. oo
              S  .. x. .. ..
              F  .. .. .. oo
              K  o. .o o. ..`,
          },
        },
      },
      {
        id: 'one-drop',
        name: 'Reggae one drop',
        about: 'Nothing on 1: kick and cross-stick land together on 3.',
        fills: 'latin',
        forms: {
          '4/4': {
            simple: `
              H  x. x. x. x.
              S  .. .. x. ..
              K  .. .. o. ..`,
            main: `
              H  xx xx xx xx
              S  .. .. x. ..
              K  .. .. o. ..`,
            busy: `
              H  xx xo xx xx
              S  .. .x x. .x
              K  .. .. o. ..`,
          },
        },
      },
    ],
  },
  {
    label: 'Slow 6/8, country and march',
    grooves: [
      {
        id: 'six-eight',
        name: '6/8 ballad',
        about: 'Two slow beats of three, with the backbeat on 4.',
        fills: 'slow',
        forms: {
          '6/8': {
            simple: `
              H  xxx xxx
              S  ... o..
              K  o.. ...`,
            main: `
              H  xxx xxx
              S  ... o..
              K  o.. ..o`,
            busy: `
              H  x.x.x. x.x.x.
              S  ...... o..g.g
              K  o...o. ....o.`,
          },
        },
      },
      {
        id: 'train',
        name: 'Train beat',
        about: 'Running sixteenths on the snare, accents on the off-beats.',
        fills: 'snare',
        forms: {
          '4/4': {
            simple: `
              S  oO oO oO oO
              K  o. o. o. o.`,
            main: `
              S  ooOo ooOo ooOo ooOo
              K  o... o... o... o...`,
            busy: `
              S  ooOo ooOo ooOo ooOO
              K  o... o... o... o...
              P  ..x. ..x. ..x. ..x.`,
          },
          '2/4': {
            simple: `
              S  oO oO
              K  o. o.`,
            main: `
              S  ooOo ooOo
              K  o... o...`,
          },
        },
      },
      {
        id: 'march',
        name: 'March',
        about: 'A street beat for snare and bass drum.',
        fills: 'snare',
        forms: {
          '4/4': {
            simple: `
              S  o. o. oo o.
              K  o. .. o. ..`,
            main: `
              S  O.oo o.o. O.oo o.o.
              K  o... o... o... o...`,
            busy: `
              S  f.oo o.oo f.oo f.f.
              K  o... o... o... o...`,
          },
          '2/4': {
            simple: `
              S  oo o.
              K  o. ..`,
            main: `
              S  O.oo o.o.
              K  o... o...`,
            busy: `
              S  f.oo o.oo | f.oo f.f.
              K  o... o... | o... o...`,
          },
          '6/8': {
            fills: 'marchSix',
            simple: `
              S  o.o o..
              K  o.. o..`,
            main: `
              S  O.o ooo
              K  o.. o..`,
            busy: `
              S  f.o ooo | f.o f..
              K  o.. o.. | o.. o..`,
          },
        },
      },
    ],
  },
];

export const GROOVE_FILLS: Record<FillSet, GrooveFillTab[]> = {
  rock: [
    {
      beats: 2,
      tab: `
        S  oooo ....
        T  .... oo..
        F  .... ..oo
        K  o... o...`,
    },
    {
      beats: 1,
      tab: `
        S  oooo
        K  o...`,
    },
    {
      beats: 2,
      tab: `
        S  oo ..
        T  .. o.
        F  .. .o
        K  o. o.`,
    },
    {
      beats: 4,
      tab: `
        S  oooo .... .... ....
        T  .... oooo .... ....
        M  .... .... oooo ....
        F  .... .... .... oooo
        K  o... o... o... o...`,
    },
  ],
  funk: [
    {
      beats: 2,
      tab: `
        S  O.oo .oO.
        K  .o.. o..o`,
    },
    {
      beats: 1,
      tab: `
        S  oo.o
        K  ..o.`,
    },
    {
      beats: 4,
      tab: `
        S  O..O ..O. .O.. O.oo
        K  ..o. .o.. o..o ....`,
    },
  ],
  shuffle: [
    {
      beats: 2,
      tab: `
        S  ooo ...
        T  ... oo.
        F  ... ..o
        K  o.. o..`,
    },
    {
      beats: 1,
      tab: `
        S  ooo
        K  o..`,
    },
    {
      beats: 4,
      tab: `
        S  ooo ... ... ...
        T  ... ooo ... ...
        M  ... ... ooo ...
        F  ... ... ... ooo
        K  o.. o.. o.. o..`,
    },
  ],
  jazz: [
    {
      beats: 2,
      tab: `
        S  ooo ...
        T  ... o.o
        P  ... x..`,
    },
    {
      beats: 1,
      tab: `
        S  ooo
        P  x..`,
    },
    {
      beats: 2,
      tab: `
        S  o.O ..O
        K  ... o..
        P  ... x..`,
    },
    {
      beats: 4,
      tab: `
        S  ooo ... o.o ...
        T  ... ooo ... ...
        F  ... ... ... ooo
        P  ... x.. ... x..`,
    },
  ],
  brushes: [
    {
      beats: 1,
      tab: `
        S  ooo
        P  x..`,
    },
    {
      beats: 2,
      tab: `
        S  ooo o.o
        P  ... x..`,
    },
  ],
  latin: [
    {
      beats: 2,
      tab: `
        T  o.oo ....
        F  .... o.o.
        K  o... o...`,
    },
    {
      beats: 1,
      tab: `
        S  oo..
        T  ..oo
        K  o...`,
    },
    {
      beats: 4,
      tab: `
        S  O..O ..O. .... ....
        T  .... .... O..O ....
        F  .... .... .... o.o.
        K  o... o... o... o...`,
    },
  ],
  snare: [
    {
      beats: 2,
      tab: `
        S  oooo ooO.
        K  o... o...`,
    },
    {
      beats: 1,
      tab: `
        S  O.OO
        K  o...`,
    },
    {
      beats: 2,
      tab: `
        S  f.f. ooO.
        K  o... o...`,
    },
  ],
  slow: [
    {
      beats: 1,
      tab: `
        S  oo....
        T  ..oo..
        F  ....oo
        K  o.....`,
    },
    {
      beats: 1,
      tab: `
        S  oo.
        F  ..o
        K  o..`,
    },
    {
      beats: 2,
      tab: `
        S  ooo ...
        T  ... oo.
        F  ... ..o
        K  o.. o..`,
    },
  ],
  marchSix: [
    {
      beats: 1,
      tab: `
        S  oooooO
        K  o.....`,
    },
    {
      beats: 2,
      tab: `
        S  ooo O..
        K  o.. o..`,
    },
  ],
};

export const GROOVES: Groove[] = GROOVE_STYLES.flatMap((s) => s.grooves);

export function grooveById(id: string): Groove | undefined {
  return GROOVES.find((g) => g.id === id);
}
