import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { newScore } from '../src/model/score';
import { store } from '../src/state/store';
import { ScoreBoundary } from '../src/ui/ErrorBoundary';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('shows a message in place of a score that fails to draw, and draws again when the score changes', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  let broken = true;
  const Drawing = () => {
    if (broken) throw new Error('odd bar');
    return createElement('p', null, 'drawn');
  };
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(createElement(ScoreBoundary, null, createElement(Drawing))));
  expect(host.textContent).toContain('This score could not be drawn');
  expect(host.textContent).toContain('odd bar');
  expect(host.textContent).toContain('Save a copy as a file');

  broken = false;
  act(() => store.set({ score: newScore() }));
  expect(host.textContent).toBe('drawn');
  act(() => root.unmount());
});
