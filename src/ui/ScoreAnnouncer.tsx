import { useEffect, useMemo, useState } from 'react';
import { useEditor } from '../state/store';
import { describeSelection } from './describe';
import { guideText, touch } from './guide';
import { useShownScore } from './useShown';

/** The id of the always-current selection sentence: the score surface points at it with aria-describedby. */
export const SCORE_DESCRIPTION_ID = 'score-description';

/** Attributes for the element that holds the drawn score: a named, focusable application area. */
export function scoreSurfaceProps(title: string) {
  return {
    role: 'application',
    'aria-roledescription': 'score',
    'aria-label': `Score: ${title || 'Untitled score'}`,
    'aria-describedby': `${SCORE_DESCRIPTION_ID} keypad-guide`,
    tabIndex: 0,
  } as const;
}

/**
 * Screen readers: says the selected note or rest politely whenever the selection moves or the note
 * changes ("Bar 3, beat 2: F sharp 5, quarter note, Violin"), and when playback, Write or text
 * entry starts. Visually hidden; it lives outside the keypad so it speaks even while the keypad is
 * hidden (typing lyrics on a phone).
 */
export function ScoreAnnouncer() {
  const score = useShownScore();
  const selection = useEditor((s) => s.selection);
  const range = useEditor((s) => s.range);
  const item = useEditor((s) => s.item);
  const playing = useEditor((s) => s.playing);
  const pencil = useEditor((s) => s.pencil);
  const reinput = useEditor((s) => !!s.reinput);
  const value = useEditor((s) => s.value);
  // On touch screens the text bar's own status line gives the typing instructions.
  const textKind = useEditor((s) => (touch ? null : (s.textEntry?.kind ?? null)));

  const description = useMemo(() => describeSelection({ score, selection, range, item }), [score, selection, range, item]);
  // A change of mode is said once, in the words of the keypad's guide line.
  const mode = useMemo(
    () =>
      playing || pencil || textKind || reinput
        ? guideText({ score, selection: null, value, pencil, playing, showPiano: false, tab: 'notes', touch, text: textKind, reinput })
        : null,
    // Only the mode itself, not every edit or new note value, should repeat it.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- score and value only fill in the mode's words
    [playing, pencil, textKind, reinput],
  );

  const [spoken, setSpoken] = useState('');
  // While playing, the moving selection would talk over the music.
  useEffect(() => {
    if (!playing) setSpoken(description);
  }, [description, playing]);
  useEffect(() => {
    if (mode) setSpoken(mode);
  }, [mode]);

  return (
    <>
      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {spoken}
      </div>
      <p className="visually-hidden" id={SCORE_DESCRIPTION_ID}>
        {description}
      </p>
    </>
  );
}
