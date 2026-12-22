/** Score setup, Guitar and chord charts: a capo, and chords as numbers or Roman numerals, for the view on screen. */
import { useMemo } from 'react';
import { capoChoice, capoParts, chordLook, chordsOf, easiestCapo, homeNote, lookText, MAX_CAPO, notesUnderCapo, type ChordView } from '../model/chordView';
import { isFretted, tuningOf } from '../model/guitar';
import { layoutKeyOf, layoutLabel, SCORE_LAYOUT } from '../model/layouts';
import { keyAt } from '../model/score';
import { setChordView, shownChordView, visiblePartIds } from '../state/commands';
import { useEditor } from '../state/store';

/** A chord with real sharps and flats: B♭m7. */
const pretty = (chord: string) => lookText(chordLook(chord, null, 0, 0));

/** "G, C, D and Em"; a long list is cut short. */
function list(shapes: string[]): string {
  const all = shapes.map(pretty);
  if (all.length > 14) return `${all.slice(0, 12).join(', ')} and ${all.length - 12} more`;
  return all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all[all.length - 1]}` : all.join('');
}

/** For the section's heading while it is folded: "Capo 3", "Numbers", "Capo 3, numbers". */
export function useChordViewSummary(): string {
  const score = useEditor((s) => s.score);
  const view = useEditor((s) => s.view);
  const now = shownChordView({ score, view });
  const as = now?.as === 'numbers' ? 'Numbers' : now?.as === 'roman' ? 'Roman numerals' : '';
  if (!now?.capo) return as;
  return `Capo ${now.capo}${now.as === 'numbers' ? ', numbers' : as && `, ${as}`}`;
}

export function ChordViewControls() {
  const score = useEditor((s) => s.score);
  const view = useEditor((s) => s.view);
  const concertPitch = useEditor((s) => s.concertPitch);
  const key = layoutKeyOf(score, view);
  const where = layoutLabel(score, key);
  const now = shownChordView({ score, view });
  const capo = now?.capo ?? 0;

  const found = useMemo(() => {
    const ids = visiblePartIds({ score, view });
    const held = capoParts(score, ids, concertPitch);
    const guitar = held.find((p) => isFretted(p.instrument));
    const tuning = guitar && tuningOf(guitar);
    const chords = chordsOf(score, held);
    // Staves in this view whose chords the capo leaves as they sound.
    const others = score.parts.filter((p) => ids.includes(p.id) && !held.includes(p) && chordsOf(score, [p]).length);
    return { held, tuning, chords, others, easiest: easiestCapo(chords, tuning) };
  }, [score, view, concertPitch]);
  const { held, tuning, chords, others, easiest } = found;

  const fifths = keyAt(score, 0);
  const major = homeNote(fifths);
  const minor = homeNote(fifths, true);
  const name = (n: typeof major) => pretty(`${n.step}${n.alter > 0 ? '#' : n.alter < 0 ? 'b' : ''}`);
  const example = chords[0]?.text ?? 'Bb';
  const shapes = (as: ChordView) => lookText(chordLook(example, as, chords[0]?.fifths ?? fifths, as.capo ?? 0));
  const chosen = capo && chords.length ? capoChoice(chords, capo, tuning) : null;
  const under = capo ? held.reduce((n, p) => n + notesUnderCapo(p, capo), 0) : 0;

  return (
    <div className="chord-view">
      <h3 className="setup-subhead">Chord symbols {where}</h3>
      <div className="form-grid">
        <label className="labelled">
          <span>Show chords as</span>
          <select className="field" value={now?.as ?? ''} onChange={(e) => setChordView({ as: (e.target.value || undefined) as ChordView['as'] })}>
            <option value="">Typed (C, Am7)</option>
            <option value="numbers">Numbers (1, 6m7)</option>
            <option value="roman">Roman (I, vi7)</option>
          </select>
        </label>
        <label className="labelled">
          <span>Capo</span>
          <select className="field" value={capo} onChange={(e) => setChordView({ capo: Number(e.target.value) || undefined })}>
            <option value={0}>No capo</option>
            {Array.from({ length: MAX_CAPO }, (_, i) => (
              <option key={i + 1} value={i + 1}>
                Fret {i + 1}
              </option>
            ))}
          </select>
        </label>
      </div>
      {now?.as && (
        <label className="labelled">
          <span>Count from</span>
          <select className="field" value={now.minor ? 'minor' : 'major'} onChange={(e) => setChordView({ minor: e.target.value === 'minor' || undefined })}>
            <option value="major">
              {name(major)} major: {name(major)} is 1
            </option>
            <option value="minor">
              {name(minor)} minor: {name(minor)} is 1
            </option>
          </select>
        </label>
      )}
      {capo > 0 && !now?.as && (
        <label className="labelled">
          <span>With the capo, print</span>
          <select className="field" value={now?.both ? 'both' : 'shape'} onChange={(e) => setChordView({ both: e.target.value === 'both' || undefined })}>
            <option value="shape">The shape to play: {shapes({ capo })}</option>
            <option value="both">Sounding chord and shape: {shapes({ capo, both: true })}</option>
          </select>
        </label>
      )}
      {easiest ? (
        <div className="capo-hint">
          <p className="setup-note" role="status">
            {chosen && chosen.capo !== easiest.capo && <>Capo {capo} shapes: {list(chosen.shapes)}. </>}
            {easiest.capo === 0
              ? `Easiest without a capo: ${list(easiest.shapes)}.`
              : easiest.capo === capo
                ? `Capo ${capo} gives the easiest shapes: ${list(easiest.shapes)}.`
                : `Easiest with capo ${easiest.capo}: ${list(easiest.shapes)}.`}
          </p>
          {easiest.capo !== capo && (
            <button type="button" className="btn" onClick={() => setChordView({ capo: easiest.capo || undefined })}>
              {easiest.capo ? `Use capo ${easiest.capo}` : 'Remove capo'}
            </button>
          )}
        </div>
      ) : (
        <p className="setup-note">
          {others.length ? `A capo does not change the chords of ${others.map((p) => p.name).join(' and ')}.` : 'There are no chord symbols in this view yet.'}
        </p>
      )}
      {capo > 0 && (
        <>
          {others.length > 0 && held.length > 0 && !now?.as && (
            <p className="setup-note">
              The capo is for {held.map((p) => p.name).join(' and ')}. {others.map((p) => p.name).join(' and ')} keeps the sounding chords.
            </p>
          )}
          {now?.as && <p className="setup-note">Numbers are the same with a capo. It still changes tablature and chord diagrams.</p>}
          {under > 0 && (
            <p className="setup-note">
              {under === 1 ? '1 note is' : `${under} notes are`} lower than the capo allows, so {under === 1 ? 'it has' : 'they have'} no fret number in the tablature.
            </p>
          )}
        </>
      )}
      <p className="setup-note">
        {key === SCORE_LAYOUT ? 'For the full score only; each part has its own.' : 'For this part only; the full score has its own.'}{' '}
        {now?.as ? 'You can type chords or numbers' : 'You still type the real chords'}, and playback sounds the same.
      </p>
    </div>
  );
}
