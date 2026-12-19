import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fromAbc, looksLikeAbc, parseKey, parseMeter, readAbc } from '../src/io/abc';
import { carriesFiles, dropKind, openDropped } from '../src/io/drop';
import { parseNative } from '../src/io/files';
import { newScore, validate } from '../src/model/score';
import type { NoteEvent, Score } from '../src/model/types';
import {
  CURRENT_KEY,
  Library,
  TAB_KEY,
  makeBackup,
  memoryBackend,
  mergeVerdict,
  parseBackup,
  startLibrary,
  type ChannelLike,
  type KeyValue,
  type LibraryChange,
  type ScoreRecord,
} from '../src/state/library';
import {
  COMMANDS,
  Sequencer,
  SEQUENCE_TIMEOUT,
  comboId,
  defaultBindings,
  dispatch,
  exportShortcuts,
  formatBinding,
  matches,
  mergeBindings,
  parseOverrides,
  readShortcutsFile,
  resetCommand,
  sequence,
  sequenceClash,
  sequenceProblem,
  type Binding,
  type CommandLayer,
  type KeyCommand,
} from '../src/ui/keymap';

// --- Helpers ---------------------------------------------------------------------------------------

/** BroadcastChannel stand-in: every channel on a hub hears the others, never itself. */
function hub() {
  const members: ChannelLike[] = [];
  return () => {
    const ch: ChannelLike = {
      onmessage: null,
      postMessage: (data) => {
        for (const m of members) if (m !== ch) m.onmessage?.({ data: JSON.parse(JSON.stringify(data)) });
      },
    };
    members.push(ch);
    return ch;
  };
}

function memoryStorage(seed: Record<string, string> = {}): KeyValue & { data: Record<string, string> } {
  const data = { ...seed };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => {
      data[k] = String(v);
    },
    removeItem: (k) => {
      delete data[k];
    },
  };
}

function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, tick: (ms = 1000) => (t += ms) };
}

const titled = (title: string): Score => newScore({ title });

// --- Sync between tabs ------------------------------------------------------------------------------

describe('library sync between tabs', () => {
  it('announces saves, renames and deletes to the other tab, not to itself', async () => {
    const backend = memoryBackend();
    const channel = hub();
    const a = new Library(backend).attach(channel());
    const b = new Library(backend).attach(channel());
    const heardA: LibraryChange[] = [];
    const heardB: LibraryChange[] = [];
    a.onRemoteChange((c) => heardA.push(c));
    b.onRemoteChange((c) => heardB.push(c));

    const rec = await a.create(titled('Reel'));
    await a.rename(rec.id, 'Reel in G');
    await a.remove(rec.id);
    expect(heardA).toEqual([]);
    expect(heardB.map((c) => c.type)).toEqual(['saved', 'saved', 'deleted']);
    expect(heardB.every((c) => c.id === rec.id)).toBe(true);
    expect(await b.list()).toEqual([]);
  });

  it('ignores junk on the channel', async () => {
    const channel = hub();
    const send = channel();
    const b = new Library(memoryBackend()).attach(channel());
    const heard: LibraryChange[] = [];
    b.onRemoteChange((c) => heard.push(c));
    send.postMessage({ hello: 'there' });
    send.postMessage({ type: 'saved', id: 'x', tab: 't' });
    expect(heard).toEqual([]);
  });

  it('refuses to save over another tab’s newer version, and saves again once it has seen it', async () => {
    const c = clock();
    const backend = memoryBackend();
    const channel = hub();
    const a = new Library(backend, c.now).attach(channel());
    const b = new Library(backend, c.now).attach(channel());
    const rec = await a.create(titled('Waltz'));
    const opened = await b.get(rec.id);
    b.adopt(opened!);

    c.tick();
    const fromB = await b.saveChecked(rec.id, { ...rec.score, composer: 'B' });
    expect('record' in fromB).toBe(true);
    // Tab A still shows the first version: its save is held back, with B's record handed over.
    c.tick();
    const fromA = await a.saveChecked(rec.id, { ...rec.score, composer: 'A' });
    expect('conflict' in fromA && fromA.conflict.composer).toBe('B');
    expect((await a.get(rec.id))?.composer).toBe('B');
    // After reloading B's version, A saves normally.
    a.adopt((await a.get(rec.id))!);
    const again = await a.saveChecked(rec.id, { ...rec.score, composer: 'A, after reload' });
    expect('record' in again).toBe(true);
  });

  it('edit times only go forward, even within one millisecond', async () => {
    const lib = new Library(memoryBackend(), () => 5);
    const r = await lib.create(titled('A'));
    const s1 = await lib.save(r.id, titled('A1'));
    const s2 = await lib.save(r.id, titled('A2'));
    expect(s1.updatedAt).toBeGreaterThan(r.updatedAt);
    expect(s2.updatedAt).toBeGreaterThan(s1.updatedAt);
  });

  it('each tab reopens its own score after a reload (sessionStorage), a new tab the last one used', async () => {
    const lib = new Library(memoryBackend());
    const x = await lib.create(titled('X'));
    const y = await lib.create(titled('Y'));
    // Tab 1 had X open; tab 2 opened Y later, so localStorage points at Y.
    const shared = memoryStorage({ [CURRENT_KEY]: y.id, 'cadenza:score:v1': JSON.stringify(y.score) });
    const tab1 = memoryStorage({ [TAB_KEY]: JSON.stringify({ id: x.id, at: 1, score: x.score }) });
    const reopened = await startLibrary(lib, shared, x.score, () => newScore(), tab1, { id: x.id, at: 1 });
    expect(reopened.id).toBe(x.id);
    // The shared quick copy belongs to Y: it is never written into X.
    const fresh = await startLibrary(lib, shared, y.score, () => newScore(), memoryStorage(), { id: y.id, at: null });
    expect(fresh.id).toBe(y.id);
    const misplaced = await startLibrary(lib, shared, y.score, () => newScore(), tab1, { id: y.id, at: null });
    expect(misplaced.id).toBe(x.id);
    expect((await lib.get(x.id))?.title).toBe('X');
  });

  it('uses the quick copy only when it is newer than the record', async () => {
    const c = clock();
    const lib = new Library(memoryBackend(), c.now);
    const x = await lib.create(titled('X'));
    const stale = { ...x.score, title: 'X, old tab copy' };
    c.tick();
    await lib.save(x.id, { ...x.score, title: 'X, saved by another tab' });
    const kv = memoryStorage({ [CURRENT_KEY]: x.id });
    const opening = await startLibrary(lib, kv, stale, () => newScore(), null, { id: x.id, at: x.updatedAt });
    expect(opening.score.title).toBe('X, saved by another tab');
    const newer = { ...x.score, title: 'X, unsaved here' };
    const again = await startLibrary(lib, kv, newer, () => newScore(), null, { id: x.id, at: c.now() + 10 });
    expect(again.score.title).toBe('X, unsaved here');
  });
});

// --- Backup ---------------------------------------------------------------------------------------------

describe('library backup', () => {
  const check = (score: Score) => void parseNative(JSON.stringify(score));

  it('round-trips every score through one file', async () => {
    const lib = new Library(memoryBackend());
    await lib.create(titled('One'));
    await lib.create(titled('Two'));
    const text = JSON.stringify(await lib.backup());
    const other = new Library(memoryBackend());
    const { backup, damaged } = parseBackup(text, check);
    expect(damaged).toBe(0);
    const report = await other.restoreBackup(backup);
    expect(report.added).toHaveLength(2);
    expect((await other.list()).map((r) => r.title).sort()).toEqual(['One', 'Two']);
    // Restoring the same file again changes nothing.
    const again = await other.restoreBackup(backup);
    expect(again).toMatchObject({ added: [], replaced: [], skipped: expect.any(Array) });
    expect(again.skipped).toHaveLength(2);
  });

  it('keeps the newer copy of a score that is in both places', async () => {
    const base: ScoreRecord = { id: 'a', title: 'A', composer: '', createdAt: 1, updatedAt: 10, score: titled('A') };
    expect(mergeVerdict(undefined, base)).toBe('add');
    expect(mergeVerdict(base, { ...base, updatedAt: 20 })).toBe('replace');
    expect(mergeVerdict(base, { ...base, updatedAt: 10 })).toBe('skip');
    expect(mergeVerdict({ ...base, updatedAt: 30 }, base)).toBe('skip');

    const lib = new Library(memoryBackend([{ ...base, title: 'A here', score: titled('A here'), updatedAt: 30 }, { ...base, id: 'b', updatedAt: 5 }]));
    const report = await lib.restoreBackup(makeBackup([{ ...base, updatedAt: 20 }, { ...base, id: 'b', title: 'B newer', updatedAt: 6 }]));
    expect(report).toEqual({ added: [], replaced: ['b'], skipped: ['a'] });
    expect((await lib.get('a'))?.title).toBe('A here');
    expect((await lib.get('b'))?.title).toBe('B newer');
  });

  it('rejects files that are not backups and leaves out damaged scores', () => {
    expect(() => parseBackup('nope', check)).toThrow(/not valid JSON/);
    expect(() => parseBackup('{"format":"other","scores":[]}', check)).toThrow(/not a Cadenza backup/);
    expect(() => parseBackup('{"format":"cadenza-library","version":2,"scores":[]}', check)).toThrow(/newer version/);
    const bad = { ...titled('Bad') };
    bad.parts[0].measures[0].events = [];
    const text = JSON.stringify(makeBackup([{ id: 'ok', title: 'Ok', composer: '', createdAt: 1, updatedAt: 1, score: titled('Ok') }, { id: 'bad', title: 'Bad', composer: '', createdAt: 1, updatedAt: 1, score: bad }, { id: '' } as never]));
    const { backup, damaged } = parseBackup(text, check);
    expect(backup.scores.map((r) => r.id)).toEqual(['ok']);
    expect(damaged).toBe(2);
  });
});

// --- Two-key sequences ----------------------------------------------------------------------------

function press(key: string, mods: { ctrl?: boolean; shift?: boolean; alt?: boolean } = {}) {
  const code = /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : key;
  return { key, code, ctrlKey: !!mods.ctrl, metaKey: false, shiftKey: !!mods.shift, altKey: !!mods.alt, preventDefault: vi.fn(), target: null };
}

function layerLog() {
  const calls: string[] = [];
  const layer = new Proxy({} as CommandLayer, {
    get: (_t, name: string) => {
      if (name === 'state') return () => ({ playing: false, range: null, pencil: false });
      if (name === 'embedded') return false;
      return (...args: unknown[]) => calls.push(`${name}(${args.map((a) => JSON.stringify(a)).join(',')})`);
    },
  });
  return { calls, layer };
}

describe('two-key shortcut sequences', () => {
  const seqJT: Binding = { key: 'j', ctrl: true, then: { key: 't' } };

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('names and stores sequences, and one press never matches a whole sequence', () => {
    expect(formatBinding(seqJT, { mac: false })).toBe('Ctrl + J then T');
    expect(formatBinding(seqJT, { mac: false, compact: true })).toBe('Ctrl+J T');
    expect(formatBinding(seqJT, { mac: true })).toBe('⌘J then T');
    expect(comboId(seqJT)).not.toBe(comboId({ key: 'j', ctrl: true }));
    expect(comboId(sequence({ key: 'j', ctrl: true }, { key: 'T' }))).toBe(comboId(seqJT));
    expect(matches(seqJT, press('j', { ctrl: true }))).toBe(false);
    expect(parseOverrides(JSON.stringify({ tie: [seqJT, { key: 'q', then: { key: 'w', then: { key: 'e' } } }] }))).toEqual({ tie: [seqJT] });
  });

  it('runs the command after the second key, and shows the first while it waits', () => {
    const bindings = mergeBindings({ tie: [seqJT] });
    const shown: (string | null)[] = [];
    const seq = new Sequencer((b) => shown.push(b ? formatBinding(b, { mac: false }) : null));
    const { calls, layer } = layerLog();
    const first = press('j', { ctrl: true });
    expect(dispatch(first as never, layer, bindings, COMMANDS, seq)).toBe(true);
    expect(first.preventDefault).toHaveBeenCalled();
    expect(calls).toEqual([]);
    expect(shown).toEqual(['Ctrl + J']);
    expect(dispatch(press('t') as never, layer, bindings, COMMANDS, seq)).toBe(true);
    expect(calls).toEqual(['tie()']);
    expect(shown).toEqual(['Ctrl + J', null]);
    // T alone no longer ties (the user moved Tie to the sequence); it does nothing.
    calls.length = 0;
    dispatch(press('t') as never, layer, bindings, COMMANDS, seq);
    expect(calls).toEqual([]);
  });

  it('gives up waiting after the timeout, so the next key works as usual', () => {
    const bindings = mergeBindings({ tie: [seqJT] });
    let t = 0;
    const shown: (string | null)[] = [];
    const seq = new Sequencer((b) => shown.push(b ? 'waiting' : null), undefined, () => t);
    const { calls, layer } = layerLog();
    dispatch(press('j', { ctrl: true }) as never, layer, bindings, COMMANDS, seq);
    vi.advanceTimersByTime(SEQUENCE_TIMEOUT + 10);
    t = SEQUENCE_TIMEOUT + 10;
    expect(shown).toEqual(['waiting', null]);
    expect(seq.waiting()).toBeNull();
    dispatch(press('a') as never, layer, bindings, COMMANDS, seq);
    expect(calls).toEqual(['enterLetter("A",false)']);
  });

  it('a second key that finishes nothing is swallowed and reported; Escape just cancels', () => {
    const bindings = mergeBindings({ tie: [seqJT] });
    const misses: string[] = [];
    const seq = new Sequencer(undefined, (a, b) => misses.push(`${formatBinding(a, { mac: false })} then ${b ? formatBinding(b, { mac: false }) : '?'}`));
    const { calls, layer } = layerLog();
    dispatch(press('j', { ctrl: true }) as never, layer, bindings, COMMANDS, seq);
    expect(dispatch(press('a') as never, layer, bindings, COMMANDS, seq)).toBe(true);
    expect(calls).toEqual([]);
    expect(misses).toEqual(['Ctrl + J then A']);
    dispatch(press('j', { ctrl: true }) as never, layer, bindings, COMMANDS, seq);
    dispatch(press('Escape') as never, layer, bindings, COMMANDS, seq);
    expect(calls).toEqual([]);
    expect(misses).toHaveLength(1);
  });

  it('every default still dispatches the same with a sequencer attached', () => {
    const bindings = defaultBindings();
    const seq = new Sequencer();
    for (const key of ['a', 't', 's', 'p', '4', '.', 'Delete', 'ArrowUp']) {
      const plain = layerLog();
      const withSeq = layerLog();
      dispatch(press(key) as never, plain.layer, bindings);
      dispatch(press(key) as never, withSeq.layer, bindings, COMMANDS, seq);
      expect(withSeq.calls).toEqual(plain.calls);
    }
  });

  it('a combination starts sequences or is a shortcut of its own, never both', () => {
    const bindings = defaultBindings();
    // Ctrl + K is Chord symbol: no sequence may start with it.
    const clash = sequenceClash(bindings, { key: 'k', ctrl: true, then: { key: 't' } }, 'tie');
    expect(clash).toMatchObject({ other: 'chordSymbol', kind: 'bound' });
    expect(sequenceProblem(bindings, { key: 'k', ctrl: true, then: { key: 't' } }, 'tie', { mac: false })).toMatch(/Ctrl \+ K is already a shortcut of its own \(Chord symbol above/);
    expect(sequenceClash(bindings, seqJT, 'tie')).toBeNull();
    // Once Ctrl + J starts a sequence, it can't be bound alone.
    const withSeq = mergeBindings({ tie: [seqJT] });
    expect(sequenceProblem(withSeq, { key: 'j', ctrl: true }, 'slur', { mac: false })).toMatch(/starts the sequence Ctrl \+ J then T \(Tie/);
    // The command being changed doesn't clash with itself.
    expect(sequenceClash(withSeq, { key: 'j', ctrl: true }, 'tie')).toBeNull();
  });

  it('a default gives way to the user’s sequence, and taking a default back drops a sequence it starts', () => {
    const commands: KeyCommand[] = [
      { id: 'x', label: 'X', group: 'Edit', keys: [{ key: 'q' }], run: () => undefined },
      { id: 'y', label: 'Y', group: 'Edit', keys: [{ key: 'w' }], run: () => undefined },
    ];
    const overrides = { x: [], y: [{ key: 'q', then: { key: 'e' } }] };
    expect(mergeBindings(overrides, commands)).toEqual({ x: [], y: [{ key: 'q', then: { key: 'e' } }] });
    expect(mergeBindings({ y: [{ key: 'q', then: { key: 'e' } }] }, commands).x).toEqual([]);
    expect(resetCommand(overrides, 'x', commands)).toEqual({ y: [] });
  });
});

// --- Sharing shortcuts ----------------------------------------------------------------------------

describe('shortcut files', () => {
  const opts = { mac: false };

  it('export the overrides with the app version, and import them back', () => {
    const file = JSON.stringify(exportShortcuts({ tie: [{ key: 'j', ctrl: true, then: { key: 't' } }] }, '0.1.0'));
    const read = readShortcutsFile(file, {}, opts);
    expect(read.app).toBe('0.1.0');
    expect(read.overrides).toEqual({ tie: [{ key: 'j', ctrl: true, then: { key: 't' } }] });
    expect(read.changes).toEqual([{ id: 'tie', label: expect.stringMatching(/^Tie/), before: 'T', after: 'Ctrl + J then T' }]);
    expect(read.notes).toEqual([]);
    // Importing what you already have changes nothing.
    expect(readShortcutsFile(file, read.overrides, opts).changes).toEqual([]);
  });

  it('validate: unknown commands, damaged and browser-kept keys, duplicates and clashing sequences are left out', () => {
    const file = JSON.stringify({
      format: 'cadenza-shortcuts',
      app: '9.9.9',
      overrides: {
        nonsense: [{ key: 'q' }],
        tie: [{ key: 'w', ctrl: true }, { bogus: true }, { key: 'q' }],
        slur: [{ key: 'q' }],
        rest: [{ key: 'k', ctrl: true, then: { key: 'x' } }],
        dot: 'not a list',
      },
    });
    const read = readShortcutsFile(file, {}, opts);
    expect(read.overrides.tie).toEqual([{ key: 'q' }]);
    expect(read.overrides.slur).toEqual([]);
    // Ctrl + K stays Chord symbol, so a sequence starting with it can't come in.
    expect(read.overrides.rest).toEqual([]);
    expect(read.notes.join(' ')).toMatch(/1 shortcut is for commands this version doesn't have/);
    expect(read.notes.join(' ')).toMatch(/5 keys could not be used/);
    expect(() => readShortcutsFile('{}', {}, opts)).toThrow(/not a Cadenza shortcuts file/);
    expect(() => readShortcutsFile('<xml/>', {}, opts)).toThrow(/not valid JSON/);
  });
});

// --- ABC ------------------------------------------------------------------------------------------

const ACC: Record<number, string> = { [-2]: 'bb', [-1]: 'b', 0: '', 1: '#', 2: '##' };
/** "D5:8", "F#4+A4:q.", "r:8", "R" (whole-bar rest), "~" tied, "3" in a triplet. */
const note = (e: NoteEvent) =>
  e.measureRest
    ? 'R'
    : `${e.pitches.length ? e.pitches.map((p) => `${p.step}${ACC[p.alter]}${p.octave}`).join('+') : 'r'}:${e.base}${'.'.repeat(e.dots)}${e.tie ? '~' : ''}${e.tuplet ? `/${e.tuplet.actual}` : ''}`;
const bars = (s: Score) => s.parts[0].measures.map((m) => m.events.map(note).join(' '));

describe('ABC notation', () => {
  it('reads a reel with repeats and 1st and 2nd endings (Speed the Plough)', () => {
    const r = fromAbc(`X:1
T:Speed the Plough
R:reel
M:4/4
L:1/8
K:G
|:GABc dedB|dedB dedB|c2ec B2dB|c2A2 A2BA|
GABc dedB|dedB dedB|c2ec B2dB|1 A2F2 G4:|2 A2F2 G2z2||`);
    expect(r.whole).toBe(true);
    expect(r.title).toBe('Speed the Plough');
    expect(validate(r.score)).toEqual([]);
    expect(r.warnings).toEqual([]);
    const b = bars(r.score);
    expect(b).toHaveLength(9);
    expect(b[0]).toBe('G4:8 A4:8 B4:8 C5:8 D5:8 E5:8 D5:8 B4:8');
    expect(b[2]).toBe('C5:q E5:8 C5:8 B4:q D5:8 B4:8');
    expect(b[7]).toBe('A4:q F#4:q G4:h');
    expect(b[8]).toBe('A4:q F#4:q G4:q r:q');
    expect(r.score.bars[0]).toMatchObject({ time: { beats: 4, beatType: 4 }, key: 1, repeatStart: true });
    expect(r.score.bars[7]).toMatchObject({ ending: { numbers: [1] }, repeatEnd: true });
    expect(r.score.bars[8]).toMatchObject({ ending: { numbers: [2] }, barline: 'double' });
  });

  it('reads a waltz in 3/4 in D with a pickup, broken rhythm and a tie over the bar line', () => {
    const r = fromAbc(`X:2
T:Waltz in D
C:Trad.
M:3/4
L:1/4
Q:1/4=144
K:D
A|d2 f|a2 f|e>d c|d2 A-|A3|]`);
    expect(validate(r.score)).toEqual([]);
    expect(r.score.composer).toBe('Trad.');
    expect(r.score.tempo).toBe(144);
    expect(r.score.bars[0]).toMatchObject({ time: { beats: 3, beatType: 4 }, key: 2, pickup: 10080 });
    expect(bars(r.score)).toEqual(['A4:q', 'D5:h F#5:q', 'A5:h F#5:q', 'E5:q. D5:8 C#5:q', 'D5:h A4:q~', 'A4:h.']);
    expect(r.score.bars[5]).toMatchObject({ barline: 'double' });
  });

  it('reads triplets, chords, accidentals through the bar, rests, ties and slurs', () => {
    const r = fromAbc(`X:3
T:Triplets and ties
M:2/4
L:1/8
K:F
(3cdc A2|^F G =F G-|G2 z2|"C7"[CEG]2 (AB)|Z2|`);
    expect(validate(r.score)).toEqual([]);
    expect(bars(r.score)).toEqual([
      'C5:8/3 D5:8/3 C5:8/3 A4:q',
      'F#4:8 G4:8 F4:8 G4:8~',
      'G4:q r:q',
      'C4+E4+G4:q A4:8 Bb4:8',
      'R',
      'R',
    ]);
    const m3 = r.score.parts[0].measures[3].events;
    expect(m3[0].chordSymbol).toBe('C7');
    expect(m3[1].slurStart).toBe(true);
    expect(m3[2].slurEnd).toBe(true);
  });

  it('reads lengths, octave marks, keys and meters', () => {
    expect(bars(fromAbc(`L:1/8\nM:4/4\nK:C\nC, c c' C3/2 C/2 C/ C// C//|`).score)[0]).toBe('C3:8 C5:8 C6:8 C4:8. C4:16 C4:16 C4:32 C4:32');
    expect(parseKey('Ador').fifths).toBe(1);
    expect(parseKey('Edor').fifths).toBe(2);
    expect(parseKey('Bm').fifths).toBe(2);
    expect(parseKey('Gmix').fifths).toBe(0);
    expect(parseKey('Bb').fifths).toBe(-2);
    expect(parseKey('F#m clef=bass')).toEqual({ fifths: 3, clef: 'bass' });
    expect(parseMeter('C|')).toEqual({ beats: 2, beatType: 2, symbol: 'cut' });
    expect(parseMeter('6/8')).toEqual({ beats: 6, beatType: 8 });
  });

  it('splits music with no bar lines into bars, and lists what it leaves out', () => {
    const r = fromAbc(`T:Bits\nM:3/4\nL:1/8\nK:G\n{g}A2 B2 c2 d2 e2 f2 !trill!g6\nw: la la la`);
    expect(validate(r.score)).toEqual([]);
    expect(bars(r.score)).toEqual(['A4:q B4:q C5:q', 'D5:q E5:q F#5:q', 'G5:h.']);
    expect(r.score.parts[0].measures[2].events[0].artics).toEqual(['trill']);
    expect(r.warnings.join(' ')).toMatch(/Left out: grace notes and lyrics/);
    // A title without X: still counts as a whole tune; bare notes do not.
    expect(r.whole).toBe(true);
    expect(fromAbc('abc d2').whole).toBe(false);
  });

  it('reads notes copied without a K: line in the key at the cursor', () => {
    expect(bars(fromAbc('f2 c2', { defaultKey: 1 }).score)[0]).toBe('F#5:q C5:q');
    expect(bars(fromAbc('K:C\nf2 c2', { defaultKey: 1 }).score)[0]).toBe('F5:q C5:q');
  });

  it('reads only the first tune', () => {
    const tune = readAbc(`X:1\nT:One\nK:C\nCDEF|\n\nX:2\nT:Two\nK:C\ncdef|`);
    expect(tune.title).toBe('One');
    expect(tune.bars).toHaveLength(1);
  });

  it('spots ABC on the clipboard, and not ordinary text, MusicXML or JSON', () => {
    expect(looksLikeAbc('X:1\nT:Tune\nM:4/4\nK:D\nABcd|')).toBe(true);
    expect(looksLikeAbc('GABc dedB|dedB dedB|')).toBe(true);
    expect(looksLikeAbc('abc def')).toBe(true);
    expect(looksLikeAbc('Bad')).toBe(false);
    expect(looksLikeAbc('Hello, how are you?')).toBe(false);
    expect(looksLikeAbc('<?xml version="1.0"?><score-partwise/>')).toBe(false);
    expect(looksLikeAbc('{"a":1}')).toBe(false);
    expect(() => fromAbc('T:Empty\nK:C\n')).toThrow(/No ABC notes/);
  });
});

// --- Dropping files -------------------------------------------------------------------------------

describe('dropping files on the window', () => {
  const file = (name: string, text = '') => ({ name, text: async () => text }) as unknown as File;

  it('tells scores, backups and other files apart', () => {
    expect(dropKind('Reel.musicxml')).toBe('score');
    expect(dropKind('Reel.MXL')).toBe('score');
    expect(dropKind('song.mid')).toBe('score');
    expect(dropKind('tune.abc')).toBe('score');
    expect(dropKind('Etude.cadenza.json')).toBe('score');
    expect(dropKind('Cadenza scores 2026-12-18.cadenza-library.json')).toBe('backup');
    expect(dropKind('photo.jpg')).toBe('other');
    expect(carriesFiles(['text/plain', 'Files'])).toBe(true);
    expect(carriesFiles(['text/plain'])).toBe(false);
    expect(carriesFiles(null)).toBe(false);
  });

  it('opens scores, restores backups (even when renamed), and names what it skipped', async () => {
    const opened: string[] = [];
    const restored: string[] = [];
    const notes: [string, string | undefined][] = [];
    const result = await openDropped(
      [file('a.musicxml'), file('b.mid'), file('photo.png'), file('notes.txt'), file('renamed.json', '{"format":"cadenza-library","version":1,"scores":[]}'), file('c.cadenza.json', '{"version":1}')],
      {
        openScore: async (f) => void opened.push(f.name),
        restore: async (text) => {
          restored.push(text);
          return 'Restored.';
        },
        notify: (text, kind) => void notes.push([text, kind]),
      },
    );
    expect(opened).toEqual(['a.musicxml', 'b.mid', 'c.cadenza.json']);
    expect(restored).toHaveLength(1);
    expect(result).toEqual({ opened: 3, restored: 1, skipped: ['photo.png', 'notes.txt'] });
    expect(notes[0]).toEqual(['Restored.', undefined]);
    // One notice: what is not a score, and for a picture of music what reads it (OMR), with the steps in Audiveris.
    expect(notes).toHaveLength(2);
    expect(notes[1][0]).toMatch(/^notes\.txt: not a score file.* photo\.png: a picture cannot be opened as a score\..*Audiveris.*Export Book.*\.mxl/);
    expect(notes[1][1]).toBe('error');
  });
});
