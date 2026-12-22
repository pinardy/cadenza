/**
 * The title-page lines besides the title and composer (subtitle, words, arranger, dedication,
 * copyright: src/model/titlePage.ts), typed in place where they are printed. Only lines that are
 * filled in show, so an empty score stays an empty page; all of them are filled in from the
 * Title page dialog (TitlePageDialog.tsx).
 */
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { oneLine, TITLE_DETAIL_LABELS, TITLE_DETAILS, typedSign, type TitleDetail } from '../model/titlePage';
import type { DetailBox, PageHeader } from '../render/titleBlock';
import { setMeta } from '../state/commands';
import { useEditor } from '../state/store';

const ALIGN = { start: 'left', middle: 'center', end: 'right' } as const;

/** The text box for one line: it grows with its text, and "(c)" typed in a copyright line becomes ©. */
export function DetailText({
  field,
  value,
  onText,
  ...rest
}: {
  field: TitleDetail;
  value: string;
  onText: (text: string) => void;
  id?: string;
  className: string;
  rows?: number;
  style?: CSSProperties;
  placeholder?: string;
  'aria-label'?: string;
  'aria-describedby'?: string;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // Where the cursor goes after a sign has replaced what was typed (React would leave it at the end).
  const caret = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (caret.current !== null) ref.current?.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  });
  return (
    <textarea
      ref={ref}
      rows={1}
      data-title-field={field}
      value={value}
      onChange={(e) => {
        const signed = field === 'copyright' && value.length < e.target.value.length ? typedSign(e.target.value, e.target.selectionStart) : null;
        if (signed) caret.current = signed.caret;
        onText(oneLine(field, signed?.text ?? e.target.value));
      }}
      onKeyDown={(e) => {
        // One line of text, however it is broken on the page.
        if (e.key === 'Enter' && field !== 'copyright' && !e.nativeEvent.isComposing) {
          e.preventDefault();
        }
      }}
      {...rest}
    />
  );
}

/** Whether to show a line: while it is filled in, and while it is being typed in (emptying it must not take the box away). */
function useShown(value: string): { shown: boolean; onFocus: () => void; onBlur: () => void } {
  const [typing, setTyping] = useState(false);
  return { shown: typing || !!value.trim(), onFocus: () => setTyping(true), onBlur: () => setTyping(false) };
}

// --- Continuous view: under and over the title at the top, and after the music ------------------------

export function HeadDetail({ field }: { field: TitleDetail }) {
  const value = useEditor((s) => s.score[field] ?? '');
  const { shown, ...focus } = useShown(value);
  if (!shown) return null;
  return (
    // The wrapper holds a copy of the text, which the box over it takes its height from.
    <div className={`paper-detail is-${field}`} data-text={`${value} `}>
      <DetailText className="paper-detail-text" field={field} value={value} aria-label={TITLE_DETAIL_LABELS[field]} onText={(text) => setMeta({ [field]: text })} {...focus} />
    </div>
  );
}

// --- Page view: boxes over the lines drawn on page 1 --------------------------------------------------

export function PageDetailFields({ header, zoom }: { header: PageHeader; zoom: number }) {
  return (
    <>
      {TITLE_DETAILS.map((field) => (
        <PageDetail key={field} field={field} box={header.details[field]} zoom={zoom} />
      ))}
    </>
  );
}

/** Invisible over the drawn text until hovered or focused, like the title's and composer's boxes. */
function PageDetail({ field, box, zoom: z }: { field: TitleDetail; box?: DetailBox; zoom: number }) {
  const value = useEditor((s) => s.score[field] ?? '');
  const { shown, ...focus } = useShown(value);
  // An emptied line has no place on the page any more: its box stays where it was until it is left.
  const last = useRef(box);
  if (box) last.current = box;
  const at = box ?? last.current;
  if (!shown || !at) return null;
  return (
    <DetailText
      className={`page-field page-detail is-${field}`}
      field={field}
      value={value}
      aria-label={TITLE_DETAIL_LABELS[field]}
      style={{
        left: at.x * z,
        top: at.y * z,
        width: at.w * z,
        height: at.h * z,
        fontSize: at.size * z,
        lineHeight: `${at.lead * z}px`,
        textAlign: ALIGN[at.anchor],
      }}
      onText={(text) => setMeta({ [field]: text })}
      {...focus}
    />
  );
}
