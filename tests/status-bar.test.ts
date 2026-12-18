import { describe, expect, it } from 'vitest';
import { TICKS_PER_QUARTER } from '../src/model/durations';
import { newScore } from '../src/model/score';
import type { NoteEvent } from '../src/model/types';
import { statusText, type StatusState } from '../src/ui/StatusBar';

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
    const playing = statusText({ ...s, concertPitch: true, view: s.score.parts[1].id, playing: true, playhead: { time: 0, measureIdx: 4, tick: 2 * TICKS_PER_QUARTER } });
    expect(playing).toMatchObject({ view: 'Clarinet in B♭', pitch: 'Concert pitch', page: null, file: null });
    expect(playing.playing).toBe('Playing · Bar 5, beat 3');
  });
});
