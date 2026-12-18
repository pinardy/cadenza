/**
 * True when the app runs inside another page's frame (an embedded preview).
 * Browsers block downloads, printing and service workers there, so those features are switched off.
 */
export const embedded = (() => {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
})();
