/**
 * Export, audio: what to make. The whole mix, a file for each instrument, or a practice track with one
 * part left out or louder; and clicks to go with the last two.
 */
import { BIG_ZIP, MAX_ZIP, audioBytes, sizeText, type PracticeMix, type StemSource } from '../audio/stemPlan';
import type { AudioFormat, AudioMake } from '../state/exportCommands';
import { store } from '../state/store';
import { channelKey } from '../model/mix';
import { Check, Choice } from './Choice';

export interface AudioMakeSettings {
  what: AudioMake['what'];
  /** The practice track's part (a mixer channel); null for the one being looked at. */
  part: string | null;
  how: PracticeMix['how'];
  click: boolean;
  countIn: boolean;
}

/** What is heard in the mix, once worked out. */
export interface AudioChoices {
  sources: StemSource[];
  seconds: number;
}

/** The settings where they can be made (a practice track needs two instruments), else the whole mix. */
export function possible(make: AudioMakeSettings, heard: AudioChoices | null): AudioMakeSettings {
  const needs = { mix: 0, stems: 1, practice: 2 }[make.what];
  return heard && heard.sources.length < needs ? { ...make, what: 'mix' } : make;
}

/** The chosen part, else the part on screen, else the selected one, else the first. */
function practicePart(make: AudioMakeSettings, sources: StemSource[]): StemSource | undefined {
  const { score, view, selection } = store.get();
  const wanted = [make.part, ...[view === 'all' ? null : view, selection?.partId].map((id) => (id ? channelKey(score.parts, id) : null))];
  for (const key of wanted) {
    const found = sources.find((s) => s.key === key);
    if (found) return found;
  }
  return sources[0];
}

/** The choices as an export to make, or null while (or if) they cannot be made. */
export function audioMakeOf(make: AudioMakeSettings, heard: AudioChoices | null): AudioMake | null {
  if (make.what === 'mix') return { what: 'mix' };
  const { click, countIn } = make;
  if (make.what === 'stems') return heard ? { what: 'stems', click, countIn } : null;
  const part = heard ? practicePart(make, heard.sources) : undefined;
  return part ? { what: 'practice', mix: { key: part.key, how: make.how }, label: part.label, click, countIn } : null;
}

/** Seconds of audio in all from which making it takes minutes. */
const LONG = 3600;

const fileCount = (make: AudioMakeSettings, heard: AudioChoices) => heard.sources.length + (make.click || make.countIn ? 1 : 0);

/** A zip too big for comfort (or, with `stop`, too big for a zip file). */
export function audioWarning(make: AudioMakeSettings, heard: AudioChoices | null, format: AudioFormat, kbps: number): { text: string; stop: boolean } | null {
  if (make.what !== 'stems' || !heard || format === 'webm') return null;
  const files = fileCount(make, heard);
  const bytes = audioBytes(files, heard.seconds, format, kbps);
  const smaller = format === 'wav' ? ` MP3 would be about ${sizeText(audioBytes(files, heard.seconds, 'mp3', 192))}.` : '';
  if (bytes > MAX_ZIP) return { stop: true, text: `About ${sizeText(bytes)}: too big for one zip file.${smaller || ' Mute some instruments, or choose a lower quality.'}` };
  if (bytes > BIG_ZIP) return { stop: false, text: `About ${sizeText(bytes)}: this may be too much for a phone, and takes a while.${smaller}` };
  return null;
}

export function AudioMakeChoice({ value, onChange, heard }: { value: AudioMakeSettings; onChange: (v: AudioMakeSettings) => void; heard: AudioChoices | null }) {
  const sources = heard?.sources ?? [];
  const part = practicePart(value, sources);
  const set = (patch: Partial<AudioMakeSettings>) => onChange({ ...value, ...patch });
  const clicks = value.click || value.countIn;
  return (
    <>
      <Choice
        legend="What to make"
        value={value.what}
        onChange={(what) => set({ what })}
        options={[
          { id: 'mix', label: 'Whole mix' },
          { id: 'stems', label: 'One file per instrument', disabled: !!heard && !sources.length },
          { id: 'practice', label: 'Practice track', disabled: !!heard && sources.length < 2 },
        ]}
      />
      {value.what === 'practice' && part && (
        <div className="export-row">
          <label className="labelled export-part">
            <span>Part to practise</span>
            <select className="field" value={part.key} onChange={(e) => set({ part: e.target.value })}>
              {sources.map((s) => (
                <option key={s.key} value={s.key}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
          <Choice
            legend="In the track"
            value={value.how}
            onChange={(how) => set({ how })}
            options={[
              { id: 'without', label: 'Left out' },
              { id: 'louder', label: 'Louder' },
            ]}
          />
        </div>
      )}
      {value.what !== 'mix' && (
        <>
          <fieldset className="chips">
            <legend>Add</legend>
            <Check checked={value.click} onChange={(click) => set({ click })}>
              Click track
            </Check>
            <Check checked={value.countIn} onChange={(countIn) => set({ countIn })}>
              Count-in bar
            </Check>
          </fieldset>
          <p className="setup-note">
            {value.what === 'stems'
              ? `A zip of ${heard ? fileCount(value, heard) : ''} audio files as the mixer is set (muted parts are left out). They start together, have the same length and add up to the mix.${
                  value.countIn ? ' The count-in is in the click file; the others wait for it.' : clicks ? ' The click is a file of its own.' : ''
                }${heard && fileCount(value, heard) * heard.seconds > LONG ? ' For a score this long it takes several minutes.' : ''}`
              : value.how === 'without'
                ? `Everyone but ${part?.label ?? 'one part'}, to play along with.`
                : `${part?.label ?? 'One part'} in front, with everyone else quieter.`}
          </p>
        </>
      )}
    </>
  );
}
