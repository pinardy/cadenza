import { beforeEach, describe, expect, it } from 'vitest';
import type { DurationBase, Step } from '../src/model/types';
import {
  COMMANDS,
  ariaShortcut,
  assignBinding,
  bindingFromEvent,
  comboId,
  commandFor,
  defaultBindings,
  detectMac,
  dispatch,
  findConflict,
  formatBinding,
  formatFamily,
  helpRows,
  mergeBindings,
  parseOverrides,
  removeBinding,
  reservedReason,
  resetCommand,
  setOverride,
  type Binding,
  type CommandLayer,
  type KeyCommand,
} from '../src/ui/keymap';

// --- A stub command layer that records calls --------------------------------------------------

interface Ctx {
  playing: boolean;
  range: boolean;
  pencil: boolean;
  embedded: boolean;
  reinput?: boolean;
}

function stubLayer(ctx: Ctx, calls: string[], onHelp?: () => void): CommandLayer {
  const handler: ProxyHandler<object> = {
    get(_t, name: string) {
      if (name === 'state') return () => ({ playing: ctx.playing, range: ctx.range ? {} : null, pencil: ctx.pencil, reinput: ctx.reinput ? {} : null });
      if (name === 'embedded') return ctx.embedded;
      if (name === 'help') return () => (onHelp ? onHelp() : calls.push('help()'));
      if (name === 'then') return undefined;
      return (...args: unknown[]) => {
        calls.push(`${name}(${args.map((a) => JSON.stringify(a)).join(',')})`);
        return undefined;
      };
    },
  };
  return new Proxy({}, handler) as CommandLayer;
}

// --- The shortcut chain as it was before the keymap (src/ui/useShortcuts.ts), for comparison ---

const DURATION_KEYS: Record<string, DurationBase> = { '1': '32', '2': '16', '3': '8', '4': 'q', '5': 'h', '6': 'w' };

function legacy(e: KeyboardEvent, c: CommandLayer, onHelp: () => void): boolean {
  const cmd = c;
  const store = { get: () => c.state() };
  const embedded = c.embedded;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key;
  const lower = key.toLowerCase();
  let handled = true;

  // Theory tools (ahead of Ctrl+B, which the old chain caught with any other modifier).
  if (mod && e.altKey && !e.shiftKey && e.code === 'KeyB') cmd.startText('figured');
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyR') cmd.startText('roman');
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyS') cmd.saveVersionPrompt();
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyM') cmd.toggleTimeline();
  // Go to bar
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyG') cmd.openGoToBar();
  // Find and replace
  else if (mod && !e.altKey && !e.shiftKey && (lower === 'h' || lower === 'f')) cmd.openFindReplace();
  // Performance mode
  else if (mod && e.altKey && e.shiftKey && e.code === 'KeyP') cmd.perform();
  // Direct PDF export
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyE') {
    if (!embedded) cmd.exportPdfView();
  }
  // Pencil marks
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyP') cmd.togglePencilMarks();
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyC') cmd.addCommentHere();
  else if (mod && lower === 'z') e.shiftKey ? cmd.redo() : cmd.undo();
  else if (mod && lower === 'y') cmd.redo();
  else if (mod && lower === 's') {
    if (!embedded) e.shiftKey ? cmd.saveFileAs() : cmd.saveFile();
  } else if (mod && !e.altKey && (key === '=' || key === '+')) cmd.zoomIn();
  // Command search
  else if (mod && !e.altKey && key === '/') cmd.commandSearch();
  else if (mod && !e.altKey && key === '-') cmd.zoomOut();
  else if (mod && !e.altKey && key === '0') cmd.resetZoom();
  else if (mod && lower === 'o') void cmd.openFile();
  else if (mod && lower === 'b') cmd.addBarAtEnd();
  else if (mod && !e.altKey && lower === 'a') cmd.selectAll();
  else if (mod && !e.altKey && lower === 'c') cmd.copySelection();
  // Text leftovers: staff text, system text, two-note tremolo.
  else if (mod && e.shiftKey && !e.altKey && lower === 'x') cmd.startFreeText('above');
  // Live recording
  else if (mod && e.shiftKey && !e.altKey && lower === 'f') cmd.toggleRecording();
  // Drag items: Reset position.
  else if (mod && e.shiftKey && !e.altKey && lower === 'p') cmd.resetPosition();
  // Microphone input
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyI') cmd.toggleMic();
  // Re-input pitches
  else if (mod && e.shiftKey && !e.altKey && lower === 'i') cmd.toggleReinput();
  else if (mod && !e.altKey && lower === 'x') cmd.cutSelection();
  else if (mod && !e.altKey && lower === 'v') void cmd.paste();
  else if ((key === 'ArrowUp' || key === 'ArrowDown') && e.shiftKey && e.altKey) cmd.extendRangeStaff(key === 'ArrowUp' ? -1 : 1);
  // Staves: cross-staff notes and Paste as cue.
  else if ((key === 'ArrowUp' || key === 'ArrowDown') && e.shiftKey && mod && !e.altKey) cmd.crossStaff(key === 'ArrowUp' ? -1 : 1);
  else if (mod && e.shiftKey && e.altKey && e.code === 'KeyV') cmd.pasteAsCue();
  // Filters
  else if (mod && e.shiftKey && e.altKey && e.code === 'KeyF') cmd.openFilter();
  else if ((key === 'ArrowUp' || key === 'ArrowDown') && e.shiftKey && !mod && store.get().range) cmd.rangeSemitone(key === 'ArrowUp' ? 1 : -1);
  else if ((key === 'ArrowLeft' || key === 'ArrowRight') && e.shiftKey && !e.altKey) {
    const dir = key === 'ArrowLeft' ? -1 : 1;
    if (mod) cmd.extendRangeBar(dir);
    else cmd.extendRange(dir);
  } else if (mod && e.altKey && !e.shiftKey && (key === 'ArrowUp' || key === 'ArrowDown')) cmd.quarterTone(key === 'ArrowUp' ? 1 : -1); // Quarter-tones
  else if (key === 'ArrowUp') e.altKey ? cmd.moveStaff(-1) : cmd.nudge(mod ? 7 : 1);
  else if (key === 'ArrowDown') e.altKey ? cmd.moveStaff(1) : cmd.nudge(mod ? -7 : -1);
  else if (key === 'ArrowLeft') mod ? cmd.moveBar(-1) : cmd.move(-1);
  else if (key === 'ArrowRight') mod ? cmd.moveBar(1) : cmd.move(1);
  // Interval entry (added with the interval entry work), ahead of the tuplets.
  else if (mod && e.altKey && /^Digit[2-9]$/.test(e.code)) cmd.addInterval(Number(e.code.slice(5)), e.shiftKey ? -1 : 1);
  else if (mod && /^[2-9]$/.test(key) && key !== '8') cmd.tuplet(Number(key));
  else if (e.altKey && !mod && /^Digit[1-4]$/.test(e.code)) cmd.setVoice(Number(e.code.slice(5)) as 1 | 2 | 3 | 4);
  else if (e.altKey && !mod && (e.code === 'Slash' || e.code === 'NumpadDivide')) cmd.addGrace(false);
  // Text and string markings (added with the text and string markings work).
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyL') cmd.startText('lyric2');
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyT') cmd.startText('tempo');
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyF') cmd.startText('finger');
  else if (mod && e.altKey && !e.shiftKey && e.code === 'KeyX') cmd.startFreeText('system');
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyT') cmd.twoNoteTremolo();
  else if (mod && !e.altKey && !e.shiftKey && lower === 'e') cmd.startText('expr');
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyR') cmd.rehearsalMark();
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyP') cmd.pedal();
  // Guitar and rhythm section: slashes.
  else if (e.altKey && !mod && e.code === 'KeyS') cmd.slashes(e.shiftKey ? 'rhythm' : 'beat');
  // Bar repeats.
  else if (e.altKey && !mod && e.code === 'Digit5') cmd.barRepeat(e.shiftKey ? 2 : 1);
  else if (e.altKey && !mod && key === 'Enter') e.shiftKey ? cmd.respellToKey() : cmd.respell();
  else if (mod && !e.shiftKey && !e.altKey && lower === 'l') cmd.startText('lyric');
  else if (mod && !e.shiftKey && !e.altKey && lower === 'k') cmd.startText('chord');
  // Lines and ornaments (added with the lines and ornaments work).
  else if (e.altKey && !mod && e.code === 'Digit8') cmd.octaveLine(e.shiftKey ? '8vb' : '8va');
  else if (e.altKey && !mod && e.code === 'Digit9') cmd.octaveLine(e.shiftKey ? '15mb' : '15ma');
  // Courtesy accidentals
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'Digit7') cmd.courtesyAccidental();
  else if (e.altKey && !mod && e.shiftKey && e.code === 'KeyT') cmd.trillLine();
  else if (e.altKey && !mod && e.code === 'KeyM') cmd.ornament(e.shiftKey ? 'invmordent' : 'mordent');
  else if (e.altKey && !mod && e.code === 'KeyG') cmd.ornament(e.shiftKey ? 'invturn' : 'turn');
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'Comma') cmd.breathMark();
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyA') cmd.arpeggio();
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyJ') cmd.jazzMark();
  // Guitar techniques (added with the guitar techniques work).
  else if (e.altKey && !mod && e.code === 'KeyB') cmd.guitarTech(e.shiftKey ? 'release' : 'bend');
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyH') cmd.guitarTech('hopo');
  else if (e.altKey && !mod && e.code === 'KeyL') cmd.guitarTech(e.shiftKey ? 'slideInOut' : 'slide');
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyV') cmd.guitarTech('vibrato');
  else if (e.altKey && !mod && e.code === 'KeyU') cmd.guitarTech(e.shiftKey ? 'ring' : 'pm');
  // Articulations (added with the interval entry work).
  else if (e.altKey && !mod && e.code === 'Period') cmd.articulation(e.shiftKey ? 'accent' : 'staccato');
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'Minus') cmd.articulation('tenuto');
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'Digit6') cmd.articulation('marcato');
  // Stems and beams (added with the stems and beams work).
  else if (e.altKey && !mod && e.code === 'KeyK') cmd.beam(e.shiftKey ? 'join' : 'break');
  else if (e.altKey && !mod && !e.shiftKey && e.code === 'KeyN') cmd.beam('none');
  // Percussion: Shift + a digit key writes a drum sound.
  else if (e.shiftKey && !mod && !e.altKey && /^Digit\d$/.test(e.code)) cmd.drumSound((Number(e.code.slice(5)) + 9) % 10);
  else if (mod || e.altKey) handled = false;
  else if (key === '/') cmd.addGrace(true);
  else if (/^[a-g]$/.test(lower)) cmd.enterLetter(lower.toUpperCase() as Step, e.shiftKey);
  else if (DURATION_KEYS[key]) cmd.chooseBase(DURATION_KEYS[key]);
  // 64th notes: the key left of 1.
  else if (e.code === 'Backquote') cmd.chooseBase('64');
  else if (key === '.') cmd.toggleDot();
  else if (key === '0') cmd.enterRest();
  else if (key === '7') cmd.accidental(0);
  else if (key === '8') cmd.accidental(1);
  else if (key === '9') cmd.accidental(-1);
  else if (lower === 't') cmd.tie();
  else if (lower === 's') e.shiftKey ? cmd.slurShorter() : cmd.slur();
  else if (lower === 'p') e.shiftKey ? cmd.nestTuplet(3) : cmd.tuplet(3);
  else if (lower === 'h') cmd.hairpin(e.shiftKey ? 'dim' : 'cresc');
  else if (lower === 'l') cmd.gliss(e.shiftKey ? 'wavy' : 'straight');
  else if (lower === 'n') cmd.togglePencil();
  else if (lower === 'x') cmd.flipStem();
  else if (lower === 'r' && !e.shiftKey) cmd.repeatSelection();
  else if (key === 'Delete' || key === 'Backspace') cmd.deleteSelected();
  else if (key === ' ') cmd.togglePlayback();
  else if (key === '?') onHelp();
  else if (key === 'Escape') {
    const s = store.get();
    if (s.playing) cmd.stopPlayback();
    else if (s.range) cmd.clearRange();
    else if (s.reinput) cmd.stopReinput();
    else if (s.pencil) cmd.togglePencil();
    else cmd.select(null);
  } else handled = false;
  return handled;
}

// --- Event helpers ------------------------------------------------------------------------------

const SHIFTED: Record<string, string> = { '1': '!', '2': '@', '3': '#', '4': '$', '5': '%', '6': '^', '7': '&', '8': '*', '9': '(', '0': ')', '.': '>', '/': '?' };
const CODES: Record<string, string> = { '.': 'Period', '/': 'Slash', ' ': 'Space', '`': 'Backquote' };

interface Press {
  key: string;
  code?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  alt?: boolean;
}

function codeFor(base: string): string {
  if (/^[a-z]$/i.test(base)) return `Key${base.toUpperCase()}`;
  if (/^\d$/.test(base)) return `Digit${base}`;
  return CODES[base] ?? base;
}

/** A key press on a US layout: Shift changes the character, the code stays. */
function press(base: string, mods: Omit<Press, 'key'> = {}, keyOverride?: string): KeyboardEvent {
  let key = base;
  if (mods.shift && /^[a-z]$/.test(base)) key = base.toUpperCase();
  else if (mods.shift && SHIFTED[base]) key = SHIFTED[base];
  return new KeyboardEvent('keydown', {
    key: keyOverride ?? key,
    code: mods.code ?? codeFor(base),
    ctrlKey: !!mods.ctrl,
    metaKey: !!mods.meta,
    shiftKey: !!mods.shift,
    altKey: !!mods.alt,
    cancelable: true,
  });
}

function runNew(e: KeyboardEvent, ctx: Ctx): { calls: string[]; handled: boolean } {
  const calls: string[] = [];
  const handled = dispatch(e, stubLayer(ctx, calls), defaultBindings());
  expect(e.defaultPrevented).toBe(handled);
  return { calls, handled };
}

function runOld(e: KeyboardEvent, ctx: Ctx): { calls: string[]; handled: boolean } {
  const calls: string[] = [];
  const layer = stubLayer(ctx, calls);
  const handled = legacy(e, layer, () => calls.push('help()'));
  return { calls, handled };
}

const CTX: Ctx = { playing: false, range: false, pencil: false, embedded: false };
const describeEvent = (e: KeyboardEvent) => `${e.ctrlKey ? 'Ctrl+' : ''}${e.metaKey ? 'Meta+' : ''}${e.altKey ? 'Alt+' : ''}${e.shiftKey ? 'Shift+' : ''}${e.key}[${e.code}]`;

beforeEach(() => {
  document.body.innerHTML = '';
});

// --- 1. Every documented shortcut does what it did ---------------------------------------------

/** The shortcuts as listed in the Help dialog and README before the keymap, with what each calls. */
const DOCUMENTED: [label: string, e: () => KeyboardEvent, ctx: Partial<Ctx>, expected: string[]][] = [
  ...'abcdefg'.split('').map((l): [string, () => KeyboardEvent, Partial<Ctx>, string[]] => [l.toUpperCase(), () => press(l), {}, [`enterLetter("${l.toUpperCase()}",false)`]]),
  ...'abcdefg'.split('').map((l): [string, () => KeyboardEvent, Partial<Ctx>, string[]] => [`Shift+${l}`, () => press(l, { shift: true }), {}, [`enterLetter("${l.toUpperCase()}",true)`]]),
  ...Object.entries(DURATION_KEYS).map(([k, v]): [string, () => KeyboardEvent, Partial<Ctx>, string[]] => [k, () => press(k), {}, [`chooseBase("${v}")`]]),
  // 64th notes: the key left of 1, so 1 to 6 keep their values.
  ['` 64th note', () => press('`'), {}, ['chooseBase("64")']],
  ['.', () => press('.'), {}, ['toggleDot()']],
  ['0 rest', () => press('0'), {}, ['enterRest()']],
  ['7', () => press('7'), {}, ['accidental(0)']],
  ['8', () => press('8'), {}, ['accidental(1)']],
  ['9', () => press('9'), {}, ['accidental(-1)']],
  ['T', () => press('t'), {}, ['tie()']],
  ['S', () => press('s'), {}, ['slur()']],
  ['Shift+S', () => press('s', { shift: true }), {}, ['slurShorter()']],
  ['P', () => press('p'), {}, ['tuplet(3)']],
  ['Shift+P', () => press('p', { shift: true }), {}, ['nestTuplet(3)']],
  ['Alt+P', () => press('p', { alt: true }), {}, ['pedal()']],
  ...[2, 3, 4, 5, 6, 7, 9].map((n): [string, () => KeyboardEvent, Partial<Ctx>, string[]] => [`Ctrl+${n}`, () => press(String(n), { ctrl: true }), {}, [`tuplet(${n})`]]),
  ...[2, 3, 9].map((n): [string, () => KeyboardEvent, Partial<Ctx>, string[]] => [`Cmd+${n}`, () => press(String(n), { meta: true }), {}, [`tuplet(${n})`]]),
  ['H', () => press('h'), {}, ['hairpin("cresc")']],
  ['Shift+H', () => press('h', { shift: true }), {}, ['hairpin("dim")']],
  ['L', () => press('l'), {}, ['gliss("straight")']],
  ['Shift+L', () => press('l', { shift: true }), {}, ['gliss("wavy")']],
  ['/', () => press('/'), {}, ['addGrace(true)']],
  ['numpad /', () => press('/', { code: 'NumpadDivide' }), {}, ['addGrace(true)']],
  ['Alt+/', () => press('/', { alt: true }), {}, ['addGrace(false)']],
  ['Alt+/ (Mac types ÷)', () => press('/', { alt: true }, '÷'), {}, ['addGrace(false)']],
  ['Alt+numpad /', () => press('/', { alt: true, code: 'NumpadDivide' }), {}, ['addGrace(false)']],
  ['Ctrl+L', () => press('l', { ctrl: true }), {}, ['startText("lyric")']],
  ['Cmd+L', () => press('l', { meta: true }), {}, ['startText("lyric")']],
  ['Ctrl+K', () => press('k', { ctrl: true }), {}, ['startText("chord")']],
  ['Ctrl+Alt+L', () => press('l', { ctrl: true, alt: true }), {}, ['startText("lyric2")']],
  ['Ctrl+Alt+T', () => press('t', { ctrl: true, alt: true }), {}, ['startText("tempo")']],
  ['Ctrl+Alt+F', () => press('f', { ctrl: true, alt: true }), {}, ['startText("finger")']],
  ['Ctrl+E', () => press('e', { ctrl: true }), {}, ['startText("expr")']],
  ['Alt+R', () => press('r', { alt: true }), {}, ['rehearsalMark()']],
  ['Ctrl+Shift+X', () => press('x', { ctrl: true, shift: true }), {}, ['startFreeText("above")']],
  ['Ctrl+Alt+X', () => press('x', { ctrl: true, alt: true }), {}, ['startFreeText("system")']],
  ['Ctrl+Shift+F', () => press('f', { ctrl: true, shift: true }), {}, ['toggleRecording()']],
  ['Ctrl+Shift+P', () => press('p', { ctrl: true, shift: true }), {}, ['resetPosition()']],
  ['Alt+I', () => press('i', { alt: true }), {}, ['toggleMic()']],
  ['Alt+T', () => press('t', { alt: true }, '†'), {}, ['twoNoteTremolo()']],
  ['Alt+S', () => press('s', { alt: true }, 'ß'), {}, ['slashes("beat")']],
  ['Alt+Shift+S', () => press('s', { alt: true, shift: true }, 'Í'), {}, ['slashes("rhythm")']],
  ['Alt+5', () => press('5', { alt: true }, '∞'), {}, ['barRepeat(1)']],
  ['Alt+Shift+5', () => press('5', { alt: true, shift: true }, 'ﬁ'), {}, ['barRepeat(2)']],
  // Theory tools
  ['Ctrl+Alt+B', () => press('b', { ctrl: true, alt: true }), {}, ['startText("figured")']],
  ['Ctrl+Alt+R', () => press('r', { ctrl: true, alt: true }), {}, ['startText("roman")']],
  ['Alt+Enter', () => press('Enter', { alt: true }), {}, ['respell()']],
  ['Shift+Alt+Enter', () => press('Enter', { alt: true, shift: true }), {}, ['respellToKey()']],
  // Lines and ornaments
  ['Alt+8', () => press('8', { alt: true }, '•'), {}, ['octaveLine("8va")']],
  ['Alt+Shift+8', () => press('8', { alt: true, shift: true }, '°'), {}, ['octaveLine("8vb")']],
  ['Alt+9', () => press('9', { alt: true }, 'ª'), {}, ['octaveLine("15ma")']],
  ['Alt+Shift+9', () => press('9', { alt: true, shift: true }), {}, ['octaveLine("15mb")']],
  // Courtesy accidentals (Alt + 7 types ¶ on a Mac)
  ['Alt+7', () => press('7', { alt: true }, '¶'), {}, ['courtesyAccidental()']],
  ['Alt+Shift+T', () => press('t', { alt: true, shift: true }), {}, ['trillLine()']],
  ['Alt+M', () => press('m', { alt: true }, 'µ'), {}, ['ornament("mordent")']],
  ['Alt+Shift+M', () => press('m', { alt: true, shift: true }), {}, ['ornament("invmordent")']],
  ['Alt+G', () => press('g', { alt: true }, '©'), {}, ['ornament("turn")']],
  ['Alt+Shift+G', () => press('g', { alt: true, shift: true }), {}, ['ornament("invturn")']],
  ['Alt+,', () => press(',', { alt: true, code: 'Comma' }, '≤'), {}, ['breathMark()']],
  ['Alt+A', () => press('a', { alt: true }, 'å'), {}, ['arpeggio()']],
  ['Alt+J', () => press('j', { alt: true }, '∆'), {}, ['jazzMark()']],
  // Guitar techniques
  ['Alt+B', () => press('b', { alt: true }, '∫'), {}, ['guitarTech("bend")']],
  ['Alt+Shift+B', () => press('b', { alt: true, shift: true }), {}, ['guitarTech("release")']],
  ['Alt+H', () => press('h', { alt: true }, '˙'), {}, ['guitarTech("hopo")']],
  ['Alt+L', () => press('l', { alt: true }, '¬'), {}, ['guitarTech("slide")']],
  ['Alt+Shift+L', () => press('l', { alt: true, shift: true }), {}, ['guitarTech("slideInOut")']],
  ['Alt+V', () => press('v', { alt: true }, '√'), {}, ['guitarTech("vibrato")']],
  ['Alt+U', () => press('u', { alt: true }), {}, ['guitarTech("pm")']],
  ['Alt+Shift+U', () => press('u', { alt: true, shift: true }), {}, ['guitarTech("ring")']],
  // Stems and beams
  ['X', () => press('x'), {}, ['flipStem()']],
  ['Alt+K', () => press('k', { alt: true }, '˚'), {}, ['beam("break")']],
  ['Alt+Shift+K', () => press('k', { alt: true, shift: true }), {}, ['beam("join")']],
  ['Alt+N', () => press('n', { alt: true }, 'Dead'), {}, ['beam("none")']],
  ['N', () => press('n'), {}, ['togglePencil()']],
  ['↑', () => press('ArrowUp'), {}, ['nudge(1)']],
  ['↓', () => press('ArrowDown'), {}, ['nudge(-1)']],
  ['Ctrl+↑', () => press('ArrowUp', { ctrl: true }), {}, ['nudge(7)']],
  ['Ctrl+↓', () => press('ArrowDown', { ctrl: true }), {}, ['nudge(-7)']],
  // Quarter-tones
  ['Ctrl+Alt+↑', () => press('ArrowUp', { ctrl: true, alt: true }), {}, ['quarterTone(1)']],
  ['Ctrl+Alt+↓', () => press('ArrowDown', { ctrl: true, alt: true }), {}, ['quarterTone(-1)']],
  ['←', () => press('ArrowLeft'), {}, ['move(-1)']],
  ['→', () => press('ArrowRight'), {}, ['move(1)']],
  ['Ctrl+←', () => press('ArrowLeft', { ctrl: true }), {}, ['moveBar(-1)']],
  ['Cmd+→', () => press('ArrowRight', { meta: true }), {}, ['moveBar(1)']],
  ['Alt+↑', () => press('ArrowUp', { alt: true }), {}, ['moveStaff(-1)']],
  ['Alt+↓', () => press('ArrowDown', { alt: true }), {}, ['moveStaff(1)']],
  ['Shift+←', () => press('ArrowLeft', { shift: true }), {}, ['extendRange(-1)']],
  ['Shift+→', () => press('ArrowRight', { shift: true }), {}, ['extendRange(1)']],
  ['Ctrl+Shift+←', () => press('ArrowLeft', { ctrl: true, shift: true }), {}, ['extendRangeBar(-1)']],
  ['Ctrl+Shift+→', () => press('ArrowRight', { ctrl: true, shift: true }), {}, ['extendRangeBar(1)']],
  ['Shift+Alt+↑', () => press('ArrowUp', { shift: true, alt: true }), {}, ['extendRangeStaff(-1)']],
  ['Shift+Alt+↓', () => press('ArrowDown', { shift: true, alt: true }), { range: true }, ['extendRangeStaff(1)']],
  ['Shift+↑ on a range', () => press('ArrowUp', { shift: true }), { range: true }, ['rangeSemitone(1)']],
  ['Shift+↓ on a range', () => press('ArrowDown', { shift: true }), { range: true }, ['rangeSemitone(-1)']],
  ['Shift+↑ without a range', () => press('ArrowUp', { shift: true }), {}, ['nudge(1)']],
  ['Shift+↓ without a range', () => press('ArrowDown', { shift: true }), {}, ['nudge(-1)']],
  ['Alt+1', () => press('1', { alt: true }, '¡'), {}, ['setVoice(1)']],
  ['Alt+2', () => press('2', { alt: true }, '™'), {}, ['setVoice(2)']],
  ['Alt+3', () => press('3', { alt: true }, '£'), {}, ['setVoice(3)']],
  ['Alt+4', () => press('4', { alt: true }, '¢'), {}, ['setVoice(4)']],
  ['Delete', () => press('Delete'), {}, ['deleteSelected()']],
  ['Backspace', () => press('Backspace'), {}, ['deleteSelected()']],
  ['Space', () => press(' '), {}, ['togglePlayback()']],
  ['Ctrl+Z', () => press('z', { ctrl: true }), {}, ['undo()']],
  ['Ctrl+Y', () => press('y', { ctrl: true }), {}, ['redo()']],
  ['Ctrl+Shift+Z', () => press('z', { ctrl: true, shift: true }), {}, ['redo()']],
  ['Cmd+Shift+Z', () => press('z', { meta: true, shift: true }), {}, ['redo()']],
  ['Ctrl+S', () => press('s', { ctrl: true }), {}, ['saveFile()']],
  ['Ctrl+S embedded', () => press('s', { ctrl: true }), { embedded: true }, []],
  ['Ctrl+Shift+S', () => press('s', { ctrl: true, shift: true }), {}, ['saveFileAs()']],
  ['Ctrl+=', () => press('=', { ctrl: true }), {}, ['zoomIn()']],
  ['Ctrl++', () => press('+', { ctrl: true, shift: true }), {}, ['zoomIn()']],
  ['Ctrl+-', () => press('-', { ctrl: true }), {}, ['zoomOut()']],
  ['Ctrl+0', () => press('0', { ctrl: true }), {}, ['resetZoom()']],
  ['Ctrl+Alt+G', () => press('g', { ctrl: true, alt: true }, '©'), {}, ['openGoToBar()']],
  // Find and replace
  ['Ctrl+H', () => press('h', { ctrl: true }), {}, ['openFindReplace()']],
  ['Ctrl+F', () => press('f', { ctrl: true }), {}, ['openFindReplace()']],
  ['Cmd+F', () => press('f', { meta: true }), {}, ['openFindReplace()']],
  // Command search
  ['Ctrl+/', () => press('/', { ctrl: true }), {}, ['commandSearch()']],
  ['Cmd+/', () => press('/', { meta: true }), {}, ['commandSearch()']],
  ['Ctrl+O', () => press('o', { ctrl: true }), {}, ['openFile()']],
  ['Ctrl+B', () => press('b', { ctrl: true }), {}, ['addBarAtEnd()']],
  ['Ctrl+A', () => press('a', { ctrl: true }), {}, ['selectAll()']],
  ['Ctrl+C', () => press('c', { ctrl: true }), {}, ['copySelection()']],
  ['Ctrl+X', () => press('x', { ctrl: true }), {}, ['cutSelection()']],
  ['Ctrl+V', () => press('v', { ctrl: true }), {}, ['paste()']],
  ['R', () => press('r'), {}, ['repeatSelection()']],
  ['Ctrl+Shift+↑', () => press('ArrowUp', { ctrl: true, shift: true }), {}, ['crossStaff(-1)']],
  ['Ctrl+Shift+↓', () => press('ArrowDown', { ctrl: true, shift: true }), { range: true }, ['crossStaff(1)']],
  ['Ctrl+Shift+Alt+V', () => press('v', { ctrl: true, shift: true, alt: true }, '◊'), {}, ['pasteAsCue()']],
  ['Ctrl+Shift+Alt+F', () => press('f', { ctrl: true, shift: true, alt: true }, 'Ï'), {}, ['openFilter()']],
  ['Escape while playing', () => press('Escape'), { playing: true, range: true, pencil: true }, ['stopPlayback()']],
  ['Escape with a range', () => press('Escape'), { range: true, pencil: true }, ['clearRange()']],
  ['Escape in write mode', () => press('Escape'), { pencil: true }, ['togglePencil()']],
  ['Escape in re-input', () => press('Escape'), { reinput: true, pencil: true }, ['stopReinput()']],
  ['Ctrl+Shift+I', () => press('i', { ctrl: true, shift: true }), {}, ['toggleReinput()']],
  ['Escape otherwise', () => press('Escape'), {}, ['select(null)']],
  ['?', () => press('/', { shift: true }), {}, ['help()']],
  // Review: versions, comments, timeline
  ['Ctrl+Alt+S', () => press('s', { ctrl: true, alt: true }, 'ß'), {}, ['saveVersionPrompt()']],
  ['Ctrl+Alt+M', () => press('m', { ctrl: true, alt: true }), {}, ['toggleTimeline()']],
  // Direct PDF export
  ['Ctrl+Alt+E', () => press('e', { ctrl: true, alt: true }, '€'), {}, ['exportPdfView()']],
  ['Ctrl+Alt+E embedded', () => press('e', { ctrl: true, alt: true }, '€'), { embedded: true }, []],
  // Pencil marks
  ['Ctrl+Alt+P', () => press('p', { ctrl: true, alt: true }, 'π'), {}, ['togglePencilMarks()']],
  ['Alt+C', () => press('c', { alt: true }, 'ç'), {}, ['addCommentHere()']],
  // Performance mode
  ['Ctrl+Alt+Shift+P', () => press('p', { ctrl: true, alt: true, shift: true }, 'Π'), {}, ['perform()']],
  ...'1234567890'.split('').map((d, i): [string, () => KeyboardEvent, Partial<Ctx>, string[]] => [`Shift+${d} drum sound`, () => press(d, { shift: true }), {}, [`drumSound(${i})`]]),
  // Interval entry: Ctrl + Alt + 2 … 9 above, with Shift below (⌥⌘ on a Mac, where Alt changes the character).
  ...[2, 3, 4, 5, 6, 7, 8, 9].map((n): [string, () => KeyboardEvent, Partial<Ctx>, string[]] => [`Ctrl+Alt+${n}`, () => press(String(n), { ctrl: true, alt: true }), {}, [`addInterval(${n},1)`]]),
  ...[2, 3, 4, 5, 6, 7, 8, 9].map((n): [string, () => KeyboardEvent, Partial<Ctx>, string[]] => [`Ctrl+Alt+Shift+${n}`, () => press(String(n), { ctrl: true, alt: true, shift: true }), {}, [`addInterval(${n},-1)`]]),
  ['Cmd+Alt+3', () => press('3', { meta: true, alt: true }, '£'), { range: true }, ['addInterval(3,1)']],
  // Articulations: Alt + . staccato, Alt + Shift + . accent, Alt + - tenuto, Alt + 6 marcato.
  ['Alt+.', () => press('.', { alt: true }, '≥'), {}, ['articulation("staccato")']],
  ['Alt+Shift+.', () => press('.', { alt: true, shift: true }, '˘'), {}, ['articulation("accent")']],
  ['Alt+-', () => press('-', { alt: true, code: 'Minus' }, '–'), {}, ['articulation("tenuto")']],
  ['Alt+6', () => press('6', { alt: true }, '§'), {}, ['articulation("marcato")']],
];

describe('keymap dispatcher: every default shortcut', () => {
  it.each(DOCUMENTED)('%s', (_label, make, ctx, expected) => {
    const c = { ...CTX, ...ctx };
    const now = runNew(make(), c);
    const before = runOld(make(), c);
    expect(now.calls).toEqual(expected);
    expect(now).toEqual(before);
    expect(now.handled).toBe(true);
  });

  it('every command has a default that some documented press reaches', () => {
    const reached = new Set<string>();
    for (const [, make, ctx] of DOCUMENTED) {
      const cmd = commandFor(make(), defaultBindings());
      if (cmd) reached.add(cmd.id);
      void ctx;
    }
    expect(COMMANDS.filter((c) => c.keys.length && !reached.has(c.id)).map((c) => c.id)).toEqual([]);
  });

  /**
   * Sweep every key with every modifier combination and compare with the old chain. The only
   * differences allowed are presses the old chain caught by accident (extra modifiers it didn't
   * look at); none of them is a documented shortcut.
   */
  it('matches the old chain on every key and modifier combination, bar a few undocumented extras', () => {
    const bases = [...'abcdefghijklmnopqrstuvwxyz0123456789', '.', '/', ' ', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Delete', 'Backspace', 'Escape', 'Enter', 'Tab'];
    const diffs: string[] = [];
    for (const base of bases) {
      for (let m = 0; m < 16; m++) {
        const mods = { ctrl: !!(m & 1), meta: !!(m & 2), shift: !!(m & 4), alt: !!(m & 8) };
        for (const range of [false, true]) {
          const ctx = { ...CTX, range };
          const a = runOld(press(base, mods), ctx);
          const b = runNew(press(base, mods), ctx);
          if (JSON.stringify(a) !== JSON.stringify(b)) diffs.push(`${describeEvent(press(base, mods))} range=${range}: was ${a.calls.join(' ') || '-'}, now ${b.calls.join(' ') || '-'}`);
        }
      }
    }
    // The keymap matches Ctrl + Alt exactly (on Windows that is AltGr, which types characters);
    // the old chain let Ctrl + Alt + Z undo and so on. Nothing else may differ.
    expect(diffs.filter((d) => !/^(Ctrl\+)?(Meta\+)?Alt\+/.test(d) || !/^(Ctrl|Meta)/.test(d))).toEqual([]);
    expect(diffs).toContain('Ctrl+Alt+z[KeyZ] range=false: was undo(), now -');
  });

  it('extra Shift still runs the plain command, except where Shift is kept free', () => {
    const run = (e: KeyboardEvent, ctx: Partial<Ctx> = {}) => runNew(e, { ...CTX, ...ctx }).calls;
    expect(run(press('t', { shift: true }))).toEqual(['tie()']);
    expect(run(press('v', { ctrl: true, shift: true }))).toEqual(['paste()']);
    expect(run(press(' ', { shift: true }))).toEqual(['togglePlayback()']);
    expect(run(press('ArrowLeft', { alt: true }))).toEqual(['move(-1)']);
    expect(run(press('ArrowLeft', { alt: true, shift: true }))).toEqual(['move(-1)']);
    expect(run(press('r', { shift: true }))).toEqual([]);
    expect(run(press('l', { ctrl: true, shift: true }))).toEqual([]);
    expect(run(press('k', { ctrl: true, shift: true }))).toEqual([]);
  });

  it('ignores keys typed in a field or with a dialog open', () => {
    const input = document.createElement('input');
    document.body.append(input);
    const e = press('t');
    Object.defineProperty(e, 'target', { value: input });
    expect(runNew(e, CTX).handled).toBe(false);
    const dlg = document.createElement('dialog');
    dlg.setAttribute('open', '');
    document.body.append(dlg);
    expect(runNew(press('t'), CTX).handled).toBe(false);
  });

  it('default bindings never collide', () => {
    const seen = new Map<string, string>();
    for (const c of COMMANDS)
      for (const b of c.keys) {
        expect(seen.get(comboId(b)), `${c.id} and ${seen.get(comboId(b))}`).toBeUndefined();
        seen.set(comboId(b), c.id);
      }
    expect(new Set(COMMANDS.map((c) => c.id)).size).toBe(COMMANDS.length);
  });

  it('a rebound command answers its new key only', () => {
    const bindings = mergeBindings({ tie: [{ key: 'j' }] });
    const calls: string[] = [];
    const layer = stubLayer(CTX, calls);
    expect(dispatch(press('t'), layer, bindings)).toBe(false);
    expect(dispatch(press('j'), layer, bindings)).toBe(true);
    expect(calls).toEqual(['tie()']);
  });
});

// --- 2. Overrides --------------------------------------------------------------------------------

describe('overrides', () => {
  const extra: KeyCommand = { id: 'later', label: 'Added later', group: 'Edit', keys: [{ key: 'j' }], run: () => {} };

  it('keep only changes and merge with defaults, so new commands appear', () => {
    const o = setOverride({}, 'tie', [{ key: 'u' }]);
    expect(o).toEqual({ tie: [{ key: 'u' }] });
    const merged = mergeBindings(o, [...COMMANDS, extra]);
    expect(merged.tie).toEqual([{ key: 'u' }]);
    expect(merged.slur).toEqual([{ key: 's' }]);
    expect(merged.later).toEqual([{ key: 'j' }]);
  });

  it('a new default gives way to a key the user already took', () => {
    const merged = mergeBindings({ tie: [{ key: 'j' }] }, [...COMMANDS, extra]);
    expect(merged.later).toEqual([]);
    expect(merged.tie).toEqual([{ key: 'j' }]);
  });

  it('setting a command back to its defaults removes the override', () => {
    const o = setOverride(setOverride({}, 'tie', [{ key: 'u' }]), 'tie', [{ key: 't' }]);
    expect(o).toEqual({});
  });

  it('survive a round trip through storage and drop junk', () => {
    const o = assignBinding({}, 'tie', { key: 'j', ctrl: true }, 0);
    expect(parseOverrides(JSON.stringify(o))).toEqual(o);
    expect(parseOverrides('not json')).toEqual({});
    expect(parseOverrides(JSON.stringify({ tie: [{ nope: 1 }, { key: 'u', shift: 0 }], slur: 'x' }))).toEqual({ tie: [{ key: 'u' }] });
    expect(mergeBindings(parseOverrides(JSON.stringify({ gone: [{ key: 'q' }] }))).gone).toBeUndefined();
  });

  it('are kept in localStorage under cadenza:keys:v1', async () => {
    localStorage.clear();
    const { keymap, KEYS_STORAGE_KEY } = await import('../src/ui/keymapStore');
    expect(KEYS_STORAGE_KEY).toBe('cadenza:keys:v1');
    keymap.set(assignBinding({}, 'tie', { key: 'u' }, 0));
    expect(JSON.parse(localStorage.getItem('cadenza:keys:v1')!)).toEqual({ tie: [{ key: 'u' }] });
    expect(keymap.bindings().tie).toEqual([{ key: 'u' }]);
    keymap.set({});
    expect(localStorage.getItem('cadenza:keys:v1')).toBeNull();
    localStorage.setItem('cadenza:keys:v1', JSON.stringify({ slur: [{ key: 'q' }] }));
    keymap.reload();
    expect(keymap.bindings().slur).toEqual([{ key: 'q' }]);
    keymap.set({});
  });

  it('remove and reset single commands, taking keys back when needed', () => {
    let o = removeBinding({}, 'delete', 1);
    expect(mergeBindings(o).delete).toEqual([{ key: 'Delete' }]);
    o = assignBinding(o, 'slur', { key: 't' }, 0); // takes T from Tie
    expect(mergeBindings(o).tie).toEqual([]);
    o = resetCommand(o, 'tie'); // Tie takes T back; slur loses it
    const m = mergeBindings(o);
    expect(m.tie).toEqual([{ key: 't' }]);
    expect(m.slur).toEqual([]);
    expect(m.delete).toEqual([{ key: 'Delete' }]);
  });
});

// --- 3. Conflicts --------------------------------------------------------------------------------

describe('conflicts', () => {
  const d = defaultBindings();
  it('finds the command that already has a key', () => {
    expect(findConflict(d, { key: 't' }, 'slur')).toBe('tie');
    expect(findConflict(d, { key: 'T' }, 'slur')).toBe('tie');
    expect(findConflict(d, { key: 't' }, 'tie')).toBeNull();
    expect(findConflict(d, { key: 't', shift: true })).toBeNull();
    expect(findConflict(d, { code: 'Digit2', alt: true })).toBe('voice2');
    expect(findConflict(d, { key: 'z', ctrl: true, shift: true })).toBe('redo');
  });

  it('replace takes the key from the other command', () => {
    const m = mergeBindings(assignBinding({}, 'slur', { key: 't' }, 0, 'replace'));
    expect(m.slur).toEqual([{ key: 't' }]);
    expect(m.tie).toEqual([]);
  });

  it('swap gives the other command the old key', () => {
    const m = mergeBindings(assignBinding({}, 'slur', { key: 't' }, 0, 'swap'));
    expect(m.slur).toEqual([{ key: 't' }]);
    expect(m.tie).toEqual([{ key: 's' }]);
    const calls: string[] = [];
    dispatch(press('s'), stubLayer(CTX, calls), m);
    dispatch(press('t'), stubLayer(CTX, calls), m);
    expect(calls).toEqual(['tie()', 'slur()']);
  });

  it('adding a second key keeps the first', () => {
    const m = mergeBindings(assignBinding({}, 'tie', { key: 'j' }, 1));
    expect(m.tie).toEqual([{ key: 't' }, { key: 'j' }]);
  });
});

// --- 4. Capturing and reserved keys ---------------------------------------------------------------

describe('capturing a key press', () => {
  it('records letters in lower case with Shift, symbols without, Alt by physical key', () => {
    expect(bindingFromEvent(press('j', { shift: true }))).toEqual({ key: 'j', shift: true });
    expect(bindingFromEvent(press('/', { shift: true }))).toEqual({ key: '?' });
    expect(bindingFromEvent(press('j', { meta: true }))).toEqual({ key: 'j', ctrl: true });
    expect(bindingFromEvent(press('3', { alt: true }, '£'))).toEqual({ code: 'Digit3', alt: true });
    expect(bindingFromEvent(press('ArrowUp', { shift: true }))).toEqual({ key: 'ArrowUp', shift: true });
    expect(bindingFromEvent(new KeyboardEvent('keydown', { key: 'Shift', shiftKey: true }))).toBeNull();
    expect(bindingFromEvent(new KeyboardEvent('keydown', { key: 'Dead', code: 'Backquote' }))).toEqual({ code: 'Backquote' });
  });

  it('a captured binding fires on the same press', () => {
    for (const e of [press('j', { shift: true }), press('/', { shift: true }), press('3', { alt: true }, '£'), press('k', { ctrl: true, alt: true }, '˚'), press('ArrowLeft', { alt: true })]) {
      const b = bindingFromEvent(e)!;
      const cmd = commandFor(e, { x: [b] }, [{ id: 'x', label: 'x', group: 'Edit', keys: [], run: () => {} }]);
      expect(cmd?.id, describeEvent(e)).toBe('x');
    }
  });

  it('refuses keys the browser keeps', () => {
    for (const b of [
      { key: 'w', ctrl: true },
      { key: 'n', ctrl: true },
      { key: 't', ctrl: true },
      { key: 't', ctrl: true, shift: true },
      { key: 'Tab', ctrl: true },
      { key: 'Tab', ctrl: true, shift: true },
    ] satisfies Binding[])
      expect(reservedReason(b), JSON.stringify(b)).toMatch(/Choose another key/);
    expect(reservedReason({ key: 'Tab' })).toMatch(/Tab moves/);
    expect(reservedReason({ key: 'w', ctrl: true })).toBe('The browser keeps Ctrl + W (it closes the tab). Choose another key.');
    expect(reservedReason({ key: 'w', ctrl: true }, { mac: true })).toBe('The browser keeps ⌘W (it closes the tab). Choose another key.');
    expect(reservedReason({ key: 'w' })).toBeNull();
    expect(reservedReason({ key: 't', ctrl: true, alt: true })).toBeNull();
    expect(reservedReason({ key: 'k', ctrl: true })).toBeNull();
  });
});

// --- 5. Labels --------------------------------------------------------------------------------------

describe('labels', () => {
  const win = { mac: false };
  const mac = { mac: true };
  it('detects a Mac', () => {
    expect(detectMac({ platform: 'MacIntel' })).toBe(true);
    expect(detectMac({ platform: 'iPad' })).toBe(true);
    expect(detectMac({ userAgentData: { platform: 'macOS' } })).toBe(true);
    expect(detectMac({ platform: 'Win32' })).toBe(false);
    expect(detectMac({ userAgentData: { platform: 'Windows' }, platform: 'Win32' })).toBe(false);
    expect(detectMac({ platform: 'Linux x86_64' })).toBe(false);
  });

  it('formats per platform', () => {
    const redo: Binding = { key: 'z', ctrl: true, shift: true };
    expect(formatBinding(redo, win)).toBe('Ctrl + Shift + Z');
    expect(formatBinding(redo, mac)).toBe('⇧⌘Z');
    expect(formatBinding({ code: 'Slash', alt: true }, win)).toBe('Alt + /');
    expect(formatBinding({ code: 'Slash', alt: true }, mac)).toBe('⌥/');
    expect(formatBinding({ code: 'Digit2', alt: true }, { mac: false, compact: true })).toBe('Alt+2');
    expect(formatBinding({ key: 'h', shift: true }, { mac: false, compact: true })).toBe('⇧H');
    expect(formatBinding({ key: 'l', ctrl: true }, { mac: false, compact: true })).toBe('Ctrl+L');
    expect(formatBinding({ key: 'l', ctrl: true }, { mac: true, compact: true })).toBe('⌘L');
    expect(formatBinding({ key: 'ArrowUp', shift: true, alt: true }, win)).toBe('Shift + Alt + ↑');
    expect(formatBinding({ key: 'ArrowUp', shift: true, alt: true }, mac)).toBe('⌥⇧↑');
    expect(formatBinding({ key: ' ' }, win)).toBe('Space');
    expect(formatBinding({ key: 'Delete' }, { mac: false, compact: true })).toBe('Del');
    expect(formatBinding({ key: '?' }, win)).toBe('?');
  });

  it('writes shortcuts for aria-keyshortcuts', () => {
    expect(ariaShortcut({ key: 'z', ctrl: true, shift: true }, false)).toBe('Control+Shift+Z');
    expect(ariaShortcut({ key: 'l', ctrl: true }, true)).toBe('Meta+L');
    expect(ariaShortcut({ code: 'Digit2', alt: true }, false)).toBe('Alt+2');
    expect(ariaShortcut({ key: ' ' }, false)).toBe('Space');
    expect(ariaShortcut({ key: 'ArrowUp', shift: true }, false)).toBe('Shift+ArrowUp');
    expect(ariaShortcut({ key: 'j', ctrl: true, then: { key: 't' } }, false)).toBeUndefined();
  });

  it('folds families into one Help row', () => {
    const d = defaultBindings();
    const rows = helpRows('Notes', d, win);
    expect(rows.find((r) => r.id === 'family:notes')?.keys).toBe('A – G');
    expect(rows.find((r) => r.id === 'family:chordNotes')?.keys).toBe('Shift + A – G');
    expect(rows.find((r) => r.id === 'family:values')?.keys).toBe('1 – 6');
    expect(rows.find((r) => r.id === 'family:accidentals')?.keys).toBe('7 – 9');
    expect(rows.find((r) => r.id === 'family:voices')?.keys).toBe('Alt + 1 – 4');
    expect(rows.find((r) => r.id === 'delete')?.keys).toBe('Delete, Backspace');
    expect(helpRows('Marks', d, win).find((r) => r.id === 'family:tuplets')?.keys).toBe('Ctrl + 2 3 4 5 6 7 9');
    expect(helpRows('Marks', d, mac).find((r) => r.id === 'family:hairpins')?.keys).toBe('H, ⇧H');
    expect(helpRows('Navigation', d, win).find((r) => r.id === 'family:step')?.keys).toBe('↑ ↓');
    expect(formatFamily([[{ key: 'a' }], [{ key: 'x' }], [{ key: 'c' }]], win)).toBe('A X C');
    // A rebinding shows in Help at once.
    const rebound = helpRows('Marks', mergeBindings({ tie: [{ key: 'j', ctrl: true }] }), mac);
    expect(rebound.find((r) => r.id === 'tie')?.keys).toBe('⌘J');
    expect(helpRows('Marks', mergeBindings({ tie: [] }), win).find((r) => r.id === 'tie')?.keys).toBe('Not set');
  });
});
