/**
 * Wide tablets (layout 'wide'): typing in a field of the docked side panel (Properties) with the
 * on-screen keyboard up. The panel gets room at its foot as tall as the keyboard and scrolls the
 * focused field into what is left of the screen, so the browser has no reason to pan the whole app
 * (and the score with it) to show the field. If the browser pans anyway, the page is put back.
 * Android resizes the page for its keyboard (the viewport meta's interactive-widget), so there the
 * panel only scrolls the field into view.
 */
import { useEffect, type RefObject } from 'react';

/** The height of the on-screen keyboard: what the visual viewport lost of the layout viewport. Small differences (toolbars, rounding) count as none. */
export function keyboardInset(layoutHeight: number, visibleHeight: number): number {
  const inset = Math.round(layoutHeight - visibleHeight);
  return inset > 60 ? inset : 0;
}

/** How far to scroll so that a field (top to bottom) sits inside a view, top first if it can't all fit. Positive scrolls down. */
export function scrollToShow(field: { top: number; bottom: number }, view: { top: number; bottom: number }): number {
  if (field.top < view.top) return field.top - view.top;
  if (field.bottom > view.bottom) return Math.min(field.bottom - view.bottom, field.top - view.top);
  return 0;
}

/** Room kept above the field for the Properties heading, which stays at the top of the panel, and under it. */
const ABOVE = 56;
const BELOW = 12;

export function usePanelKeyboard(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const vv = window.visualViewport;
    let frame = 0;
    const settle = () => {
      frame = 0;
      // Not on desktop, where the browser's own scrolling does; and not while pinch-zoomed.
      if (!panel.closest('.workspace.is-wide') || (vv && Math.abs(vv.scale - 1) > 0.01)) return;
      const field = document.activeElement;
      const typing = field instanceof HTMLElement && panel.contains(field) && field.matches('input, textarea, select');
      const inset = typing && vv ? keyboardInset(window.innerHeight, vv.height) : 0;
      panel.style.paddingBottom = inset ? `${inset}px` : '';
      if (!typing) return;
      const box = panel.getBoundingClientRect();
      const at = field.getBoundingClientRect();
      const bottom = Math.min(box.bottom, window.innerHeight - inset);
      panel.scrollTop += scrollToShow({ top: at.top, bottom: at.bottom }, { top: box.top + ABOVE, bottom: bottom - BELOW });
      // The browser panned the app to show the field before the panel made room: put it back.
      if (inset && vv && (vv.offsetTop > 0 || window.scrollY > 0)) window.scrollTo(0, 0);
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(settle);
    };
    panel.addEventListener('focusin', later);
    panel.addEventListener('focusout', later);
    vv?.addEventListener('resize', later);
    vv?.addEventListener('scroll', later);
    return () => {
      cancelAnimationFrame(frame);
      panel.removeEventListener('focusin', later);
      panel.removeEventListener('focusout', later);
      vv?.removeEventListener('resize', later);
      vv?.removeEventListener('scroll', later);
    };
  }, [ref]);
}
