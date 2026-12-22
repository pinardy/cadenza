import { repeatWords } from '../model/barRepeats';
import { hasMovements, movementAt, movementLabel } from '../model/movements';
import { barOffset, barTicks, type NoteValue } from '../model/durations';
import { pitchLabel } from '../model/pitch';
import { drumKit, drumSoundFor, headOf } from '../model/percussion';
import { markTarget } from '../model/cursor';
import { nextAfter } from '../model/gliss';
import { barNumber, barTimeAt, locate } from '../model/score';
import { verseNo, type TextKind } from '../model/text';
import { rangeLabel, type Range } from '../model/range';
import type { NoteEvent, Score, Selection } from '../model/types';
import { findOwner, ITEM_LABELS, parseItemKey } from '../model/offsets';

/** True on phones and tablets: guidance talks about tapping, not typing. */
export const touch = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

const VALUE_NAMES: Record<NoteValue['base'], string> = {
  w: 'whole note',
  h: 'half note',
  q: 'quarter note',
  '8': 'eighth note',
  '16': '16th note',
  '32': '32nd note',
  '64': '64th note',
};

function valueName(v: NoteValue): string {
  return `${v.dots ? 'dotted ' : ''}${VALUE_NAMES[v.base]}`;
}

export interface GuideState {
  score: Score;
  selection: Selection | null;
  value: NoteValue;
  pencil: boolean;
  playing: boolean;
  showPiano: boolean;
  tab: 'notes' | 'marks' | 'more';
  touch: boolean;
  /** The lyric or chord symbol box is open. */
  text?: TextKind | null;
  /** A passage is selected. */
  range?: Range | null;
  /** Drag items: the mark selected for dragging (item key). */
  item?: string | null;
  /** Re-input pitches is on. */
  reinput?: boolean;
}

// --- Re-input pitches ---
function reinputGuide(g: GuideState): string {
  const how = g.touch ? 'Tap a piano key' : 'Type A to G or play a key';
  const loc = locate(g.score, g.selection);
  if (!loc?.event.pitches.length) return `Re-input pitches: ${how.toLowerCase()} for each note in turn. ${g.touch ? 'Tap the score' : 'Esc'} to stop.`;
  const now = loc.event.pitches.map(pitchLabel).join(' ');
  if (g.touch) return `${how} to replace ${now}. Re-input is on, bar ${barNumber(g.score, loc.measureIdx)}.`;
  return `Re-input pitches: bar ${barNumber(g.score, loc.measureIdx)}, ${now}. ${how} for its new pitch. Esc stops.`;
}

// --- Drag items ---
function itemGuide(key: string, g: GuideState): string | null {
  const item = parseItemKey(key);
  const owner = item && findOwner(g.score, item.owner);
  if (!item || !owner) return null;
  const what = `${ITEM_LABELS[item.group]}, bar ${barNumber(g.score, owner.measureIdx)}`;
  const parts = item.group === 'slur' ? ' (its arch, or either end)' : item.group === 'hairpin' ? ' (whole, or either end)' : '';
  if (g.touch) return `${what}. Hold, then drag to move it${parts}.`;
  return `${what} selected. Drag it${parts} or use the arrow keys (Ctrl: further). Ctrl + Shift + P resets it.`;
}

// --- Range selection ---
function rangeGuide(r: Range, g: GuideState): string {
  const what = r.voice ? `${rangeLabel(r, g.score)}: one note selected.` : `${rangeLabel(r, g.score)} selected${r.partIds.length > 1 ? ` on ${r.partIds.length} staves` : ''}.`;
  if (g.tab === 'marks') return `${what} Marks go on every note; dynamics on the first.`;
  return g.touch ? `${what} Tap a note to extend it.` : `${what} Copy, transpose, arrange or delete. Shift + click to extend.`;
}

// --- Lyrics and chord symbols ---
function textGuide(kind: TextKind, touch: boolean): string {
  // --- Text and string markings ---
  const done = touch ? 'Done' : 'Enter';
  const verse = verseNo(kind);
  if (verse > 1) {
    return touch
      ? `Verse ${verse}: type a syllable. Space or → for the next note, - for a hyphen, Done to finish.`
      : `Verse ${verse}: type a syllable. Space for the next note, - for a hyphen, Enter to finish.`;
  }
  if (kind === 'tempo') return `Tempo text: pick a word or type one. Add q=132 for a metronome mark. ${done} to finish.`;
  if (kind === 'expr') return `Expression text: pick a word or type one, such as dolce. ${done} to finish.`;
  // Theory tools
  const next = touch ? '→' : 'Space';
  if (kind === 'figured') return `Figured bass: / stacks figures (6/4), - adds another stack (4-3), # b n are accidentals, \\ raises. ${next} for the next note, ${done} to finish.`;
  if (kind === 'roman') return `Roman numeral: type V7/V, ii6, viio7 or Cad64, or press Suggest to name the chord. ${next} for the next chord, ${done} to finish.`;
  if (kind === 'finger') {
    return touch
      ? 'Fingering: type 0 to 4 (one per note of a chord, top first). → for the next note, Done to finish.'
      : 'Fingering: type 0 to 4 (one per note of a chord, top first). Space for the next note, Enter to finish.';
  }
  if (kind === 'lyric') {
    return touch
      ? 'Lyrics: type a syllable. Space or → for the next note, - for a hyphen, Done to finish.'
      : 'Lyrics: type a syllable. Space for the next note, - for a hyphen, Enter to finish.';
  }
  return touch
    ? 'Chord symbol: type a chord such as Am7, F#m7b5 or Bb/D. Space or → to move on, Done to finish.'
    : 'Chord symbol: type a chord such as Am7, F#m7b5 or Bb/D. Space to move on, Enter to finish.';
}

/** One short line that says where the cursor is and what the next tap or key press will do. */
export function guideText(g: GuideState): string {
  if (g.text) return textGuide(g.text, g.touch);
  // Drag items: a selected mark.
  const itemLine = g.item && !g.playing ? itemGuide(g.item, g) : null;
  if (itemLine) return itemLine;
  if (g.playing) return g.touch ? 'Playing. Tap stop to pause.' : 'Playing. Press Space to pause, Space again to carry on.';
  if (g.range) return rangeGuide(g.range, g);
  // On touch the guide line is narrow and cut at two lines: lead with the action, put the place last.
  if (g.reinput) return reinputGuide(g);
  if (g.pencil) return g.touch ? `Tap the staff to place a ${valueName(g.value)}. Write is on.` : `Write is on: click the staff to place a ${valueName(g.value)}.`;

  const loc = locate(g.score, g.selection);
  // On touch the line is short: keep it to one line where the words allow.
  if (!loc) return g.touch ? 'Tap a note or rest to select it.' : 'Click a note or rest in the score to select it.';

  const time = barTimeAt(g.score, loc.measureIdx);
  // A pickup bar counts its beats from where it falls in a full bar.
  const beat = Math.floor((loc.tick + barOffset(time)) / (barTicks(time) / time.beats)) + 1;
  const no = barNumber(g.score, loc.measureIdx);
  // Movements: say which movement the bar is in.
  const inMovement = hasMovements(g.score) ? `${movementLabel(movementAt(g.score, loc.measureIdx))}, b` : 'B';
  const where = loc.event.measureRest ? `${inMovement}ar ${no}` : `${inMovement}ar ${no}, beat ${beat}`;
  const ev = loc.event;
  const isNote = ev.pitches.length > 0;

  // --- Glissando: say where the line goes, or that it waits for the next note.
  if (g.tab === 'more') {
    const target = markTarget(g.score, g.selection);
    const from = target && locate(g.score, target)?.event;
    if (from?.gliss) {
      const to = nextAfter(g.score, target);
      const line = from.gliss === 'wavy' ? 'Wavy glissando' : 'Glissando';
      return to?.pitches.length
        ? `${line} from ${from.pitches.map(pitchLabel).join(' ')} to ${to.pitches.map(pitchLabel).join(' ')}.`
        : `${line} from ${from.pitches.map(pitchLabel).join(' ')}: write the note it goes to.`;
    }
  }
  const grace = g.tab !== 'marks' && graceGuide(g, loc.event);
  if (grace) return grace;

  if (g.tab === 'marks') {
    const pitches = ev.pitches.map(pitchLabel).join(' ');
    if (isNote) return g.touch ? `Tap a mark to add it to ${pitches}. Tap again to remove it.` : `${where}: ${pitches}. Click a mark to add it, again to remove it.`;
    const target = markTarget(g.score, g.selection);
    const before = target && locate(g.score, target)?.event;
    const wrote = before?.pitches.map(pitchLabel).join(' ');
    if (g.touch) return before ? `Tap a mark to add it to the ${wrote} you just wrote.` : 'Tap a note first: marks go on notes.';
    return before ? `Marks go on the ${wrote} you just wrote. Tuplets start here.` : `Marks go on notes. Click a note in the score first.`;
  }

  const next = valueName(g.value);
  // Bar repeats: what the sign plays, and that writing here takes its place.
  const sign = repeatWords(g.score, g.score.parts[loc.partIdx], loc.measureIdx);
  if (sign) return `${where}: ${sign.replace(/^R/, 'r')}.${g.touch ? '' : ' Type A to G to write a note in its place.'}`;
  if (!isNote) {
    if (!g.touch) return `${where}: rest. Type A to G to write a ${next} here.`;
    return g.showPiano ? `Tap a piano key to write a ${next}. ${where}.` : `Turn on Piano or Write to add a ${next}. ${where}.`;
  }
  // Percussion: a drum staff's notes are named by their sounds (Snare and Closed hi-hat eighth note).
  const kit = drumKit(g.score.parts.find((p) => p.id === g.selection?.partId)?.instrument);
  const named = kit ? ev.pitches.map((p) => drumSoundFor(kit, p, headOf(p, ev))?.name ?? pitchLabel(p)).join(' and ') : '';
  const what = `${named || ev.pitches.map(pitchLabel).join(' ')} ${valueName(ev)}`;
  if (g.touch && g.tab === 'more') return `Tap a key to add it to ${ev.pitches.map(pitchLabel).join(' ')}. ${where}.`;
  return g.touch ? `${what}: use the keys to change it. ${where}.` : `${where}: ${what}. Type A to G to replace it, ↑ ↓ to move it.`;
}

// --- Grace notes -------------------------------------------------------------------------------

function graceGuide(g: GuideState, main: NoteEvent): string | null {
  const grace = g.selection?.grace && main.graces?.find((x) => x.id === g.selection?.grace);
  if (!grace) return null;
  const kind = grace.slash ? 'Grace note' : 'Appoggiatura';
  const before = main.pitches.map(pitchLabel).join(' ');
  const now = grace.pitches.map(pitchLabel).join(' ');
  if (g.touch) return `${kind} ${now} before ${before}. Tap a piano key to change it.`;
  return `${kind} ${now} before ${before}. Type A to G to change it, / for another.`;
}
