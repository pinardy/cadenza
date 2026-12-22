/** The Title page dialog: title, composer and the lines around them, saved together as one undo step. */
import { useId, useRef, useState, type FormEvent } from 'react';
import { signOffer, TITLE_DETAIL_LABELS, TITLE_DETAILS } from '../model/titlePage';
import { setTitlePage } from '../state/commands';
import { useEditor } from '../state/store';
import { touch } from './guide';
import { Modal } from './Modal';
import { DetailText } from './TitleDetails';

const FIELDS = ['title', 'composer', ...TITLE_DETAILS] as const;
type Field = (typeof FIELDS)[number];

/** Shown in an empty field: how the line is usually written. */
const EXAMPLES: Partial<Record<Field, string>> = {
  subtitle: 'for string quartet',
  lyricist: 'Words by Emily Dickinson',
  arranger: 'arr. Clara Jones',
  dedication: 'for my teacher',
};

export default function TitlePageDialog({ onClose }: { onClose: () => void }) {
  const score = useEditor((s) => s.score);
  const [text, setText] = useState(() => Object.fromEntries(FIELDS.map((f) => [f, score[f] ?? ''])) as Record<Field, string>);
  const set = (field: Field, value: string) => setText((t) => ({ ...t, [field]: value }));
  const copyright = useRef<HTMLDivElement>(null);
  const id = useId();
  const offer = signOffer(text.copyright, new Date().getFullYear());

  function submit(e: FormEvent) {
    e.preventDefault();
    const changed = FIELDS.filter((f) => text[f].trim() !== (score[f] ?? '').trim());
    if (changed.length) setTitlePage(Object.fromEntries(changed.map((f) => [f, text[f].trim()])));
    onClose();
  }

  function addSign() {
    if (!offer) return;
    set('copyright', offer.text);
    // On to typing whose it is, after the sign and the year.
    requestAnimationFrame(() => {
      const box = copyright.current?.querySelector('textarea');
      box?.focus();
      box?.setSelectionRange(box.value.length, box.value.length);
    });
  }

  const line = (field: Exclude<Field, 'copyright'>, label: string) => (
    <label className="labelled">
      <span>{label}</span>
      <input className="field" value={text[field]} placeholder={EXAMPLES[field]} onChange={(e) => set(field, e.target.value)} autoFocus={field === 'title' && !touch} />
    </label>
  );

  return (
    <Modal title="Title page" onClose={onClose}>
      <form className="form title-page" onSubmit={submit}>
        <p className="setup-note">Printed as you type it, on the first page of the score and of every part. Lines left empty take no room.</p>
        {line('title', 'Title')}
        {line('subtitle', TITLE_DETAIL_LABELS.subtitle)}
        <div className="title-page-names">
          {line('composer', 'Composer')}
          {line('arranger', TITLE_DETAIL_LABELS.arranger)}
          {line('lyricist', TITLE_DETAIL_LABELS.lyricist)}
          {line('dedication', TITLE_DETAIL_LABELS.dedication)}
        </div>
        <div className="labelled" ref={copyright}>
          <label htmlFor={`${id}-c`}>{TITLE_DETAIL_LABELS.copyright}</label>
          <div className="title-page-copyright">
            <DetailText id={`${id}-c`} className="field" field="copyright" rows={2} value={text.copyright} onText={(t) => set('copyright', t)} aria-describedby={`${id}-n`} />
            {offer && (
              <button type="button" className="btn" onClick={addSign}>
                {offer.label}
              </button>
            )}
          </div>
          <p className="setup-note" id={`${id}-n`}>
            At the foot of the first page. Typing (c) also makes ©.
          </p>
        </div>
        <div className="dialog-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary">
            Save
          </button>
        </div>
      </form>
    </Modal>
  );
}
