/** Score details, bars and parts: time and key signatures, barlines, repeats, clefs, movements and staves. */
import { download, fileStem } from '../../io/files';
import { firstSelection, locate } from '../../model/score';
import { mainOf } from '../../model/grace';
import { setTextMark } from '../../model/text';
import type { BarMarker, Clef, Score, TimeSig } from '../../model/types';
import { store } from '../store';
import { dropOrphanOssias, realParts } from '../../model/staves';
import { withTitles, type TitleFields } from '../../model/titlePage';
import * as edit from '../../model/edit';
import * as structure from '../../model/structure';
import * as movements from '../../model/movements';
import * as staves from '../../model/staves';
import { offerUndo } from './history';
import { setPractice } from './playback';
import { apply, applyRange, notify, partIndex, select, selectedBar, startPlaybackAt, stopPlayback, visiblePartIds } from './shared';

// --- Score details, bars, parts ----------------------------------------------------------------

export function setMeta(patch: Partial<TitleFields & Pick<Score, 'tempo'>>): void {
  const s = store.get();
  // Title page: a line left empty is left out of the score.
  const score = withTitles(s.score, patch);
  if (patch.tempo !== undefined) score.tempo = Math.max(20, Math.min(300, Math.round(patch.tempo) || 96));
  apply({ score, selection: s.selection }, `meta:${Object.keys(patch).join()}`);
}

/** Title page dialog: every line changed there, as one undo step of its own. */
export function setTitlePage(patch: Partial<TitleFields>): void {
  const s = store.get();
  apply({ score: withTitles(s.score, patch), selection: s.selection });
}

export function addBarAtEnd(): void {
  apply(edit.appendBars(store.get().score, 1));
}

export function insertBarBefore(): void {
  apply(edit.insertBar(store.get().score, selectedBar()));
}

export function deleteSelectedBar(): void {
  const s = store.get();
  const bar = selectedBar();
  const result = edit.deleteBar(s.score, bar);
  if (!result) return;
  result.selection = firstSelection(result.score, partIndex(s.score, s.selection?.partId), Math.min(bar, result.score.bars.length - 1));
  apply(result);
  offerUndo(`Bar ${bar + 1} deleted.`, s.score);
}

export function setTimeAtSelection(time: TimeSig): void {
  apply(edit.setTime(store.get().score, selectedBar(), time));
}

export function setKeyAtSelection(key: number): void {
  apply(edit.setKey(store.get().score, selectedBar(), key));
}

export function addInstrument(id: string): void {
  apply(edit.addInstrument(store.get().score, id));
}

/** Drum groove…: fill bars of a drum kit staff with a groove (src/ui/GrooveDialog.tsx). */
export function openGrooves(): void {
  store.set({ grooveDialog: true });
}

export function closeGrooves(): void {
  store.set({ grooveDialog: false });
}

export function removePart(partId: string): void {
  const before = store.get().score;
  const res = edit.removePart(before, partId);
  // Staves: an ossia goes with its staff, and doesn't count as an instrument.
  const kept = res && dropOrphanOssias(res.score);
  if (!res || !kept || !realParts(kept.parts).length || !apply({ score: kept, selection: firstSelection(kept) })) notify('A score needs at least one instrument.');
  else offerUndo(`${before.parts.find((p) => p.id === partId)?.name ?? 'Instrument'} removed.`, before);
}

export function renamePart(partId: string, name: string): void {
  apply(edit.renamePart(store.get().score, partId, name), `rename:${partId}`);
}

export function movePart(partId: string, dir: 1 | -1): void {
  apply(edit.movePart(store.get().score, partId, dir));
}

export function setClef(partId: string, clef: Clef): void {
  apply(edit.setClef(store.get().score, partId, clef));
}

export function toggleMute(partId: string): void {
  apply(edit.toggleMute(store.get().score, partId));
}

// --- Bar structure: repeats, endings, markers, clef changes, pickup ---------------------------------

export function setBarlineAtSelection(kind: structure.BarlineKind): void {
  apply(structure.setBarline(store.get().score, selectedBar(), kind));
}

export function setRepeatTimesAtSelection(times: number): void {
  apply(structure.setRepeatTimes(store.get().score, selectedBar(), times), `repeat-times:${selectedBar()}`);
}

export function setEndingAtSelection(numbers: number[], length: number): void {
  apply(structure.setEnding(store.get().score, selectedBar(), numbers, length));
}

export function setMarkerAtSelection(marker: BarMarker | null): void {
  apply(structure.setMarker(store.get().score, selectedBar(), marker));
}

/**
 * The selected staff changes clef from the selected note onwards: at the start of its bar when the
 * note is the first in the bar, otherwise in the middle of the bar, just before the note.
 */
export function setClefAtSelection(partId: string, clef: Clef): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  const tick = loc && s.score.parts[loc.partIdx]?.id === partId ? loc.tick : 0;
  apply(structure.setClefFrom(s.score, partId, selectedBar(), clef, tick));
}

/** Take the mid-bar clef change at the selected note off its staff. */
export function removeClefChangeAtSelection(): void {
  const s = store.get();
  const loc = locate(s.score, s.selection);
  if (!loc) return;
  apply(structure.removeClefChange(s.score, s.score.parts[loc.partIdx].id, loc.measureIdx, loc.tick));
}

/** Add a jump or marker to the selected bar (a bar may hold several). */
export function addMarkerAtSelection(marker: BarMarker): void {
  apply(structure.addMarker(store.get().score, selectedBar(), marker));
}

export function removeMarkerAtSelection(marker: BarMarker): void {
  apply(structure.removeMarker(store.get().score, selectedBar(), marker));
}

export function setPickup(ticks: number): void {
  apply(edit.setPickup(store.get().score, ticks));
}

// --- Movements (Dorico "flows") ----------------------------------------------------------------

/** The movement the cursor is in. */
export function currentMovement(): movements.MovementInfo {
  const s = store.get();
  return movements.movementAt(s.score, selectedBar());
}

/** A new movement after the selected bar (or 4 new bars at the end, when that is the last bar). */
export function addMovementAfterSelection(): void {
  const s = store.get();
  const bar = selectedBar();
  if (movements.isMovementStart(s.score, bar + 1)) {
    notify('A movement already starts after this bar.');
    return;
  }
  const count = movements.movementList(s.score).length;
  if (apply(movements.addMovement(s.score, bar))) notify(`Movement ${count + 1} starts here. Give it a title in Score setup.`);
}

/** A new movement of 4 empty bars at the end of the score. */
export function addMovementAtEnd(): void {
  const s = store.get();
  const count = movements.movementList(s.score).length;
  if (apply(movements.addMovement(s.score, s.score.bars.length - 1))) notify(`Movement ${count + 1} added at the end.`);
}

export function renameMovement(index: number, title: string): void {
  apply(movements.renameMovement(store.get().score, index, title), `movement-title:${index}`);
}

/** Delete a movement's start: its bars join the movement before. */
export function deleteMovement(index: number): void {
  if (apply(movements.deleteMovement(store.get().score, index))) notify('Movement merged into the one before.');
}

export function moveMovement(index: number, dir: 1 | -1): void {
  const s = store.get();
  if (!apply(movements.moveMovement(s.score, index, dir))) {
    if (s.score.bars[0].pickup && Math.min(index, index + dir) === 0) notify('The first movement starts with a pickup bar, so it stays first.');
  }
}

/** Put the cursor at the start of a movement. */
export function goToMovement(index: number): void {
  const s = store.get();
  const mv = movements.movementList(s.score)[index];
  if (!mv) return;
  if (s.playing) stopPlayback();
  select(firstSelection(s.score, partIndex(s.score, s.selection?.partId ?? visiblePartIds(s)[0]), mv.first));
}

/** Play the movement the cursor is in from its first bar. */
export function playMovement(index = currentMovement().index): void {
  goToMovement(index);
  const mv = movements.movementList(store.get().score)[index];
  if (mv) startPlaybackAt(mv.first);
}

export function setMovementsOnNewPage(on: boolean): void {
  const s = store.get();
  const score = { ...s.score };
  if (on) score.movementsOnNewPage = true;
  else delete score.movementsOnNewPage;
  apply({ score, selection: s.selection });
}

/** Play every movement in turn instead of only the one playback starts in. */
export function setWholeScorePlayback(on: boolean): void {
  setPractice({ wholeScore: on });
}

/** The tempo text at the start of a movement (on the top staff), as typed. */
export function movementTempoText(score: Score, index: number): string {
  const mv = movements.movementList(score)[index];
  return (mv && score.parts[0]?.measures[mv.first]?.events[0]?.tempoText) ?? '';
}

/** Set the tempo text that opens a movement ("Andante q=76"); empty removes it. */
export function setMovementTempo(index: number, text: string): void {
  const s = store.get();
  const mv = movements.movementList(s.score)[index];
  const first = mv && s.score.parts[0]?.measures[mv.first]?.events[0];
  if (!first) return;
  apply(setTextMark(s.score, { partId: s.score.parts[0].id, eventId: first.id }, 'tempo', text), `movement-tempo:${index}`);
}

/** Export just the movement the cursor is in, as a MusicXML file of its own. */
export async function exportMovementMusicXml(): Promise<void> {
  const { score } = store.get();
  const mv = currentMovement();
  const one = movements.movementScore(score, mv.index);
  if (!one) return;
  const { toMusicXml } = await import('../../io/musicxmlExport');
  const stem = `${fileStem(score)}-${mv.index + 1}`;
  download(`${stem}.musicxml`, toMusicXml(one, { number: mv.index + 1, title: mv.title }), 'application/vnd.recordare.musicxml+xml');
}

// --- Staves: cross-staff notes, cue notes and ossias --------------------------------------------------

/**
 * Ctrl + Shift + ↑ ↓: move the selected note (or every note of the passage) to the staff above or
 * below of its instrument (a piano's other hand), or back to its own. It keeps its voice, beam and sound.
 */
export function crossStaff(dir: -1 | 1): void {
  const { score, selection, range } = store.get();
  const target = range ? null : selection && mainOf(selection);
  const partId = range?.partIds[0] ?? target?.partId;
  if (!partId) {
    notify('Select a note to move it to the other staff.');
    return;
  }
  if (!(range?.partIds ?? [partId]).some((id) => staves.canCross(score, id))) {
    notify('Only an instrument with two staves (a piano) can have notes on its other staff.');
    return;
  }
  const next = staves.crossStaff(score, target, range, dir);
  if (!next) {
    notify(dir < 0 ? 'There is no staff above for this note.' : 'There is no staff below for this note.');
    return;
  }
  if (range) applyRange(next, range);
  else apply({ score: next, selection });
}

/**
 * Paste as cue (Ctrl + Shift + Alt + V): the copied passage goes in small, silent notes into a spare
 * voice at the cursor, labelled with the instrument it came from. Cues show in parts, and in the
 * score when Score setup says so.
 */
export function pasteAsCue(): void {
  const s = store.get();
  if (!s.clipboard) {
    notify('Copy a passage of another instrument first, then select where the cue goes.');
    return;
  }
  const loc = locate(s.score, s.selection);
  const at = s.range ? { bar: s.range.fromBar, tick: s.range.fromTick } : loc ? { bar: loc.measureIdx, tick: loc.tick } : null;
  const partId = s.range?.partIds[0] ?? s.selection?.partId;
  if (!at || !partId) {
    notify('Select a note or rest to paste the cue at.');
    return;
  }
  if (s.score.parts.find((p) => p.id === partId)?.ossiaOf) {
    notify('Cues go on a staff, not on an ossia.');
    return;
  }
  const res = staves.pasteAsCue(s.score, s.clipboard, partId, at);
  if ('error' in res) {
    notify(res.error);
    return;
  }
  applyRange(res.score, res.range);
  const hidden = s.view === 'all' && !s.score.cuesInScore;
  notify(hidden ? `Pasted a cue in voice ${res.voice}. Cues show in parts; turn on Cues in the full score in Score setup to see it here.` : `Pasted a cue in voice ${res.voice}.`);
}

/** Show cue notes in the full score too, or only in parts. */
export function toggleCuesInScore(): void {
  const { score } = store.get();
  apply({ score: { ...score, cuesInScore: !score.cuesInScore }, selection: store.get().selection });
}

/** The bars and staff of the passage, or of the selected note. */
function barsHere(): { partId: string; from: number; to: number } | null {
  const s = store.get();
  if (s.range) return { partId: s.range.partIds[0], from: s.range.fromBar, to: s.range.toBar };
  const loc = locate(s.score, s.selection);
  return loc && s.selection ? { partId: s.selection.partId, from: loc.measureIdx, to: loc.measureIdx } : null;
}

/**
 * Ossia: a small staff above the bars of the passage (or the selected note's bar), showing another
 * way to play them. `copy` starts it as a copy of those bars, to change; otherwise it starts empty.
 * The cursor goes into the ossia, so notes typed next go there.
 */
export function addOssia(copy = true): void {
  const here = barsHere();
  if (!here) {
    notify('Select a passage (or a note) to put an ossia over.');
    return;
  }
  const { score } = store.get();
  const part = score.parts.find((p) => p.id === here.partId);
  const res = staves.addOssia(score, part?.ossiaOf ?? here.partId, here.from, here.to, copy);
  if (!res) {
    notify('These bars already have an ossia.');
    return;
  }
  if (apply(res)) {
    const bars = here.from === here.to ? `bar ${here.from + 1}` : `bars ${here.from + 1}–${here.to + 1}`;
    notify(`Added an ossia over ${bars}. Select its notes to change them, as on any staff.`);
  }
}

/** Take away the ossia over the bars of the passage (or the selected note's bar), from its staff or the ossia itself. */
export function removeOssia(): void {
  const here = barsHere();
  const { score } = store.get();
  const next = here && staves.removeOssia(score, here.partId, here.from, here.to);
  if (!here || !next) {
    notify('There is no ossia over these bars.');
    return;
  }
  const host = score.parts.find((p) => p.id === here.partId)?.ossiaOf ?? here.partId;
  apply({ score: next, selection: firstSelection(next, partIndex(next, host), here.from) });
  offerUndo('Ossia removed.', score);
}
