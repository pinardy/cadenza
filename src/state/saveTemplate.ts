import { saveTemplate } from './templates';
import { store } from './store';

/** Keep the open score's set-up (not its notes) as a template. */
export function saveOpenAsTemplate(name: string): void {
  const saved = saveTemplate(store.get().score, name);
  store.set({
    notice: saved
      ? { text: `Saved “${saved.name}” as a template. It is listed under New score.`, kind: 'info' }
      : { text: 'The template could not be kept: this browser is not letting the app store anything.', kind: 'error' },
  });
}
