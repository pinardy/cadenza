/** Marks moved by hand (drag items), and the edits only the Properties panel makes. */
import { capacityAt, locate } from '../../model/score';
import { setTextMark, type TextKind } from '../../model/text';
import { findFreeText, moveFreeText, updateFreeText, type FreeTextPlace, type FreeTextStyle } from '../../model/freetext';
import { GROUP_KINDS, moveItem, parseItemKey, resetItem, resetOffsets, verticalOnly, findOwner, setOffset, type ItemGroup } from '../../model/offsets';
import type { Offset, OffsetKind, Dynamic, Score, Selection } from '../../model/types';
import { voicesOf } from '../../model/voices';
import { rangeContains } from '../../model/range';
import { eventTicks } from '../../model/durations';
import { store } from '../store';
import * as edit from '../../model/edit';
import { NO_RANGE, apply, applyRange, notify, selectedBar, textEdit } from './shared';
import { commitFreeText, deleteFreeText } from './text';

// --- Drag items: marks moved by hand (Sibelius-style manual offsets) --------------------------------

/** Select a mark for dragging and nudging (null: none). The note selection stays where it is. */
export function selectItem(key: string | null): void {
  const s = store.get();
  if (s.freeEntry) commitFreeText();
  if (s.textEntry) store.set({ textEntry: null });
  store.set({ item: key, freeText: null, ...NO_RANGE });
}

/**
 * Drop a dragged mark: `kind` is the part moved (the whole mark, or one end of a hairpin or slur,
 * or a slur's arch), `delta` how far it moved, in staff spaces. One undo step.
 */
export function dragItem(key: string, kind: OffsetKind, delta: Offset): void {
  const item = parseItemKey(key);
  if (!item || !GROUP_KINDS[item.group].includes(kind)) return;
  const s = store.get();
  const score = moveItem(s.score, kind, item.owner, verticalOnly(kind) ? { dx: 0, dy: delta.dy } : delta);
  if (score) apply({ score, selection: s.selection });
  store.set({ item: key });
}

/**
 * Reset position (Ctrl + Shift + P, as in Sibelius): the selected mark goes back where it would
 * sit; with no mark selected, every mark of the selected passage or note does.
 */
export function resetPosition(): void {
  const s = store.get();
  const item = parseItemKey(s.item);
  if (item) {
    const score = resetItem(s.score, item.group, item.owner);
    if (score) apply({ score, selection: s.selection });
    else notify('The mark is already where it would sit.');
    store.set({ item: s.item });
    return;
  }
  if (s.freeText) {
    const score = moveFreeText(s.score, s.freeText, { dx: 0, dy: 0 });
    if (score) apply({ score, selection: s.selection });
    store.set({ freeText: s.freeText });
    return;
  }
  const ids = new Set<string>();
  const bars: number[] = [];
  if (s.range) {
    const r = s.range;
    for (const part of s.score.parts) {
      if (!r.partIds.includes(part.id)) continue;
      for (let m = r.fromBar; m <= r.toBar; m++) {
        const cap = capacityAt(s.score, m);
        const measure = part.measures[m];
        if (!measure) continue;
        for (const v of voicesOf(measure)) {
          let tick = 0;
          for (const ev of v.events) {
            if (rangeContains(r, part.id, m, tick, v.voice)) ids.add(ev.id);
            tick += eventTicks(ev, cap);
          }
        }
      }
    }
    for (let m = r.fromBar; m <= r.toBar; m++) bars.push(m);
  } else if (s.selection) {
    ids.add(s.selection.eventId);
    const loc = locate(s.score, s.selection);
    if (loc && loc.tick === 0) bars.push(loc.measureIdx);
  }
  const score = ids.size || bars.length ? resetOffsets(s.score, ids, bars) : null;
  if (score) applyRange(score, s.range);
  else notify('Nothing here has been moved by hand.');
}

// --- Properties panel: the selection's properties, edited beside the score (desktop) ----------------
//
// Most controls of the panel call the commands above. These are the few edits only the panel makes:
// the text, level or offset of a selected mark, a selected staff or system text, and a bar's tempo.

/** Text kinds of the marks that are text, by item group. */
export const ITEM_TEXT_KINDS: Partial<Record<ItemGroup, TextKind>> = {
  expr: 'expr',
  tempo: 'tempo',
  chord: 'chord',
  fingering: 'finger',
  lyric: 'lyric',
  lyric2: 'lyric2',
  lyric3: 'lyric3',
  lyric4: 'lyric4',
  lyric5: 'lyric5',
  figured: 'figured',
  roman: 'roman',
};

/** A mark (the selected one by default) and the note or rest it belongs to. */
function itemOwner(key: string | null = store.get().item): { key: string; group: ItemGroup; sel: Selection } | null {
  const s = store.get();
  const item = parseItemKey(key);
  const owner = item && findOwner(s.score, item.owner);
  if (!item || !owner || owner.kind !== 'event' || !key) return null;
  return { key, group: item.group, sel: { partId: owner.partId, eventId: owner.ev.id } };
}

/**
 * Change the words of a text mark (a lyric, chord symbol, tempo or expression text...); empty
 * removes it. `key` names the mark (the selected one by default), so a field left by clicking
 * elsewhere in the score still changes the mark it was showing.
 */
export function setItemText(text: string, key: string | null = store.get().item): void {
  const found = itemOwner(key);
  const kind = found && ITEM_TEXT_KINDS[found.group];
  if (!found || !kind) return;
  const s = store.get();
  const hyphen = kind === 'lyric' && !!locate(s.score, found.sel)?.event.lyric?.hyphen;
  const result = textEdit(s.score, found.sel, kind, text, hyphen);
  if (result) apply({ score: result.score, selection: s.selection });
  if (store.get().item === found.key && !text.trim()) store.set({ item: null });
}

/** Change the level of the selected dynamic (null takes it off). */
export function setItemDynamic(level: Dynamic | null): void {
  const found = itemOwner();
  if (!found || found.group !== 'dynamic') return;
  const s = store.get();
  const now = locate(s.score, found.sel)?.event.dynamic;
  if (!now || now === level) return;
  // setDynamic takes the mark off when it is given the level it has.
  const result = edit.setDynamic(s.score, found.sel, level ?? now);
  if (result) apply({ score: result.score, selection: s.selection });
  store.set({ item: level ? found.key : null });
}

/** Put the selected mark at this offset from where it would sit, in staff spaces. Changes in a row share one undo step. */
export function setItemOffset(offset: Offset): void {
  const s = store.get();
  const item = parseItemKey(s.item);
  if (!item) return;
  const score = setOffset(s.score, GROUP_KINDS[item.group][0], item.owner, offset);
  if (score) apply({ score, selection: s.selection }, `item-offset:${s.item}`);
  store.set({ item: s.item });
}

/** Put the selected staff or system text at this offset from where it would sit. Changes in a row share one undo step. */
export function setFreeTextOffset(offset: Offset): void {
  const s = store.get();
  const found = findFreeText(s.score, s.freeText);
  if (!found) return;
  const score = moveFreeText(s.score, found.text.id, offset);
  if (score) apply({ score, selection: s.selection }, `free-offset:${found.text.id}`);
  store.set({ freeText: found.text.id });
}

/** Change the words, place or style of a staff or system text (the selected one by default). Empty words remove it. */
export function setFreeTextProps(patch: { text?: string; place?: FreeTextPlace; style?: FreeTextStyle }, id: string | null = store.get().freeText): void {
  const s = store.get();
  const found = findFreeText(s.score, id);
  if (!found) return;
  if (patch.text !== undefined && !patch.text.trim()) return deleteFreeText(found.text.id);
  const score = updateFreeText(s.score, found.text.id, patch);
  if (score) apply({ score, selection: s.selection });
}

/** The note or rest at the start of a bar that carries its tempo text: the highest staff's that has one, else the top staff's. */
function barTempoOwner(score: Score, bar: number): Selection | null {
  const first = (p: Score['parts'][number]) => p.measures[bar]?.events[0];
  const part = score.parts.find((p) => first(p)?.tempoText) ?? score.parts[0];
  const ev = part && first(part);
  return ev ? { partId: part.id, eventId: ev.id } : null;
}

/** The tempo text at the start of a bar ("Allegro", "♩ = 120"), or "". */
export function barTempoText(score: Score, bar: number): string {
  const owner = barTempoOwner(score, bar);
  return (owner && locate(score, owner)?.event.tempoText) ?? '';
}

/** Set the tempo text at the start of a bar (the selected one by default); empty removes it. */
export function setTempoAtBar(text: string, bar = selectedBar()): void {
  const s = store.get();
  const owner = barTempoOwner(s.score, bar);
  const result = owner && setTextMark(s.score, owner, 'tempo', text);
  if (result) apply({ score: result.score, selection: s.selection });
}
