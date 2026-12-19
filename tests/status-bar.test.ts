import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { TICKS_PER_QUARTER } from '../src/model/durations';
import { newScore } from '../src/model/score';
import type { NoteEvent } from '../src/model/types';
import { store } from '../src/state/store';
import { fitZoom, StatusBar, statusText, type StatusState } from '../src/ui/StatusBar';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function state(patch: Partial<StatusState> = {}): StatusState {
  const score = newScore({ title: 'Test', instruments: ['violin', 'clarinet'], bars: 8 });
  const ev = (id: string, p: Partial<NoteEvent> = {}): NoteEvent => ({ id, base: 'q', dots: 0, pitches: [], ...p });
  score.parts[0].measures[4].events = [ev('a'), ev('b', { pitches: [{ step: 'F', alter: 1, octave: 5 }] }), ev('c', { base: 'h' })];
  return { score, selection: null, range: null, item: null, view: 'all', concertPitch: false, zoom: 1, playing: false, playhead: null, ...patch };
}

describe('desktop status bar', () => {
  it('names the selected note, passage or nothing', () => {
    const s = state();
    const violin = s.score.parts[0].id;
    expect(statusText({ ...s, selection: { partId: violin, eventId: 'b' } }).selection).toBe('Bar 5, beat 2 · F♯5 quarter note · Violin');
    expect(statusText({ ...s, selection: { partId: violin, eventId: 'c' } }).selection).toBe('Bar 5, beat 3 · Half rest · Violin');
    const range = { fromBar: 2, fromTick: 0, toBar: 5, toTick: 0, partIds: s.score.parts.map((p) => p.id) };
    expect(statusText({ ...s, range }).selection).toBe('Bars 3–6, 2 staves selected');
    expect(statusText(s).selection).toBe('No selection');
  });

  it('shows the view, concert pitch, page, zoom, playback and the file', () => {
    const s = state({ zoom: 1.25 });
    const t = statusText(s, { at: 1, of: 2 }, { name: 'Etude.cadenza.json', edited: true });
    expect(t).toMatchObject({ view: 'Full score', pitch: 'Transposed score', page: 'Page 1 of 2', zoom: '125%', file: 'Unsaved changes', playing: null });
    // A long score still being drawn: the count of pages is a guess for now.
    expect(statusText(s, { at: 3, of: 95, about: true }).page).toBe('Page 3 of about 95');
    const playing = statusText({ ...s, concertPitch: true, view: s.score.parts[1].id, playing: true, playhead: { time: 0, measureIdx: 4, tick: 2 * TICKS_PER_QUARTER } });
    expect(playing).toMatchObject({ view: 'Clarinet in B♭', pitch: 'Concert pitch', page: null, file: null });
    expect(playing.playing).toBe('Playing · Bar 5, beat 3');
  });

  it('fits a page to the desk in 5% steps, within the zoom range', () => {
    const page = { width: 800, height: 1130 };
    expect(fitZoom('width', 1, page, { width: 1024, height: 700 })).toBe(1.25);
    expect(fitZoom('page', 1, page, { width: 1024, height: 700 })).toBe(0.55);
    expect(fitZoom('width', 1, page, { width: 4000, height: 700 })).toBe(2);
  });

  it('switches the view from its menu and zooms with the slider', () => {
    const s = state();
    store.set({ score: s.score, view: 'all', zoom: 1, page: { ...store.get().page, pageView: true } });
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    act(() => root.render(createElement(StatusBar)));
    const click = (el: Element | null | undefined) => act(() => el?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const choose = (name: string) => {
      click(host.querySelector('[aria-haspopup="menu"]'));
      click([...host.querySelectorAll('[role="menuitemradio"]')].find((el) => el.textContent === name));
    };

    choose('Clarinet in B♭ part');
    expect(store.get().view).toBe(s.score.parts[1].id);
    expect(host.querySelector('[role="menu"]')).toBeNull();
    choose('Continuous view');
    expect(store.get().page.pageView).toBe(false);

    const slider = host.querySelector<HTMLInputElement>('input[type="range"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '150');
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(store.get().zoom).toBe(1.5);
    expect(slider.getAttribute('aria-valuetext')).toBe('150%');
    act(() => root.unmount());
    host.remove();
  });
});
