# Cadenza

Write, play and print sheet music in your browser, on a computer or a phone. It works like Sibelius, and it installs as an app that runs offline.

## ✨ Features

- 🎼 **Write music.** Notes, chords and rests, up to four voices per staff (stems and colours as in Sibelius), ties, slurs, tuplets (2 to 9) and grace notes.
- 🪆 **Nested tuplets.** Put a tuplet inside a tuplet (a triplet inside a quintuplet): press another tuplet key on a note in a tuplet, or `Shift` + `P` for a triplet inside a triplet. They play, print and travel through MusicXML and MIDI.
- 🎨 **Add markings.** Accidentals, key and time signatures (any from 1 to 32 beats, common and cut time), articulations, bowings, dynamics from pppp to ffff with sf, sfz, rfz and fp (press pp, ff or sfz again for the next one), hairpins and glissandos (straight or wavy).
- ✂️ **Select, copy and transpose.** Select a passage across bars and staves, then copy, paste, repeat it or transpose it (or the whole score) to another key. On touch, press and hold a note to start, pinch to zoom.
- 🧩 **Arrange and transform.** Explode chords over several staves, reduce several staves onto one (or a piano's two), and invert, retrograde, double or halve a passage, or move it by steps in the key (`↑` `↓`): **Arrange** in the File menu or the passage bar.
- 🎤 **Lyrics and chords.** Type lyrics under the notes and chord symbols (Am7, Bb/D) above them.
- 🎻 **Text and string markings.** Tempo and expression text, rehearsal marks, a second verse of lyrics, fingering, string numbers, pizz./arco, harmonics and tremolos. Playback follows rit., accel., metronome marks, pizz. and tremolos.
- 📝 **Free text, more verses, fingered tremolos.** Staff text above or below a staff and system text over the system, dragged into place by mouse or finger; up to five verses of lyrics; two-note tremolos that play as they look.
- ✋ **Drag anything.** Dynamics, hairpins (whole or by either end), slurs (ends and arch), tempo and expression text, rehearsal marks, lyrics, chord symbols, fingering, string numbers, pedal marks, tuplet brackets, octave and trill lines, figured bass and Roman numerals move by hand from where they would sit (mouse, or press and hold on touch; arrow keys nudge), as in Sibelius; `Ctrl` + `Shift` + `P` resets them, and MusicXML keeps the offsets.
- 🎓 **Theory tools.** Figured bass (6/4, #6, 4-3) and Roman numerals (V7/V, viio7, Cad64, Ger+6) under the staff, with Suggest to name a chord; note names on the noteheads or as lyrics; a part-writing check for consecutive fifths and octaves, hidden ones and ranges, with Go to buttons; Respell and Respell for key.
- 🎺 **Many instruments.** Add, rename, reorder and mute them. Piano gets a grand staff. View the full score or one part.
- 🎷 **Transposing instruments.** Clarinets, saxophones, horn, B♭ trumpet, cor anglais and more show the notes their players read, in their own key. Switch to **Concert pitch** to see how everything sounds.
- 🔂 **Repeats and jumps.** Repeat barlines, 1st and 2nd endings, segno, coda, D.C. and D.S., pickup bars and clef changes. Playback follows them.
- 🧭 **Clefs and markers.** Treble 8vb clef for tenor voices (the SATB tenor uses it), clef changes anywhere in a bar (drawn small before the note), several jump markings per bar (Segno with To Coda), and bass clef for bass clarinet and baritone sax at concert pitch.
- 🥁 **Percussion.** Drum kit on a five-line percussion staff (hands up, feet down) and one-line snare, bass drum, cymbals, triangle, tambourine, woodblock and claps, plus timpani. A drum map turns each place and notehead (x, circled x, diamond, slash, triangle; on any staff too) into a sound; `Shift` + `1`–`0` or the **Drums** keys write the kit's sounds. Synthesised drums play back and export, MIDI uses channel 10, MusicXML keeps unpitched notes and noteheads.
- ▶️ **Play it back.** Hear your score. Playback follows dynamics, hairpins, articulations and glissandos.
- 🎻 **Sampled instruments.** Playback and audio export use recordings of real instruments. Each one downloads the first time a score plays it (or all at once from Practice) and then works offline; the built-in synth stands in until it arrives, or all the time if you choose it.
- 🎚️ **Mixer, swing and feel.** A channel strip per instrument (volume in dB, pan, reverb send, mute, solo) and a master strip, from Practice or the File menu; heard live while playing and saved with the score. Swing 8ths or 16ths (light, 2:1 or hard), also from tempo text like "Swing"; a Natural feel nudges timing and loudness a little and shapes phrases, the same every time. Audio export uses it all; MIDI export writes swing and controllers 7, 10 and 91.
- 🎧 **Practise and export audio.** Slow down or speed up, loop bars, add a metronome click and count-in, solo instruments. Save the score as a WAV file.
- ⌨️ **Keyboard or touch.** Sibelius-style shortcuts, or a touch keypad, an on-screen piano and Write mode.
- 🎛️ **Your own shortcuts.** Change any shortcut under **Help** → **Change shortcuts…**; Help and the keypad show your keys.
- 🔁 **MusicXML.** Export `.musicxml`. Import `.musicxml`, `.xml` and `.mxl` from other notation apps; what has to be approximated (64th notes, rarer dynamics, other octave clefs) is listed when the file opens.
- 📄 **Open PDFs from notation software.** Open (or drop) a PDF exported by MuseScore, LilyPond, Cadenza or another app that writes a SMuFL music font (Bravura and friends) or LilyPond's Emmentaler: staves, parts, clefs, keys, times, notes, chords, rests, dots, beams, ties, slurs, tuplets, two voices, articulations, dynamics, lyrics, chord symbols, title and composer are read from the drawing, in the browser and offline. Scanned or photographed music is a picture, not a drawing: Cadenza says so and points to an OMR program (Audiveris, MuseScore's PDF import, PlayScore, SmartScore) whose MusicXML opens here.
- 🎹 **MIDI.** Export and open `.mid` files, and play notes in from a MIDI keyboard (Chrome or Edge; turn it on in **Score setup**).
- 🎹 **Chord playback.** Chord symbols play along as block chords, piano comping, guitar strumming, bass and chords, or jazz (walking bass under drop-2 voicings or guitar shells), with voicings that move as little as they can; N.C. is silent and slash bars play too. Own **Chords** strip in the mixer, a switch in Practice, and its own tracks in MIDI export: **Score setup** → **Chord playback**.
- 🎸 **Guitar and rhythm section.** Tablature under a guitar or bass guitar staff, or in its place, with frets worked out from the notes (string numbers pick the string) in standard, drop D and other tunings; chord diagrams over chord symbols; beat and rhythm slashes for chord charts (they play silent). Tablature, tunings and slashes travel through MusicXML.
- 🤘 **Guitar techniques.** Bends and releases, slides, hammer-ons and pull-offs, tapping, palm mute and let ring, vibrato, natural and artificial harmonics, dead and ghost notes, and the string for each note of a chord, in notation and tablature (from the Strings keys on a guitar staff); they play as they sound and travel through MusicXML.
- 🎹 **Cross-staff notes, cues and ossias.** Move piano notes to the other hand's staff while they stay in their beam (`Ctrl` + `Shift` + `↑` `↓`); paste another instrument's passage as small, silent cue notes labelled with its name (shown in parts, and in the score if you like); add a small ossia staff over some bars and write another version in it. Find them in the menu and on the passage bar.
- 🦶 **Pedalling and smarter MIDI import.** Sustain pedal marks (Ped. and *) that playback, MIDI and MusicXML follow; opened MIDI files keep up to four voices per staff, tempo changes, pickups, triplets and the pedal, and split the piano by hand position.
- 🎬 **Record live and score to picture.** Play along with the click (`Ctrl` + `Shift` + `F`) on a MIDI keyboard, the computer keyboard or the on-screen piano, and the notes are written in as you play (16ths or eighths, triplets, both piano staves), one undo for the take. Attach a video that plays in step with the score, with timecode above each system, named hit points and **Find tempo** to land a bar on one (File menu → **Video and hit points…**).
- 🎻 **Lines and ornaments.** Octave lines (8va, 8vb, 15ma, 15mb) that shift what is shown but not what sounds, trill lines with an accidental, mordents and turns, breath marks and caesuras, arpeggios (across both piano staves), jazz falls, doits, scoops and plops, and pedal brackets; playback, MusicXML and undo follow them.
- 🎙️ **Sing or play notes in.** A microphone turns a single sung or played line into notes: one at a time at the cursor (step entry), or a real-time take with count-in and click, quantised like a recorded one. It doubles as a tuner with a cents needle, tuned to any A from 415 to 446 Hz (`Alt` + `I`, or **Practice** → **Microphone**).
- 🕰️ **Versions, comments and a timeline.** Save named versions of a score, preview, restore or compare them (changed bars are tinted and listed per instrument); stick comments on bars; see every bar on a timeline strip and click to jump or drag to select. Versions travel in the library backup.
- 🎻 **Performance mode and setlists.** Read from the screen on a stand, tablet or phone: **Perform** shows the score or a part full screen (and keeps the screen awake), one or two pages at a time, turned by a tap, a swipe, the arrow keys, `Space` or a Bluetooth page-turner pedal, with half-page turns, auto-scroll at the tempo and pages that follow playback. Setlists (under **Scores**) play several scores in order and travel in the backup.
- ✏️ **Pencil marks.** Draw over the score or a part like a pencil on paper (`Ctrl` + `Alt` + `P`, the **Pencil** button or the menu): pencil in graphite, red or blue, a highlighter, an eraser, three thicknesses, stylus pressure, and stamps (circle, breath, V, glasses, up and down bow). Marks stay with their bar when the music reflows, belong to the score or part they were drawn in, undo like any edit, can be hidden, and print.
- 💾 **Never lose work.** Autosaves in the browser. Save and open score files. Undo and redo everything, even after a reload: each score keeps its own undo history.
- 📚 **Score library.** Keep many scores in the browser. Open, rename, copy, delete (with undo) and search them under **Scores**.
- 🔀 **Tabs, devices and other apps.** Open tabs keep the library in step; back up every score to one file to move them to another device; paste ABC tunes or MusicXML from other apps, or drop `.musicxml`, `.mxl`, `.mid`, `.abc`, `.pdf` files on the window; two-key shortcuts (Ctrl + J then T) and shortcut sets you can export and import.
- 📤 **Export everything.** One **Export…** dialog for MusicXML (or compressed `.mxl`), MIDI, audio (WAV, MP3 or WebM), SVG or PNG pictures of a passage, a page or every page (1×, 2×, 4×, white or clear; the music font travels inside the SVG), **Copy as image**, and every part in one zip (MusicXML, MIDI and SVG pages, named "Title - Instrument").
- 📄 **Pages, parts and printing.** Page view on A4 or Letter with your choice of staff size, or continuous view that fits the screen. Parts get multi-bar rests. Add system and page breaks, then print the score, one part or every part, or save them as PDF.
- 🖨️ **PDF without the print dialog.** Save the score, the part shown, every part in one PDF (a bookmark for each instrument) or each part as its own PDF in a zip, as sharp vector pages on A4 or Letter with the music and text fonts inside (File menu → **Export PDF**, `Ctrl` + `Alt` + `E`, or **Export…** → PDF).
- 📐 **Layouts of their own.** The full score and each part keep their own system and page breaks and staff size, as in Sibelius. Drag the handle at the left of a system or staff to move it (on touch, press and hold it first); **Reset layout** puts it back. Printing all parts uses each part's layout.
- 📑 **Movements.** Split a score into movements, as Dorico's flows: each starts a new system (or page) with its own title, bar numbers from 1, key, time and tempo, in the score and every part. Playback stays in the movement you are in (or plays on), and you can export one movement as MusicXML. Add, rename, reorder and merge them under **Score setup** → **Movements**.
- 🧹 **Cleaner engraving.** Dynamics, hairpins, text, lyrics and chord symbols keep clear of the notes and of each other, and staves move apart where they would clash. Hide empty staves in the full score, and choose a house style (Classic, handwritten Jazz or Modern) and note spacing in **Score setup** → **View**.
- 🧾 **Templates and filters.** Start a score from a template (string quartet, SATB choir, concert band, jazz big band, lead sheet, rock band and more) with instruments, brackets and page style set up, or save your own. **Filter…** picks just the dynamics, top notes, a voice, lyrics... of a passage, to delete, move, articulate or copy as a line.
- 📴 **Works offline.** Install it as a PWA (an app you install from the browser) and use it with no network.
- ❓ **Built-in help.** Press `?` for a short guide and all the shortcuts.

## 🚀 Quick start

You need Node.js and npm.

```bash
npm install       # install packages (also sets up the Git hooks)
npm run dev       # start the app at http://localhost:5173
npm test          # run the tests
npm run build     # check types and build to dist/
npm run preview   # try the built app, with offline support
```

`dist/` can be served from any folder on any static web server. Installing and offline use need HTTPS (or `localhost`).

## 🎹 How to write music

1. Open the menu and pick **New score…** (or **Open the example score**). Each one is added to **Scores**.
2. Click or tap a rest in the score. The blue box shows where the next note goes.
3. Pick a note length: keys `1`–`6`, or the keypad.
4. Add the note: type `A`–`G`, tap a piano key, or turn on **Write** (`N`) and tap the staff. The cursor moves on.
5. Fix a note: `↑` `↓` to move it, `7` `8` `9` for natural, sharp and flat.
6. The keypad groups its keys by category: **Notes**, **Marks** (articulations, hairpins, dynamics), **Lines** (slurs, glissandos, grace notes, tuplets, pedal, slashes), **Text** (lyrics, chords, tempo, staff text, figured bass, numerals), **Strings**, **Drums** (noteheads and drum sounds) and **Ornament** (mordents, turns, breaths, arpeggios, octave lines, jazz marks). Less common tools are in the menu, folded into groups.
7. Press `Space` (or ▶️) to listen, and `Space` again to pause; the next `Space` carries on from there. Use **Score setup** for instruments, key and time.

## ⌨️ Keyboard shortcuts

These are the defaults. To change one, open **Help** and choose **Change shortcuts…** (or **Keyboard shortcuts…** in the menu); your keys are kept in this browser. On a Mac, use `⌘` for `Ctrl` (the app shows ⌘, ⌥ and ⇧ there). The list of commands lives in `src/ui/keymap.ts`.

| Keys | Action |
| --- | --- |
| `A`–`G` | Write that note and move on |
| `Shift` + `A`–`G` | Add that note to the chord |
| `1` `2` `3` `4` `5` `6` | 32nd, 16th, eighth, quarter, half, whole |
| `.` / `0` | Dotted / rest |
| `7` `8` `9` | Natural, sharp, flat |
| `↑` `↓` | Move note a step (`Ctrl`: an octave) |
| `←` `→` | Previous or next note (`Ctrl`: bar) |
| `Alt` + `↑` `↓` | Staff above or below |
| `Alt` + `1` – `4` | Write in voice 1, 2, 3 or 4 |
| `Shift` + `1`–`9`, `0` | Drum staff: write sound 1 to 10 of the drum map (bass drum, snare, hi-hat, open hi-hat, crash, ride, three toms, hi-hat pedal) |
| `Ctrl` + `L` / `Ctrl` + `K` | Type lyrics / chord symbols (`Space` moves on, `Enter` finishes) |
| `Ctrl` + `Alt` + `L` | Type lyrics in verse 2 (while typing lyrics: the next verse, up to 5) |
| `Ctrl` + `Shift` + `X` / `Ctrl` + `Alt` + `X` | Staff text / system text at the note (drag to move, double-click to edit, `Delete` removes it) |
| `Ctrl` + `Shift` + `P` | Reset position: a dragged mark (or every mark of the selected notes) goes back where it would sit; a selected mark moves with `←` `→` `↑` `↓` (`Ctrl`: further) |
| `Alt` + `T` | Two-note tremolo with the next note (again for 2 and 3 beams, then off) |
| `Alt` + `S` / `Alt` + `Shift` + `S` | Show the bar or passage as beat slashes / rhythm slashes (again for notes) |
| `Ctrl` + `Alt` + `T` / `Ctrl` + `E` | Tempo text / expression text |
| `Ctrl` + `Alt` + `F` | Fingering |
| `Ctrl` + `Alt` + `B` / `Ctrl` + `Alt` + `R` | Figured bass (`/` stacks, `-` for 4-3) / Roman numeral (Suggest names the chord) |
| `Alt` + `Enter` (or keypad `Enter`) / `Shift` + `Alt` + `Enter` | Respell the notes (C♯ ↔ D♭) / respell them for the key (Sibelius uses keypad `Enter`) |
| `Alt` + `R` | Rehearsal mark (Sibelius uses `Ctrl` + `R`, which reloads the page in a browser) |
| `T` | Tie to the next note |
| `S` / `Shift` + `S` | Slur to the next note (again to stretch) / shorten it |
| `H` / `Shift` + `H` | Crescendo / diminuendo hairpin |
| `L` / `Shift` + `L` | Glissando to the next note: straight / wavy |
| `P` | Triplet (`Ctrl` + `2`–`9` for other tuplets, in the installed app). In a tuplet of another size it nests; the same size removes it |
| `Shift` + `P` | Triplet inside the tuplet at the cursor, even inside a triplet |
| `Alt` + `P` | Sustain pedal: Ped., then *, then a change, then none (on a passage: pedal over it) |
| `Alt` + `8` / `Alt` + `Shift` + `8` | Octave line 8va / 8vb from the note to the next, or over the passage (`Alt` + `9`: 15ma / 15mb) |
| `Alt` + `Shift` + `T` | Trill line over the note, or over the passage |
| `Alt` + `M` / `Alt` + `Shift` + `M` | Mordent / inverted mordent |
| `Alt` + `G` / `Alt` + `Shift` + `G` | Turn / inverted turn |
| `Alt` + `,` | Breath mark, then caesura, then none |
| `Alt` + `A` | Arpeggio: plain, arrow up, arrow down, none |
| `Alt` + `J` | Jazz mark: fall, doit, scoop, plop, none |
| `Alt` + `B` / `Alt` + `Shift` + `B` | Guitar bend (½, full, 1½, 2) / bend and release, pre-bend, pre-bend and release |
| `Alt` + `H` | Hammer-on or pull-off to the next note |
| `Alt` + `L` / `Alt` + `Shift` + `L` | Guitar slide to the next note (shift, then legato) / slide in or out |
| `Alt` + `V` | Vibrato, then wide vibrato |
| `Alt` + `U` / `Alt` + `Shift` + `U` | Palm mute (P.M.) / let ring, over the note or passage |
| `/` / `Alt` + `/` | Grace note / appoggiatura before the note (again for another) |
| `Delete` | Turn the note into a rest |
| `Shift` + click, `Shift` + `←` `→` | Select a passage (`Ctrl`: by bar; `Shift` + `Alt` + `↑` `↓`: more staves) |
| `Ctrl` + `A` | Select everything |
| `Ctrl` + `C` / `X` / `V` | Copy, cut, paste at the selected note |
| `R` | Repeat the note or passage after itself |
| `Ctrl` + `Shift` + `↑` `↓` | Move the note or passage to the staff above or below (a piano's other hand), or back |
| `Ctrl` + `Shift` + `Alt` + `V` | Paste as cue: the copied passage in small, silent notes in a spare voice |
| `Ctrl` + `Shift` + `Alt` + `F` | Filter: select only the dynamics, top notes, a voice... of the passage (or the whole score) |
| `↑` `↓` on a passage | Move it a step (`Ctrl`: an octave, `Shift`: a semitone) |
| `N` | Write mode on or off |
| `Space` | Play or pause: the cursor stops on the note reached, and the next `Space` carries on from that beat (`Esc` stops without moving the cursor) |
| `Ctrl` + `Shift` + `F` | Record from the selected bar (play along with the click; `Space` or `Esc` stops) |
| `Alt` + `I` | Microphone: sing or play notes in (step entry, a real-time take or the tuner, as chosen under Practice); again or `Esc` stops |
| `Esc` | Stop, clear the passage, leave Write mode, or clear the selection |
| `Ctrl` + `B` | Add a bar at the end |
| `Ctrl` + `Z` / `Ctrl` + `Y` | Undo / redo |
| `Ctrl` + `S` / `Ctrl` + `O` | Save file / open file |
| `Ctrl` + `Alt` + `S` | Save a named version of the score |
| `Ctrl` + `Alt` + `E` | Export the score or the part shown as a PDF |
| `Alt` + `C` | Comment on the selected note's bar |
| `Ctrl` + `Alt` + `M` | Show or hide the timeline |
| `Ctrl` + `Alt` + `P` | Pencil marks: draw on the score (`Esc` leaves) |
| `Ctrl` + `Alt` + `Shift` + `P` | Performance mode (then `←` `→`, `Page Up` / `Page Down`, `Space` or a pedal turn pages, `P` plays, `Esc` leaves) |
| `?` | Help |

## 🗂️ Project layout

```
src/
  model/    The score and every edit to it (plain TypeScript, no React)
  render/   Draws the score with VexFlow
  audio/    Playback with the Web Audio API
  io/       MusicXML, MIDI, PDF reading and score files
  state/    App state, autosave, undo, and the commands the UI calls
  ui/       Top bar, keypad, piano, setup panel, dialogs, shortcuts
tests/      Vitest tests
```

**How it works:** a score is plain JSON. Every edit makes a new copy and never changes the old one, so undo is just a list of old scores. That list is kept per score in IndexedDB, each distinct bar stored once, so undo survives a reload. Every bar is always kept exactly full; the tests check this after each kind of edit.

## 🤝 Contributing

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org): `type: what changed`.

Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`, `revert`.

```
feat: add grace notes
fix: keep slurs on the right staff
docs: explain keyboard shortcuts
```

[Husky](https://typicode.github.io/husky/) sets up the Git hooks when you run `npm install`:

- **pre-commit** checks types and runs the tests.
- **commit-msg** uses [commitlint](https://commitlint.js.org) to reject badly formed messages.

On GitHub, CI (`.github/workflows/ci.yml`) checks types, runs the tests and builds every pull request and every push to `main`.

## 🚧 Not done yet

- PDF import of scans (use an OMR program), of Sibelius's Opus and Finale's Maestro fonts (untested), of more than two voices on a staff, grace notes, hidden or empty staves left out of a system, and repeats, endings, hairpins and other lines
- Two-note tremolos between eighths or shorter (written as beamed notes), and lines on free text
- Tuplets nested more than two deep, and nested pairs that need finer timing (5 in 5, 7 in 7, 4 in 4, 2 in 4, 4 in 2, 9 with 3, 6 or 9)
- Sampled glockenspiel (it uses the built-in synth), and recordings at more than one dynamic level
- MIDI import of pitch bends, soft and sostenuto pedals; pedal brackets per part (the setting is for the whole score)
- Octave lines for one voice alone (a line covers the whole staff), and dragging ornaments, articulations and pedal brackets by hand; hand offsets per part (they are score-wide), and dragged marks pushing other marks out of the way
- Pasting LilyPond, and ABC beyond one voice (grace notes and lyrics are left out)
- Moving a staff on one system only (a dragged staff moves on every system of its layout)
- Cross-staff notes keeping clear of the other staff's own notes and rests at the same moment, and chords split across both staves; ossias in MusicXML (they are left out) and ossia clefs of their own (an ossia follows its staff's clefs)
- Syncing scores between devices without a backup file (there is no server)
- "Show tablature" exported as two MusicXML staves (it travels as one staff with its tuning and frets), palm mute read from other apps' P.M. text lines (only Cadenza's own marks are read), and techniques on grace notes
- Theory: Suggest reads the key signature as a major key or its relative minor (no modes), and does not know cadential 6/4s or chords with added notes; the checker compares chord notes by their place from the top, and checks hidden fifths and octaves between the outer voices only
- Microphone input: one line at a time (no chords), no rests written in step entry, and dynamics are not read from how loud a note is
- Recording: pedal and velocity (dynamics) from a take, and recording over repeats; the video is not kept between visits (attach it again) and timecode and hit points show on screen only, not in print
- Editing a drum map (which sound each place and notehead plays), sampled drums, and percussion staves with two or three lines
- Humanised timing in MIDI export (the file stays on the grid), mixer automation over time, and swing on tuplets
- Pickup bars at the start of a later movement, and movements read from MusicXML files of other apps (Cadenza's own files keep them)
- Arranging with instrument ranges in mind (Explode and Reduce don't move notes into an instrument's range), and Reduce into more than two voices
- Comparing two older versions with each other (only a version with the open score), movements in the timeline, and comments in MusicXML
- Performance mode: auto-scroll follows the bars as written (not repeats and jumps)
- PDF export of a selected passage only, and text in PDFs is set without kerning
- Pencil marks in SVG, PNG and zip exports (they print, and go into exported PDFs), a lasso to move marks, and erasing part of a line (the eraser takes whole lines)
- Notes shorter than a 32nd (64ths are rounded to 32nds, and a 64th then landing on the note before is left out), treble 8va and bass 8vb clefs (drawn without their 8), and guitar staves in treble 8vb (a guitar keeps its octave-up treble clef)
- Templates: a tuba (brass templates use a bass trombone), and brackets in MusicXML; filters can't hide items, and copying a filter makes a line of top notes, bottom notes or one voice only
- Chord playback: no drum groove, one style for the whole score, and the ballad feel (below 80 bpm) reads the opening tempo only
- Short names on later systems only when empty staves are hidden; Jazz style for text measured inside VexFlow (fingering, the opening metronome mark) uses the classic font's widths

## 🙏 Credits

- Music is drawn with [VexFlow](https://github.com/vexflow/vexflow) (MIT licence), using the Bravura, Academico, Petaluma and Petaluma Script fonts (SIL Open Font License).
- The interface uses Instrument Sans and EB Garamond (SIL Open Font License).
- PDF export uses [jsPDF](https://github.com/parallax/jsPDF) and [svg2pdf.js](https://github.com/yWorks/svg2pdf.js) (MIT licence), loaded only when a PDF is made. The fonts it embeds are renamed TrueType derivatives of the fonts above, as the SIL Open Font License asks of modified versions (Bravura as Cadenza PDF Music, Petaluma as Cadenza PDF Music Hand, Academico as Cadenza PDF Text, Petaluma Script as Cadenza PDF Text Hand, EB Garamond as Cadenza PDF Serif, Instrument Sans as Cadenza PDF Sans); they and their licences are in `src/render/pdfFonts`, made by `scripts/pdf-fonts.py`.
- MP3 export uses [`@breezystack/lamejs`](https://github.com/breezystack/lamejs), a JavaScript port of LAME (LGPL-3.0). It is loaded as its own unmodified file (`assets/lamejs-*.js`), only when an MP3 is exported (by the background worker that encodes it), so it can be swapped for another build of the library.
- Instrument recordings come from the FluidR3 GM SoundFont by Frank Wen (MIT licence), as rendered to MP3 by Benjamin Gleitzman's [midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts) (published there under CC BY 3.0). They are taken from the npm packages `soundfont-for-samplers` (MIT, by K.G.Studio) and, for the choir, `pepperscore-sounds-core` (its FluidR3 files are CC BY 3.0). The build copies a subset (about one note in three) into `sounds/`; the packs are listed in `scripts/sounds.mjs`.
