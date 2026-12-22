/**
 * Media queries about the screen, for choosing the app's layout. While the page prints, queries are
 * answered for the paper, whose width is a phone's or a tablet's: following them would swap the
 * layout under the print copy (ScoreView's `.print-pages`) and print a blank sheet. So the answer
 * from before printing holds until it is over.
 */
export interface ScreenQuery {
  matches(): boolean;
  subscribe(on: () => void): () => void;
}

export function screenQuery(query: string): ScreenQuery {
  if (typeof window === 'undefined' || !window.matchMedia) return { matches: () => false, subscribe: () => () => {} };
  const list = window.matchMedia(query);
  const print = window.matchMedia('print');
  let last = list.matches;
  return {
    matches: () => (print.matches ? last : (last = list.matches)),
    subscribe: (on) => {
      list.addEventListener('change', on);
      // A window resized while its print dialog was open.
      print.addEventListener('change', on);
      return () => {
        list.removeEventListener('change', on);
        print.removeEventListener('change', on);
      };
    },
  };
}
