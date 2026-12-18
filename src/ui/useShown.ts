import { useMemo } from 'react';
import { displayScore } from '../model/written';
import type { Score } from '../model/types';
import { useEditor } from '../state/store';

/** The score as shown: transposing parts at written pitch unless the concert pitch view is on. Same ids as the stored score. */
export function useShownScore(): Score {
  const score = useEditor((s) => s.score);
  const concert = useEditor((s) => s.concertPitch);
  return useMemo(() => displayScore(score, concert), [score, concert]);
}
