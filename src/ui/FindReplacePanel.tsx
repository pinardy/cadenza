/**
 * Find and replace (Edit > Find and replace, Ctrl + H): a panel beside the score that searches its
 * words (lyrics, chord symbols, text, titles, figures; src/model/findReplace.ts), steps through the
 * matches in the score, and replaces one or all of them. It never blocks the score: notes can be
 * edited while it is open, and the matches are found again after every change.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { FIND_KINDS, findText, stepMatch, type FindKind, type FindMatch } from '../model/findReplace';
import { movementAt, hasMovements } from '../model/movements';
import { barNumber } from '../model/score';
import { TITLE_DETAIL_LABELS, TITLE_DETAILS } from '../model/titlePage';
import type { Score } from '../model/types';
import { closeFindReplace, replaceMatches, showMatch } from '../state/commands';
import { store, useEditor } from '../state/store';
import { Icon } from './icons';

const KIND_LABELS: Record<FindKind, [label: string, title: string]> = {
  lyrics: ['Lyrics', 'Lyrics, every verse. Syllables joined by a hyphen are read as one word'],
  chords: ['Chords', 'Chord symbols. Type b and # for flats and sharps: Bb finds B♭'],
  text: ['Text', 'Tempo and expression text, rehearsal marks, staff and system text'],
  titles: ['Titles', 'The title, the composer, the other title-page lines and movement titles'],
  figures: ['Figures', 'Figured bass and Roman numerals'],
};

const FIELD_LABELS: Record<FindMatch['field'], string> = {
  title: 'Title',
  composer: 'Composer',
  ...TITLE_DETAIL_LABELS,
  movement: 'Movement title',
  rehearsal: 'Rehearsal mark',
  freeText: 'Text',
  lyric: 'Lyric',
  chord: 'Chord symbol',
  tempo: 'Tempo text',
  expr: 'Expression text',
  figured: 'Figured bass',
  roman: 'Roman numeral',
};

/** What was typed last (this visit), offered again when the panel is opened. */
const last = { find: '', replace: '', kinds: [...FIND_KINDS] as FindKind[], matchCase: false, wholeWord: false };

/** A match on the title page rather than in the music. */
const onTitlePage = (m: FindMatch) => m.field === 'title' || m.field === 'composer' || (TITLE_DETAILS as readonly string[]).includes(m.field);

/** Where a match is, in words: "Lyric, verse 2 · bar 5 · Soprano". */
function whereOf(score: Score, m: FindMatch): string {
  const what = m.field === 'lyric' && (m.verse ?? 1) > 1 ? `Lyric, verse ${m.verse}` : FIELD_LABELS[m.field];
  if (onTitlePage(m)) return what;
  const movement = hasMovements(score) ? `movement ${movementAt(score, m.measureIdx).index + 1}, ` : '';
  const part = m.partIdx >= 0 ? ` · ${score.parts[m.partIdx]?.name ?? ''}` : '';
  return `${what} · ${movement}bar ${barNumber(score, m.measureIdx)}${part}`;
}

/** Whether a mark of the score lies under the panel. */
function isUnder(panel: HTMLElement, mark: Element): boolean {
  const over = panel.getBoundingClientRect();
  const box = mark.getBoundingClientRect();
  return box.top < over.bottom + 8 && box.bottom > over.top - 8 && box.right > over.left && box.left < over.right;
}

/**
 * After the score has scrolled to a match: if it lies under the panel, scroll a little more so it
 * shows clear of it; where the score cannot scroll that far (its first and last systems), the panel
 * moves to the other end of the score instead (`flip`).
 */
function keepClear(panel: HTMLElement | null, match: FindMatch, flip: () => void): void {
  window.setTimeout(() => {
    const desk = document.querySelector<HTMLElement>('.desk');
    if (!panel || !desk) return;
    const title = onTitlePage(match);
    if (title) desk.scrollTo({ top: 0, behavior: 'instant' });
    // The copyright line is at the foot of page 1, or after the music.
    if (match.field === 'copyright') desk.querySelector('[data-title-field="copyright"]')?.scrollIntoView({ block: 'center', behavior: 'instant' });
    const mark = title
      ? desk.querySelector(match.field === 'title' ? '.paper-title' : match.field === 'composer' ? '.paper-composer' : `[data-title-field="${match.field}"]`)
      : (desk.querySelector('.item-hit.is-selected, .free-text-hit.is-selected') ?? desk.querySelector('.cursor'));
    if (!mark || !isUnder(panel, mark)) return;
    const over = panel.getBoundingClientRect();
    const box = mark.getBoundingClientRect();
    const low = over.top - desk.getBoundingClientRect().top > desk.clientHeight / 2;
    desk.scrollBy({ top: low ? box.bottom - (over.top - 32) : box.top - (over.bottom + 32), behavior: 'instant' });
    if (isUnder(panel, mark)) flip();
  }, 60);
}

const sameMatch = (a: FindMatch | undefined, b: FindMatch | undefined) => !!a && !!b && a.key === b.key && a.text === b.text;

export function FindReplacePanel() {
  const score = useEditor((s) => s.score);
  const [find, setFind] = useState(last.find);
  const [replace, setReplace] = useState(last.replace);
  const [kinds, setKinds] = useState<FindKind[]>(last.kinds);
  const [matchCase, setMatchCase] = useState(last.matchCase);
  const [wholeWord, setWholeWord] = useState(last.wholeWord);
  /** The match shown in the score (its place in `matches`), or -1 before the first Next. */
  const [at, setAt] = useState(-1);
  /** What the last Replace did, read out under the fields. */
  const [status, setStatus] = useState('');
  /** The panel sits at the bottom of the score, out of the way of a match at its top. */
  const [low, setLow] = useState(false);
  const findRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const shown = useRef<FindMatch | undefined>(undefined);

  const options = useMemo(() => ({ kinds, matchCase, wholeWord }), [kinds, matchCase, wholeWord]);
  const matches = useMemo(() => findText(score, find, options), [score, find, options]);
  // After an edit elsewhere (or an undo) the match shown may be gone, or have moved in the list.
  const current = at >= 0 && sameMatch(matches[at], shown.current) ? at : shown.current ? matches.findIndex((m) => sameMatch(m, shown.current)) : -1;

  useEffect(() => {
    Object.assign(last, { find, replace, kinds, matchCase, wholeWord });
  }, [find, replace, kinds, matchCase, wholeWord]);

  useEffect(() => {
    const el = findRef.current;
    el?.focus({ preventScroll: true });
    el?.select();
  }, []);

  function go(list: FindMatch[], index: number): void {
    const match = list[index];
    shown.current = match;
    setAt(match ? index : -1);
    if (match) {
      showMatch(match);
      keepClear(panelRef.current, match, () => setLow((on) => !on));
    }
  }

  function step(dir: 1 | -1): void {
    setStatus('');
    go(matches, stepMatch(matches.length, current, dir));
  }

  function reset(): void {
    shown.current = undefined;
    setAt(-1);
    setStatus('');
  }

  function close(): void {
    closeFindReplace();
    // Back to the score, so its keys work at once.
    window.setTimeout(() => document.querySelector<HTMLElement>('.sheet-inner')?.focus({ preventScroll: true }));
  }

  /** "Replaced 3." with what was left alone and why. */
  function report(replaced: number, skipped: number): string {
    const left = skipped ? ` ${skipped} left as ${skipped === 1 ? 'it was' : 'they were'}: the result would not be a chord symbol or a rehearsal mark.` : '';
    return `Replaced ${replaced}.${left}`;
  }

  function replaceOne(): void {
    const match = matches[current];
    // Nothing shown yet: the first press finds, the second replaces (as in a word processor).
    if (!match) {
      step(1);
      return;
    }
    const result = replaceMatches([match], replace);
    if (!result) return;
    const now = findText(store.get().score, find, options);
    if (!result.replaced) {
      setStatus(`Not replaced: “${match.text}” would not be a ${match.field === 'chord' ? 'chord symbol' : 'rehearsal mark'}.`);
      go(now, stepMatch(now.length, current, 1));
      return;
    }
    setStatus('');
    // On to the next match, past any that the new text itself made in the same place.
    const place = match.key.slice(0, match.key.lastIndexOf('@'));
    const inside = now.filter((m) => m.key.startsWith(`${place}@`) && m.start >= match.start && m.start < match.start + replace.length).length;
    const next = current + inside;
    go(now, now.length ? next % now.length : -1);
  }

  function replaceEvery(): void {
    if (!matches.length) return;
    const result = replaceMatches(matches, replace);
    if (!result) return;
    const text = result.replaced ? report(result.replaced, result.skipped) : `Nothing replaced: ${result.skipped === 1 ? 'the result' : 'the results'} would not be a chord symbol or a rehearsal mark.`;
    reset();
    // Announced by the score's notice, which stays when the panel is closed.
    store.set({ notice: { text, kind: 'info' } });
  }

  function onKeyDown(e: KeyboardEvent<HTMLElement>): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'h' || e.key === 'f')) {
      // The panel's own shortcut, pressed while typing in it: back to the Find field (not the browser's history or find bar).
      e.preventDefault();
      findRef.current?.focus();
      findRef.current?.select();
    }
  }

  function onFieldKey(e: KeyboardEvent<HTMLInputElement>, field: 'find' | 'replace'): void {
    if (e.key !== 'Enter' || e.nativeEvent.isComposing) return;
    e.preventDefault();
    if (field === 'replace' && !e.shiftKey) replaceOne();
    else step(e.shiftKey ? -1 : 1);
  }

  const toggleKind = (k: FindKind) => {
    setKinds((list) => (list.includes(k) ? list.filter((x) => x !== k) : FIND_KINDS.filter((x) => x === k || list.includes(x))));
    reset();
  };

  const count = matches.length;
  const counter = !find ? '' : !count ? 'No matches' : current >= 0 ? `${current + 1} of ${count}` : `${count} ${count === 1 ? 'match' : 'matches'}`;
  // Before the first Next: where that would go, so the count is not left hanging.
  const match = matches[current] ?? matches[0];

  return (
    <aside ref={panelRef} className={low ? 'find-panel is-low' : 'find-panel'} aria-label="Find and replace" onKeyDown={onKeyDown}>
      <header className="find-head">
        <h2>Find and replace</h2>
        <button type="button" className="tool" aria-label="Close find and replace" title="Close (Esc)" onClick={close}>
          <Icon name="close" size={18} />
        </button>
      </header>
      <div className="find-row">
        <input
          ref={findRef}
          className="field find-field"
          type="text"
          aria-label="Find"
          placeholder="Find"
          value={find}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="search"
          onChange={(e) => {
            setFind(e.target.value);
            reset();
          }}
          onKeyDown={(e) => onFieldKey(e, 'find')}
        />
        <button type="button" className="tool find-step" aria-label="Previous match" title="Previous match (Shift + Enter)" disabled={!count} onClick={() => step(-1)}>
          <Icon name="left" size={20} />
        </button>
        <button type="button" className="tool find-step" aria-label="Next match" title="Next match (Enter)" disabled={!count} onClick={() => step(1)}>
          <Icon name="right" size={20} />
        </button>
      </div>
      <div className="find-row">
        <input
          className="field find-field"
          type="text"
          aria-label="Replace with"
          placeholder="Replace with"
          value={replace}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="done"
          onChange={(e) => setReplace(e.target.value)}
          onKeyDown={(e) => onFieldKey(e, 'replace')}
        />
        <button type="button" className="btn find-replace-one" disabled={!count} onClick={replaceOne}>
          Replace
        </button>
        <button type="button" className="btn find-replace-all" disabled={!count} onClick={replaceEvery}>
          Replace all
        </button>
      </div>
      <p className="find-count" role="status">
        <strong className="find-counter">{counter}</strong>
        {match && (
          <span className="find-where">
            {' '}
            {current < 0 && count > 1 && 'First: '}
            {whereOf(score, match)}:{' '}
            <span className="find-text">
              {match.text.slice(0, match.start)}
              <mark>{match.text.slice(match.start, match.end)}</mark>
              {match.text.slice(match.end)}
            </span>
          </span>
        )}
        {status && <span className="find-status"> {status}</span>}
      </p>
      <div className="find-choices">
        <div className="chips find-options" role="group" aria-label="Where to look">
          {FIND_KINDS.map((k) => (
            <label key={k} className={`chip${kinds.includes(k) ? ' is-on' : ''}`} title={KIND_LABELS[k][1]}>
              <input type="checkbox" checked={kinds.includes(k)} onChange={() => toggleKind(k)} />
              {KIND_LABELS[k][0]}
            </label>
          ))}
        </div>
        <div className="chips find-options" role="group" aria-label="How to match">
          <label className={`chip${matchCase ? ' is-on' : ''}`} title="Capital and small letters must match">
            <input
              type="checkbox"
              checked={matchCase}
              onChange={(e) => {
                setMatchCase(e.target.checked);
                reset();
              }}
            />
            Match case
          </label>
          <label className={`chip${wholeWord ? ' is-on' : ''}`} title="Only whole words (in lyrics, whole sung words)">
            <input
              type="checkbox"
              checked={wholeWord}
              onChange={(e) => {
                setWholeWord(e.target.checked);
                reset();
              }}
            />
            Whole word
          </label>
        </div>
      </div>
    </aside>
  );
}
