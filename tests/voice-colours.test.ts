import { beforeAll, describe, expect, it, vi } from 'vitest';
import { enterNote, setVoice, type EditResult } from '../src/model/edit';
import { firstSelection, newScore } from '../src/model/score';
import type { Score, Selection } from '../src/model/types';
import { engrave } from '../src/render/engrave';
import { pdfPageSvgs } from '../src/render/exportGraphics';

vi.setConfig({ testTimeout: 30_000 });

beforeAll(() => {
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

/** One bar: a C in voice 1, an A below it in voice 2. */
function twoVoices(): Score {
  let score = newScore({ bars: 1 });
  let sel = firstSelection(score) as Selection;
  const step = (r: EditResult | null) => {
    score = (r as EditResult).score;
    sel = (r as EditResult).selection ?? sel;
  };
  step(enterNote(score, sel, [{ step: 'C', alter: 0, octave: 5 }], { base: 'w', dots: 0 }));
  sel = firstSelection(score) as Selection;
  step(setVoice(score, sel, 2));
  step(enterNote(score, sel, [{ step: 'A', alter: 0, octave: 4 }], { base: 'w', dots: 0 }));
  return score;
}

describe('voice colours', () => {
  it('marks the notes of voice 2 in the editor, not in export', () => {
    const score = twoVoices();
    const visible = score.parts.map((p) => p.id);
    const host = document.createElement('div');
    engrave(host, score, { width: 800, zoom: 1, visible, voiceClasses: true });
    expect(host.querySelectorAll('.vf-stavenote.cz-voice2').length).toBeGreaterThan(0);
    expect(host.querySelectorAll('.vf-stavenote:not(.cz-voice2)').length).toBeGreaterThan(0);
    const svgs = pdfPageSvgs(score, { visible, page: { size: 'a4', staff: 'medium' } });
    expect(svgs.join('')).not.toContain('cz-voice');
  });
});
