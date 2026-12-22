/**
 * Play-along practice, the part that runs in the browser: the app listens to one part being played
 * and compares it with what is written. The thinking is in audio/playAlong.ts; what is shown, and
 * the settings, in playAlongView.ts.
 *
 *  - Wait for me: the cursor stands on the next note and moves on when it is played. Silent, apart
 *    from the keys themselves, so it works from a microphone in any room.
 *  - In time: a bar of clicks, then the ordinary player plays on at the practice speed with the part
 *    being practised silent, and notes are timed against the audio clock (as in a recorded take).
 *
 * Notes come from a MIDI keyboard, the microphone (micInput.ts, the same detector as note entry) or
 * the keys on screen and the computer keyboard. MIDI and screen keys carry the moment they were
 * pressed. A microphone does not: a fixed allowance (MIC_ALLOWANCE) covers the usual delay, and the
 * judge takes off a steady lateness it finds in the playing, so there is nothing to calibrate.
 *
 * Nothing here touches the score or the undo history. The marks live in the view and go when the
 * notes or bars of the score change, when another score is opened, or when the summary is closed.
 */
import {
  MIC_ALLOWANCE,
  TimedJudge,
  WaitFollower,
  duesOf,
  eventKey,
  eventMarks,
  spotList,
  summarise,
  type Due,
  type MarkKind,
  type Unit,
  type UnitMark,
} from '../audio/playAlong';
import { midiName } from '../audio/pitchDetect';
import { player, SOUND_FAILED } from '../audio/player';
import { countInClicks, practicePlan, type PracticeSettings } from '../audio/practice';
import { withChordPlay } from '../model/chordplay';
import { movementAt } from '../model/movements';
import { drumKit, soundForGm } from '../model/percussion';
import { pitchLabel, spellMidi } from '../model/pitch';
import { barNumber, clefAt, keyAt } from '../model/score';
import type { NoteEvent, Score } from '../model/types';
import { allEvents } from '../model/voices';
import { displayScore, partShift } from '../model/written';
import { setLoopBars, setView, stopPlayback, visiblePartIds } from './commands';
import { micRunning, micView, startMic, stopMic } from './micInput';
import { disableMidiKeyboard, enableMidiKeyboard, midiKeyboard } from './midiKeyboard';
import { ALONG_OFF, alongView, setAlongKeys, setAlongView, type AlongInput, type AlongMode, type AlongSettings, type AlongSummary } from './playAlongView';
import { qwertyNote, QWERTY_HIGH_C, QWERTY_LOW_C } from './recordKeys';
import { finishRecording, isRecording } from './recorder';
import { store } from './store';
import { keepAwake } from './wakeLock';

/** Which bars: `to` null plays on from `from` to the end, repeats and jumps included. */
export interface AlongPlace {
  from: number;
  to: number | null;
}

/** What to practise: the staves of one part, and where. */
export interface AlongRequest {
  partIds: string[];
  place: AlongPlace;
}

interface Run {
  request: AlongRequest;
  score: Score;
  mode: AlongMode;
  input: AlongInput;
  settings: AlongSettings;
  dues: Due[];
  units: Unit[];
  follower: WaitFollower | null;
  judge: TimedJudge | null;
  /** The practice settings it started with. */
  practice: PracticeSettings;
  /** The music's first beat on the performance.now() clock (kept up to date from the audio clock). */
  startMs: number;
  count: { time: number }[];
  countLength: number;
  /** Semitones from a key pressed to the note it stands for. */
  shift: number;
  instrument: string;
  /** Names of the notes as shown on the staff, by event. */
  shown: Map<string, NoteEvent>;
  timer: number;
  heard: number;
  /** The marks last shown, to tell when they change. */
  signature: string;
  over: boolean;
  /** Computer keys held, and the C that A plays. */
  keys: Map<string, number>;
  qwertyC: number;
  cleanup: (() => void)[];
}

let run: Run | null = null;
let last: AlongRequest | null = null;
/** A start waiting for permission: closing cancels it. */
let ticket = 0;

const NO_MIDI = 'No MIDI keyboard was found. Plug one in and start again, or choose another way to play.';

/** Practise a part. Answers null once it is under way, or why it could not start, in plain words. */
export async function startPlayAlong(request: AlongRequest): Promise<string | null> {
  closePlayAlong();
  // From the click itself: asking for the microphone may outlast it, and audio would then not start.
  player.wake();
  if (isRecording()) finishRecording();
  if (micRunning()) stopMic();
  if (store.get().playing) stopPlayback();
  last = request;

  const s = store.get();
  const { score } = s;
  const { settings } = alongView();
  const { mode, input } = settings;
  const parts = score.parts.filter((p) => request.partIds.includes(p.id));
  if (!parts.length) return 'Choose a part to play first.';
  if (input === 'mic' && drumKit(parts[0].instrument)) return 'The microphone hears pitched notes, not drums. Choose a MIDI keyboard or the on-screen keys.';

  const { from, to } = request.place;
  const sound = settings.sound[input === 'mic' ? 'mic' : 'keys'];
  const mine = new Set(parts.map((p) => p.id));
  // Soloing only the part being practised would leave nothing to play along with.
  const solo = s.practice.solo.filter((id) => !mine.has(id));
  const practice: PracticeSettings = {
    ...s.practice,
    solo,
    loop: to !== null,
    once: true,
    loopFrom: from,
    loopTo: to ?? from,
    metronome: sound.click,
    countIn: 1,
    // The microphone would hear the longer click sounds as notes.
    ...(input === 'mic' && (s.practice.clickSound === 'beep' || s.practice.clickSound === 'cowbell') ? { clickSound: 'click' as const } : {}),
  };
  const heardParts = score.parts.map((p) => (mine.has(p.id) || !sound.others ? { ...p, muted: true } : p));
  const heard: Score = { ...(sound.others ? score : withChordPlay(score, { muted: true })), parts: heardParts };
  const plan = practicePlan(heard, from, practice);
  const dues = duesOf(score, [...mine], plan);
  if (!dues.length) return 'There is nothing to play there: only rests.';

  const mic = input === 'mic';
  const hear = { oneLine: mic, anyOctave: settings.anyOctave[mic ? 'mic' : 'keys'] };
  const follower = mode === 'wait' ? new WaitFollower(dues, hear) : null;
  const judge = mode === 'time' ? new TimedJudge(dues, { ...hear, latency: mic ? MIC_ALLOWANCE : 0 }) : null;

  const mineNow = ++ticket;
  setAlongView({ ...ALONG_OFF, phase: 'starting', mode, input, what: describe(score, parts, from, to), of: dues.length });
  const fail = (text: string) => {
    if (mineNow === ticket) closePlayAlong();
    return text;
  };
  let wasMidi = true;
  if (mic) {
    await startMic('along', {
      note: (e, stampMs) => (e.on ? heardNote(e.note, stampMs) : run?.follower?.release(e.note)),
      ended: () => finishPlayAlong(),
    });
    if (mineNow !== ticket) return null;
    if (!micRunning()) return fail(micView().error ?? 'The microphone could not be started.');
  } else if (input === 'midi') {
    wasMidi = midiKeyboard().on;
    if (!wasMidi) await enableMidiKeyboard();
    if (mineNow !== ticket) return null;
    if (midiKeyboard().kind !== 'connected') {
      const why = midiKeyboard();
      if (!wasMidi) disableMidiKeyboard();
      return fail(why.kind === 'error' ? why.status : NO_MIDI);
    }
  }
  // Edited, or another score opened, while the browser was asking.
  if (store.get().score !== score) {
    if (mic) stopMic();
    if (!wasMidi) disableMidiKeyboard();
    return fail('The score changed. Start again.');
  }

  const shift = partShift(score, parts[0].id, s.concertPitch)?.semitones ?? 0;
  const count = countInClicks(score, from, practice.speed);
  const r: Run = {
    request,
    score,
    mode,
    input,
    settings,
    dues,
    units: (follower ?? judge)!.units,
    follower,
    judge,
    practice: s.practice,
    startMs: performance.now() + count.length * 1000,
    count: count.clicks,
    countLength: count.length,
    shift: input === 'midi' && !settings.keysWritten ? 0 : shift,
    instrument: parts[0].instrument,
    shown: shownEvents(score, s.concertPitch, dues),
    timer: 0,
    heard: 0,
    signature: '',
    over: false,
    keys: new Map(),
    qwertyC: clefAt(parts[0], from) === 'bass' ? 48 : 60,
    cleanup: [],
  };
  run = r;
  // Asked for only to practise: afterwards its keys must not start writing notes.
  if (!wasMidi) r.cleanup.push(disableMidiKeyboard);
  if (input === 'keys' && !s.showPiano) {
    store.set({ showPiano: true });
    r.cleanup.push(() => store.set({ showPiano: false }));
  }
  if (s.view !== 'all' && !visiblePartIds(s).some((id) => mine.has(id))) setView('all');
  store.set({ range: null, rangeEnds: null, textEntry: null, freeEntry: null, item: null, notice: null });
  setAlongKeys(onKey);
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  r.cleanup.push(() => {
    setAlongKeys(null);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('keyup', onKeyUp, true);
  });
  // The screen stays on until the summary is closed.
  r.cleanup.push(keepAwake());

  if (follower) {
    setAlongView({ phase: 'running' });
    showNext(r);
  } else {
    store.set({ playing: true, playhead: { time: 0, measureIdx: from, tick: 0 } });
    player.play(
      heard,
      from,
      (playhead) => store.set({ playhead }),
      (failed) => {
        if (!failed) return finishPlayAlong(true);
        // Nothing was judged: no summary.
        closePlayAlong();
        store.set({ notice: { text: SOUND_FAILED, kind: 'error' } });
      },
      practice,
    );
    r.startMs = player.musicStart() ?? r.startMs;
    setAlongView({ phase: 'counting', bar: barNumber(score, from) });
    r.timer = window.setInterval(tick, 50);
  }
  r.cleanup.push(store.subscribe(watch));
  return null;
}

/** Play the same again, or the bars given (which become the loop). */
export function playAlongAgain(bars?: { from: number; to: number }): Promise<string | null> {
  const request = last;
  if (!request) return Promise.resolve(null);
  if (bars) setLoopBars(bars.from, bars.to);
  return startPlayAlong(bars ? { ...request, place: { ...bars } } : request);
}

/** The score, or something else that plays, changed under the session. */
function watch(): void {
  const r = run;
  if (!r) return;
  const s = store.get();
  // The mixer is saved with the score too, but changes no notes.
  if (s.score.parts !== r.score.parts || s.score.bars !== r.score.bars || s.score.tempo !== r.score.tempo) {
    closePlayAlong();
    return;
  }
  if (r.over) return;
  // In time, a new speed, loop or swing would start the ordinary playback over again: stop before it does.
  if (r.mode === 'time' ? !s.playing || s.practice !== r.practice || s.score !== r.score : s.playing) finishPlayAlong();
}

// --- Notes in ----------------------------------------------------------------------------------

/** A key from a MIDI keyboard, the on-screen piano or the computer keyboard. */
function onKey(note: number, on: boolean, stampMs?: number): void {
  const r = run;
  if (!r) return;
  const sounding = note + r.shift;
  if (!on) {
    r.follower?.release(sounding);
    return;
  }
  if (r.input !== 'midi' || r.settings.hearKeys) player.liveNote(sounding, r.instrument);
  // From the microphone only what is heard counts, or a key would count twice.
  if (r.input !== 'mic') heardNote(sounding, stampMs);
}

/** A note starts, at sounding pitch. */
function heardNote(note: number, stampMs?: number): void {
  const r = run;
  if (!r || r.over) return;
  // An event's own time, unless the browser stamps it with another clock.
  const now = performance.now();
  const at = stampMs !== undefined && stampMs > 0 && Math.abs(now - stampMs) < 2000 ? stampMs : now;
  r.heard++;
  if (r.judge) {
    r.judge.hit(note, songTime(r, at));
    showTimed(r);
    return;
  }
  const f = r.follower!;
  const answer = f.hit(note, at / 1000);
  if (answer === 'wrong') say(r, 'wrong', note);
  if (answer === 'next' || answer === 'done') {
    say(r, 'right');
    showMarks(r, f.marks);
  }
  if (answer === 'done') finishPlayAlong(true);
  else if (answer !== 'wrong' && answer !== 'free') showNext(r);
}

/** Wait for me: leave this note and go on to the next. */
export function skipAlong(): void {
  const r = run;
  if (!r?.follower || r.over) return;
  r.follower.skip();
  showMarks(r, r.follower.marks);
  if (r.follower.done) finishPlayAlong(true);
  else showNext(r);
}

// --- What is shown -------------------------------------------------------------------------------

/** Seconds since the first beat, by the audio clock (which can start late, or drift from the page's). */
function songTime(r: Run, stampMs: number): number {
  r.startMs = player.musicStart() ?? r.startMs;
  return (stampMs - r.startMs) / 1000;
}

let serial = 0;
function say(r: Run, kind: MarkKind, heard?: number): void {
  setAlongView({ answer: { kind, serial: ++serial, ...(heard === undefined ? {} : { heard: heardName(r, heard) }) } });
}

/** The name of a note heard, as it would be written for the part. */
function heardName(r: Run, note: number): string {
  const kit = drumKit(r.instrument);
  if (kit) return soundForGm(kit, note)?.name ?? 'another sound';
  const shift = partShift(r.score, r.request.partIds[0], store.get().concertPitch)?.semitones ?? 0;
  return shift ? pitchLabel(spellMidi(note - shift, keyAt(r.score, 0))) : midiName(note);
}

function showMarks(r: Run, marks: (UnitMark | null)[]): void {
  const signature = marks.map((m) => (m ? (m.timing ?? m.status)[0] : '-')).join('');
  if (signature === r.signature) return;
  r.signature = signature;
  setAlongView({ marks: eventMarks(r.units, marks, true) });
}

/** Wait for me: put the cursor on the next note and name it. */
function showNext(r: Run): void {
  const f = r.follower!;
  const due = r.dues[f.index];
  const notes = f.waitingFor().flatMap((u) => u.notes);
  const names = new Map(notes.map((n) => [n.midi, noteName(r, n)]));
  setAlongView({
    at: f.index,
    bar: barNumber(r.score, due.measureIdx),
    next: [...names].sort((a, b) => a[0] - b[0]).map(([, name]) => name),
    nextKeys: [...new Set(due.notes.map((n) => eventKey(n.partId, n.eventId)))],
  });
  const head = store.get().playhead;
  if (head?.measureIdx !== due.measureIdx || head.tick !== due.tick) store.set({ playhead: { time: due.time, measureIdx: due.measureIdx, tick: due.tick } });
}

function noteName(r: Run, n: Due['notes'][number]): string {
  const kit = drumKit(r.instrument);
  if (kit) return soundForGm(kit, n.midi)?.name ?? 'Drum';
  const p = r.shown.get(eventKey(n.partId, n.eventId))?.pitches[n.index];
  return p ? pitchLabel(p) : midiName(Math.round(n.midi));
}

/** In time: the count-in, then the marks as each note's time goes by. */
function tick(): void {
  const r = run;
  if (!r?.judge || r.over) return;
  const now = songTime(r, performance.now());
  if (now < 0) {
    const beat = r.count.filter((c) => c.time <= now + r.countLength).length;
    if (beat !== alongView().beat) setAlongView({ beat });
    return;
  }
  if (alongView().phase === 'counting') setAlongView({ phase: 'running' });
  const bar = barNumber(r.score, store.get().playhead?.measureIdx ?? r.request.place.from);
  if (bar !== alongView().bar) setAlongView({ bar });
  showTimed(r, now);
}

function showTimed(r: Run, now = songTime(r, performance.now())): void {
  const marks = r.judge!.marks(now);
  // The newest note judged: said in a word, large.
  let newest = -1;
  marks.forEach((m, i) => {
    if (m) newest = i;
  });
  const before = r.signature;
  showMarks(r, marks);
  if (newest < 0 || r.signature === before) return;
  const mark = marks[newest]!;
  say(r, mark.status === 'right' ? (mark.timing ?? 'right') : mark.status, mark.heard);
  setAlongView({ at: r.units[newest].due + 1 });
}

/** The practised staves' events as shown (written pitch), by event, for naming notes. */
function shownEvents(score: Score, concert: boolean, dues: Due[]): Map<string, NoteEvent> {
  const wanted = new Set(dues.flatMap((d) => d.notes.map((n) => eventKey(n.partId, n.eventId))));
  const out = new Map<string, NoteEvent>();
  for (const part of displayScore(score, concert).parts) {
    for (const m of part.measures) for (const ev of allEvents(m)) if (wanted.has(eventKey(part.id, ev.id))) out.set(eventKey(part.id, ev.id), ev);
  }
  return out;
}

/** "Violin, bars 5–8". */
function describe(score: Score, parts: Score['parts'], from: number, to: number | null): string {
  const a = barNumber(score, from);
  const end = to ?? movementAt(score, from).last;
  const b = barNumber(score, end);
  return `${parts[0].name}, ${end === from ? `bar ${a}` : `bars ${a}–${b}`}`;
}

// --- Ending -------------------------------------------------------------------------------------

/** Stop listening and sum up. `ended`: it ran to its end, rather than being stopped. */
export function finishPlayAlong(ended = false): void {
  const r = run;
  if (!r || r.over) return;
  r.over = true;
  const now = r.judge ? (ended ? Infinity : songTime(r, performance.now())) : 0;
  window.clearInterval(r.timer);
  if (r.input === 'mic' && micRunning()) stopMic();
  if (r.judge && store.get().playing) stopPlayback();
  else if (!store.get().playing) store.set({ playhead: null });
  const marks = r.judge ? r.judge.marks(now) : r.follower!.marks;
  const sum = summarise(r.dues, r.units, marks);
  // Stopped before anything was due: nothing to sum up.
  if (!sum.total) {
    closePlayAlong();
    return;
  }
  const name = (m: number) => barNumber(r.score, m);
  const stopped = ended ? -1 : marks.findIndex((m) => !m);
  const summary: AlongSummary = {
    ...sum,
    mode: r.mode,
    input: r.input,
    stoppedAt: stopped < 0 ? null : name(r.dues[r.units[stopped].due].measureIdx),
    silent: r.heard === 0,
    spots: sum.weak.map((w) => ({ ...w, label: spotList([w], name) })),
  };
  setAlongView({ phase: 'done', next: [], nextKeys: [], answer: null, marks: eventMarks(r.units, marks, false), summary });
}

/** Put everything away: listening, the summary and the marks. */
export function closePlayAlong(): void {
  ticket++;
  const r = run;
  run = null;
  if (r) {
    r.over = true;
    window.clearInterval(r.timer);
    if (r.input === 'mic' && micRunning()) stopMic();
    // The session's own playback, not one started since.
    if (r.judge && alongView().phase !== 'done' && store.get().playing) stopPlayback();
    if (!store.get().playing && store.get().playhead) store.set({ playhead: null });
    for (const c of r.cleanup) c();
  } else if (alongView().phase === 'starting' && micView().running === 'along') stopMic();
  if (alongView().phase !== 'off') setAlongView(ALONG_OFF);
}

// --- The computer keyboard ------------------------------------------------------------------------

/**
 * While playing, no shortcut may write a note by accident: Esc and Space stop, → skips, and with
 * the on-screen keys chosen the letters play. The bar's own buttons keep Space and Enter.
 */
function onKeyDown(e: KeyboardEvent): void {
  const r = run;
  if (!r) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest?.('dialog[open], input, textarea, select')) return;
  const plays = r.input === 'keys' && !e.ctrlKey && !e.metaKey && !e.altKey ? qwertyNote(e.key, r.qwertyC) : null;
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopImmediatePropagation();
    if (r.over) closePlayAlong();
    else finishPlayAlong();
    return;
  }
  if (r.over) {
    // Letters still being played as it ended must not be typed into the score.
    if (plays !== null) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Tab') return;
  e.stopImmediatePropagation();
  if ((e.key === ' ' || e.key === 'Enter') && target?.closest?.('.along-bar button, .piano button')) return;
  if (e.key === ' ') {
    e.preventDefault();
    finishPlayAlong();
    return;
  }
  if (e.key === 'ArrowRight' && r.follower) {
    e.preventDefault();
    if (!e.repeat) skipAlong();
    return;
  }
  if (r.input !== 'keys') return;
  const key = e.key.toLowerCase();
  if (key === 'z' || key === 'x') {
    e.preventDefault();
    if (!e.repeat) r.qwertyC = Math.max(QWERTY_LOW_C, Math.min(QWERTY_HIGH_C, r.qwertyC + (key === 'z' ? -12 : 12)));
    return;
  }
  if (plays === null) return;
  e.preventDefault();
  if (e.repeat || r.keys.has(key)) return;
  r.keys.set(key, plays);
  onKey(plays, true, e.timeStamp);
}

function onKeyUp(e: KeyboardEvent): void {
  const key = e.key.toLowerCase();
  const note = run?.keys.get(key);
  if (note === undefined) return;
  run!.keys.delete(key);
  onKey(note, false, e.timeStamp);
}
