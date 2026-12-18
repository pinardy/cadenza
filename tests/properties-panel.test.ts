import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { enterNote } from '../src/model/edit';
import { firstSelection, keyAt, newScore } from '../src/model/score';
import type { Selection } from '../src/model/types';
import { dynamic, select, selectBars, selectItem, undo } from '../src/state/commands';
import { store } from '../src/state/store';
import { PropertiesPanel } from '../src/ui/PropertiesPanel';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

/** A one-staff score with a C5 quarter note at the start of bar 1 (selected), then rests. */
function start(): { note: Selection; rest: Selection } {
  const blank = newScore({ bars: 4 });
  const written = enterNote(blank, firstSelection(blank) as Selection, [{ step: 'C', alter: 0, octave: 5 }], { base: 'q', dots: 0 })!;
  const note = { partId: written.score.parts[0].id, eventId: written.score.parts[0].measures[0].events[0].id };
  const rest = { partId: note.partId, eventId: written.score.parts[0].measures[0].events[1].id };
  store.set({ score: written.score, selection: note, past: [], future: [], range: null, item: null, freeText: null, filtered: null, properties: true });
  return { note, rest };
}

const headings = () => [...host.querySelectorAll('.props-section-title')].map((h) => h.textContent);
/** The field of a label: inside it, or the one it names. */
const field = (label: string) => {
  const l = [...host.querySelectorAll('label')].find((x) => x.textContent?.startsWith(label));
  return (l?.htmlFor ? document.getElementById(l.htmlFor) : l?.querySelector('select, input')) as HTMLSelectElement;
};

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe('Properties panel', () => {
  it('shows the sections of a note, a rest and a passage, and always the bar', () => {
    const { rest } = start();
    act(() => root.render(createElement(PropertiesPanel)));
    expect(host.querySelector('h2')?.textContent).toBe('Properties');
    expect(headings()).toEqual(['Note', 'Bar 1']);
    expect(host.textContent).toContain('C5');
    expect(host.querySelector('[aria-label="Staccato"]')?.getAttribute('aria-pressed')).toBe('false');

    act(() => select(rest));
    expect(headings()).toEqual(['Rest', 'Bar 1']);
    expect(host.textContent).toContain('Quarter');

    act(() => selectBars(1, 2));
    expect(headings()).toEqual(['Passage', 'Bar 2']);
    expect(host.textContent).toContain('Bars 2–3');
    expect(host.textContent).toContain('Filter…');
  });

  it('changes the key from the panel as one undo step, and redraws', () => {
    start();
    act(() => root.render(createElement(PropertiesPanel)));
    const steps = store.get().past.length;
    const key = field('Key signature');
    act(() => {
      key.value = '2';
      key.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(keyAt(store.get().score, 0)).toBe(2);
    expect(store.get().past.length).toBe(steps + 1);
    expect(field('Key signature').value).toBe('2');
    act(() => undo());
    expect(keyAt(store.get().score, 0)).toBe(0);
    expect(field('Key signature').value).toBe('0');
  });

  it('edits a selected dynamic: its level, its offset, and Reset position', () => {
    const { note } = start();
    act(() => {
      dynamic('p');
      selectItem(`dynamic:${note.eventId}`);
      root.render(createElement(PropertiesPanel));
    });
    expect(headings()).toEqual(['Dynamic', 'Bar 1']);
    const level = field('Dynamic');
    act(() => {
      level.value = 'f';
      level.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const ev = () => store.get().score.parts[0].measures[0].events[0];
    expect(ev().dynamic).toBe('f');
    const y = field('Y') as unknown as HTMLInputElement;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(y, '1.5');
      y.dispatchEvent(new Event('input', { bubbles: true }));
    });
    // Up is positive in the panel; the score keeps down as positive.
    expect(ev().offsets?.dynamic).toEqual({ dx: 0, dy: -1.5 });
    act(() => (host.querySelector('.props-actions .btn') as HTMLButtonElement).click());
    expect(ev().offsets).toBeUndefined();
    expect(store.get().item).toBe(`dynamic:${note.eventId}`);
  });

  it('hides with toggleProperties and folds away under its heading', () => {
    start();
    act(() => root.render(createElement(PropertiesPanel)));
    const toggle = host.querySelector('.props-toggle') as HTMLButtonElement;
    act(() => toggle.click());
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(headings()).toEqual([]);
    expect(localStorage.getItem('cadenza:properties-collapsed')).toBe('1');
    act(() => toggle.click());
    act(() => store.set({ properties: false }));
    expect(host.textContent).toBe('');
  });
});
