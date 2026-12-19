import { expect, it, vi } from 'vitest';
import { enterNote } from '../src/model/edit';
import { toMusicXml } from '../src/io/musicxmlExport';
import { musicXmlToScore, type MusicXmlBytes } from '../src/io/musicxmlFile';
import type { ImportResult } from '../src/io/musicxmlImport';
import { firstSelection, newScore } from '../src/model/score';
import { pasteText, select, undo } from '../src/state/commands';
import { WORKER_PASTE_CHARS } from '../src/state/commands/systemClipboard';
import { store } from '../src/state/store';

// The worker's side of musicxmlOpen.ts, held back until the test lets it answer.
const worker = vi.hoisted(() => ({ reads: [] as (() => void)[] }));
vi.mock('../src/io/musicxmlOpen', () => ({
  fromMusicXmlFile: (file: MusicXmlBytes) => new Promise<ImportResult>((resolve) => worker.reads.push(() => resolve(musicXmlToScore(file)))),
}));

it('reads a long MusicXML paste in the worker, and pastes it where it was made or not at all', async () => {
  const score = newScore({ bars: 4 });
  const start = firstSelection(score)!;
  const elsewhere = firstSelection(score, 0, 2)!;
  store.set({ score, selection: start, past: [] });
  const bar = newScore({ bars: 1 });
  const short = toMusicXml(enterNote(bar, firstSelection(bar)!, [{ step: 'G', alter: 0, octave: 4 }], { base: 'q', dots: 0 })!.score);
  const long = short + ' '.repeat(WORKER_PASTE_CHARS);
  const notes = () => store.get().score.parts[0].measures.map((m) => m.events.filter((e) => e.pitches.length).length);

  // A short paste is read on the page.
  await pasteText(short);
  expect(worker.reads).toHaveLength(0);
  expect(notes()).toEqual([1, 0, 0, 0]);
  undo();

  // The selection moves while a long one is read: nothing is pasted.
  let pasting = pasteText(long);
  await vi.waitFor(() => expect(worker.reads).toHaveLength(1));
  select(elsewhere);
  worker.reads.pop()!();
  await pasting;
  expect(store.get().score).toBe(score);
  expect(store.get().notice?.text).toMatch(/^Nothing was pasted/);

  // Left alone, it is pasted at the cursor as one step.
  select(start);
  pasting = pasteText(long);
  await vi.waitFor(() => expect(worker.reads).toHaveLength(1));
  worker.reads.pop()!();
  await pasting;
  expect(notes()).toEqual([1, 0, 0, 0]);
  expect(store.get().past).toHaveLength(1);
  undo();
  expect(notes()).toEqual([0, 0, 0, 0]);
});
