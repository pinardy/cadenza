# Cadenza

Write, play and print sheet music in your browser, on a computer or a phone. It works like Sibelius and installs as an app that runs offline.

**Try it:** https://pinardy.github.io/cadenza/

![Cadenza on a computer: the example score, Ode to Joy for soprano and cello with lyrics, chord symbols and dynamics, beside the note keypad and the Properties panel for the selected note](docs/screenshot.png)

## ✨ Features

- 🎼 **Notation:** up to four voices per staff, chords, ties, slurs, tuplets (nested too), grace notes, dynamics, articulations, ornaments, octave and trill lines, quarter-tones (half sharps and flats, played and exported at true pitch), repeats and jumps, bar repeat signs (%), lyrics (up to five verses), chord symbols (as typed, as capo shapes, or as Nashville numbers), text, figured bass and Roman numerals.
- 🎺 **Instruments:** 67 instruments, from harp and organ to ukulele and synth; full scores and parts with their own layouts, transposing instruments and concert pitch, piano grand staff with cross-staff notes, percussion and drum kits (with a library of drum grooves and fills), guitar, bass and ukulele tablature and techniques, cues and ossias.
- ✏️ **Editing:** keyboard (Sibelius-style, customisable) or touch keypad, on-screen piano, MIDI keyboard, live recording and microphone input. Select, copy, transpose, arrange, filter, find and replace text (lyrics, chord symbols, text marks and titles), and drag any mark into place. Undo survives reloads.
- 🎹 **Harmony suggestions:** `Edit` → `Arrange` → `Harmonise…` suggests chords for a melody, plays them, offers others for any spot, and writes them as chord symbols or as alto, tenor and bass parts.
- ▶️ **Playback:** sampled instruments, a mixer, swing, chord-symbol accompaniment, a practice mode (tempo, loops, click), play-along practice that listens and marks your notes, and a tuner.
- 📄 **Layout and printing:** page or continuous view, house styles, templates, movements, a title page (subtitle, lyricist, arranger, dedication, copyright), and PDF export of the score or every part: one page per sheet, two side by side (2-up), or a booklet to print double-sided and fold.
- 🔁 **Import and export:** MusicXML, MIDI, ABC, audio (WAV, MP3, WebM: the whole mix, a file per instrument with an optional click, or a practice track without one part), SVG and PNG. PDFs exported by notation software (MuseScore, LilyPond, Cadenza) open as editable scores; scans need an OMR program such as Audiveris first.
- 📚 **Library:** many scores in the browser, with autosave, named versions, comments, setlists, a performance mode for reading on a stand, backups to move to another device, and, in Chrome and Edge on a computer, the whole library kept in a folder you choose.
- 🔗 **Share by link:** `File` → `Copy link…` packs the whole score into a link (`#score=…`). Nothing is uploaded: the link itself holds the music, and whoever opens it gets a copy. Links over about 8,000 characters may be cut by some apps, and a score that needs more than 100,000 has to be sent as a file.
- 💾 **Files:** in Chrome and Edge, `Ctrl` + `S` saves back to the score's own file (elsewhere it downloads a copy). The installed app opens score files from the system and, on Android, files shared to it. **Scores** → **Keep scores in a folder…** keeps one file per score in a folder (say one inside Dropbox or iCloud Drive) and brings in files that are new or newer there, so that service carries scores between devices. A score changed on two devices at once is kept twice (one as a “conflicted copy”); deleting on one side never deletes on the other.

Press `?` in the app for a guide and every keyboard shortcut.

## 🚀 Quick start

You need Node.js 22 or later and npm.

```bash
npm install       # install packages and Git hooks
npm run dev       # start the app at http://localhost:5173
npm test          # run the tests
npm run lint      # run ESLint
npm run build     # check types and build to dist/
npm run preview   # try the built app, with offline support
npm run e2e       # smoke-test the build in Chromium (once: npx playwright install chromium)
```

`dist/` can be served from any static web server. Every push to `main` that passes CI is published to GitHub Pages (`.github/workflows/deploy.yml`). Installing and offline use need HTTPS (or `localhost`).

## 🎹 Writing music

1. Pick **New score…** or **Open the example score** from the menu.
2. Click a rest, choose a length with `1`–`6`, then type `A`–`G`.
3. `↑` `↓` move a note, `7` `8` `9` add a natural, sharp or flat.
4. `Space` plays and pauses.

| Keys | Action |
| --- | --- |
| `A`–`G` / `Shift` + `A`–`G` | Write a note / add it to the chord |
| `1`–`6`, `.`, `0` | 32nd to whole note, dot, rest |
| `` ` `` | 64th note (the key left of `1`) |
| `Ctrl` + `Alt` + `2`–`9` (`Shift` for below) | Add a note a 2nd to a 9th above the note, in the key |
| `T` / `S` / `P` | Tie / slur / triplet |
| `Alt` + `.` / `Alt` + `Shift` + `.` / `Alt` + `-` / `Alt` + `6` | Staccato / accent / tenuto / marcato |
| `Ctrl` + `L` / `Ctrl` + `K` | Lyrics / chord symbols |
| `Ctrl` + `Z` / `Ctrl` + `Y` | Undo / redo |
| `Ctrl` + `H` (or `Ctrl` + `F`) | Find and replace text |
| `Ctrl` + `S` / `Ctrl` + `Shift` + `S` / `Ctrl` + `O` | Save / save as / open |
| `Ctrl` + `=` / `-` / `0`, `Ctrl` + scroll | Zoom in / out / back to 100% |
| `Ctrl` + `Alt` + `G` | Go to a bar number or rehearsal mark |
| `Alt` or `F10` | Go to the menu bar |
| `Ctrl` + `/` | Search commands |
| `Shift` + `F10` | Right-click menu for the selection |
| `?` | Help and all shortcuts |

On a computer, every command is also in the menu bar, and right-clicking a note, rest, bar or mark shows its commands. The **View** menu docks the keypad and a **Properties** panel beside the score; a status bar at the foot shows the selection, page and zoom.

Shortcuts can be changed under **Help** → **Change shortcuts…**. On a Mac, use `⌘` for `Ctrl`.

## 🗂️ Project layout

```
src/
  model/    The score and every edit to it (plain TypeScript, no React)
  render/   Draws the score with VexFlow
  audio/    Playback with the Web Audio API
  io/       MusicXML, MIDI, PDF and score files
  state/    App state, autosave, undo, and the commands the UI calls
  ui/       React components
tests/      Vitest tests
```

A score is immutable JSON: every edit makes a new copy, so undo is a list of old scores.

## 🚧 Known limits

- PDF import reads vector PDFs only (not scans), up to 60 pages and two voices per staff; it skips cue notes, octave lines, pedalling and unboxed plain rehearsal marks, and parts with no names on hidden-staff systems are matched by clef alone. Sibelius and Finale fonts are untested.
- Notes shorter than a 64th, and tuplets nested more than two deep.
- Microtones finer than a quarter-tone. In MIDI export each instrument with quarter-tones takes a second channel; when a score needs more than 15, some quarter-tones are rounded down to the semitone. Tablature shows the fret below a quarter-tone.
- No syncing between devices on its own (there is no server): move a backup file, or, in Chrome and Edge on a computer, keep the scores in a folder that a service such as Dropbox syncs. Folder sync does not carry deletions, setlists, named versions or undo history, and is only offered where the browser can write to folders (not Firefox, Safari or most phones). A link can carry a small score to another device, as a copy.
- Microphone input reads one line at a time.

## 🙏 Credits

- Music is drawn with [VexFlow](https://github.com/vexflow/vexflow) (MIT) using the Bravura, Academico, Petaluma and Petaluma Script fonts; the interface uses Instrument Sans and EB Garamond (all SIL Open Font License). PDF export embeds renamed copies of these fonts ("Cadenza PDF …"), as the licence asks of modified versions; they and their licences are in `src/render/pdfFonts`. The build serves the music fonts as font files (`scripts/musicFonts.mjs`) and copies the licences to `licenses/`.
- PDF export uses [jsPDF](https://github.com/parallax/jsPDF) and [svg2pdf.js](https://github.com/yWorks/svg2pdf.js) (MIT); PDF import uses [PDF.js](https://github.com/mozilla/pdf.js) (Apache 2.0).
- MP3 export uses [`@breezystack/lamejs`](https://github.com/breezystack/lamejs) (LGPL-3.0), loaded as its own unmodified file so it can be swapped.
- Instrument sounds come from the FluidR3 GM SoundFont by Frank Wen (MIT), as rendered by Benjamin Gleitzman's [midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts) (CC BY 3.0), via the npm packages `soundfont-for-samplers` and `pepperscore-sounds-core`.
