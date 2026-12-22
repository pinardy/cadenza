/** Copy, cut and paste, repeat, delete over a passage, and transposing. */
import { locate } from '../../model/score';
import type { VoiceNo } from '../../model/types';
import { store } from '../store';
import type { AbcResult } from '../../io/abc';
import { clearPassage, copyWithSigns, pasteClip, rangeEnds, rangeLabel, rangeSemitones, repeatRange, type Clip } from '../../model/range';
import { transposeScore, type Interval } from '../../model/transpose';
import * as filters from '../../model/filters';
import { copyFilteredLine, deleteFilteredSelection, nudgeFiltered } from './filters';
import { apply, applyRange, auditionSelected, currentRange, dismissNotice, editRange, notify, visiblePartIds } from './shared';
import { openScore } from './open';
import { clipboardWriteFailed, READING_CLIPBOARD, readForeign, readSystemText, writeSystemClipboard } from './systemClipboard';

/** Ctrl + V with the text given (tests, and the browser checks): see paste(). */
export async function pasteText(text: string | null): Promise<void> {
  // A copy made in the app wins when the system clipboard could not take it.
  const before = store.get();
  const foreign = before.clipboard && clipboardWriteFailed() ? null : await readForeign(text);
  const s = store.get();
  if (s.notice?.text === READING_CLIPBOARD) dismissNotice();
  // Reading takes a while for a long score (it is read in a worker). The paste belongs where it was
  // made: when the music or the selection has changed since, it is given up, not written somewhere else.
  const place = (at: typeof s) => JSON.stringify([at.selection, at.range]);
  if (s.score !== before.score || place(s) !== place(before)) {
    if (foreign) notify('Nothing was pasted: the score or the selection changed while the clipboard was being read. Paste again.');
    return;
  }
  if (foreign?.tune?.whole && !s.selection && !s.range) {
    const tune = foreign.tune;
    const name = tune.title ? `“${tune.title}”` : 'an ABC tune';
    store.set({
      notice: {
        text: `The clipboard holds ${name}. Select a note to paste it there, or open it as a score of its own.`,
        kind: 'info',
        actions: [{ label: 'Open as a new score', run: () => openScore(tune.score, abcMessage(tune)) }],
      },
    });
    return;
  }
  const clip = foreign?.clip ?? s.clipboard;
  if (!clip) {
    notify('Nothing to paste yet. Select some notes and copy them first.');
    return;
  }
  pasteClipAtCursor(clip, foreign ? foreign.warnings : [], foreign?.tune ? 'Pasted the ABC notes.' : null);
}

function abcMessage(tune: AbcResult): string {
  return tune.warnings.length ? `Opened the ABC tune with changes: ${tune.warnings.join(' ')}` : `Opened ${tune.title ? `“${tune.title}”` : 'the ABC tune'}.`;
}

/** Ctrl + C: keep the range (or the selected note) to paste later. Also puts MusicXML on the system clipboard. */
export function copySelection(): boolean {
  // Filters: the filtered top or bottom notes (or one voice) are copied as a line.
  if (store.get().filtered) return copyFilteredLine();
  const r = currentRange();
  if (!r) {
    notify('Select some notes to copy.');
    return false;
  }
  const clip = copyWithSigns(store.get().score, r);
  store.set({ clipboard: clip });
  writeSystemClipboard(clip);
  notify(store.get().range ? `Copied ${rangeLabel(r, store.get().score).toLowerCase()}. Select where it goes and paste.` : 'Copied the note. Select where it goes and paste.');
  return true;
}

/** Ctrl + X: copy, then turn the music into rests. */
export function cutSelection(): void {
  // Filters: cut the filtered notes as a line (when they make one), then delete what was filtered.
  if (store.get().filtered) {
    if (filters.copiesAsLine(store.get().filtered!.spec)) copyFilteredLine();
    return deleteFilteredSelection();
  }
  const r = currentRange();
  if (!r || !copySelection()) return;
  const res = clearPassage(store.get().score, r);
  if (store.get().range) applyRange(res?.score ?? null, res?.range ?? null);
  else if (res) apply({ score: res.score, selection: store.get().selection });
}

/**
 * Ctrl + V: write the copied music at the cursor (or the start of the range), over what is there.
 * Music copied in another app (MusicXML, or ABC text) wins over the app's own copy; the app's own
 * MusicXML coming back from the system clipboard pastes the app's copy.
 */
export async function paste(): Promise<void> {
  await pasteText(await readSystemText());
}

function pasteClipAtCursor(clip: Clip, warnings: string[], done: string | null = null): void {
  const s = store.get();
  const visible = visiblePartIds(s);
  let at: { bar: number; tick: number };
  let partId: string;
  let voice: VoiceNo | undefined;
  if (s.range) {
    at = { bar: s.range.fromBar, tick: s.range.fromTick };
    partId = s.range.partIds[0];
  } else {
    const loc = locate(s.score, s.selection);
    if (!loc || !s.selection) {
      notify('Select a note or rest to paste at.');
      return;
    }
    at = { bar: loc.measureIdx, tick: loc.tick };
    partId = s.selection.partId;
    voice = loc.voice;
  }
  const res = pasteClip(s.score, clip, visible.slice(Math.max(0, visible.indexOf(partId))), at, voice);
  if (!res) return;
  if (s.notice?.text.startsWith('Copied')) dismissNotice();
  if (warnings.length) notify(`Pasted with changes: ${warnings.join(' ')}`);
  else if (done) notify(done);
  if (clip.voice) {
    // A single note pastes like typing it: the cursor goes on to what follows.
    const ends = rangeEnds(res.score, res.range);
    apply({ score: res.score, selection: ends?.anchor ?? s.selection });
  } else applyRange(res.score, res.range);
}

/** Delete on a range: everything in it becomes rests. */
export function deleteRange(): void {
  const { score, range } = store.get();
  const res = range && clearPassage(score, range);
  if (res) applyRange(res.score, res.range);
}

/** R: repeat the range (or the selected note) straight after itself, and select the copy. */
export function repeatSelection(): void {
  const s = store.get();
  const r = currentRange();
  if (!r) return;
  const res = repeatRange(s.score, r);
  if (!res) return;
  if (s.range) {
    applyRange(res.score, res.range);
    return;
  }
  const ends = rangeEnds(res.score, res.range);
  if (apply({ score: res.score, selection: ends?.anchor ?? s.selection })) auditionSelected();
}

/** Shift + ↑ ↓ on a range: by a semitone. */
export function rangeSemitone(dir: 1 | -1): void {
  if (store.get().filtered && !store.get().range) return nudgeFiltered(dir);
  editRange((score, r) => rangeSemitones(score, r, dir), 'range-nudge');
}

/** The Transpose dialog: the range (when there is one) or the whole score, by an interval. */
export function transposeBy(interval: Interval, up: boolean, scope: 'range' | 'score'): boolean {
  const s = store.get();
  const range = scope === 'range' ? s.range : null;
  const score = transposeScore(s.score, range, interval, up);
  if (!score) {
    notify('Some notes would go too high or too low. Try a smaller interval or the other direction.', 'error');
    return false;
  }
  // A selected passage stays selected, whichever was transposed.
  if (s.range) return applyRange(score, s.range);
  return apply({ score, selection: s.selection });
}
